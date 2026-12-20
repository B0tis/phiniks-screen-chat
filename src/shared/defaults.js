// Default settings and helpers shared by the main process, overlay and settings window.

export const ROLE_ORDER = ['broadcaster', 'moderator', 'vip', 'subscriber', 'firstMessage'];

export const ROLE_LABELS = {
  broadcaster: 'Streamer',
  moderator: 'Moderator',
  vip: 'VIP',
  subscriber: 'Abonnent',
  firstMessage: 'Erste Nachricht',
};

export const ANCHORS = [
  'top-left', 'top-center', 'top-right',
  'middle-left', 'middle-center', 'middle-right',
  'bottom-left', 'bottom-center', 'bottom-right',
];

function role(overrides) {
  return {
    enabled: true,
    showLabel: true,
    label: '',
    backgroundColor: '#18181b',
    backgroundOpacity: 0.85,
    borderColor: '#ffffff',
    borderWidth: 2,
    textColor: '#ffffff',
    nameColor: '',
    glow: false,
    durationMultiplier: 1,
    ...overrides,
  };
}

export const DEFAULT_SETTINGS = {
  channel: 'phiniksplays',
  // further platforms, shown in the same overlay as the Twitch chat
  platforms: {
    youtube: '', // @handle, channel URL or video URL
    tiktok: '', // @username
  },
  layout: {
    mode: 'bubble', // 'bubble' | 'list'
    anchor: 'bottom-left',
    stackDirection: 'newest-bottom', // 'newest-bottom' | 'newest-top'
    paddingX: 16,
    paddingY: 16,
    maxWidth: 420,
    maxMessages: 8,
    gap: 8,
  },
  timing: {
    autoHide: true,
    displaySeconds: 5,
    animation: 'slide', // 'slide' | 'fade' | 'pop' | 'none'
  },
  appearance: {
    fontFamily: 'Segoe UI',
    fontSize: 16,
    fontWeight: 500,
    textColor: '#e2dce8',
    backgroundColor: '#120b1a',
    backgroundOpacity: 0.88,
    borderColor: '#d62846',
    borderOpacity: 0.55,
    borderWidth: 1,
    borderRadius: 16,
    textShadow: 'soft', // 'none' | 'soft' | 'outline'
    nameColorMode: 'twitch', // 'twitch' | 'custom'
    customNameColor: '#c084fc',
    readableNames: true,
    showBadges: true,
    showPlatformIcon: true, // only shown when more than one platform is connected
    showTail: true,
    emoteSize: 28,
    bigEmoteOnly: true,
    nameOnSeparateLine: true,
  },
  roles: {
    broadcaster: role({ label: 'STREAMER', backgroundColor: '#2a0c14', borderColor: '#d62846', glow: true, durationMultiplier: 2 }),
    moderator: role({ label: 'MOD', backgroundColor: '#0e1f16', borderColor: '#3fcf8e', durationMultiplier: 1.5 }),
    vip: role({ label: 'VIP', backgroundColor: '#24102e', borderColor: '#c084fc', durationMultiplier: 1.5 }),
    subscriber: role({ enabled: false, label: 'SUB', backgroundColor: '#1a1030', borderColor: '#7c3aed' }),
    firstMessage: role({ label: 'NEU', backgroundColor: '#2a1220', borderColor: '#ff4d6d', glow: true }),
  },
  giveaway: {
    url: '',
    showOnOverlay: true,
    size: 'line', // 'line' | 'small' | 'large'
    bounds: null, // { x, y, width, height } of the separate count window
  },
  emotes: {
    sevenTv: true,
    sevenTvLiveUpdates: true,
    sevenTvPaints: true,
    sevenTvBadges: true,
    bttv: true,
    ffz: true,
  },
  filters: {
    hideCommands: true,
    hideBots: true,
    botNames: ['nightbot', 'streamelements', 'moobot', 'streamlabs', 'fossabot', 'sery_bot', 'wizebot', 'botrixoficial'],
    ignoredUsers: [],
    showEvents: true,
    showEmoteChanges: true,
  },
  window: {
    clickThrough: true,
    alwaysOnTop: true,
    hotkeyLock: 'CommandOrControl+Shift+L',
    hotkeyVisible: 'CommandOrControl+Shift+H',
    snapMargin: 24,
    trayHintShown: false,
    bounds: null, // { x, y, width, height }
    displayId: null,
  },
};

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Deep-merges `source` into a copy of `base`. Only keys that exist in `base`
 * are taken over (unknown keys are dropped), except where `base` holds null,
 * which marks a free-form slot. Types must match the default's type.
 */
