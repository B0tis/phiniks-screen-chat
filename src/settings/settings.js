import {
  ROLE_ORDER, ROLE_LABELS, DEFAULT_SETTINGS, getPath, setPath, normalizeChannel, normalizeYouTube, normalizeTikTok, activePlatforms,
} from '../shared/defaults.js';
import { normalizeGiveawayUrl } from '../shared/giveaway.js';
import { parseYouTubeInput } from '../main/platforms/youtube.js';
import { splitAnchor, withHorizontal, withVertical, HORIZONTALS, VERTICALS } from '../shared/geometry.js';
import { hexToRgba } from '../overlay/lib/colors.js';
import { PRESETS, presetMatches } from './presets.js';

const api = window.tsc;
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

let state = null;
let locked = true;
let visible = true;
let pushTimer = null;
let displays = [];
let selectedDisplayId = null;
let channelInfo = null; // { id, displayName, logo }
let lastStatus = { status: 'idle' };
let connecting = false;
let platformStatus = { youtube: { status: 'idle' }, tiktok: { status: 'idle' } };

// ================================================================= helpers

const decimal = (n) => String(Math.round(n * 100) / 100).replace('.', ',');

function formatOutput(out, value) {
  if (out.hasAttribute('data-percent')) return `${Math.round(value * 100)} %`;
  return `${out.dataset.prefix ?? ''}${decimal(value)}${out.dataset.unit ?? ''}`;
}

function accelToKeys(accel) {
  const names = { CommandOrControl: 'Strg', Control: 'Strg', Shift: 'Umschalt', Alt: 'Alt', Space: 'Leertaste', Plus: '+', Escape: 'Esc' };
  return accel ? accel.split('+').map((k) => names[k] ?? k) : [];
}
const accelText = (accel) => accelToKeys(accel).join('+');

/** Screen reader announcement for actions that have no visible text change near the focus. */
function announce(text) {
  const el = $('#announcer');
  el.textContent = '';
  setTimeout(() => { el.textContent = text; }, 40);
}

/** Only touches the DOM when the text really changes (keeps live regions quiet). */
function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

const SVG_ICON = (id) => `<svg class="icon" aria-hidden="true" focusable="false"><use href="#${id}"/></svg>`;

// ================================================================= tabs

function selectTab(tab, { focus = false } = {}) {
  for (const t of $$('[role="tab"]', $('#tabs'))) {
    const active = t === tab;
    t.setAttribute('aria-selected', String(active));
    t.tabIndex = active ? 0 : -1;
    $(`#${t.getAttribute('aria-controls')}`).hidden = !active;
  }
  $('#panel-title').textContent = tab.textContent.trim();
  $('#content').scrollTop = 0;
  if (document.scrollingElement.scrollTop > 0) window.scrollTo(0, 0);
  if (focus) tab.focus();
  localStorage.setItem('tab', tab.id);
}

function bindTabs() {
  const tabs = $$('[role="tab"]', $('#tabs'));
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', (e) => {
      const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      selectTab(tabs[(next + tabs.length) % tabs.length], { focus: true });
    });
  });
  const saved = $(`#${localStorage.getItem('tab')}`);
  if (saved?.getAttribute('role') === 'tab') selectTab(saved);
}

// ================================================================= field binding

function readField(el) {
  if (el.type === 'checkbox') return el.checked;
  if (el.type === 'radio') return el.value;
  if (el.type === 'range' || el.type === 'number' || el.dataset.type === 'number') return Number(el.value);
  if (el.dataset.type === 'list') return el.value.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
  return el.value;
}

function writeField(el, value) {
  if (el.type === 'checkbox') el.checked = !!value;
  else if (el.type === 'radio') el.checked = el.value === String(value);
  else if (el.dataset.type === 'list') el.value = (value ?? []).join('\n');
  else el.value = value ?? '';
}

function bindFields(root = document) {
  for (const el of $$('[data-key]', root)) {
    if (el.closest('template')) continue;
    const evt = el.tagName === 'SELECT' || el.type === 'checkbox' || el.type === 'radio' ? 'change' : 'input';
    el.addEventListener(evt, () => update(el.dataset.key, readField(el)));
  }
}

function setRowEnabled(row, on) {
  row.classList.toggle('is-disabled', !on);
  for (const input of $$('input, select, textarea', row)) {
    input.disabled = !on;
    if (on) input.removeAttribute('aria-description');
    else if (row.dataset.dependsReason) input.setAttribute('aria-description', row.dataset.dependsReason);
  }
}

function refreshDependencies() {
  for (const row of $$('[data-depends]')) setRowEnabled(row, !!getPath(state, row.dataset.depends));
  for (const row of $$('[data-depends-value]')) {
    const [path, value] = row.dataset.dependsValue.split('=');
    setRowEnabled(row, String(getPath(state, path)) === value);
  }
}

/** Writes value labels only when they change, so screen readers aren't flooded while dragging. */
function setOutput(out, text) {
  if (out.textContent !== text) out.textContent = text;
  const range = out.previousElementSibling;
  if (range?.type === 'range') range.setAttribute('aria-valuetext', text);
}

function refreshOutputs() {
  for (const out of $$('output[data-for]')) setOutput(out, formatOutput(out, getPath(state, out.dataset.for)));
}

function previewCaption() {
  setText($('#preview-caption'), state.timing.autoHide
    ? `Verkleinerte Vorschau. Im Overlay bleibt jede Nachricht ${decimal(state.timing.displaySeconds)} Sekunden stehen.`
    : 'Verkleinerte Vorschau. Im Overlay bleiben Nachrichten stehen, bis neue sie verdrängen.');
}

function refreshFields() {
  for (const el of $$('[data-key]')) {
    const typing = el === document.activeElement && !['checkbox', 'range', 'radio'].includes(el.type);
    if (!typing) writeField(el, getPath(state, el.dataset.key));
  }
  refreshOutputs();
  refreshDependencies();
  refreshPlacement();
  refreshFont();
  previewCaption();
  document.body.classList.toggle('needs-channel', activePlatforms(state).length === 0);
  refreshPlatforms();

  refreshPresets();
  refreshRoles();
  refreshHotkeys();
  refreshChannelButton();
  showLock(locked);
  showSidebarStatus();
  renderMap();
}

function update(path, value) {
  state = setPath(state, path, value);
  refreshOutputs();
  refreshDependencies();
  refreshPresets();
  refreshRoles();
  if (path.startsWith('timing.')) previewCaption();
  if (path === 'appearance.fontFamily') refreshFont();
  if (path === 'window.clickThrough') showLock(locked);
  syncPreview();
  clearTimeout(pushTimer);
  pushTimer = setTimeout(flushSettings, 120);
}

/** Sends pending changes right away. Needed before actions whose reply carries settings back (e.g. docking). */
async function flushSettings() {
  clearTimeout(pushTimer);
  pushTimer = null;
  showSaving();
  await api.setSettings(state);
  showSaved();
}

function refreshFont() {
  $('#f-font').style.fontFamily = `"${state.appearance.fontFamily}", var(--font)`;
}

// ================================================================= save feedback & toast

