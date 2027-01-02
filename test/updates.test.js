'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createUpdates } = require('../main/updates');

const version = '2.6.0';
const available = async () => ({ isUpdateAvailable: true, updateInfo: { version }, downloadPromise: null });

function setup(t, check = async () => ({ isUpdateAvailable: false })) {
  const updater = new EventEmitter();
  updater.checkForUpdates = t.mock.fn(check);
  updater.downloadUpdate = t.mock.fn();
  updater.quitAndInstall = t.mock.fn();
  const events = [];
  const updates = createUpdates(updater, '2.5.0', (s) => events.push(s));
  return { updater, updates, events };
}

test('в разработке доступна версия без обращения к GitHub', async () => {
  const updates = createUpdates(null, '2.5.0', assert.fail);
  updates.start();
  await updates.check();
  await updates.download();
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

test('проверка только предлагает обновление, без загрузки и установки при выходе', async (t) => {
  const { updates, updater } = setup(t, available);
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  await updates.download();
  const checking = updates.check();
  await updates.download();
  await checking;
  await updates.check();
  updater.emit('download-progress', { percent: 30 });
  updater.emit('update-downloaded', { version });
  updates.install();
  assert.deepEqual(updates.get(), { currentVersion: '2.5.0', status: 'available', version });
  assert.equal(updater.downloadUpdate.mock.callCount(), 0);
  assert.equal(updater.quitAndInstall.mock.callCount(), 0);
});

test('загрузка и установка требуют отдельных команд, повторные нажатия игнорируются', async (t) => {
  const download = Promise.withResolvers();
  const { updates, updater, events } = setup(t, available);
  updater.downloadUpdate.mock.mockImplementation(() => download.promise);
  await updates.check();
  const done = updates.download();
  await updates.download();
  assert.equal(updates.get().status, 'downloading');
  updater.emit('download-progress', { percent: 42.8 });
  updater.emit('download-progress', { percent: 42.9 });
  assert.equal(updates.get().percent, 42);
  updater.emit('update-downloaded', { version: '2.5.1' });
  await updates.check();
  updates.install();
  assert.equal(updater.quitAndInstall.mock.callCount(), 0);
  updater.emit('update-downloaded', { version });
  download.resolve();
  await done;
  updater.emit('download-progress', { percent: 100 });
  await updates.check();
  await updates.download();
  assert.equal(updater.checkForUpdates.mock.callCount(), 1);
  assert.equal(updater.downloadUpdate.mock.callCount(), 1);
  assert.equal(updater.quitAndInstall.mock.callCount(), 0);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.deepEqual(updates.get(), { currentVersion: '2.5.0', status: 'ready', version });
  assert.deepEqual(events.map((e) => e.status), ['checking', 'available', 'downloading', 'downloading', 'ready']);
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
  assert.equal(updates.get().retry, 'check');
  assert.match(updates.get().message, /проверить/);
  updater.checkForUpdates.mock.mockImplementation(available);
  updater.downloadUpdate.mock.mockImplementation(async () => { throw error; });
  await updates.download();
  assert.equal(updater.downloadUpdate.mock.callCount(), 0);
  await updates.check();
  await updates.download();
  assert.equal(updates.get().retry, 'download');
  assert.match(updates.get().message, /скачать/);
  assert.doesNotMatch(JSON.stringify(events), /private details/);
  updates.install();
  assert.equal(updater.quitAndInstall.mock.callCount(), 0);
  updater.downloadUpdate.mock.mockImplementation(async () => updater.emit('update-downloaded', { version }));
  await updates.download();
  assert.equal(updates.get().status, 'ready');
  assert.equal(updater.downloadUpdate.mock.callCount(), 2);
});

test('даже при загрузке из кэша установку и её повтор запускает только пользователь', async (t) => {
  const { updates, updater } = setup(t, available);
  updater.downloadUpdate.mock.mockImplementation(async () => updater.emit('update-downloaded', { version }));
  await updates.check();
  await updates.download();
  assert.equal(updates.get().status, 'ready');
  assert.equal(updater.quitAndInstall.mock.callCount(), 0);
  updater.quitAndInstall.mock.mockImplementation(() => updater.emit('error', new Error()));
  updates.install();
  assert.match(updates.get().message, /установщик/);
  assert.equal(updates.get().retry, 'install');
  await updates.check();
  await updates.download();
  assert.equal(updater.quitAndInstall.mock.callCount(), 1);
  updater.quitAndInstall.mock.mockImplementation(() => {});
  updates.install();
  assert.equal(updates.get().status, 'installing');
  assert.equal(updater.quitAndInstall.mock.callCount(), 2);
  assert.equal(updater.downloadUpdate.mock.callCount(), 1);
});
