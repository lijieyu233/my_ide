const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

function claims(token) {
  try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) || {}; }
  catch { return {}; }
}

function entry(row) {
  const t = row?.tokens || row;
  const fields = ['access_token', 'refresh_token', 'id_token', 'account_id'];
  if (!fields.every(key => typeof t?.[key] === 'string' && t[key].trim() && !t[key].includes('*'))) {
    throw Error('账号缺少完整的 Token 或 account_id');
  }
  const id = claims(t.id_token), access = claims(t.access_token);
  const email = id.email || access['https://api.openai.com/profile']?.email || row.email;
  if (typeof email !== 'string' || !email.trim()) throw Error('账号缺少邮箱');
  const workspace = access['https://api.openai.com/auth']?.chatgpt_account_id;
  if (workspace && workspace !== t.account_id) throw Error('Token 与 account_id 不匹配');
  const key = crypto.createHash('sha256').update(JSON.stringify([email.toLowerCase(), t.account_id])).digest('hex');
  const metadata = {};
  for (const field of ['type', 'expired', 'account_structure', 'group']) {
    if (typeof row[field] === 'string') metadata[field] = row[field];
  }
  return { key, email, metadata, auth: { auth_mode: 'chatgpt', tokens: Object.fromEntries(fields.map(k => [k, t[k]])),
    last_refresh: row.last_refresh || new Date().toISOString() } };
}

function mergeEntry(previous, row) {
  const metadata = { ...previous?.metadata };
  if (previous?.auth.tokens.access_token !== row.auth.tokens.access_token) delete metadata.expired;
  return { ...row, metadata: { ...metadata, ...row.metadata } };
}

function exportRow({ email, auth, metadata = {} }) {
  const access = claims(auth.tokens.access_token);
  const expiry = new Date(Number(access.exp) * 1000);
  return { ...auth.tokens, last_refresh: auth.last_refresh, email, type: metadata.type || 'codex',
    expired: metadata.expired ?? (Number.isFinite(expiry.getTime()) ? expiry.toISOString() : ''),
    account_structure: metadata.account_structure ?? access['https://api.openai.com/auth']?.chatgpt_account_structure ?? '',
    group: metadata.group ?? '' };
}

async function atomic(file, contents) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = file + '.' + crypto.randomUUID() + '.tmp';
  try {
    await fs.writeFile(temp, contents, { mode: 0o600, flag: 'wx' });
    await fs.rename(temp, file);
  } finally { await fs.rm(temp, { force: true }); }
}

function createVault(file, storage) {
  let pending = Promise.resolve(), authChange = Promise.resolve();
  async function records() {
    let bytes;
    try { bytes = await fs.readFile(file()); }
    catch (err) { if (err.code === 'ENOENT') return []; throw err; }
    try { return JSON.parse(storage.decryptString(bytes)); }
    catch { throw Error('无法解密本机账号列表'); }
  }
  function save(entries) {
    const task = pending.then(async () => {
      if (!storage.isEncryptionAvailable() || (process.platform === 'linux' && storage.getSelectedStorageBackend?.() === 'basic_text'))
        throw Error('系统凭据加密不可用');
      const rows = new Map((await records()).map(r => [r.key, r]));
      for (const row of entries) rows.set(row.key, mergeEntry(rows.get(row.key), row));
      await atomic(file(), storage.encryptString(JSON.stringify([...rows.values()])));
    });
    pending = task.catch(() => {});
    return task;
  }
  return {
    save,
    // The native and CLI servers cache credentials separately but use one auth.json.
    withAuthChange(fn) {
      const next = authChange.then(fn);
      authChange = next.catch(() => {});
      return next;
    },
    async rows() { await pending; return records(); },
    async writeExport(destination, rows) {
      const normalize = p => process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p);
      if (normalize(destination) === normalize(file())) throw Error('请选择其他导出文件');
      if (!rows.length) throw Error('没有可导出的账号');
      await atomic(destination, JSON.stringify(rows.map(exportRow), null, 2) + '\n');
      return { count: rows.length };
    },
    async importJson(json) {
      if (typeof json !== 'string') throw Error('账号 JSON 无效');
      let data;
      try { data = JSON.parse(json.trim().replace(/^\uFEFF/, '')); } catch { throw Error('账号 JSON 格式无效'); }
      const rows = Array.isArray(data) ? data : [data];
      if (!rows.length) throw Error('账号列表为空');
      const entries = rows.map((row, i) => {
        try { return entry(row); } catch (err) { throw Error('第 ' + (i + 1) + ' 个账号：' + err.message); }
      });
      await save(entries);
      return new Set(entries.map(r => r.key)).size;
    },
  };
}

module.exports = { entry, mergeEntry, atomic, createVault };
