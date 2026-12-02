'use strict';

const { EventEmitter } = require('node:events');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const DAEMON_VERSION = 1;

function isRunning(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

function defaultStateDirectory() {
  const base = process.platform === 'win32'
    ? (process.env.LOCALAPPDATA || os.tmpdir())
    : (process.env.XDG_STATE_HOME || os.tmpdir());
  return path.join(base, 'MyIDE', 'antigravity-cli');
}

function createSharedHost({
  stateDirectory = defaultStateDirectory,
  daemonScript = path.join(__dirname, 'antigravity-host-daemon.js'),
  execPath = process.execPath,
  spawnImpl = spawn,
  processAlive = isRunning,
  extraEnv = {},
} = {}) {
  const dir = () => path.resolve(typeof stateDirectory === 'function' ? stateDirectory() : stateDirectory);
  const stateFile = () => path.join(dir(), 'host.json');
  const lockFile = () => path.join(dir(), 'launch.lock');

  function readStateSync() {
    try {
      return JSON.parse(fsSync.readFileSync(stateFile(), 'utf8'));
    } catch {
      return null;
    }
  }

  async function readState() {
    try {
      return JSON.parse(await fs.readFile(stateFile(), 'utf8'));
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      return null;
    }
  }

  async function readToken(state) {
    if (!state?.tokenFile) return '';
    return (await fs.readFile(state.tokenFile, 'utf8')).trim();
  }

  function isRunningSync() {
    const state = readStateSync();
    return Boolean(state && state.version === DAEMON_VERSION && Number.isInteger(state.port) && processAlive(state.pid));
  }

  async function controlRequest(payload, timeoutMs = 4000, explicitState = null) {
    const state = explicitState || await readState();
    if (!state || state.version !== DAEMON_VERSION || !Number.isInteger(state.port) || !processAlive(state.pid)) {
      throw Object.assign(new Error('Antigravity CLI 后台尚未启动'), { code: 'AGY_CLI_STOPPED' });
    }
    const token = await readToken(state);
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: '127.0.0.1', port: state.port });
      let buf = Buffer.alloc(0);
      let settled = false;
      const done = (err, res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        if (err) reject(err);
        else resolve(res);
      };
      const timer = setTimeout(() => {
        done(Object.assign(new Error('Antigravity 后台控制请求超时'), { code: 'AGY_HOST_TIMEOUT' }));
      }, timeoutMs);
      socket.once('error', error => done(Object.assign(new Error('无法连接 Antigravity 后台：' + error.message), { code: 'AGY_HOST_CONNECT' })));
      socket.once('connect', () => {
        socket.write(JSON.stringify({ ...payload, token }) + '\n');
      });
      socket.on('data', chunk => {
        buf = Buffer.concat([buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
        const nl = buf.indexOf(10);
        if (nl < 0) return;
        try {
          const parsed = JSON.parse(buf.subarray(0, nl).toString('utf8'));
          done(null, parsed);
        } catch {
          done(Object.assign(new Error('Antigravity 后台返回无效响应'), { code: 'AGY_HOST_PROTOCOL' }));
        }
      });
      socket.once('close', () => {
        if (!settled) done(Object.assign(new Error('Antigravity 后台提前断开连接'), { code: 'AGY_HOST_CLOSED' }));
      });
    });
  }

  async function pingState(state) {
    if (!state || state.version !== DAEMON_VERSION || !Number.isInteger(state.port) || !processAlive(state.pid)) return false;
    try {
      const res = await controlRequest({ op: 'ping' }, 1500, state);
      return Boolean(res?.ok && res.version === DAEMON_VERSION);
    } catch {
      return false;
    }
  }

  async function withLock(task) {
    const targetDir = dir();
    await fs.mkdir(targetDir, { recursive: true });
    const lp = lockFile();
    let handle = null;
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        handle = await fs.open(lp, 'wx');
        break;
      } catch (error) {
        if (error?.code !== 'EEXIST') throw error;
        const owner = Number(await fs.readFile(lp, 'utf8').catch(() => ''));
        if (owner && !processAlive(owner)) {
          await fs.unlink(lp).catch(() => {});
          continue;
        }
        await delay(150);
      }
    }
    if (!handle) throw Object.assign(new Error('Antigravity 后台启动正在进行，请稍后重试'), { code: 'AGY_BUSY' });
    try {
      await handle.writeFile(String(process.pid));
      return await task();
    } finally {
      await handle.close().catch(() => {});
      await fs.unlink(lp).catch(() => {});
    }
  }

  let startingPromise = null;

  async function ensureStarted() {
    const existing = await readState();
    if (await pingState(existing)) return existing;
    if (startingPromise) return startingPromise;
    startingPromise = withLock(async () => {
      const current = await readState();
      if (await pingState(current)) return current;
      await fs.unlink(stateFile()).catch(() => {});

      const env = { ...process.env, ...extraEnv, ELECTRON_RUN_AS_NODE: '1' };
      delete env.ELECTRON_ENABLE_LOGGING;
      delete env.ELECTRON_LOG_FILE;
      const child = spawnImpl(execPath, [daemonScript, dir()], {
        cwd: os.tmpdir(),
        env,
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      await new Promise((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', reject);
      });
      child.unref();

      for (let attempt = 0; attempt < 40; attempt++) {
        const candidate = await readState();
        if (await pingState(candidate)) return candidate;
        if (!processAlive(child.pid)) break;
        await delay(200);
      }
      throw Object.assign(new Error('Antigravity CLI 后台启动失败'), { code: 'AGY_START_FAILED' });
    }).finally(() => {
      startingPromise = null;
    });
    return startingPromise;
  }

  async function attach(params) {
    const state = await ensureStarted();
    const token = await readToken(state);
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: '127.0.0.1', port: state.port });
      socket.setNoDelay?.(true);
      let buf = Buffer.alloc(0);
      let attached = false;
      const stdout = new PassThrough();
      const adapter = new EventEmitter();
      adapter.pid = state.pid;
      adapter.stdin = socket;
      adapter.stdout = stdout;
      adapter.stderr = null;
      adapter.exitCode = null;
      adapter.signalCode = null;
      adapter.kill = () => {
        // Disconnect only this local MyIDE client socket; never terminate the daemon or agy.exe.
        try { socket.destroy(); } catch {}
      };

      const failHandshake = error => {
        clearTimeout(timer);
        socket.destroy();
        reject(error);
      };
      const timer = setTimeout(() => {
        if (!attached) failHandshake(Object.assign(new Error('连接 Antigravity CLI 后台超时'), { code: 'AGY_START_FAILED' }));
      }, 30000);

      socket.on('data', chunk => {
        const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (attached) {
          stdout.write(data);
          return;
        }
        buf = Buffer.concat([buf, data]);
        const nl = buf.indexOf(10);
        if (nl < 0) return;
        clearTimeout(timer);
        const line = buf.subarray(0, nl).toString('utf8');
        const remainder = buf.subarray(nl + 1);
        buf = null;
        let msg;
        try { msg = JSON.parse(line); } catch {
          failHandshake(Object.assign(new Error('Antigravity CLI 后台握手失败'), { code: 'AGY_START_FAILED' }));
          return;
        }
        if (!msg?.ok) {
          failHandshake(Object.assign(new Error(msg?.error || 'Antigravity CLI 启动失败'), { code: msg?.code || 'AGY_START_FAILED' }));
          return;
        }
        attached = true;
        if (remainder.length) stdout.write(remainder);
        resolve({
          child: adapter,
          init: msg.init,
          workerMode: msg.workerMode,
          activeTurns: msg.activeTurns || [],
          completedTurns: msg.completedTurns || [],
          daemonPid: state.pid,
        });
      });

      socket.once('error', error => {
        if (!attached) {
          failHandshake(Object.assign(new Error('Antigravity CLI 后台连接失败：' + error.message), { code: 'AGY_START_FAILED' }));
        } else {
          adapter.emit('error', error);
        }
      });

      socket.once('close', () => {
        stdout.end();
        if (!attached) {
          failHandshake(Object.assign(new Error('Antigravity CLI 后台握手中断'), { code: 'AGY_START_FAILED' }));
          return;
        }
        adapter.exitCode = 0;
        adapter.emit('exit', 0, null);
        adapter.emit('close', 0, null);
      });

      socket.once('connect', () => {
        socket.write(JSON.stringify({ op: 'attach', token, ...params }) + '\n');
      });
    });
  }

  async function status() {
    const state = await readState();
    if (!await pingState(state)) return { ok: true, running: false, workerCount: 0, activeTurnCount: 0, workers: [] };
    try {
      return await controlRequest({ op: 'status' }, 2000, state);
    } catch {
      return { ok: true, running: false, workerCount: 0, activeTurnCount: 0, workers: [] };
    }
  }

  async function collectTurn(root, sessionId, consume = false) {
    if (!isRunningSync()) return { ok: true, active: null, completed: null };
    try {
      return await controlRequest({ op: 'collect-turn', root, sessionId, consume }, 2000);
    } catch {
      return { ok: true, active: null, completed: null };
    }
  }

  async function cancelTurn(root, sessionId) {
    const res = await controlRequest({ op: 'cancel-turn', root, sessionId }, 3000);
    return res;
  }

  async function closeWorker(root) {
    if (!isRunningSync()) return { ok: true, closed: false };
    const res = await controlRequest({ op: 'close-worker', root }, 5000);
    if (!res?.ok) throw Object.assign(new Error(res?.error || 'Antigravity 工作进程关闭失败'), { code: res?.code || 'AGY_BUSY' });
    return res;
  }

  async function shutdown() {
    const state = await readState();
    if (!await pingState(state)) return { ok: true, running: false };
    const res = await controlRequest({ op: 'shutdown' }, 5000, state);
    if (!res?.ok) throw Object.assign(new Error(res?.error || 'Antigravity CLI 正在处理任务'), { code: res?.code || 'AGY_BUSY' });
    return res;
  }

  return {
    ensureStarted,
    status,
    isRunningSync,
    attach,
    collectTurn,
    cancelTurn,
    closeWorker,
    shutdown,
  };
}

module.exports = { createSharedHost, isRunning };
