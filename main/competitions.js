'use strict';

// Название из заголовка LiveOnSat служит и подписью в окне, и ключом
// в disabledCompetitions. Группы нужны для настроек и гербов, новый
// турнир не обязан входить в этот список.
const competitionGroups = {
  International: [
    'UEFA Champions League', 'UEFA Champions League Qualification',
    'UEFA Europa League', 'UEFA Europa League Qualification',
    'UEFA Conference League', 'UEFA Conference League Qualification',
    'CONMEBOL Copa Libertadores',
  ],
  Argentina: ['Argentinean Primera División'],
  Belgium: ['Belgian Pro League'],
  Brazil: ['Brazilian Série A'],
  England: [
    'English Premier League', 'English Championship', 'English FA Cup',
    'English League Cup', 'English FA Community Shield',
  ],
  France: [
    'French Ligue 1', 'French Ligue 1 Play-Off',
    'French Cup (Coupe de France)', 'French Super Cup (Trophée des Champions)',
  ],
  Germany: [
    'German 1. Bundesliga', 'German 1. Bundesliga Play-Off',
    'German Cup (DFB-Pokal)', 'German Super Cup',
  ],
  Italy: ['Italian Serie A', 'Italian Cup (Coppa Italia)', 'Italian Super Cup (Supercoppa)'],
  Netherlands: ['Dutch Eredivisie'],
  Portugal: ['Portuguese Liga 1'],
  Russia: [
    'Russian Premier League', 'Russian Premier League Play-Off', 'Russian FNL',
    'Russian Cup (Kubok Rossii)', 'Russian Super Cup',
  ],
  Scotland: ['Scottish Premiership'],
  Spain: ['Spanish La Liga (Primera)', 'Spanish Cup (Copa del Rey)', 'Spanish Super Cup'],
  Türkiye: ['Türkiye Süper Lig', 'Türkiye Cup', 'Türkiye Super Cup'],
  'United States': ['Major League Soccer (MLS)'],
};

const competitionNames = Object.values(competitionGroups).flat();

const key = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
const byTitle = new Map(competitionNames.map((name) => [key(name), name]));

// Часть турниров встречается как с уточнением в скобках, так и без него.
for (const name of competitionNames) {
  const short = name.split(' (')[0];
  if (short !== name) byTitle.set(key(short), name);
}

function competitionFor(heading, start) {
  const text = heading.replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
  if (/\b(draw|postponed|cancelled|canceled|abandoned|delayed)\b/i.test(text)) return null;
  const [title, ...parts] = text.split(/ [–—-] /);
  if (!title || /[<>]/.test(title)) return null;
  const stage = key(parts.join(' '));
  const name = byTitle.get(key(title).replace(/^spanish super cup \(.+\)$/, 'spanish super cup'));
  if (!name) return title;

  // Августовский play-off — квалификация, февральский уже относится
  // к основному турниру. В обоих случаях название лиги одинаковое.
  const month = new Date(start).getUTCMonth() + 1;
  if (name.startsWith('UEFA ') && name.endsWith('League')
    && (/qualif|preliminary/.test(stage) || (month >= 6 && month <= 8 && /play[ -]?off/.test(stage)))) {
    return name + ' Qualification';
  }
  if (/relegation|promotion|play[ -]?off/.test(stage)) {
    return byTitle.get(key(name + ' Play-Off')) || name;
  }
  return name;
}

module.exports = { competitionGroups, competitionNames, competitionFor };
