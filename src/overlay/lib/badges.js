// Twitch chat badges via the public ivr.fi mirror of the Helix badge API (no login needed).

export function parseBadgeSets(sets) {
  const map = new Map();
  for (const set of sets ?? []) {
    for (const version of set.versions ?? []) {
      map.set(`${set.set_id}/${version.id}`, {
        url: version.image_url_2x || version.image_url_1x || version.image_url_4x,
        title: version.title || set.set_id,
      });
    }
  }
  return map;
}

export class BadgeStore {
  constructor() {
    this.global = new Map();
    this.channel = new Map();
  }

  async loadGlobal(fetchImpl = fetch) {
    const res = await fetchImpl('https://api.ivr.fi/v2/twitch/badges/global');
    if (!res.ok) throw new Error(`Badges global: ${res.status}`);
    this.global = parseBadgeSets(await res.json());
  }

  async loadChannel(channelId, fetchImpl = fetch) {
    const res = await fetchImpl(`https://api.ivr.fi/v2/twitch/badges/channel?id=${encodeURIComponent(channelId)}`);
    if (!res.ok) throw new Error(`Badges Kanal: ${res.status}`);
    this.channel = parseBadgeSets(await res.json());
  }

  get(set, version) {
    const key = `${set}/${version}`;
    return this.channel.get(key) || this.global.get(key) || null;
  }
}
