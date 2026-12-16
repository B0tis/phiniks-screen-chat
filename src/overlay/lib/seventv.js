// 7TV cosmetics (name paints + badges) and live emote-set updates via the EventAPI.

import { sevenTvColor } from './colors.js';
import { parseSevenTvActiveEmote } from './emotes.js';

// ---------- paints ----------

/**
 * Converts a 7TV paint into CSS declarations for a text element. The caller
 * applies them with `background-clip: text` and transparent text color.
 */
export function paintToCss(paint) {
  if (!paint) return null;
  const stops = (paint.stops ?? [])
    .map((s) => `${sevenTvColor(s.color)} ${Math.round(s.at * 1000) / 10}%`)
    .join(', ');
  let backgroundImage = null;
  const repeat = paint.repeat ? 'repeating-' : '';
  switch (paint.function) {
    case 'LINEAR_GRADIENT':
      if (stops) backgroundImage = `${repeat}linear-gradient(${paint.angle ?? 0}deg, ${stops})`;
      break;
    case 'RADIAL_GRADIENT':
      if (stops) backgroundImage = `${repeat}radial-gradient(${(paint.shape || 'circle').toLowerCase()}, ${stops})`;
      break;
    case 'URL':
      if (paint.image_url) backgroundImage = `url("${String(paint.image_url).replace(/["\\]/g, '')}")`;
      break;
    default:
      break;
  }
  if (!backgroundImage) return null;
  const filter = (paint.shadows ?? [])
    .map((s) => `drop-shadow(${s.x_offset}px ${s.y_offset}px ${s.radius}px ${sevenTvColor(s.color)})`)
    .join(' ');
  return {
    backgroundImage,
    backgroundSize: paint.function === 'URL' ? 'cover' : '100% 100%',
    fallbackColor: sevenTvColor(paint.color),
    filter: filter || null,
  };
}

// ---------- per-user cosmetics ----------

const COSMETICS_QUERY = `query($list:[ObjectID!]){cosmetics(list:$list){
  paints{id name function color angle shape image_url repeat stops{at color} shadows{x_offset y_offset radius color}}
  badges{id name tooltip host{url files{name}}}}}`;

/**
 * Looks up 7TV paint/badge per Twitch user id. Results are cached; requests
 * run with limited concurrency so busy chats don't flood the API.
 */
export class SevenTvCosmetics {
  constructor({ fetchImpl = fetch, concurrency = 3, ttlMs = 15 * 60 * 1000 } = {}) {
    this.fetch = (...args) => fetchImpl(...args); // unbound window.fetch throws "Illegal invocation"
    this.concurrency = concurrency;
    this.ttlMs = ttlMs;
    this.users = new Map(); // twitchId -> { at, promise }
    this.paints = new Map(); // paintId -> css | null
    this.badges = new Map(); // badgeId -> { url, title } | null
    this.active = 0;
    this.queue = [];
  }

  forUser(twitchId) {
    if (!twitchId) return Promise.resolve(null);
    const cached = this.users.get(twitchId);
    if (cached && Date.now() - cached.at < this.ttlMs) return cached.promise;
    const promise = this.#schedule(() => this.#load(twitchId)).catch(() => null);
    this.users.set(twitchId, { at: Date.now(), promise });
    if (this.users.size > 2000) this.users.delete(this.users.keys().next().value);
    return promise;
  }

