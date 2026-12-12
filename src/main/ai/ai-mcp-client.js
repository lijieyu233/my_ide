'use strict';

// 零外部依赖 MCP (Model Context Protocol) 客户端管理器：
// 支持 Stdio（换行分隔 JSON-RPC 2.0）与 Streamable HTTP（JSON / SSE）两种传输方式。
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { writeFileAtomic } = require('./ai-checkpoint');

const PROTOCOL_VERSION = '2024-11-05';
const CLIENT_INFO = { name: 'KiraKira', version: '1.0.0' };
const DEFAULT_REQUEST_TIMEOUT_MS = 20000;
const MAX_STDERR_BYTES = 4096;
const MAX_TOOL_LIST_PAGES = 20;

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function normalizeServerConfig(raw, index) {
  if (!isPlainObject(raw)) {
    throw new Error(`第 ${index + 1} 个 MCP 服务器配置必须是对象`);
  }
  const id = String(raw.id || '').trim();
  if (!id || !/^[A-Za-z0-9._-]+$/.test(id)) {
    throw new Error(`MCP 服务器 id 无效（仅允许字母、数字、点、下划线、连字符）: ${id || '(空)'}`);
  }
  const transport = String(raw.transport || '').trim().toLowerCase();
  if (transport !== 'stdio' && transport !== 'http') {
    throw new Error(`MCP 服务器 ${id} 的 transport 仅支持 stdio 或 http`);
  }
  const name = String(raw.name || id).trim() || id;
  const enabled = raw.enabled !== false;

  if (transport === 'stdio') {
    const command = String(raw.command || '').trim();
    if (!command) {
      throw new Error(`Stdio MCP 服务器 ${id} 缺少 command`);
    }
    const args = raw.args === undefined ? [] : raw.args;
    if (!Array.isArray(args) || !args.every((a) => typeof a === 'string')) {
      throw new Error(`Stdio MCP 服务器 ${id} 的 args 必须是字符串数组`);
    }
    const env = raw.env === undefined ? {} : raw.env;
    if (!isPlainObject(env)) {
      throw new Error(`Stdio MCP 服务器 ${id} 的 env 必须是键值对象`);
    }
    const cleanEnv = {};
    for (const [k, v] of Object.entries(env)) {
      cleanEnv[String(k)] = v === undefined || v === null ? '' : String(v);
    }
    return {
      id,
      name,
      transport: 'stdio',
      command,
      args: [...args],
      env: cleanEnv,
      enabled,
    };
  }

  const url = String(raw.url || '').trim();
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error(`HTTP MCP 服务器 ${id} 的 url 格式无效: ${url}`);
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error(`HTTP MCP 服务器 ${id} 的 url 仅支持 http/https`);
  }
  const headers = raw.headers === undefined ? {} : raw.headers;
  if (!isPlainObject(headers)) {
    throw new Error(`HTTP MCP 服务器 ${id} 的 headers 必须是键值对象`);
  }
  const cleanHeaders = {};
  for (const [k, v] of Object.entries(headers)) {
    cleanHeaders[String(k)] = v === undefined || v === null ? '' : String(v);
  }
  return {
    id,
    name,
    transport: 'http',
    url: parsedUrl.toString(),
    headers: cleanHeaders,
    enabled,
  };
}

function validateConfig(cfg) {
  if (!isPlainObject(cfg) || !Array.isArray(cfg.servers)) {
    throw new Error('MCP 配置必须包含 servers 数组');
  }
  const seen = new Set();
  const servers = cfg.servers.map((item, idx) => {
    const normalized = normalizeServerConfig(item, idx);
    if (seen.has(normalized.id)) {
      throw new Error(`存在重复的 MCP 服务器 id: ${normalized.id}`);
    }
    seen.add(normalized.id);
    return normalized;
  });
  let disabledExternalIds = [];
  if (cfg.disabledExternalIds !== undefined) {
    if (!Array.isArray(cfg.disabledExternalIds)) {
      throw new Error('MCP 配置的 disabledExternalIds 必须是字符串数组');
    }
    disabledExternalIds = [...new Set(
      cfg.disabledExternalIds
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )];
  }
  return { servers, disabledExternalIds };
}

function sanitizeExternalId(rawId) {
  const trimmed = String(rawId || '').trim();
  if (!trimmed) return '';
  if (/^[A-Za-z0-9._-]+$/.test(trimmed)) return trimmed;
  return trimmed.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
}

