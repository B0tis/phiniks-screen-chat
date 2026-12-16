// YouTube live chat without an API key: the same endpoints the youtube.com chat
// window uses. Runs in the main process because the renderer can't call
// youtube.com (CORS).

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HEADERS = {
  'User-Agent': UA,
  'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8',
  // skips the EU cookie consent page
  Cookie: 'CONSENT=YES+cb; SOCS=CAI',
};

const OFFLINE_RETRY_MS = 60_000;
// right after connecting, show this many recent messages so the overlay isn't empty in a quiet chat
const HISTORY_COUNT = 3;
const HISTORY_MAX_AGE_MS = 120_000;

/**
 * Works out what the user typed.
 * @returns {{ videoId: string } | { path: string } | null}
 */
export function parseYouTubeInput(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  if (/^[\w-]{11}$/.test(raw) && !raw.startsWith('@')) return { videoId: raw };
  if (/^@[\w.\-·]+$/.test(raw)) return { path: `/${raw}` };

  let url;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www\.|m\.)/, '');
  if (host === 'youtu.be') {
    const id = url.pathname.slice(1, 12);
    return /^[\w-]{11}$/.test(id) ? { videoId: id } : null;
  }
  if (host !== 'youtube.com') {
    // plain name without @
    return /^[\w.\-]+$/.test(raw) ? { path: `/@${raw}` } : null;
  }
  const v = url.searchParams.get('v');
  if (v && /^[\w-]{11}$/.test(v)) return { videoId: v };
  const live = url.pathname.match(/^\/(?:live|shorts|embed)\/([\w-]{11})/);
  if (live) return { videoId: live[1] };
  const channel = url.pathname.match(/^\/(@[^/]+|channel\/[\w-]+|c\/[^/]+|user\/[^/]+)/);
  return channel ? { path: `/${decodeURIComponent(channel[1])}` } : null;
}

// ---------------------------------------------------------------- parsing

const runsText = (runs) => (runs ?? []).map((r) => r.text ?? r.emoji?.emojiId ?? '').join('');
const simple = (t) => t?.simpleText ?? runsText(t?.runs);

/** Message runs -> text and emote parts. Unicode emoji stay text, channel emoji become images. */
export function runsToParts(runs) {
  const parts = [];
  const pushText = (text) => {
    if (!text) return;
    const last = parts[parts.length - 1];
    if (last?.type === 'text') last.text += text;
    else parts.push({ type: 'text', text });
  };
  for (const run of runs ?? []) {
    if (run.emoji) {
      const e = run.emoji;
      const custom = e.isCustomEmoji || String(e.emojiId ?? '').includes('/');
      const thumbs = e.image?.thumbnails ?? [];
      if (custom && thumbs.length) {
        parts.push({ type: 'emote', name: e.shortcuts?.[0] ?? e.searchTerms?.[0] ?? '', url: thumbs[thumbs.length - 1].url });
      } else {
        pushText(e.emojiId ?? e.shortcuts?.[0] ?? '');
      }
    } else {
      pushText(run.text ?? '');
    }
  }
  return parts;
}

function author(r) {
  const name = simple(r.authorName) || 'YouTube';
  const roles = [];
  const badges = [];
  for (const b of r.authorBadges ?? []) {
    const badge = b.liveChatAuthorBadgeRenderer;
    if (!badge) continue;
    const icon = badge.icon?.iconType;
    if (icon === 'OWNER') roles.push('broadcaster');
    else if (icon === 'MODERATOR') roles.push('moderator');
    const thumbs = badge.customThumbnail?.thumbnails;
    if (thumbs?.length) {
      roles.push('subscriber'); // channel member
      badges.push({ url: thumbs[thumbs.length - 1].url, title: badge.tooltip ?? 'Mitglied' });
    }
  }
  return {
    userId: r.authorExternalChannelId ?? name,
    displayName: name.replace(/^@/, ''),
    roles,
    badges,
  };
}

const base = (r) => ({
  type: 'message',
  platform: 'youtube',
  id: r.id,
  ...author(r),
  ...(r.timestampUsec ? { timestamp: Math.round(Number(r.timestampUsec) / 1000) } : {}),
});

/**
 * Turns the `actions` of a get_live_chat response into overlay events.
 * Unknown item types are skipped, so new YouTube features don't break the chat.
 */
