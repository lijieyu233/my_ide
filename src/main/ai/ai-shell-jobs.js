'use strict';

// 安全 Shell 执行与后台作业管理器：
// 自动过滤敏感环境变量、采用有界环形输出缓冲、支持前台超时进程树清理与后台作业生命周期管理。
const { spawn } = require('child_process');
const { randomUUID } = require('crypto');

const SENSITIVE_ENV_RE = /(API_?KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|PRIVATE_?KEY|AUTH_?HEADER)/i;
const ESSENTIAL_ENV_KEYS = new Set([
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'SYSTEMDRIVE',
  'WINDIR',
  'COMSPEC',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'HOME',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'NODE_ENV',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'COLORTERM',
  'SHELL',
  'USER',
  'USERNAME',
  'LOGNAME',
  'OS',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
]);

function sanitizeEnv(env = process.env) {
  const source = env && typeof env === 'object' ? env : {};
  const result = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (ESSENTIAL_ENV_KEYS.has(upper)) {
      result[key] = value;
      continue;
    }
    if (SENSITIVE_ENV_RE.test(key)) continue;
    result[key] = value;
  }
  return result;
}

// 有界环形字节缓冲：仅保留最新 maxBytes 字节，防止长日志撑爆主进程内存。
class BoundedOutputBuffer {
  constructor(maxBytes = 65536) {
    this.maxBytes = Math.max(1024, Number(maxBytes) || 65536);
    this.chunks = [];
    this.size = 0;
    this.truncated = false;
  }

  append(chunk) {
    if (!chunk) return;
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
    if (buf.length === 0) return;

    if (buf.length >= this.maxBytes) {
      this.chunks = [buf.subarray(buf.length - this.maxBytes)];
      this.size = this.maxBytes;
      this.truncated = true;
      return;
    }

    this.chunks.push(buf);
    this.size += buf.length;

    while (this.size > this.maxBytes && this.chunks.length > 0) {
      const overflow = this.size - this.maxBytes;
      const head = this.chunks[0];
      if (head.length <= overflow) {
        this.chunks.shift();
        this.size -= head.length;
      } else {
        this.chunks[0] = head.subarray(overflow);
        this.size -= overflow;
      }
      this.truncated = true;
    }
  }

  toString() {
    if (!this.chunks.length) return '';
    return Buffer.concat(this.chunks, this.size).toString('utf8');
  }
}

function sliceTailLines(text, tailLines) {
  if (!text) return '';
  const limit = Number(tailLines);
  if (!Number.isFinite(limit) || limit <= 0) return text;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.length <= limit) return text;
  return lines.slice(-limit).join('\n');
}

function killProcessTree(pid, child) {
  return new Promise((resolve) => {
    if (!pid) {
      try { if (child) child.kill(); } catch {}
      resolve();
      return;
    }

    if (process.platform === 'win32') {
      // Windows 下 shell: true 会产生 cmd.exe -> 子进程树，仅调用 child.kill() 容易留下孤儿子进程。
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      try {
        const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
        });
        const fallbackTimer = setTimeout(() => {
          try { if (child) child.kill(); } catch {}
          done();
        }, 3000);
        if (typeof fallbackTimer.unref === 'function') fallbackTimer.unref();
        killer.once('error', () => {
          clearTimeout(fallbackTimer);
          try { if (child) child.kill(); } catch {}
          done();
        });
        killer.once('close', () => {
          clearTimeout(fallbackTimer);
          done();
        });
      } catch {
        try { if (child) child.kill(); } catch {}
        done();
      }
      return;
    }

    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try { process.kill(pid, 'SIGTERM'); } catch {}
    }
    try { if (child) child.kill('SIGTERM'); } catch {}
    const escalate = setTimeout(() => {
      try { process.kill(-pid, 'SIGKILL'); } catch {
        try { process.kill(pid, 'SIGKILL'); } catch {}
      }
      resolve();
    }, 800);
    if (typeof escalate.unref === 'function') escalate.unref();
    if (child) {
      child.once('close', () => {
        clearTimeout(escalate);
        resolve();
      });
    }
  });
}

