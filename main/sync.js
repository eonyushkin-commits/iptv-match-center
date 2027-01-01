'use strict';
const path = require('path');
const { Worker } = require('worker_threads');
const store = require('./store');
const playlist = require('./playlist');
const teams = require('./teams');
const liveonsat = require('./liveonsat');

const DAYS_FORWARD = 6;

// Версия 2, а не 1, и это не косметика. В 2.0.0 связи переиспользовались без
// проверки версии фида — и, что хуже, записывались обратно уже под ВЕРСИЕЙ
// НОВОГО фида. То есть негодный кэш «отмывался» и начинал выглядеть годным.
// Проверка, добавленная в 2.0.1, такой кэш отвергнуть не может: версии в нём
// совпадают честно. Живой случай: пользователь перебрал несколько EPG-фидов,
// один из них покрывал 24 канала вместо 3965, пустые связи от него отмылись и
// доехали до рабочего фида — в ленте не осталось ни одной трансляции из EPG.
//
// Смена номера формата выбрасывает такой кэш ровно один раз, при первом
// запуске новой версии. Дальше отмывать нечего: связи переиспользуются только
// при совпадении версии, значит записываются под той же, под которой считались.
const LINKS_FORMAT = 2;
// Версия формата сетки. Приложение носит то же имя, что и предшественник
// (1.4.8), а значит читает ТУ ЖЕ папку в %APPDATA% — и наткнётся на его
// guide.json, где у трансляции нет ни `sources`, ни `epg`. Рендерер на таком
// упал бы при первом же рисовании. Несовпадение версии считается отсутствием
// кэша: полный синк при запуске всё равно перезапишет файл.
const GUIDE_FORMAT = 2;
const linksPath = () => path.join(store.root, 'links.json');
const guidePath = () => path.join(store.root, 'guide.json');

/** Сетка с диска; чужая версия формата — то же, что отсутствие кэша (см.
 * GUIDE_FORMAT). Мигрировать незачем: полный синк идёт при каждом запуске. */
function cached() {
  const guide = store.readJson(guidePath(), null);
  if (guide?.v !== GUIDE_FORMAT || !Array.isArray(guide.events)) return null;
  // Сетка предыдущей версии показывается сразу при запуске, до синхронизации.
  const excluded = liveonsat.cachedExclusions();
  const events = guide.events.filter((e) => !excluded.has(e.tournament));
  if (events.length === guide.events.length) return guide;
  return { ...guide, events, stats: { ...guide.stats, events: events.length, broadcasts: countBroadcasts(events) } };
}

/**
 * Тяжёлый этап в рабочем потоке.
 *
 * Замерено на живом фиде: разбор 213 МБ XML — 2465 мс сплошной синхронной
 * работы, плюс около секунды на сопоставление, когда матчи новые. Окно рисует
 * свой процесс, но ввод и IPC обслуживает main, так что всё это время
 * приложение выглядит зависшим.
 *
 * Поток здесь по той же причине, что и в предыдущем проекте. Разница в том,
 * СКОЛЬКО он делает: там этап целиком повторялся каждый синк, здесь на
 * установившемся синке обе тяжёлые части не выполняются вовсе.
 */
function runStageInWorker(input, onProgress) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'stage-worker.js'), { workerData: input });
    let settled = false;
    // terminate() дожидаемся до того, как отдать результат: изолят потока
    // держит буфер фида и разобранные передачи, и пока он жив, эта память
    // числится за процессом.
    const finish = async (fn, value) => {
      if (settled) return;
      settled = true;
      try {
        await worker.terminate();
      } catch { /* поток уже мёртв — ровно то, чего мы и добивались */ }
      fn(value);
    };
    worker.on('message', (msg) => {
      if (msg.type === 'progress') onProgress(msg.text);
      else if (msg.type === 'done') finish(resolve, msg.result);
      else if (msg.type === 'error') finish(reject, new Error(msg.message));
    });
    worker.on('error', (err) => finish(reject, err));
    // Штатный выход после terminate() приходит уже после settled — важен
    // только случай, когда поток умер, ничего не сообщив.
    worker.on('exit', (code) => finish(reject, new Error(`рабочий поток завершился с кодом ${code}`)));
  });
}

/**
 * Пересборка сетки — «полная» по смыслу, но не по работе: каждый шаг сперва
 * спрашивает, изменилось ли то, от чего он зависит.
 */
