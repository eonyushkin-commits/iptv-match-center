'use strict';

const el = (id) => document.getElementById(id);

let guide = null;
let filter = 'all';

const TIME = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
const DAY = new Intl.DateTimeFormat('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' });

function showDiag(message) {
  const diag = el('diag');
  diag.hidden = !message;
  diag.textContent = message || '';
}

// День в ЛОКАЛЬНОЙ зоне. Через toISOString() здесь была бы дата по UTC — при
// том что время на карточке рисуется через Intl, то есть локальное. У матча,
// начинающегося в 00:30 по Москве, UTC-дата вчерашняя, и ярлык выходил
// «Сегодня» вместо «Завтра»: задевало всё, что стартует после 21:00 UTC.
function localDay(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function dateBadge(startMs) {
  const day = localDay(new Date(startMs));
  const today = new Date();
  if (day === localDay(today)) return 'Сегодня';
  // setDate, а не +86400000: в сутках перехода на летнее время не 24 часа.
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (day === localDay(tomorrow)) return 'Завтра';
  return DAY.format(new Date(startMs));
}

// У сохранённых сеток 2.3.х нет времени окончания.
const endOf = (event) => event.end ?? event.start + 120 * 60000;

function initials(team) {
  const words = team.match(/[\p{L}\p{N}]+/gu) || [];
  return (words.length > 1 ? words[0][0] + words[1][0] : team.slice(0, 2)).toUpperCase();
}

/**
 * Откуда взялась эта связь — словами, для подсказки на чипе.
 *
 * Ради этого затевалась вся модель с происхождением. В предыдущем проекте
 * канал попадал в карточку безымянно, и на вопрос «почему он здесь» нельзя
 * было ответить, не прогнав сопоставление заново — что и пришлось делать
 * вживую, когда два канала показали не тот матч.
 */
function provenanceText(b) {
  const lines = [];
  if (b.epg) {
    const when = `${TIME.format(new Date(b.epg.start))}${b.epg.stop ? '–' + TIME.format(new Date(b.epg.stop)) : ''}`;
    lines.push(`В программе канала: «${b.epg.title}» (${when})`);
    if (!b.epg.exact) lines.push('Имя команды опознано неточно');
  }
  if (b.broadcaster) lines.push(`${b.broadcaster.source || 'ТВ-гид'} указывает «${b.broadcaster.station}» (${b.broadcaster.country})`);
  if (b.sources.length > 1) lines.push('Подтверждено обоими источниками');
  else if (!b.epg) lines.push('Телепрограмма канала это не подтверждает');
  lines.push('', ...b.streams.map((s) => s.name));
  return lines.join('\n');
}

/**
 * Три состояния надёжности. Различает ЦВЕТ — он читается быстрее значка, и
 * по просьбе пользователя остался единственным признаком у двух слабых
 * состояний: значки `·`/`?` и пунктир убраны, галка у подтверждённого
 * оставлена. Что именно стоит за цветом, по-прежнему называет подсказка на
 * чипе, так что сведения не потеряны — только разгружен вид.
 */
const KIND = {
  confirmed: { cls: 'is-confirmed', mark: '✓' }, // EPG и телегид сошлись
  epg: { cls: 'is-epg', mark: '' }, // только телепрограмма канала
  listing: { cls: 'is-listing', mark: '' }, // только расписание ТВ
};

const kindOf = (b) => (b.sources.length > 1 ? KIND.confirmed : (b.epg ? KIND.epg : KIND.listing));

// Один канал встречается у нескольких матчей. Подсвечиваем только ту
// пару, с которой открыли VLC, в том числе после пересборки ленты.
let playing;
function markPlaying(selection) {
  playing = selection;
  const list = el('list');
  list.querySelector('.chip[aria-current]')?.removeAttribute('aria-current');
  if (!playing) return;
  const card = list.querySelector(`.card[data-event-id="${CSS.escape(playing.eventId)}"]`);
  const chip = card?.querySelector(`.chip[data-channel-id="${CSS.escape(playing.channelId)}"]`);
  chip?.setAttribute('aria-current', 'true');
}

window.api.onVlcPlaying(markPlaying);
window.api.vlcCurrent().then((selection) => {
  if (playing === undefined) markPlaying(selection);
});

function chipFor(event, broadcast) {
  const chip = document.createElement('button');
  chip.className = 'chip';
  chip.dataset.channelId = broadcast.channelId;
  const kind = kindOf(broadcast);
  chip.classList.add(kind.cls);

  if (kind.mark) {
    const mark = document.createElement('span');
    mark.className = 'mark';
    mark.textContent = kind.mark;
    chip.append(mark);
  }
  chip.append(document.createTextNode(broadcast.name));

  chip.title = provenanceText(broadcast);
  chip.addEventListener('click', (e) => { e.stopPropagation(); play(event, broadcast); });
  return chip;
}

const crestCache = new Map();
const crestSample = document.createElement('canvas').getContext('2d', { willReadFrequently: true });

function crestCanvas(mark, img) {
  const { team, tournament } = mark.dataset;
  const size = Math.round((team ? 23 : 16) * window.devicePixelRatio);
  const key = JSON.stringify([size, tournament, team]);
  const cached = crestCache.get(key);
  if (!img && (!cached || cached.until <= Date.now())) return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  canvas.className = team ? 'crest' : 'league-crest';
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  if (!ctx || !crestSample) return img;
  let pixels = cached?.pixels;
  if (img) {
    // Рисуем SVG в 8 раз крупнее и усредняем цвет с учётом прозрачности.
    const factor = 8;
    const side = size * factor;
    if (crestSample.canvas.width !== side || crestSample.canvas.height !== side) {
      crestSample.canvas.width = crestSample.canvas.height = side;
    }
    crestSample.clearRect(0, 0, side, side);
    const scale = side / Math.max(img.naturalWidth, img.naturalHeight);
    const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
    crestSample.drawImage(img, (side - w) / 2, (side - h) / 2, w, h);
    const src = crestSample.getImageData(0, 0, side, side).data;
    pixels = ctx.createImageData(size, size);
    const dst = pixels.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let r = 0, g = 0, b = 0, alpha = 0;
        for (let j = 0; j < factor; j++) {
          let i = ((y * factor + j) * side + x * factor) * 4;
          for (let k = 0; k < factor; k++, i += 4) {
            const a = src[i + 3];
            r += src[i] * a;
            g += src[i + 1] * a;
            b += src[i + 2] * a;
            alpha += a;
          }
        }
        if (!alpha) continue;
        const offset = (y * size + x) * 4;
        dst[offset] = r / alpha;
        dst[offset + 1] = g / alpha;
        dst[offset + 2] = b / alpha;
        dst[offset + 3] = alpha / (factor * factor);
      }
    }
    if (crestCache.size >= 512) crestCache.delete(crestCache.keys().next().value);
    crestCache.set(key, { pixels, source: img.title, until: Date.now() + 15 * 60000 });
  }
  canvas.title = img ? img.title : cached.source;
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

