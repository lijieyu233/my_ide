// 常驻路径操作 Worker：摘要/备份/复制/删除涉及每项 stat、原字节和 Win32 元数据，
// 放到独立常驻线程执行，既不占用 Electron 主进程事件循环，又彻底省去每次操作冷起 Worker + 重载 koffi/DLL 的 50~120ms 开销。
const { parentPort } = require('worker_threads');
const mover = require('./path-move');
const pathCreate = require('./path-create');
const copyJournal = require('./copy-journal');

const COPY_METHODS = new Set([
  'prepare', 'commit', 'undo',
  'prepareDelete', 'commitDelete', 'undoDelete',
  'trashPlan', 'validateTrash',
  'list', 'listOverview', 'exportRecovery',
  'clear', 'clearFinished', 'ranges', 'location',
]);
const PATH_METHODS = new Set(['snapshot', 'rename', 'moveTo', 'relocate', 'create', 'undoCreate']);

function execute(op, args, report) {
  if (op === 'warmup') {
    const journalRoot = Array.isArray(args) ? args[0] : null;
    if (journalRoot && typeof copyJournal.warmup === 'function') {
      copyJournal.warmup(journalRoot);
    }
    return { ok: true };
  }
  if (op.startsWith('copy:')) {
    const method = op.slice(5);
    if (!COPY_METHODS.has(method)) throw Error('未知恢复操作');
    // 第三个参数才是 options：第二参是原生适配器，误传会把 {report} 当成 native。
    const service = copyJournal.createService(args[0], undefined, { report });
    return service[method](...args.slice(1));
  }
  if (!PATH_METHODS.has(op)) throw Error('未知路径操作');
  const service = ['create', 'undoCreate'].includes(op) ? pathCreate : mover;
  const strip = (value, index) => {
    if (!Array.isArray(value) || value.length <= index || !value[index] || typeof value[index] !== 'object') return value;
    const next = value.slice();
    next[index] = { ...next[index], report };
    return next;
  };
  if (op === 'rename') return service.rename(...strip(args, 2));
  if (op === 'relocate') return service.relocate(...strip(args, 2));
  if (op === 'moveTo') return service.moveTo(...strip(args, 2));
  return service[op](...args);
}

parentPort.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') return;
  const { reqId, op, args } = msg;
  // 长任务进度：只按节流上报「阶段 + 已完成/总数」，不传路径内容，避免高频 IPC 拖慢 worker。
  const report = (phase, done, total) => {
    try { parentPort.postMessage({ reqId, progress: { phase, done, total } }); } catch {}
  };
  try {
    const result = execute(op, args, report);
    parentPort.postMessage({ reqId, result });
  } catch (e) {
    parentPort.postMessage({
      reqId,
      error: String(e.message || e),
      errorCode: e.code || 'MOVE_FAILED',
      committed: e.committed,
      pendingPath: e.pendingPath,
      cleanupError: e.cleanupError,
    });
  }
});
