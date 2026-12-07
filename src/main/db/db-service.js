// db-service.js —— 数据库工具服务（主进程）：MySQL(mysql2) + SQLite(sql.js) + PostgreSQL(pg)
// 设计要点：
//   - 连接会话保存在 Map（id -> 句柄），渲染层只持 id，密码不落渲染层
//   - SQLite 用 sql.js（WASM 纯 JS，免原生编译/打包问题）：写操作后 export 回写文件
//   - PostgreSQL 用 pg Client；内部代码用 ? 占位符，执行前转 $n（仅带参数的内部调用）
//   - 标识符一律引号包裹（MySQL `x` / SQLite·Postgres "x"），值一律参数化 —— 防 SQL 注入
//   - 无显式主键的 SQLite 表用 rowid 定位行（SELECT 时带出 __rid）

const fs = require('fs');
const path = require('path');
const { ipcMain, safeStorage } = require('electron');

let mysql, pg, initSqlJs;
// 注册 IPC 不需要解析数据库驱动；只在连接对应数据库时加载，避免拖延主窗口创建。
function driver(name, load) {
  try { return load(); } catch { throw new Error(name + ' 未安装（npm install ' + name + '）'); }
}

function encryptSecret(plain) {
  const s = String(plain || '');
  if (!s || s.startsWith('enc:')) return s;
  try {
    if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()) {
      return 'enc:' + safeStorage.encryptString(s).toString('base64');
    }
  } catch {}
  return s;
}

function decryptSecret(stored) {
  const s = String(stored || '');
  if (!s.startsWith('enc:')) return s;
  try {
    if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(Buffer.from(s.slice(4), 'base64'));
    }
  } catch {}
  return '';
}

function stripLeadingSqlComments(sql) {
  let s = String(sql || '').trim();
  while (true) {
    if (s.startsWith('--')) {
      const nl = s.indexOf('\n');
      s = nl < 0 ? '' : s.slice(nl + 1).trim();
    } else if (s.startsWith('/*')) {
      const end = s.indexOf('*/');
      s = end < 0 ? '' : s.slice(end + 2).trim();
    } else {
      break;
    }
  }
  return s;
}

function isWriteSql(sql) {
  const s = stripLeadingSqlComments(sql);
  return /^(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|REPLACE|TRUNCATE|VACUUM|ATTACH|DETACH|REINDEX|GRANT|REVOKE)\b/i.test(s);
}

function assertWritable(c) {
  if (c && c.config && c.config.readOnly) {
    throw new Error('当前为只读连接，已阻止写入操作');
  }
}

function statFile(file) {
  try {
    const st = fs.statSync(file);
    return { mtimeMs: st.mtimeMs, size: st.size };
  } catch {
    return { mtimeMs: 0, size: 0 };
  }
}

async function syncSqliteIfChanged(c) {
  if (!c || c.type !== 'sqlite' || !c.file || !fs.existsSync(c.file)) return;
  const st = statFile(c.file);
  if (st.mtimeMs === c.mtimeMs && st.size === c.size) return;
  const SQLC = await getSQL();
  const nextDb = new SQLC.Database(fs.readFileSync(c.file));
  try { c.sqlite.close(); } catch {}
  c.sqlite = nextDb;
  c.mtimeMs = st.mtimeMs;
  c.size = st.size;
}

function writeSqliteFile(c) {
  fs.writeFileSync(c.file, Buffer.from(c.sqlite.export()));
  const st = statFile(c.file);
  c.mtimeMs = st.mtimeMs;
  c.size = st.size;
}

const conns = new Map(); // id -> { type, config, mysql: conn, sqlite: SQL.Database, file }
let nextId = 1;
let SQL = null; // sql.js WASM 实例（全局单例，加载一次）

async function getSQL() {
  if (!SQL) {
    initSqlJs ||= driver('sql.js', () => require('sql.js'));
    SQL = await initSqlJs();
  }
  return SQL;
}