function cleanStringMap(obj) {
  const out = {};
  if (!isPlainObject(obj)) return out;
  for (const [k, v] of Object.entries(obj)) {
    out[String(k)] = v === undefined || v === null ? '' : String(v);
  }
  return out;
}

function normalizeExternalServer(rawId, rawDef, source, sourcePath, disabledSet) {
  if (!isPlainObject(rawDef)) return null;
  const id = sanitizeExternalId(rawId);
  if (!id) return null;
  const name = String(rawDef.name || rawId || id).trim() || id;
  const rawDisabled = rawDef.disabled === true || rawDef.enabled === false;
  const enabled = !rawDisabled && !disabledSet.has(id);

  const rawUrl = rawDef.url || rawDef.serverUrl || rawDef.httpUrl;
  if (rawUrl && typeof rawUrl === 'string' && rawUrl.trim()) {
    let parsedUrl;
    try {
      parsedUrl = new URL(rawUrl.trim());
    } catch {
      return null;
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return null;
    }
    const headers = cleanStringMap(rawDef.headers || rawDef.http_headers);
    return {
      id,
      name,
      transport: 'http',
      url: parsedUrl.toString(),
      headers,
      enabled,
      readonly: true,
      synced: true,
      source,
      sourcePath,
    };
  }

  const command = typeof rawDef.command === 'string' ? rawDef.command.trim() : '';
  if (!command) return null;
  const args = Array.isArray(rawDef.args) ? rawDef.args.map((a) => String(a)) : [];
  const env = cleanStringMap(rawDef.env);
  return {
    id,
    name,
    transport: 'stdio',
    command,
    args,
    env,
    enabled,
    readonly: true,
    synced: true,
    source,
    sourcePath,
  };
}

function stripTomlComment(line) {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inDouble && ch === '\\') {
      escaped = true;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
    } else if (!inDouble && ch === "'") {
      inSingle = !inSingle;
    } else if (!inSingle && !inDouble && ch === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

function parseTomlString(raw) {
  const s = String(raw || '').trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    let out = '';
    for (let i = 1; i < s.length - 1; i++) {
      const ch = s[i];
      if (ch === '\\' && i + 1 < s.length - 1) {
        const next = s[++i];
        if (next === 'n') out += '\n';
        else if (next === 'r') out += '\r';
        else if (next === 't') out += '\t';
        else if (next === '"' || next === '\\') out += next;
        else out += '\\' + next;
      } else {
        out += ch;
      }
    }
    return out;
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1);
  }
  return s;
}

function splitTomlTopLevel(text, delimiter = ',') {
  const items = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let bracketDepth = 0;
  let braceDepth = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (inDouble && ch === '\\') {
      current += ch;
      escaped = true;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      current += ch;
    } else if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      current += ch;
    } else if (!inSingle && !inDouble) {
      if (ch === '[') bracketDepth++;
      else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
      else if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);

      if (ch === delimiter && bracketDepth === 0 && braceDepth === 0) {
        items.push(current);
        current = '';
        continue;
      }
      current += ch;
    } else {
      current += ch;
    }
  }
  if (current.trim()) items.push(current);
  return items;
}

function parseTomlValue(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s === 'true') return true;
  if (s === 'false') return false;
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return parseTomlString(s);
  }
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitTomlTopLevel(inner, ',')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => parseTomlValue(part));
  }
  if (s.startsWith('{') && s.endsWith('}')) {
    const inner = s.slice(1, -1).trim();
    const obj = {};
    if (!inner) return obj;
    for (const pair of splitTomlTopLevel(inner, ',')) {
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const k = parseTomlString(pair.slice(0, eq).trim());
      const v = parseTomlValue(pair.slice(eq + 1).trim());
      if (k) obj[k] = v;
    }
    return obj;
  }
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  return s;
}

function parseTomlSectionSegments(headerInner) {
  return splitTomlTopLevel(headerInner, '.')
    .map((seg) => parseTomlString(seg.trim()))
    .filter(Boolean);
}

function countUnquotedBracketDelta(text) {
  let delta = 0;
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inDouble && ch === '\\') {
      escaped = true;
      continue;
    }
    if (!inSingle && ch === '"') inDouble = !inDouble;
    else if (!inDouble && ch === "'") inSingle = !inSingle;
    else if (!inSingle && !inDouble) {
      if (ch === '[') delta++;
      else if (ch === ']') delta--;
    }
  }
  return delta;
}

