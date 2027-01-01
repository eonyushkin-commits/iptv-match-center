'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const { crestUrl } = require('./crests');

contextBridge.exposeInMainWorld('api', {
  crestUrl,
  cachedGuide: () => ipcRenderer.invoke('guide:cached'),
  playlistStatus: () => ipcRenderer.invoke('playlist:status'),
  sync: () => ipcRenderer.invoke('guide:sync'),
  vlcPlay: (url) => ipcRenderer.invoke('vlc:play', { url }),
  onProgress: (cb) => ipcRenderer.on('sync:progress', (_e, payload) => cb(payload)),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (data) => ipcRenderer.invoke('settings:save', data),
  choosePlaylist: () => ipcRenderer.invoke('playlist:choose'),
  chooseVlcPath: () => ipcRenderer.invoke('vlc:choose'),

  getUpdate: () => ipcRenderer.invoke('update:get'),
  onUpdate: (cb) => ipcRenderer.on('update:state', (_e, payload) => cb(payload)),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  openReleaseNotes: () => ipcRenderer.invoke('update:notes'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
});
