// tests/db-service.test.js —— db-service 主进程单元与集成测试（SQLite 真实 sql.js + PostgreSQL Mock）
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

// 在纯 Node 环境下拦截 electron（含 safeStorage）与 pg 以便单测
const pgQueries = [];
const pgConfigs = [];
class FakePgClient {
  constructor(cfg) { this.cfg = cfg; pgConfigs.push(cfg); }
  async connect() {}
  async end() {}
  async query(sql, params) {
    pgQueries.push({ sql, params });
    if (/FROM pg_stat_user_tables/i.test(sql)) {
      return {
        fields: [{ name: 'schemaname' }, { name: 'name' }, { name: 'approx' }],
        rows: [
          { schemaname: 'public', name: 'users', approx: 12 },
          { schemaname: 'analytics', name: 'events', approx: 450 },
        ],
      };
    }
    if (/FROM pg_indexes/i.test(sql)) {
      return {
        fields: [{ name: 'name' }, { name: 'def' }],
        rows: [{ name: 'events_pkey', def: 'CREATE UNIQUE INDEX events_pkey ON analytics.events USING btree (id)' }],
      };
    }
    if (/FROM information_schema\.columns/i.test(sql)) {
      return {
        fields: [{ name: 'name' }, { name: 'type' }, { name: 'nullable' }, { name: 'dflt' }, { name: 'pk' }],
        rows: [
          { name: 'id', type: 'integer', nullable: 'NO', dflt: null, pk: 1 },
          { name: 'payload', type: 'text', nullable: 'YES', dflt: null, pk: 0 },
        ],
      };
    }
    if (/constraint_type = 'FOREIGN KEY'/i.test(sql)) {
      return {
        fields: [{ name: 'col' }, { name: 'rts' }, { name: 'rt' }, { name: 'rcol' }],
        rows: [{ col: 'user_id', rts: 'public', rt: 'users', rcol: 'id' }],
      };
    }
    if (/SELECT COUNT\(\*\)/i.test(sql)) {
      return { fields: [{ name: 'n' }], rows: [{ n: 2 }] };
    }
    if (/^EXPLAIN\s+/i.test(sql)) {
      return { fields: [{ name: 'QUERY PLAN' }], rows: [{ 'QUERY PLAN': 'Seq Scan on events' }] };
    }
    if (/^SELECT 1/i.test(sql)) {
      return { fields: [{ name: 'ok' }], rows: [{ ok: 1 }] };
    }
    return {
      fields: [{ name: 'id' }, { name: 'payload' }],
      rows: [{ id: 1, payload: 'ok' }],
    };
  }
}

const fakeSafeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from('cipher:' + s, 'utf8'),
  decryptString: (buf) => buf.toString('utf8').replace(/^cipher:/, ''),
};

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return { ipcMain: { handle() {} }, safeStorage: fakeSafeStorage };
  if (request === 'pg') return { Client: FakePgClient };
  return origLoad.call(this, request, parent, isMain);
};

const dbService = require('../src/main/db/db-service');

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  ✓', name);
  } catch (e) {
    console.error('  ✗', name);
    console.error(e);
    process.exitCode = 1;
  }
}