// ---------- 标识符转义 ----------
function qid(type, name) {
  const n = String(name).replace(/"/g, '""');
  return type === 'mysql' ? '`' + String(name).replace(/`/g, '``') + '`' : '"' + n + '"';
}
function parsePgTable(name) {
  const s = String(name || '');
  const dot = s.indexOf('.');
  if (dot > 0 && dot < s.length - 1) return { schema: s.slice(0, dot), table: s.slice(dot + 1) };
  return { schema: 'public', table: s };
}
function qtable(type, name) {
  if (type === 'postgres') {
    const p = parsePgTable(name);
    return qid('postgres', p.schema) + '.' + qid('postgres', p.table);
  }
  return qid(type, name);
}

function typeOf(id) {
  const c = conns.get(id);
  if (!c) throw new Error('连接不存在或已断开');
  return c;
}

// ---------- 连接 / 断开 ----------
async function connect(cfg) {
  const id = 'db' + (nextId++);
  if (cfg.type === 'mysql') {
    mysql ||= driver('mysql2', () => require('mysql2/promise'));
    const conn = await mysql.createConnection({
      host: cfg.host || '127.0.0.1',
      port: Number(cfg.port) || 3306,
      user: cfg.user || 'root',
      password: decryptSecret(cfg.password || ''),
      database: cfg.database || undefined,
      multipleStatements: false,
      connectTimeout: 8000,
      dateStrings: true, // 日期以字符串返回（表格直显，避免 ISO 时区偏移）
      ...(cfg.ssl ? { ssl: { rejectUnauthorized: false } } : {}),
    });
    conns.set(id, { type: 'mysql', config: cfg, mysql: conn });
    return { id, serverInfo: conn.serverVersion || '' };
  }
  if (cfg.type === 'sqlite') {
    const file = cfg.file || '';
    if (!file) throw new Error('SQLite 文件路径不能为空');
    const SQLC = await getSQL();
    let db;
    if (!fs.existsSync(file)) {
      if (!cfg.createIfMissing) throw new Error('SQLite 文件不存在：' + file);
      if (cfg.readOnly) throw new Error('只读模式下无法新建 SQLite 文件');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      db = new SQLC.Database();
      fs.writeFileSync(file, Buffer.from(db.export()));
    } else {
      db = new SQLC.Database(fs.readFileSync(file));
    }
    const st = statFile(file);
    conns.set(id, { type: 'sqlite', config: cfg, sqlite: db, file, mtimeMs: st.mtimeMs, size: st.size });
    return { id, serverInfo: 'SQLite' };
  }
  if (cfg.type === 'postgres') {
    pg ||= driver('pg', () => require('pg'));
    const client = new pg.Client({
      host: cfg.host || '127.0.0.1',
      port: Number(cfg.port) || 5432,
      user: cfg.user || 'postgres',
      password: decryptSecret(cfg.password || ''),
      database: cfg.database || undefined,
      connectionTimeoutMillis: 8000,
      ...(cfg.ssl ? { ssl: { rejectUnauthorized: false } } : {}),
    });
    await client.connect();
    let ver = '';
    try {
      const r = await client.query('SELECT version()');
      ver = (r.rows[0] && String(r.rows[0].version).split(' ').slice(0, 2).join(' ')) || '';
    } catch {}
    conns.set(id, { type: 'postgres', config: cfg, pg: client });
    return { id, serverInfo: ver };
  }
  throw new Error('不支持的数据库类型：' + cfg.type);
}

async function testConnection(cfg) {
  const t0 = Date.now();
  const res = await connect(cfg);
  try {
    await query(res.id, 'SELECT 1 AS ok', []);
    return { ok: true, serverInfo: res.serverInfo || cfg.type, latencyMs: Math.max(0, Date.now() - t0) };
  } finally {
    await close(res.id);
  }
}

async function close(id) {
  const c = conns.get(id);
  if (!c) return;
  try { if (c.mysql) await c.mysql.end(); } catch {}
  try { if (c.sqlite) c.sqlite.close(); } catch {}
  try { if (c.pg) await c.pg.end(); } catch {}
  conns.delete(id);
}

// PostgreSQL：内部统一用 ? 占位符，执行前转 $n（仅带参数的内部调用；SQL 编辑器直跑不转）
function pgRun(c, sql, params) {
  const ps = params && params.length ? sql.replace(/\?/g, () => '$' + (++pgRun._n)) : sql;
  pgRun._n = 0;
  return c.pg.query(ps, params || []);
}
pgRun._n = 0;

// ---------- 表 / 列 ----------
async function tables(id) {
  const c = typeOf(id);
  if (c.type === 'mysql') {
    const [rows] = await c.mysql.query(
      'SELECT TABLE_NAME AS name, TABLE_ROWS AS approx FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY name',
      [c.config.database]
    );
    return rows.map((r) => ({ name: r.name, approx: Number(r.approx) || null }));
  }
  if (c.type === 'postgres') {
    const r = await pgRun(
      c,
      "SELECT schemaname, relname AS name, GREATEST(n_live_tup, 0) AS approx " +
      "FROM pg_stat_user_tables " +
      "WHERE schemaname NOT IN ('pg_catalog', 'information_schema') " +
      "ORDER BY CASE WHEN schemaname = 'public' THEN 0 ELSE 1 END, schemaname, relname",
      []
    );
    return r.rows.map((x) => ({
      name: x.schemaname && x.schemaname !== 'public' ? x.schemaname + '.' + x.name : x.name,
      schema: x.schemaname || 'public',
      approx: Number(x.approx) || null,
    }));
  }
  await syncSqliteIfChanged(c);
  const res = c.sqlite.exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  return (res[0] ? res[0].values : []).map((v) => ({ name: v[0] }));
}

async function columns(id, table) {
  const c = typeOf(id);
  if (c.type === 'mysql') {
    const [rows] = await c.mysql.query(
      'SELECT COLUMN_NAME AS name, DATA_TYPE AS type, COLUMN_KEY AS ck, EXTRA AS extra FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION',
      [c.config.database, table]
    );
    return rows.map((r) => ({ name: r.name, type: r.type, pk: r.ck === 'PRI', extra: r.extra || '' }));
  }
  if (c.type === 'postgres') {
    const pgT = parsePgTable(table);
    const r = await pgRun(c,
      "SELECT c.column_name AS name, c.data_type AS type, c.column_default AS extra, " +
      "  CASE WHEN tc.constraint_type = 'PRIMARY KEY' THEN 1 ELSE 0 END AS pk " +
      "FROM information_schema.columns c " +
      "LEFT JOIN information_schema.key_column_usage kcu " +
      "  ON kcu.table_schema = c.table_schema AND kcu.table_name = c.table_name AND kcu.column_name = c.column_name " +
      "LEFT JOIN information_schema.table_constraints tc " +
      "  ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = c.table_schema AND tc.constraint_type = 'PRIMARY KEY' " +
      "WHERE c.table_schema = ? AND c.table_name = ? ORDER BY c.ordinal_position", [pgT.schema, pgT.table]);
    return r.rows.map((x) => ({ name: x.name, type: x.type, pk: Number(x.pk) > 0, extra: x.extra || '' }));
  }
  await syncSqliteIfChanged(c);
  const res = c.sqlite.exec('PRAGMA table_info(' + qid('sqlite', table) + ')');
  const out = [];
  if (res[0]) {
    const { columns: cols, values } = res[0];
    const iName = cols.indexOf('name'), iType = cols.indexOf('type'), iPk = cols.indexOf('pk');
    for (const v of values) out.push({ name: v[iName], type: v[iType] || '', pk: Number(v[iPk]) > 0 });
  }
  return out;
}

// ---------- 查询（SELECT / 任意 SQL） ----------
// rows 里 BLOB 转 <buffer: N字节> 占位（表格不可编辑 BLOB，v1 范围外）
function normalizeVal(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof Uint8Array || Buffer.isBuffer(v)) return '<BLOB:' + v.length + '>';
  if (v instanceof Date) return v.toISOString().replace('T', ' ').slice(0, 19);
  if (typeof v === 'object') return JSON.stringify(v);
  return v;
}
function packResult(cols, values) {
  const rows = values.map((r) => {
    const o = {};
    cols.forEach((c, i) => { o[c] = normalizeVal(r[i]); });
    return o;
  });
  return { columns: cols, rows };
}

// ---------- ER 图数据（全库 schema：表 + 列 + 外键关系） ----------
// SQLite: PRAGMA foreign_key_list；MySQL: information_schema.KEY_COLUMN_USAGE（REFERENCED 不为空即 FK）
async function erSchema(id) {
  const c = typeOf(id);
  const tbs = await tables(id);
  const colsOf = {};
  for (const t of tbs) colsOf[t.name] = await columns(id, t.name);
  const rels = [];
  if (c.type === 'mysql') {
    const [rows] = await c.mysql.query(
      'SELECT TABLE_NAME AS t, COLUMN_NAME AS col, REFERENCED_TABLE_NAME AS rt, REFERENCED_COLUMN_NAME AS rcol FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL',
      [c.config.database]
    );
    for (const r of rows) rels.push({ from: r.t, fromCol: r.col, to: r.rt, toCol: r.rcol });
  } else if (c.type === 'postgres') {
    const r = await pgRun(c,
      "SELECT tc.table_schema AS ts, tc.table_name AS t, kcu.column_name AS col, ccu.table_schema AS rts, ccu.table_name AS rt, ccu.column_name AS rcol " +
      "FROM information_schema.table_constraints tc " +
      "JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema " +
      "JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.constraint_schema = tc.table_schema " +
      "WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema NOT IN ('pg_catalog', 'information_schema')", []);
    const qual = (s, t) => (s && s !== 'public' ? s + '.' + t : t);
    for (const x of r.rows) rels.push({ from: qual(x.ts, x.t), fromCol: x.col, to: qual(x.rts, x.rt), toCol: x.rcol });
  } else {
    for (const t of tbs) {
      const res = c.sqlite.exec('PRAGMA foreign_key_list(' + qid('sqlite', t.name) + ')');
      if (!res[0]) continue;
      const { columns: h, values } = res[0];
      const iTable = h.indexOf('table'), iFrom = h.indexOf('from'), iTo = h.indexOf('to');
      for (const v of values) rels.push({ from: t.name, fromCol: v[iFrom], to: v[iTable], toCol: v[iTo] });
    }
  }
  // 只保留两端都在表清单里的关系（视图/已删表残引用过滤）
  const names = new Set(tbs.map((t) => t.name));
  return {
    tables: tbs.map((t) => ({ name: t.name, columns: colsOf[t.name] || [] })),
    relations: rels.filter((r) => names.has(r.from) && names.has(r.to)),
  };
}

// ---------- EXPLAIN 执行计划（SQLite 用 EXPLAIN QUERY PLAN；MySQL / PostgreSQL 用 EXPLAIN） ----------
async function explain(id, sql) {
  const c = typeOf(id);
  const s = String(sql || '').trim().replace(/;+\s*$/, '');
  if (!s) throw new Error('SQL 为空');
  if (!/^SELECT\b/i.test(s)) throw new Error('EXPLAIN 仅支持 SELECT 语句');
  const plan = c.type === 'sqlite' ? 'EXPLAIN QUERY PLAN ' + s : 'EXPLAIN ' + s;
  const r = await query(id, plan, []);
  return r; // { columns, rows, ok: 'select' }
}

async function query(id, sql, params) {
  const c = typeOf(id);
  if (isWriteSql(sql)) assertWritable(c);
  const t0 = Date.now();
  if (c.type === 'mysql') {
    const [result] = await c.mysql.query(sql, params || []);
    const elapsedMs = Math.max(0, Date.now() - t0);
    if (Array.isArray(result)) {
      const cols = result.length ? Object.keys(result[0]) : [];
      return { ...packResult(cols, result.map((r) => Object.values(r))), ok: 'select', elapsedMs };
    }
    return { ok: 'write', affected: result.affectedRows, insertId: result.insertId, elapsedMs };
  }
  if (c.type === 'postgres') {
    const r = await pgRun(c, sql, params);
    const elapsedMs = Math.max(0, Date.now() - t0);
    if (r.rows && r.rows.length) {
      const cols = r.fields ? r.fields.map((f) => f.name) : Object.keys(r.rows[0]);
      return { ...packResult(cols, r.rows.map((x) => cols.map((k) => x[k]))), ok: 'select', elapsedMs };
    }
    if (r.command && r.command !== 'SELECT') {
      return { ok: 'write', affected: r.rowCount || 0, insertId: undefined, elapsedMs };
    }
    // SELECT 空结果：fields 可能缺失，回退空列
    const cols = r.fields ? r.fields.map((f) => f.name) : [];
    return { columns: cols, rows: [], ok: 'select', elapsedMs };
  }
  // SQLite：读前检测磁盘外部变更并自动同步；写库则 export 回写文件并刷新 mtime。
  // 注意：getRowsModified 必须在 export() 之前取（export 内部会清零计数器）
  await syncSqliteIfChanged(c);
  let res;
  try {
    res = c.sqlite.exec(sql, params || []);
  } catch (e) {
    throw new Error(String(e.message || e));
  }
  const elapsedMs = Math.max(0, Date.now() - t0);
  const stmts = stripLeadingSqlComments(sql).toUpperCase();
  const noResult = !res.length;
  if (noResult && /^(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|REPLACE)/.test(stmts)) {
    const affected = c.sqlite.getRowsModified();
    let insertId;
    if (/^INSERT/.test(stmts)) {
      try {
        const rid = c.sqlite.exec('SELECT last_insert_rowid() AS __i');
        insertId = rid[0] ? rid[0].values[0][0] : undefined;
      } catch {}
    }
    writeSqliteFile(c);
    return { ok: 'write', affected, insertId, elapsedMs };
  }
  if (!res.length) return { columns: [], rows: [], ok: 'select', elapsedMs };
  return { ...packResult(res[0].columns, res[0].values), ok: 'select', elapsedMs };
}

// ---------- 分页读表（支持列排序与参数化关键词筛选） ----------
// 无显式主键的 SQLite 表额外带出 rowid（__rid），供编辑/删除定位行
async function selectTable(id, table, page, size, opts = {}) {
  const c = typeOf(id);
  const p = Math.max(1, Number(page) || 1);
  const s = Math.min(500, Math.max(1, Number(size) || 50));
  const cols = await columns(id, table);
  const colNames = cols.map((x) => x.name);
  const pkCols = cols.filter((x) => x.pk).map((x) => x.name);
  const useRowid = c.type === 'sqlite' && !pkCols.length;
  const tbl = qtable(c.type, table);

  // 参数化关键词筛选（仅允许白名单列名，防 SQL 注入）
  const filterText = typeof opts?.filterText === 'string' ? opts.filterText.trim() : '';
  const filterCol = typeof opts?.filterCol === 'string' && colNames.includes(opts.filterCol) ? opts.filterCol : '';
  let whereSql = '';
  const whereParams = [];
  if (filterText && colNames.length) {
    const targetCols = filterCol ? [filterCol] : colNames;
    const likeExpr = (col) => {
      if (c.type === 'postgres') return 'CAST(' + qid('postgres', col) + ' AS TEXT) ILIKE ?';
      if (c.type === 'mysql') return 'CAST(' + qid('mysql', col) + ' AS CHAR) LIKE ?';
      return 'LOWER(CAST(' + qid('sqlite', col) + ' AS TEXT)) LIKE LOWER(?)';
    };
    whereSql = ' WHERE (' + targetCols.map(likeExpr).join(' OR ') + ')';
    const pattern = '%' + filterText + '%';
    for (let i = 0; i < targetCols.length; i++) whereParams.push(pattern);
  }

  // 列排序（仅允许白名单列名 + ASC/DESC）
  const sortCol = typeof opts?.sortCol === 'string' && colNames.includes(opts.sortCol) ? opts.sortCol : '';
  const sortDir = String(opts?.sortDir || '').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  const orderSql = sortCol ? ' ORDER BY ' + qid(c.type, sortCol) + ' ' + sortDir : '';

  const selectCols = useRowid ? 'rowid AS __rid, *' : '*';
  const sql = 'SELECT ' + selectCols + ' FROM ' + tbl + whereSql + orderSql + ' LIMIT ? OFFSET ?';
  const params = [...whereParams, s, (p - 1) * s];
  const r = await query(id, sql, params);

  let total = 0;
  const cnt = await query(id, 'SELECT COUNT(*) AS c FROM ' + tbl + whereSql, whereParams);
  if (cnt.rows && cnt.rows.length) total = Number(cnt.rows[0].c);
  return {
    ...r,
    total,
    page: p,
    size: s,
    pk: useRowid ? ['__rid'] : pkCols,
    sortCol: sortCol || null,
    sortDir: sortCol ? sortDir.toLowerCase() : null,
    filtered: !!filterText,
  };
}

// ---------- 行级写操作（表格内增删改） ----------
async function updateCell(id, table, pk, pkVals, col, val) {
  const c = typeOf(id);
  assertWritable(c);
  const where = pk.map((k) => qid(c.type, k) + ' = ?').join(' AND ');
  const sql = 'UPDATE ' + qtable(c.type, table) + ' SET ' + qid(c.type, col) + ' = ? WHERE ' + where;
  return query(id, sql, [val, ...pkVals]);
}

async function deleteRows(id, table, pk, pkRows) {
  const c = typeOf(id);
  assertWritable(c);
  for (const vals of pkRows) {
    const where = pk.map((k) => qid(c.type, k) + ' = ?').join(' AND ');
    await query(id, 'DELETE FROM ' + qtable(c.type, table) + ' WHERE ' + where, vals);
  }
  return { ok: true, affected: pkRows.length };
}

async function insertRow(id, table, cols, vals) {
  const c = typeOf(id);
  assertWritable(c);
  const ph = cols.map(() => '?').join(', ');
  const sql = 'INSERT INTO ' + qtable(c.type, table) + ' (' + cols.map((x) => qid(c.type, x)).join(', ') + ') VALUES (' + ph + ')';
  return query(id, sql, vals);
}

// ---------- 表结构（DDL / 索引 / 外键） ----------
async function tableDdl(id, table) {
  const c = typeOf(id);
  if (c.type === 'mysql') {
    const [rows] = await c.mysql.query('SHOW CREATE TABLE ' + qtable('mysql', table));
    return { ddl: (rows[0] && rows[0]['Create Table']) || '' };
  }
  if (c.type === 'postgres') {
    // PG 无 SHOW CREATE TABLE：从 information_schema 重构 CREATE TABLE 语句
    const cols = await columns(id, table);
    if (!cols.length) return { ddl: '' };
    const lines = cols.map((x) => '  ' + qid('postgres', x.name) + ' ' + (x.type || 'text') +
      (x.extra && /^nextval\(/i.test(x.extra) ? ' GENERATED BY DEFAULT AS IDENTITY' : ''));
    const pk = cols.filter((x) => x.pk).map((x) => qid('postgres', x.name));
    if (pk.length) lines.push('  PRIMARY KEY (' + pk.join(', ') + ')');
    return { ddl: 'CREATE TABLE ' + qtable('postgres', table) + ' (\n' + lines.join(',\n') + '\n);' };
  }
  await syncSqliteIfChanged(c);
  const res = c.sqlite.exec('SELECT sql FROM sqlite_master WHERE type IN (\'table\',\'view\') AND name = ' + qid('sqlite', table));
  return { ddl: res[0] ? String(res[0].values[0][0] || '') : '' };
}

async function tableIndexes(id, table) {
  const c = typeOf(id);
  const indexes = [];
  const foreignKeys = [];
  if (c.type === 'mysql') {
    const [idxRows] = await c.mysql.query('SHOW INDEX FROM ' + qtable('mysql', table));
    const map = new Map();
    for (const r of idxRows || []) {
      const name = r.Key_name;
      if (!map.has(name)) map.set(name, { name, unique: Number(r.Non_unique) === 0, columns: [] });
      map.get(name).columns.push(r.Column_name);
    }
    indexes.push(...map.values());
    const [fkRows] = await c.mysql.query(
      'SELECT COLUMN_NAME AS col, REFERENCED_TABLE_NAME AS rt, REFERENCED_COLUMN_NAME AS rcol ' +
      'FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND REFERENCED_TABLE_NAME IS NOT NULL',
      [c.config.database, table]
    );
    for (const r of fkRows || []) foreignKeys.push({ column: r.col, refTable: r.rt, refColumn: r.rcol });
    return { indexes, foreignKeys };
  }
  if (c.type === 'postgres') {
    const pgT = parsePgTable(table);
    const ir = await pgRun(
      c,
      'SELECT indexname AS name, indexdef AS def FROM pg_indexes WHERE schemaname = ? AND tablename = ? ORDER BY indexname',
      [pgT.schema, pgT.table]
    );
    for (const r of ir.rows || []) {
      const def = String(r.def || '');
      const m = def.match(/\(([^)]+)\)\s*$/);
      const cols = m ? m[1].split(',').map((s) => s.trim().replace(/^"|"$/g, '')) : [];
      indexes.push({ name: r.name, unique: /^CREATE\s+UNIQUE\s+INDEX/i.test(def), columns: cols, def });
    }
    const fr = await pgRun(
      c,
      "SELECT kcu.column_name AS col, ccu.table_schema AS rts, ccu.table_name AS rt, ccu.column_name AS rcol " +
      "FROM information_schema.table_constraints tc " +
      "JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema " +
      "JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.constraint_schema = tc.table_schema " +
      "WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = ? AND tc.table_name = ?",
      [pgT.schema, pgT.table]
    );
    for (const r of fr.rows || []) {
      const refTable = r.rts && r.rts !== 'public' ? r.rts + '.' + r.rt : r.rt;
      foreignKeys.push({ column: r.col, refTable, refColumn: r.rcol });
    }
    return { indexes, foreignKeys };
  }
  await syncSqliteIfChanged(c);
  const idxRes = c.sqlite.exec('PRAGMA index_list(' + qid('sqlite', table) + ')');
  if (idxRes[0]) {
    const { columns: h, values } = idxRes[0];
    const iName = h.indexOf('name'), iUniq = h.indexOf('unique');
    for (const v of values) {
      const idxName = String(v[iName] || '');
      const infoRes = c.sqlite.exec('PRAGMA index_info(' + qid('sqlite', idxName) + ')');
      const cols = [];
      if (infoRes[0]) {
        const ic = infoRes[0].columns.indexOf('name');
        for (const row of infoRes[0].values) if (row[ic] != null) cols.push(String(row[ic]));
      }
      indexes.push({ name: idxName, unique: Number(v[iUniq]) > 0, columns: cols });
    }
  }
  const fkRes = c.sqlite.exec('PRAGMA foreign_key_list(' + qid('sqlite', table) + ')');
  if (fkRes[0]) {
    const { columns: h, values } = fkRes[0];
    const iTable = h.indexOf('table'), iFrom = h.indexOf('from'), iTo = h.indexOf('to');
    for (const v of values) foreignKeys.push({ column: String(v[iFrom] || ''), refTable: String(v[iTable] || ''), refColumn: String(v[iTo] || '') });
  }
  return { indexes, foreignKeys };
}

// ---------- CSV 导入 / 导出 ----------
// CSV 行编码：含逗号/引号/换行时整体加引号，内部引号翻倍（RFC 4180）
function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

// SQL INSERT 值字面量：字符串加引号（内部单引号翻倍）、NULL 原样、数字/其他原样
function sqlLiteral(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  return "'" + String(v).replace(/'/g, "''") + "'";
}

// 通用导出：format = 'csv' | 'json' | 'sql'（分页流式读全表，上限 20 万行）
async function exportCsv(id, table, filePath, format) {
  const c = typeOf(id);
  const fmt = String(format || 'csv').toLowerCase();
  if (!['csv', 'json', 'sql'].includes(fmt)) throw new Error('不支持的导出格式：' + fmt);
  if (!filePath) throw new Error('未指定导出路径');
  const PAGE = 500;
  const out = [];
  let page = 1;
  let cols = null;
  let total = 0;
  const colQ = () => cols.map((x) => qid(c.type, x)).join(', ');
  for (;;) {
    const r = await query(id, 'SELECT * FROM ' + qtable(c.type, table) + ' LIMIT ? OFFSET ?', [PAGE, (page - 1) * PAGE]);
    if (!cols) {
      cols = r.columns || [];
      if (fmt === 'csv') out.push('\ufeff' + cols.map(csvCell).join(',')); // BOM：Excel 直开不乱码
      if (fmt === 'json') out.push('[\n');
      if (fmt === 'sql') out.push('-- 表 ' + table + ' 的数据（' + colQ() + '）\n');
    }
    for (const row of r.rows) {
      if (fmt === 'csv') out.push(cols.map((k) => csvCell(row[k])).join(','));
      else if (fmt === 'json') out.push(JSON.stringify(row) + ',\n');
      else out.push('INSERT INTO ' + qtable(c.type, table) + ' (' + colQ() + ') VALUES (' + cols.map((k) => sqlLiteral(row[k])).join(', ') + ');\n');
    }
    total += r.rows.length;
    if (r.rows.length < PAGE) break;
    page++;
    if (total >= 200000) break; // 安全上限
  }
  let text;
  if (fmt === 'csv') text = out.join('\r\n');
  else if (fmt === 'json') {
    if (!total) text = '[]';
    else text = out.join('').replace(/,\n$/, '\n') + ']';
  } else text = out.join('');
  fs.writeFileSync(filePath, text, 'utf8');
  return { rows: total, file: filePath };
}

// 导出任意查询结果集（用于 SQL 编辑器结果直出 CSV / JSON / SQL）
async function exportRows(filePath, format, cols, rows, tableName) {
  const fmt = String(format || 'csv').toLowerCase();
  if (!['csv', 'json', 'sql'].includes(fmt)) throw new Error('不支持的导出格式：' + fmt);
  if (!filePath) throw new Error('未指定导出路径');
  const colList = Array.isArray(cols) ? cols.filter((c) => c !== '__rid') : [];
  const rowList = Array.isArray(rows) ? rows : [];
  let text = '';
  if (fmt === 'csv') {
    const out = ['\ufeff' + colList.map(csvCell).join(',')];
    for (const row of rowList) out.push(colList.map((k) => csvCell(row[k])).join(','));
    text = out.join('\r\n');
  } else if (fmt === 'json') {
    const clean = rowList.map((row) => {
      const o = {};
      for (const k of colList) o[k] = row[k];
      return o;
    });
    text = JSON.stringify(clean, null, 2);
  } else {
    const tbl = qid('sqlite', tableName || 'query_result');
    const colQ = colList.map((x) => qid('sqlite', x)).join(', ');
    const out = ['-- 查询结果导出（' + colList.length + ' 列，' + rowList.length + ' 行）\n'];
    for (const row of rowList) {
      out.push('INSERT INTO ' + tbl + ' (' + colQ + ') VALUES (' + colList.map((k) => sqlLiteral(row[k])).join(', ') + ');\n');
    }
    text = out.join('');
  }
  fs.writeFileSync(filePath, text, 'utf8');
  return { rows: rowList.length, file: filePath };
}

// CSV 解析（状态机：双引号包裹 + 引号翻倍转义），返回 string[][]
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQ = false;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQ) {
      if (ch === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; }
        else inQ = false;
      } else cell += ch;
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === ',') {
      row.push(cell); cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.length > 1 || row[0] !== '') rows.push(row);
  return rows;
}

