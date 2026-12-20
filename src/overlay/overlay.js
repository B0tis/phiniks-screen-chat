import { normalizeSettings, ROLE_ORDER, normalizeChannel, activePlatforms } from '../shared/defaults.js';
import { parseAction, parseBadgesTag } from './lib/irc.js';
import { tokenizeMessage, isEmoteOnly } from './lib/tokenize.js';
import { resolveRoles, primaryRole } from './lib/roles.js';
import { hexToRgba, ensureReadable, defaultNameColor } from './lib/colors.js';
import { EmoteRegistry, loadThirdPartyEmotes, parseSevenTvEmoteSet } from './lib/emotes.js';
import { BadgeStore } from './lib/badges.js';
import { SevenTvCosmetics, SevenTvEventClient, applyEmoteSetUpdate } from './lib/seventv.js';
import { TwitchChat } from './lib/twitch-chat.js';

// ?preview: embedded in the settings window. No chat connection, sample messages only.
const PREVIEW = new URLSearchParams(location.search).has('preview');
const api = PREVIEW ? null : window.tsc;
let previewChannelId = null;
const chatEl = document.getElementById('chat');
const roleStyleEl = document.getElementById('role-styles');
const statusDot = document.getElementById('status-dot');
const statusText = document.getElementById('status-text');

let settings = normalizeSettings({});
const PLATFORM_NAMES = { twitch: 'Twitch', youtube: 'YouTube', tiktok: 'TikTok' };
let channel = { login: '', id: null };
let loadedEmoteKey = '';

const registry = new EmoteRegistry();
const badges = new BadgeStore();
const cosmetics = new SevenTvCosmetics();
const sevenEvents = new SevenTvEventClient({
  onEmoteSetUpdate: (body) => {
    const notes = applyEmoteSetUpdate(registry, '7tv-channel', body);
    if (settings.filters.showEmoteChanges) notes.forEach((n) => addSystemMessage(n));
  },
  onUserUpdate: () => reloadEmotes(true),
  log: (m) => console.info(m),
});
const chat = new TwitchChat({ onMessage: handleIrc, onStatus: setStatus });

badges.loadGlobal().catch((e) => console.warn(e.message));

// ---------------------------------------------------------------- status

const STATUS_TEXT = {
  idle: () => 'Kein Kanal eingestellt',
  connecting: (d) => `Verbinde mit #${d} …`,
  connected: (d) => `Verbunden mit #${d}`,
  reconnecting: (d) => `Verbindung getrennt, neuer Versuch in ${d}`,
  error: (d) => `Fehler: ${d}`,
};

let twitchStatus = { status: 'idle', text: '' };
const platformState = { youtube: 'idle', tiktok: 'idle' };
const SHORT = { connected: 'verbunden', connecting: 'verbindet', offline: 'nicht live', reconnecting: 'getrennt', error: 'Fehler', idle: 'aus' };

function setStatus(status, detail = '') {
  let text = STATUS_TEXT[status]?.(detail) ?? status;
  if (status === 'connected') text += `, ${registry.count()} Emotes`;
  twitchStatus = { status, text };
  renderEditStatus();
  api?.reportStatus({ status, detail, text, emotes: registry.count() });
}

/** Edit bar: Twitch details when it's the only platform, otherwise one word per platform. */
function renderEditStatus() {
  const active = activePlatforms(settings);
  if (active.length <= 1 && !active.some((p) => p !== 'twitch')) {
    statusDot.className = `dot ${twitchStatus.status}`;
    statusText.textContent = twitchStatus.text;
    return;
  }
  const states = active.map((p) => [p, p === 'twitch' ? twitchStatus.status : platformState[p]]);
  statusDot.className = `dot ${states.some(([, st]) => st === 'connected') ? 'connected' : states[0][1]}`;
  statusText.textContent = states.map(([p, st]) => `${PLATFORM_NAMES[p]} ${SHORT[st] ?? st}`).join(', ');
}

// ---------------------------------------------------------------- settings

