// src/main/study/study-popout-preload.js —— 独立学习播放器子窗预加载桥接
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('studyPopout', {
  onState: (cb) => {
    const fn = (_event, payload) => cb(payload);
    ipcRenderer.on('study:popout-state', fn);
    return () => ipcRenderer.removeListener('study:popout-state', fn);
  },
  sync: (payload) => ipcRenderer.invoke('study:popout-sync', payload),
  setPinned: (pinned) => ipcRenderer.invoke('study:popout-pin', pinned),
  close: (opts) => ipcRenderer.invoke('study:popout-close', opts),
});
