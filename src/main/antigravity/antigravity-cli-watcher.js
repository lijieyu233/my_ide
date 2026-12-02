'use strict';

const fs = require('node:fs');
const fsPromises = require('node:fs/promises');
const path = require('node:path');

const BG_TASK_RE = /Tool is running as a background task with task id:\s*([^\s\r\n"'`]+)/g;
const TAIL_SCAN_BYTES = 96 * 1024;
const MAX_LINE_BYTES = 8 * 1024 * 1024;

function isSafeSessionId(sessionId) {
  return typeof sessionId === 'string' && /^[a-zA-Z0-9._-]{1,128}$/.test(sessionId) && sessionId !== '.' && sessionId !== '..';
}

function transcriptPath(cliDataDir, sessionId, full = false) {
  if (!cliDataDir || !isSafeSessionId(sessionId)) return '';
  return path.join(cliDataDir, 'brain', sessionId, '.system_generated', 'logs', full ? 'transcript_full.jsonl' : 'transcript.jsonl');
}

function extractTaskIds(text) {
  if (typeof text !== 'string' || !text) return [];
  const ids = [];
  BG_TASK_RE.lastIndex = 0;
  let m;
  while ((m = BG_TASK_RE.exec(text)) !== null) {
    if (m[1]) ids.push(m[1]);
  }
  return ids;
}

function parseJsonLines(chunk, carry = '') {
  const combined = carry + chunk;
  const parts = combined.split(/\r?\n/);
  const remainder = parts.pop() || '';
  const rows = [];
  for (const raw of parts) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === 'object') rows.push(obj);
    } catch {}
  }
  return { rows, remainder };
}

async function readTailChunk(filePath, maxBytes = TAIL_SCAN_BYTES) {
  const st = await fsPromises.stat(filePath);
  const start = Math.max(0, st.size - maxBytes);
  const len = st.size - start;
  if (len <= 0) return { size: st.size, text: '' };
  const fh = await fsPromises.open(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(len);
    const { bytesRead } = await fh.read(buf, 0, len, start);
    let text = buf.subarray(0, bytesRead).toString('utf8');
    if (start > 0) {
      const firstNl = text.indexOf('\n');
      text = firstNl >= 0 ? text.slice(firstNl + 1) : '';
    }
    return { size: st.size, text };
  } finally {
    await fh.close();
  }
}

async function readRangeChunk(filePath, start, end) {
  const len = Math.min(Math.max(0, end - start), MAX_LINE_BYTES);
  if (len <= 0) return { text: '', bytesRead: 0 };
  const fh = await fsPromises.open(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(len);
    const { bytesRead } = await fh.read(buf, 0, len, start);
    return { text: buf.subarray(0, bytesRead).toString('utf8'), bytesRead };
  } finally {
    await fh.close();
  }
}

async function readFullStepContent(cliDataDir, sessionId, stepIndex) {
  if (!Number.isInteger(stepIndex)) return '';
  const fullPath = transcriptPath(cliDataDir, sessionId, true);
  let raw;
  try {
    raw = await fsPromises.readFile(fullPath, 'utf8');
  } catch {
    return '';
  }
  const lines = raw.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line || !line.includes(`"step_index":`) && !line.includes(`"step_index" :`)) continue;
    try {
      const obj = JSON.parse(line);
      if (obj?.step_index === stepIndex && typeof obj.content === 'string') return obj.content;
    } catch {}
  }
  return '';
}

function scanPendingTasksFromRows(rows) {
  const pending = new Set();
  for (const row of rows) {
    if (row.type === 'GENERIC' && typeof row.content === 'string') {
      for (const id of extractTaskIds(row.content)) pending.add(id);
    } else if (row.type === 'SYSTEM_MESSAGE' && typeof row.content === 'string') {
      if (row.content.includes('background tasks have been stopped')) {
        pending.clear();
        continue;
      }
      for (const id of [...pending]) {
        if (row.content.includes(id)) pending.delete(id);
      }
    }
  }
  return pending;
}