const logoQueue = [];
let loadingLogos = 0;
const visibleLogos = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue;
    visibleLogos.unobserve(target);
    logoQueue.push(target);
  }
  drainLogos();
}, { rootMargin: '120px' });

function drainLogos() {
  while (loadingLogos < 4 && logoQueue.length) {
    const mark = logoQueue.shift();
    if (!mark.isConnected) continue;
    loadingLogos++;
    loadLogo(mark).finally(() => {
      loadingLogos--;
      drainLogos();
    });
  }
}

async function loadLogo(mark) {
  const { tournament, team } = mark.dataset;
  for (const backup of [false, true]) {
    if (!mark.isConnected) return;
    try {
      const logo = await window.api.logo(tournament, team, backup);
      if (!logo) continue;
      const img = new Image();
      img.className = team ? 'crest' : 'league-crest';
      img.alt = '';
      img.src = logo.src;
      await img.decode();
      if (!mark.isConnected) return;
      img.title = backup ? 'JoseArroyave / football-logos' : 'FootyLogos.com';
      let icon;
      try { icon = crestCanvas(mark, img); }
      catch { icon = img; }
      mark.replaceWith(icon);
      return;
    } catch { /* Если источник недоступен или файл не читается, пробуем резервный. */ }
  }
  if (!team) mark.remove();
}

function teamMark(tournament, team = '') {
  const mark = document.createElement('span');
  mark.className = team ? 'team-mark' : 'league-crest';
  mark.setAttribute('aria-hidden', 'true');
  mark.dataset.tournament = tournament;
  mark.dataset.team = team;
  const cached = crestCanvas(mark);
  if (cached) return cached;
  if (team) mark.textContent = initials(team);
  visibleLogos.observe(mark);
  return mark;
}

function teamsGrid(event) {
  const grid = document.createElement('div');
  grid.className = 'teams';
  for (const team of [event.home, event.away]) {
    const row = document.createElement('div');
    row.className = 'team';
    const name = document.createElement('span');
    name.className = 'team-name';
    name.textContent = team;
    name.title = team;
    row.append(teamMark(event.tournament, team), name);
    grid.append(row);
  }

  const side = document.createElement('div');
  side.className = 'side is-time';
  side.textContent = TIME.format(event.start);
  grid.append(side);
  return grid;
}

