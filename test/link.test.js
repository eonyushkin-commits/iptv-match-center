'use strict';
// Регрессия на сопоставление матчей с передачами EPG — самая калиброванная и
// самая хрупкая часть. Здесь есть и реальные заголовки из фидов, и
// искусственные пары для проверки конфликтов между одновременными матчами.
//
// Сети и диска не касается.
const { test, describe } = require('node:test');
const assert = require('node:assert');

const link = require('../main/link');
const teams = require('../main/teams');

const KICKOFF = Date.UTC(2026, 7, 30, 18, 0, 0);
const ALIASES = teams.SEED; // словарь без обращения к диску

/** Один канал, одна передача со сдвигом от стартового свистка. */
function slot(title, offsetMin = 0, channelId = 'ch1') {
  const start = KICKOFF + offsetMin * 60000;
  return [{ channelId, title, start, stop: start + 120 * 60000 }];
}

function match(home, away, homeShort, awayShort, programmes, candidates) {
  const fixture = { id: 'f1', home, away, homeShort, awayShort, start: KICKOFF };
  return link.fromEpg(programmes, fixture, {
    home: teams.formsFor(ALIASES, home, homeShort),
    away: teams.formsFor(ALIASES, away, awayShort),
  }, candidates);
}

const finds = (home, away, hs, as, title, offsetMin = 0) =>
  match(home, away, hs, as, slot(title, offsetMin)).length > 0;

describe('находит настоящие трансляции', () => {
  const cases = [
    ['точное совпадение на латинице',
      'Tottenham Hotspur', 'Newcastle United', 'Tottenham', 'Newcastle',
      'Saturday Night Football. Tottenham Hotspur v Newcastle United'],
    ['транслитерация кириллицы (Барселона ~ Barcelona, 1 правка)',
      'Barcelona', 'Athletic Club', 'Barcelona', 'Athletic',
      '⋗ Футбол. Испания. Барселона – Атлетик'],
    ['транслитерация с расхождением ю в yu (Ювентус ~ Juventus)',
      'Juventus', 'Milan', 'Juventus', 'Milan',
      '⋗ Футбол. Италия. Ювентус – Милан'],
    ['город в имени не нужен (Зенит, а не Zenit St Petersburg)',
      'Zenit St Petersburg', 'Spartak Moscow', 'Zenit', 'Spartak',
      '⋗ Футбол. Россия. Зенит – Спартак'],
    ['короткое имя от FotMob (Lille – PSG, не Paris Saint-Germain)',
      'Lille', 'Paris Saint-Germain', 'Lille', 'PSG',
      'Football: Lille - PSG'],
    ['словарь: переведённый экзоним (Бавария)',
      'Bayern München', 'VfB Stuttgart', 'Bayern', 'Stuttgart',
      '⋗ Футбол. Германия. Бавария – Штутгарт'],
    ['словарь: транслит произношения (Гоу Эхед Иглс)',
      'AZ Alkmaar', 'Go Ahead Eagles', 'AZ', 'Go Ahead',
      '⋗ Футбол. Нидерланды. АЗ Алкмаар – Гоу Эхед Иглс'],
    ['словарь: диакритика (Бешикташ)',
      'Beşiktaş', 'Fenerbahçe', 'Beşiktaş', 'Fenerbahçe',
      '⋗ Футбол. Турция. Бешикташ – Фенербахче'],
    ['потерянная диакритика на латинице — замена буквы, длина та же',
      'Real Madrid', 'Málaga', 'Real Madrid', 'Malaga',
      'Real Madrid - Malaga'],
    ['Ньюкасл узнаётся по словарю и с полным названием в EPG',
      'Newcastle United', 'Tottenham Hotspur', 'Newcastle', 'Tottenham',
      '⋗ Футбол. Ньюкасл Юнайтед – Тоттенхэм'],
  ];
  for (const [label, home, away, hs, as, title] of cases) {
    test(label, () => assert.ok(finds(home, away, hs, as, title), `не найдено: ${title}`));
  }
});

