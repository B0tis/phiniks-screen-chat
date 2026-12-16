// Third-party emote providers (7TV, BTTV, FFZ) and a layered lookup registry.

const BTTV_ZERO_WIDTH = new Set(['SoSnowy', 'IceCold', 'SantaHat', 'TopHat', 'ReinDeer', 'CandyCane', 'cvMask', 'cvHazmat']);
const SEVENTV_ZERO_WIDTH_FLAG = 1 << 8; // emote data flag
const SEVENTV_ACTIVE_ZERO_WIDTH_FLAG = 1; // active (set entry) flag

// ---------- pure parsers ----------

/** Converts a 7TV ActiveEmote (entry of an emote set) to our emote shape. */
export function parseSevenTvActiveEmote(active) {
  const data = active?.data;
  const host = data?.host;
  if (!active?.name || !host?.url) return null;
  const files = Array.isArray(host.files) ? host.files : [];
  const webp = files.filter((f) => /\.webp$/i.test(f.name));
  const pick = webp.find((f) => f.name.startsWith('2x')) || webp[webp.length - 1] || files[files.length - 1];
  const file = pick?.name ?? '2x.webp';
  const base = host.url.startsWith('//') ? `https:${host.url}` : host.url;
  return {
    name: active.name,
    id: active.id,
    url: `${base}/${file}`,
    zeroWidth: ((data.flags ?? 0) & SEVENTV_ZERO_WIDTH_FLAG) !== 0 || ((active.flags ?? 0) & SEVENTV_ACTIVE_ZERO_WIDTH_FLAG) !== 0,
    provider: '7tv',
  };
}

export function parseSevenTvEmoteSet(set) {
  return (set?.emotes ?? []).map(parseSevenTvActiveEmote).filter(Boolean);
}

/** BTTV emotes (global array, or channelEmotes/sharedEmotes). */
export function parseBttvEmotes(list) {
  return (list ?? []).filter((e) => e?.id && e?.code).map((e) => ({
    name: e.code,
    id: e.id,
    url: `https://cdn.betterttv.net/emote/${e.id}/2x`,
    zeroWidth: BTTV_ZERO_WIDTH.has(e.code) || e.modifier === true,
    provider: 'bttv',
  }));
}

/** FFZ emotes via the BTTV cache API. */
export function parseFfzEmotes(list) {
  return (list ?? []).filter((e) => e?.code && e?.images).map((e) => ({
    name: e.code,
    id: e.id,
    url: e.images['2x'] || e.images['1x'] || e.images['4x'],
    zeroWidth: e.modifier === true,
    provider: 'ffz',
  }));
}

// ---------- registry ----------

/**
 * Layers are checked in order; the first hit wins. Channel emotes override
 * global ones, 7TV wins over BTTV over FFZ.
 */
export const LAYER_ORDER = ['7tv-channel', 'bttv-channel', 'ffz-channel', '7tv-global', 'bttv-global', 'ffz-global'];

export class EmoteRegistry {
  constructor() {
    this.layers = new Map(LAYER_ORDER.map((name) => [name, new Map()]));
  }

  setLayer(name, emotes) {
    const map = new Map();
    for (const e of emotes) map.set(e.name, e);
    this.layers.set(name, map);
  }

  add(name, emote) {
    this.layers.get(name)?.set(emote.name, emote);
  }

  remove(name, emoteName) {
    this.layers.get(name)?.delete(emoteName);
  }

  clear(prefixFilter) {
    for (const key of this.layers.keys()) {
      if (!prefixFilter || key.startsWith(prefixFilter)) this.layers.set(key, new Map());
    }
  }

  lookup(word) {
    for (const name of LAYER_ORDER) {
      const hit = this.layers.get(name)?.get(word);
      if (hit) return hit;
    }
    return undefined;
  }

  count() {
    let n = 0;
    for (const m of this.layers.values()) n += m.size;
    return n;
  }
}

// ---------- network loaders ----------

async function getJson(url, fetchImpl = fetch, { emptyOn404 = null } = {}) {
  const res = await fetchImpl(url, { cache: 'no-store' });
  if (res.status === 404 && emptyOn404 !== null) return emptyOn404; // channel has no emotes there
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

/**
 * Loads all enabled providers into the registry. Failures of single providers
 * are collected and returned instead of aborting the rest.
 * Returns { errors, sevenTv: { userId, emoteSetId } }.
 */
export async function loadThirdPartyEmotes(registry, channelId, opts, fetchImpl = fetch) {
  const errors = [];
  const result = { errors, sevenTv: { userId: null, emoteSetId: null } };
  const tasks = [];

  if (opts.sevenTv) {
    tasks.push(getJson('https://7tv.io/v3/emote-sets/global', fetchImpl)
      .then((set) => registry.setLayer('7tv-global', parseSevenTvEmoteSet(set)))
      .catch((e) => errors.push(`7TV global: ${e.message}`)));
    if (channelId) {
      tasks.push(getJson(`https://7tv.io/v3/users/twitch/${encodeURIComponent(channelId)}`, fetchImpl, { emptyOn404: {} })
        .then((data) => {
          registry.setLayer('7tv-channel', parseSevenTvEmoteSet(data.emote_set));
          result.sevenTv = { userId: data.user?.id ?? null, emoteSetId: data.emote_set?.id ?? null };
        })
        .catch((e) => errors.push(`7TV Kanal: ${e.message}`)));
    }
  }

  if (opts.bttv) {
    tasks.push(getJson('https://api.betterttv.net/3/cached/emotes/global', fetchImpl)
      .then((list) => registry.setLayer('bttv-global', parseBttvEmotes(list)))
      .catch((e) => errors.push(`BTTV global: ${e.message}`)));
    if (channelId) {
      tasks.push(getJson(`https://api.betterttv.net/3/cached/users/twitch/${encodeURIComponent(channelId)}`, fetchImpl, { emptyOn404: {} })
        .then((data) => registry.setLayer('bttv-channel', parseBttvEmotes([...(data.channelEmotes ?? []), ...(data.sharedEmotes ?? [])])))
        .catch((e) => errors.push(`BTTV Kanal: ${e.message}`)));
    }
  }

  if (opts.ffz) {
    tasks.push(getJson('https://api.betterttv.net/3/cached/frankerfacez/emotes/global', fetchImpl)
      .then((list) => registry.setLayer('ffz-global', parseFfzEmotes(list)))
      .catch((e) => errors.push(`FFZ global: ${e.message}`)));
    if (channelId) {
      tasks.push(getJson(`https://api.betterttv.net/3/cached/frankerfacez/users/twitch/${encodeURIComponent(channelId)}`, fetchImpl, { emptyOn404: [] })
        .then((list) => registry.setLayer('ffz-channel', parseFfzEmotes(list)))
        .catch((e) => errors.push(`FFZ Kanal: ${e.message}`)));
    }
  }

  await Promise.all(tasks);
  return result;
}