const ACCENTS = ['#7eb2fb', '#e9a1be', '#60c6ab', '#bc9bf4', '#edb06f', '#72c7e4', '#e68982'];

function matchCard(event, live) {
  const card = document.createElement('article');
  card.className = 'card';
  card.dataset.eventId = event.id;
  if (live) card.classList.add('is-live');
  // Выбор цвета зависит только от названия турнира.
  const hash = [...event.tournament].reduce((sum, ch) => sum + ch.codePointAt(0), 0);
  card.style.setProperty('--accent', ACCENTS[hash % ACCENTS.length]);

  const top = document.createElement('div');
  top.className = 'top';
  const league = document.createElement('div');
  league.className = 'league';
  const lname = document.createElement('span');
  lname.textContent = event.tournament;
  league.append(teamMark(event.tournament), lname);
  top.append(league);

  const badge = document.createElement('span');
  if (live) {
    badge.className = 'badge is-live';
    badge.textContent = 'В эфире';
    badge.title = 'По расписанию примерно до ' + TIME.format(endOf(event));
  } else {
    badge.className = 'badge';
    badge.textContent = dateBadge(event.start);
  }
  top.append(badge);
  card.append(top, teamsGrid(event));

  const chips = document.createElement('div');
  chips.className = 'chips';
  for (const b of event.broadcasts) chips.append(chipFor(event, b));
  card.append(chips);

  card.addEventListener('click', () => play(event, event.broadcasts[0]));
  return card;
}

async function play(event, broadcast) {
  const stream = broadcast?.streams[0];
  if (!stream) return;
  showDiag(`Запускаю ${broadcast.name}…`);
  const res = await window.api.vlcPlay(stream.url, event.id, broadcast.channelId);
  showDiag(res.ok ? '' : `Не удалось запустить VLC: ${res.error}`);
}

function section(title, events, live = false) {
  const wrap = document.createElement('section');
  const h = document.createElement('h2');
  h.textContent = title;
  wrap.append(h);
  for (const e of events) wrap.append(matchCard(e, live));
  return wrap;
}

function renderFilters() {
  for (const b of el('filters').querySelectorAll('.filter')) {
    b.setAttribute('aria-pressed', String(b.dataset.filter === filter));
  }
}

let renderedAt = 0;
let syncFailed = false;
function render() {
  renderedAt = Date.now();
  renderFilters();
  const list = el('list');
  for (const mark of list.querySelectorAll('[data-tournament]')) visibleLogos.unobserve(mark);
  list.replaceChildren();

  const all = guide?.events.filter((e) => endOf(e) > renderedAt) ?? [];
  if (!all.length) {
    const p = document.createElement('p');
    p.className = 'empty';
    if (syncing) p.textContent = 'Загружаю расписание…';
    else if (syncFailed) p.textContent = 'Нет актуального расписания. Попробуйте обновить позже.';
    else p.textContent = guide ? 'Матчей с трансляциями не нашлось.' : 'Сетки пока нет — нажмите «Обновить».';
    list.append(p);
    return;
  }

  const live = all.filter((e) => e.start <= renderedAt);
  const upcoming = all.filter((e) => e.start > renderedAt);
  if (filter !== 'upcoming' && live.length) list.append(section('Сейчас в эфире', live, true));
  if (filter !== 'live' && upcoming.length) list.append(section('Предстоящие', upcoming));
  markPlaying(playing);
  if (!list.children.length) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = filter === 'live' ? 'Сейчас никто не играет.' : 'Матчей не найдено.';
    list.append(p);
  }
}

el('filters').addEventListener('click', (e) => {
  const b = e.target.closest('.filter');
  if (!b) return;
  filter = b.dataset.filter;
  render();
});

let syncing = false;