function applySettings(next) {
  const prev = settings;
  settings = normalizeSettings(next);
  const { layout, appearance: a, timing } = settings;

  const root = document.documentElement.style;
  root.setProperty('--font-family', `'${a.fontFamily.replace(/'/g, '')}', 'Segoe UI', system-ui, sans-serif`);
  root.setProperty('--font-size', `${a.fontSize}px`);
  root.setProperty('--font-weight', String(a.fontWeight));
  root.setProperty('--text-color', a.textColor);
  root.setProperty('--bubble-bg', hexToRgba(a.backgroundColor, a.backgroundOpacity));
  root.setProperty('--bubble-border', hexToRgba(a.borderColor, a.borderOpacity));
  root.setProperty('--border-width', `${a.borderWidth}px`);
  root.setProperty('--radius', `${a.borderRadius}px`);
  root.setProperty('--emote-size', `${a.emoteSize}px`);
  root.setProperty('--max-width', `${layout.maxWidth}px`);
  root.setProperty('--gap', `${layout.gap}px`);
  root.setProperty('--pad-x', `${layout.paddingX}px`);
  root.setProperty('--pad-y', `${layout.paddingY}px`);
  root.setProperty('--text-shadow', {
    none: 'none',
    soft: '0 1px 2px rgba(0,0,0,0.85)',
    outline: '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000, 0 0 3px #000',
  }[a.textShadow] ?? 'none');

  const [v, h] = layout.anchor.split('-');
  const newestTop = layout.stackDirection === 'newest-top';
  chatEl.className = [
    `mode-${layout.mode}`, `v-${v}`, `h-${h}`,
    newestTop ? 'newest-top' : 'newest-bottom',
    a.showTail ? 'tail' : '',
    a.nameOnSeparateLine && layout.mode === 'bubble' ? '' : 'inline-name',
    a.backgroundOpacity === 0 && a.borderOpacity === 0 ? 'no-bg' : '',
  ].filter(Boolean).join(' ');

  roleStyleEl.textContent = buildRoleCss(settings.roles);
  // the platform icon only helps when chats from several platforms are mixed
  document.body.classList.toggle('multi-platform', a.showPlatformIcon && activePlatforms(settings).length > 1);
  renderEditStatus();

  if (prev.timing.autoHide !== timing.autoHide || prev.timing.displaySeconds !== timing.displaySeconds) {
    for (const el of chatEl.children) scheduleRemoval(el);
  }
  trimMessages();

  const login = normalizeChannel(settings.channel);
  if (PREVIEW) {
    channel.login = login;
  } else if (login !== channel.login) {
    channel = { login, id: null };
    loadedEmoteKey = '';
    registry.clear('');
    sevenEvents.close();
    chatEl.replaceChildren();
    chat.connect(login);
  } else if (channel.id) {
    reloadEmotes(false);
  }

  document.getElementById('hint-hotkey').textContent =
    settings.window.hotkeyLock
      ? `${settings.window.hotkeyLock.replace('CommandOrControl', 'Strg').replace('Shift', 'Umschalt')} sperrt das Overlay wieder.`
      : 'Gesperrt wird über die Einstellungen oder das Tray-Symbol.';

}

function buildRoleCss(roles) {
  return ROLE_ORDER.map((role) => {
    const r = roles[role];
    if (!r?.enabled) return '';
    return `.msg.role-${role} {
      --bubble-bg: ${hexToRgba(r.backgroundColor, r.backgroundOpacity)};
      --bubble-border: ${r.borderColor};
      --border-width: ${r.borderWidth}px;
      --role-accent: ${r.borderColor};
      color: ${r.textColor};
    }`;
  }).join('\n');
}

// ---------------------------------------------------------------- emotes

async function reloadEmotes(force) {
  if (!channel.id) return;
  const e = settings.emotes;
  const key = `${channel.id}|${e.sevenTv}|${e.bttv}|${e.ffz}|${e.sevenTvLiveUpdates}`;
  if (!force && key === loadedEmoteKey) return;
  loadedEmoteKey = key;
  const forChannel = channel.id;

  const fresh = new EmoteRegistry();
  const result = await loadThirdPartyEmotes(fresh, channel.id, { sevenTv: e.sevenTv, bttv: e.bttv, ffz: e.ffz });
  if (forChannel !== channel.id) return;
  registry.layers = fresh.layers;
  result.errors.forEach((err) => console.warn(err));

  sevenEvents.close();
  if (e.sevenTv && e.sevenTvLiveUpdates && result.sevenTv.emoteSetId) {
    sevenEvents.connect(result.sevenTv);
  }
  setStatus('connected', channel.login);
}

