import { ROLE_ORDER, ROLE_LABELS, ANCHORS, getPath, setPath, normalizeChannel } from '../shared/defaults.js';

const api = window.tsc;
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

let state = null;
let locked = true;
let pushTimer = null;

// ------------------------------------------------------------ role cards

function buildRoleCards() {
  const container = $('#role-cards');
  const template = $('#role-template');
  for (const role of ROLE_ORDER) {
    const card = template.content.firstElementChild.cloneNode(true);
    card.dataset.role = role;
    $('.role-title', card).textContent = ROLE_LABELS[role];
    for (const el of $$('[data-role-key]', card)) el.dataset.key = `roles.${role}.${el.dataset.roleKey}`;
    for (const el of $$('[data-role-out]', card)) el.dataset.for = `roles.${role}.${el.dataset.roleOut}`;
    $('.role-test', card).addEventListener('click', () => api.sendTestMessage(role));

    const toggle = $('.name-color-toggle', card);
    const picker = $('.name-color', card);
    const updateNameColor = () => {
      picker.disabled = !toggle.checked;
      update(`roles.${role}.nameColor`, toggle.checked ? picker.value : '');
    };
    toggle.addEventListener('change', updateNameColor);
    picker.addEventListener('input', updateNameColor);
    container.append(card);
  }
}

function refreshRoleCards() {
  for (const card of $$('.role-card')) {
    const r = state.roles[card.dataset.role];
    card.classList.toggle('disabled', !r.enabled);
    const chip = $('.role-chip', card);
    chip.textContent = r.label;
    chip.style.background = r.borderColor;
    const toggle = $('.name-color-toggle', card);
    const picker = $('.name-color', card);
    if (document.activeElement !== picker) {
      toggle.checked = !!r.nameColor;
      picker.disabled = !r.nameColor;
      picker.value = r.nameColor || r.borderColor;
    }
  }
}

// ------------------------------------------------------------ generic field binding

function readField(el) {
  if (el.type === 'checkbox') return el.checked;
  if (el.type === 'range' || el.type === 'number' || el.dataset.type === 'number') return Number(el.value);
  if (el.dataset.type === 'list') return el.value.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
  return el.value;
}

function writeField(el, value) {
  if (el.type === 'checkbox') el.checked = !!value;
  else if (el.dataset.type === 'list') el.value = (value ?? []).join('\n');
  else el.value = value ?? '';
}

function formatOutput(out, value) {
  if (out.hasAttribute('data-percent')) return `${Math.round(value * 100)} %`;
  return String(value).replace('.', ',');
}

function refreshFields() {
  for (const el of $$('[data-key]')) {
    if (el.classList.contains('hotkey')) {
      if (el !== document.activeElement) el._show?.();
      continue;
    }
    if (el === document.activeElement && el.type !== 'checkbox' && el.type !== 'range') continue;
    writeField(el, getPath(state, el.dataset.key));
  }
  for (const out of $$('output[data-for]')) out.textContent = formatOutput(out, getPath(state, out.dataset.for));
  if (document.activeElement !== $('#channel-input')) $('#channel-input').value = state.channel;
  for (const b of $$('#anchor-grid button')) b.classList.toggle('active', b.dataset.anchor === state.layout.anchor);
  const bounds = state.window.bounds;
  if (bounds) {
    for (const [id, key] of [['bounds-x', 'x'], ['bounds-y', 'y'], ['bounds-w', 'width'], ['bounds-h', 'height']]) {
      if (document.activeElement !== $(`#${id}`)) $(`#${id}`).value = bounds[key];
    }
  }
  refreshRoleCards();
}

function update(path, value) {
  state = setPath(state, path, value);
  for (const out of $$(`output[data-for="${path}"]`)) out.textContent = formatOutput(out, value);
  refreshRoleCards();
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => api.setSettings(state), 80);
}

function bindFields() {
  for (const el of $$('[data-key]')) {
    if (el.classList.contains('hotkey')) continue;
    const evt = el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input';
    el.addEventListener(evt, () => update(el.dataset.key, readField(el)));
  }
}

// ------------------------------------------------------------ channel & status

function connectChannel() {
  const login = normalizeChannel($('#channel-input').value);
  $('#channel-input').value = login;
  update('channel', login);
}

function showStatus({ status = 'idle', text = '' } = {}) {
  $('#status-dot').className = `dot ${status}`;
  $('#status-text').textContent = text || 'Nicht verbunden';
}

function showLock(value) {
  locked = value;
  $('#btn-lock').textContent = locked ? 'Overlay entsperren' : 'Overlay sperren';
}

// ------------------------------------------------------------ position