let saveFadeTimer = null;
function showSaving() {
  const el = $('#save-state');
  clearTimeout(saveFadeTimer);
  el.classList.remove('fade');
  el.textContent = 'Wird gespeichert …';
}
function showSaved() {
  const el = $('#save-state');
  el.innerHTML = `${SVG_ICON('i-check')}Gespeichert`;
  saveFadeTimer = setTimeout(() => el.classList.add('fade'), 1800);
}

const TOAST_MS = 30000;
let toastTimer = null;
let toastAction = null;
let toastIsUndo = false;
let toastReturnFocus = null;

function hideToast() {
  clearTimeout(toastTimer);
  $('#toast').classList.remove('show');
  toastAction = null;
  toastIsUndo = false;
}

function armToastTimer() {
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, TOAST_MS);
}

/**
 * Message bar above the content. `onUndo` adds "Rückgängig" (also Ctrl+Z);
 * `action` adds any other button: { label, run }.
 */
function toast(text, onUndo, action) {
  toastReturnFocus = document.activeElement;
  toastIsUndo = !!onUndo;
  toastAction = onUndo ?? action?.run ?? null;
  const btn = $('#toast-action');
  btn.hidden = !toastAction;
  btn.textContent = onUndo ? 'Rückgängig (Strg+Z)' : action?.label ?? '';
  const el = $('#toast');
  el.classList.add('show');
  // set the text after the bar is visible, otherwise screen readers may skip it
  $('#toast-text').textContent = '';
  requestAnimationFrame(() => { $('#toast-text').textContent = text; });
  armToastTimer();
}

async function runToastAction() {
  const run = toastAction;
  const wasUndo = toastIsUndo;
  if (!run) return;
  hideToast();
  await run();
  if (wasUndo) announce('Rückgängig gemacht.');
  if (toastReturnFocus?.isConnected) toastReturnFocus.focus();
}

function bindToast() {
  const el = $('#toast');
  el.addEventListener('mouseenter', () => clearTimeout(toastTimer));
  el.addEventListener('mouseleave', () => { if (el.classList.contains('show')) armToastTimer(); });
  el.addEventListener('focusin', () => clearTimeout(toastTimer));
  el.addEventListener('focusout', () => { if (el.classList.contains('show')) armToastTimer(); });
  $('#toast-action').addEventListener('click', runToastAction);
  $('#toast-close').addEventListener('click', () => {
    hideToast();
    if (toastReturnFocus?.isConnected) toastReturnFocus.focus();
  });
  window.addEventListener('keydown', (e) => {
    const editing = e.target.matches?.('input[type="text"], input[type="number"], textarea');
    if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'z' && toastIsUndo && !editing) {
      e.preventDefault();
      runToastAction();
    }
  });
}

async function restore(snapshot) {
  state = snapshot;
  refreshFields();
  syncPreview();
  await flushSettings();
}

/** Puts the given settings back to their defaults, with undo. */
function resetKeys(keys, what) {
  const before = structuredClone(state);
  for (const key of keys) state = setPath(state, key, structuredClone(getPath(DEFAULT_SETTINGS, key)));
  refreshFields();
  syncPreview();
  flushSettings();
  toast(`${what} auf Standard zurückgesetzt.`, () => restore(before));
}

function bindGroupResets() {
  for (const group of $$('[data-reset-group]')) {
    const title = $('.group-title, .summary-title', group);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-small btn-quiet group-reset';
    btn.textContent = 'Standard';
    btn.setAttribute('aria-label', `${title.textContent}: auf Standard zurücksetzen`);
    btn.addEventListener('click', () => {
      const keys = [...new Set($$('[data-key]', group).map((el) => el.dataset.key))];
      resetKeys(keys, `„${title.textContent}“`);
    });
    if (group.tagName === 'DETAILS') {
      group.append(btn);
    } else {
      const head = document.createElement('div');
      head.className = 'group-head';
      title.replaceWith(head);
      head.append(title, btn);
    }
  }
}

// ================================================================= live preview

const previewFrame = $('#preview');
let previewRaf = 0;

function syncPreview() {
  if (!state || !previewFrame.contentWindow) return;
  cancelAnimationFrame(previewRaf);
  previewRaf = requestAnimationFrame(() => {
    const win = previewFrame.contentWindow;
    win.postMessage({ type: 'settings', settings: state, channelId: channelInfo?.id ?? null }, '*');
    win.postMessage({ type: 'backdrop', scene: localStorage.getItem('scene') || 'sunset' }, '*');
  });
}

window.addEventListener('message', (e) => {
  if (e.source === previewFrame.contentWindow && e.data?.type === 'preview-ready') syncPreview();
});
previewFrame.addEventListener('load', syncPreview);

function bindScenes() {
  const saved = localStorage.getItem('scene') || 'sunset';
  for (const r of $$('#scene-picker input')) {
    r.checked = r.value === saved;
    r.addEventListener('change', () => {
      localStorage.setItem('scene', r.value);
      previewFrame.contentWindow?.postMessage({ type: 'backdrop', scene: r.value }, '*');
    });
  }
}

// ================================================================= presets

function bubbleStyle(values, base) {
  const v = (k) => values[k] ?? getPath(base, k);
  const shadow = v('appearance.textShadow');
  return [
    `background:${hexToRgba(v('appearance.backgroundColor'), v('appearance.backgroundOpacity'))}`,
    `border:${Math.min(2, v('appearance.borderWidth'))}px solid ${hexToRgba(v('appearance.borderColor'), v('appearance.borderOpacity'))}`,
    `border-radius:${Math.min(12, v('appearance.borderRadius'))}px`,
    `color:${v('appearance.textColor')}`,
    shadow === 'outline' ? 'text-shadow:-1px -1px 0 #000,1px -1px 0 #000,-1px 1px 0 #000,1px 1px 0 #000'
      : shadow === 'soft' ? 'text-shadow:0 1px 2px rgba(0,0,0,.8)' : '',
  ].join(';');
}

function buildPresets() {
  $$('[data-presets]').forEach((wrap, w) => {
    for (const preset of PRESETS) {
      const item = document.createElement('div');
      item.className = 'preset-item';
      item.setAttribute('role', 'listitem');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset';
      btn.dataset.preset = preset.id;
      const descId = `preset-desc-${w}-${preset.id}`;
      btn.innerHTML = `<span class="preset-swatch" aria-hidden="true"><span class="preset-bubble"></span></span><span class="preset-name"></span><span class="preset-desc" id="${descId}"></span>`;
      $('.preset-bubble', btn).textContent = 'Hi Chat!';
      $('.preset-name', btn).textContent = preset.name;
      $('.preset-desc', btn).textContent = preset.description;
      btn.setAttribute('aria-label', `Stil ${preset.name}`);
      btn.setAttribute('aria-describedby', descId);
      btn.addEventListener('click', () => applyPreset(preset));
      item.append(btn);
      wrap.append(item);
    }
  });
}

function refreshPresets() {
  for (const btn of $$('.preset')) {
    const preset = PRESETS.find((p) => p.id === btn.dataset.preset);
    $('.preset-bubble', btn).style.cssText = bubbleStyle(preset.values, state);
    btn.setAttribute('aria-pressed', String(presetMatches(preset, state, getPath)));
  }
}