// ---------------------------------------------------------------- IRC handling

function handleIrc(msg) {
  switch (msg.command) {
    case 'ROOMSTATE': {
      const id = msg.tags['room-id'];
      if (id && id !== channel.id) {
        channel.id = id;
        badges.loadChannel(id).catch((e) => console.warn(e.message));
        reloadEmotes(true);
      }
      break;
    }
    case 'PRIVMSG':
      handlePrivmsg(msg);
      break;
    case 'USERNOTICE':
      if (settings.filters.showEvents) {
        addMessage(buildMessage(msg.tags, msg.params[1] ?? '', { system: msg.tags['system-msg'] || '' }));
      }
      break;
    case 'CLEARCHAT': {
      const user = msg.params[1];
      for (const el of [...chatEl.children]) {
        if (el.dataset.platform !== 'twitch') continue;
        if (!user || el.dataset.user === user.toLowerCase()) removeMessage(el, true);
      }
      break;
    }
    case 'CLEARMSG': {
      const id = msg.tags['target-msg-id'];
      for (const el of [...chatEl.children]) if (el.dataset.id === id) removeMessage(el, true);
      break;
    }
    default:
      break;
  }
}

function isFiltered(login, displayName, text) {
  const f = settings.filters;
  const names = [login, displayName].filter(Boolean).map((n) => n.toLowerCase());
  if (f.ignoredUsers.some((u) => names.includes(u.toLowerCase()))) return true;
  if (f.hideBots && f.botNames.some((u) => names.includes(u.toLowerCase()))) return true;
  return f.hideCommands && /^!/.test(text.trim());
}

function handlePlatformEvent(ev) {
  if (ev.type === 'delete') {
    for (const el of [...chatEl.children]) if (el.dataset.id === `${ev.platform}:${ev.id}`) removeMessage(el, true);
    return;
  }
  if (ev.type === 'delete-user') {
    for (const el of [...chatEl.children]) if (el.dataset.user === `${ev.platform}:${ev.userId}`) removeMessage(el, true);
    return;
  }
  if (ev.event && !settings.filters.showEvents) return;
  const text = (ev.parts ?? []).map((p) => p.text ?? '').join('');
  if (!ev.event && isFiltered(ev.login, ev.displayName, text)) return;
  addMessage(buildPlatformMessage(ev));
}

function handlePrivmsg(msg) {
  const login = (msg.nick || msg.tags.login || '').toLowerCase();
  const text = msg.params[1] ?? '';
  const f = settings.filters;
  if (f.ignoredUsers.some((u) => u.toLowerCase() === login)) return;
  if (f.hideBots && f.botNames.some((u) => u.toLowerCase() === login)) return;
  if (f.hideCommands && /^[!]/.test(text)) return;
  addMessage(buildMessage({ ...msg.tags, login }, text));
}

// ---------------------------------------------------------------- rendering

function buildMessage(tags, rawText, { system = '' } = {}) {
  const { text, action } = parseAction(rawText);
  const login = (tags.login || '').toLowerCase();
  const displayName = tags['display-name'] || login;
  const badgeList = [];
  for (const { set, version } of parseBadgesTag(tags.badges)) {
    const badge = badges.get(set, version);
    if (badge) badgeList.push(badge);
  }
  return renderMessage({
    platform: 'twitch',
    id: tags.id || '',
    user: login,
    roles: resolveRoles(tags, channel.login),
    badges: badgeList,
    name: displayName.toLowerCase() === login || !login ? displayName : `${displayName} (${login})`,
    color: tags.color || defaultNameColor(login),
    fragments: text ? tokenizeMessage(text, tags.emotes, (w) => registry.lookup(w)) : [],
    action,
    system,
    sevenTvUserId: tags['user-id'],
  });
}