export function mergeSettings(base, source) {
  if (!isPlainObject(base)) return source === undefined ? base : source;
  const out = {};
  for (const key of Object.keys(base)) {
    const def = base[key];
    const val = isPlainObject(source) ? source[key] : undefined;
    if (val === undefined) {
      out[key] = structuredClone(def);
    } else if (def === null) {
      out[key] = val;
    } else if (isPlainObject(def)) {
      out[key] = mergeSettings(def, val);
    } else if (Array.isArray(def)) {
      out[key] = Array.isArray(val) ? val.slice() : structuredClone(def);
    } else if (typeof def === typeof val) {
      out[key] = val;
    } else {
      out[key] = def;
    }
  }
  return out;
}

/** Allowed values for string settings that act as enums. Invalid or outdated values fall back to the default. */
const ENUMS = {
  'layout.mode': ['bubble', 'list'],
  'layout.anchor': ANCHORS,
  'layout.stackDirection': ['newest-bottom', 'newest-top'],
  'timing.animation': ['slide', 'pop', 'fade', 'none'],
  'appearance.textShadow': ['none', 'soft', 'outline'],
  'appearance.nameColorMode': ['twitch', 'custom'],
  'giveaway.size': ['line', 'small', 'large'],
};

export function normalizeSettings(raw) {
  const settings = mergeSettings(DEFAULT_SETTINGS, raw ?? {});
  for (const [path, allowed] of Object.entries(ENUMS)) {
    const [group, key] = path.split('.');
    if (!allowed.includes(settings[group][key])) settings[group][key] = DEFAULT_SETTINGS[group][key];
  }
  return settings;
}

/** Reads `a.b.c` from an object. */
export function getPath(obj, path) {
  return path.split('.').reduce((acc, key) => (acc == null ? undefined : acc[key]), obj);
}

/** Returns a copy of `obj` with `a.b.c` set to `value`. */
export function setPath(obj, path, value) {
  const copy = structuredClone(obj);
  const keys = path.split('.');
  let cur = copy;
  for (let i = 0; i < keys.length - 1; i++) {
    if (!isPlainObject(cur[keys[i]])) cur[keys[i]] = {};
    cur = cur[keys[i]];
  }
  cur[keys[keys.length - 1]] = value;
  return copy;
}

/** "@name", "name", youtube.com/@name, /channel/UC…, /watch?v=…, youtu.be/… -> trimmed input or '' */
export function normalizeYouTube(input) {
  return String(input ?? '').trim();
}

/** "@name", "name" or tiktok.com/@name/live -> "name" */
export function normalizeTikTok(input) {
  return String(input ?? '')
    .trim()
    .replace(/^https?:\/\/(www\.|m\.)?tiktok\.com\//i, '')
    .replace(/^@/, '')
    .split(/[/?#\s]/)[0]
    .toLowerCase();
}

/** Platforms that are set up, in display order. */
export function activePlatforms(settings) {
  const list = [];
  if (settings.channel) list.push('twitch');
  if (settings.platforms?.youtube) list.push('youtube');
  if (settings.platforms?.tiktok) list.push('tiktok');
  return list;
}

export function normalizeChannel(input) {
  return String(input ?? '')
    .trim()
    .replace(/^https?:\/\/(www\.)?twitch\.tv\//i, '')
    .replace(/^#/, '')
    .split(/[/?#\s]/)[0]
    .toLowerCase();
}
