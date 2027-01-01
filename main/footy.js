'use strict';

const { clean, regionFor, clubFile, svg } = require('./crests');
const ids = new Map(Object.entries(require('./footy-ids.json')));
const leagues = new Map(Object.entries(require('./league-logos.json')));
const store = require('./store');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');

const DAY = 86400000;
const source = 'https://www.footylogos.com/data/';
const trusted = url => typeof url === 'string' &&
  /^https:\/\/assets\.footylogos\.com\/logos\/[\w./%-]+\.(png|svg)$/i.test(url);

function indexPacks(data) {
  const links = new Map(), names = new Map();
  for (const pack of data.collections) {
    for (const team of pack.teams) {
      if (!trusted(team.img) || !team.slug || !team.name) continue;
      links.set(team.slug, team.img);
      if (!pack.country) continue;
      const country = ({ czechia: 'czech-republic', 'united-arab-emirates': 'uae' })[pack.country] || pack.country;
      for (const name of [team.name, team.slug]) {
        const key = country + '/' + clean(name);
        names.set(key, names.has(key) && names.get(key) !== team.slug ? null : team.slug);
      }
    }
  }
  if (!links.size) throw Error('Пустой каталог FootyLogos');
  return { links, names };
}

function resolveLogo(league, club, index) {
  if (!club) {
    const [slug, file] = leagues.get(league.replace(/ (Qualification|Play-Off)$/, '')) || [];
    return { slug, fallback: svg(file) };
  }
  const file = clubFile(league, club);
  const region = regionFor(league, club);
  const known = ids.get(file);
  const slug = index?.links.has(known) ? known : index?.names.get(region + '/' + clean(club));
  return { primary: index?.links.get(slug), fallback: svg(file) };
}

async function download(url, limit) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: 'error' });
  if (!res.ok) throw Error('HTTP ' + res.status);
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > limit) throw Error('Превышен размер файла');
    chunks.push(chunk);
  }
  if (!size) throw Error('Пустой ответ');
  return Buffer.concat(chunks);
}

function createLogos() {
  const dir = path.join(store.root, 'logos');
  const packs = path.join(dir, 'packs.json');
  const pending = new Map(), retry = new Map();
  let nextCheck = 0, index, refresh;

  async function catalog() {
    if (Date.now() < nextCheck) return index;
    if (!refresh) {
      refresh = (async () => {
        try {
          const saved = store.readJson(packs, null);
          if (saved?.data) {
            index = indexPacks(saved.data);
            if (Number.isFinite(saved.at) && saved.at <= Date.now()) {
              nextCheck = saved.at + DAY;
              if (nextCheck > Date.now()) return;
            }
          }
        } catch { /* Повреждённый каталог заменим при загрузке. */ }
        try {
          const data = JSON.parse(await download(source + 'competition-packs.json', 5e6));
          index = indexPacks(data);
          store.writeJson(packs, { at: Date.now(), data }, { pretty: false });
          nextCheck = Date.now() + DAY;
        } catch { nextCheck = Date.now() + 15 * 60000; }
      })().finally(() => { refresh = null; });
    }
    if (!index) await refresh;
    return index;
  }

  async function image(key, slug) {
    const id = createHash('sha256').update(key).digest('hex');
    const file = path.join(dir, id + '.json');
    let cached;
    try {
      cached = JSON.parse(await fs.readFile(file, 'utf8'));
      if (!/^data:image\/(png|svg\+xml);base64,/.test(cached?.src)) cached = null;
    } catch { /* Первый запрос */ }
    if (cached?.at > Date.now() - 30 * DAY || retry.get(key) > Date.now()) return cached;
    try {
      let url = key;
      if (slug) {
        const record = JSON.parse(await download(key, 128000));
        if (record.slug !== slug || record.type !== 'competition') throw Error('Неверный турнир');
        const files = record.primary.files;
        url = [files.svg, files.png].find(trusted);
        if (!url) throw Error('Нет логотипа');
      }
      const bytes = await download(url, 4e6);
      const png = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
      if (!png && !/<svg[\s>]/i.test(bytes.subarray(0, 4096).toString())) throw Error('Неверное изображение');
      const src = 'data:image/' + (png ? 'png' : 'svg+xml') + ';base64,' + bytes.toString('base64');
      const result = { src, at: Date.now() };
      try { store.writeJson(file, result, { pretty: false }); } catch { /* Кэш необязателен. */ }
      retry.delete(key);
      return result;
    } catch {
      retry.set(key, Date.now() + 15 * 60000);
      return cached;
    }
  }

  return async function load(league, club, backup = false) {
    if (typeof league !== 'string' || typeof club !== 'string') return null;
    const { primary, fallback, slug } = resolveLogo(league, club, club && !backup ? await catalog() : null);
    const key = backup ? fallback : slug ? source + 'crests/' + slug + '.json' : primary;
    if (!key) return null;
    if (!pending.has(key)) {
      pending.set(key, image(key, !backup && slug).finally(() => pending.delete(key)));
    }
    return pending.get(key);
  };
}

module.exports = { createLogos, indexPacks, resolveLogo };