async function loadDisplays() {
  const displays = await api.getDisplays();
  const select = $('#display-select');
  select.replaceChildren(...displays.map((d) => {
    const opt = document.createElement('option');
    opt.value = d.id;
    opt.textContent = d.label;
    opt.selected = d.current;
    return opt;
  }));
}

function buildAnchorGrid() {
  const grid = $('#anchor-grid');
  const names = { top: 'oben', middle: 'Mitte', bottom: 'unten', left: 'links', center: 'mittig', right: 'rechts' };
  for (const anchor of ANCHORS) {
    const [v, h] = anchor.split('-');
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.anchor = anchor;
    b.dataset.v = v;
    b.dataset.h = h;
    b.title = `${names[v]} ${names[h]}`;
    b.append(document.createElement('i'));
    b.addEventListener('click', async () => {
      update('layout.anchor', anchor);
      refreshFields();
      if ($('#move-window').checked) {
        await api.snapOverlay({ anchor, displayId: Number($('#display-select').value), margin: Number($('#snap-margin').value) });
      }
    });
    grid.append(b);
  }
}

// ------------------------------------------------------------ hotkeys

const KEY_NAMES = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', '+': 'Plus' };

function acceleratorFromEvent(e) {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null;
  let key = KEY_NAMES[e.key] ?? e.key;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (key.length === 1) key = key.toUpperCase();
  const mods = [];
  if (e.ctrlKey) mods.push('CommandOrControl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (!mods.length && !/^F\d{1,2}$/.test(key)) return null; // avoid hijacking plain keys
  return [...mods, key].join('+');
}

function bindHotkeyInputs() {
  for (const input of $$('input.hotkey')) {
    const show = () => { input.value = (getPath(state, input.dataset.key) || '').replace('CommandOrControl', 'Strg'); };
    input.addEventListener('focus', () => { input.classList.add('recording'); input.value = 'Tastenkombination drücken …'; });
    input.addEventListener('blur', () => { input.classList.remove('recording'); show(); });
    input.addEventListener('keydown', (e) => {
      e.preventDefault();
      if (e.key === 'Escape') return input.blur();
      if (e.key === 'Delete' || e.key === 'Backspace') {
        update(input.dataset.key, '');
        return input.blur();
      }
      const accel = acceleratorFromEvent(e);
      if (accel) {
        update(input.dataset.key, accel);
        input.blur();
      }
    });
    input._show = show;
  }
}

// ------------------------------------------------------------ navigation highlight

function bindNav() {
  const links = $$('#nav a');
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      for (const a of links) a.classList.toggle('active', a.getAttribute('href') === `#${entry.target.id}`);
    }
  }, { root: $('#content'), rootMargin: '-10% 0px -70% 0px' });
  $$('section').forEach((s) => observer.observe(s));
}

// ------------------------------------------------------------ boot

async function init() {
  buildRoleCards();
  buildAnchorGrid();
  bindFields();
  bindHotkeyInputs();
  bindNav();

  const initial = await api.getInitialState();
  state = initial.settings;
  showLock(initial.locked);
  showStatus(initial.status);
  refreshFields();
  $$('input.hotkey').forEach((i) => i._show());
  loadDisplays();

  api.onSettings((s) => {
    state = s;
    refreshFields();
    $$('input.hotkey').forEach((i) => { if (i !== document.activeElement) i._show(); });
  });
  api.onStatus(showStatus);
  api.onLockState(showLock);
  api.onHotkeyError((failed) => {
    const p = $('#hotkey-error');
    p.hidden = false;
    p.textContent = `Hotkey konnte nicht registriert werden (bereits belegt?): ${failed.join(', ')}`;
  });

  $('#btn-connect').addEventListener('click', connectChannel);
  $('#channel-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') connectChannel(); });
  $('#btn-lock').addEventListener('click', () => api.setLocked(!locked));
  for (const b of $$('[data-test]')) b.addEventListener('click', () => api.sendTestMessage(b.dataset.test));
  $('#btn-burst').addEventListener('click', () => {
    for (let i = 0; i < 5; i++) setTimeout(() => api.sendTestMessage('random'), i * 350);
  });
  $('#btn-clear').addEventListener('click', () => api.clearChat());
  $('#snap-margin').addEventListener('input', (e) => { $('#snap-margin-out').textContent = e.target.value; });
  $('#btn-apply-bounds').addEventListener('click', () => api.setOverlayBounds({
    x: Number($('#bounds-x').value), y: Number($('#bounds-y').value),
    width: Number($('#bounds-w').value), height: Number($('#bounds-h').value),
  }));
  $('#btn-reset').addEventListener('click', async () => {
    if (!confirm('Alle Einstellungen außer Kanal und Fensterposition zurücksetzen?')) return;
    state = await api.resetSettings();
    refreshFields();
  });
  window.addEventListener('focus', loadDisplays);
}

init().catch((err) => console.error(err.stack || err));