async function importCsv(id, table, filePath) {
  const c = typeOf(id);
  assertWritable(c);
  if (!filePath || !fs.existsSync(filePath)) throw new Error('CSV 文件不存在：' + filePath);
  const text = fs.readFileSync(filePath, 'utf8');
  const rows = parseCsv(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); // 去 BOM
  if (!rows.length) throw new Error('CSV 内容为空');
  const cols = rows[0].map((x) => x.trim());
  if (!cols.length || cols.some((x) => !x)) throw new Error('首行（表头）必须是目标表的列名');
  // 校验列存在于目标表
  const valid = new Set((await columns(id, table)).map((x) => x.name));
  for (const cn of cols) {
    if (!valid.has(cn)) throw new Error('表中不存在列：' + cn + '（首行必须是表头）');
  }
  // SQLite 用事务包裹（失败整体回滚）；MySQL 循环逐行（参数化）
  if (c.type === 'sqlite') {
    try { c.sqlite.exec('BEGIN'); } catch {}
    try {
      const ph = cols.map(() => '?').join(', ');
      const sql = 'INSERT INTO ' + qid('sqlite', table) + ' (' + cols.map((x) => qid('sqlite', x)).join(', ') + ') VALUES (' + ph + ')';
      for (let i = 1; i < rows.length; i++) {
        const vals = cols.map((_, j) => (rows[i][j] === '' ? null : rows[i][j]));
        c.sqlite.exec(sql, vals);
      }
      c.sqlite.exec('COMMIT');
      writeSqliteFile(c);
      return { inserted: rows.length - 1 };
    } catch (e) {
      try { c.sqlite.exec('ROLLBACK'); } catch {}
      throw e;
    }
  }
  // PostgreSQL：与 MySQL 同款多值批量 INSERT（100 行/批，pgRun 转 $n 占位符）
  if (c.type === 'postgres') {
    const BATCH = 100;
    const oneRow = '(' + cols.map(() => '?').join(', ') + ')';
    const head = 'INSERT INTO ' + qtable('postgres', table) + ' (' + cols.map((x) => qid('postgres', x)).join(', ') + ') VALUES ';
    const dataRows = rows.slice(1).map((r) => cols.map((_, j) => (r[j] === '' ? null : r[j])));
    for (let i = 0; i < dataRows.length; i += BATCH) {
      const chunk = dataRows.slice(i, i + BATCH);
      await pgRun(c, head + Array(chunk.length).fill(oneRow).join(', '), [].concat(...chunk));
    }
    return { inserted: dataRows.length };
  }
  // MySQL：多值批量 INSERT（100 行/批，参数化），千行级导入快一个数量级
  const BATCH = 100;
  const oneRow = '(' + cols.map(() => '?').join(', ') + ')';
  const head = 'INSERT INTO ' + qid('mysql', table) + ' (' + cols.map((x) => qid('mysql', x)).join(', ') + ') VALUES ';
  const dataRows = rows.slice(1).map((r) => cols.map((_, j) => (r[j] === '' ? null : r[j])));
  for (let i = 0; i < dataRows.length; i += BATCH) {
    const chunk = dataRows.slice(i, i + BATCH);
    await c.mysql.query(head + Array(chunk.length).fill(oneRow).join(', '), [].concat(...chunk));
  }
  return { inserted: dataRows.length };
}