(async () => {
  console.log('Running db-service tests...');

  await test('parsePgTable 与 qtable 正确解析默认与自定义 schema', async () => {
    assert.deepStrictEqual(dbService.parsePgTable('users'), { schema: 'public', table: 'users' });
    assert.deepStrictEqual(dbService.parsePgTable('analytics.events'), { schema: 'analytics', table: 'events' });
    assert.strictEqual(dbService.qtable('postgres', 'users'), '"public"."users"');
    assert.strictEqual(dbService.qtable('postgres', 'analytics.events'), '"analytics"."events"');
    assert.strictEqual(dbService.qtable('sqlite', 'memories'), '"memories"');
    assert.strictEqual(dbService.qtable('mysql', 'orders'), '`orders`');
  });

  await test('encryptSecret / decryptSecret 透明加解密密码', async () => {
    const enc = dbService.encryptSecret('s3cr3t!');
    assert.ok(enc.startsWith('enc:'), '应返回 enc: 前缀密文');
    assert.strictEqual(dbService.decryptSecret(enc), 's3cr3t!');
    assert.strictEqual(dbService.encryptSecret(enc), enc, '已加密串不重复加密');
    assert.strictEqual(dbService.decryptSecret('plain123'), 'plain123', '兼容旧明文密码');
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-db-test-'));
  const dbFile = path.join(tmpDir, 'sample.db');

  try {
    await test('SQLite createIfMissing、排序/筛选/防注入、索引/外键与自动同步外部写入', async () => {
      // 不存在时自动建库
      const { id } = await dbService.connect({ type: 'sqlite', file: dbFile, createIfMissing: true });
      try {
        await dbService.query(id, 'CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT UNIQUE)');
        await dbService.query(id, 'CREATE TABLE notes (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), title TEXT, body TEXT)');
        await dbService.query(id, 'CREATE INDEX idx_notes_title ON notes(title)');
        await dbService.query(id, "INSERT INTO users (id, email) VALUES (1, 'a@b.com')");
        await dbService.query(id, "INSERT INTO notes (id, user_id, title, body) VALUES (1, 1, 'Alpha', 'hello world')");
        await dbService.query(id, "INSERT INTO notes (id, user_id, title, body) VALUES (2, 1, 'Gamma', 'target keyword here')");
        await dbService.query(id, "INSERT INTO notes (id, user_id, title, body) VALUES (3, 1, 'Beta', 'another row')");

        // 1. 降序排序 & 耗时字段
        const desc = await dbService.selectTable(id, 'notes', 1, 10, { sortCol: 'title', sortDir: 'desc' });
        assert.deepStrictEqual(desc.rows.map((r) => r.title), ['Gamma', 'Beta', 'Alpha']);
        assert.strictEqual(desc.total, 3);
        assert.ok(typeof desc.elapsedMs === 'number' && desc.elapsedMs >= 0, '返回查询耗时 elapsedMs');

        // 2. 全列关键词筛选 + 单列筛选 + 注入拦截
        const allF = await dbService.selectTable(id, 'notes', 1, 10, { filterText: 'keyword' });
        assert.strictEqual(allF.total, 1);
        assert.strictEqual(allF.rows[0].id, 2);

        const colF = await dbService.selectTable(id, 'notes', 1, 10, { filterCol: 'title', filterText: 'ta' });
        assert.strictEqual(colF.total, 1);
        assert.strictEqual(colF.rows[0].title, 'Beta');

        const safe = await dbService.selectTable(id, 'notes', 1, 10, {
          sortCol: 'id; DROP TABLE notes--',
          sortDir: 'desc',
          filterCol: 'no_such_col',
          filterText: 'Alpha',
        });
        assert.strictEqual(safe.total, 1);
        assert.strictEqual(safe.rows[0].title, 'Alpha');

        // 3. tableIndexes 返回索引与外键
        const idxInfo = await dbService.tableIndexes(id, 'notes');
        assert.ok(idxInfo.indexes.some((ix) => ix.name === 'idx_notes_title' && ix.columns.includes('title')), '读取普通索引');
        assert.ok(idxInfo.foreignKeys.some((fk) => fk.column === 'user_id' && fk.refTable === 'users' && fk.refColumn === 'id'), '读取外键');

        // 4. SQLite EXPLAIN
        const exp = await dbService.explain(id, 'SELECT * FROM notes WHERE id = 1');
        assert.ok(exp.rows.length >= 1, 'SQLite EXPLAIN 应返回执行计划行');

        // 5. 外部进程修改磁盘 SQLite 文件后，原连接查询自动同步最新快照
        const ext = await dbService.connect({ type: 'sqlite', file: dbFile });
        try {
          await dbService.query(ext.id, "INSERT INTO notes (id, user_id, title, body) VALUES (4, 1, 'Delta', 'from external')");
        } finally {
          await dbService.close(ext.id);
        }
        const future = new Date(Date.now() + 2000);
        fs.utimesSync(dbFile, future, future);
        const synced = await dbService.selectTable(id, 'notes', 1, 10);
        assert.strictEqual(synced.total, 4, '应自动重载磁盘更新后的 SQLite 文件');
      } finally {
        await dbService.close(id);
      }
    });

    await test('只读模式阻止一切写入操作，允许正常读取', async () => {
      const { id } = await dbService.connect({ type: 'sqlite', file: dbFile, readOnly: true });
      try {
        const r = await dbService.query(id, 'SELECT COUNT(*) AS n FROM notes', []);
        assert.strictEqual(r.rows[0].n, 4);
        await assert.rejects(() => dbService.query(id, "DELETE FROM notes WHERE id = 1", []), /只读/);
        await assert.rejects(() => dbService.query(id, "-- comment\nUPDATE notes SET title='x'", []), /只读/);
        await assert.rejects(() => dbService.updateCell(id, 'notes', ['id'], [1], 'title', 'x'), /只读/);
        await assert.rejects(() => dbService.deleteRows(id, 'notes', ['id'], [[1]]), /只读/);
        await assert.rejects(() => dbService.insertRow(id, 'notes', ['title'], ['x']), /只读/);
      } finally {
        await dbService.close(id);
      }
    });

    await test('exportRows 正确导出查询结果为 CSV / JSON / SQL', async () => {
      const cols = ['id', 'title'];
      const rows = [{ id: 1, title: 'hello, "world"' }, { id: 2, title: null }];
      const fCsv = path.join(tmpDir, 'out.csv');
      const fJson = path.join(tmpDir, 'out.json');
      const fSql = path.join(tmpDir, 'out.sql');
      await dbService.exportRows(fCsv, 'csv', cols, rows);
      await dbService.exportRows(fJson, 'json', cols, rows);
      await dbService.exportRows(fSql, 'sql', cols, rows, 'notes');
      assert.ok(fs.readFileSync(fCsv, 'utf8').includes('"hello, ""world"""'), 'CSV RFC4180 转义');
      assert.strictEqual(JSON.parse(fs.readFileSync(fJson, 'utf8')).length, 2, 'JSON 行数一致');
      assert.ok(fs.readFileSync(fSql, 'utf8').includes('INSERT INTO "notes"'), 'SQL INSERT 格式正确');
    });

    await test('PostgreSQL 多 schema、索引/外键、SSL/密文密码、testConnection 与标准 EXPLAIN', async () => {
      pgQueries.length = 0;
      pgConfigs.length = 0;
      const encPwd = dbService.encryptSecret('pg-pass-99');
      const tr = await dbService.testConnection({
        type: 'postgres',
        host: '127.0.0.1',
        port: 5432,
        database: 'demo',
        password: encPwd,
        ssl: true,
      });
      assert.strictEqual(tr.ok, true);
      assert.ok(typeof tr.latencyMs === 'number' && tr.latencyMs >= 0);
      assert.strictEqual(pgConfigs[0].password, 'pg-pass-99', '连接前应自动解密密码');
      assert.deepStrictEqual(pgConfigs[0].ssl, { rejectUnauthorized: false }, '启用 SSL 选项');

      pgQueries.length = 0;
      const { id } = await dbService.connect({ type: 'postgres', host: '127.0.0.1', port: 5432, database: 'demo' });
      try {
        const list = await dbService.tables(id);
        assert.deepStrictEqual(list.map((t) => t.name), ['users', 'analytics.events']);

        await dbService.selectTable(id, 'analytics.events', 1, 20, {
          sortCol: 'id',
          sortDir: 'desc',
          filterCol: 'payload',
          filterText: 'err',
        });
        const selQ = pgQueries.find((q) => /FROM "analytics"\."events"/i.test(q.sql) && /ORDER BY "id" DESC/i.test(q.sql));
        assert.ok(selQ, 'PG selectTable 应使用引号包裹的 schema.table 与排序');
        assert.ok(/ILIKE \$1/i.test(selQ.sql), 'PG 筛选应使用参数化 ILIKE');
        assert.strictEqual(selQ.params[0], '%err%');

        const pgIdx = await dbService.tableIndexes(id, 'analytics.events');
        assert.strictEqual(pgIdx.indexes[0].unique, true);
        assert.deepStrictEqual(pgIdx.indexes[0].columns, ['id']);
        assert.strictEqual(pgIdx.foreignKeys[0].refTable, 'users');

        pgQueries.length = 0;
        const exp = await dbService.explain(id, 'SELECT * FROM analytics.events');
        assert.strictEqual(pgQueries.length, 1);
        assert.ok(/^EXPLAIN SELECT /i.test(pgQueries[0].sql), 'PG EXPLAIN 不应带 QUERY PLAN');
        assert.ok(!/QUERY PLAN/i.test(pgQueries[0].sql), 'PG EXPLAIN 禁用 SQLite 专属 QUERY PLAN');
        assert.strictEqual(exp.rows.length, 1);
      } finally {
        await dbService.close(id);
      }
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    Module._load = origLoad;
  }

  console.log(`db-service tests: ${passed} passed`);
})();
