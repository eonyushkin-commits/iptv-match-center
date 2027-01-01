'use strict';
const path = require('path');
const store = require('./store');
const { decodeEntities } = require('./epg/index');
const { competitionGroups, competitionNames, competitionFor } = require('./competitions');

const HOUR = 3600000;
const TTL = 3 * HOUR;
const DAY = 24 * HOUR;

// На LiveOnSat страна обычно вписана в имя самой станции. Убираем
// только явный маркер, номер канала остаётся значимым.
const MARKETS = {
  Polska: 'PL', France: 'FR', Czech: 'CZ', Cesko: 'CZ', Deutschland: 'DE',
  Deutsch: 'DE', Italia: 'IT', Portugal: 'PT', Espana: 'ES', España: 'ES',
  Nederland: 'NL', Sverige: 'SE', Norge: 'NO', Suomi: 'FI', Danmark: 'DK',
  Hrvatska: 'HR', Srbija: 'RS', Slovenija: 'SI', Albania: 'AL', Belgium: 'BE',
  Türkiye: 'TR', Israel: 'IL', Romania: 'RO', Hungary: 'HU', Hellas: 'GR',
  Georgia: 'GE', Qazaqstan: 'KZ', Ukraine: 'UA', Russia: 'RU', Brazil: 'BR',
  Belarus: 'BY', Argentina: 'AR', Canada: 'CA', USA: 'US', UK: 'GB', NZ: 'NZ', HK: 'HK',
};
const BRANDS = [
  [/^(Sky Sports|TNT Sports|BBC One|BBC Two|ITV1|ITV4)\b/i, 'GB'],
  [/^(Match!|Match TV|Match Premier|Match Football|Матч!)/i, 'RU'],
  [/^Diema Sport\b/i, 'BG'], [/^Movistar\b/i, 'ES'], [/^Idman TV\b/i, 'AZ'],
  [/^Canal\+ Sport 360\b/i, 'FR'], [/^V Sport Premium\b/i, 'SE'],
  [/^NBC Sports Network\b/i, 'US'], [/^Benfica TV\b/i, 'PT'],
];

function station(raw) {
  // Значок 📺 встречается и у линейных каналов, в том числе у Матч Премьер.
  const title = decodeEntities(raw).replace(/📺/gu, '').trim();
  if (/\$|\b(online|OTT|streaming|app|digital exclusive)\b/i.test(title)) return null;
  if (/^USA Network\b/i.test(title)) return { country: 'US', name: title };
  const words = title.split(/\s+/);
  const i = words.findIndex((w) => Object.hasOwn(MARKETS, w));
  const country = i >= 0 ? MARKETS[words[i]] : BRANDS.find(([re]) => re.test(title))?.[1];
  if (!country) return null;
  if (i >= 0) words.splice(i, 1);
  const name = words.join(' ').replace(/^Sport TV(\d)/i, 'Sport TV $1')
    .replace(/^Arena Premium (\d)/i, 'Arena Sport Premium $1');
  return { country, name };
}

