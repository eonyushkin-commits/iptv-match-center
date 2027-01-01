'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const store = require('../main/store');
const tv = require('../main/liveonsat');
const sync = require('../main/sync');
const feed = require('../main/epg/feed');
const { competitionNames, competitionFor } = require('../main/competitions');

const HOUR = 3600000;
const start = Math.floor(Date.now() / 60000) * 60000 + HOUR;

function game({ title = 'Coventry City v Brentford', league = 'English Premier League - Week 18',
  time = start, stations = ['Sky Sports Tennis HD'] } = {}) {
  const links = stations.map((name) =>
    `<a class = chan_live_not_free onmouseover="return overlib('<table></table>');" onmouseout="return nd();">${name} </a>`);
  return `<span class = comp_head>${league}</span><div class = blockfix >
    <div class=fix_text><div class = imgCenter></div>
    <div class = fLeft style="width:270px">${title}</div></div>
    <div class="fLeft_time_live dynamic-time" data-timestamp="${Math.floor(time / 1000)}">ST: 20:30</div>
    ${links.join('')}
    <!-- around all tables of a channel type 4/5 ENDS-->
    <a onmouseout="return nd();">Sky Sports Golf HD</a></div>`;
}

function setup(t, html = game()) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-tv-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  store.setRoot(dir);
  const playlistPath = path.join(dir, 'test.m3u');
  fs.writeFileSync(playlistPath, '#EXTM3U\n#EXTINF:-1 tvg-id="ch1",UK: Sky Sports Tennis HD\nhttps://example.invalid/stream\n');
  const epgUrl = 'https://example.invalid/feed';
  const stamp = new Date(start).toISOString().replace(/\D/g, '').slice(0, 14);
  const xml = `<tv><programme channel="ch1" start="${stamp} +0000"><title>Coventry City - Brentford</title></programme></tv>`;
  fs.writeFileSync(feed.cachePath(epgUrl), zlib.gzipSync(xml));
  const pages = {
    '/2day.php': html,
    '/womens-televised-football.php': game({ league: 'Australian W-League - Week 5' }),
    '/international-underage-all-football.php': game({ league: 'English PL 2' }),
  };
  const fetch = t.mock.method(global, 'fetch', async (url) => new Response(pages[new URL(url).pathname]));
  return { config: { playlistPath, epgUrl }, file: path.join(dir, 'stations.json'), fetch, pages };
}

test('граница года, даты UTC и исключение перенесённых матчей', () => {
  const first = Date.UTC(2026, 11, 30, 19, 30);
  assert.equal(tv.scheduleUrl(first, first + 6 * 86400000),
    'https://liveonsat.com/2day.php?start_dd=30&start_mm=12&start_yyyy=2026&end_dd=05&end_mm=01&end_yyyy=2027&postponed=0');
});

test('для настроек используются названия турниров LiveOnSat с учётом этапа и страны', () => {
  assert.equal(new Set(competitionNames).size, competitionNames.length);
  for (const [heading, name] of [
    ['Russian Premier League - Week 16', 'Russian Premier League'], ['Russian Cup (Kubok Rossii) - Regions Path', 'Russian Cup (Kubok Rossii)'],
    ['Russian FNL - Week 8', 'Russian FNL'], ['Russian Super Cup - FINAL', 'Russian Super Cup'],
    ['German 2. Bundesliga - Week 1', 'German 2. Bundesliga'], ['English Championship - Week 20', 'English Championship'],
    ['UEFA Conference League - 3rd Qualifying Round', 'UEFA Conference League Qualification'], ['UEFA Europa League - League Phase', 'UEFA Europa League'],
    ['UEFA Champions League - Play-Off (1st Leg)', 'UEFA Champions League Qualification'], ['Spanish Cup (Copa del Rey) - Final', 'Spanish Cup (Copa del Rey)'],
    ['Turkiye Super Lig - Week 5', 'Türkiye Süper Lig'], ['Brazilian Série A - Week 20', 'Brazilian Série A'],
    ['Russian FNL 2A', 'Russian FNL 2A'], ['Scottish Championship — Week 21', 'Scottish Championship'],
    ['Russian Womens Cup', 'Russian Womens Cup'], ['AFC Champions League 2', 'AFC Champions League 2'],
    ['  Portuguese Cup (Taça de Portugal)  - Round of 16', 'Portuguese Cup (Taça de Portugal)'],
    ['Italian Serie C Girone A - Girone A - 20', 'Italian Serie C Girone A'],
  ]) assert.equal(competitionFor(heading, Date.UTC(2026, 7, 1)), name, heading);
  assert.equal(competitionFor('UEFA Champions League - Play-Off', Date.UTC(2026, 1, 15)), 'UEFA Champions League');
  for (const heading of ['', 'English FA Cup - 3rd Round DRAW', 'Saudi Pro League (CANCELLED)',
    'English Premier League - Week 4 (POSTPONED)', 'Cymru Premier - Abandoned', 'New Cup - Delayed']) {
    assert.equal(competitionFor(heading, start), null);
  }
});