async function run(config, onProgress = () => {}) {
  const { channels, epgUrl: fromPlaylist } = await playlist.load(config.playlistPath);
  const epgUrl = config.epgUrl || fromPlaylist;

  teams.ensureFile();

  onProgress('Загружаю матчи и телеканалы с LiveOnSat…');
  const { fixtures, stationsByCountry, warning } =
    await liveonsat.schedule(DAYS_FORWARD, config.disabledCompetitions);
  if (!fixtures.length && !warning) {
    const empty = { v: GUIDE_FORMAT, generatedAt: Date.now(), events: [],
      stats: { fixtures: 0, events: 0, broadcasts: 0, epgSkipped: true } };
    store.writeJson(guidePath(), empty);
    return empty;
  }
  const warnings = warning ? [warning] : [];
  const aliases = teams.load();

  // Сохранённое отдаём этапу ЦЕЛИКОМ, вместе с версией фида и отпечатком
  // каналов: годность проверяет он, потому что только он знает версию после
  // возможной перекачки. Отдать одни лишь связи, без версий, значит отдать их
  // без срока годности — на этом уже обожглись.
  const savedLinks = store.readJson(linksPath(), null);
  const { links, feedVersion, channelsKey, matcherKey, extraBroadcasts, candidates, stats: stageStats } =
    await runStageInWorker({
      epgUrl,
      cacheRoot: store.root,
      channels,
      fixtures,
      cachedLinks: savedLinks?.v === LINKS_FORMAT ? savedLinks : null,
      stationsByCountry,
      aliases,
    }, onProgress);

  // --- сборка сетки --------------------------------------------------------
  // Несколько записей плейлиста могут делить один tvg-id (варианты качества),
  // поэтому карточка канала перечисляет их все.
  const byTvgId = new Map();
  for (const ch of channels) {
    if (!ch.id) continue;
    if (!byTvgId.has(ch.id)) byTvgId.set(ch.id, []);
    byTvgId.get(ch.id).push(ch);
  }
  for (const list of byTvgId.values()) list.sort((x, y) => y.quality - x.quality);

  const events = [];
  for (const f of fixtures) {
    const epgLinks = links[String(f.id)]?.epg || [];
    const claimed = extraBroadcasts.get(f.id) || new Map();

    // Здесь и живёт главное отличие модели: связь несёт своё происхождение,
    // а не растворяется в безымянном списке id каналов.
    const merged = new Map();
    for (const e of epgLinks) {
      merged.set(e.channelId, {
        channelId: e.channelId,
        sources: ['epg'],
        epg: { title: e.title, start: e.start, stop: e.stop, exact: e.exact },
        broadcaster: null,
      });
    }
    for (const [chId, ev] of claimed) {
      const existing = merged.get(chId);
      if (existing) {
        existing.sources.push('broadcaster');
        existing.broadcaster = ev;
      } else {
        merged.set(chId, { channelId: chId, sources: ['broadcaster'], epg: null, broadcaster: ev });
      }
    }

    const broadcasts = [...merged.values()].map((b) => {
      const streams = byTvgId.get(b.channelId) || [];
      return {
        ...b,
        name: streams[0]?.name || b.channelId,
        streams: streams.map((s) => ({ name: s.name, url: s.url })),
      };
    });
    // Порядок — по надёжности, явно, а не по случайности сборки: подтверждено
    // обоими источниками, потом телепрограмма канала, потом голая заявка
    // правообладателя. Первое — единственное, что здесь вообще можно назвать
    // проверенным; последнее опровергнуть было нечем, а не подтверждено.
    const rank = (b) => (b.sources.length > 1 ? 0 : (b.epg ? 1 : 2));
    broadcasts.sort((a, b) => rank(a) - rank(b));

    if (!broadcasts.length) continue;
    const end = estimatedEnd(f.start, broadcasts);
    if (end <= Date.now()) continue;
    events.push({
      id: f.id,
      tournament: f.competition,
      home: f.home,
      away: f.away,
      start: f.start,
      end,
      broadcasts,
    });
  }
  events.sort((a, b) => a.start - b.start);

  if (stageStats.warning) warnings.push(stageStats.warning);
  const cutoff = Date.now() - liveonsat.MATCH_MAX_MS;
  if (!events.length && warnings.length && (fixtures.length || warning)
    && cached()?.events.some((e) => e.start > cutoff)) {
    throw new Error(warnings.join(' · '));
  }
  if (!stageStats.epgUnavailable) {
    store.writeJson(linksPath(), {
      v: LINKS_FORMAT, feedVersion, channelsKey, matcherKey, savedAt: Date.now(), byFixture: links,
    });
  }
  teams.recordCandidates(candidates);
  stageStats.warning = warnings.join(' · ') || null;
  const guide = {
    v: GUIDE_FORMAT,
    generatedAt: Date.now(),
    stats: { fixtures: fixtures.length, events: events.length, broadcasts: countBroadcasts(events), ...stageStats },
    events,
  };
  store.writeJson(guidePath(), guide);
  return guide;
}

const countBroadcasts = (events) => events.reduce((n, e) => n + e.broadcasts.length, 0);

// Окончание берём из программы, где найдены обе команды. Короткие
// анонсы и многочасовые студийные блоки не определяют длительность матча.
function estimatedEnd(start, broadcasts) {
  const stops = broadcasts.map((b) => b.epg?.stop)
    .filter((stop) => stop >= start + 105 * 60000 && stop <= start + liveonsat.MATCH_MAX_MS);
  return stops.length ? Math.max(...stops) : start + 120 * 60000;
}

module.exports = { run, cached, estimatedEnd };
