// TikTok LIVE chat via tiktok-live-connector. TikTok has no official API for
// this; the library reads the same data any viewer gets and lets Euler Stream
// sign the connection.

const OFFLINE_RETRY_MS = 60_000;

const nameOf = (user) => user?.nickname || user?.uniqueId || user?.displayId || 'TikTok';
const loginOf = (user) => (user?.uniqueId || user?.displayId || '').toLowerCase();
const firstUrl = (image) => image?.urlList?.find((u) => /^https:/.test(u)) ?? image?.urlList?.[0] ?? '';

function roles(identity) {
  const list = [];
  if (identity?.isAnchor) list.push('broadcaster');
  if (identity?.isModeratorOfAnchor) list.push('moderator');
  if (identity?.isSubscriberOfAnchor) list.push('subscriber');
  return list;
}

function base(data) {
  const user = data.user ?? {};
  return {
    type: 'message',
    platform: 'tiktok',
    id: String(data.common?.msgId ?? data.msgId ?? ''),
    userId: String(user.userId ?? user.id ?? loginOf(user)),
    login: loginOf(user),
    displayName: nameOf(user),
    roles: roles(data.userIdentity),
    badges: [],
  };
}

/** Comment text with TikTok sticker emotes placed at their (code point) index. */
export function chatParts(content, emotes = []) {
  const chars = Array.from(content ?? '');
  const sorted = [...emotes].filter((e) => e?.emote).sort((a, b) => a.index - b.index);
  const parts = [];
  let cursor = 0;
  const pushText = (text) => { if (text) parts.push({ type: 'text', text }); };
  for (const e of sorted) {
    const at = Math.min(Math.max(e.index, cursor), chars.length);
    pushText(chars.slice(cursor, at).join(''));
    const url = firstUrl(e.emote.image);
    if (url) parts.push({ type: 'emote', name: e.emote.emoteId ?? '', url });
    cursor = at;
  }
  pushText(chars.slice(cursor).join(''));
  return parts;
}

export function mapChat(data) {
  return { ...base(data), parts: chatParts(data.comment ?? data.content, data.emotes) };
}

/**
 * Gifts that can be sent as a streak (type 1) arrive once per tap; only the
 * final message of a streak (repeatEnd) is shown, with the total count.
 */
export function mapGift(data) {
  const gift = data.gift ?? data.giftDetails ?? {};
  const streakable = (gift.type ?? data.giftType) === 1;
  if (streakable && !data.repeatEnd) return null;
  const count = Math.max(1, Number(data.repeatCount) || 1);
  const name = gift.name || gift.giftName || data.extendedGiftInfo?.name || 'ein Geschenk';
  const b = base(data);
  const icon = firstUrl(gift.image ?? gift.giftImage) || data.extendedGiftInfo?.image?.url_list?.[0] || '';
  return {
    ...b,
    event: `${b.displayName} hat ${count > 1 ? `${count}× ` : ''}${name} geschickt`,
    parts: icon ? [{ type: 'emote', name, url: icon }] : [],
  };
}

export function mapSubscribe(data) {
  const b = base(data);
  return { ...b, roles: [...new Set([...b.roles, 'subscriber'])], event: `${b.displayName} hat abonniert`, parts: [] };
}

export class TikTokChat {
  /**
   * @param {{ onEvent: (e: object) => void, onStatus: (s: { status: string, detail?: string }) => void, loadLibrary?: () => Promise<any> }} opts
   */
  constructor({ onEvent, onStatus, loadLibrary = () => import('tiktok-live-connector') }) {
    this.onEvent = onEvent;
    this.onStatus = onStatus;
    this.loadLibrary = loadLibrary;
    this.username = '';
    this.run = 0;
    this.timer = null;
    this.connection = null;
  }

  start(username) {
    this.stop();
    this.username = String(username ?? '').trim();
    if (!this.username) return;
    this.connect(++this.run);
  }

  stop() {
    this.run++;
    clearTimeout(this.timer);
    this.timer = null;
    const c = this.connection;
    this.connection = null;
    if (c) {
      c.removeAllListeners?.();
      c.disconnect?.().catch(() => {});
    }
    this.onStatus({ status: 'idle' });
  }

  later(run, ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { if (run === this.run) this.connect(run); }, ms);
  }

  async connect(run) {
    this.onStatus({ status: 'connecting' });
    let lib;
    try {
      lib = await this.loadLibrary();
    } catch (err) {
      this.onStatus({ status: 'error', detail: `library: ${err.message}` });
      return;
    }
    if (run !== this.run) return;
    const { TikTokLiveConnection, WebcastEvent, ControlEvent } = lib;
    const connection = new TikTokLiveConnection(this.username, { processInitialData: false, enableExtendedGiftInfo: false });
    this.connection = connection;
    const emit = (map) => (data) => {
      if (run !== this.run) return;
      try {
        const ev = map(data);
        if (ev) this.onEvent(ev);
      } catch (err) {
        console.warn('TikTok-Nachricht nicht lesbar:', err.message);
      }
    };
    connection.on(WebcastEvent.CHAT, emit(mapChat));
    connection.on(WebcastEvent.GIFT, emit(mapGift));
    connection.on(WebcastEvent.SUB_NOTIFY ?? 'subNotify', emit(mapSubscribe));
    connection.on(WebcastEvent.IM_DELETE ?? 'imDelete', (data) => {
      if (run !== this.run) return;
      for (const id of data.deleteMsgIds ?? []) this.onEvent({ type: 'delete', platform: 'tiktok', id: String(id) });
      for (const id of data.deleteUserIds ?? []) this.onEvent({ type: 'delete-user', platform: 'tiktok', userId: String(id) });
    });
    const ended = () => {
      if (run !== this.run) return;
      this.onStatus({ status: 'offline' });
      this.later(run, OFFLINE_RETRY_MS);
    };
    connection.on(WebcastEvent.STREAM_END ?? 'streamEnd', ended);
    connection.on(ControlEvent?.DISCONNECTED ?? 'disconnected', ended);
    // connect() rejects with the same problem and sets the status; the listener
    // only has to exist, otherwise an 'error' event would crash the process
    connection.on(ControlEvent?.ERROR ?? 'error', () => {});

    try {
      await connection.connect();
      if (run !== this.run) return;
      this.onStatus({ status: 'connected' });
    } catch (err) {
      if (run !== this.run) return;
      const name = err?.constructor?.name ?? '';
      const text = String(err?.message ?? err);
      if (name === 'UserOfflineError' || /offline|not live|isn't online|LIVE has ended/i.test(text)) {
        this.onStatus({ status: 'offline' });
        this.later(run, OFFLINE_RETRY_MS);
      } else if (name === 'InvalidUniqueIdError' || /user ?not ?found|doesn't exist|10221/i.test(text)) {
        this.onStatus({ status: 'error', detail: 'not-found' });
      } else if (/rate ?limit/i.test(text) || name === 'SignatureRateLimitError') {
        this.onStatus({ status: 'reconnecting', detail: 'rate-limit' });
        this.later(run, OFFLINE_RETRY_MS * 2);
      } else {
        this.onStatus({ status: 'reconnecting', detail: text.slice(0, 120) });
        this.later(run, 30_000);
      }
    }
  }
}
