import { app, BrowserWindow, ipcMain, Tray, Menu, globalShortcut, screen, nativeImage, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalizeSettings, DEFAULT_SETTINGS } from '../shared/defaults.js';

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
let overlay = null;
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
  } catch {
    settings = normalizeSettings({});
  }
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
  for (const win of [overlay, settingsWin]) {
    if (win && !win.isDestroyed()) win.webContents.send(channel, data);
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

function snapBounds(anchor, displayId, margin = 24) {
  const display = screen.getAllDisplays().find((d) => d.id === displayId)
    ?? screen.getDisplayMatching(overlay.getBounds());
  const w = display.workArea;
  const { width, height } = overlay.getBounds();
  const [v, h] = anchor.split('-');
  const x = h === 'left' ? w.x + margin : h === 'right' ? w.x + w.width - width - margin : w.x + Math.round((w.width - width) / 2);
  const y = v === 'top' ? w.y + margin : v === 'bottom' ? w.y + w.height - height - margin : w.y + Math.round((w.height - height) / 2);
  return { x, y, width, height, displayId: display.id };
}

function rememberBounds() {
  if (!overlay || overlay.isDestroyed()) return;
  settings.window.bounds = overlay.getBounds();
  settings.window.displayId = screen.getDisplayMatching(settings.window.bounds).id;
  saveSettingsSoon();
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('settings', settings);
}

// ------------------------------------------------------------ windows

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
    title: 'Twitch Screen Chat',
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
  applyWindowFlags();
  overlay.loadFile(path.join(ROOT, 'src', 'overlay', 'overlay.html'));
  overlay.once('ready-to-show', () => overlay.showInactive());

  let boundsTimer = null;
  const onBounds = () => {
    clearTimeout(boundsTimer);
    boundsTimer = setTimeout(rememberBounds, 250);
  };
  overlay.on('moved', onBounds);
  overlay.on('resized', onBounds);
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
    width: 1040,
    height: 780,
    minWidth: 760,
    minHeight: 560,
    title: 'Twitch Screen Chat – Einstellungen',
    backgroundColor: '#0e0e10',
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
  settingsWin.on('closed', () => { settingsWin = null; });
}

function applyWindowFlags() {
  if (!overlay || overlay.isDestroyed()) return;
  overlay.setAlwaysOnTop(settings.window.alwaysOnTop, 'screen-saver');
  overlay.setIgnoreMouseEvents(locked && settings.window.clickThrough, { forward: true });
}

function setLocked(value) {
  locked = value;
  applyWindowFlags();
  if (overlay && !overlay.isDestroyed()) {
    if (!locked && !overlay.isVisible()) overlay.showInactive();
    overlay.webContents.send('lock-state', locked);
  }
  broadcast('lock-state', locked);
  updateTray();
}

function toggleVisible() {
  if (!overlay) return;
  if (overlay.isVisible()) overlay.hide();
  else overlay.showInactive();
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
  tray.setToolTip(`Twitch Screen Chat${settings.channel ? ` – #${settings.channel}` : ''}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Einstellungen …', click: openSettings },
    { type: 'separator' },
    { label: locked ? 'Overlay entsperren (bearbeiten)' : 'Overlay sperren', click: () => setLocked(!locked) },
    { label: visible ? 'Overlay ausblenden' : 'Overlay einblenden', click: toggleVisible },
    { label: 'Testnachricht senden', click: () => overlay?.webContents.send('test-message', 'random') },
    { label: 'Position zurücksetzen', click: () => { overlay?.setBounds(defaultBounds()); rememberBounds(); } },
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

ipcMain.handle('state:get', () => ({ settings, locked, status: lastStatus }));

ipcMain.handle('settings:set', (_e, incoming) => {
  const keepBounds = settings.window.bounds;
  const keepDisplay = settings.window.displayId;
  const prevHotkeys = `${settings.window.hotkeyLock}|${settings.window.hotkeyVisible}`;
  settings = normalizeSettings(incoming);
  settings.window.bounds = keepBounds; // bounds are owned by the main process
  settings.window.displayId = keepDisplay;
  applyWindowFlags();
  if (prevHotkeys !== `${settings.window.hotkeyLock}|${settings.window.hotkeyVisible}`) registerHotkeys();
  saveSettingsSoon();
  broadcast('settings', settings);
  updateTray();
  return settings;
});

ipcMain.handle('settings:reset', () => {
  const keep = settings.window.bounds;
  settings = normalizeSettings({ ...structuredClone(DEFAULT_SETTINGS), channel: settings.channel });
  settings.window.bounds = keep;
  applyWindowFlags();
  registerHotkeys();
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
  }));
});

ipcMain.handle('overlay:snap', (_e, { anchor, displayId, margin }) => {
  if (!overlay) return null;
  const b = snapBounds(anchor, displayId, margin);
  overlay.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height });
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
  overlay.setBounds(next);
  rememberBounds();
  return overlay.getBounds();
});

ipcMain.on('overlay:resize', (_e, { width, height }) => {
  if (!overlay) return;
  const { x, y } = overlay.getBounds();
  overlay.setBounds({ x, y, width: Math.max(220, Math.round(width)), height: Math.max(160, Math.round(height)) });
});
ipcMain.on('overlay:commit-bounds', rememberBounds);
ipcMain.on('overlay:set-locked', (_e, value) => setLocked(!!value));
ipcMain.on('overlay:test', (_e, kind) => overlay?.webContents.send('test-message', kind));
ipcMain.on('overlay:clear', () => overlay?.webContents.send('clear'));
ipcMain.on('settings:open', openSettings);
ipcMain.on('status:report', (_e, status) => {
  lastStatus = status;
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('status', status);
});

// ------------------------------------------------------------ app lifecycle

app.whenReady().then(() => {
  loadSettings();
  const firstRun = !settings.channel;
  locked = !firstRun; // first start: show the frame so the user sees where the chat lives
  createOverlay();
  createTray();
  registerHotkeys();
  if (firstRun || process.env.TSC_OPEN_SETTINGS) openSettings();
});

app.on('window-all-closed', () => {
  // The tray keeps the app alive; quitting happens through the tray menu.
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  saveSettingsNow();
});