function createShellJobManager({ maxCompletedJobs = 50 } = {}) {
  const jobs = new Map();

  function pruneOldCompletedJobs() {
    const completed = Array.from(jobs.values())
      .filter((j) => j.status !== 'running')
      .sort((a, b) => (a.finishedAt || 0) - (b.finishedAt || 0));
    while (completed.length > maxCompletedJobs) {
      const oldest = completed.shift();
      jobs.delete(oldest.jobId);
    }
  }

  function runCommand({
    command,
    cwd,
    timeoutMs = 30000,
    maxTimeoutMs = 120000,
    background = false,
    maxOutputBytes = 65536,
    env,
    signal,
  } = {}) {
    const cmdText = String(command || '').trim();
    if (!cmdText) {
      const emptyErr = {
        ok: false,
        jobId: null,
        status: 'error',
        exitCode: null,
        timedOut: false,
        stdout: '',
        stderr: '命令不能为空',
        durationMs: 0,
      };
      return background ? emptyErr : Promise.resolve(emptyErr);
    }

    const jobId = 'job_' + randomUUID().replace(/-/g, '').slice(0, 10);
    const workdir = cwd || process.cwd();
    const cleanEnv = sanitizeEnv(env || process.env);
    const effectiveTimeout = Math.min(
      Math.max(50, Number(timeoutMs) || 30000),
      Math.max(50, Number(maxTimeoutMs) || 120000)
    );
    const startedAt = Date.now();
    const stdoutBuf = new BoundedOutputBuffer(maxOutputBytes);
    const stderrBuf = new BoundedOutputBuffer(maxOutputBytes);

    const child = spawn(cmdText, {
      cwd: workdir,
      env: cleanEnv,
      shell: true,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const job = {
      jobId,
      command: cmdText,
      cwd: workdir,
      pid: child.pid || null,
      status: 'running',
      background: Boolean(background),
      startedAt,
      finishedAt: null,
      exitCode: null,
      exitSignal: null,
      timedOut: false,
      stdoutBuf,
      stderrBuf,
      child,
      timer: null,
      donePromise: null,
    };
    jobs.set(jobId, job);

    if (child.stdout) {
      child.stdout.on('data', (chunk) => stdoutBuf.append(chunk));
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk) => stderrBuf.append(chunk));
    }

    let onAbort = null;
    const cleanupHooks = () => {
      if (job.timer) {
        clearTimeout(job.timer);
        job.timer = null;
      }
      if (signal && onAbort) {
        try { signal.removeEventListener('abort', onAbort); } catch {}
        onAbort = null;
      }
    };

    const donePromise = new Promise((resolve) => {
      let settled = false;
      const finish = (statusOverride, exitCode, exitSignal, errMsg) => {
        if (settled) return;
        settled = true;
        cleanupHooks();
        if (errMsg) stderrBuf.append(errMsg);
        job.finishedAt = Date.now();
        job.exitCode = exitCode !== undefined ? exitCode : job.exitCode;
        job.exitSignal = exitSignal || job.exitSignal;
        if (statusOverride) {
          job.status = statusOverride;
        } else if (job.status === 'running') {
          job.status = job.timedOut
            ? 'timeout'
            : (job.exitCode === 0 ? 'completed' : 'failed');
        }
        pruneOldCompletedJobs();
        resolve({
          ok: !job.timedOut && job.status === 'completed' && job.exitCode === 0,
          jobId: job.jobId,
          status: job.status,
          exitCode: job.exitCode,
          timedOut: job.timedOut,
          stdout: job.stdoutBuf.toString(),
          stderr: job.stderrBuf.toString(),
          truncated: job.stdoutBuf.truncated || job.stderrBuf.truncated,
          durationMs: job.finishedAt - job.startedAt,
        });
      };

      child.once('error', (err) => {
        finish('error', null, null, `\n[spawn error] ${err.message}`);
      });

      child.once('close', (code, sig) => {
        finish(null, code, sig, null);
      });
    });

    job.donePromise = donePromise;

    if (signal) {
      onAbort = () => {
        if (job.status === 'running') {
          job.status = 'stopped';
          killProcessTree(job.pid, child);
        }
      };
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    if (background) {
      return {
        ok: true,
        jobId: job.jobId,
        status: job.status,
        pid: job.pid,
      };
    }

    job.timer = setTimeout(() => {
      if (job.status !== 'running') return;
      job.timedOut = true;
      job.status = 'timeout';
      killProcessTree(job.pid, child);
    }, effectiveTimeout);
    if (typeof job.timer.unref === 'function') job.timer.unref();

    return donePromise;
  }

  function readOutput(jobId, { tailLines = 120 } = {}) {
    const job = jobs.get(jobId);
    if (!job) {
      return { ok: false, jobId, error: `未找到作业: ${jobId}` };
    }
    const endTs = job.finishedAt || Date.now();
    return {
      ok: true,
      jobId: job.jobId,
      status: job.status,
      pid: job.pid,
      exitCode: job.exitCode,
      timedOut: job.timedOut,
      stdout: sliceTailLines(job.stdoutBuf.toString(), tailLines),
      stderr: sliceTailLines(job.stderrBuf.toString(), tailLines),
      truncated: job.stdoutBuf.truncated || job.stderrBuf.truncated,
      durationMs: endTs - job.startedAt,
    };
  }

  async function stopJob(jobId) {
    const job = jobs.get(jobId);
    if (!job) {
      return { ok: false, jobId, error: `未找到作业: ${jobId}` };
    }
    if (job.status !== 'running') {
      return { ok: true, jobId: job.jobId, status: job.status, alreadyStopped: true };
    }
    job.status = 'stopped';
    await killProcessTree(job.pid, job.child);
    if (job.donePromise) {
      await Promise.race([
        job.donePromise,
        new Promise((r) => {
          const t = setTimeout(r, 2000);
          if (typeof t.unref === 'function') t.unref();
        }),
      ]);
    }
    return { ok: true, jobId: job.jobId, status: job.status, pid: job.pid };
  }

  function listJobs() {
    return Array.from(jobs.values())
      .sort((a, b) => b.startedAt - a.startedAt)
      .map((j) => ({
        jobId: j.jobId,
        command: j.command,
        cwd: j.cwd,
        pid: j.pid,
        status: j.status,
        background: j.background,
        exitCode: j.exitCode,
        timedOut: j.timedOut,
        startedAt: j.startedAt,
        finishedAt: j.finishedAt,
        durationMs: (j.finishedAt || Date.now()) - j.startedAt,
      }));
  }

  async function disposeAll() {
    const runningIds = Array.from(jobs.values())
      .filter((j) => j.status === 'running')
      .map((j) => j.jobId);
    await Promise.all(runningIds.map((id) => stopJob(id)));
  }

  return {
    runCommand,
    readOutput,
    stopJob,
    listJobs,
    disposeAll,
  };
}

module.exports = {
  sanitizeEnv,
  createShellJobManager,
  BoundedOutputBuffer,
  killProcessTree,
};
