// tests/db-service.test.js —— db-service 主进程单元与集成测试（SQLite 真实 sql.js + PostgreSQL Mock）
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

// 在纯 Node 环境下拦截 electron 与 pg 以便单测
const pgQueries = [];
class FakePgClient {
  constructor(cfg) { this.cfg = cfg; }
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
    if (/FROM information_schema\.columns/i.test(sql)) {
      return {
        fields: [{ name: 'name' }, { name: 'type' }, { name: 'nullable' }, { name: 'dflt' }, { name: 'pk' }],
        rows: [
          { name: 'id', type: 'integer', nullable: 'NO', dflt: null, pk: 1 },
          { name: 'payload', type: 'text', nullable: 'YES', dflt: null, pk: 0 },
        ],
      };
    }
    if (/SELECT COUNT\(\*\)/i.test(sql)) {
      return { fields: [{ name: 'n' }], rows: [{ n: 2 }] };
    }
    if (/^EXPLAIN\s+/i.test(sql)) {
      return { fields: [{ name: 'QUERY PLAN' }], rows: [{ 'QUERY PLAN': 'Seq Scan on events' }] };
    }
    return {
      fields: [{ name: 'id' }, { name: 'payload' }],
      rows: [{ id: 1, payload: 'ok' }],
    };
  }
}

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return { ipcMain: { handle() {} } };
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

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-db-test-'));
  const dbFile = path.join(tmpDir, 'sample.db');
  fs.writeFileSync(dbFile, Buffer.alloc(0));

  try {
    await test('SQLite selectTable 支持白名单排序、全列/单列筛选与防注入', async () => {
      const { id } = await dbService.connect({ type: 'sqlite', file: dbFile });
      try {
        await dbService.query(id, 'CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT, body TEXT)');
        await dbService.query(id, "INSERT INTO notes (id, title, body) VALUES (1, 'Alpha', 'hello world')");
        await dbService.query(id, "INSERT INTO notes (id, title, body) VALUES (2, 'Gamma', 'target keyword here')");
        await dbService.query(id, "INSERT INTO notes (id, title, body) VALUES (3, 'Beta', 'another row')");

        // 1. 降序排序
        const desc = await dbService.selectTable(id, 'notes', 1, 10, { sortCol: 'title', sortDir: 'desc' });
        assert.deepStrictEqual(desc.rows.map((r) => r.title), ['Gamma', 'Beta', 'Alpha']);
        assert.strictEqual(desc.total, 3);

        // 2. 全列关键词筛选 + 准确 total
        const allF = await dbService.selectTable(id, 'notes', 1, 10, { filterText: 'keyword' });
        assert.strictEqual(allF.total, 1);
        assert.strictEqual(allF.rows.length, 1);
        assert.strictEqual(allF.rows[0].id, 2);

        // 3. 单列筛选
        const colF = await dbService.selectTable(id, 'notes', 1, 10, { filterCol: 'title', filterText: 'ta' });
        assert.strictEqual(colF.total, 1);
        assert.strictEqual(colF.rows[0].title, 'Beta');

        // 4. 非法列名注入尝试：安全忽略，不报错且表仍在
        const safe = await dbService.selectTable(id, 'notes', 1, 10, {
          sortCol: 'id; DROP TABLE notes--',
          sortDir: 'desc',
          filterCol: 'no_such_col',
          filterText: 'Alpha',
        });
        assert.strictEqual(safe.total, 1);
        assert.strictEqual(safe.rows[0].title, 'Alpha');

        // 5. SQLite EXPLAIN 使用 EXPLAIN QUERY PLAN
        const exp = await dbService.explain(id, 'SELECT * FROM notes WHERE id = 1');
        assert.ok(exp.rows.length >= 1, 'SQLite EXPLAIN 应返回执行计划行');
      } finally {
        await dbService.close(id);
      }
    });

    await test('PostgreSQL 多 schema 查询与标准 EXPLAIN 语法修复', async () => {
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