test('кубки Турции видны сразу, вторая Бундеслига появляется вместе с расписанием', async (t) => {
  setup(t, game({ league: 'Turkiye Cup - 5th Round' })
    + game({ league: 'Türkiye Super Cup - Semi-Final' })
    + game({ league: 'German 2. Bundesliga - Week 1' }));
  const initial = tv.settingsGroups();
  assert.deepEqual(initial.Türkiye, ['Türkiye Süper Lig', 'Türkiye Cup', 'Türkiye Super Cup']);
  assert.ok(!Object.values(initial).flat().includes('German 2. Bundesliga'));

  await tv.schedule(6);
  assert.deepEqual(tv.settingsGroups()['Другие турниры'], ['German 2. Bundesliga']);
});

test('станции привязаны к своей игре, повторы и интернет-сервисы отсекаются', () => {
  const rows = tv.parse(game({ stations: ['Sky Sports Tennis HD', 'Canal+ Extra 7 Polska HD',
    'Sky Sport 3 NZ HD', 'Sky Sports+ [via APP]', 'Sky Go UK [online]', 'DAZN Portugal ($/geo/R)', 'USA Network HD'] })
    + game({ title: 'CSKA Moscow v Spartak Moscow', league: 'Russian Premier League', stations: ['MATCH! Premier HD 📺'] }));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].start, start);
  assert.deepEqual(rows[0].stations, [
    { country: 'GB', name: 'Sky Sports Tennis HD' }, { country: 'PL', name: 'Canal+ Extra 7 HD' },
    { country: 'NZ', name: 'Sky Sport 3 HD' }, { country: 'US', name: 'USA Network HD' },
  ]);
  assert.deepEqual(rows[1].stations, [{ country: 'RU', name: 'MATCH! Premier HD' }]);
});

test('id не зависит от порядка, станции объединяются, перенос меняет id', () => {
  const other = game({ title: 'Brighton &amp; Hove Albion v Arsenal' });
  const a = tv.parse(game() + other + game({ stations: ['Sky Sports Tennis HD', 'TNT Sports 1 HD'] }));
  const b = tv.parse(other + game());
  assert.equal(a.length, 2);
  assert.equal(a[0].stations.length, 2);
  assert.equal(a[0].id, b[1].id);
  assert.equal(a[1].home, 'Brighton & Hove Albion');
  assert.notEqual(a[0].id, tv.parse(game({ time: start + HOUR }))[0].id);
});

test('три страницы LiveOnSat загружаются один раз, затем используются кэши ТВ и EPG', async (t) => {
  const { config, fetch } = setup(t);
  const first = await sync.run(config);
  const second = await sync.run(config);
  assert.equal(fetch.mock.callCount(), 3);
  assert.equal(new URL(fetch.mock.calls[0].arguments[0]).hostname, 'liveonsat.com');
  assert.equal(second.stats.reusedLinks, 1);
  assert.deepEqual(second.events, first.events);
  const event = first.events[0];
  assert.equal(event.tournament, 'English Premier League');
  assert.equal(event.broadcasts[0].broadcaster.source, 'LiveOnSat');
  assert.deepEqual(event.broadcasts[0].sources, ['epg', 'broadcaster']);
  assert.equal(event.end, start + 2 * HOUR);
  assert.ok(!('homeScore' in event));
});

test('игра без распознанной станции всё равно ищется по EPG', async (t) => {
  const { config } = setup(t, game({ stations: ['Unknown TV'] }));
  const guide = await sync.run(config);
  assert.deepEqual(guide.events[0].broadcasts[0].sources, ['epg']);
});

test('настройки фильтруют уже сохранённое расписание без повторного запроса', async (t) => {
  const { config, fetch } = setup(t, game() + game({ title: 'Juventus v Milan', league: 'Italian Serie A' }));
  const off = await tv.schedule(6, competitionNames);
  assert.equal(off.fixtures.length, 0);
  assert.equal(fetch.mock.callCount(), 3);
  assert.equal((await tv.schedule(6, ['Italian Serie A'])).fixtures[0].competition, 'English Premier League');
  assert.equal((await tv.schedule(6, ['English Premier League'])).fixtures[0].competition, 'Italian Serie A');
  assert.equal((await sync.run({ ...config, disabledCompetitions: ['English Premier League', 'Italian Serie A'] })).events.length, 0);
  assert.equal(fetch.mock.callCount(), 3);
});