function parseCodexMcpToml(tomlText) {
  const servers = {};
  const lines = String(tomlText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  let currentServerId = null;
  let currentSubtable = null; // null | 'env' | 'headers'

  for (let i = 0; i < lines.length; i++) {
    const cleaned = stripTomlComment(lines[i]).trim();
    if (!cleaned) continue;

    if (cleaned.startsWith('[')) {
      if (cleaned.startsWith('[[') || !cleaned.endsWith(']')) {
        currentServerId = null;
        currentSubtable = null;
        continue;
      }
      const segs = parseTomlSectionSegments(cleaned.slice(1, -1));
      if (segs.length >= 2 && segs[0] === 'mcp_servers') {
        currentServerId = segs[1];
        if (!servers[currentServerId]) servers[currentServerId] = {};
        if (segs.length === 2) {
          currentSubtable = null;
        } else if (segs.length === 3 && segs[2] === 'env') {
          currentSubtable = 'env';
          if (!isPlainObject(servers[currentServerId].env)) servers[currentServerId].env = {};
        } else if (segs.length === 3 && (segs[2] === 'headers' || segs[2] === 'http_headers')) {
          currentSubtable = 'headers';
          if (!isPlainObject(servers[currentServerId].headers)) servers[currentServerId].headers = {};
        } else {
          // 忽略未知深层子表，避免污染主配置
          currentServerId = null;
          currentSubtable = null;
        }
      } else {
        currentServerId = null;
        currentSubtable = null;
      }
      continue;
    }

    if (!currentServerId) continue;
    const eqIdx = cleaned.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = parseTomlString(cleaned.slice(0, eqIdx).trim());
    if (!key) continue;
    let rawVal = cleaned.slice(eqIdx + 1).trim();

    // 兼容多行数组配置（如 args = [\n  "-y",\n  "pkg"\n]）
    if (rawVal.startsWith('[')) {
      let balance = countUnquotedBracketDelta(rawVal);
      while (balance > 0 && i + 1 < lines.length) {
        i++;
        const nextPart = stripTomlComment(lines[i]).trim();
        if (!nextPart) continue;
        rawVal += ' ' + nextPart;
        balance += countUnquotedBracketDelta(nextPart);
      }
    }

    const val = parseTomlValue(rawVal);
    const target = servers[currentServerId];
    if (currentSubtable === 'env') {
      target.env[key] = val === undefined || val === null ? '' : String(val);
    } else if (currentSubtable === 'headers') {
      target.headers[key] = val === undefined || val === null ? '' : String(val);
    } else if (key === 'http_headers' && isPlainObject(val)) {
      target.headers = { ...(target.headers || {}), ...val };
    } else {
      target[key] = val;
    }
  }

  return servers;
}

function sameCanonicalPath(a, b) {
  if (!a || !b) return false;
  const resolveOne = (p) => {
    let r = path.resolve(p);
    try { r = fs.realpathSync(r); } catch {}
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  return resolveOne(a) === resolveOne(b);
}

function parseExternalMcpSource(sourceEntry, { projectRoot, disabledSet }) {
  const filePath = sourceEntry && sourceEntry.path ? path.resolve(sourceEntry.path) : '';
  const source = (sourceEntry && sourceEntry.source) || 'external';
  if (!filePath || !fs.existsSync(filePath)) return [];

  let rawText;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return [];
    rawText = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    return [];
  }

  const format = (sourceEntry.format || (filePath.toLowerCase().endsWith('.toml') ? 'toml' : 'json')).toLowerCase();
  const collected = new Map();

  try {
    if (format === 'toml') {
      const map = parseCodexMcpToml(rawText);
      for (const [id, def] of Object.entries(map)) {
        const norm = normalizeExternalServer(id, def, source, filePath, disabledSet);
        if (norm) collected.set(norm.id, norm);
      }
    } else {
      const parsed = JSON.parse(rawText);
      if (isPlainObject(parsed) && isPlainObject(parsed.mcpServers)) {
        for (const [id, def] of Object.entries(parsed.mcpServers)) {
          const norm = normalizeExternalServer(id, def, source, filePath, disabledSet);
          if (norm) collected.set(norm.id, norm);
        }
      }
      // 兼容 ~/.claude.json 中按项目路径分组的 projects[projectRoot].mcpServers
      if (source === 'claude' && projectRoot && isPlainObject(parsed) && isPlainObject(parsed.projects)) {
        for (const [projKey, projVal] of Object.entries(parsed.projects)) {
          if (!isPlainObject(projVal) || !isPlainObject(projVal.mcpServers)) continue;
          if (!sameCanonicalPath(projKey, projectRoot)) continue;
          for (const [id, def] of Object.entries(projVal.mcpServers)) {
            const norm = normalizeExternalServer(id, def, source, filePath, disabledSet);
            if (norm) collected.set(norm.id, norm);
          }
        }
      }
    }
  } catch {
    // 外部生态配置文件损坏时容错跳过，绝不阻塞主进程
    return [];
  }

  return Array.from(collected.values());
}

function getDefaultExternalMcpSources() {
  const home = os.homedir();
  return [
    { path: path.join(home, '.gemini', 'antigravity', 'mcp_config.json'), format: 'json', source: 'antigravity' },
    { path: path.join(home, '.claude.json'), format: 'json', source: 'claude' },
    { path: path.join(home, '.codex', 'config.toml'), format: 'toml', source: 'codex' },
  ];
}

function appendRingText(prev, chunk, maxBytes) {
  const combined = Buffer.concat([
    Buffer.from(prev, 'utf8'),
    Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'),
  ]);
  if (combined.length <= maxBytes) return combined.toString('utf8');
  return combined.subarray(combined.length - maxBytes).toString('utf8');
}

function parseSseJsonRpcMessages(sseText) {
  const messages = [];
  const normalized = String(sseText || '').replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  for (const block of blocks) {
    if (!block.trim()) continue;
    const dataLines = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).replace(/^ /, ''));
      }
    }
    if (!dataLines.length) continue;
    const payload = dataLines.join('\n').trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      messages.push(JSON.parse(payload));
    } catch {
      // 忽略非 JSON 事件帧
    }
  }
  return messages;
}

