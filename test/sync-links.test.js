'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const store = require('../main/store');
const feed = require('../main/epg/feed');
const tv = require('../main/liveonsat');
const sync = require('../main/sync');

// Синхронизация с настоящим рабочим потоком, локальным XMLTV и одной игрой.
async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-links-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  store.setRoot(dir);
  const file = path.join(dir, 'links.json');
  const playlistPath = path.join(dir, 'test.m3u');
  const epgUrl = 'https://example.invalid/feed';
  const start = Math.floor(Date.now() / 60000) * 60000 + 3600000;
  const stamp = new Date(start).toISOString().replace(/\D/g, '').slice(0, 14);
  const game = { id: 'one', competition: 'English Championship', home: 'Coventry City', away: 'Brentford', start };
  t.mock.method(tv, 'schedule', async () => ({ fixtures: [game], stationsByCountry: new Map() }));
  fs.writeFileSync(playlistPath, '#EXTM3U\n#EXTINF:-1 tvg-id="ch1",Sky Sports HD\nhttps://example.invalid/tv\n');
  const xml = `<tv><programme channel="ch1" start="${stamp} +0000"><title>Coventry City - Brentford</title></programme></tv>`;
  fs.writeFileSync(feed.cachePath(epgUrl), zlib.gzipSync(xml));
  const run = () => sync.run({ playlistPath, epgUrl });
  await run();
  return { file, run, saved: store.readJson(file) };
}

test('новая синхронизация записывает версию формата и найденную трансляцию', async (t) => {
  const { saved } = await setup(t);
  assert.ok(Number.isInteger(saved.v) && saved.v >= 2);
  assert.equal(saved.byFixture.one.epg[0].channelId, 'ch1');
});

test('чужая версия links.json не возвращает устаревшие связи в сетку', async (t) => {
  const { file, run, saved } = await setup(t);
  saved.byFixture.one.epg[0].title = 'Устаревшая запись';
  for (const v of [undefined, 1, String(saved.v), saved.v + 1]) {
    store.writeJson(file, { ...saved, v });
    const guide = await run();
    assert.equal(guide.stats.reusedLinks, 0);
    assert.equal(guide.events[0].broadcasts[0].epg.title, 'Coventry City - Brentford');
    assert.equal(store.readJson(file).v, saved.v);
  }
});

test('повторное использование требует совпадения версии фида, каналов и правил', async (t) => {
  const { file, run, saved } = await setup(t);
  assert.equal((await run()).stats.reusedLinks, 1);
  for (const key of ['feedVersion', 'channelsKey', 'matcherKey']) {
    store.writeJson(file, { ...saved, [key]: 'old' });
    assert.equal((await run()).stats.reusedLinks, 0, key);
  }
});