async function reload(id) {
  const c = typeOf(id);
  if (c.type === 'sqlite') {
    const SQLC = await getSQL();
    const nextDb = new SQLC.Database(fs.readFileSync(c.file));
    try { c.sqlite.close(); } catch {}
    c.sqlite = nextDb;
    const st = statFile(c.file);
    c.mtimeMs = st.mtimeMs;
    c.size = st.size;
  }
  return { reloaded: true };
}

// ---------- IPC 注册 ----------
function registerIpc() {
  const wrap = (fn) => (_e, ...args) => Promise.resolve()
    .then(() => fn(...args))
    .then((v) => ({ ok: true, data: v }))
    .catch((e) => ({ ok: false, error: String((e && e.message) || e) }));

  ipcMain.handle('db:connect', wrap(connect)); // cfg 经主进程，密码不落渲染层
  ipcMain.handle('db:test', wrap(testConnection));
  ipcMain.handle('db:close', wrap(close));
  ipcMain.handle('db:reload', wrap(reload));
  ipcMain.handle('db:encryptSecret', wrap(encryptSecret));
  ipcMain.handle('db:tables', wrap(tables));
  ipcMain.handle('db:columns', wrap(columns));
  ipcMain.handle('db:indexes', wrap(tableIndexes));
  ipcMain.handle('db:select', wrap(selectTable));
  ipcMain.handle('db:query', wrap(query));
  ipcMain.handle('db:updateCell', wrap(updateCell));
  ipcMain.handle('db:deleteRows', wrap(deleteRows));
  ipcMain.handle('db:insertRow', wrap(insertRow));
  ipcMain.handle('db:ddl', wrap(tableDdl));
  ipcMain.handle('db:er', wrap(erSchema));
  ipcMain.handle('db:explain', wrap(explain));
  ipcMain.handle('db:exportCsv', wrap(exportCsv));
  ipcMain.handle('db:exportRows', wrap(exportRows));
  ipcMain.handle('db:importCsv', wrap(importCsv));
}

module.exports={registerIpc,connect,testConnection,close,reload,encryptSecret,decryptSecret,isWriteSql,tables,columns,tableIndexes,selectTable,query,updateCell,deleteRows,insertRow,tableDdl,erSchema,explain,exportCsv,exportRows,importCsv,parsePgTable,qtable,configuration:id=>({...typeOf(id).config}),configurationForProfile:profile=>{const c=[...conns.values()].filter(c=>c.config.id===profile).at(-1);if(!c)throw Error('请先重新连接指定数据库配置');return {...c.config};}};