/** YouTube / TikTok message from the main process -> overlay element. */
function buildPlatformMessage(ev) {
  const fragments = [];
  for (const part of ev.parts ?? []) {
    if (part.type === 'emote') fragments.push({ type: 'emote', name: part.name, url: part.url, zeroWidth: false, provider: ev.platform });
    else fragments.push(...tokenizeMessage(part.text, '', (w) => registry.lookup(w)));
  }
  return renderMessage({
    platform: ev.platform,
    id: `${ev.platform}:${ev.id}`,
    user: `${ev.platform}:${ev.userId}`,
    roles: ROLE_ORDER.filter((r) => ev.roles?.includes(r)),
    badges: ev.badges ?? [],
    name: ev.displayName,
    color: defaultNameColor(ev.login || ev.displayName),
    fragments,
    action: false,
    system: ev.event ?? '',
  });
}

/**
 * Shared renderer for all platforms.
 * @param {{ platform: string, id: string, user: string, roles: string[], badges: {url:string,title:string}[],
 *   name: string, color: string, fragments: object[], action: boolean, system: string, sevenTvUserId?: string }} m
 */
function renderMessage(m) {
  // events with a user (Super Chat, gifts) keep the user's role look; plain notices don't
  const role = m.system && !m.name ? null : primaryRole(m.roles, settings.roles);
  const roleCfg = role ? settings.roles[role] : null;
  const a = settings.appearance;

  const el = document.createElement('div');
  el.className = 'msg';
  if (role) el.classList.add(`role-${role}`);
  if (roleCfg?.glow) el.classList.add('glow');
  if (m.action) el.classList.add('action');
  if (m.system) el.classList.add('system');
  el.dataset.platform = m.platform;
  el.dataset.user = m.user;
  el.dataset.id = m.id;
  el.dataset.duration = String(settings.timing.displaySeconds * (roleCfg?.durationMultiplier ?? 1) * (m.system ? 1.5 : 1));

  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  el.append(bubble);

  if (m.system) {
    const sys = document.createElement('span');
    sys.className = 'system-text';
    sys.textContent = m.system;
    bubble.append(sys);
    if (!m.fragments.length) return el;
  }

  // --- meta line: platform, badges, role label, name
  const meta = document.createElement('span');
  meta.className = 'meta';

  const icon = document.createElement('span');
  icon.className = `platform-icon platform-${m.platform}`;
  icon.title = PLATFORM_NAMES[m.platform] ?? m.platform;
  meta.append(icon);

  if (a.showBadges) for (const b of m.badges) meta.append(img('badge', b.url, b.title));

  if (roleCfg?.showLabel && roleCfg.label) {
    const label = document.createElement('span');
    label.className = 'role-label';
    label.textContent = roleCfg.label;
    meta.append(label);
  }

  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = m.name;
  let color = m.color;
  if (a.nameColorMode === 'custom') color = a.customNameColor;
  if (roleCfg?.nameColor) color = roleCfg.nameColor;
  if (a.readableNames) color = ensureReadable(color, roleCfg?.enabled ? roleCfg.backgroundColor : a.backgroundColor);
  name.style.color = color;
  if (m.action) el.style.setProperty('--action-color', color);
  meta.append(name);

  const colon = document.createElement('span');
  colon.className = 'colon';
  colon.textContent = m.action ? '' : ':';
  meta.append(colon);
  // an event line already names the user
  if (!m.system) bubble.append(meta);

  // --- body with emotes
  const body = document.createElement('span');
  body.className = 'body';
  if (a.bigEmoteOnly && isEmoteOnly(m.fragments)) el.classList.add('emote-only');
  renderFragments(body, m.fragments);
  bubble.append(body);

  // --- 7TV cosmetics (Twitch only; async, patched in when available)
  const userId = m.sevenTvUserId;
  const e = settings.emotes;
  if (userId && e.sevenTv && (e.sevenTvPaints || e.sevenTvBadges)) {
    cosmetics.forUser(userId).then((c) => {
      if (!c || !el.isConnected) return;
      if (e.sevenTvPaints && c.paint) {
        name.classList.add('painted');
        name.style.backgroundImage = c.paint.backgroundImage;
        name.style.setProperty('--paint-size', c.paint.backgroundSize);
        if (c.paint.filter) name.style.filter = c.paint.filter;
      }
      if (e.sevenTvBadges && a.showBadges && c.badge) {
        meta.insertBefore(img('badge', c.badge.url, c.badge.title), icon.nextSibling);
      }
    });
  }
  return el;
}