  #schedule(task) {
    return new Promise((resolve, reject) => {
      const run = async () => {
        this.active++;
        try { resolve(await task()); } catch (e) { reject(e); } finally {
          this.active--;
          const next = this.queue.shift();
          if (next) next();
        }
      };
      if (this.active < this.concurrency) run();
      else if (this.queue.length < 200) this.queue.push(run);
      else reject(new Error('7TV queue full'));
    });
  }

  async #load(twitchId) {
    const res = await this.fetch(`https://7tv.io/v3/users/twitch/${encodeURIComponent(twitchId)}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`7TV user ${res.status}`);
    const data = await res.json();
    const style = data.user?.style ?? {};
    const paintId = style.paint_id || null;
    const badgeId = style.badge_id || null;
    const missing = [paintId, badgeId].filter((id) => id && !this.paints.has(id) && !this.badges.has(id));
    if (missing.length) await this.#loadCosmetics(missing);
    const paint = paintId ? this.paints.get(paintId) ?? null : null;
    const badge = badgeId ? this.badges.get(badgeId) ?? null : null;
    return paint || badge ? { paint, badge } : null;
  }

  async #loadCosmetics(ids) {
    const res = await this.fetch('https://7tv.io/v3/gql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: COSMETICS_QUERY, variables: { list: ids } }),
    });
    if (!res.ok) throw new Error(`7TV gql ${res.status}`);
    const json = await res.json();
    const cosmetics = json?.data?.cosmetics ?? {};
    for (const p of cosmetics.paints ?? []) this.paints.set(p.id, paintToCss(p));
    for (const b of cosmetics.badges ?? []) {
      const base = b.host?.url?.startsWith('//') ? `https:${b.host.url}` : b.host?.url;
      this.badges.set(b.id, base ? { url: `${base}/2x.webp`, title: b.tooltip || b.name } : null);
    }
    for (const id of ids) {
      if (!this.paints.has(id) && !this.badges.has(id)) this.paints.set(id, null);
    }
  }
}

// ---------- EventAPI (live emote changes) ----------

/**
 * Applies one `emote_set.update` body to the registry layer.
 * Returns human-readable change notes.
 */
export function applyEmoteSetUpdate(registry, layer, body) {
  const notes = [];
  for (const item of body?.pushed ?? []) {
    const emote = parseSevenTvActiveEmote(item.value);
    if (emote) {
      registry.add(layer, emote);
      notes.push(`7TV-Emote hinzugefügt: ${emote.name}`);
    }
  }
  for (const item of body?.pulled ?? []) {
    const name = item.old_value?.name;
    if (name) {
      registry.remove(layer, name);
      notes.push(`7TV-Emote entfernt: ${name}`);
    }
  }
  for (const item of body?.updated ?? []) {
    if (item.key !== 'emotes') continue;
    const oldName = item.old_value?.name;
    const emote = parseSevenTvActiveEmote(item.value);
    if (oldName) registry.remove(layer, oldName);
    if (emote) {
      registry.add(layer, emote);
      if (oldName && oldName !== emote.name) notes.push(`7TV-Emote umbenannt: ${oldName} → ${emote.name}`);
    }
  }
  return notes;
}

export class SevenTvEventClient {
  constructor({ onEmoteSetUpdate, onUserUpdate, log = () => {} }) {
    this.onEmoteSetUpdate = onEmoteSetUpdate;
    this.onUserUpdate = onUserUpdate;
    this.log = log;
    this.ws = null;
    this.subs = [];
    this.closed = true;
    this.retry = 0;
    this.timer = null;
  }

  connect({ emoteSetId, userId }) {
    this.close();
    this.closed = false;
    this.subs = [];
    if (emoteSetId) this.subs.push({ type: 'emote_set.update', condition: { object_id: emoteSetId } });
    if (userId) this.subs.push({ type: 'user.update', condition: { object_id: userId } });
    if (this.subs.length) this.#open();
  }

  #open() {
    const ws = new WebSocket('wss://events.7tv.io/v3');
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      for (const d of this.subs) ws.send(JSON.stringify({ op: 35, d }));
    };
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.op === 4) ws.close(); // server asks to reconnect
      if (msg.op !== 0) return;
      const { type, body } = msg.d ?? {};
      if (type === 'emote_set.update') this.onEmoteSetUpdate?.(body);
      else if (type === 'user.update') this.onUserUpdate?.(body);
    };
    ws.onclose = () => {
      if (this.ws !== ws || this.closed) return;
      const delay = Math.min(30000, 2000 * 2 ** this.retry++);
      this.log(`7TV EventAPI getrennt, neuer Versuch in ${delay / 1000}s`);
      this.timer = setTimeout(() => this.#open(), delay);
    };
    ws.onerror = () => ws.close();
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try { ws.close(); } catch { /* ignore */ }
    }
  }
}
