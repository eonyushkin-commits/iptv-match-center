'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('../main/store');
const { createLogos, indexPacks, resolveLogo } = require('../main/footy');

const league = 'English Premier League';
const png = 'https://assets.footylogos.com/logos/leeds.png';
const svg = 'https://assets.footylogos.com/logos/pl.svg';
const club = { name: 'Leeds', slug: 'leeds-united', img: png };
const packs = { collections: [{ country: 'england', teams: [club] }] };
const badge = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"></svg>';

function setup(t, respond) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-logos-'));
  store.setRoot(dir);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return t.mock.method(global, 'fetch', async url => new Response(await respond(url)));
}

test('точные названия в пределах страны, конфликтующие и чужие ссылки пропускаются', () => {
  const index = indexPacks({ collections: [{ country: 'england', teams: [
    club, { ...club, slug: 'leeds-other' },
    { ...club, slug: 'unsafe', name: 'Unsafe', img: 'https://assets.footylogos.com.fake/logos/a.png' },
    { ...club, slug: 'new-team', name: 'New Team' },
  ] }] });
  assert.equal(resolveLogo(league, 'Leeds', index).primary, undefined);
  assert.equal(resolveLogo(league, 'Leeds United', index).primary, png);
  assert.equal(resolveLogo(league, 'New Team', index).primary, png);
  assert.equal(resolveLogo(league, 'Unsafe', index).primary, undefined);
  assert.equal(resolveLogo('Russian Premier League', 'New Team', index).primary, undefined);
});

test('основные составы, резервные эмблемы и группы турниров', () => {
  const index = indexPacks({ collections: [{ country: 'italy', teams: [
    { ...club, slug: 'inter-milan', name: 'Inter Milan' },
  ] }] });
  assert.equal(resolveLogo('Italian Serie C Girone C', 'Inter Milan U-23', index).primary, png);
  assert.match(resolveLogo("Israeli Ligat ha'Al (Premier)", 'Hapoel Ramat Gan', index).fallback, /Ramat_Gan/);
  assert.equal(resolveLogo('Italian Serie C Girone B', '').slug, 'serie-c-italy');
  assert.equal(resolveLogo('UEFA Champions League Qualification', '').slug, 'uefa-champions-league');
  assert.equal(resolveLogo('Friendly Club Match', '').fallback, null);
});

test('один запрос на каталог и картинку, повторное открытие читает диск', async t => {
  const fetch = setup(t, url => {
    if (url.endsWith('competition-packs.json')) return JSON.stringify(packs);
    assert.equal(url, png);
    return Buffer.from('89504e470d0a1a0a', 'hex');
  });
  const load = createLogos();
  const [a, b] = await Promise.all([load(league, 'Leeds United'), load(league, 'Leeds United')]);
  assert.match(a.src, /^data:image\/png/);
  assert.deepEqual(a, b);
  assert.deepEqual(await createLogos()(league, 'Leeds United'), a);
  assert.equal(fetch.mock.callCount(), 2);
});

test('JSON турнира даёт SVG, ошибка обновления сохраняет локальную копию', async t => {
  const fetch = setup(t, url => url === svg ? badge : JSON.stringify({
    slug: 'premier-league-england', type: 'competition', primary: { files: { svg } },
  }));
  const load = createLogos();
  const first = await load(league, '');
  assert.match(first.src, /^data:image\/svg\+xml/);
  assert.equal(fetch.mock.callCount(), 2);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 31 * 86400000);
  fetch.mock.mockImplementation(async () => { throw Error('offline'); });
  assert.deepEqual(await load(league, ''), first);
  assert.deepEqual(await load(league, ''), first);
  assert.equal(fetch.mock.callCount(), 3);
});

test('отказ каталога не мешает загрузить резервный SVG, нет запроса для неизвестного турнира', async t => {
  const fetch = setup(t, url => url.startsWith('https://cdn.jsdelivr.net/') ? badge : '<html>error</html>');
  const load = createLogos();
  assert.ok(!await load(league, 'Leeds United'));
  assert.ok(!await load(league, 'Everton'));
  assert.match((await load(league, 'Leeds United', true)).src, /^data:image\/svg/);
  assert.ok(!await load('Unknown', ''));
  assert.ok(!await load('Unknown', '', true));
  assert.equal(fetch.mock.callCount(), 2);
});