function img(className, src, title = '') {
  const i = document.createElement('img');
  i.className = className;
  i.src = src;
  i.alt = title;
  i.title = title;
  i.decoding = 'async';
  i.referrerPolicy = 'no-referrer';
  return i;
}

function renderFragments(body, fragments) {
  let lastStack = null;
  for (const frag of fragments) {
    if (frag.type === 'emote') {
      const emote = img('emote', frag.url, frag.name);
      if (frag.zeroWidth && lastStack) {
        emote.classList.add('zero-width');
        lastStack.append(emote);
        continue;
      }
      const stack = document.createElement('span');
      stack.className = 'emote-stack';
      stack.append(emote);
      body.append(stack);
      lastStack = stack;
    } else {
      if (frag.text.trim()) lastStack = null;
      for (const part of frag.text.split(/(@[\w]+)/)) {
        if (!part) continue;
        if (part.startsWith('@')) {
          const m = document.createElement('span');
          m.className = 'mention';
          m.textContent = part;
          body.append(m);
        } else {
          body.append(document.createTextNode(part));
        }
      }
    }
  }
}

function addSystemMessage(text) {
  addMessage(buildMessage({}, '', { system: text }));
}

// ---------------------------------------------------------------- lifecycle & animation

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function enterKeyframes() {
  if (reducedMotion.matches) return null;
  const [, h] = settings.layout.anchor.split('-');
  const dx = h === 'left' ? -40 : h === 'right' ? 40 : 0;
  const dy = h === 'center' ? 20 : 0;
  switch (settings.timing.animation) {
    case 'slide': return [{ opacity: 0, transform: `translate(${dx}px, ${dy}px)` }, { opacity: 1, transform: 'none' }];
    case 'pop': return [{ opacity: 0, transform: 'scale(0.6)' }, { opacity: 1, transform: 'scale(1.04)', offset: 0.7 }, { opacity: 1, transform: 'none' }];
    case 'fade': return [{ opacity: 0 }, { opacity: 1 }];
    default: return null;
  }
}

function addMessage(el, { animate = true } = {}) {
  chatEl.append(el);
  document.body.classList.add('has-messages');
  const frames = animate ? enterKeyframes() : null;
  if (frames) {
    const [, h] = settings.layout.anchor.split('-');
    el.style.transformOrigin = h === 'right' ? 'right bottom' : h === 'center' ? 'center bottom' : 'left bottom';
    el.animate(frames, { duration: 280, easing: 'cubic-bezier(.2,.9,.3,1.2)' });
  }
  scheduleRemoval(el);
  trimMessages();
}

function scheduleRemoval(el) {
  clearTimeout(el._hideTimer);
  if (!settings.timing.autoHide || el.classList.contains('leaving') || el.dataset.sticky) return;
  const ms = Number(el.dataset.duration || settings.timing.displaySeconds) * 1000;
  el._hideTimer = setTimeout(() => removeMessage(el), ms);
}

function trimMessages() {
  const alive = [...chatEl.children].filter((c) => !c.classList.contains('leaving'));
  const excess = alive.length - settings.layout.maxMessages;
  for (let i = 0; i < excess; i++) removeMessage(alive[i], true);
  trimOverflow();
}

/**
 * Drops the oldest messages while the stack is taller than the window.
 * Without this, a top or middle anchor would push the newest messages out of view.
 */
