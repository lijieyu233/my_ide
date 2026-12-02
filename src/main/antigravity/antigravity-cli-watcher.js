'use strict';

const fs = require('node:fs');
const fsPromises = require('node:fs/promises');
const path = require('node:path');

const BG_TASK_RE = /Tool is running as a background task with task id:\s*([^\s\r\n"'`]+)/g;
const SUBAGENT_CREATED_RE = /Created the following subagent:\s*\{[\s\S]*?"conversationId"\s*:\s*"([^"]+)"/;
const TAIL_SCAN_BYTES = 96 * 1024;
const MAX_LINE_BYTES = 8 * 1024 * 1024;
const SUBAGENT_CHUNK_BYTES = 256 * 1024;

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

function unquoteJsonString(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === 'string') return parsed;
    } catch {}
  }
  return trimmed;
}

function extractCreatedSubagentId(text) {
  if (typeof text !== 'string' || !text) return '';
  const m = SUBAGENT_CREATED_RE.exec(text);
  return m && isSafeSessionId(m[1]) ? m[1] : '';
}

function extractInvokedSubagentRoles(row) {
  if (row?.type !== 'PLANNER_RESPONSE' || !Array.isArray(row.tool_calls)) return [];
  const roles = [];
  for (const tc of row.tool_calls) {
    if (tc?.name !== 'invoke_subagent') continue;
    const raw = tc.args?.Role ?? tc.arguments?.Role ?? '';
    roles.push(unquoteJsonString(typeof raw === 'string' ? raw : ''));
  }
  return roles;
}

function formatSubagentToolAction(tc) {
  const name = typeof tc?.name === 'string' ? tc.name : '';
  const args = tc?.args || tc?.arguments || {};
  if (name === 'edit_file' || name === 'write_file' || name === 'read_file') {
    const filePath = unquoteJsonString(args.Path || args.path || '');
    const file = filePath ? path.basename(filePath) : '';
    const verb = { edit_file: '修改', write_file: '写入', read_file: '读取' }[name];
    return verb + (file ? ' ' + file : '文件');
  }
  if (name === 'run_command') {
    const summary = unquoteJsonString(args.toolSummary || args.CommandLine || '');
    return summary ? '执行命令：' + summary.slice(0, 64) : '执行命令';
  }
  if (name === 'manage_task') return '检查后台任务';
  if (name === 'update_focus' || name === 'update_steps') return '';
  return name || '';
}