test('новые лиги включены даже при отключении всех встроенных и фильтруются из кэша', async (t) => {
  const { fetch } = setup(t, game()
    + game({ title: 'Jets (W) v Phoenix (W)', league: 'Australian W-League - Week 10' })
    + game({ title: 'Jets (W) v Sydney (W)', league: 'Australian W-League - Week 11' })
    + game({ title: 'Novara v Juventus U-23', league: 'Italian Serie C Girone A - Girone A - 20' }));
  const first = await tv.schedule(6, competitionNames);
  assert.deepEqual(first.fixtures.map((f) => f.competition),
    ['Italian Serie C Girone A']);
  const groups = tv.settingsGroups(['Cymru Premier', 'English Premier League', 42]);
  assert.deepEqual(groups['Другие турниры'], ['Cymru Premier', 'Italian Serie C Girone A']);
  const second = await tv.schedule(6, competitionNames);
  assert.deepEqual(second.fixtures, first.fixtures);
  assert.deepEqual([...second.stationsByCountry.get('GB').keys()], [second.fixtures[0].id]);
  assert.equal(fetch.mock.callCount(), 3);
});

test('исключения берутся только с двух вкладок, независимо от оформления и названий', async (t) => {
  const { config, pages } = setup(t, game({ league: 'Alpha - Week 4' }) + game({ league: 'Beta' })
    + game({ league: 'Youth Cup', title: 'A U-19 v B U-19' }).replace('width:270px', 'background-color:#FFC0CB')
    + game({ league: 'Italian Serie C', title: 'Novara v Juventus U-23' }));
  pages['/womens-televised-football.php'] = game({ league: 'Alpha - Week 5', title: 'C v D' });
  pages['/international-underage-all-football.php'] = game({ league: 'Beta - Final' });
  const guide = await sync.run(config);
  assert.equal(guide.stats.fixtures, 2);
  assert.deepEqual(tv.settingsGroups(['Alpha', 'Beta'])['Другие турниры'], ['Italian Serie C', 'Youth Cup']);
  const events = ['Alpha', 'Beta', 'Italian Serie C'].map((tournament) => ({ tournament, broadcasts: [{}] }));
  store.writeJson(path.join(store.root, 'guide.json'), { v: 2, events });
  assert.deepEqual(sync.cached().events, events.slice(-1));
  assert.equal(sync.cached().stats.broadcasts, 1);
});

test('вкладки обновляются независимо, сохраняют лиги между турами и после сбоя', async (t) => {
  const { pages, fetch } = setup(t, game({ league: 'Australian W-League' })
    + game({ league: 'English PL 2' }) + game({ league: 'Beta' }));
  assert.deepEqual((await tv.schedule(6)).fixtures.map((f) => f.competition), ['Beta']);
  for (const name of ['womens-televised-football', 'international-underage-all-football']) {
    const file = path.join(store.root, name + '.json');
    store.writeJson(file, { ...store.readJson(file), at: Date.now() - 4 * HOUR });
  }
  pages['/womens-televised-football.php'] = '<html>error</html>';
  pages['/international-underage-all-football.php'] = game({ league: 'Beta' });
  const stale = await tv.schedule(6);
  assert.deepEqual(stale.fixtures, []);
  assert.match(stale.warning, /из кэша/);
  assert.equal(fetch.mock.callCount(), 5);
  pages['/womens-televised-football.php'] = game({ league: 'Gamma' });
  const next = await tv.schedule(6);
  assert.deepEqual(next.fixtures, []);
  assert.equal(next.warning, undefined);
  assert.equal(fetch.mock.callCount(), 6);
  assert.ok(tv.cachedExclusions().has('Gamma'));
});

test('при первом сбое вкладки показываем предупреждение и применяем доступный список', async (t) => {
  const { pages } = setup(t, game() + game({ league: 'Australian W-League' }));
  pages['/international-underage-all-football.php'] = '';
  const result = await tv.schedule(6);
  assert.match(result.warning, /фильтр временно недоступен/);
  assert.deepEqual(result.fixtures.map((f) => f.competition), ['English Premier League']);
});

test('после обновления расписания помним лиги между турами и после удаления кэша помним отключённые', async (t) => {
  const { pages, file } = setup(t, game({ league: 'Saudi Pro League - Week 17' }));
  await tv.schedule(6);
  const saved = store.readJson(file);
  store.writeJson(file, { ...saved, at: saved.at - 4 * HOUR });
  pages['/2day.php'] = game({ league: 'English League Two - Week 23' });
  await tv.schedule(6);
  assert.deepEqual(tv.settingsGroups()['Другие турниры'], ['English League Two', 'Saudi Pro League']);
  fs.unlinkSync(file);
  assert.deepEqual(tv.settingsGroups(['Saudi Pro League'])['Другие турниры'], ['Saudi Pro League']);
});