export function parseChatActions(actions) {
  const events = [];
  for (const action of actions ?? []) {
    const item = action.addChatItemAction?.item;
    if (item) {
      const ev = parseItem(item);
      if (ev) events.push(ev);
      continue;
    }
    const removed = action.removeChatItemAction?.targetItemId ?? action.markChatItemAsDeletedAction?.targetItemId;
    if (removed) {
      events.push({ type: 'delete', platform: 'youtube', id: removed });
      continue;
    }
    const byAuthor = action.removeChatItemByAuthorAction?.externalChannelId
      ?? action.markChatItemsByAuthorAsDeletedAction?.externalChannelId;
    if (byAuthor) events.push({ type: 'delete-user', platform: 'youtube', userId: byAuthor });
  }
  return events;
}

function parseItem(item) {
  if (item.liveChatTextMessageRenderer) {
    const r = item.liveChatTextMessageRenderer;
    return { ...base(r), parts: runsToParts(r.message?.runs) };
  }
  if (item.liveChatPaidMessageRenderer) {
    const r = item.liveChatPaidMessageRenderer;
    const a = base(r);
    return { ...a, event: `${a.displayName} hat ${simple(r.purchaseAmountText)} per Super Chat gespendet`, parts: runsToParts(r.message?.runs) };
  }
  if (item.liveChatPaidStickerRenderer) {
    const r = item.liveChatPaidStickerRenderer;
    const a = base(r);
    return { ...a, event: `${a.displayName} hat einen Super Sticker für ${simple(r.purchaseAmountText)} geschickt`, parts: [] };
  }
  if (item.liveChatMembershipItemRenderer) {
    const r = item.liveChatMembershipItemRenderer;
    const a = base(r);
    const header = simple(r.headerPrimaryText) || simple(r.headerSubtext) || 'ist jetzt Mitglied';
    return { ...a, roles: [...new Set([...a.roles, 'subscriber'])], event: `${a.displayName}: ${header}`, parts: runsToParts(r.message?.runs) };
  }
  const gift = item.liveChatSponsorshipsGiftPurchaseAnnouncementRenderer;
  if (gift) {
    const h = gift.header?.liveChatSponsorshipsHeaderRenderer ?? {};
    const a = { ...base({ ...h, id: gift.id, authorExternalChannelId: gift.authorExternalChannelId }) };
    return { ...a, event: `${a.displayName} ${simple(h.primaryText) || 'hat Mitgliedschaften verschenkt'}`, parts: [] };
  }
  return null;
}

/** Pulls the newest continuation token and how long YouTube wants us to wait. */
export function nextContinuation(liveChatContinuation) {
  const c = liveChatContinuation?.continuations?.[0];
  if (!c) return null;
  const data = c.invalidationContinuationData ?? c.timedContinuationData ?? c.reloadContinuationData ?? Object.values(c)[0];
  return data?.continuation ? { token: data.continuation, timeoutMs: data.timeoutMs ?? 5000 } : null;
}

function decodeEntities(text) {
  return text.replace(/&(#\d+|#x[\da-f]+|amp|lt|gt|quot|#39|apos);/gi, (m, e) => {
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" }[e.toLowerCase()];
    if (named) return named;
    return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  });
}

export function extractInitialData(html) {
  const m = html.match(/(?:window\["ytInitialData"\]|var ytInitialData)\s*=\s*(\{.+?\});\s*<\/script>/s);
  return m ? JSON.parse(m[1]) : null;
}

// ---------------------------------------------------------------- connection

export class YouTubeChat {
  /**
   * @param {{ onEvent: (e: object) => void, onStatus: (s: { status: string, detail?: string }) => void, fetch?: typeof fetch }} opts
   */
  constructor({ onEvent, onStatus, fetch: fetchImpl = globalThis.fetch }) {
    this.onEvent = onEvent;
    this.onStatus = onStatus;
    this.fetch = (...args) => fetchImpl(...args);
    this.input = '';
    this.run = 0; // increments on every start/stop so stale loops end themselves
    this.timer = null;
  }

  start(input) {
    this.stop();
    this.input = String(input ?? '').trim();
    if (!this.input) return;
    const run = ++this.run;
    this.connect(run);
  }

  stop() {
    this.run++;
    clearTimeout(this.timer);
    this.timer = null;
    this.onStatus({ status: 'idle' });
  }

  alive(run) {
    return run === this.run;
  }