function formatSubagentSummary(sub) {
  const header = `状态：${sub.status === 'completed' ? '已完成' : '运行中'} · 已执行 ${sub.stepCount} 步` +
    (sub.status !== 'completed' && sub.latestAction ? ` · 当前：${sub.latestAction}` : '');
  const lines = [header];
  for (const action of (sub.recentActions || []).slice(-10)) {
    lines.push('• ' + action);
  }
  if (sub.status === 'completed' && sub.finalSummary) {
    lines.push('结论：' + sub.finalSummary.slice(0, 300));
  }
  return lines.join('\n');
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

  function activeSubagentCount(entry) {
    let count = 0;
    for (const sub of entry.subagents.values()) {
      if (sub.status === 'in_progress') count++;
    }
    return count;
  }

  function evictIfNeeded(keepId) {
    while (watched.size > maxWatched) {
      let victimKey = null;
      let oldest = Infinity;
      for (const [id, entry] of watched) {
        if (id === keepId || entry.pendingTasks.size > 0 || entry.foregroundActive || entry.detachedActive || activeSubagentCount(entry) > 0) continue;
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
        detachedActive: false,
        lastForegroundText: '',
        foregroundEndedAt: 0,
        lastEmittedText: '',
        pendingTasks: new Set(),
        pendingSubagentRoles: [],
        subagents: new Map(),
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

  function emitSubagentUpdate(entry, sub, { force = false } = {}) {
    const summary = formatSubagentSummary(sub);
    const digest = sub.status + '|' + sub.stepCount + '|' + sub.latestAction + '|' + sub.finalSummary.slice(0, 80);
    if (!force && digest === sub.lastDigest) return;
    sub.lastDigest = digest;
    safeEmit({
      type: 'subagentUpdate',
      cwd: entry.cwd,
      root: entry.root,
      nativeSessionId: entry.sessionId,
      subagentId: sub.id,
      role: sub.role,
      status: sub.status,
      stepCount: sub.stepCount,
      latestAction: sub.latestAction,
      summary,
      activeCount: activeSubagentCount(entry),
    });
  }

  function trackSubagentsFromParentRow(entry, row, { silent = false } = {}) {
    if (!row || typeof row !== 'object') return;
    if (row.type === 'PLANNER_RESPONSE') {
      for (const role of extractInvokedSubagentRoles(row)) {
        if (entry.pendingSubagentRoles.length >= 32) entry.pendingSubagentRoles.shift();
        entry.pendingSubagentRoles.push(role);
      }
      return;
    }
    if (row.type === 'GENERIC') {
      const subId = extractCreatedSubagentId(typeof row.content === 'string' ? row.content : '');
      if (subId && !entry.subagents.has(subId)) {
        if (entry.subagents.size >= 32) {
          for (const [oldId, oldSub] of entry.subagents) {
            if (oldSub.status === 'completed') { entry.subagents.delete(oldId); break; }
          }
          if (entry.subagents.size >= 32) {
            const firstKey = entry.subagents.keys().next().value;
            if (firstKey) entry.subagents.delete(firstKey);
          }
        }
        const role = entry.pendingSubagentRoles.shift() || ('子代理 ' + subId.slice(0, 8));
        const sub = {
          id: subId,
          role,
          filePath: transcriptPath(cliDataDir, subId, false),
          offset: 0,
          remainder: '',
          stepCount: 0,
          recentActions: [],
          latestAction: '已启动',
          finalSummary: '',
          status: 'in_progress',
          lastActivityAt: Date.now(),
          lastStepIndex: -1,
          lastDigest: '',
        };
        entry.subagents.set(subId, sub);
        if (!silent) emitSubagentUpdate(entry, sub, { force: true });
      }
      return;
    }
    if (row.type === 'SYSTEM_MESSAGE') {
      const content = typeof row.content === 'string' ? row.content : '';
      if (content.includes('All your subagents and background tasks have been stopped')) {
        for (const sub of entry.subagents.values()) {
          if (sub.status === 'in_progress') {
            sub.status = 'completed';
            sub.latestAction = '已停止';
            if (!silent) emitSubagentUpdate(entry, sub, { force: true });
          }
        }
        return;
      }
      for (const [subId, sub] of entry.subagents) {
        if (sub.status === 'in_progress' && content.includes(subId)) {
          sub.status = 'completed';
          if (!silent) emitSubagentUpdate(entry, sub, { force: true });
        }
      }
    }
  }

  function scanActiveSubagentsFromRows(entry, rows) {
    for (const row of rows) {
      trackSubagentsFromParentRow(entry, row, { silent: true });
    }
    for (const sub of entry.subagents.values()) {
      if (sub.status === 'in_progress') emitSubagentUpdate(entry, sub, { force: true });
    }
  }

  async function pollSubagent(entry, sub) {
    if (disposed || sub.status !== 'in_progress') return;
    let st;
    try { st = await fsPromises.stat(sub.filePath); } catch { return; }
    if (st.size < sub.offset) {
      sub.offset = st.size;
      sub.remainder = '';
      return;
    }
    if (st.size === sub.offset) return;
    const end = Math.min(st.size, sub.offset + SUBAGENT_CHUNK_BYTES);
    const { text, bytesRead } = await readRangeChunk(sub.filePath, sub.offset, end);
    if (bytesRead <= 0) return;
    sub.offset += bytesRead;
    const { rows, remainder } = parseJsonLines(text, sub.remainder);
    sub.remainder = remainder;
    for (const row of rows) {
      if (disposed) break;
      if (Number.isInteger(row.step_index)) {
        if (row.step_index <= sub.lastStepIndex) continue;
        sub.lastStepIndex = row.step_index;
        sub.stepCount = Math.max(sub.stepCount, row.step_index + 1);
      } else {
        sub.stepCount++;
      }
      sub.lastActivityAt = Date.now();
      entry.lastActivityAt = Date.now();
      if (row.type === 'PLANNER_RESPONSE') {
        if (Array.isArray(row.tool_calls) && row.tool_calls.length > 0) {
          for (const tc of row.tool_calls) {
            const action = formatSubagentToolAction(tc);
            if (!action) continue;
            sub.latestAction = action;
            if (sub.recentActions.at(-1) !== action) {
              sub.recentActions.push(action);
              if (sub.recentActions.length > 10) sub.recentActions.shift();
            }
          }
        } else if (typeof row.content === 'string' && row.content.trim()) {
          sub.finalSummary = row.content.trim().replace(/\s+/g, ' ').slice(0, 300);
        }
      }
    }
    emitSubagentUpdate(entry, sub);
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
      return rows;
    } catch {
      entry.initialized = true;
      return [];
    }
  }

  async function watch(sessionId, meta = {}) {
    if (disposed || !cliDataDir || !isSafeSessionId(sessionId)) return;
    const entry = upsertEntry(sessionId, meta);
    if (typeof meta.detachedActive === 'boolean') entry.detachedActive = meta.detachedActive;
    if (!entry.initialized) {
      const rows = await initBaseline(entry, { emitWaiting: false });
      if (entry.detachedActive && entry.subagents.size === 0 && rows.length) {
        scanActiveSubagentsFromRows(entry, rows);
      }
    } else if (entry.detachedActive && entry.subagents.size === 0) {
      try {
        const { text } = await readTailChunk(entry.filePath);
        const { rows } = parseJsonLines(text);
        if (rows.length) scanActiveSubagentsFromRows(entry, rows);
      } catch {}
    }
    ensureTimer();
  }

  function markForegroundStart(sessionId, meta = {}) {
    if (disposed || !cliDataDir || !isSafeSessionId(sessionId)) return;
    const entry = upsertEntry(sessionId, meta);
    entry.foregroundActive = true;
    entry.detachedActive = false;
    entry.pendingTasks.clear();
    entry.pendingSubagentRoles = [];
    entry.subagents.clear();
    entry.lastForegroundText = '';
    entry.lastActivityAt = Date.now();
    if (!entry.initialized) void initBaseline(entry, { emitWaiting: false });
    ensureTimer();
  }

  async function syncAfterForeground(sessionId, meta = {}) {
    if (disposed || !cliDataDir || !isSafeSessionId(sessionId)) return;
    const entry = upsertEntry(sessionId, meta);
    entry.foregroundActive = false;
    entry.detachedActive = false;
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
      const fg = entry.foregroundActive || isForegroundActive(entry.sessionId);
      const suppressBgReply = fg || entry.detachedActive;
      const now = Date.now();
      if (idleExpireMs > 0 && !suppressBgReply && entry.pendingTasks.size === 0 && activeSubagentCount(entry) === 0 && (now - entry.lastActivityAt) > idleExpireMs) {
        watched.delete(entry.sessionId);
        maybeStopTimer();
        return;
      }
      let st = null;
      try { st = await fsPromises.stat(entry.filePath); } catch {}
      if (st) {
        if (!entry.initialized) {
          const rows = await initBaseline(entry, { emitWaiting: false });
          if (entry.detachedActive && entry.subagents.size === 0 && rows.length) {
            scanActiveSubagentsFromRows(entry, rows);
          }
        } else if (st.size < entry.offset) {
          entry.offset = st.size;
          entry.remainder = '';
        } else if (st.size > entry.offset) {
          const { text, bytesRead } = await readRangeChunk(entry.filePath, entry.offset, st.size);
          if (bytesRead > 0) {
            entry.offset += bytesRead;
            const { rows, remainder } = parseJsonLines(text, entry.remainder);
            entry.remainder = remainder;
            for (const row of rows) {
              if (disposed) break;
              if (suppressBgReply || entry.foregroundActive || isForegroundActive(entry.sessionId) || entry.detachedActive) {
                if (Number.isInteger(row.step_index) && row.step_index > entry.lastStepIndex) {
                  entry.lastStepIndex = row.step_index;
                }
                entry.lastActivityAt = Date.now();
                trackSubagentsFromParentRow(entry, row);
              } else {
                trackSubagentsFromParentRow(entry, row);
                await processRow(entry, row);
              }
            }
          }
        }
      } else if (!entry.initialized) {
        entry.initialized = true;
        entry.offset = 0;
        entry.remainder = '';
      }
      if (!disposed && entry.subagents.size > 0) {
        const activeSubs = [...entry.subagents.values()].filter(s => s.status === 'in_progress');
        if (activeSubs.length > 0) {
          await Promise.all(activeSubs.map(s => pollSubagent(entry, s)));
        }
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
  unquoteJsonString,
  extractCreatedSubagentId,
  extractInvokedSubagentRoles,
  formatSubagentToolAction,
  formatSubagentSummary,
};
