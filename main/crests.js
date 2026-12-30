'use strict';
const { competitionGroups } = require('./competitions');
const catalog = require('./crests.json');

// Версия каталога https://github.com/luukhopman/football-logos, сезон 2026/27.
// Фиксируем ревизию, чтобы переезд клуба в history не ломал ссылки.
const base = 'https://cdn.jsdelivr.net/gh/luukhopman/football-logos@2a3978f0b4730645c205d855a4bda54c161183e9';
const key = (name) => name.normalize('NFD').replace(/\p{M}|\./gu, '').toLowerCase().trim();

const byCountry = new Map();
const europe = new Map();
for (const [directory, clubs] of Object.entries(catalog)) {
  const country = directory.split('/').pop().split(' - ')[0];
  if (!byCountry.has(country)) byCountry.set(country, new Map());
  const domestic = byCountry.get(country);
  // Первая строка в каждой записи — имя PNG без расширения, остальные — варианты LiveOnSat.
  for (const [file, ...aliases] of clubs) {
    const url = encodeURI(`${base}/${directory}/${file}.png`);
    for (const name of [file, ...aliases]) {
      const id = key(name);
      domestic.set(id, url);
      // При совпадении имён в разных странах в еврокубках оставляем инициалы.
      europe.set(id, europe.has(id) && europe.get(id) !== url ? null : url);
    }
  }
}

const byTournament = new Map();
for (const [country, tournaments] of Object.entries(competitionGroups)) {
  for (const tournament of tournaments) {
    byTournament.set(tournament, tournament.startsWith('UEFA ') ? europe : byCountry.get(country));
  }
}

function crestUrl(tournament, team) {
  return byTournament.get(tournament)?.get(key(team)) || null;
}

module.exports = { crestUrl };