function applyPreset(preset) {
  const before = structuredClone(state);
  for (const [path, value] of Object.entries(preset.values)) state = setPath(state, path, value);
  refreshFields();
  syncPreview();
  flushSettings();
  toast(`Stil „${preset.name}“ übernommen. Rollen behalten ihre Farben.`, () => restore(before));
}

// ================================================================= roles

const ROLE_SAMPLE_NAMES = { broadcaster: 'Streamer', moderator: 'ModeratorMax', vip: 'VipVanessa', subscriber: 'SubSam', firstMessage: 'NeuerNico' };

function buildRoles() {
  const container = $('#roles');
  const template = $('#role-template');
  for (const role of ROLE_ORDER) {
    const name = ROLE_LABELS[role];
    const card = template.content.firstElementChild.cloneNode(true);
    card.dataset.role = role;
    const title = $('.role-title', card);
    title.textContent = name;
    title.id = `role-title-${role}`;
    card.setAttribute('aria-labelledby', title.id);
    const summary = $('.role-summary', card);
    summary.id = `role-summary-${role}`;

    for (const el of $$('[data-role-key]', card)) el.dataset.key = `roles.${role}.${el.dataset.roleKey}`;
    for (const el of $$('[data-role-out]', card)) el.dataset.for = `roles.${role}.${el.dataset.roleOut}`;
    for (const el of $$('[data-a11y]', card)) el.setAttribute('aria-label', `${name}: ${el.dataset.a11y}`);

    const enabled = $('[data-role-key="enabled"]', card);
    enabled.setAttribute('aria-label', `${name} hervorheben`);
    enabled.setAttribute('aria-describedby', summary.id);

    const body = $('.role-body', card);
    body.id = `role-body-${role}`;
    const toggle = $('.role-toggle', card);
    toggle.setAttribute('aria-controls', body.id);
    toggle.setAttribute('aria-label', `${name} anpassen`);
    toggle.addEventListener('click', () => {
      const open = body.hidden;
      body.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
    });
    const test = $('.role-test', card);
    test.setAttribute('aria-label', `Im Overlay testen: ${name}`);
    test.addEventListener('click', () => sendTest(role));
    const reset = $('.role-reset', card);
    reset.setAttribute('aria-label', `Auf Standard zurücksetzen: ${name}`);
    reset.addEventListener('click', () => resetKeys([`roles.${role}`], name));

    const nameToggle = $('.name-color-toggle', card);
    const namePicker = $('.name-color', card);
    const updateNameColor = () => {
      namePicker.disabled = !nameToggle.checked;
      update(`roles.${role}.nameColor`, nameToggle.checked ? namePicker.value : '');
    };
    nameToggle.addEventListener('change', updateNameColor);
    namePicker.addEventListener('input', updateNameColor);

    container.append(card);
  }
}

