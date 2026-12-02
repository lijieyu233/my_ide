'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsPromises = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');
const { TextDecoder } = require('node:util');
const { spawnAgy } = require('./agy-runtime');
const antigravityPermissions = require('./antigravity-permissions');

const DAEMON_VERSION = 1;
const MAX_CONTROL_BYTES = 4 * 1024 * 1024;
const MAX_FRAME_BYTES = 32 * 1024 * 1024;
const MAX_TURN_UPDATES_BYTES = 16 * 1024 * 1024;
const MAX_COMPLETED_TURNS = 64;
const COMPLETED_TTL_MS = 30 * 60 * 1000;

function compactUpdateForTurnBuffer(update) {
  if (!update || typeof update !== 'object') return update;
  if (update.sessionUpdate !== 'tool_call' && update.sessionUpdate !== 'tool_call_update') return update;
  const out = { ...update };
  for (const field of ['rawInput', 'rawOutput']) {
    if (out[field] === undefined || out[field] === null) continue;
    const val = out[field];
    const encoded = typeof val === 'string' ? val : JSON.stringify(val);
    if (typeof encoded === 'string') {
      const bytes = Buffer.byteLength(encoded);
      if (bytes > 4096) {
        out[field] = typeof val === 'string' ? val.slice(0, 2048) + '…' : { _truncated: true, bytes };
      }
    }
  }
  if (Array.isArray(out.content)) {
    out.content = out.content.map(block => {
      if (!block || typeof block !== 'object') return block;
      if (block.type === 'diff' && (String(block.oldText || '').length + String(block.newText || '').length) > 2048) {
        return { type: 'diff', path: block.path, truncated: true };
      }
      if (block.type === 'text' && typeof block.text === 'string' && block.text.length > 2048) {
        return { ...block, text: block.text.slice(0, 2048) + '…', truncated: true };
      }
      return block;
    });
  }
  return out;
}

function normRoot(value) {
  let resolved = path.normalize(String(value || '')).replace(/^\\\\\?\\/, '');
  try { resolved = (fs.realpathSync.native || fs.realpathSync)(resolved); } catch {}
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function sameToken(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function writeJsonLine(stream, value) {
  if (!stream || stream.destroyed || stream.writableEnded) return false;
  try {
    stream.write(JSON.stringify(value) + '\n');
    return true;
  } catch {
    return false;
  }
}

function hasAutoAllowOperation(toolCall) {
  if (!toolCall || typeof toolCall !== 'object') return false;
  const input = toolCall.rawInput;
  const target = input && ['path', 'file_path', 'filePath', 'url'].some(k => typeof input[k] === 'string' && input[k].trim());
  const commandFields = ['command', 'cmd', 'script'];
  if (toolCall.kind === 'execute') commandFields.push('CommandLine');
  const hasInputOp = input && typeof input === 'object' && (
    commandFields.some(k => typeof input[k] === 'string' && input[k].trim()) ||
    target && (['patch', 'diff', 'content'].some(k => typeof input[k] === 'string') || ['read', 'search', 'fetch'].includes(toolCall.kind))
  );
  if (hasInputOp) return true;
  return Array.isArray(toolCall.content) && toolCall.content.some(block =>
    block?.type === 'diff' && typeof block.path === 'string' && (typeof block.newText === 'string' || typeof block.oldText === 'string'));
}

function stopChildProcess(child) {
  if (!child?.pid && child?.exitCode != null) return Promise.resolve();
  if (!child || child.exitCode != null || child.signalCode != null) return Promise.resolve();
  return new Promise(resolve => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(force);
      try { child.off?.('close', done); } catch {}
      resolve();
    };
    const timer = setTimeout(done, 3000);
    try { child.once?.('close', done); } catch { done(); return; }
    try { child.stdin?.end?.(); } catch {}
    const force = setTimeout(() => {
      try { child.kill?.(); } catch { done(); }
    }, 300);
  });
}