  later(run, ms, fn) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { if (this.alive(run)) fn(); }, ms);
  }

  async get(url) {
    const res = await this.fetch(url, { headers: HEADERS });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  }

  /** Finds the running live stream of a channel: { videoId, title }, or null when the channel is offline. */
  async findVideo(target) {
    const url = target.videoId ? `https://www.youtube.com/watch?v=${target.videoId}` : `https://www.youtube.com${target.path}/live`;
    const html = await this.get(url);
    const title = decodeEntities(html.match(/<meta name="title" content="([^"]*)"/)?.[1] ?? '');
    if (target.videoId) return { videoId: target.videoId, title };
    if (/"(?:status|errorCode)":"(?:ERROR|NOT_FOUND)"/.test(html) && !/"videoId"/.test(html)) throw new Error('not-found');
    const canonical = html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})"/);
    if (!canonical || !/"isLiveNow":true/.test(html)) return null;
    return { videoId: canonical[1], title };
  }

  async connect(run) {
    const target = parseYouTubeInput(this.input);
    if (!target) {
      this.onStatus({ status: 'error', detail: 'invalid' });
      return;
    }
    this.onStatus({ status: 'connecting' });
    try {
      const video = await this.findVideo(target);
      if (!this.alive(run)) return;
      if (!video) {
        this.onStatus({ status: 'offline' });
        this.later(run, OFFLINE_RETRY_MS, () => this.connect(run));
        return;
      }
      const { videoId, title } = video;
      const html = await this.get(`https://www.youtube.com/live_chat?is_popout=1&v=${videoId}`);
      if (!this.alive(run)) return;
      const key = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1];
      const clientVersion = html.match(/"INNERTUBE_CONTEXT_CLIENT_VERSION":"([^"]+)"/)?.[1] ?? '2.20250101.00.00';
      const chat = extractInitialData(html)?.contents?.liveChatRenderer;
      if (!key || !chat) {
        // live without chat (disabled or members only)
        this.onStatus({ status: 'error', detail: 'no-chat' });
        this.later(run, OFFLINE_RETRY_MS, () => this.connect(run));
        return;
      }
      // "Live chat" (all messages) instead of "Top chat"
      const all = chat.header?.liveChatHeaderRenderer?.viewSelector?.sortFilterSubMenuRenderer?.subMenuItems?.[1];
      const token = all?.continuation?.reloadContinuationData?.continuation ?? nextContinuation(chat)?.token;
      if (!token) throw new Error('no-continuation');
      this.onStatus({ status: 'connected', detail: title || videoId });
      this.poll(run, { key, clientVersion, token, first: true, failures: 0 });
    } catch (err) {
      if (!this.alive(run)) return;
      const notFound = err.message === 'not-found' || err.message === 'HTTP 404';
      this.onStatus({ status: 'error', detail: notFound ? 'not-found' : err.message });
      this.later(run, notFound ? OFFLINE_RETRY_MS * 5 : 15_000, () => this.connect(run));
    }
  }

  async poll(run, ctx) {
    try {
      const res = await this.fetch(`https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?key=${ctx.key}&prettyPrint=false`, {
        method: 'POST',
        headers: { ...HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: ctx.clientVersion, hl: 'de' } }, continuation: ctx.token }),
      });
      if (!this.alive(run)) return;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const lcc = json.continuationContents?.liveChatContinuation;
      const next = nextContinuation(lcc);
      if (!next) {
        // stream ended: wait for the next one
        this.onStatus({ status: 'offline' });
        this.later(run, OFFLINE_RETRY_MS, () => this.connect(run));
        return;
      }
      const events = parseChatActions(lcc.actions);
      if (ctx.first) {
        // the first answer replays the chat history: only show the last few recent
        // messages, so a quiet chat still shows right away that the connection works
        const now = Date.now();
        const recent = events.filter((e) => e.type === 'message' && !e.event && e.timestamp && now - e.timestamp < HISTORY_MAX_AGE_MS);
        for (const ev of recent.slice(-HISTORY_COUNT)) this.onEvent({ ...ev, history: true });
      } else {
        for (const ev of events) this.onEvent(ev);
      }
      // YouTube suggests up to 10 s; poll faster so the overlay keeps up with the stream
      const wait = Math.min(Math.max(next.timeoutMs, 1000), 2500);
      this.later(run, wait, () => this.poll(run, { ...ctx, token: next.token, first: false, failures: 0 }));
    } catch (err) {
      if (!this.alive(run)) return;
      const failures = ctx.failures + 1;
      if (failures >= 5) {
        this.onStatus({ status: 'reconnecting', detail: err.message });
        this.later(run, 10_000, () => this.connect(run));
      } else {
        this.later(run, 2000 * failures, () => this.poll(run, { ...ctx, failures }));
      }
    }
  }
}