function roleSummary(r) {
  if (!r.enabled) return 'Aus. Wird wie alle anderen dargestellt.';
  const parts = [];
  if (r.showLabel && r.label) parts.push(`Kennzeichen „${r.label}“`);
  if (r.glow) parts.push('leuchtet');
  if (r.nameColor) parts.push('eigene Namensfarbe');
  if (r.durationMultiplier !== 1) parts.push(`${decimal(r.durationMultiplier)}× so lange sichtbar`);
  const text = parts.length ? parts.join(', ') : 'eigene Farben';
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

function refreshRoles() {
  for (const card of $$('.role')) {
    const role = card.dataset.role;
    const r = state.roles[role];
    card.classList.toggle('off', !r.enabled);
    const summary = $('.role-summary', card);
    const text = roleSummary(r);
    if (summary.textContent !== text) summary.textContent = text;

    const sample = $('.role-sample', card);
    sample.style.background = hexToRgba(r.backgroundColor, r.backgroundOpacity);
    sample.style.borderColor = r.borderColor;
    sample.style.boxShadow = r.glow ? `0 0 10px -2px ${r.borderColor}` : 'none';
    const label = $('.role-sample-label', card);
    label.textContent = r.label;
    label.hidden = !(r.showLabel && r.label);
    label.style.background = r.borderColor;
    const name = $('.role-sample-name', card);
    name.textContent = role === 'broadcaster' && channelInfo ? channelInfo.displayName : ROLE_SAMPLE_NAMES[role];
    name.style.color = r.nameColor || r.textColor;

    const nameToggle = $('.name-color-toggle', card);
    const namePicker = $('.name-color', card);
    if (document.activeElement !== namePicker) {
      nameToggle.checked = !!r.nameColor;
      namePicker.disabled = !r.nameColor;
      namePicker.value = r.nameColor || r.borderColor;
    }
  }
}

function sendTest(role) {
  if (!visible) {
    toast('Das Overlay ist gerade ausgeblendet, die Testnachricht wäre nicht zu sehen.', null, {
      label: 'Einblenden und senden',
      run: () => { api.toggleVisible(); setTimeout(() => api.sendTestMessage(role), 150); },
    });
    return;
  }
  api.sendTestMessage(role);
  const name = { viewer: 'Zuschauer', youtube: 'YouTube-Zuschauer', tiktok: 'TikTok-Zuschauer' }[role] ?? ROLE_LABELS[role] ?? role;
  announce(`Testnachricht als ${name} gesendet.`);
}

// ================================================================= channel

const STATUS_TEXT = {
  idle: () => 'Noch nicht verbunden',
  connecting: () => 'Verbinde mit dem Chat …',
  connected: (s) => (s.emotes ? `Verbunden. ${s.emotes} Emotes geladen.` : 'Verbunden.'),
  reconnecting: (s) => `Verbindung unterbrochen. Nächster Versuch in ${s.detail}.`,
  error: (s) => `Twitch hat die Verbindung abgelehnt. Prüfe den Kanalnamen oder versuche es gleich noch einmal.${s.detail ? ` (${s.detail})` : ''}`,
};
const STATUS_SHORT = {
  idle: 'nicht verbunden',
  connecting: 'verbindet …',
  connected: 'verbunden',
  reconnecting: 'getrennt, neuer Versuch läuft',
  error: 'Fehler, siehe Start',
};

function showStatus(status) {
  lastStatus = status ?? { status: 'idle' };
  $('#status-dot').className = `dot ${lastStatus.status}`;
  setText($('#status-text'), (STATUS_TEXT[lastStatus.status] ?? (() => lastStatus.text ?? ''))(lastStatus));
  showSidebarStatus();
}

const PLATFORM_NAMES = { twitch: 'Twitch', youtube: 'YouTube', tiktok: 'TikTok' };
const PLATFORM_SHORT = {
  idle: 'nicht verbunden',
  connecting: 'verbindet …',
  connected: 'verbunden',
  offline: 'wartet auf den Stream',
  reconnecting: 'getrennt, neuer Versuch läuft',
  error: 'Fehler, siehe Start',
};

function showSidebarStatus() {
  if (!state) return;
  const active = activePlatforms(state);
  for (const li of $$('#side-platforms li')) {
    const p = li.dataset.platform;
    const on = p === 'none' ? active.length === 0 : active.includes(p);
    li.hidden = !on;
    if (!on || p === 'none') continue;
    const st = p === 'twitch' ? lastStatus : platformStatus[p] ?? { status: 'idle' };
    $('.dot', li).className = `dot ${st.status === 'offline' ? 'idle' : st.status}`;
    const label = p === 'twitch' ? (channelInfo?.displayName ?? state.channel) : PLATFORM_NAMES[p];
    setText($('.state-text', li), `${label}: ${(p === 'twitch' ? STATUS_SHORT : PLATFORM_SHORT)[st.status] ?? st.status}`);
  }
  for (const chip of $$('[data-test="youtube"], [data-test="tiktok"]')) chip.hidden = !active.includes(chip.dataset.test);
}

// ================================================================= YouTube & TikTok

const PLATFORM_STATUS_TEXT = {
  youtube: {
    connecting: () => 'Suche den Livestream …',
    connected: (d) => (d ? `Verbunden mit „${d}“.` : 'Verbunden mit dem Live-Chat.'),
    offline: () => 'Gerade nicht live. Das Overlay verbindet sich von selbst, sobald der Stream startet.',
    reconnecting: () => 'Verbindung unterbrochen. Neuer Versuch läuft.',
    error: (d) => ({
      'not-found': 'Diesen YouTube-Kanal gibt es nicht. Prüfe die Schreibweise.',
      invalid: 'Das sieht nicht nach einem YouTube-Kanal oder Livestream aus.',
      'no-chat': 'Der Livestream hat keinen öffentlichen Chat. Neuer Versuch in einer Minute.',
    }[d] ?? 'YouTube antwortet gerade nicht. Neuer Versuch läuft.'),
  },
  tiktok: {
    connecting: () => 'Verbinde mit TikTok LIVE …',
    connected: () => 'Verbunden mit dem Live-Chat.',
    offline: () => 'Gerade nicht live. Das Overlay verbindet sich von selbst, sobald du live gehst.',
    reconnecting: (d) => (d === 'rate-limit'
      ? 'Zu viele Verbindungsversuche. Neuer Versuch in zwei Minuten.'
      : 'Verbindung fehlgeschlagen. Neuer Versuch in 30 Sekunden.'),
    error: (d) => (d === 'not-found'
      ? 'Diesen TikTok-Account gibt es nicht. Prüfe die Schreibweise.'
      : 'Die TikTok-Verbindung konnte nicht gestartet werden.'),
  },
};

const PLATFORM_NORMALIZE = { youtube: normalizeYouTube, tiktok: normalizeTikTok };
const PLATFORM_VALIDATE = {
  youtube: (v) => (parseYouTubeInput(v) ? '' : 'Gib einen YouTube-Kanal (@name) oder den Link zu einem Livestream ein.'),
  tiktok: (v) => (/^[a-z0-9._]{2,24}$/.test(v) ? '' : 'TikTok-Namen bestehen nur aus Buchstaben, Ziffern, Punkt und Unterstrich.'),
};

function refreshPlatforms() {
  for (const block of $$('.platform-block')) {
    const p = block.dataset.platform;
    const input = $('.platform-input', block);
    const value = state.platforms[p];
    if (document.activeElement !== input && !input.dataset.dirty) input.value = value;
    const typed = PLATFORM_NORMALIZE[p](input.value);
    const same = !!value && typed === value;
    const btn = $('.platform-connect', block);
    btn.textContent = same ? 'Trennen' : 'Verbinden';
    btn.classList.toggle('btn-primary', !same);
    btn.dataset.mode = same ? 'disconnect' : 'connect';
    btn.setAttribute('aria-label', `${same ? 'Trennen' : 'Verbinden'}: ${PLATFORM_NAMES[p]}`);

    const st = platformStatus[p] ?? { status: 'idle' };
    const line = $('.platform-status', block);
    line.hidden = !value || st.status === 'idle';
    $('.dot', line).className = `dot ${st.status === 'offline' ? 'idle' : st.status}`;
    let text = PLATFORM_STATUS_TEXT[p][st.status]?.(st.detail) ?? '';
    if (st.status === 'connected') text += ` ${activityText(st)}`;
    setText($(`#${p}-status`), text);
  }
  showSidebarStatus();
}

/** "3 Nachrichten empfangen, die letzte vor 40 Sekunden." */
function activityText({ count = 0, lastAt = 0 }) {
  if (!count) return 'Seit dem Verbinden ist noch keine neue Nachricht gekommen.';
  const secs = Math.max(0, Math.round((Date.now() - lastAt) / 1000));
  const ago = secs < 5 ? 'gerade eben'
    : secs < 60 ? `vor ${secs} Sekunden`
      : `vor ${Math.round(secs / 60)} ${Math.round(secs / 60) === 1 ? 'Minute' : 'Minuten'}`;
  return `${count} ${count === 1 ? 'Nachricht' : 'Nachrichten'} empfangen, die letzte ${ago}.`;
}

function platformError(p, text) {
  const el = $(`#${p}-error`);
  el.textContent = text;
  el.hidden = !text;
  $(`#${p}-input`).setAttribute('aria-invalid', String(!!text));
}

async function connectPlatform(p) {
  const input = $(`#${p}-input`);
  const value = PLATFORM_NORMALIZE[p](input.value);
  if (!value) return platformError(p, `Gib einen ${PLATFORM_NAMES[p]}-Namen ein.`);
  const problem = PLATFORM_VALIDATE[p](value);
  if (problem) return platformError(p, problem);
  platformError(p, '');
  input.value = value;
  delete input.dataset.dirty;
  platformStatus[p] = { status: 'connecting' };
  update(`platforms.${p}`, value);
  await flushSettings();
  document.body.classList.remove('needs-channel');
  refreshPlatforms();
  syncPreview();
  announce(`${PLATFORM_NAMES[p]} wird verbunden.`);
}

async function disconnectPlatform(p) {
  const before = structuredClone(state);
  update(`platforms.${p}`, '');
  await flushSettings();
  $(`#${p}-input`).value = '';
  refreshPlatforms();
  document.body.classList.toggle('needs-channel', activePlatforms(state).length === 0);
  syncPreview();
  toast(`${PLATFORM_NAMES[p]} getrennt.`, async () => {
    await restore(before);
    refreshPlatforms();
  });
}

function bindPlatforms() {
  for (const block of $$('.platform-block')) {
    const p = block.dataset.platform;
    const input = $('.platform-input', block);
    const btn = $('.platform-connect', block);
    btn.addEventListener('click', () => (btn.dataset.mode === 'disconnect' ? disconnectPlatform(p) : connectPlatform(p)));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') connectPlatform(p); });
    input.addEventListener('input', () => {
      input.dataset.dirty = '1';
      platformError(p, '');
      refreshPlatforms();
    });
  }
}

function showChannelCard() {
  const card = $('#channel-card');
  if (!state.channel) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  $('#channel-name').textContent = channelInfo?.displayName ?? state.channel;
  const avatar = $('#channel-avatar');
  if (channelInfo?.logo) avatar.src = channelInfo.logo;
  else avatar.removeAttribute('src');
  showSidebarStatus();
}

/** "Verbinden" only makes sense when the field holds something other than the current channel. */
function refreshChannelButton() {
  if (connecting) return;
  const input = $('#channel-input');
  const btn = $('#btn-connect');
  const typed = normalizeChannel(input.value);
  const same = !!state.channel && typed === state.channel;
  btn.textContent = same ? 'Trennen' : 'Verbinden';
  btn.classList.toggle('btn-primary', !same);
  btn.dataset.mode = same ? 'disconnect' : 'connect';
  $('#channel-pending').hidden = same || !typed || !$('#channel-error').hidden;
}

async function lookupChannel(login) {
  const res = await fetch(`https://api.ivr.fi/v2/twitch/user?login=${encodeURIComponent(login)}`);
  if (!res.ok) throw new Error(String(res.status));
  const [user] = await res.json();
  return user ? { id: user.id, displayName: user.displayName || login, logo: user.logo } : null;
}

function channelError(text) {
  const el = $('#channel-error');
  el.textContent = text;
  el.hidden = !text;
  $('#channel-input').setAttribute('aria-invalid', String(!!text));
  if (text) $('#channel-pending').hidden = true;
}

async function disconnectChannel() {
  const before = structuredClone(state);
  update('channel', '');
  await flushSettings();
  $('#channel-input').value = '';
  channelInfo = null;
  showChannelCard();
  refreshChannelButton();
  document.body.classList.toggle('needs-channel', activePlatforms(state).length === 0);
  toast('Kanal getrennt. Das Overlay zeigt keinen Chat mehr.', async () => {
    await restore(before);
    $('#channel-input').value = before.channel;
    showChannelCard();
    refreshChannelButton();
    lookupChannel(before.channel).then((info) => { channelInfo = info; showChannelCard(); syncPreview(); }).catch(() => {});
  });
}

async function connectChannel() {
  if (connecting) return;
  const input = $('#channel-input');
  const login = normalizeChannel(input.value);
  input.value = login;
  if (!login) return channelError('Gib den Namen eines Twitch-Kanals ein.');
  if (!/^[a-z0-9_]{2,25}$/.test(login)) return channelError('Kanalnamen bestehen nur aus Buchstaben, Ziffern und Unterstrichen.');
  if (login === state.channel) return refreshChannelButton();

  const btn = $('#btn-connect');
  connecting = true;
  btn.setAttribute('aria-disabled', 'true');
  btn.textContent = 'Prüfe …';
  channelError('');
  $('#channel-pending').hidden = true;
  try {
    const info = await lookupChannel(login);
    if (!info) {
      channelError(`Den Kanal „${login}“ gibt es nicht. Prüfe die Schreibweise.`);
      return;
    }
    channelInfo = info;
  } catch {
    channelInfo = null; // lookup service unreachable: connect anyway, Twitch decides
  } finally {
    connecting = false;
    btn.removeAttribute('aria-disabled');
    refreshChannelButton();
  }
  if (!$('#channel-error').hidden) return;
  document.body.classList.remove('needs-channel');
  update('channel', login);
  await flushSettings();
  document.body.classList.remove('needs-channel');
  showChannelCard();
  refreshChannelButton();
  refreshRoles();
  syncPreview();
  announce(`Kanal ${channelInfo?.displayName ?? login} übernommen.`);
}

// ================================================================= lock & visibility

function showLock(value) {
  locked = value;
  const btn = $('#btn-lock');
  const wasLocked = btn.dataset.locked;
  btn.classList.toggle('btn-primary', !locked);
  btn.dataset.locked = String(locked);
  if (wasLocked !== String(locked)) btn.innerHTML = locked
    ? `${SVG_ICON('i-move')}Overlay verschieben`
    : `${SVG_ICON('i-lock')}Fertig und sperren`;
  const through = state?.window.clickThrough ?? true;
  setText($('#lock-hint'), locked
    ? (through ? 'Gesperrt. Klicks gehen ans Spiel.' : 'Gesperrt. Das Overlay fängt Klicks ab.')
    : 'Entsperrt. Ziehe das Overlay an der oberen Leiste, unten rechts änderst du die Größe.');
  const hk = state?.window.hotkeyLock;
  const hint = $('#lock-hotkey');
  if (hint.dataset.accel === (hk ?? '')) return;
  hint.dataset.accel = hk ?? '';
  hint.replaceChildren();
  if (hk) {
    hint.append('Kürzel: ');
    accelToKeys(hk).forEach((k, i) => {
      if (i) hint.append('+');
      hint.append(Object.assign(document.createElement('kbd'), { textContent: k }));
    });
  }
}

function showVisible(value) {
  visible = value;
  setText($('#visibility-text'), visible ? 'Sichtbar' : 'Ausgeblendet');
  const btn = $('#btn-visibility');
  btn.textContent = visible ? 'Ausblenden' : 'Einblenden';
  btn.setAttribute('aria-label', visible ? 'Overlay ausblenden' : 'Overlay einblenden');
}

// ================================================================= placement

function overlayDisplay() {
  const b = state?.window.bounds;
  if (!b || !displays.length) return displays.find((d) => d.current) ?? displays[0];
  let best = displays[0];
  let bestArea = -1;
  for (const d of displays) {
    const w = Math.max(0, Math.min(b.x + b.width, d.bounds.x + d.bounds.width) - Math.max(b.x, d.bounds.x));
    const h = Math.max(0, Math.min(b.y + b.height, d.bounds.y + d.bounds.height) - Math.max(b.y, d.bounds.y));
    if (w * h > bestArea) { bestArea = w * h; best = d; }
  }
  return best;
}

function refreshPlacement() {
  const { h, v } = splitAnchor(state.layout.anchor);
  for (const r of $$('[data-side-picker] input')) r.checked = r.value === h;
  for (const r of $$('#vside-picker input')) r.checked = r.value === v;

  const b = state.window.bounds;
  if (!b) return;
  for (const [id, key] of [['bounds-x', 'x'], ['bounds-y', 'y'], ['bounds-w', 'width'], ['bounds-h', 'height']]) {
    if (document.activeElement !== $(`#${id}`)) $(`#${id}`).value = b[key];
  }
  const d = overlayDisplay();
  for (const [id, key, dim] of [['f-win-w', 'width', 'width'], ['f-win-h', 'height', 'height']]) {
    const range = $(`#${id}`);
    if (d) range.max = String(d.workArea[dim]);
    if (!range.matches(':active') && document.activeElement !== range) range.value = b[key];
    setOutput($(`#out-${id.slice(2)}`), `${Math.round(Number(range.value))} px`);
  }
}

async function dockTo(anchor, displayId) {
  update('layout.anchor', anchor);
  await flushSettings();
  await api.snapOverlay({ anchor, displayId, margin: state.window.snapMargin });
  announce('Position übernommen.');
}

async function dockSide(h) {
  const anchor = withHorizontal(state.layout.anchor, h);
  update('layout.anchor', anchor);
  await flushSettings();
  // same monitor, same height: only move the window sideways
  await api.snapOverlay({ anchor, margin: state.window.snapMargin, horizontalOnly: true });
}

async function dockVertical(v) {
  const anchor = withVertical(state.layout.anchor, v);
  update('layout.anchor', anchor);
  await flushSettings();
  await api.snapOverlay({ anchor, margin: state.window.snapMargin, verticalOnly: true });
}

/** Resizes the overlay and keeps the edge it is docked to in place. */
function resizeOverlay(width, height) {
  const b = state.window.bounds;
  if (!b) return;
  const { h, v } = splitAnchor(state.layout.anchor);
  const x = h === 'right' ? b.x + b.width - width : h === 'center' ? b.x + Math.round((b.width - width) / 2) : b.x;
  const y = v === 'bottom' ? b.y + b.height - height : v === 'middle' ? b.y + Math.round((b.height - height) / 2) : b.y;
  api.setOverlayBounds({ x, y, width, height });
}

function bindPlacement() {
  for (const r of $$('[data-side-picker] input')) {
    r.addEventListener('change', () => dockSide(r.value));
    // clicking the already chosen side re-docks (e.g. after dragging the overlay by hand)
    r.addEventListener('click', () => { if (r.value === splitAnchor(state.layout.anchor).h) dockSide(r.value); });
  }
  for (const r of $$('#vside-picker input')) {
    r.addEventListener('change', () => dockVertical(r.value));
    r.addEventListener('click', () => { if (r.value === splitAnchor(state.layout.anchor).v) dockVertical(r.value); });
  }
  for (const [id, other] of [['f-win-w', 'f-win-h'], ['f-win-h', 'f-win-w']]) {
    const range = $(`#${id}`);
    range.addEventListener('input', () => setOutput($(`#out-${id.slice(2)}`), `${range.value} px`));
    range.addEventListener('change', () => {
      const w = Number(id === 'f-win-w' ? range.value : $(`#${other}`).value);
      const hgt = Number(id === 'f-win-h' ? range.value : $(`#${other}`).value);
      resizeOverlay(w, hgt);
    });
  }
  $('#f-margin').addEventListener('change', async () => {
    await flushSettings();
    const d = overlayDisplay();
    if (d) await api.snapOverlay({ anchor: state.layout.anchor, displayId: d.id, margin: state.window.snapMargin });
    announce('Abstand übernommen.');
  });

  // empty fields stay unchanged (Number('') would be 0 and move the window into the corner)
  const numberOrUndefined = (id) => {
    const raw = $(id).value.trim();
    return raw === '' ? undefined : Number(raw);
  };
  $('#btn-apply-bounds').addEventListener('click', async () => {
    await api.setOverlayBounds({
      x: numberOrUndefined('#bounds-x'), y: numberOrUndefined('#bounds-y'),
      width: numberOrUndefined('#bounds-w'), height: numberOrUndefined('#bounds-h'),
    });
    announce('Position übernommen.');
  });
}

// ================================================================= screen map

const pct = (v, total) => `${(v / total) * 100}%`;
const V_NAMES = { top: 'Oben', middle: 'Mitte', bottom: 'Unten' };
const H_NAMES = { left: 'links', center: 'mittig', right: 'rechts' };
const map = {};

function displayShortLabel(d, i) {
  return `${i + 1}${d.primary ? ' (Haupt)' : ''}`;
}

function buildMap() {
  const root = $('#screen-map');
  map.taskbars = [0, 1].map(() => Object.assign(document.createElement('div'), { className: 'map-taskbar' }));
  map.window = Object.assign(document.createElement('div'), { className: 'map-window', textContent: 'Chat' });
  map.window.setAttribute('aria-hidden', 'true');
  map.empty = Object.assign(document.createElement('p'), { className: 'map-empty', textContent: 'Das Overlay liegt auf einem anderen Bildschirm.' });
  map.zones = Object.assign(document.createElement('div'), { className: 'map-zones' });
  map.zones.setAttribute('role', 'radiogroup');
  map.zones.setAttribute('aria-label', 'Overlay andocken');
  map.zoneButtons = [];
  for (const v of VERTICALS) {
    for (const h of HORIZONTALS) {
      const zone = document.createElement('button');
      zone.type = 'button';
      zone.className = 'map-zone';
      zone.dataset.anchor = `${v}-${h}`;
      const name = v === 'middle' && h === 'center' ? 'Bildschirmmitte' : `${V_NAMES[v]} ${H_NAMES[h]}`;
      zone.setAttribute('role', 'radio');
      zone.setAttribute('aria-label', name);
      zone.title = name;
      zone.addEventListener('click', () => dockTo(zone.dataset.anchor, selectedDisplayId));
      zone.addEventListener('keydown', (e) => {
        const [dv, dh] = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key] ?? [];
        if (dv === undefined) return;
        e.preventDefault();
        const vi = Math.min(2, Math.max(0, VERTICALS.indexOf(v) + dv));
        const hi = Math.min(2, Math.max(0, HORIZONTALS.indexOf(h) + dh));
        const target = map.zoneButtons[vi * 3 + hi];
        target.focus();
        target.click();
      });
      map.zoneButtons.push(zone);
      map.zones.append(zone);
    }
  }
  root.append(...map.taskbars, map.zones, map.window, map.empty);
  bindMapDrag();
}

