const path = require('path');
const { Worker } = require('worker_threads');

const key = (p) => {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};
const contains = (a, b) => key(a) === key(b) || key(b).startsWith(key(a) + path.sep);
const overlaps = (a, b) => contains(a, b) || contains(b, a);
const fail = (code, message) => Object.assign(Error(message), { code });

const MAX_CONCURRENT = 4;
const MAX_IDLE_WORKERS = 2;
const WORKER_SCRIPT = path.join(__dirname, 'path-worker.js');

const locks = new Set();
const idlePool = [];
const allSlots = new Set();
let active = 0;
let seq = 0;

function assertWritable(p) {
  if ([...locks].some((ranges) => ranges.some((range) => overlaps(range, p)))) {
    throw fail('PATH_BUSY', '相关路径正在操作，未执行写入，请完成后重试');
  }
}

async function withMove(source, target, perform) {
  return withRanges([source, target], perform);
}

async function withRanges(ranges, perform) {
  ranges.forEach(assertWritable);
  locks.add(ranges);
  try {
    return await perform();
  } finally {
    locks.delete(ranges);
  }
}

function removeFromIdle(slot) {
  const idx = idlePool.indexOf(slot);
  if (idx >= 0) idlePool.splice(idx, 1);
}

function releaseSlot(slot) {
  slot.current = null;
  if (slot.dead) return;
  try { slot.worker.unref(); } catch {}
  if (idlePool.length < MAX_IDLE_WORKERS) {
    idlePool.push(slot);
  } else {
    slot.dead = true;
    allSlots.delete(slot);
    try { slot.worker.terminate(); } catch {}
  }
}

function createSlot() {
  const worker = new Worker(WORKER_SCRIPT);
  const slot = { worker, current: null, dead: false };
  allSlots.add(slot);

  worker.on('message', (msg) => {
    const cur = slot.current;
    if (!cur || !msg || msg.reqId !== cur.reqId) return;
    // 进度消息与结果消息走同一条通道：按字段分发，不能把进度当结果消费掉。
    if (msg.progress) {
      if (typeof cur.onProgress === 'function') {
        try { cur.onProgress(msg.progress); } catch {}
      }
      return;
    }
    const err = msg.error
      ? Object.assign(fail(msg.errorCode, msg.error), {
          committed: msg.committed,
          pendingPath: msg.pendingPath,
          cleanupError: msg.cleanupError,
        })
      : null;
    const finish = cur.finish;
    releaseSlot(slot);
    finish(err, msg.result);
  });

  worker.on('error', (e) => {
    slot.dead = true;
    allSlots.delete(slot);
    removeFromIdle(slot);
    const cur = slot.current;
    slot.current = null;
    if (cur) cur.finish(e);
  });

  // 不因耗时强杀迁移 worker：原生移动若已提交，超时不能谎报“源仍原位”。
  worker.on('exit', () => {
    slot.dead = true;
    allSlots.delete(slot);
    removeFromIdle(slot);
    const cur = slot.current;
    slot.current = null;
    if (cur) cur.finish(fail('MOVE_UNCERTAIN', '路径worker未返回结果，请核对源与目标后重试'));
  });

  return slot;
}

function acquireSlot() {
  while (idlePool.length) {
    const slot = idlePool.pop();
    if (!slot.dead) {
      try { slot.worker.ref(); } catch {}
      return slot;
    }
  }
  return createSlot();
}

function run(op, args, onProgress) {
  if (active >= MAX_CONCURRENT) {
    return Promise.reject(fail('PATH_BUSY', '路径检查正在进行，请稍后重试'));
  }
  active++;
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      active--;
      if (error) reject(error);
      else resolve(result);
    };
    let slot;
    try {
      slot = acquireSlot();
    } catch (e) {
      finish(e);
      return;
    }
    const reqId = ++seq;
    slot.current = { reqId, onProgress, finish };
    try {
      slot.worker.postMessage({ reqId, op, args });
    } catch (e) {
      slot.dead = true;
      allSlots.delete(slot);
      slot.current = null;
      try { slot.worker.terminate(); } catch {}
      finish(e);
    }
  });
}

function warmup(journalRoot) {
  if (active > 0 || idlePool.length > 0) return;
  run('warmup', [journalRoot || null]).catch(() => {});
}

function dispose() {
  for (const slot of [...allSlots]) {
    slot.dead = true;
    allSlots.delete(slot);
    removeFromIdle(slot);
    try { slot.worker.terminate(); } catch {}
  }
}

module.exports = { run, withMove, withRanges, assertWritable, warmup, dispose };