describe('числа и возрастные категории в названиях команд', () => {
  test('Novara — Juventus U-23: «повара» и дата не добавляют к матчу BOX Gurman', () => {
    const programmes = [
      ...slot('Serie C. Novara - Juventus U23', 0, 'Sky Sport 254'),
      ...slot('Выездные повара, 23-февраля', 20, 'BOX Gurman'),
    ];
    const candidates = new Map();
    const found = match('Novara', 'Juventus U-23', null, null, programmes, candidates);
    assert.deepStrictEqual(found.map(p => p.channelId), ['Sky Sport 254']);
    assert.strictEqual(candidates.size, 0);
  });

  test('возраст без названия клуба не подтверждает соперника', () => {
    for (const suffix of ['U-23', 'U23', 'U 21']) {
      const title = 'Novara - Milan ' + suffix;
      assert.ok(!finds('Novara', 'Juventus ' + suffix, null, null, title), title);
    }
    assert.ok(finds('Novara', 'Juventus U-23', null, null, 'Футбол. Новара — Ювентус'));
  });

  test('номер тура не заменяет клуб с числом в названии', () => {
    assert.ok(!finds('1. FC Köln', 'Werder Bremen', null, null, '1. Spieltag. Mainz - Werder Bremen'));
    assert.ok(finds('1. FC Köln', 'Werder Bremen', null, null, 'Köln - Werder Bremen'));
  });
});

describe('одно время начала у нескольких матчей', () => {
  test('каждая пара получает только свой канал, даже когда совпадают City, Athletic, United и Town', () => {
    const pairs = [
      ['Swansea City', 'Charlton Athletic'], ['Wigan Athletic', 'Bradford City'],
      ['Cambridge United', 'Mansfield Town'], ['Sutton United', 'Harrogate Town'],
      ['Halifax Town', 'Southend United'],
    ];
    const programmes = pairs.flatMap(([a, b], i) => slot(a + ' - ' + b, 0, 'ch' + i));
    pairs.forEach(([a, b], i) => {
      const found = match(a, b, null, null, programmes);
      assert.deepStrictEqual(found.map((e) => e.channelId), ['ch' + i], a);
    });
  });

  for (const [home, away, title] of [
    ['Manchester City', 'Arsenal', 'Manchester United - Arsenal'],
    ['Manchester City', 'Arsenal', 'Manchester United - City of London Arsenal'],
    ['Manchester City', 'Arsenal', 'Арсенал — Манчестер Юнайтед'],
    ['Manchester United', 'Liverpool', 'Leeds United v Liverpool'],
    ['Sheffield Wednesday', 'Brentford', 'Sheffield United - Brentford'],
    ['Bristol City', 'Leeds United', 'Bristol Rovers v Leeds United'],
    ['Leeds United', 'Brentford', 'Newcastle United - Brentford'],
    ['Liverpool', 'Everton', 'Liverpool v Arsenal | Обзор Everton'],
    ['Real Madrid', 'Barcelona', 'Basketball. Real Madrid - Barcelona'],
  ]) {
    test('пропускает чужую передачу ' + title, () => {
      assert.ok(!finds(home, away, null, null, title));
    });
  }

  test('сокращение из одного общего слова не заменяет полное название', () => {
    assert.ok(!finds('Manchester City', 'Arsenal', 'City', null, 'Norwich City - Arsenal'));
    assert.ok(finds('Manchester United', 'Arsenal', null, null, 'Arsenal - Man Utd'));
    assert.ok(finds('Manchester United', 'Manchester City', null, null, 'Манчестер Сити — Манчестер Юнайтед'));
  });

  for (const title of ['Arsenal vs Manchester City', 'Арсенал — Манчестер Сити',
    'Football | Man City v Arsenal', 'Manchester City / Arsenal', 'Manchester City: Arsenal']) {
    test('находит ' + title, () => assert.ok(finds('Manchester City', 'Arsenal', null, null, title)));
  }

  test('различает явно названные английские кубки и лиги', () => {
    const f = { home: 'Millwall', away: 'Wolves', competition: 'English Championship', start: KICKOFF };
    const programmes = [
      ...slot('Millwall - Wolves | Кубок Англии', 0, 'cup'),
      ...slot('English League Cup. Wolves - Millwall', 0, 'league-cup'),
      ...slot('Футбол. Millwall - Wolves. Английский Чемпионшип', 0, 'league'),
      ...slot('Millwall - Wolves', 0, 'unknown'),
    ];
    const found = link.fromEpg(programmes, f, { home: [f.home], away: [f.away] });
    assert.deepStrictEqual(found.map((e) => e.channelId), ['league', 'unknown']);
  });
});