function renderMap() {
  const d = displays.find((x) => x.id === selectedDisplayId);
  if (!d || !state || !map.window) return;
  const root = $('#screen-map');
  const { bounds: db, workArea: wa } = d;
  root.style.aspectRatio = `${db.width} / ${db.height}`;

  // taskbar: the part of the display outside the work area
  const strips = [
    { top: 0, height: wa.y - db.y },
    { top: wa.y + wa.height - db.y, height: db.y + db.height - (wa.y + wa.height) },
  ];
  strips.forEach((s, i) => {
    const el = map.taskbars[i];
    el.hidden = s.height <= 0;
    el.style.top = pct(s.top, db.height);
    el.style.height = pct(Math.max(0, s.height), db.height);
  });

  Object.assign(map.zones.style, {
    left: pct(wa.x - db.x, db.width), top: pct(wa.y - db.y, db.height),
    width: pct(wa.width, db.width), height: pct(wa.height, db.height),
  });

  const b = state.window.bounds;
  const here = !!b && overlayDisplay()?.id === d.id;
  map.window.hidden = !here;
  map.empty.hidden = here;
  if (here && !map.window.classList.contains('dragging')) {
    Object.assign(map.window.style, {
      left: pct(b.x - db.x, db.width), top: pct(b.y - db.y, db.height),
      width: pct(b.width, db.width), height: pct(b.height, db.height),
    });
  }
  const index = displays.indexOf(d);
  map.zones.setAttribute('aria-label', `Overlay andocken auf Bildschirm ${index + 1}${here ? '' : ' (das Overlay liegt gerade auf einem anderen)'}`);
  const current = here ? state.layout.anchor : null;
  for (const zone of map.zoneButtons) {
    const on = zone.dataset.anchor === current;
    zone.setAttribute('aria-checked', String(on));
    zone.tabIndex = on || (!current && zone.dataset.anchor === 'bottom-left') ? 0 : -1;
  }
}

