'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { tokens } = require('./normalize');
const { firstAtOrAfter } = require('./epg/index');

/**
 * Отпечаток самого сопоставления: исходники, которые решают, что с чем
 * совпадает, плюс словарь имён.
 *
 * Кэш связей нельзя привязывать к одним лишь ДАННЫМ (фид, набор каналов):
 * результат зависит ещё и от того, ЧЕМ он посчитан. Поймано дважды живьём.
 *
 * Раз: исправление нечёткого сравнения не убрало из ленты ложный канал Disney
 * — кэш признал себя годным, ведь фид не менялся, — и правка вступила бы в
 * силу лишь через шесть часов, при следующей перекачке.
 *
 * Два, и это хуже: правка `teams.json` не влияла ни на что по той же причине.
 * То есть главная идея словаря — «имена команд это данные, добавил клуб и
 * сразу работает, без выпуска новой версии» — молча работала вхолостую.
 *
 * Считается по СОДЕРЖИМОМУ файлов, а не номером версии, который надо помнить
 * и поднимать руками: за один вечер я забыл это сделать дважды. Чтение своих
 * же исходников работает и из app.asar; стоит один раз за запуск.
 */
let sourceHash = null;
function matcherKey(aliases) {
  if (sourceHash === null) {
    const h = crypto.createHash('sha1');
    // Оба файла целиком определяют исход: link.js — правила, normalize.js —
    // канонизацию и транслитерацию, на которой эти правила стоят.
    for (const f of [__filename, path.join(__dirname, 'normalize.js')]) {
      try {
        h.update(fs.readFileSync(f));
      } catch {
        // Прочитать себя не вышло — берём заведомо неповторимое значение,
        // чтобы кэш считался негодным. Лишний пересчёт дешевле молчаливой
        // ошибки: именно молчаливость и была тут главной бедой.
        h.update(`нечитаемо-${Date.now()}-${Math.random()}`);
      }
    }
    sourceHash = h.digest('hex').slice(0, 12);
  }
  // Словарь сериализуем по отсортированным ключам: порядок в объекте не
  // должен менять отпечаток, иначе кэш будет сбрасываться на ровном месте.
  const stable = JSON.stringify(Object.keys(aliases || {}).sort().map((k) => [k, aliases[k]]));
  return crypto.createHash('sha1').update(sourceHash + stable).digest('hex').slice(0, 16);
}

const WINDOW_MS = 90 * 60 * 1000;
const CYRILLIC = /\p{Script=Cyrillic}/u;

/** «Málaga» -> «malaga», «Beşiktaş» -> «besiktas». Разложение по Unicode и
 * снятие комбинирующих знаков — единственное расхождение, которое бывает
 * между латинским заголовком и латинским же именем команды. */
const foldDiacritics = (s) => s.normalize('NFD').replace(/\p{M}/gu, '');

/** Классическое редакционное расстояние. Две строки таблицы вместо всей:
 * вызовов сотни тысяч на холодный синк, и матрица на каждый из них съедала
 * пятую часть времени сопоставления. */