async function createDaemonServer({
  stateDir,
  spawnAgyImpl = spawnAgy,
  permissionsImpl = antigravityPermissions,
  onShutdown,
} = {}) {
  if (!stateDir || typeof stateDir !== 'string') throw new TypeError('stateDir is required');
  await fsPromises.mkdir(stateDir, { recursive: true });
  const tokenFile = path.join(stateDir, 'capability');
  const hostFile = path.join(stateDir, 'host.json');
  const token = crypto.randomBytes(32).toString('hex');
  await fsPromises.writeFile(tokenFile, token, { mode: 0o600 });

  const workers = new Map();
  let nextDaemonId = 1;
  let shuttingDown = false;
  const startedAt = Date.now();

  function pruneCompleted(worker) {
    const now = Date.now();
    for (const [id, item] of worker.completedTurns) {
      if (now - item.finishedAt > COMPLETED_TTL_MS || worker.completedTurns.size > MAX_COMPLETED_TURNS) {
        worker.completedTurns.delete(id);
      }
    }
  }

  function snapshotActive(turn) {
    return {
      sessionId: turn.sessionId,
      startedAt: turn.startedAt,
      updates: turn.updates.slice(),
      outputTruncated: turn.outputTruncated,
    };
  }

  function snapshotCompleted(turn) {
    return {
      sessionId: turn.sessionId,
      result: turn.result,
      error: turn.error,
      updates: turn.updates.slice(),
      outputTruncated: turn.outputTruncated,
      startedAt: turn.startedAt,
      finishedAt: turn.finishedAt,
    };
  }

  function cleanupWorker(worker, causeMessage = 'Antigravity 工作进程已退出') {
    if (worker.closed) return;
    worker.closed = true;
    if (workers.get(worker.root) === worker) workers.delete(worker.root);
    if (worker.initReject) {
      worker.initReject(Object.assign(new Error(causeMessage), { code: 'AGY_DISCONNECTED' }));
      worker.initResolve = null;
      worker.initReject = null;
    }
    for (const [daemonId, entry] of worker.pendingDaemon) {
      worker.pendingDaemon.delete(daemonId);
      if (entry.method === 'session/prompt' && entry.sessionId) {
        const turn = worker.activeTurns.get(entry.sessionId);
        worker.activeTurns.delete(entry.sessionId);
        if (worker.client !== entry.clientSocket) {
          worker.completedTurns.set(entry.sessionId, {
            sessionId: entry.sessionId,
            result: null,
            error: { code: -32000, message: causeMessage },
            updates: turn?.updates || [],
            outputTruncated: !!turn?.outputTruncated,
            startedAt: turn?.startedAt || 0,
            finishedAt: Date.now(),
          });
        }
      }
    }
    worker.activeTurns.clear();
    worker.pendingInbound.clear();
    if (worker.client && !worker.client.destroyed) {
      try { worker.client.destroy(); } catch {}
      worker.client = null;
    }
  }

  async function closeWorker(worker) {
    const child = worker.child;
    cleanupWorker(worker, 'Antigravity 工作进程已关闭');
    await stopChildProcess(child);
  }

  function createWorker(params) {
    const root = normRoot(params.cwd);
    const meta = {
      executablePath: params.executablePath,
      cwd: params.cwd,
      env: params.env || process.env,
      permissionMode: params.permissionMode || permissionsImpl.defaultMode,
      skipPermissions: params.skipPermissions === true,
      proxyUrl: params.proxyUrl || '',
      workerMode: params.workerMode === true,
      protectedFiles: Array.isArray(params.protectedFiles) ? params.protectedFiles.slice() : [],
    };
    const child = spawnAgyImpl({
      executablePath: meta.executablePath,
      cwd: meta.cwd,
      env: meta.env,
      processPerSession: meta.workerMode,
      permissionMode: meta.permissionMode,
      skipPermissions: meta.skipPermissions,
    });

    const worker = {
      root,
      cwd: meta.cwd,
      meta,
      workerMode: meta.workerMode,
      child,
      client: null,
      closed: false,
      initResult: null,
      initPromise: null,
      initResolve: null,
      initReject: null,
      pendingDaemon: new Map(),
      activeTurns: new Map(),
      completedTurns: new Map(),
      pendingInbound: new Map(),
      toolsBySession: new Map(),
      decoder: new TextDecoder('utf-8', { fatal: true }),
      fragments: [],
      frameBytes: 0,
    };

    worker.initPromise = new Promise((resolve, reject) => {
      worker.initResolve = resolve;
      worker.initReject = reject;
    });

    const initId = 'daemon-init-1';
    const onStdout = chunk => {
      if (worker.closed) return;
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      let offset = 0;
      while (offset < buffer.length && !worker.closed) {
        const nl = buffer.indexOf(10, offset);
        const end = nl < 0 ? buffer.length : nl;
        const fragment = buffer.subarray(offset, end);
        worker.frameBytes += fragment.length;
        if (worker.frameBytes > MAX_FRAME_BYTES) {
          void closeWorker(worker);
          return;
        }
        try {
          const text = worker.decoder.decode(fragment, { stream: true });
          if (text) worker.fragments.push(text);
          if (nl < 0) {
            if (worker.fragments.length > 65536) worker.fragments = [worker.fragments.join('')];
            return;
          }
          const tail = worker.decoder.decode();
          if (tail) worker.fragments.push(tail);
        } catch {
          void closeWorker(worker);
          return;
        }
        const line = worker.fragments.join('');
        worker.fragments = [];
        worker.frameBytes = 0;
        offset = nl + 1;
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { void closeWorker(worker); return; }
        handleAgyMessage(worker, msg);
      }
    };

    function handleAgyMessage(w, msg) {
      if (!msg || typeof msg !== 'object') return;
      // Init response
      if (!msg.method && msg.id === initId) {
        const resolve = w.initResolve, reject = w.initReject;
        w.initResolve = null; w.initReject = null;
        if (msg.error) {
          reject?.(Object.assign(new Error(msg.error.message || 'Antigravity 初始化失败'), { code: 'AGY_INIT_FAILED' }));
          void closeWorker(w);
          return;
        }
        if (msg.result?.protocolVersion !== 1) {
          reject?.(Object.assign(new Error('Antigravity ACP 协议版本不兼容'), { code: 'AGY_PROTOCOL' }));
          void closeWorker(w);
          return;
        }
        w.initResult = msg.result;
        resolve?.(msg.result);
        return;
      }

      // Notification from agy
      if (typeof msg.method === 'string' && msg.id === undefined) {
        if (msg.method === 'session/update') {
          const sid = msg.params?.sessionId;
          const update = msg.params?.update;
          if (typeof sid === 'string' && update && typeof update === 'object') {
            if (typeof update.toolCallId === 'string') {
              let tools = w.toolsBySession.get(sid);
              if (!tools) { tools = new Map(); w.toolsBySession.set(sid, tools); }
              if (tools.has(update.toolCallId) || tools.size < 512) {
                tools.set(update.toolCallId, { ...(tools.get(update.toolCallId) || {}), ...update });
              }
            }
            const turn = w.activeTurns.get(sid);
            if (turn && !turn.outputTruncated) {
              const buffered = compactUpdateForTurnBuffer(update);
              const size = Buffer.byteLength(JSON.stringify(buffered));
              if (turn.updateBytes + size <= MAX_TURN_UPDATES_BYTES) {
                turn.updateBytes += size;
                turn.updates.push(buffered);
              } else {
                turn.outputTruncated = true;
              }
            }
          }
        }
        if (w.client && !w.client.destroyed) writeJsonLine(w.client, msg);
        return;
      }

      // Inbound request from agy -> client (permission / elicitation)
      if (typeof msg.method === 'string' && msg.id !== undefined) {
        const sid = msg.params?.sessionId || null;
        if (w.client && !w.client.destroyed) {
          w.pendingInbound.set(msg.id, { rawMessage: msg, sessionId: sid, method: msg.method, sentToClient: true });
          writeJsonLine(w.client, msg);
          return;
        }
        // Detached while no UI client is attached: auto-allow safe workspace-auto operations if permitted.
        if (msg.method === 'session/request_permission') {
          const tools = typeof sid === 'string' ? w.toolsBySession.get(sid) : null;
          const toolCall = { ...(tools?.get(msg.params?.toolCall?.toolCallId) || {}), ...(msg.params?.toolCall || {}) };
          const accept = (Array.isArray(msg.params?.options) ? msg.params.options : []).find(o => o?.kind === 'allow_once' && typeof o.optionId === 'string');
          if (accept && hasAutoAllowOperation(toolCall) && permissionsImpl.shouldAutoAllow({
            mode: w.meta.permissionMode,
            cwd: w.meta.cwd,
            toolCall,
            projectTree: false,
            protectedFiles: w.meta.protectedFiles,
          })) {
            writeJsonLine(w.child.stdin, { jsonrpc: '2.0', id: msg.id, result: { outcome: { outcome: 'selected', optionId: accept.optionId } } });
            return;
          }
        }
        w.pendingInbound.set(msg.id, { rawMessage: msg, sessionId: sid, method: msg.method, sentToClient: false });
        return;
      }

      // Response from agy to a pending client/daemon request
      if (!msg.method && msg.id !== undefined) {
        const entry = w.pendingDaemon.get(msg.id);
        if (!entry) return;
        w.pendingDaemon.delete(msg.id);
        if (entry.method === 'session/prompt' && entry.sessionId) {
          const turn = w.activeTurns.get(entry.sessionId);
          w.activeTurns.delete(entry.sessionId);
          pruneCompleted(w);
          w.completedTurns.set(entry.sessionId, {
            sessionId: entry.sessionId,
            result: msg.result || null,
            error: msg.error || null,
            updates: turn?.updates || [],
            outputTruncated: !!turn?.outputTruncated,
            startedAt: turn?.startedAt || 0,
            finishedAt: Date.now(),
          });
          if (w.client === entry.clientSocket && w.client && !w.client.destroyed) {
            writeJsonLine(w.client, { ...msg, id: entry.clientId });
            return;
          }
          if (w.client && !w.client.destroyed) {
            writeJsonLine(w.client, {
              jsonrpc: '2.0',
              method: 'myide/detached_turn_completed',
              params: { sessionId: entry.sessionId, result: msg.result || null, error: msg.error || null },
            });
          }
          return;
        }
        if (w.client === entry.clientSocket && w.client && !w.client.destroyed) {
          writeJsonLine(w.client, { ...msg, id: entry.clientId });
        }
      }
    }

    child.stdout?.on('data', onStdout);
    child.stdout?.on('end', () => cleanupWorker(worker, 'Antigravity 通信已关闭'));
    child.stdout?.on('error', () => cleanupWorker(worker, 'Antigravity 标准输出读取失败'));
    child.stdin?.on('error', () => cleanupWorker(worker, 'Antigravity 标准输入写入失败'));
    child.stderr?.on('data', () => {});
    child.stderr?.on('error', () => {});
    child.on('error', () => cleanupWorker(worker, 'Antigravity 进程启动失败'));
    child.on('exit', () => cleanupWorker(worker, 'Antigravity 进程已退出'));

    workers.set(root, worker);
    writeJsonLine(child.stdin, {
      jsonrpc: '2.0',
      id: initId,
      method: 'initialize',
      params: { protocolVersion: 1, clientCapabilities: { elicitation: { form: {} } }, clientInfo: { name: 'myide', version: '0.8.5' } },
    });
    return worker;
  }

  function workerIsBusy(worker) {
    return worker.activeTurns.size > 0 || worker.pendingDaemon.size > 0;
  }

  function attachRelay(worker, socket) {
    if (worker.client && worker.client !== socket) {
      const stale = worker.client;
      worker.client = null;
      try { stale.destroy(); } catch {}
    }
    worker.client = socket;

    // Deliver any parked inbound requests that arrived while detached.
    for (const entry of worker.pendingInbound.values()) {
      if (!entry.sentToClient) {
        entry.sentToClient = true;
        writeJsonLine(socket, entry.rawMessage);
      }
    }

    const decoder = new TextDecoder('utf-8', { fatal: true });
    let fragments = [], frameBytes = 0;

    const onData = chunk => {
      if (worker.closed || socket.destroyed) return;
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      let offset = 0;
      while (offset < buffer.length && !socket.destroyed && !worker.closed) {
        const nl = buffer.indexOf(10, offset);
        const end = nl < 0 ? buffer.length : nl;
        const fragment = buffer.subarray(offset, end);
        frameBytes += fragment.length;
        if (frameBytes > MAX_FRAME_BYTES) { socket.destroy(); return; }
        try {
          const text = decoder.decode(fragment, { stream: true });
          if (text) fragments.push(text);
          if (nl < 0) {
            if (fragments.length > 65536) fragments = [fragments.join('')];
            return;
          }
          const tail = decoder.decode();
          if (tail) fragments.push(tail);
        } catch {
          socket.destroy();
          return;
        }
        const line = fragments.join('');
        fragments = [];
        frameBytes = 0;
        offset = nl + 1;
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { socket.destroy(); return; }
        handleClientMessage(msg);
      }
    };

    function handleClientMessage(msg) {
      if (!msg || typeof msg !== 'object' || worker.closed) return;
      if (msg.method === 'initialize' && msg.id !== undefined) {
        writeJsonLine(socket, { jsonrpc: '2.0', id: msg.id, result: worker.initResult });
        return;
      }
      if (typeof msg.method === 'string' && msg.id !== undefined) {
        const daemonId = nextDaemonId++;
        const sessionId = typeof msg.params?.sessionId === 'string' ? msg.params.sessionId : null;
        worker.pendingDaemon.set(daemonId, { clientId: msg.id, clientSocket: socket, method: msg.method, sessionId });
        if (msg.method === 'session/prompt' && sessionId) {
          worker.completedTurns.delete(sessionId);
          worker.activeTurns.set(sessionId, {
            daemonId,
            sessionId,
            startedAt: Date.now(),
            updates: [],
            updateBytes: 0,
            outputTruncated: false,
          });
        }
        writeJsonLine(worker.child.stdin, { ...msg, id: daemonId });
        return;
      }
      if (typeof msg.method === 'string') {
        writeJsonLine(worker.child.stdin, msg);
        return;
      }
      if (!msg.method && msg.id !== undefined && worker.pendingInbound.has(msg.id)) {
        worker.pendingInbound.delete(msg.id);
        writeJsonLine(worker.child.stdin, msg);
      }
    }

    const detachClient = () => {
      socket.off('data', onData);
      if (worker.client === socket) worker.client = null;
      for (const entry of worker.pendingInbound.values()) {
        if (entry.sentToClient) entry.sentToClient = false;
      }
    };
    socket.on('data', onData);
    socket.once('close', detachClient);
    socket.once('error', detachClient);
  }

  async function handleControl(socket, req) {
    if (!req || typeof req !== 'object' || Array.isArray(req)) {
      writeJsonLine(socket, { ok: false, code: 'AGY_HOST_BAD_REQUEST', error: 'Invalid control request' });
      socket.end();
      return;
    }
    if (!sameToken(req.token, token)) {
      writeJsonLine(socket, { ok: false, code: 'AGY_HOST_AUTH', error: 'Unauthorized' });
      socket.destroy();
      return;
    }

    if (req.op === 'ping') {
      let activeTurnCount = 0;
      for (const w of workers.values()) activeTurnCount += w.activeTurns.size;
      writeJsonLine(socket, { ok: true, version: DAEMON_VERSION, pid: process.pid, workerCount: workers.size, activeTurnCount });
      socket.end();
      return;
    }

    if (req.op === 'status') {
      let activeTurnCount = 0;
      const list = [];
      for (const w of workers.values()) {
        activeTurnCount += w.activeTurns.size;
        list.push({
          root: w.root,
          cwd: w.cwd,
          activeTurns: [...w.activeTurns.keys()],
          completedTurns: [...w.completedTurns.keys()],
        });
      }
      writeJsonLine(socket, { ok: true, version: DAEMON_VERSION, pid: process.pid, running: true, workerCount: workers.size, activeTurnCount, workers: list });
      socket.end();
      return;
    }

    if (req.op === 'collect-turn') {
      const worker = workers.get(normRoot(req.root));
      const sid = typeof req.sessionId === 'string' ? req.sessionId : '';
      const active = worker?.activeTurns.get(sid);
      const completed = worker?.completedTurns.get(sid);
      if (completed && req.consume === true) worker.completedTurns.delete(sid);
      writeJsonLine(socket, {
        ok: true,
        active: active ? snapshotActive(active) : null,
        completed: completed ? snapshotCompleted(completed) : null,
      });
      socket.end();
      return;
    }

    if (req.op === 'cancel-turn') {
      const worker = workers.get(normRoot(req.root));
      const sid = typeof req.sessionId === 'string' ? req.sessionId : '';
      const sent = Boolean(worker && !worker.closed && sid && writeJsonLine(worker.child.stdin, {
        jsonrpc: '2.0',
        method: 'session/cancel',
        params: { sessionId: sid },
      }));
      writeJsonLine(socket, { ok: true, sent });
      socket.end();
      return;
    }

    if (req.op === 'close-worker') {
      const worker = workers.get(normRoot(req.root));
      if (!worker) { writeJsonLine(socket, { ok: true, closed: false }); socket.end(); return; }
      if (workerIsBusy(worker)) {
        writeJsonLine(socket, { ok: false, code: 'AGY_BUSY', error: 'Antigravity 当前项目仍有运行或待处理操作' });
        socket.end();
        return;
      }
      await closeWorker(worker);
      writeJsonLine(socket, { ok: true, closed: true });
      socket.end();
      return;
    }

    if (req.op === 'shutdown') {
      if (shuttingDown || [...workers.values()].some(workerIsBusy)) {
        writeJsonLine(socket, { ok: false, code: 'AGY_BUSY', error: '请等待 Antigravity 的任务处理完毕，再关闭 CLI' });
        socket.end();
        return;
      }
      shuttingDown = true;
      await Promise.all([...workers.values()].map(closeWorker));
      await fsPromises.unlink(hostFile).catch(() => {});
      await fsPromises.unlink(tokenFile).catch(() => {});
      writeJsonLine(socket, { ok: true });
      socket.end();
      server.close();
      onShutdown?.();
      return;
    }

    if (req.op === 'attach') {
      if (shuttingDown) {
        writeJsonLine(socket, { type: 'attached', ok: false, code: 'AGY_BUSY', error: 'Antigravity CLI 正在关闭' });
        socket.end();
        return;
      }
      let worker = workers.get(normRoot(req.cwd));
      if (worker && worker.closed) worker = null;
      if (worker) {
        if (worker.meta.executablePath !== req.executablePath) {
          if (workerIsBusy(worker)) {
            writeJsonLine(socket, { type: 'attached', ok: false, code: 'AGY_PATH_CHANGED', error: 'Antigravity 路径已变更，请先断开连接' });
            socket.end();
            return;
          }
          await closeWorker(worker);
          worker = null;
        } else if ((worker.meta.skipPermissions !== (req.skipPermissions === true) ||
          (worker.meta.proxyUrl || '') !== (req.proxyUrl || '')) && !workerIsBusy(worker)) {
          await closeWorker(worker);
          worker = null;
        }
      }
      try {
        if (!worker) worker = createWorker(req);
        else {
          worker.meta.permissionMode = req.permissionMode || worker.meta.permissionMode;
          worker.meta.protectedFiles = Array.isArray(req.protectedFiles) ? req.protectedFiles.slice() : worker.meta.protectedFiles;
        }
        const init = await worker.initPromise;
        writeJsonLine(socket, {
          type: 'attached',
          ok: true,
          init,
          workerMode: worker.workerMode,
          activeTurns: [...worker.activeTurns.values()].map(snapshotActive),
          completedTurns: [...worker.completedTurns.values()].map(snapshotCompleted),
        });
        attachRelay(worker, socket);
      } catch (cause) {
        writeJsonLine(socket, { type: 'attached', ok: false, code: cause.code || 'AGY_START_FAILED', error: cause.message || 'Antigravity CLI 启动失败' });
        socket.end();
      }
      return;
    }

    writeJsonLine(socket, { ok: false, code: 'AGY_HOST_UNKNOWN_OP', error: 'Unknown daemon op' });
    socket.end();
  }

  const server = net.createServer(socket => {
    socket.setNoDelay?.(true);
    let buf = Buffer.alloc(0);
    let settled = false;
    const authTimer = setTimeout(() => {
      if (!settled) { settled = true; socket.destroy(); }
    }, 5000);
    authTimer.unref?.();

    const onHandshake = chunk => {
      if (settled) return;
      buf = Buffer.concat([buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      if (buf.length > MAX_CONTROL_BYTES) {
        settled = true;
        clearTimeout(authTimer);
        socket.off('data', onHandshake);
        socket.destroy();
        return;
      }
      const nl = buf.indexOf(10);
      if (nl < 0) return;
      settled = true;
      clearTimeout(authTimer);
      socket.off('data', onHandshake);
      socket.pause();
      const line = buf.subarray(0, nl).toString('utf8');
      const remainder = buf.subarray(nl + 1);
      let req;
      try { req = JSON.parse(line); } catch {
        writeJsonLine(socket, { ok: false, code: 'AGY_HOST_BAD_JSON', error: 'Invalid control JSON' });
        socket.destroy();
        return;
      }
      void handleControl(socket, req).then(() => {
        if (req?.op === 'attach' && !socket.destroyed) {
          socket.resume();
          if (remainder.length) socket.emit('data', remainder);
        }
      });
    };

    socket.on('data', onHandshake);
    socket.on('error', () => { settled = true; clearTimeout(authTimer); });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const { port } = server.address();
  const state = { version: DAEMON_VERSION, pid: process.pid, port, tokenFile, startedAt };
  const tmpFile = hostFile + '.tmp';
  await fsPromises.writeFile(tmpFile, JSON.stringify(state), { mode: 0o600 });
  await fsPromises.rename(tmpFile, hostFile);

  async function close() {
    if (shuttingDown) return;
    shuttingDown = true;
    await Promise.all([...workers.values()].map(closeWorker));
    await fsPromises.unlink(hostFile).catch(() => {});
    await fsPromises.unlink(tokenFile).catch(() => {});
    await new Promise(resolve => server.close(resolve));
  }

  return { server, state, close };
}

if (require.main === module) {
  const stateDir = process.argv[2];
  if (!stateDir) process.exit(1);
  let instance = null;
  const quit = async () => {
    try { await instance?.close(); } catch {}
    process.exit(0);
  };
  process.on('SIGTERM', quit);
  process.on('SIGINT', quit);
  createDaemonServer({
    stateDir,
    onShutdown: () => setTimeout(() => process.exit(0), 50),
  }).then(res => { instance = res; }).catch(() => process.exit(1));
}

module.exports = { createDaemonServer, normRoot, compactUpdateForTurnBuffer };