// Каждый блок принадлежит ровно одному заголовку. Оставляем и игры
// без подходящих станций — их можно независимо найти в XMLTV.
function parse(html) {
  const games = new Map();
  const blocks = html.split(/<span\s+class\s*=\s*["']?comp_head["']?\s*>/i);
  for (const block of blocks.slice(1)) {
    const heading = decodeEntities(block.split('</span>', 1)[0].trim());
    const time = block.match(/class=["']fLeft_time_live dynamic-time["']\s+data-timestamp=["'](\d{10})["']/i);
    if (!time) continue;
    const start = Number(time[1]) * 1000;
    const competition = competitionFor(heading, start);
    if (!competition) continue;

    const title = block.match(/<div\s+class\s*=\s*["']?fLeft\b[^>]*>([^<>]+)<\/div>/i)?.[1];
    if (!title) continue;
    const sides = decodeEntities(title).replace(/&nbsp;|\s+/gi, ' ').trim().split(/\s+v(?:s\.?)?\s+/i);
    if (sides.length !== 2 || !sides[0] || !sides[1]) continue;
    const [home, away] = sides;
    const id = JSON.stringify([competition, start, home, away]);
    if (!games.has(id)) games.set(id, { id, competition, start, home, away, stations: [] });
    const row = games.get(id);

    // В подсказках есть вложенные таблицы. Берём текст ссылки только
    // из первой секции прямого эфира, без записей и повторов.
    const live = block.slice(time.index).split(/<!--\s*around all tables of a channel type [^>]*ENDS|class="fLeft_time_(?!live)/)[0];
    for (const m of live.matchAll(/onmouseout="return nd\(\);">\s*([^<>]+)<\/a>/gi)) {
      const entry = station(m[1]);
      if (entry && !row.stations.some((s) => s.country === entry.country && s.name === entry.name)) {
        row.stations.push(entry);
      }
    }
  }
  if (!games.size) throw new Error('не распознано расписание турниров');
  return [...games.values()];
}

function scheduleUrl(from, to) {
  const params = new URLSearchParams();
  for (const [prefix, ms] of [['start', from], ['end', to]]) {
    const [year, month, day] = new Date(ms).toISOString().slice(0, 10).split('-');
    params.set(prefix + '_dd', day);
    params.set(prefix + '_mm', month);
    params.set(prefix + '_yyyy', year);
  }
  params.set('postponed', '0');
  return 'https://liveonsat.com/2day.php?' + params;
}

// В v2 отсутствовали все матчи за пределами встроенного списка турниров.
const CACHE_VERSION = 3;
const MATCH_MAX_MS = 150 * 60000;
const cachePath = () => path.join(store.root, 'stations.json');

function discovered(saved) {
  return Array.isArray(saved?.competitions) ? saved.competitions : [];
}

const categories = [
  { page: 'womens-televised-football.php', label: 'Женские турниры' },
  { page: 'international-underage-all-football.php', label: 'Молодёжные турниры' },
];
const categoryPath = (page) => path.join(store.root, page.replace(/\.php$/, '.json'));

function readCategory(page) {
  const saved = store.readJson(categoryPath(page), null);
  if (Number.isFinite(saved?.at) && Array.isArray(saved.names) && saved.names.length
    && saved.names.every((name) => typeof name === 'string' && name.trim())) return saved;
  return { names: [] };
}

function cachedExclusions() {
  return new Set(categories.flatMap(({ page }) => readCategory(page).names));
}

async function fetchRows(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(25000) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return parse(await res.text());
}

async function categoryNames({ page, label }, now) {
  const saved = readCategory(page);
  const age = now - saved.at;
  if (age >= 0 && age < TTL) return saved;
  let rows;
  try {
    rows = await fetchRows('https://liveonsat.com/' + page);
  } catch {
    const status = saved.names.length ? 'список из кэша' : 'фильтр временно недоступен';
    return { names: saved.names, warning: label + ' — ' + status };
  }
  // Между турами и в межсезонье на вкладке могут отсутствовать целые лиги.
  const names = [...new Set([...saved.names, ...rows.map((row) => row.competition)])];
  try {
    store.writeJson(categoryPath(page), { at: now, names });
  } catch {
    return { names, warning: label + ' — не удалось сохранить список' };
  }
  return { names };
}

function settingsGroups(disabled = []) {
  const excluded = cachedExclusions();
  const groups = {};
  for (const [country, tournaments] of Object.entries(competitionGroups)) {
    const visible = tournaments.filter((name) => !excluded.has(name));
    if (visible.length) groups[country] = visible;
  }
  // Даже после удаления кэша отключённый турнир можно включить обратно.
  const names = new Set([...discovered(store.readJson(cachePath(), null)), ...disabled]);
  const other = [...names].filter((name) => typeof name === 'string' && name.trim()
    && !excluded.has(name) && !competitionNames.includes(name)).sort((a, b) => a.localeCompare(b, 'en'));
  if (other.length) groups['Другие турниры'] = other;
  return groups;
}

function validCache(saved) {
  return saved?.v === CACHE_VERSION && saved.source === 'LiveOnSat' && Number.isFinite(saved.at)
    && Array.isArray(saved.rows) && saved.rows.length > 0
    && saved.rows.every((row) => Number.isFinite(row?.start) && typeof row.competition === 'string'
      && typeof row.id === 'string' && typeof row.home === 'string' && typeof row.away === 'string'
      && Array.isArray(row.stations)
      && row.stations.every((s) => typeof s?.country === 'string' && typeof s.name === 'string'));
}

async function listings(now, until) {
  const file = cachePath();
  const saved = store.readJson(file, null);
  const age = validCache(saved) ? now - saved.at : Infinity;
  if (age >= 0 && age < TTL) return { rows: saved.rows };
  let rows;
  try {
    // Запас в конце покрывает TTL и смену даты в часовом поясе сайта.
    const url = scheduleUrl(now - MATCH_MAX_MS, until + TTL + 2 * HOUR);
    rows = await fetchRows(url);
    if (!rows.some((row) => row.start > now - MATCH_MAX_MS && row.start <= until + TTL + DAY)) {
      throw new Error('нет матчей в запрошенном периоде');
    }
  } catch (err) {
    if (age >= 0 && age < DAY && saved.rows.some((row) => row.start > now - MATCH_MAX_MS)) {
      return { rows: saved.rows, warning: 'LiveOnSat недоступен, расписание из кэша' };
    }
    throw new Error('LiveOnSat: ' + err.message);
  }
  try {
    // Между турами лига может пропасть из расписания на несколько недель.
    const competitions = [...new Set([...discovered(saved), ...rows.map((row) => row.competition)])];
    store.writeJson(file, { v: CACHE_VERSION, source: 'LiveOnSat', at: now, competitions, rows }, { pretty: false });
  } catch {
    return { rows, warning: 'Не удалось сохранить расписание ТВ' };
  }
  return { rows };
}

async function schedule(daysForward, disabledCompetitions = []) {
  const now = Date.now();
  const until = now + daysForward * DAY;
  const disabled = new Set(disabledCompetitions);
  const fixtures = [];
  const stationsByCountry = new Map();
  const [guide, ...lists] = await Promise.all([
    listings(now, until), ...categories.map((category) => categoryNames(category, now)),
  ]);
  const { rows } = guide;
  for (const list of lists) for (const name of list.names) disabled.add(name);
  const warning = [guide, ...lists].map((result) => result.warning).filter(Boolean).join(' · ') || undefined;
  for (const row of rows) {
    const { id, competition, start, home, away, stations } = row;
    if (disabled.has(competition) || start <= now - MATCH_MAX_MS || start > until) continue;
    fixtures.push({ id, competition, home, away, start });
    for (const { country, name } of stations) {
      if (!stationsByCountry.has(country)) stationsByCountry.set(country, new Map());
      const games = stationsByCountry.get(country);
      if (!games.has(id)) games.set(id, []);
      games.get(id).push(name);
    }
  }
  fixtures.sort((a, b) => a.start - b.start);
  return { fixtures, stationsByCountry, warning };
}

module.exports = { schedule, parse, scheduleUrl, settingsGroups, cachedExclusions, MATCH_MAX_MS };