function bindMapDrag() {
  const el = map.window;
  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    const d = displays.find((x) => x.id === selectedDisplayId);
    const b = state.window.bounds;
    if (!d || !b) return;
    const rect = $('#screen-map').getBoundingClientRect();
    drag = { d, b, rect, startX: e.clientX, startY: e.clientY, moved: false };
    el.setPointerCapture(e.pointerId);
    el.classList.add('dragging');
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const { d, b, rect } = drag;
    const scale = d.bounds.width / rect.width;
    let x = b.x + (e.clientX - drag.startX) * scale;
    let y = b.y + (e.clientY - drag.startY) * scale;
    x = Math.min(Math.max(x, d.workArea.x), d.workArea.x + d.workArea.width - b.width);
    y = Math.min(Math.max(y, d.workArea.y), d.workArea.y + d.workArea.height - b.height);
    drag.x = Math.round(x);
    drag.y = Math.round(y);
    drag.moved = drag.moved || Math.abs(e.clientX - drag.startX) + Math.abs(e.clientY - drag.startY) > 3;
    el.style.left = pct(drag.x - d.bounds.x, d.bounds.width);
    el.style.top = pct(drag.y - d.bounds.y, d.bounds.height);
  });
  const end = async () => {
    if (!drag) return;
    const { moved, x, y } = drag;
    drag = null;
    el.classList.remove('dragging');
    if (moved) {
      await flushSettings();
      await api.setOverlayBounds({ x, y, infer: true });
      announce('Position übernommen.');
    }
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

async function loadDisplays() {
  const next = await api.getDisplays();
  const changed = JSON.stringify(next) !== JSON.stringify(displays);
  displays = next;
  if (!displays.some((d) => d.id === selectedDisplayId)) selectedDisplayId = overlayDisplay()?.id ?? null;
  if (changed) buildDisplayTabs();
  refreshDisplayTabs();
  refreshPlacement();
  renderMap();
}

function selectDisplay(id, { focus = false } = {}) {
  selectedDisplayId = id;
  refreshDisplayTabs();
  renderMap();
  if (focus) $(`#display-tabs [data-id="${id}"]`)?.focus();
}

function buildDisplayTabs() {
  const wrap = $('#display-tabs');
  wrap.hidden = displays.length < 2;
  wrap.replaceChildren(...displays.map((d, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.id = d.id;
    b.setAttribute('role', 'radio');
    b.title = d.label;
    b.setAttribute('aria-label', d.label);
    b.textContent = displayShortLabel(d, i);
    b.addEventListener('click', () => selectDisplay(d.id));
    b.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const next = displays[(i + step + displays.length) % displays.length];
      selectDisplay(next.id, { focus: true });
    });
    return b;
  }));
}