test('первое обновление заменяет старый ограниченный кэш, в ленте только игры с каналами', async (t) => {
  const { config, fetch, file } = setup(t, game({ league: 'English League One - Week 23' })
    + game({ title: 'Al Hilal v Al Nassr', league: 'Saudi Pro League', stations: [] }));
  store.writeJson(file, { v: 2, source: 'LiveOnSat', at: Date.now(), rows: tv.parse(game()) });
  const guide = await sync.run(config);
  assert.equal(fetch.mock.callCount(), 3);
  assert.equal(guide.stats.fixtures, 2);
  assert.deepEqual(guide.events.map((e) => e.tournament), ['English League One']);
  assert.deepEqual(tv.settingsGroups()['Другие турниры'], ['English League One', 'Saudi Pro League']);
});

test('после тайм-аута повторяем только основное расписание и завершаем синхронизацию', async (t) => {
  const { config, fetch } = setup(t);
  const messages = [];
  fetch.mock.mockImplementationOnce(async () => { throw new DOMException('timeout', 'TimeoutError'); });
  const guide = await sync.run(config, text => messages.push(text));
  assert.equal(guide.events.length, 1);
  assert.ok(messages.some(text => text.includes('Повторно')));
  const calls = fetch.mock.calls;
  assert.equal(calls.length, 4);
  assert.equal(calls[0].arguments[0], calls[3].arguments[0]);
  assert.notEqual(calls[0].arguments[1].signal, calls[3].arguments[1].signal);
});

test('при тайм-ауте берём доступный кэш сразу, с просроченным делаем только две попытки', async (t) => {
  const { config, fetch, file } = setup(t);
  const original = await sync.run(config);
  const saved = store.readJson(file);
  saved.at -= 4 * HOUR;
  store.writeJson(file, saved);
  fetch.mock.mockImplementation(async () => { throw new DOMException('timeout', 'TimeoutError'); });
  const fallback = await sync.run(config);
  assert.deepEqual(fallback.events, original.events);
  assert.match(fallback.stats.warning, /из кэша/);
  assert.equal(fetch.mock.callCount(), 4);
  saved.at -= 24 * HOUR;
  store.writeJson(file, saved);
  await assert.rejects(sync.run(config), /LiveOnSat не ответил вовремя после двух попыток/);
  assert.equal(fetch.mock.callCount(), 6);
  assert.deepEqual(sync.cached(), fallback);
});

test('кэш переживает сбой, через сутки используем последнюю сетку без перезаписи', async (t) => {
  const { config, fetch, file } = setup(t);
  const guide = await sync.run(config);
  const old = store.readJson(file);
  old.at -= 4 * HOUR;
  store.writeJson(file, old);
  fetch.mock.mockImplementation(async () => new Response('<html>error</html>'));
  const stale = await sync.run(config);
  assert.match(stale.stats.warning, /из кэша/);
  assert.deepEqual(stale.events, guide.events);
  assert.deepEqual(store.readJson(file), old);
  old.at -= 24 * HOUR;
  store.writeJson(file, old);
  const before = fs.readFileSync(path.join(store.root, 'guide.json'));
  await assert.rejects(sync.run(config), /LiveOnSat/);
  assert.deepEqual(fs.readFileSync(path.join(store.root, 'guide.json')), before);
});

test('старый кэш без турниров и HTTP 403 не обнуляют рабочую сетку', async (t) => {
  const { config, file, fetch } = setup(t);
  const old = { source: 'LiveOnSat', at: Date.now(), rows: [{ home: 'A', away: 'B', start, stations: [] }] };
  store.writeJson(file, old);
  const saved = { v: 2, events: [{ id: 'legacy', start }] };
  store.writeJson(path.join(store.root, 'guide.json'), saved);
  fetch.mock.mockImplementation(async () => new Response(null, { status: 403 }));
  await assert.rejects(sync.run(config), /LiveOnSat.*403/);
  assert.equal(fetch.mock.callCount(), 3);
  assert.deepEqual(sync.cached(), saved);
  assert.deepEqual(store.readJson(file), old);
});

test('без EPG можно включить трансляцию по ТВ-гиду, кэш связей остаётся прежним', async (t) => {
  const { config } = setup(t);
  const links = path.join(store.root, 'links.json');
  store.writeJson(links, { v: 2, feedVersion: 'old' });
  const guide = await sync.run({ ...config, epgUrl: '' });
  assert.match(guide.stats.warning, /только по LiveOnSat/);
  assert.deepEqual(guide.events[0].broadcasts[0].sources, ['broadcaster']);
  assert.equal(store.readJson(links).feedVersion, 'old');
});

test('оценка окончания учитывает только подходящие передачи EPG', () => {
  const stops = [15, 110, 125, 300].map((min) => ({ epg: { stop: start + min * 60000 } }));
  assert.equal(sync.estimatedEnd(start, stops), start + 125 * 60000);
  assert.equal(sync.estimatedEnd(start, [{ epg: null }]), start + 120 * 60000);
});
