'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');

// Подставляем только сведения о запуске Electron. Расчёт путей выполняет приложение.
const userData = path.join(os.tmpdir(), 'Матч центр');
const root = path.resolve(__dirname, '..');
function loadPaths(t, isPackaged) {
  const electron = require.resolve('electron');
  const paths = require.resolve('../main/paths');
  const app = { isPackaged, getPath(name) {
    assert.equal(name, 'userData');
    return userData;
  } };
  const previous = require.cache[electron];
  require.cache[electron] = { loaded: true, exports: { app } };
  t.after(() => {
    delete require.cache[paths];
    if (previous) require.cache[electron] = previous;
    else delete require.cache[electron];
  });
  return require(paths);
}

test('установленная версия хранит данные отдельно от Chromium Cache', (t) => {
  const paths = loadPaths(t, true);
  assert.equal(paths.dataRoot, path.join(userData, 'data'));
  assert.equal(paths.configPath, path.join(userData, 'config.json'));
});

test('в режиме разработки данные остаются внутри проекта', (t) => {
  const paths = loadPaths(t, false);
  assert.equal(paths.dataRoot, path.join(root, 'data'));
  assert.equal(paths.configPath, path.join(root, 'config.json'));
});

test('хранилище по умолчанию использует каталог data', () => {
  assert.equal(require('../main/store').root, path.join(root, 'data'));
});

test('относительный путь к плейлисту считается от папки настроек', (t) => {
  const paths = loadPaths(t, true);
  assert.equal(paths.resolvePlaylist('tv.m3u'), path.join(userData, 'tv.m3u'));
  assert.equal(paths.resolvePlaylist('https://example.invalid/tv'), 'https://example.invalid/tv');
});