describe('не ловит чужое', () => {
  const cases = [
    ['общая клубная аббревиатура «FC» с обеих сторон (было: бокс на карточке Toronto FC)',
      'Toronto FC', 'New York City FC', 'Toronto', 'NYCFC',
      '⋗ Бокс. Bare Knuckle FC. Трансляция из США'],
    ['слово, общее с соперником по паре — «City» (было: 17 каналов с мультиками)',
      'Cardiff City', 'Norwich City', 'Cardiff', 'Norwich',
      'LEGO City. Мультсериал'],
    ['то же, другой заголовок с двумя «city»',
      'Cardiff City', 'Norwich City', 'Cardiff', 'Norwich',
      'City Breaks: Big City Greens'],
    ['коллизия с ТРЕТЬИМ матчем: «Wanderers» + «City» (было: Bolton на матче Вулверхэмптона)',
      'Bolton Wanderers', 'Lincoln City', 'Bolton', 'Lincoln',
      'Wolverhampton Wanderers vs. Stoke City'],
    ['то же по-русски',
      'Bolton Wanderers', 'Lincoln City', 'Bolton', 'Lincoln',
      '⋗ Футбол. Англия. Вулверхэмптон – Сток Сити'],
    ['два случайных совпадения по Левенштейну на латинице (было: Nat Geo на карточке РПЛ)',
      'Rodina', 'Baltika', 'Rodina', 'Baltika',
      'Malika: la reina leona'],
    ['короткие имена на латинице не ловятся нечётко (было: Lille ~ Killer)',
      'Lille', 'Paris Saint-Germain', 'Lille', 'PSG',
      'Killer Instinct: Park Life'],
    ['коллизия с ТРЕТЬИМ матчем по слову «West» (было: 3 канала с матчем Вест Бромвича)',
      'Newcastle United', 'West Ham United', 'Newcastle', 'West Ham',
      'Newcastle United - West Bromwich Albion'],
    // Живое: мультфильм на Disney построил карточку QPR – Cardiff City.
    // «Greens» сошлось с «Queens» (две замены при длине шесть — треть слова,
    // а не шум диакритики), «Cardiff City» удовлетворилось голым «city».
    ['мультфильм с похожим словом и голым «City» (было: два канала Disney)',
      'Queens Park Rangers', 'Cardiff City', 'QPR', 'Cardiff',
      'Big City Greens'],
    ['то же слово в другом окружении',
      'Queens Park Rangers', 'Cardiff City', 'QPR', 'Cardiff',
      'City Greens: Big Country'],
  ];
  for (const [label, home, away, hs, as, title] of cases) {
    test(label, () => assert.ok(!finds(home, away, hs, as, title), `ложное срабатывание: ${title}`));
  }
});

// Латинский заголовок расходится с латинским именем ровно одним способом —
// потерянной диакритикой. Это точное соответствие после сворачивания знаков,
// а не «похожесть»: расстояние Левенштейна здесь пропускало треть слова.
describe('латиница: только потерянная диакритика', () => {
  const cases = [
    ['Málaga -> Malaga', 'Real Madrid', 'Málaga', 'Real Madrid', 'Malaga', 'Real Madrid - Malaga', true],
    ['Beşiktaş -> Besiktas', 'Beşiktaş', 'Fenerbahçe', 'Besiktas', 'Fenerbahce', 'Besiktas - Fenerbahce', true],
    ['1. FC Köln -> Koln', '1. FC Köln', 'Werder Bremen', 'Köln', 'Werder', 'Koln - Werder Bremen', true],
    ['две замены не диакритики — не совпадение', 'Queens Park Rangers', 'Cardiff City', 'QPR', 'Cardiff',
      'Big City Greens', false],
    ['одна замена не диакритики — тоже нет', 'Rodina', 'Baltika', 'Rodina', 'Baltika',
      'Rodino and Baltike', false],
  ];
  for (const [label, home, away, hs, as, title, expected] of cases) {
    test(label, () => assert.strictEqual(finds(home, away, hs, as, title), expected));
  }
});

describe('окно ±90 минут вокруг свистка', () => {
  const pair = ['Tottenham Hotspur', 'Newcastle United', 'Tottenham', 'Newcastle',
    'Football. Tottenham Hotspur v Newcastle United'];
  test('за 89 минут до свистка — находит', () => assert.ok(finds(...pair, -89)));
  test('через 89 минут после свистка — находит', () => assert.ok(finds(...pair, 89)));
  test('за 3 часа до свистка — не находит', () => assert.ok(!finds(...pair, -180)));
  test('через 3 часа после свистка — не находит', () => assert.ok(!finds(...pair, 180)));
});