function refreshDisplayTabs() {
  for (const b of $$('#display-tabs button')) {
    const on = b.dataset.id === String(selectedDisplayId);
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  }
}

// ================================================================= hotkeys

const KEY_NAMES = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', '+': 'Plus', Escape: 'Escape', Enter: 'Enter', Tab: 'Tab' };
const HOTKEY_NAMES = { 'window.hotkeyLock': 'Overlay sperren und entsperren', 'window.hotkeyVisible': 'Overlay ein- und ausblenden' };

// combinations Windows or every text field needs: taking them globally would break other programs
const RESERVED = new Set([
  'Shift+Tab', 'CommandOrControl+Tab', 'CommandOrControl+Shift+Tab', 'Alt+Tab', 'Alt+F4', 'Alt+Escape',
  'CommandOrControl+C', 'CommandOrControl+V', 'CommandOrControl+X', 'CommandOrControl+Z', 'CommandOrControl+Y',
  'CommandOrControl+A', 'CommandOrControl+S', 'CommandOrControl+Escape', 'Shift+F10',
  'CommandOrControl+Enter', 'Shift+Enter', 'Alt+Enter', 'Alt+Space',
]);

/** Returns { accel } or { error }. */
function acceleratorFromEvent(e) {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return {};
  let key = KEY_NAMES[e.key] ?? e.key;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (key.length === 1) key = key.toUpperCase();
  const mods = [];
  if (e.ctrlKey) mods.push('CommandOrControl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (!mods.length && !/^F\d{1,2}$/.test(key)) {
    return { error: 'Nimm Strg, Alt oder Umschalt dazu, damit die Taste im Spiel frei bleibt.' };
  }
  const accel = [...mods, key].join('+');
  if (RESERVED.has(accel)) return { error: `${accelText(accel)} braucht Windows selbst. Wähle eine andere Kombination.` };
  return { accel };
}

let recordingRow = null;

function hotkeyError(text) {
  const p = $('#hotkey-error');
  p.textContent = text;
  p.hidden = !text;
}

function refreshHotkeys() {
  for (const row of $$('.hotkey-row')) {
    if (row === recordingRow) continue;
    const keys = $('.keys', row);
    const parts = accelToKeys(getPath(state, row.dataset.hotkey));
    keys.replaceChildren(...(parts.length
      ? parts.map((p) => Object.assign(document.createElement('kbd'), { textContent: p }))
      : [document.createTextNode('Kein Tastenkürzel')]));
    const record = $('[data-action="record"]', row);
    record.textContent = parts.length ? 'Ändern' : 'Festlegen';
    record.setAttribute('aria-label', `${parts.length ? 'Ändern' : 'Festlegen'}: ${HOTKEY_NAMES[row.dataset.hotkey]}`);
    const clear = $('[data-action="clear"]', row);
    clear.hidden = !parts.length;
    clear.setAttribute('aria-label', `Entfernen: ${HOTKEY_NAMES[row.dataset.hotkey]}`);
  }
}

function stopRecording({ focus = true } = {}) {
  if (!recordingRow) return;
  const row = recordingRow;
  row.classList.remove('recording');
  recordingRow = null;
  refreshHotkeys();
  if (focus) $('[data-action="record"]', row).focus();
}

