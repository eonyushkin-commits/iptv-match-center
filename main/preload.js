'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  logo: (league, club, backup) => ipcRenderer.invoke('logo:load', league, club, backup),
  cachedGuide: () => ipcRenderer.invoke('guide:cached'),
  playlistStatus: () => ipcRenderer.invoke('playlist:status'),
  sync: () => ipcRenderer.invoke('guide:sync'),
  vlcPlay: (url, eventId, channelId) => ipcRenderer.invoke('vlc:play', { url, eventId, channelId }),
  vlcCurrent: () => ipcRenderer.invoke('vlc:current'),
  onVlcPlaying: (cb) => ipcRenderer.on('vlc:playing', (_e, selection) => cb(selection)),
  onProgress: (cb) => ipcRenderer.on('sync:progress', (_e, payload) => cb(payload)),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (data) => ipcRenderer.invoke('settings:save', data),
  choosePlaylist: () => ipcRenderer.invoke('playlist:choose'),
  chooseVlcPath: () => ipcRenderer.invoke('vlc:choose'),

  getUpdate: () => ipcRenderer.invoke('update:get'),
  onUpdate: (cb) => ipcRenderer.on('update:state', (_e, payload) => cb(payload)),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  openReleaseNotes: () => ipcRenderer.invoke('update:notes'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
});