function formatMcpContent(rawResult) {
  if (!rawResult) return '';
  if (typeof rawResult === 'string') return rawResult;
  if (Array.isArray(rawResult.content)) {
    const parts = rawResult.content.map((item) => {
      if (!item || typeof item !== 'object') return String(item ?? '');
      if (item.type === 'text' && typeof item.text === 'string') return item.text;
      if (item.type === 'image') {
        return `[image: ${item.mimeType || 'unknown'}${item.data ? `, ${item.data.length} bytes base64` : ''}]`;
      }
      if (item.type === 'audio') {
        return `[audio: ${item.mimeType || 'unknown'}]`;
      }
      if (item.type === 'resource' && item.resource) {
        if (typeof item.resource.text === 'string') return item.resource.text;
        if (item.resource.uri) return `[resource: ${item.resource.uri}]`;
      }
      return JSON.stringify(item);
    });
    return parts.filter(Boolean).join('\n');
  }
  if (typeof rawResult.text === 'string') return rawResult.text;
  try {
    return JSON.stringify(rawResult, null, 2);
  } catch {
    return String(rawResult);
  }
}

class StdioMcpTransport {
  constructor(serverCfg, { requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, onUnexpectedClose } = {}) {
    this.config = serverCfg;
    this.requestTimeoutMs = requestTimeoutMs;
    this.onUnexpectedClose = onUnexpectedClose;
    this.proc = null;
    this.nextId = 1;
    this.pending = new Map();
    this.stdoutBuffer = '';
    this.stderrLog = '';
    this.closing = false;
    this.closed = false;
    this.closeReason = null;
  }

  start() {
    const mergedEnv = { ...process.env, ...(this.config.env || {}) };
    this.proc = spawn(this.config.command, this.config.args || [], {
      env: mergedEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    if (this.proc.stdin) {
      this.proc.stdin.on('error', () => {});
    }
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => this._onStdoutData(chunk));
    this.proc.stderr.on('data', (chunk) => {
      this.stderrLog = appendRingText(this.stderrLog, chunk, MAX_STDERR_BYTES);
    });

    this.proc.on('error', (err) => {
      this._handleExit(`进程启动或通信失败: ${err.message}`);
    });
    this.proc.on('exit', (code, signal) => {
      const detail = signal ? `信号 ${signal}` : `退出码 ${code}`;
      const suffix = this.stderrLog.trim() ? ` | stderr: ${this.stderrLog.trim().slice(-300)}` : '';
      this._handleExit(`MCP 子进程意外退出 (${detail})${suffix}`);
    });
  }

  _onStdoutData(chunk) {
    this.stdoutBuffer += chunk;
    let nlIndex;
    while ((nlIndex = this.stdoutBuffer.indexOf('\n')) !== -1) {
      const rawLine = this.stdoutBuffer.slice(0, nlIndex).replace(/\r$/, '');
      this.stdoutBuffer = this.stdoutBuffer.slice(nlIndex + 1);
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (msg && Object.prototype.hasOwnProperty.call(msg, 'id') && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          const err = new Error(msg.error.message || `JSON-RPC 错误 (${msg.error.code})`);
          err.code = msg.error.code;
          err.data = msg.error.data;
          entry.reject(err);
        } else {
          entry.resolve(msg.result);
        }
      }
    }
  }

