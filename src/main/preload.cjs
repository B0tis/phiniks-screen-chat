// Bridge between renderer windows (overlay + settings) and the main process.
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (callback) => {
  const handler = (_event, data) => callback(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('tsc', {
  getInitialState: () => ipcRenderer.invoke('state:get'),
  setSettings: (settings) => ipcRenderer.invoke('settings:set', settings),
  resetSettings: () => ipcRenderer.invoke('settings:reset'),
  getDisplays: () => ipcRenderer.invoke('displays:get'),
  snapOverlay: (options) => ipcRenderer.invoke('overlay:snap', options),
  setOverlayBounds: (bounds) => ipcRenderer.invoke('overlay:set-bounds', bounds),

  onSettings: on('settings'),
  onTestMessage: on('test-message'),
  onLockState: on('lock-state'),
  onClear: on('clear'),
  onStatus: on('status'),
  onHotkeyError: on('hotkey-error'),
  onVisibleState: on('visible-state'),
  onPlatformEvent: on('platform-event'),
  onPlatformStatus: on('platform-status'),
  onGiveaway: on('giveaway'),

  refreshGiveaway: () => ipcRenderer.invoke('giveaway:refresh'),
  openGiveaway: () => ipcRenderer.invoke('giveaway:open'),

  reportStatus: (status) => ipcRenderer.send('status:report', status),
  openSettings: () => ipcRenderer.send('settings:open'),
  setLocked: (locked) => ipcRenderer.send('overlay:set-locked', locked),
  resizeOverlay: (size) => ipcRenderer.send('overlay:resize', size),
  commitBounds: () => ipcRenderer.send('overlay:commit-bounds'),
  sendTestMessage: (kind) => ipcRenderer.send('overlay:test', kind),
  clearChat: () => ipcRenderer.send('overlay:clear'),
  toggleVisible: () => ipcRenderer.send('overlay:toggle-visible'),
});
