import { app, BrowserWindow, ipcMain, Tray, Menu, globalShortcut, screen, nativeImage, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalizeSettings, DEFAULT_SETTINGS, activePlatforms } from '../shared/defaults.js';
import { normalizeGiveawayUrl } from '../shared/giveaway.js';
import { computeSnapBounds, inferAnchor } from '../shared/geometry.js';
import { YouTubeChat } from './platforms/youtube.js';
import { TikTokChat } from './platforms/tiktok.js';
import { createGiveawayWatcher } from './giveaway.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..');
const PRELOAD = path.join(here, 'preload.cjs');
const ICON = path.join(ROOT, 'assets', 'icon.png');

// Allows isolated test runs: TSC_USER_DATA=/some/dir npm start
if (process.env.TSC_USER_DATA) app.setPath('userData', process.env.TSC_USER_DATA);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => openSettings());
}

let settings = normalizeSettings({});
let savedSettingsFound = false;
let overlay = null;
let giveawayWin = null;
let settingsWin = null;
let tray = null;
let locked = true;
let lastStatus = { status: 'idle', text: 'Nicht verbunden' };
let saveTimer = null;

// ------------------------------------------------------------ persistence

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

function loadSettings() {
  try {
    settings = normalizeSettings(JSON.parse(fs.readFileSync(settingsFile(), 'utf8')));
    savedSettingsFound = true;
  } catch {
    settings = normalizeSettings({});
    savedSettingsFound = false;
  }
  settings.giveaway.url = normalizeGiveawayUrl(settings.giveaway.url);
}

function saveSettingsSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveSettingsNow, 300);
}