  _handleExit(reason) {
    if (this.closed) return;
    this.closed = true;
    this.closeReason = reason;
    const err = new Error(reason);
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
    if (!this.closing && typeof this.onUnexpectedClose === 'function') {
      this.onUnexpectedClose(reason);
    }
  }

  request(method, params = {}, timeoutMs = this.requestTimeoutMs) {
    if (!this.proc || this.closed || !this.proc.stdin || this.proc.stdin.destroyed) {
      return Promise.reject(new Error(this.closeReason || `MCP 服务器 ${this.config.id} 未连接`));
    }
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new Error(`MCP 请求 ${method} 超时 (${timeoutMs}ms)`));
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.proc.stdin.write(payload, 'utf8', (err) => {
          if (err && this.pending.has(id)) {
            this.pending.delete(id);
            clearTimeout(timer);
            reject(err);
          }
        });
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  notify(method, params = {}) {
    if (!this.proc || this.closed || !this.proc.stdin || this.proc.stdin.destroyed) {
      return Promise.resolve();
    }
    const payload = JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n';
    return new Promise((resolve) => {
      try {
        this.proc.stdin.write(payload, 'utf8', () => resolve());
      } catch {
        resolve();
      }
    });
  }

  async close() {
    if (this.closing) return;
    this.closing = true;
    const proc = this.proc;
    this._handleExit('连接已主动断开');
    if (!proc) return;

    await new Promise((resolve) => {
      if (proc.exitCode !== null || proc.signalCode !== null || proc.killed) {
        resolve();
        return;
      }
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        resolve();
      };
      proc.once('exit', done);
      proc.once('close', done);
      try { proc.stdin.end(); } catch {}
      try { proc.kill(); } catch {}
      const killTimer = setTimeout(() => {
        try { proc.kill('SIGKILL'); } catch {}
        done();
      }, 1500);
      if (typeof killTimer.unref === 'function') killTimer.unref();
    });
  }
}

class HttpMcpTransport {
  constructor(serverCfg, { fetcher, requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS } = {}) {
    this.config = serverCfg;
    this.fetcher = fetcher || globalThis.fetch;
    this.requestTimeoutMs = requestTimeoutMs;
    this.nextId = 1;
    this.sessionId = null;
    this.closed = false;
  }

