'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { crestUrl } = require('../main/crests');
const catalog = require('../main/crests.json');

test('варианты LiveOnSat ведут на один SVG в лиге, кубке и еврокубках', () => {
  const url = crestUrl('Russian Premier League', 'Zenit St Petersburg');
  assert.ok(url.endsWith('/russia/Zenit.svg'));
  assert.equal(crestUrl('Russian Cup (Kubok Rossii)', 'Zenit'), url);
  assert.equal(crestUrl('UEFA Champions League', 'Zenit St. Petersburg'), url);
  assert.ok(crestUrl('English Premier League', 'Brighton H.A.').endsWith('/Brighton.svg'));
  assert.ok(decodeURI(crestUrl('Spanish La Liga (Primera)', 'Malaga')).endsWith('/Málaga.svg'));
  assert.ok(crestUrl('English Championship', 'Wolves').endsWith('/Wolverhampton_Wanderers.svg'));
});

test('нет подстановки по похожим названиям или из другой страны', () => {
  assert.equal(crestUrl('Russian Premier League', 'Arsenal'), null);
  assert.equal(crestUrl('CONMEBOL Copa Libertadores', 'Barcelona'), null);
  assert.equal(crestUrl('English Premier League', 'Manchester'), null);
  assert.equal(crestUrl('English Premier League', '../Chelsea'), null);
  assert.equal(crestUrl('Unknown', 'Arsenal'), null);
});

test('новые лиги и неоднозначные названия', () => {
  for (const [league, team, file] of [
    ['English Championship', 'Millwall', 'england/Millwall'],
    ['English League Two', 'Shrewsbury Town', 'england/Shrewsbury_Town'],
    ['Saudi Pro League', 'NEOM SC', 'saudi-arabia/Neom_SC'],
    ['Saudi Pro League', 'Al Ahli', 'saudi-arabia/Al_Ahli'],
    ['Australian A League', 'Wellington Phoenix', 'new-zealand/Wellington_Phoenix_FC'],
    ['Friendly Club Match', 'Stuttgart', 'germany/VfB_Stuttgart'],
    ['Italian Serie C Girone B', 'Atalanta U-23', 'italy/Atalanta'],
    ['Spanish La Liga 2', 'Celta Vigo II', 'spain/Celta'],
    ['Italian Serie C Girone A', 'Juventus U-23', 'italy/Juventus_Next_Gen'],
  ]) {
    const url = new URL(crestUrl(league, team));
    assert.equal(url.origin, 'https://cdn.jsdelivr.net');
    assert.ok(url.pathname.endsWith('/logos/' + file + '.svg'));
  }
  assert.equal(crestUrl('Friendly Club Match', 'Lugano'), null);
  assert.equal(crestUrl('Italian Serie C', 'Roma U-23'), null);
});

test('внутри страны одно имя соответствует только одному файлу', () => {
  for (const clubs of Object.values(catalog)) {
    const seen = new Map();
    for (const [file, ...aliases] of clubs) {
      for (const name of [file, ...aliases]) {
        const key = name.normalize('NFD').replace(/\p{M}/gu, '')
          .toLowerCase().replace(/[_.\s-]+/g, ' ').trim();
        if (seen.has(key)) assert.equal(seen.get(key), file, name);
        seen.set(key, file);
      }
    }
  }
});
