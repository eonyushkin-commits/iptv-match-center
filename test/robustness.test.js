'use strict';
// Три места, где приложение раньше молчало или могло навредить себе.
const { test, describe, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const store = require('../main/store');

const MAIN = fs.readFileSync(path.join(__dirname, '..', 'main', 'main.js'), 'utf8');
const stage = require('../main/epg-stage');
const index = require('../main/epg/index');
const link = require('../main/link');

describe('пустой разбор EPG не проходит молча', () => {
  async function emptyFeed(t, trace) {
    const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-empty-'));
    t.after(() => fs.rmSync(cacheRoot, { recursive: true, force: true }));
    t.mock.method(index, 'get', async () => {
      trace.push('index');
      return { rows: [], stats: { total: 0 } };
    });
    t.mock.method(link, 'fromEpg', () => { trace.push('match'); return []; });
    const fixtures = [{ id: 'one', home: 'Roma', away: 'Monza', start: Date.now() }];
    return stage.run({ cacheRoot, epgUrl: 'https://example.invalid/feed', channels: [], fixtures, aliases: {} },
      (message) => trace.push(message));
  }

  test('предупреждение видно в прогрессе и итоговой статистике', async (t) => {
    const trace = [];
    const { stats } = await emptyFeed(t, trace);
    assert.match(stats.warning, /в EPG нет ни одного канала плейлиста/);
    assert.ok(trace.includes(stats.warning));
  });

  test('пустой индекс обнаруживается до сопоставления', async (t) => {
    const trace = [];
    const { stats } = await emptyFeed(t, trace);
    assert.deepStrictEqual(trace, ['index', stats.warning, 'match']);
  });
});

describe('вторая копия приложения не поднимается', () => {
  // Обе копии пишут в одну папку в %APPDATA% — сетку, индекс, кэши. Их записи
  // затирали бы друг друга, и заметить это было бы нечем.
  test('замок одиночного экземпляра запрашивается', () => {
    assert.match(MAIN, /app\.requestSingleInstanceLock\(\)/);
  });

  test('без замка процесс выходит', () => {
    assert.match(MAIN, /if \(!app\.requestSingleInstanceLock\(\)\) \{\s*app\.quit\(\);/);
  });

  test('вместо второго окна показывается уже открытое', () => {
    const m = MAIN.match(/'second-instance'[\s\S]{0,300}?\}\);/);
    assert.ok(m, 'нет обработчика second-instance');
    assert.match(m[0], /win\.focus\(\)/);
  });
});

describe('атомарная запись не сталкивается между процессами', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-write-'));
  after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  test('имя временного файла содержит номер процесса', (t) => {
    const rename = t.mock.method(fs, 'renameSync');
    const file = path.join(tmp, 'shared.json');
    store.writeJson(file, { v: 1 });
    assert.deepStrictEqual(rename.mock.calls[0].arguments, [file + '.' + process.pid + '.tmp', file]);
  });

  test('после записи временного файла не остаётся', () => {
    store.setRoot(tmp);
    const p = path.join(tmp, 'a.json');
    store.writeJson(p, { x: 1 });
    const left = fs.readdirSync(tmp).filter((n) => n.includes('.tmp'));
    assert.deepStrictEqual(left, [], `остался мусор: ${left}`);
    assert.deepStrictEqual(store.readJson(p, null), { x: 1 });
  });

  test('неудавшаяся запись не оставляет временного файла', () => {
    store.setRoot(tmp);
    // Цель — каталог: переименование поверх него не удаётся.
    const p = path.join(tmp, 'dir.json');
    fs.mkdirSync(p);
    assert.throws(() => store.writeJson(p, { x: 1 }));
    const left = fs.readdirSync(tmp).filter((n) => n.includes('.tmp'));
    assert.deepStrictEqual(left, [], `остался мусор: ${left}`);
  });

  test('осиротевший временный файл убирается, свежий чужой — нет', () => {
    // Процесс, убитый посреди записи, за собой не уберёт: его файл с чужим
    // номером процесса остаётся, и следующая запись его не затрёт.
    const orphan = path.join(tmp, 'epg-index-abc.json.111.tmp');
    const busy = path.join(tmp, 'guide.json.222.tmp');
    fs.writeFileSync(orphan, 'x');
    fs.writeFileSync(busy, 'x');
    const old = new Date(Date.now() - 2 * 3600 * 1000);
    fs.utimesSync(orphan, old, old);
    store.setRoot(tmp);
    assert.ok(!fs.existsSync(orphan), 'старый временный файл должен быть убран');
    assert.ok(fs.existsSync(busy), 'свежий может принадлежать соседнему процессу');
    fs.unlinkSync(busy);
  });

  test('перезапись существующего файла работает', () => {
    store.setRoot(tmp);
    const p = path.join(tmp, 'b.json');
    store.writeJson(p, { v: 1 });
    store.writeJson(p, { v: 2 });
    assert.deepStrictEqual(store.readJson(p, null), { v: 2 });
  });
});