function levenshtein(a, b) {
  let prev = new Array(b.length + 1);
  let cur = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = a[i - 1] === b[j - 1]
        ? prev[j - 1]
        : 1 + Math.min(prev[j - 1], prev[j], cur[j - 1]);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

// На названия каналов эти замены не распространяются. Здесь важны
// сочетания слов, например «Манчестер Сити» и «Man City».
const SPELLINGS = new Map([
  ['man', 'manchester'], ['utd', 'united'], ['yunaited', 'united'], ['siti', 'city'],
  ['sheffild', 'sheffield'], ['atletik', 'athletic'], ['taun', 'town'],
  ['reindzhers', 'rangers'], ['kaunti', 'county'], ['uonderers', 'wanderers'],
]);
const teamWords = (text) => tokens(text).map((w) => SPELLINGS.get(w) || w);
const CLUB_WORDS = new Set(['fc', 'cf', 'sc', 'afc', 'cfc', 'fk', 'ac', 'sk', 'club']);
const COMMON = new Set([
  'united', 'city', 'town', 'athletic', 'albion', 'wanderers', 'rangers', 'county',
  'rovers', 'west', 'manchester', 'sheffield', 'bristol',
]);

function prepareForms(forms, opponents) {
  const other = new Set(opponents.flat());
  return forms.map((words, index) => {
    const name = words.filter((w) => !CLUB_WORDS.has(w));
    const distinct = name.filter((w) => !COMMON.has(w) && !other.has(w));
    // Если все слова общие, требуем их вместе. «Manchester» не отличает
    // City от United, но «Manchester City» однозначно задаёт клуб.
    if (!name.length || (index > 0 && !distinct.length && name.length === 1)) return null;
    return { distinct, name };
  }).filter(Boolean);
}

// Встречаются и прямой, и обратный порядок. Отдельные анонсы за «|»
// не должны давать вторую команду к матчу из соседней части заголовка.
function titleSides(title) {
  for (const section of title.split('|')) {
    const parts = section.split(/\s+(?:vs?\.?|против|x|х|×|[-–—/])\s+/i);
    if (parts.length === 2) return parts.map((part) => new Set(teamWords(part)));
  }
  return null;
}

const ENGLISH_TITLES = new Map([
  ['English Premier League', /английская премьер[- ]лига|english premier league|\bepl\b|(?<!\p{L})апл(?!\p{L})/iu],
  ['English Championship', /английский чемпионшип|(?:english|efl) championship/i],
  ['English FA Cup', /кубок англии|\bfa cup\b/i],
  ['English League Cup', /кубок английской лиги|\b(?:english league|efl|carabao) cup\b/i],
]);

function wrongCompetition(title, competition) {
  if (!ENGLISH_TITLES.has(competition)) return false;
  for (const [name, pattern] of ENGLISH_TITLES) {
    if (name !== competition && pattern.test(title)) return true;
  }
  return false;
}

/**
 * Похоже ли, что эта команда названа в заголовке.
 *
 * @returns null, если нет; иначе `{ exact }` — совпало ли ТОЧНО по токену.
 *   Неточное совпадение (нечёткая ветка) вызывающая сторона записывает в
 *   кандидаты словаря: в новой модели нечёткость не решение, а предложение.
 */
function teamInTitle({ distinct: meaningfulTokens, name }, titleTokenSet, titleWasCyrillic) {
  if (!meaningfulTokens.length) {
    return name.every((w) => titleTokenSet.has(w)) ? { exact: true } : null;
  }

  // Одного совпавшего слова достаточно: город — наименее надёжная часть
  // имени, он транслитерируется непредсказуемо («Москва» -> moskva, а не
  // moscow) и часто стоит в скобках, которые токенизатор срезает. Требование
  // большего обнуляло всю РПЛ целиком.
  for (const t of meaningfulTokens) if (titleTokenSet.has(t)) return { exact: true, via: t };

  // Заголовок НА ЛАТИНИЦЕ: расхождение бывает ровно одного рода — потерянная
  // диакритика («Malaga» за «Málaga», «Besiktas» за «Beşiktaş», «Koln» за
  // «Köln»). Поэтому сравниваем не по расстоянию, а точно, свернув диакритику.
  //
  // Здесь стоял Левенштейн, суженный до слов ТОЙ ЖЕ длины и допуска
  // floor(длина/3). Сужения не хватило: у шестибуквенного слова допуск равен
  // двум, а две замены из шести — это треть слова, а не шум. Живое ложное
  // срабатывание: мультфильм «Big City Greens» на Disney построил карточку
  // QPR – Cardiff City. «Greens» сошлось с «Queens» (две замены при длине 6),
  // а «Cardiff City» удовлетворилось голым «city» из того же заголовка.
  // Сворачивание диакритики отсекает queens/greens и сохраняет все три
  // настоящих случая — проверено на них поимённо.
  if (!titleWasCyrillic) {
    // Порога длины здесь нет намеренно, в отличие от ветки ниже. Он нужен
    // Левенштейну: у короткого слова любая допустимая правка съедает слишком
    // большую его долю. Точному сравнению он только мешал — «Köln» это
    // четыре буквы, и порог 5 отсекал совершенно законное «Koln» в
    // заголовке. Совпасть после сворачивания диакритики два несвязанных
    // слова не могут: свёртка меняет только надстрочные знаки.
    for (const t of meaningfulTokens) {
      for (const titleToken of titleTokenSet) {
        if (titleToken.length !== t.length) continue;
        if (foldDiacritics(titleToken) === foldDiacritics(t)) return { exact: false, via: titleToken };
      }
    }
  } else {
    // Заголовок НА КИРИЛЛИЦЕ: здесь шум настоящий и обильный, потому что
    // транслитерация посимвольная, а не официальная романизация:
    // «Барселона» -> barselona против Barcelona, «Ювентус» -> yuventus против
    // Juventus. Допуск плавающий (~1 правка на 3 символа): плоский «<= 2»
    // слишком широк для коротких слов — «Lille» (5) и посторонний «Silent
    // Hill» тоже в двух правках, и это ловилось живьём.
    for (const t of meaningfulTokens) {
      if (t.length < 5) continue;
      const maxDist = Math.floor(t.length / 3);
      for (const titleToken of titleTokenSet) {
        if (Math.abs(titleToken.length - t.length) > 2) continue;
        if (levenshtein(t, titleToken) <= maxDist) return { exact: false, via: titleToken };
      }
    }
  }

  return null;
}

// Токены заголовка и его алфавит — по первому обращению, дальше с самой
// передачи: сопоставление зовётся для каждого матча и иначе токенизировало бы
// одни и те же заголовки по кругу. `cyr` считается по СЫРОМУ заголовку: к
// моменту токенизации всё уже латиница, а нечёткая ветка зависит именно от
// исходного алфавита.
const titleTokens = (p) => (p._tok ??= new Set(teamWords(p.title)));
const titleIsCyrillic = (p) => (p._cyr ??= CYRILLIC.test(p.title));

/**
 * Какие каналы несут этот матч по данным EPG.
 *
 * Отличие от предыдущего проекта: возвращается не список id, а улика на
 * каждый канал — какая передача и в какое время его подтвердила. Раньше
 * происхождение связи стиралось сразу после сопоставления, и на вопрос
 * «почему этот канал в карточке» нельзя было ответить, не прогнав весь
 * матчер заново. Именно это и пришлось делать при живом разборе ошибки.
 *
 * @returns [{ channelId, title, start, stop, exact }]
 * @param candidates Map, куда складываются нечёткие попадания (см. teams.js)
 */
function fromEpg(programmes, fixture, forms, candidates = new Map()) {
  const home = forms.home.map(teamWords);
  const away = forms.away.map(teamWords);
  const homeForms = prepareForms(home, away);
  const awayForms = prepareForms(away, home);
  if (!homeForms.length || !awayForms.length) return [];

  const lo = fixture.start - WINDOW_MS;
  const hi = fixture.start + WINDOW_MS;
  const best = new Map(); // channelId -> улика

  const hit = (formList, tt, cyr) => {
    for (const f of formList) {
      const r = teamInTitle(f, tt, cyr);
      if (r) return r;
    }
    return null;
  };

  for (let i = firstAtOrAfter(programmes, lo); i < programmes.length; i++) {
    const p = programmes[i];
    if (p.start > hi) break; // отсортировано по началу — дальше нечему совпасть
    const tt = titleTokens(p);
    const cyr = titleIsCyrillic(p);
    let h = hit(homeForms, tt, cyr);
    if (!h) continue;
    let a = hit(awayForms, tt, cyr);
    if (!a || isOtherSport(p.title) || wrongCompetition(p.title, fixture.competition)) continue;

    // Разбор пары нужен лишь для редких совпадений по всему заголовку.
    // Без явного разделителя оставляем поиск по полному тексту.
    const sides = titleSides(p.title);
    if (sides) {
      h = hit(homeForms, sides[0], cyr);
      a = h && hit(awayForms, sides[1], cyr);
      if (!a) {
        h = hit(homeForms, sides[1], cyr);
        a = h && hit(awayForms, sides[0], cyr);
      }
      if (!a) continue;
    }

    // Нечёткое попадание — повод предложить алиас, а не молча закрепить его
    // в коде на следующий релиз.
    for (const [side, r] of [[fixture.home, h], [fixture.away, a]]) {
      if (r.exact || !r.via) continue;
      if (!candidates.has(side)) candidates.set(side, new Set());
      candidates.get(side).add(r.via);
    }

    const evidence = {
      channelId: p.channelId,
      title: p.title,
      start: p.start,
      stop: p.stop,
      exact: h.exact && a.exact,
    };
    // На одном канале в окне бывает несколько подходящих передач (анонс,
    // сам матч, обзор) — держим ту, что ближе к свистку.
    const prev = best.get(p.channelId);
    if (!prev || Math.abs(p.start - fixture.start) < Math.abs(prev.start - fixture.start)) {
      best.set(p.channelId, evidence);
    }
  }

  return [...best.values()];
}

// Виды спорта, которые в заголовке названы достаточно прямо, чтобы закрыть
// вопрос. Используется ТОЛЬКО чтобы отвергнуть заявку вещателя: тот источник
// отвечает на уровне правообладателя и спокойно называет канал, которого в
// эфире не было — ловилось живьём на автоспорте и баскетболе ровно в слоте
// свистка. Обычным поиском по заголовкам не используется: там заголовок и
// так обязан назвать обе команды, чего листинг другого спорта не сделает.
//
// Границы через lookaround, НЕ `\b`: в JavaScript `\b` определён через
// ASCII-\w, поэтому у кириллического слова границ нет вовсе и `\bавтоспорт\b`
// молча не срабатывает никогда — весь guard тихо ничего не делал, пока живой
// прогон не показал автоспорт, всё ещё проходящий насквозь.
const OTHER_SPORTS = /(?<!\p{L})(баскетбол|хоккей|теннис|волейбол|гандбол|автоспорт|мотоспорт|биатлон|бокс|регби|гольф|крикет|дартс|снукер|формула|хокей|siatkówka|siatkowka|koszykówka|koszykowka|hokej|żużel|zuzel|tenis|volleyball|basketball|eishockey|handball|volei|baschet|hochei|handbal|pallavolo|pallamano|basket|voleibol|baloncesto|balonmano|basquetebol|hóquei|hoquei|andebol|ténis|voleybol|basketbol|hentbol|hokey|volejbal|basketbal|házená|hazena|volleybal|ijshockey|volleyboll|ishockey|handboll|hockey|tennis|motorsport|biathlon|boxing|rugby|golf|cricket|darts|snooker|nba|nhl|mlb|ufc)(?!\p{L})/iu;

const isOtherSport = (title) => OTHER_SPORTS.test(title);

module.exports = { fromEpg, isOtherSport, matcherKey, WINDOW_MS };
