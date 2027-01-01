'use strict';
const { competitionGroups } = require('./competitions');
const catalog = require('./crests.json');

const base = 'https://cdn.jsdelivr.net/gh/JoseArroyave/football-logos@5ab11fed47427b3003f4b276554491fe683387b1/logos';
const key = (name) => name.normalize('NFD').replace(/\p{M}/gu, '')
  .toLowerCase().replace(/[_.\s-]+/g, ' ').trim();

const byCountry = new Map();
const europe = new Map();
const worldwide = new Map();
const outsideEurope = new Set([
  'argentina', 'australia', 'brazil', 'egypt', 'malaysia', 'new-zealand',
  'saudi-arabia', 'south-africa', 'uae', 'usa',
]);

function register(index, name, url) {
  const id = key(name);
  // При неоднозначном названии сохраняем инициалы.
  index.set(id, index.has(id) && index.get(id) !== url ? null : url);
}

for (const [country, clubs] of Object.entries(catalog)) {
  const domestic = new Map();
  byCountry.set(country, domestic);
  for (const [file, ...aliases] of clubs) {
    const url = `${base}/${country}/${encodeURIComponent(file)}.svg`;
    for (const name of [file, ...aliases]) {
      register(domestic, name, url);
      register(worldwide, name, url);
      if (!outsideEurope.has(country)) register(europe, name, url);
    }
  }
}

const byTournament = new Map();
for (const [country, tournaments] of Object.entries(competitionGroups)) {
  const folder = { 'United States': 'usa', 'Türkiye': 'turkey' }[country] || country.toLowerCase();
  for (const tournament of tournaments) {
    byTournament.set(tournament, tournament.startsWith('UEFA ') ? europe : byCountry.get(folder));
  }
}

// У новых турниров LiveOnSat страна обычно указана в начале названия.
const prefixes = {
  English: 'england', Scottish: 'scotland', Cymru: 'wales', 'Northern Ireland': 'northern-ireland',
  Spanish: 'spain', Italian: 'italy', French: 'france', German: 'germany', Dutch: 'netherlands',
  Portuguese: 'portugal', Belgian: 'belgium', Russian: 'russia', Türkiye: 'turkey',
  Israeli: 'israel', Cypriot: 'cyprus', Saudi: 'saudi-arabia', UAE: 'uae', Egyptian: 'egypt',
  Australian: 'australia', Malaysian: 'malaysia', 'South African': 'south-africa',
  Brazilian: 'brazil', Argentinean: 'argentina', Austrian: 'austria', Swiss: 'switzerland',
  Croatian: 'croatia', Bulgarian: 'bulgaria', Czech: 'czech-republic', Danish: 'denmark',
  Greek: 'greece', Hungarian: 'hungary', Norwegian: 'norway', Polish: 'poland',
  Romanian: 'romania', Serbian: 'serbia', Swedish: 'sweden', Ukrainian: 'ukraine',
  Irish: 'ireland', Finnish: 'finland', Slovak: 'slovakia', Slovenian: 'slovenia', Icelandic: 'iceland',
};

function crestUrl(tournament, team) {
  const id = key(team);
  if (byTournament.has(tournament)) return byTournament.get(tournament)?.get(id) || null;
  // Для международных товарищеских матчей страна не указана.
  if (tournament === 'Friendly Club Match') return worldwide.get(id) || null;
  const prefix = Object.keys(prefixes).find((p) => tournament.startsWith(p + ' '));
  const country = prefix === 'Australian' && id === 'wellington phoenix' ? 'new-zealand' : prefixes[prefix];
  return byCountry.get(country)?.get(id) || null;
}

module.exports = { crestUrl };