function trimOverflow() {
  const style = getComputedStyle(chatEl);
  const available = chatEl.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  const gap = parseFloat(style.rowGap) || 0;
  const items = [...chatEl.children];
  let used = items.reduce((sum, el) => sum + el.offsetHeight, 0) + gap * Math.max(0, items.length - 1);
  for (const el of items) {
    if (used <= available + 1 || chatEl.children.length <= 1) break;
    used -= el.offsetHeight + gap;
    clearTimeout(el._hideTimer);
    el.getAnimations().forEach((a) => a.cancel());
    el.remove(); // instantly: it is (partly) outside the visible area anyway
  }
}

new ResizeObserver(() => trimOverflow()).observe(chatEl);

function removeMessage(el, fast = false) {
  if (!el || el.classList.contains('leaving')) return;
  el.classList.add('leaving');
  clearTimeout(el._hideTimer);
  const animate = settings.timing.animation !== 'none';
  const done = () => {
    el.remove();
    if (!chatEl.children.length) document.body.classList.remove('has-messages');
  };
  if (!animate) return done();

  const h = el.offsetHeight;
  const out = el.animate([{ opacity: 1 }, { opacity: 0, transform: settings.timing.animation === 'pop' ? 'scale(0.8)' : 'none' }],
    { duration: fast ? 150 : 400, fill: 'forwards', easing: 'ease-in' });
  out.finished.then(() => el.animate(
    [{ height: `${h}px`, marginBottom: '0px' }, { height: '0px', marginBottom: `-${settings.layout.gap}px` }],
    { duration: 180, fill: 'forwards', easing: 'ease-out' },
  ).finished).then(done, done);
}

// ---------------------------------------------------------------- test messages

const TEST_USERS = {
  broadcaster: { name: 'Streamer', badges: 'broadcaster/1,subscriber/0', color: '#FF4500', text: 'Willkommen im Stream! Schön, dass ihr da seid' },
  moderator: { name: 'ModeratorMax', badges: 'moderator/1,subscriber/12', color: '#00AD03', text: 'Bitte freundlich bleiben im Chat, danke!' },
  vip: { name: 'VipVanessa', badges: 'vip/1', color: '#E005B9', text: 'Was für ein Play, das war richtig stark' },
  subscriber: { name: 'SubSam', badges: 'subscriber/6', color: '#1E90FF', text: 'Sechs Monate dabei und immer noch Spaß' },
  firstMessage: { name: 'NeuerNico', badges: '', color: '#DAA520', text: 'Hi, ich bin zum ersten Mal hier!', first: true },
  viewer: { name: 'ZuschauerZoe', badges: '', color: '#5F9EA0', text: 'Wie heißt das Spiel nochmal? @Streamer' },
};

const PLATFORM_TEST = {
  youtube: { displayName: 'YouTubeYara', roles: ['subscriber'], text: 'Grüße aus dem YouTube-Chat! 👋' },
  tiktok: { displayName: 'TikTokTim', roles: [], text: 'Hallo von TikTok, wie läuft die Runde? 🔥' },
};

function sendTestMessage(kind) {
  addMessage(buildTestMessage(kind));
}

function buildTestMessage(kind, { stableEmote = false } = {}) {
  if (PLATFORM_TEST[kind]) {
    const t = PLATFORM_TEST[kind];
    return buildPlatformMessage({
      platform: kind, id: `test-${Date.now()}-${Math.random()}`, userId: `test-${kind}`, login: t.displayName.toLowerCase(),
      displayName: t.displayName, roles: t.roles, badges: [], parts: [{ type: 'text', text: t.text }],
    });
  }
  const keys = Object.keys(TEST_USERS);
  const role = kind === 'random' || !TEST_USERS[kind] ? keys[Math.floor(Math.random() * keys.length)] : kind;
  const u = { ...TEST_USERS[role] };
  if (role === 'broadcaster' && channel.login) u.name = channel.login;
  const sevenGlobal = [...(registry.layers.get('7tv-channel')?.keys() ?? []), ...(registry.layers.get('7tv-global')?.keys() ?? [])];
  const pick = stableEmote ? (keys.indexOf(role) * 7) % Math.max(1, Math.min(sevenGlobal.length, 40)) : Math.floor(Math.random() * Math.min(sevenGlobal.length, 40));
  const extra = sevenGlobal.length ? ` ${sevenGlobal[pick]}` : '';
  const text = `${u.text} Kappa${extra}`;
  const kappaStart = Array.from(u.text).length + 1;
  return buildMessage({
    login: u.name.toLowerCase(),
    'display-name': u.name,
    color: u.color,
    badges: u.badges,
    emotes: `25:${kappaStart}-${kappaStart + 4}`,
    'first-msg': u.first ? '1' : '0',
    id: `test-${Date.now()}`,
    // the streamer preview uses the real channel id so its 7TV paint/badge shows up
    'user-id': role === 'broadcaster' ? (channel.id || previewChannelId || undefined) : undefined,
  }, text);
}

