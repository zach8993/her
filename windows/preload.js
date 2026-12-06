const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('herNative', {
  platform: 'windows',
  sys: () => ipcRenderer.invoke('sys'),
  apps: () => ipcRenderer.invoke('apps'),
  open: target => ipcRenderer.invoke('open', target),
  saveFile: (name, content) => ipcRenderer.invoke('saveFile', name, content),
  runFile: name => ipcRenderer.invoke('runFile', name),
  openWorkbench: () => ipcRenderer.invoke('openWorkbench'),
  quit: () => ipcRenderer.invoke('quit'),
  restart: () => ipcRenderer.invoke('restart'),
  prefs: patch => ipcRenderer.invoke('prefs', patch),
  driveToken: opts => ipcRenderer.invoke('driveToken', opts),
});
