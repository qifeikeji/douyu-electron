const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getConfig: () => ipcRenderer.invoke('get-config'),
  saveConfig: (data) => ipcRenderer.invoke('save-config', data),
  openSettings: () => ipcRenderer.invoke('open-settings'),
  onConfigUpdated: (cb) => {
    const listener = (_, cfg) => cb(cfg);
    ipcRenderer.on('config-updated', listener);
    return () => ipcRenderer.removeListener('config-updated', listener);
  },
  switchTab: (index, searchQuery) =>
    ipcRenderer.invoke('switch-tab', index, searchQuery),
  getActiveTab: () => ipcRenderer.invoke('get-active-tab'),
  readClipboardText: () => ipcRenderer.invoke('read-clipboard-text'),
  iconPathToSrc: (iconPath) => ipcRenderer.invoke('icon-path-to-src', iconPath),
});