  _buildHeaders() {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(this.config.headers || {}),
    };
    if (this.sessionId) {
      headers['Mcp-Session-Id'] = this.sessionId;
    }
    return headers;
  }

  async _postJsonRpc(body, { isNotification = false, timeoutMs = this.requestTimeoutMs } = {}) {
    if (this.closed) {
      throw new Error(`MCP 服务器 ${this.config.id} 已断开`);
    }
    if (typeof this.fetcher !== 'function') {
      throw new Error('当前环境缺少可用的 fetch 实现');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    let res;
    try {
      res = await this.fetcher(this.config.url, {
        method: 'POST',
        headers: this._buildHeaders(),
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error(`MCP HTTP 请求 ${body.method} 超时 (${timeoutMs}ms)`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }

    const sid = res.headers && typeof res.headers.get === 'function'
      ? res.headers.get('mcp-session-id')
      : null;
    if (sid) this.sessionId = sid;

    if (isNotification && (res.status === 202 || res.status === 204)) {
      return null;
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`MCP HTTP 错误 ${res.status}: ${errText.slice(0, 200)}`);
    }

    const contentType = (
      res.headers && typeof res.headers.get === 'function'
        ? res.headers.get('content-type') || ''
        : ''
    ).toLowerCase();
    const rawText = await res.text();
    if (isNotification && !rawText.trim()) return null;

    let responseMsg = null;
    if (contentType.includes('text/event-stream')) {
      const events = parseSseJsonRpcMessages(rawText);
      responseMsg = events.find((m) => m && m.id === body.id)
        || events.find((m) => m && (Object.prototype.hasOwnProperty.call(m, 'result') || m.error))
        || null;
      if (!responseMsg && !isNotification) {
        throw new Error('MCP SSE 响应中未找到有效的 JSON-RPC 消息');
      }
    } else {
      try {
        responseMsg = JSON.parse(rawText);
      } catch {
        if (isNotification) return null;
        throw new Error(`MCP HTTP 返回了非 JSON 响应: ${rawText.slice(0, 120)}`);
      }
    }

    if (responseMsg && responseMsg.error) {
      const err = new Error(responseMsg.error.message || `JSON-RPC 错误 (${responseMsg.error.code})`);
      err.code = responseMsg.error.code;
      err.data = responseMsg.error.data;
      throw err;
    }
    return responseMsg ? responseMsg.result : null;
  }

  request(method, params = {}, timeoutMs = this.requestTimeoutMs) {
    const id = this.nextId++;
    return this._postJsonRpc(
      { jsonrpc: '2.0', id, method, params },
      { isNotification: false, timeoutMs }
    );
  }

  async notify(method, params = {}) {
    try {
      await this._postJsonRpc(
        { jsonrpc: '2.0', method, params },
        { isNotification: true }
      );
    } catch {
      // 部分简化 HTTP MCP 实现不响应通知端点，忽略通知侧非致命错误
    }
  }

  async close() {
    this.closed = true;
    this.sessionId = null;
  }
}

function createMcpManager({
  configPath,
  fetcher,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  externalSources,
  disableExternalSync = false,
} = {}) {
  const cfgPath = path.resolve(
    configPath || path.join(os.homedir(), '.myide', 'ai-mcp.json')
  );
  // serverId -> { config, transport, status, tools, serverInfo, lastError, connectedAt }
  const connections = new Map();

  function readLocalConfig() {
    if (!fs.existsSync(cfgPath)) return { servers: [], disabledExternalIds: [] };
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    return validateConfig(raw);
  }

  function discoverExternalServers(projectRoot, disabledExternalIds = []) {
    if (disableExternalSync === true) return [];
    const disabledSet = new Set(disabledExternalIds);
    const sources = Array.isArray(externalSources)
      ? externalSources.slice()
      : getDefaultExternalMcpSources();

    if (projectRoot && typeof projectRoot === 'string') {
      const projMcpPath = path.join(path.resolve(projectRoot), '.mcp.json');
      const alreadyListed = sources.some((s) => s && s.path && sameCanonicalPath(s.path, projMcpPath));
      if (!alreadyListed) {
        sources.push({ path: projMcpPath, format: 'json', source: 'project' });
      }
    }

    const byId = new Map();
    for (const src of sources) {
      const items = parseExternalMcpSource(src, { projectRoot, disabledSet });
      for (const item of items) {
        byId.set(item.id, item);
      }
    }
    return Array.from(byId.values());
  }

  function getConfig(projectRoot) {
    const local = readLocalConfig();
    const localIds = new Set(local.servers.map((s) => s.id));
    const syncedServers = discoverExternalServers(projectRoot, local.disabledExternalIds)
      .filter((s) => !localIds.has(s.id));
    return {
      servers: local.servers,
      syncedServers,
      disabledExternalIds: local.disabledExternalIds,
    };
  }

  function saveConfig(cfg, projectRoot) {
    let existingDisabled = [];
    if (!cfg || cfg.disabledExternalIds === undefined) {
      try {
        existingDisabled = readLocalConfig().disabledExternalIds;
      } catch {
        existingDisabled = [];
      }
    }
    const payload = isPlainObject(cfg) && cfg.disabledExternalIds === undefined
      ? { ...cfg, disabledExternalIds: existingDisabled }
      : cfg;
    const validated = validateConfig(payload);
    writeFileAtomic(cfgPath, JSON.stringify(validated, null, 2));
    return getConfig(projectRoot);
  }

  function setExternalEnabled(id, enabled) {
    const cleanId = String(id || '').trim();
    if (!cleanId) {
      return { ok: false, error: 'MCP 服务器 id 不能为空' };
    }
    let local;
    try {
      local = readLocalConfig();
    } catch {
      local = { servers: [], disabledExternalIds: [] };
    }
    const set = new Set(local.disabledExternalIds);
    const nextEnabled = Boolean(enabled);
    if (nextEnabled) set.delete(cleanId);
    else set.add(cleanId);
    const nextDisabled = Array.from(set);
    const nextCfg = validateConfig({
      servers: local.servers,
      disabledExternalIds: nextDisabled,
    });
    writeFileAtomic(cfgPath, JSON.stringify(nextCfg, null, 2));
    return {
      ok: true,
      id: cleanId,
      enabled: nextEnabled,
      disabledExternalIds: nextCfg.disabledExternalIds,
    };
  }

  function getMergedServers(projectRoot) {
    const cfg = getConfig(projectRoot);
    const locals = cfg.servers.map((s) => ({
      ...s,
      source: 'myide',
      readonly: false,
      synced: false,
    }));
    return [...locals, ...cfg.syncedServers];
  }

  async function fetchAllTools(transport) {
    const allTools = [];
    let cursor = undefined;
    for (let page = 0; page < MAX_TOOL_LIST_PAGES; page++) {
      const params = cursor ? { cursor } : {};
      const res = await transport.request('tools/list', params);
      if (res && Array.isArray(res.tools)) {
        for (const t of res.tools) {
          if (t && typeof t.name === 'string') {
            allTools.push({
              name: t.name,
              description: typeof t.description === 'string' ? t.description : '',
              inputSchema: isPlainObject(t.inputSchema)
                ? t.inputSchema
                : { type: 'object', properties: {} },
            });
          }
        }
      }
      if (!res || !res.nextCursor) break;
      cursor = res.nextCursor;
    }
    return allTools;
  }

  async function disconnectServer(id) {
    const state = connections.get(id);
    if (!state) return { ok: true, serverId: id, status: 'disconnected' };
    const transport = state.transport;
    state.transport = null;
    state.status = 'disconnected';
    state.tools = [];
    if (transport) {
      await transport.close();
    }
    return { ok: true, serverId: id, status: 'disconnected' };
  }

  async function connectServer(id, projectRoot) {
    let allServers = [];
    try {
      allServers = getMergedServers(projectRoot);
    } catch (err) {
      return { ok: false, serverId: id, error: err && err.message ? err.message : String(err) };
    }
    const serverCfg = allServers.find((s) => s.id === id);
    if (!serverCfg) {
      return { ok: false, serverId: id, error: `未找到 MCP 服务器配置: ${id}` };
    }

    await disconnectServer(id);

    const state = {
      config: serverCfg,
      transport: null,
      status: 'connecting',
      tools: [],
      serverInfo: null,
      lastError: null,
      connectedAt: null,
    };
    connections.set(id, state);

    let transport;
    try {
      if (serverCfg.transport === 'stdio') {
        transport = new StdioMcpTransport(serverCfg, {
          requestTimeoutMs,
          onUnexpectedClose: (reason) => {
            if (connections.get(id) === state) {
              state.status = 'error';
              state.lastError = reason;
              state.tools = [];
              state.transport = null;
            }
          },
        });
        transport.start();
      } else {
        transport = new HttpMcpTransport(serverCfg, { fetcher, requestTimeoutMs });
      }
      state.transport = transport;

      const initResult = await transport.request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: CLIENT_INFO,
      });
      await transport.notify('notifications/initialized', {});
      const tools = await fetchAllTools(transport);

      state.status = 'connected';
      state.serverInfo = initResult && initResult.serverInfo ? initResult.serverInfo : null;
      state.tools = tools;
      state.lastError = null;
      state.connectedAt = Date.now();

      return {
        ok: true,
        serverId: id,
        status: 'connected',
        serverInfo: state.serverInfo,
        toolsCount: tools.length,
        tools: tools.map((t) => ({
          serverId: id,
          serverName: serverCfg.name,
          originalName: t.name,
          toolName: `mcp__${id}__${t.name}`,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
      };
    } catch (err) {
      state.status = 'error';
      state.lastError = err && err.message ? err.message : String(err);
      state.tools = [];
      state.transport = null;
      if (transport) {
        try { await transport.close(); } catch {}
      }
      return { ok: false, serverId: id, status: 'error', error: state.lastError };
    }
  }

  async function connectEnabledServers(projectRoot) {
    const allServers = getMergedServers(projectRoot);
    const targets = allServers.filter((s) => s.enabled !== false);
    const results = await Promise.all(targets.map((s) => connectServer(s.id, projectRoot)));
    return results;
  }

  function listAllTools() {
    const list = [];
    for (const [serverId, state] of connections.entries()) {
      if (state.status !== 'connected') continue;
      for (const t of state.tools) {
        list.push({
          serverId,
          serverName: state.config.name,
          originalName: t.name,
          toolName: `mcp__${serverId}__${t.name}`,
          description: t.description,
          inputSchema: t.inputSchema,
        });
      }
    }
    return list;
  }

  function resolveToolTarget(fullToolNameOrServerId, nameOrArgs, maybeArgs) {
    if (typeof nameOrArgs === 'string') {
      return {
        serverId: fullToolNameOrServerId,
        originalName: nameOrArgs,
        args: isPlainObject(maybeArgs) ? maybeArgs : {},
      };
    }

    const fullName = String(fullToolNameOrServerId || '');
    const args = isPlainObject(nameOrArgs) ? nameOrArgs : {};
    if (!fullName.startsWith('mcp__')) {
      throw new Error(`无效的 MCP 工具名: ${fullName}`);
    }

    // 优先用已知服务器 ID 前缀精确匹配，避免 serverId 自身含下划线时切分歧义。
    const rest = fullName.slice('mcp__'.length);
    for (const serverId of connections.keys()) {
      const prefix = serverId + '__';
      if (rest.startsWith(prefix) && rest.length > prefix.length) {
        return { serverId, originalName: rest.slice(prefix.length), args };
      }
    }
    const splitIdx = rest.indexOf('__');
    if (splitIdx <= 0 || splitIdx + 2 >= rest.length) {
      throw new Error(`无法解析 MCP 工具名: ${fullName}`);
    }
    return {
      serverId: rest.slice(0, splitIdx),
      originalName: rest.slice(splitIdx + 2),
      args,
    };
  }

  async function callTool(fullToolNameOrServerId, nameOrArgs, maybeArgs) {
    let target;
    try {
      target = resolveToolTarget(fullToolNameOrServerId, nameOrArgs, maybeArgs);
    } catch (err) {
      return { ok: false, text: err.message, raw: null, isError: true, error: err.message };
    }

    const state = connections.get(target.serverId);
    if (!state || state.status !== 'connected' || !state.transport) {
      const message = `MCP 服务器 ${target.serverId} 未连接`;
      return { ok: false, text: message, raw: null, isError: true, error: message };
    }

    try {
      const raw = await state.transport.request('tools/call', {
        name: target.originalName,
        arguments: target.args,
      });
      const isError = Boolean(raw && raw.isError);
      const text = formatMcpContent(raw);
      return { ok: !isError, text, raw, isError };
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      return { ok: false, text: message, raw: null, isError: true, error: message };
    }
  }

  function getStatus(projectRoot) {
    let configured = [];
    try {
      configured = getMergedServers(projectRoot);
    } catch {
      configured = [];
    }
    const map = new Map();
    for (const s of configured) {
      const conn = connections.get(s.id);
      map.set(s.id, {
        id: s.id,
        name: s.name,
        transport: s.transport,
        enabled: s.enabled !== false,
        source: s.source || 'myide',
        readonly: Boolean(s.readonly),
        synced: Boolean(s.synced),
        status: conn ? conn.status : 'disconnected',
        toolsCount: conn && conn.status === 'connected' ? conn.tools.length : 0,
        lastError: conn ? conn.lastError : null,
        serverInfo: conn ? conn.serverInfo : null,
      });
    }
    for (const [id, conn] of connections.entries()) {
      if (!map.has(id)) {
        map.set(id, {
          id,
          name: conn.config.name,
          transport: conn.config.transport,
          enabled: conn.config.enabled !== false,
          source: conn.config.source || 'myide',
          readonly: Boolean(conn.config.readonly),
          synced: Boolean(conn.config.synced),
          status: conn.status,
          toolsCount: conn.status === 'connected' ? conn.tools.length : 0,
          lastError: conn.lastError,
          serverInfo: conn.serverInfo,
        });
      }
    }
    return Array.from(map.values());
  }

  async function disposeAll() {
    const ids = Array.from(connections.keys());
    await Promise.all(ids.map((id) => disconnectServer(id)));
    connections.clear();
  }

  return {
    configPath: cfgPath,
    getConfig,
    saveConfig,
    setExternalEnabled,
    connectServer,
    disconnectServer,
    connectEnabledServers,
    listAllTools,
    callTool,
    getStatus,
    disposeAll,
  };
}

module.exports = {
  createMcpManager,
  validateConfig,
  parseSseJsonRpcMessages,
  formatMcpContent,
  parseCodexMcpToml,
};