async function doFullSync() {
  if (syncing) return;
  syncing = true;
  const btn = el('sync');
  const list = el('list');
  const scrollTop = list.scrollTop;
  btn.disabled = true;
  if (!guide?.events.some((e) => endOf(e) > Date.now())) render();
  el('status').textContent = 'Синхронизация…';

  const res = await window.api.sync();
  btn.disabled = false;
  syncing = false;
  syncFailed = !res.ok;

  if (!res.ok) {
    const saved = guide ? ` · Сетка от ${DAY.format(guide.generatedAt)}, ${TIME.format(guide.generatedAt)}` : '';
    el('status').textContent = `Не удалось обновить: ${res.error}${saved}`;
    if (!guide?.events.some((e) => endOf(e) > Date.now())) render();
    return;
  }
  guide = res.guide;
  const s = guide.stats;
  el('status').textContent = `Обновлено ${TIME.format(new Date(guide.generatedAt))} · матчей ${s.events}`
    + ` · трансляций ${s.broadcasts}`
    + (s.epgUnavailable || s.epgSkipped ? '' : s.indexReused ? ' · EPG из индекса' : ' · EPG разобран заново')
    + (s.reusedLinks ? ` · связей переиспользовано ${s.reusedLinks}` : '')
    // Строку прогресса с предупреждением этапа эта итоговая затирает через
    // миллисекунды — поэтому оно приезжает в stats и повторяется здесь.
    + (s.warning ? ` · ${s.warning}` : '');
  render();
  list.scrollTop = scrollTop;
}

// Местные часы переключают карточки между разделами без запросов к сети.
function tick() {
  if (!guide) return;
  const now = Date.now();
  const passed = (t) => t > renderedAt && t <= now;
  if (now >= renderedAt && localDay(new Date(now)) === localDay(new Date(renderedAt))
    && !guide.events.some((e) => passed(e.start) || passed(endOf(e)))) return;
  const top = el('list').scrollTop;
  render();
  el('list').scrollTop = top;
}

el('sync').addEventListener('click', doFullSync);

// Условие про плейлист, а не про уже собранную сетку: иначе упавший на
// запуске синк при отсутствии кэша оставлял бы приложение мёртвым навсегда.
let playlistReady = false;
setInterval(() => { if (playlistReady) doFullSync(); }, 60 * 60 * 1000);
setInterval(() => { if (playlistReady && !guide) doFullSync(); }, 5 * 60 * 1000);
setInterval(tick, 15000);
document.addEventListener('visibilitychange', tick);

window.api.onProgress(({ text }) => { el('status').textContent = text; });

/* ---------------- обновление ---------------- */

const updateButtons = document.querySelectorAll('button[data-update]');
let dismissedUpdate;

function renderUpdate({ currentVersion, status, version, percent, message, retry }) {
  document.title = 'IPTV Матч-центр ' + currentVersion;
  el('appVersion').textContent = 'Версия ' + currentVersion;
  el('updateNotes').textContent = version ? 'Что нового в ' + version : 'Что нового';
  const text = {
    idle: '',
    disabled: 'В режиме разработки обновления отключены',
    checking: 'Проверяем обновления…',
    current: 'Установлена последняя версия',
    available: 'Доступна версия ' + version,
    downloading: 'Загружаем ' + version + (percent == null ? '…' : ' · ' + percent + '%'),
    ready: 'Версия ' + version + ' загружена. При установке приложение перезапустится и прервёт трансляцию.',
    installing: 'Устанавливаем ' + version + '…',
    error: message,
  }[status];
  el('updateStatus').textContent = text;
  const action = { idle: 'check', current: 'check', available: 'download', ready: 'install', error: retry }[status];
  for (const button of updateButtons) button.hidden = button.dataset.update !== action;

  const banner = el('updateBanner');
  banner.dataset.key = version + ':' + status;
  banner.hidden = dismissedUpdate === banner.dataset.key ||
    !['available', 'downloading', 'ready', 'installing', 'error'].includes(status);
  banner.dataset.status = status;
  el('updateBannerText').textContent = text;
  const bar = el('updateProgress');
  bar.hidden = status !== 'downloading';
  if (percent == null) bar.removeAttribute('value');
  else bar.value = percent;
}

// Событие может опередить ответ на первоначальный запрос состояния.
let receivedUpdate = false;
window.api.onUpdate((state) => {
  receivedUpdate = true;
  renderUpdate(state);
});
window.api.getUpdate().then((state) => {
  if (!receivedUpdate) renderUpdate(state);
});

for (const button of updateButtons) {
  button.addEventListener('click', (event) => {
    // При попадании в кэш кнопка установки может появиться уже ко второму клику.
    if (event.detail > 1) return;
    dismissedUpdate = undefined;
    const action = button.dataset.update;
    if (action === 'check') window.api.checkUpdate();
    if (action === 'download') window.api.downloadUpdate();
    if (action === 'install') window.api.installUpdate();
  });
}
el('updateDismiss').addEventListener('click', () => {
  const banner = el('updateBanner');
  dismissedUpdate = banner.dataset.key;
  banner.hidden = true;
});
el('updateNotes').addEventListener('click', () => window.api.openReleaseNotes());