// Разрыв, найденный тестами предыдущего проекта: слово, единственное
// способное связать имя команды с заголовком, отбирает у неё СОБСТВЕННЫЙ
// соперник. «Ньюкасл» -> nyukasl, до «newcastle» 5 правок при допуске 3, так
// что мостом работает только «Юнайтед», а его вычитают у обеих сторон разом.
// Закрыт двумя записями словаря — тесты держат обе.
describe('токен, общий с соперником, не должен обнулять пару', () => {
  const cases = [
    ['«Тоттенхэм – Ньюкасл»', 'Tottenham Hotspur', 'Newcastle United', 'Tottenham', 'Newcastle',
      '⋗ Футбол. Англия. Тоттенхэм – Ньюкасл'],
    ['«Ньюкасл – Ливерпуль»', 'Newcastle United', 'Liverpool', 'Newcastle', 'Liverpool',
      '⋗ Футбол. Англия. Ньюкасл – Ливерпуль'],
    ['два «юнайтеда» в одной паре', 'Newcastle United', 'West Ham United', 'Newcastle', 'West Ham',
      '⋗ Футбол. Англия. Ньюкасл – Вест Хэм'],
  ];
  for (const [label, home, away, hs, as, title] of cases) {
    test(label, () => assert.ok(finds(home, away, hs, as, title), `не найдено: ${title}`));
  }
});

// Ради этого вся модель и переделана: связь теперь несёт улику. В предыдущем
// проекте канал попадал в карточку безымянно, и на вопрос «почему он здесь»
// нельзя было ответить, не прогнав сопоставление заново.
describe('происхождение связи сохраняется', () => {
  test('возвращается заголовок и время подтвердившей передачи', () => {
    const [found] = match('Barcelona', 'Athletic Club', 'Barcelona', 'Athletic',
      slot('⋗ Футбол. Испания. Барселона – Атлетик', -30));
    assert.strictEqual(found.channelId, 'ch1');
    assert.strictEqual(found.title, '⋗ Футбол. Испания. Барселона – Атлетик');
    assert.strictEqual(found.start, KICKOFF - 30 * 60000);
    assert.strictEqual(found.stop, KICKOFF + 90 * 60000);
  });

  test('точное совпадение по токену помечено как точное', () => {
    const [found] = match('Tottenham Hotspur', 'Newcastle United', 'Tottenham', 'Newcastle',
      slot('Tottenham Hotspur v Newcastle United'));
    assert.strictEqual(found.exact, true);
  });

  test('совпадение через транслитерацию помечено как неточное', () => {
    const [found] = match('Juventus', 'Milan', 'Juventus', 'Milan',
      slot('⋗ Футбол. Италия. Ювентус – Милан'));
    assert.strictEqual(found.exact, false, 'Ювентус ~ Juventus — это нечёткая ветка');
  });

  test('нечёткое попадание предлагается в словарь, а не применяется молча', () => {
    const candidates = new Map();
    match('Juventus', 'Milan', 'Juventus', 'Milan', slot('⋗ Футбол. Италия. Ювентус – Милан'), candidates);
    assert.ok(candidates.has('Juventus'), 'кандидат обязан попасть в предложения');
    assert.ok([...candidates.get('Juventus')].includes('yuventus'));
  });

  test('на канале несколько подходящих передач — берётся ближайшая к свистку', () => {
    const title = 'Футбол. Испания. Барселона – Атлетик';
    const progs = [
      ...slot(`Анонс. ${title}`, -80),
      ...slot(title, -5),
      ...slot(`Обзор. ${title}`, 85),
    ];
    const found = match('Barcelona', 'Athletic Club', 'Barcelona', 'Athletic', progs);
    assert.strictEqual(found.length, 1, 'один канал — одна связь');
    assert.strictEqual(found[0].start, KICKOFF - 5 * 60000);
  });

  test('несколько каналов — несколько связей', () => {
    const title = '⋗ Футбол. Испания. Барселона – Атлетик';
    const progs = [...slot(title, 0, 'ch1'), ...slot(title, 0, 'ch2')];
    const found = match('Barcelona', 'Athletic Club', 'Barcelona', 'Athletic', progs);
    assert.deepStrictEqual(found.map((f) => f.channelId).sort(), ['ch1', 'ch2']);
  });
});

describe('isOtherSport', () => {
  test('кириллица ловится (через \\b она молча не ловилась вовсе)', () => {
    assert.ok(link.isOtherSport('Автоспорт. Российская серия кольцевых гонок'));
    assert.ok(link.isOtherSport('Швеция – Франция. Баскетбол'));
  });
  test('латиница и другие языки', () => {
    assert.ok(link.isOtherSport('NHL: Rangers at Bruins'));
    assert.ok(link.isOtherSport('Siatkówka: Polska - Serbia'));
  });
  test('футбольный заголовок не считается другим спортом', () => {
    assert.ok(!link.isOtherSport('⋗ Футбол. Англия. Тоттенхэм – Ньюкасл'));
    assert.ok(!link.isOtherSport('EFL Championship: Preston – Bristol City'));
  });
});