function saveSettingsNow() {
  clearTimeout(saveTimer);
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    const tmp = `${settingsFile()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(settings, null, 2));
    fs.renameSync(tmp, settingsFile());
  } catch (err) {
    console.error('Einstellungen konnten nicht gespeichert werden:', err);
  }
}

function broadcast(channel, data) {
  for (const win of [overlay, settingsWin, giveawayWin]) {
    if (win && !win.isDestroyed()) win.webContents.send(channel, data);
  }
}

const giveaway = createGiveawayWatcher({
  getSettings: () => settings,
  broadcast,
});

// ------------------------------------------------------------ YouTube & TikTok

const platformStatus = { youtube: { status: 'idle' }, tiktok: { status: 'idle' } };
const platformTarget = { youtube: '', tiktok: '' };

// message counter per platform, so the settings can show that a quiet chat is still connected
const platformStats = { youtube: { count: 0, lastAt: 0 }, tiktok: { count: 0, lastAt: 0 } };
const statsTimers = {};

function sendPlatformStatus(platform) {
  platformStatus[platform] = { ...platformStatus[platform], ...platformStats[platform] };
  broadcast('platform-status', { platform, ...platformStatus[platform] });
}

function makeHandlers(platform) {
  return {
    onEvent: (event) => {
      if (overlay && !overlay.isDestroyed()) overlay.webContents.send('platform-event', event);
      if (event.type !== 'message' || event.history) return;
      platformStats[platform].count++;
      platformStats[platform].lastAt = Date.now();
      // at most one status update every two seconds, even in a busy chat
      statsTimers[platform] ??= setTimeout(() => {
        statsTimers[platform] = null;
        sendPlatformStatus(platform);
      }, 2000);
    },
    onStatus: (status) => {
      if (status.status === 'connecting' || status.status === 'idle') platformStats[platform] = { count: 0, lastAt: 0 };
      platformStatus[platform] = status;
      sendPlatformStatus(platform);
    },
  };
}

const platformClients = {
  youtube: new YouTubeChat(makeHandlers('youtube')),
  tiktok: new TikTokChat(makeHandlers('tiktok')),
};

/** (Re)starts YouTube/TikTok when their channel changed in the settings. */
function syncPlatforms() {
  for (const platform of Object.keys(platformClients)) {
    const target = settings.platforms[platform] ?? '';
    if (target === platformTarget[platform]) continue;
    platformTarget[platform] = target;
    if (target) platformClients[platform].start(target);
    else platformClients[platform].stop();
  }
}

// ------------------------------------------------------------ geometry

function defaultBounds() {
  const { workArea } = screen.getPrimaryDisplay();
  const width = 440;
  const height = Math.min(620, workArea.height - 80);
  return { x: workArea.x + 24, y: workArea.y + workArea.height - height - 24, width, height };
}

function boundsAreVisible(b) {
  return screen.getAllDisplays().some(({ workArea: w }) =>
    b.x < w.x + w.width - 40 && b.x + b.width > w.x + 40 && b.y < w.y + w.height - 40 && b.y + b.height > w.y + 20);
}

function initialBounds() {
  const b = settings.window.bounds;
  if (b && [b.x, b.y, b.width, b.height].every(Number.isFinite) && boundsAreVisible(b)) return b;
  return defaultBounds();
}

function snapBounds(anchor, displayId, margin = 24, options = {}) {
  const current = overlay.getBounds();
  const display = screen.getAllDisplays().find((d) => d.id === Number(displayId))
    ?? screen.getDisplayMatching(current);
  return computeSnapBounds(display.workArea, current, anchor, margin, options);
}

let programmaticMoveUntil = 0;

/** Moves the overlay from code (docking, size fields). Such moves don't re-infer the anchor. */
function placeOverlay(bounds) {
  programmaticMoveUntil = Date.now() + 600;
  overlay.setBounds(bounds);
}

/**
 * Stores the overlay bounds. With `infer`, the chat alignment follows where the
 * user put the window (left third -> messages on the left, and so on).
 */
function rememberBounds({ infer = false } = {}) {
  if (!overlay || overlay.isDestroyed()) return;
  const bounds = overlay.getBounds();
  const display = screen.getDisplayMatching(bounds);
  settings.window.bounds = bounds;
  settings.window.displayId = display.id;
  let anchorChanged = false;
  if (infer) {
    const anchor = inferAnchor(bounds, display.workArea);
    anchorChanged = anchor !== settings.layout.anchor;
    settings.layout.anchor = anchor;
  }
  saveSettingsSoon();
  if (anchorChanged) broadcast('settings', settings);
  else if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('settings', settings);
}

// ------------------------------------------------------------ windows

const GIVEAWAY_SIZES = {
  line: { width: 196, height: 36 },
  small: { width: 128, height: 64 },
  large: { width: 176, height: 84 },
};

function giveawaySize() {
  return GIVEAWAY_SIZES[settings.giveaway.size] ?? GIVEAWAY_SIZES.line;
}

function defaultGiveawayBounds() {
  const { workArea } = screen.getPrimaryDisplay();
  const size = giveawaySize();
  return {
    x: workArea.x + workArea.width - size.width - 24,
    y: workArea.y + 24,
    ...size,
  };
}

function giveawayBoundsVisible(b) {
  return screen.getAllDisplays().some(({ workArea: w }) =>
    b.x < w.x + w.width - 40 && b.x + b.width > w.x + 40 && b.y < w.y + w.height - 40 && b.y + b.height > w.y + 20);
}

function initialGiveawayBounds() {
  const size = giveawaySize();
  const b = settings.giveaway.bounds;
  if (b && [b.x, b.y].every(Number.isFinite) && giveawayBoundsVisible({ ...size, x: b.x, y: b.y })) {
    return { x: Math.round(b.x), y: Math.round(b.y), ...size };
  }
  return defaultGiveawayBounds();
}

function applyGiveawaySize() {
  if (!giveawayWin || giveawayWin.isDestroyed()) return;
  const size = giveawaySize();
  const cur = giveawayWin.getBounds();
  if (cur.width === size.width && cur.height === size.height) return;
  giveawayWin.setBounds({ x: cur.x, y: cur.y, ...size });
  rememberGiveawayBounds();
}

function rememberGiveawayBounds() {
  if (!giveawayWin || giveawayWin.isDestroyed()) return;
  const b = giveawayWin.getBounds();
  settings.giveaway.bounds = { x: b.x, y: b.y, width: b.width, height: b.height };
  saveSettingsSoon();
}

function giveawayWindowWanted() {
  return !!(settings.giveaway.showOnOverlay && normalizeGiveawayUrl(settings.giveaway.url));
}

function syncGiveawayWindow() {
  if (!giveawayWin || giveawayWin.isDestroyed()) return;
  const show = giveawayWindowWanted() && (overlay?.isVisible() ?? true);
  if (show && !giveawayWin.isVisible()) giveawayWin.showInactive();
  else if (!show && giveawayWin.isVisible()) giveawayWin.hide();
}

function createGiveawayWindow() {
  giveawayWin = new BrowserWindow({
    ...initialGiveawayBounds(),
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: settings.window.alwaysOnTop,
    backgroundColor: '#00000000',
    title: 'Teilnehmer',
    icon: ICON,
    show: false,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  giveawayWin.setMenu(null);
  settings.giveaway.bounds = giveawayWin.getBounds();
  giveawayWin.loadFile(path.join(ROOT, 'src', 'giveaway', 'giveaway.html'));
  giveawayWin.once('ready-to-show', () => {
    applyWindowFlags();
    syncGiveawayWindow();
  });
  let boundsTimer = null;
  giveawayWin.on('moved', () => {
    clearTimeout(boundsTimer);
    boundsTimer = setTimeout(rememberGiveawayBounds, 250);
  });
  giveawayWin.on('closed', () => { giveawayWin = null; });
}

function createOverlay() {
  overlay = new BrowserWindow({
    ...initialBounds(),
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: settings.window.alwaysOnTop,
    backgroundColor: '#00000000',
    title: 'Phiniks Screen Chat',
    icon: ICON,
    show: false,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  overlay.setMenu(null);
  settings.window.bounds = overlay.getBounds();
  applyWindowFlags();
  overlay.loadFile(path.join(ROOT, 'src', 'overlay', 'overlay.html'));
  overlay.once('ready-to-show', () => {
    overlay.showInactive();
    broadcast('visible-state', true);
    updateTray();
    syncGiveawayWindow();
  });

  let boundsTimer = null;
  const onBounds = (event) => {
    const byUser = event === 'moved' && Date.now() > programmaticMoveUntil;
    clearTimeout(boundsTimer);
    boundsTimer = setTimeout(() => rememberBounds({ infer: byUser }), 250);
  };
  overlay.on('moved', () => onBounds('moved'));
  overlay.on('resized', () => onBounds('resized'));
  overlay.on('closed', () => { overlay = null; });
}

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    if (settingsWin.isMinimized()) settingsWin.restore();
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    ...settingsBounds(),
    minWidth: 900,
    minHeight: 600,
    title: 'Phiniks Screen Chat – Einstellungen',
    backgroundColor: '#09060d',
    icon: ICON,
    autoHideMenuBar: true,
    webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true },
  });
  settingsWin.setMenu(null);
  settingsWin.loadFile(path.join(ROOT, 'src', 'settings', 'settings.html'));
  settingsWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // Ctrl + Plus / Minus / 0 zoom (the removed menu would normally provide this)
  settingsWin.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !input.control) return;
    const wc = settingsWin.webContents;
    if (input.key === '+' || input.key === '=') wc.setZoomLevel(Math.min(4, wc.getZoomLevel() + 0.5));
    else if (input.key === '-') wc.setZoomLevel(Math.max(-2, wc.getZoomLevel() - 0.5));
    else if (input.key === '0') wc.setZoomLevel(0);
    else return;
    event.preventDefault();
  });
  settingsWin.on('closed', () => {
    settingsWin = null;
    if (!settings.window.trayHintShown && tray) {
      settings.window.trayHintShown = true;
      saveSettingsSoon();
      tray.displayBalloon({
        title: 'Phiniks Screen Chat läuft weiter',
        content: 'Das Overlay bleibt aktiv. Über das Symbol im Infobereich öffnest du die Einstellungen wieder oder beendest die App.',
        iconType: 'info',
      });
    }
  });
}

/**
 * Size and position for the settings window: as large as comfortable, placed on
 * the side of the screen away from the overlay so the overlay never covers it.
 */
function settingsBounds() {
  const ob = overlay?.getBounds() ?? defaultBounds();
  const wa = screen.getDisplayMatching(ob).workArea;
  const gap = 16;
  const overlayOnLeft = ob.x + ob.width / 2 < wa.x + wa.width / 2;
  const free = overlayOnLeft ? wa.x + wa.width - (ob.x + ob.width) - 2 * gap : ob.x - wa.x - 2 * gap;
  const width = Math.max(900, Math.min(1320, free >= 900 ? free : wa.width - 2 * gap));
  const height = Math.max(600, Math.min(860, wa.height - 2 * gap));
  const x = overlayOnLeft ? wa.x + wa.width - width - gap : wa.x + gap;
  return { width, height, x, y: wa.y + Math.round((wa.height - height) / 2) };
}

function applyWindowFlags() {
  const ignore = locked && settings.window.clickThrough;
  if (overlay && !overlay.isDestroyed()) {
    overlay.setAlwaysOnTop(settings.window.alwaysOnTop, 'screen-saver');
    overlay.setIgnoreMouseEvents(ignore, { forward: true });
  }
  if (giveawayWin && !giveawayWin.isDestroyed()) {
    giveawayWin.setAlwaysOnTop(settings.window.alwaysOnTop, 'screen-saver');
    giveawayWin.setIgnoreMouseEvents(ignore, { forward: true });
  }
}

function setLocked(value) {
  locked = value;
  applyWindowFlags();
  if (overlay && !overlay.isDestroyed()) {
    if (!locked && !overlay.isVisible()) {
      overlay.showInactive();
      broadcast('visible-state', true);
    }
    overlay.webContents.send('lock-state', locked);
  }
  syncGiveawayWindow();
  broadcast('lock-state', locked);
  updateTray();
}

function toggleVisible() {
  if (!overlay) return;
  if (overlay.isVisible()) overlay.hide();
  else overlay.showInactive();
  syncGiveawayWindow();
  broadcast('visible-state', overlay.isVisible());
  updateTray();
}

// ------------------------------------------------------------ hotkeys & tray

function registerHotkeys() {
  globalShortcut.unregisterAll();
  const failed = [];
  const reg = (accel, fn) => {
    if (!accel) return;
    try {
      if (!globalShortcut.register(accel, fn)) failed.push(accel);
    } catch {
      failed.push(accel);
    }
  };
  reg(settings.window.hotkeyLock, () => setLocked(!locked));
  reg(settings.window.hotkeyVisible, toggleVisible);
  if (failed.length) broadcast('hotkey-error', failed);
}

function updateTray() {
  if (!tray) return;
  const visible = overlay?.isVisible() ?? false;
  const names = { twitch: `#${settings.channel}`, youtube: 'YouTube', tiktok: 'TikTok' };
  const active = activePlatforms(settings).map((p) => names[p]);
  tray.setToolTip(`Phiniks Screen Chat${active.length ? ` – ${active.join(', ')}` : ''}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Einstellungen …', click: openSettings },
    { type: 'separator' },
    { label: locked ? 'Overlay entsperren (bearbeiten)' : 'Overlay sperren', click: () => setLocked(!locked) },
    { label: visible ? 'Overlay ausblenden' : 'Overlay einblenden', click: toggleVisible },
    { label: 'Testnachricht senden', click: () => overlay?.webContents.send('test-message', 'random') },
    { label: 'Position zurücksetzen', click: () => { if (overlay) { placeOverlay(defaultBounds()); rememberBounds(); } } },
    { type: 'separator' },
    { label: 'Beenden', click: () => app.quit() },
  ]));
}

function createTray() {
  const image = nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 });
  tray = new Tray(image);
  tray.on('click', openSettings);
  updateTray();
}

// ------------------------------------------------------------ IPC

ipcMain.handle('state:get', () => ({
  settings,
  locked,
  status: lastStatus,
  visible: overlay?.isVisible() ?? true,
  platformStatus,
  giveaway: giveaway.getState(),
}));
ipcMain.on('overlay:toggle-visible', toggleVisible);

ipcMain.handle('settings:set', (_e, incoming) => {
  const keepBounds = settings.window.bounds;
  const keepDisplay = settings.window.displayId;
  const keepGiveawayBounds = settings.giveaway.bounds;
  const prevHotkeys = `${settings.window.hotkeyLock}|${settings.window.hotkeyVisible}`;
  settings = normalizeSettings(incoming);
  settings.giveaway.url = normalizeGiveawayUrl(settings.giveaway.url);
  settings.giveaway.bounds = keepGiveawayBounds; // bounds are owned by the main process
  settings.window.bounds = keepBounds; // bounds are owned by the main process
  settings.window.displayId = keepDisplay;
  applyWindowFlags();
  if (prevHotkeys !== `${settings.window.hotkeyLock}|${settings.window.hotkeyVisible}`) registerHotkeys();
  syncPlatforms();
  giveaway.sync();
  applyGiveawaySize();
  syncGiveawayWindow();
  saveSettingsSoon();
  broadcast('settings', settings);
  updateTray();
  return settings;
});

ipcMain.handle('settings:reset', () => {
  const keep = settings.window.bounds;
  const keepGiveawayBounds = settings.giveaway.bounds;
  settings = normalizeSettings({ ...structuredClone(DEFAULT_SETTINGS), channel: settings.channel, platforms: settings.platforms });
  settings.window.bounds = keep;
  settings.giveaway.bounds = keepGiveawayBounds;
  applyWindowFlags();
  registerHotkeys();
  giveaway.sync();
  applyGiveawaySize();
  syncGiveawayWindow();
  saveSettingsSoon();
  broadcast('settings', settings);
  return settings;
});

ipcMain.handle('displays:get', () => {
  const primary = screen.getPrimaryDisplay().id;
  const current = overlay ? screen.getDisplayMatching(overlay.getBounds()).id : primary;
  return screen.getAllDisplays().map((d, i) => ({
    id: d.id,
    label: `Bildschirm ${i + 1}${d.id === primary ? ' (Haupt)' : ''} – ${d.size.width}×${d.size.height}`,
    current: d.id === current,
    primary: d.id === primary,
    bounds: d.bounds,
    workArea: d.workArea,
  }));
});

ipcMain.handle('overlay:snap', (_e, { anchor, displayId, margin, horizontalOnly = false, verticalOnly = false }) => {
  if (!overlay) return null;
  placeOverlay(snapBounds(anchor, displayId, margin, { horizontalOnly, verticalOnly }));
  rememberBounds();
  return overlay.getBounds();
});

ipcMain.handle('overlay:set-bounds', (_e, b) => {
  if (!overlay) return null;
  const cur = overlay.getBounds();
  const next = {
    x: Number.isFinite(b.x) ? Math.round(b.x) : cur.x,
    y: Number.isFinite(b.y) ? Math.round(b.y) : cur.y,
    width: Number.isFinite(b.width) ? Math.max(220, Math.round(b.width)) : cur.width,
    height: Number.isFinite(b.height) ? Math.max(160, Math.round(b.height)) : cur.height,
  };
  placeOverlay(next);
  rememberBounds({ infer: !!b.infer });
  return overlay.getBounds();
});

ipcMain.on('overlay:resize', (_e, { width, height }) => {
  if (!overlay) return;
  const { x, y } = overlay.getBounds();
  placeOverlay({ x, y, width: Math.max(220, Math.round(width)), height: Math.max(160, Math.round(height)) });
});
ipcMain.on('overlay:commit-bounds', rememberBounds);
ipcMain.on('overlay:set-locked', (_e, value) => setLocked(!!value));
ipcMain.on('overlay:test', (_e, kind) => overlay?.webContents.send('test-message', kind));
ipcMain.on('overlay:clear', () => overlay?.webContents.send('clear'));
ipcMain.on('settings:open', openSettings);
ipcMain.handle('giveaway:refresh', () => giveaway.refresh());
ipcMain.handle('giveaway:open', () => {
  const url = normalizeGiveawayUrl(settings.giveaway.url);
  if (url) shell.openExternal(url);
  return url;
});
ipcMain.on('status:report', (_e, status) => {
  lastStatus = status;
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('status', status);
});

// ------------------------------------------------------------ app lifecycle

app.whenReady().then(() => {
  loadSettings();
  const firstRun = !savedSettingsFound;
  locked = !firstRun; // first start: show the frame so the user sees where the chat lives
  createOverlay();
  createGiveawayWindow();
  createTray();
  registerHotkeys();
  syncPlatforms();
  giveaway.sync();
  if (firstRun || process.env.TSC_OPEN_SETTINGS) openSettings();
});

app.on('window-all-closed', () => {
  // The tray keeps the app alive; quitting happens through the tray menu.
});

app.on('will-quit', () => {
  giveaway.stop();
  for (const client of Object.values(platformClients)) client.stop();
  globalShortcut.unregisterAll();
  saveSettingsNow();
});