// ---------------------------------------------------------------- edit mode chrome

function setEditing(editing) {
  document.body.classList.toggle('editing', editing);
}

document.getElementById('btn-settings').addEventListener('click', () => api?.openSettings());
document.getElementById('btn-lock').addEventListener('click', () => api?.setLocked(true));

const grip = document.getElementById('resize-grip');
grip.addEventListener('pointerdown', (ev) => {
  ev.preventDefault();
  grip.setPointerCapture(ev.pointerId);
  const startX = ev.screenX;
  const startY = ev.screenY;
  const startW = window.innerWidth;
  const startH = window.innerHeight;
  let frame = 0;
  const move = (e) => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => api?.resizeOverlay({
      width: Math.max(220, Math.round(startW + e.screenX - startX)),
      height: Math.max(160, Math.round(startH + e.screenY - startY)),
    }));
  };
  const up = () => {
    grip.removeEventListener('pointermove', move);
    grip.removeEventListener('pointerup', up);
    api?.commitBounds();
  };
  grip.addEventListener('pointermove', move);
  grip.addEventListener('pointerup', up);
});

// ---------------------------------------------------------------- boot

// ---------------------------------------------------------------- preview mode

// newest last: if space runs out the plain viewer (shows the base style) stays visible
const PREVIEW_SAMPLES = ['broadcaster', 'moderator', 'vip', 'subscriber', 'viewer'];

function renderPreviewSamples() {
  chatEl.replaceChildren();
  const extra = ['youtube', 'tiktok'].filter((p) => settings.platforms?.[p]);
  const samples = [...PREVIEW_SAMPLES.slice(0, -1), ...extra, PREVIEW_SAMPLES.at(-1)];
  for (const role of samples) {
    const el = buildTestMessage(role, { stableEmote: true });
    el.dataset.sticky = '1';
    addMessage(el, { animate: false });
  }
}

function startPreview() {
  document.body.classList.add('preview');
  let first = true;
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || !event.data) return;
    const { type } = event.data;
    if (type === 'settings') {
      previewChannelId = event.data.channelId || null;
      applySettings(event.data.settings);
      renderPreviewSamples();
      if (first) {
        first = false;
        const e = settings.emotes;
        loadThirdPartyEmotes(registry, null, { sevenTv: e.sevenTv, bttv: e.bttv, ffz: e.ffz }).then(renderPreviewSamples);
      }
    } else if (type === 'test') {
      sendTestMessage(event.data.role);
    } else if (type === 'backdrop') {
      document.body.dataset.scene = event.data.scene || 'sunset';
    }
  });
  window.parent.postMessage({ type: 'preview-ready' }, '*');
}

if (PREVIEW) {
  startPreview();
} else if (api) {
  api.onSettings(applySettings);
  api.onPlatformEvent(handlePlatformEvent);
  api.onPlatformStatus(({ platform, status }) => {
    platformState[platform] = status;
    renderEditStatus();
  });
  api.onTestMessage(sendTestMessage);
  api.onLockState((locked) => setEditing(!locked));
  api.onClear(() => chatEl.replaceChildren());
  api.getInitialState().then(({ settings: s, locked }) => {
    applySettings(s);
    setEditing(!locked);
  });
} else {
  // Opened directly in a browser: settings can be passed as ?channel=name
  const params = new URLSearchParams(location.search);
  applySettings({ channel: params.get('channel') || '' });
}

window.__overlayDebug = { sendTestMessage, registry, cosmetics, get settings() { return settings; } };
