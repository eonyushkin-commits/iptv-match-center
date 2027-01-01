'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createUpdates } = require('../main/updates');

function setup(t, check = async () => ({ isUpdateAvailable: false })) {
  const updater = new EventEmitter();
  updater.checkForUpdates = t.mock.fn(check);
  updater.quitAndInstall = t.mock.fn();
  const events = [];
  const updates = createUpdates(updater, '2.5.0', (s) => events.push(s));
  return { updater, updates, events };
}

test('в разработке доступна версия без обращения к GitHub', async () => {
  const updates = createUpdates(null, '2.5.0', assert.fail);
  updates.start();
  await updates.check();
  updates.install();
  assert.deepEqual(updates.get(), { currentVersion: '2.5.0', status: 'disabled' });
});

test('проверяем сразу, через шесть часов и по запросу без параллельных проверок', async (t) => {
  const { updates, updater } = setup(t);
  let tick;
  t.mock.method(global, 'setInterval', (fn, delay) => {
    assert.equal(delay, 6 * 3600000);
    tick = fn;
    return { unref() {} };
  });
  updates.start();
  assert.equal(updates.get().status, 'checking');
  await updates.check();
  assert.equal(updater.checkForUpdates.mock.callCount(), 1);
  assert.equal(updates.get().status, 'current');
  await tick();
  await updates.check();
  assert.equal(updater.checkForUpdates.mock.callCount(), 3);
});

test('при загрузке сохраняем прогресс, устанавливаем один раз только после готовности', async (t) => {
  const download = Promise.withResolvers();
  const version = '2.6.0';
  const { updates, updater, events } = setup(t, async () => {
    updater.emit('update-available', { version });
    return { isUpdateAvailable: true, downloadPromise: download.promise };
  });
  assert.ok(updater.autoDownload && updater.autoInstallOnAppQuit);
  const done = updates.check();
  assert.equal(updates.get().status, 'downloading');
  updater.emit('download-progress', { percent: 42.8 });
  updater.emit('download-progress', { percent: 42.9 });
  assert.equal(updates.get().percent, 42);
  await updates.check();
  updates.install();
  assert.equal(updater.quitAndInstall.mock.callCount(), 0);
  updater.emit('update-downloaded', { version });
  download.resolve();
  await done;
  updater.emit('download-progress', { percent: 100 });
  await updates.check();
  assert.equal(updater.checkForUpdates.mock.callCount(), 1);
  assert.deepEqual(updates.get(), { currentVersion: '2.5.0', status: 'ready', version });
  assert.deepEqual(events.map((e) => e.status), ['checking', 'downloading', 'downloading', 'ready']);
  updates.install();
  updates.install();
  assert.equal(updater.quitAndInstall.mock.callCount(), 1);
  assert.deepEqual(updater.quitAndInstall.mock.calls[0].arguments, [true, true]);
});

test('ошибки проверки и скачивания можно повторить, подробности ошибки остаются вне окна', async (t) => {
  const error = new Error('private details');
  const { updates, updater, events } = setup(t, async () => {
    updater.emit('error', error);
    throw error;
  });
  await updates.check();
  assert.equal(updates.get().status, 'error');
  assert.match(updates.get().message, /проверить/);
  updater.checkForUpdates.mock.mockImplementation(async () => {
    updater.emit('update-available', { version: '2.6.0' });
    return { isUpdateAvailable: true, downloadPromise: Promise.reject(error) };
  });
  await updates.check();
  assert.match(updates.get().message, /скачать/);
  assert.doesNotMatch(JSON.stringify(events), /private details/);
  updater.checkForUpdates.mock.mockImplementation(async () => ({ isUpdateAvailable: false }));
  await updates.check();
  assert.equal(updates.get().status, 'current');
});

test('готовность из кэша доступна даже при позднем открытии окна', async (t) => {
  const { updates, updater } = setup(t, async () => {
    updater.emit('update-downloaded', { version: '2.6.0' });
    return { isUpdateAvailable: true, downloadPromise: Promise.resolve() };
  });
  await updates.check();
  assert.equal(updates.get().status, 'ready');
  updater.quitAndInstall.mock.mockImplementation(() => updater.emit('error', new Error()));
  updates.install();
  assert.match(updates.get().message, /установщик/);
});