/* ---------------- настройки ---------------- */

function settingsError(message) {
  const p = el('settingsError');
  p.hidden = !message;
  p.textContent = message || '';
}

function renderCompetitions(groups, disabledNames) {
  const list = el('competitionsList');
  el('competitionSearch').value = '';
  el('noCompetitions').hidden = true;
  for (const mark of list.querySelectorAll('[data-tournament]')) visibleLogos.unobserve(mark);
  list.replaceChildren();
  for (const [country, names] of Object.entries(groups)) {
    const group = document.createElement('div');
    group.className = 'comp-group';
    const title = document.createElement('h3');
    title.textContent = country;
    group.append(title);
    for (const name of names) {
      const label = document.createElement('label');
      label.className = 'comp-item';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = name;
      cb.checked = !disabledNames.includes(name);
      const span = document.createElement('span');
      span.textContent = name;
      label.append(cb, teamMark(name), span);
      group.append(label);
    }
    list.append(group);
  }
}

// Поиск только скрывает строки, при сохранении учитываются все флажки.
const searchKey = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
el('competitionSearch').addEventListener('input', (event) => {
  const query = searchKey(event.target.value);
  const list = el('competitionsList');
  for (const group of list.children) {
    for (const item of group.querySelectorAll('.comp-item')) {
      item.hidden = !searchKey(item.textContent).includes(query);
    }
    group.hidden = !group.querySelector('.comp-item:not([hidden])');
  }
  el('noCompetitions').hidden = !!list.querySelector('.comp-group:not([hidden])');
});

// В конфиг пишется список ВЫКЛЮЧЕННЫХ турниров, а не включённых: тогда
// отсутствие поля означает «ничего не выключено», то есть прежнее поведение
// для уже существующих конфигов, без нужды перечислять все турниры явно.
const disabledCompetitionNames = () =>
  [...el('competitionsList').querySelectorAll('input[type="checkbox"]')]
    .filter((cb) => !cb.checked)
    .map((cb) => cb.value);

el('openSettings').addEventListener('click', async () => {
  const s = await window.api.getSettings();
  el('playlistInput').value = s.playlistPath;
  el('epgInput').value = s.epgUrl;
  el('vlcPathInput').value = s.vlcPath;
  renderCompetitions(s.competitionGroups, s.disabledCompetitions);
  settingsError('');
  el('settingsDialog').showModal();
});

el('browsePlaylist').addEventListener('click', async () => {
  const picked = await window.api.choosePlaylist();
  if (picked) el('playlistInput').value = picked;
});

el('browseVlcPath').addEventListener('click', async () => {
  const picked = await window.api.chooseVlcPath();
  if (picked) el('vlcPathInput').value = picked;
});

el('settingsCancel').addEventListener('click', () => el('settingsDialog').close());

el('settingsSave').addEventListener('click', async () => {
  const playlistPath = el('playlistInput').value.trim();
  if (!playlistPath) { settingsError('Укажите файл или ссылку на плейлист'); return; }
  const res = await window.api.saveSettings({
    playlistPath,
    epgUrl: el('epgInput').value.trim(),
    vlcPath: el('vlcPathInput').value.trim(),
    disabledCompetitions: disabledCompetitionNames(),
  });
  if (!res.ok) { settingsError(res.error); return; }
  // Плейлист заведомо читается — settings:save проверяет это до записи
  // конфига. Значит и автоматические повторы синка теперь имеют смысл.
  playlistReady = true;
  el('settingsDialog').close();
  el('status').textContent = `Плейлист загружен: ${res.count} каналов · нажмите «Обновить»`;
});

(async () => {
  // Сперва сетка с диска, потом плейлист: он бывает ссылкой, и ждать сети,
  // чтобы показать уже лежащие на диске карточки, незачем.
  guide = await window.api.cachedGuide();
  render();
  const pl = await window.api.playlistStatus();
  playlistReady = pl.exists;

  if (!pl.exists) {
    el('status').textContent = pl.path
      ? `Не удалось загрузить плейлист: ${pl.error || 'проверьте config.json'}`
      : 'Плейлист не задан — укажите playlistPath в config.json';
  } else if (guide) {
    el('status').textContent = `Сетка от ${TIME.format(new Date(guide.generatedAt))} · каналов ${pl.count}`;
  } else {
    el('status').textContent = `Каналов в плейлисте ${pl.count} — нажмите «Обновить»`;
  }
  if (pl.exists) doFullSync();
})();