function bindHotkeys() {
  for (const row of $$('.hotkey-row')) {
    $('[data-action="record"]', row).addEventListener('click', () => {
      if (recordingRow === row) return stopRecording();
      stopRecording({ focus: false });
      recordingRow = row;
      row.classList.add('recording');
      hotkeyError('');
      $('.keys', row).textContent = 'Drücke jetzt die neue Kombination. Esc bricht ab.';
      const btn = $('[data-action="record"]', row);
      btn.textContent = 'Abbrechen';
      btn.setAttribute('aria-label', 'Aufnahme abbrechen');
      announce('Drücke jetzt die neue Tastenkombination. Escape bricht ab.');
    });
    $('[data-action="clear"]', row).addEventListener('click', () => {
      const path = row.dataset.hotkey;
      const before = getPath(state, path);
      update(path, '');
      refreshHotkeys();
      $('[data-action="record"]', row).focus();
      if (path === 'window.hotkeyLock') {
        showLock(locked);
        toast('Kürzel entfernt. Sperren und Entsperren geht jetzt nur noch hier oder über das Tray-Symbol.', () => {
          update(path, before);
          refreshHotkeys();
          showLock(locked);
        });
      } else {
        announce('Tastenkürzel entfernt.');
      }
    });
  }
  window.addEventListener('keydown', (e) => {
    if (!recordingRow) return;
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) {
      // Tab and Shift+Tab keep moving focus
      stopRecording({ focus: false });
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') {
      stopRecording();
      announce('Aufnahme abgebrochen.');
      return;
    }
    const { accel, error } = acceleratorFromEvent(e);
    if (error) {
      hotkeyError(error);
      return;
    }
    if (!accel) return;
    const path = recordingRow.dataset.hotkey;
    const clash = Object.keys(HOTKEY_NAMES).find((p) => p !== path && getPath(state, p) === accel);
    if (clash) {
      hotkeyError(`${accelText(accel)} nutzt schon „${HOTKEY_NAMES[clash]}“. Wähle eine andere Kombination.`);
      return;
    }
    stopRecording();
    update(path, accel);
    hotkeyError('');
    refreshHotkeys();
    if (path === 'window.hotkeyLock') showLock(locked);
    announce(`Tastenkürzel ${accelText(accel)} gespeichert.`);
  }, true);
  window.addEventListener('blur', () => stopRecording({ focus: false }));
}

// ================================================================= reset

function bindReset() {
  const btn = $('#btn-reset');
  let armed = null;
  const disarm = () => {
    clearTimeout(armed);
    armed = null;
    btn.textContent = 'Zurücksetzen';
    btn.classList.remove('confirming');
  };
  btn.addEventListener('click', async () => {
    if (!armed) {
      btn.textContent = 'Wirklich zurücksetzen?';
      btn.classList.add('confirming');
      announce('Zum Bestätigen noch einmal drücken.');
      armed = setTimeout(disarm, 5000);
      return;
    }
    disarm();
    const before = structuredClone(state);
    state = await api.resetSettings();
    refreshFields();
    syncPreview();
    toast('Einstellungen zurückgesetzt.', () => restore(before));
  });
  btn.addEventListener('blur', () => { if (armed) disarm(); });
}

// ================================================================= giveaway

function showGiveawayLink() {
  const input = $('#giveaway-url');
  if (!input || document.activeElement === input) return;
  input.value = state.giveaway?.url ?? '';
}

function giveawayError(text) {
  const el = $('#giveaway-error');
  el.hidden = !text;
  el.textContent = text || '';
}

function showGiveaway(data) {
  $('#giveaway-count').textContent = Number(data?.count || 0).toLocaleString('de-DE');
  const when = data?.checkedAt ? ` · Stand ${data.checkedAt}` : '';
  $('#giveaway-status').textContent = `${data?.message || 'Kein Gewinnspiel-Link gespeichert.'}${when}`;
  const list = $('#giveaway-list');
  list.replaceChildren();
  const names = data?.participants ?? [];
  if (!names.length) {
    const li = document.createElement('li');
    li.className = 'giveaway-empty';
    li.textContent = 'Noch keine Namen. Die Zahl steht trotzdem, sobald die Seite sie veröffentlicht.';
    list.append(li);
    return;
  }
  for (const name of names) {
    const li = document.createElement('li');
    li.textContent = name;
    list.append(li);
  }
}

function bindGiveaway() {
  $('#giveaway-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const typed = $('#giveaway-url').value;
    const url = normalizeGiveawayUrl(typed);
    if (typed.trim() && !url) {
      giveawayError('Bitte gib einen http- oder https-Link ein.');
      return;
    }
    giveawayError('');
    update('giveaway.url', url);
    await flushSettings();
  });
  $('#giveaway-clear').addEventListener('click', async () => {
    $('#giveaway-url').value = '';
    giveawayError('');
    update('giveaway.url', '');
    await flushSettings();
  });
  $('#giveaway-refresh').addEventListener('click', () => api.refreshGiveaway());
  $('#giveaway-open').addEventListener('click', () => api.openGiveaway());
  $('#giveaway-url').addEventListener('input', () => giveawayError(''));
}

// ================================================================= boot

function bindChannel() {
  const input = $('#channel-input');
  $('#btn-connect').addEventListener('click', () => ($('#btn-connect').dataset.mode === 'disconnect' ? disconnectChannel() : connectChannel()));
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') connectChannel(); });
  input.addEventListener('input', () => {
    channelError('');
    refreshChannelButton();
  });
}

async function init() {
  bindTabs();
  buildPresets();
  buildRoles();
  buildMap();
  bindFields($('main'));
  bindHotkeys();
  bindReset();
  bindToast();
  bindScenes();
  bindPlacement();
  bindChannel();
  bindPlatforms();
  bindGiveaway();
  bindGroupResets();
  for (const svg of $$('svg.icon')) {
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
  }

  const initial = await api.getInitialState();
  state = initial.settings;
  locked = initial.locked;
  showVisible(initial.visible ?? true);
  showStatus(initial.status);
  $('#channel-input').value = state.channel;
  if (initial.platformStatus) platformStatus = initial.platformStatus;
  showGiveawayLink();
  if (initial.giveaway) showGiveaway(initial.giveaway);
  if (activePlatforms(state).length === 0) selectTab($('#tab-start'));
  refreshFields();
  showChannelCard();
  syncPreview();
  await loadDisplays();
  if (activePlatforms(state).length === 0) $('#channel-input').focus();

  if (state.channel) {
    lookupChannel(state.channel).then((info) => {
      channelInfo = info;
      showChannelCard();
      refreshRoles();
      syncPreview();
    }).catch(() => {});
  }

  api.onGiveaway(showGiveaway);
  api.onSettings((s) => {
    if (pushTimer) {
      // local edits are still pending: only take over what the main process owns
      state = setPath(state, 'window.bounds', s.window.bounds);
      state = setPath(state, 'layout.anchor', s.layout.anchor);
      refreshPlacement();
      renderMap();
    } else {
      state = s;
      refreshFields();
      showGiveawayLink();
    }
  });
  api.onStatus(showStatus);
  api.onPlatformStatus(({ platform, ...status }) => {
    platformStatus[platform] = status;
    refreshPlatforms();
  });
  // keeps "die letzte vor … Sekunden" current
  setInterval(() => { if (Object.values(platformStatus).some((st) => st.status === 'connected')) refreshPlatforms(); }, 5000);
  api.onLockState(showLock);
  api.onVisibleState(showVisible);
  api.onHotkeyError((failed) => {
    hotkeyError(`${accelText(failed[0])} ist schon von einem anderen Programm belegt. Wähle eine andere Kombination.`);
  });

  $('#btn-lock').addEventListener('click', () => api.setLocked(!locked));
  $('#btn-visibility').addEventListener('click', () => api.toggleVisible());
  for (const b of $$('[data-test]')) b.addEventListener('click', () => sendTest(b.dataset.test));
  $('#btn-clear').addEventListener('click', () => {
    api.clearChat();
    announce('Overlay geleert.');
  });
  window.addEventListener('focus', loadDisplays);
}

init().catch((err) => console.error(err.stack || err));
