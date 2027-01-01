'use strict';

const CHECK_INTERVAL = 6 * 60 * 60 * 1000;

// Скачивание может закончиться до загрузки окна, особенно если установщик
// уже в кэше. При каждом открытии окно запрашивает текущее состояние.
function createUpdates(updater, currentVersion, notify) {
  let state = { currentVersion, status: updater ? 'idle' : 'disabled' };

  function set(status, fields = {}) {
    state = { currentVersion, status, ...fields };
    notify(state);
  }

  function fail() {
    const message = {
      checking: 'Не удалось проверить обновления',
      downloading: 'Не удалось скачать обновление',
      installing: 'Не удалось запустить установщик',
    }[state.status];
    if (message) set('error', { message, version: state.version });
  }

  if (updater) {
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;
    updater.on('update-available', ({ version }) => set('downloading', { version }));
    updater.on('download-progress', ({ percent }) => {
      if (state.status !== 'downloading' || !Number.isFinite(percent)) return;
      const progress = Math.max(0, Math.min(100, Math.floor(percent)));
      if (progress !== state.percent) set('downloading', { version: state.version, percent: progress });
    });
    updater.on('update-downloaded', ({ version }) => set('ready', { version }));
    updater.on('error', fail);
  }

  async function check() {
    if (!updater || !['idle', 'current', 'error'].includes(state.status)) return;
    set('checking');
    try {
      const result = await updater.checkForUpdates();
      if (!result) return set('disabled');
      if (!result.isUpdateAvailable) return set('current');
      // Проверка и автоматическое скачивание возвращают разные промисы.
      await result.downloadPromise;
    } catch {
      fail();
    }
  }

  function start() {
    if (!updater) return;
    check();
    setInterval(check, CHECK_INTERVAL).unref();
  }

  function install() {
    if (state.status !== 'ready') return;
    set('installing', { version: state.version });
    try {
      updater.quitAndInstall(true, true);
    } catch {
      fail();
    }
  }

  return { start, check, install, get: () => state };
}

module.exports = { createUpdates };
