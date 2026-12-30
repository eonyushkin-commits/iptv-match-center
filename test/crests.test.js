'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { crestUrl } = require('../main/crests');
const catalog = require('../main/crests.json');

test('варианты LiveOnSat ведут на один PNG в лиге, кубке и еврокубках', () => {
  const url = crestUrl('Russian Premier League', 'Zenit St Petersburg');
  assert.match(decodeURI(url), /\/Russia - Premier Liga\/Zenit St\. Petersburg\.png$/);
  assert.equal(crestUrl('Russian Cup (Kubok Rossii)', 'Zenit'), url);
  assert.equal(crestUrl('UEFA Champions League', 'Zenit St. Petersburg'), url);
  assert.match(crestUrl('English Premier League', 'Brighton H.A.'), /Brighton%20&%20Hove%20Albion.png$/);
  assert.match(decodeURI(crestUrl('Spanish La Liga (Primera)', 'Malaga')), /Málaga CF.png$/);
  assert.match(crestUrl('English Championship', 'Wolves'), /\/history\/.+Wolverhampton/);
});

test('нет подстановки по похожим названиям или из другой страны', () => {
  assert.equal(crestUrl('Russian Premier League', 'Arsenal'), null);
  assert.equal(crestUrl('CONMEBOL Copa Libertadores', 'Barcelona'), null);
  assert.equal(crestUrl('English Premier League', 'Manchester'), null);
  assert.equal(crestUrl('English Premier League', '../Chelsea'), null);
  assert.equal(crestUrl('Unknown', 'Arsenal'), null);
});

test('все записи каталога разрешаются в однозначные адреса jsDelivr', () => {
  for (const [directory, clubs] of Object.entries(catalog)) {
    for (const [file, ...aliases] of clubs) {
      for (const name of [file, ...aliases]) {
        const url = new URL(crestUrl('UEFA Europa League', name));
        assert.equal(url.origin, 'https://cdn.jsdelivr.net');
        assert.ok(decodeURI(url.pathname).endsWith('/' + directory + '/' + file + '.png'), name);
      }
    }
  }
});