function createCliTranscriptWatcher({
  cliDataDir,
  pollMs = 700,
  maxWatched = 4,
  idleExpireMs = 30 * 60 * 1000,
  isForegroundActive = () => false,
  onEvent = () => {},
} = {}) {
  const watched = new Map();
  let timer = null;
  let disposed = false;

  function safeEmit(event) {
    if (disposed) return;
    try { onEvent(event); } catch {}
  }

  function ensureTimer() {
    if (disposed || timer || !watched.size) return;
    timer = setInterval(() => { void pollAll(); }, Math.max(50, pollMs));
    timer.unref?.();
  }

  function maybeStopTimer() {
    if (!watched.size && timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function evictIfNeeded(keepId) {
    while (watched.size > maxWatched) {
      let victimKey = null;
      let oldest = Infinity;
      for (const [id, entry] of watched) {
        if (id === keepId || entry.pendingTasks.size > 0) continue;
        if (entry.lastActivityAt < oldest) {
          oldest = entry.lastActivityAt;
          victimKey = id;
        }
      }
      if (!victimKey) {
        for (const [id, entry] of watched) {
          if (id === keepId) continue;
          if (entry.lastActivityAt < oldest) {
            oldest = entry.lastActivityAt;
            victimKey = id;
          }
        }
      }
      if (!victimKey) break;
      watched.delete(victimKey);
    }
  }

  function upsertEntry(sessionId, meta = {}) {
    let entry = watched.get(sessionId);
    if (!entry) {
      entry = {
        sessionId,
        root: meta.root || '',
        cwd: meta.cwd || '',
        filePath: transcriptPath(cliDataDir, sessionId, false),
        offset: 0,
        initialized: false,
        remainder: '',
        lastStepIndex: -1,
        foregroundActive: false,
        lastForegroundText: '',
        foregroundEndedAt: 0,
        lastEmittedText: '',
        pendingTasks: new Set(),
        polling: false,
        lastActivityAt: Date.now(),
      };
      watched.set(sessionId, entry);
      evictIfNeeded(sessionId);
    } else {
      if (meta.root) entry.root = meta.root;
      if (meta.cwd) entry.cwd = meta.cwd;
      entry.lastActivityAt = Date.now();
    }
    return entry;
  }

  async function initBaseline(entry, { emitWaiting = false } = {}) {
    try {
      const { size, text } = await readTailChunk(entry.filePath);
      const { rows } = parseJsonLines(text);
      entry.offset = size;
      entry.remainder = '';
      entry.initialized = true;
      for (const row of rows) {
        if (Number.isInteger(row.step_index) && row.step_index > entry.lastStepIndex) {
          entry.lastStepIndex = row.step_index;
        }
      }
      entry.pendingTasks = scanPendingTasksFromRows(rows);
      if (emitWaiting && entry.pendingTasks.size > 0) {
        const firstTask = [...entry.pendingTasks][0];
        safeEmit({
          type: 'backgroundUpdate',
          cwd: entry.cwd,
          root: entry.root,
          nativeSessionId: entry.sessionId,
          update: {
            sessionUpdate: 'background_waiting',
            text: 'Antigravity 后台任务运行中，完成后将自动续跑…',
            taskId: firstTask,
          },
        });
      }
    } catch {
      entry.initialized = true;
    }
  }

  async function watch(sessionId, meta = {}) {
    if (disposed || !cliDataDir || !isSafeSessionId(sessionId)) return;
    const entry = upsertEntry(sessionId, meta);
    if (!entry.initialized) await initBaseline(entry, { emitWaiting: false });
    ensureTimer();
  }

  function markForegroundStart(sessionId, meta = {}) {
    if (disposed || !cliDataDir || !isSafeSessionId(sessionId)) return;
    const entry = upsertEntry(sessionId, meta);
    entry.foregroundActive = true;
    entry.pendingTasks.clear();
    entry.lastForegroundText = '';
    entry.lastActivityAt = Date.now();
  }

  async function syncAfterForeground(sessionId, meta = {}) {
    if (disposed || !cliDataDir || !isSafeSessionId(sessionId)) return;
    const entry = upsertEntry(sessionId, meta);
    entry.foregroundActive = false;
    entry.lastForegroundText = typeof meta.foregroundText === 'string' ? meta.foregroundText.trim() : '';
    entry.foregroundEndedAt = Date.now();
    entry.lastActivityAt = Date.now();
    await initBaseline(entry, { emitWaiting: true });
    ensureTimer();
  }

  async function processRow(entry, row) {
    if (Number.isInteger(row.step_index)) {
      if (row.step_index <= entry.lastStepIndex) return;
      entry.lastStepIndex = row.step_index;
    }
    entry.lastActivityAt = Date.now();
    const type = row.type;
    if (type === 'USER_INPUT') return;

    if (type === 'SYSTEM_MESSAGE') {
      const content = typeof row.content === 'string' ? row.content : '';
      let matchedPending = false;
      if (content.includes('background tasks have been stopped')) {
        if (entry.pendingTasks.size > 0) {
          entry.pendingTasks.clear();
          safeEmit({
            type: 'backgroundCompleted',
            cwd: entry.cwd,
            root: entry.root,
            nativeSessionId: entry.sessionId,
            source: 'transcript',
          });
        }
        return;
      }
      for (const id of [...entry.pendingTasks]) {
        if (content.includes(id)) {
          entry.pendingTasks.delete(id);
          matchedPending = true;
        }
      }
      if (matchedPending || /finished with result|sender=|Task id/i.test(content)) {
        safeEmit({
          type: 'backgroundUpdate',
          cwd: entry.cwd,
          root: entry.root,
          nativeSessionId: entry.sessionId,
          update: {
            sessionUpdate: 'background_wakeup',
            text: 'Antigravity 后台任务已回调，继续处理中…',
          },
        });
      }
      return;
    }

    if (type === 'GENERIC') {
      const content = typeof row.content === 'string' ? row.content : '';
      const taskIds = extractTaskIds(content);
      for (const id of taskIds) entry.pendingTasks.add(id);
      if (taskIds.length) {
        safeEmit({
          type: 'backgroundUpdate',
          cwd: entry.cwd,
          root: entry.root,
          nativeSessionId: entry.sessionId,
          update: {
            sessionUpdate: 'background_waiting',
            text: 'Antigravity 后台任务运行中，完成后将自动续跑…',
            taskId: taskIds[0],
          },
        });
      } else {
        safeEmit({
          type: 'backgroundUpdate',
          cwd: entry.cwd,
          root: entry.root,
          nativeSessionId: entry.sessionId,
          update: {
            sessionUpdate: 'tool_call_update',
            status: row.status === 'RUNNING' ? 'in_progress' : 'completed',
          },
        });
      }
      return;
    }

    if (type === 'PLANNER_RESPONSE') {
      if (Array.isArray(row.tool_calls) && row.tool_calls.length > 0) {
        const toolName = typeof row.tool_calls[0]?.name === 'string' ? row.tool_calls[0].name : '';
        safeEmit({
          type: 'backgroundUpdate',
          cwd: entry.cwd,
          root: entry.root,
          nativeSessionId: entry.sessionId,
          update: {
            sessionUpdate: 'tool_call',
            title: toolName || '工具调用',
          },
        });
        return;
      }
      let text = typeof row.content === 'string' ? row.content : '';
      if (!text.trim()) {
        if (typeof row.thinking === 'string' && row.thinking.trim()) {
          safeEmit({
            type: 'backgroundUpdate',
            cwd: entry.cwd,
            root: entry.root,
            nativeSessionId: entry.sessionId,
            update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: row.thinking } },
          });
        }
        return;
      }
      if (Array.isArray(row.truncated_fields) && row.truncated_fields.includes('content')) {
        const fullText = await readFullStepContent(cliDataDir, entry.sessionId, row.step_index);
        if (fullText) text = fullText;
      }
      const trimmed = text.trim();
      if (entry.lastForegroundText && trimmed === entry.lastForegroundText && (Date.now() - entry.foregroundEndedAt) < 15000) {
        entry.lastForegroundText = '';
        return;
      }
      if (trimmed === entry.lastEmittedText) return;
      entry.lastEmittedText = trimmed;
      const hasPendingTask = entry.pendingTasks.size > 0;
      safeEmit({
        type: 'backgroundReply',
        cwd: entry.cwd,
        root: entry.root,
        nativeSessionId: entry.sessionId,
        stepIndex: Number.isInteger(row.step_index) ? row.step_index : undefined,
        text,
        createdAt: row.created_at || '',
        hasPendingTask,
        source: 'transcript',
      });
      if (hasPendingTask) {
        safeEmit({
          type: 'backgroundUpdate',
          cwd: entry.cwd,
          root: entry.root,
          nativeSessionId: entry.sessionId,
          update: {
            sessionUpdate: 'background_waiting',
            text: 'Antigravity 后台任务运行中，完成后将自动续跑…',
          },
        });
      } else {
        safeEmit({
          type: 'backgroundCompleted',
          cwd: entry.cwd,
          root: entry.root,
          nativeSessionId: entry.sessionId,
          source: 'transcript',
        });
      }
    }
  }

  async function pollEntry(entry) {
    if (disposed || entry.polling) return;
    entry.polling = true;
    try {
      const now = Date.now();
      if (idleExpireMs > 0 && entry.pendingTasks.size === 0 && (now - entry.lastActivityAt) > idleExpireMs) {
        watched.delete(entry.sessionId);
        maybeStopTimer();
        return;
      }
      let st;
      try { st = await fsPromises.stat(entry.filePath); } catch { return; }
      if (!entry.initialized) {
        await initBaseline(entry, { emitWaiting: false });
        return;
      }
      const fg = entry.foregroundActive || isForegroundActive(entry.sessionId);
      if (fg) {
        if (st.size !== entry.offset) {
          entry.offset = st.size;
          entry.remainder = '';
        }
        return;
      }
      if (st.size < entry.offset) {
        entry.offset = st.size;
        entry.remainder = '';
        return;
      }
      if (st.size === entry.offset) return;
      const { text, bytesRead } = await readRangeChunk(entry.filePath, entry.offset, st.size);
      if (bytesRead <= 0) return;
      entry.offset += bytesRead;
      const { rows, remainder } = parseJsonLines(text, entry.remainder);
      entry.remainder = remainder;
      for (const row of rows) {
        if (disposed || entry.foregroundActive || isForegroundActive(entry.sessionId)) break;
        await processRow(entry, row);
      }
    } finally {
      entry.polling = false;
    }
  }

  async function pollAll() {
    if (disposed || !watched.size) return;
    await Promise.all([...watched.values()].map(pollEntry));
  }

  function unwatch(sessionId) {
    watched.delete(sessionId);
    maybeStopTimer();
  }

  function clear() {
    watched.clear();
    maybeStopTimer();
  }

  function dispose() {
    disposed = true;
    clear();
  }

  return { watch, unwatch, clear, markForegroundStart, syncAfterForeground, pollAll, dispose };
}

module.exports = {
  createCliTranscriptWatcher,
  extractTaskIds,
  scanPendingTasksFromRows,
  transcriptPath,
};
