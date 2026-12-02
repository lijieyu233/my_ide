// tasks.js —— 项目任务列表（侧栏清单 Ctrl+9 + 主区 DAG 依赖图）
// 存储：项目根 .myide/tasks.json（随项目走、可进 git、换机器不丢）；
//       读到旧 localStorage 数据时自动迁移；文件写失败自动降级回 localStorage（数据不丢）
const Tasks = (() => {
  const bodyEl = document.getElementById('tasks-body');
  const countEl = document.getElementById('tasks-count');
  const inputEl = document.getElementById('tasks-new-input');
  const newBarEl = document.getElementById('tasks-new-bar');

  const visBtn = document.getElementById('tasks-vis');   // 单按钮三态可见度
  const undoBtn = document.getElementById('tasks-undo');
  const clearBtn = document.getElementById('tasks-clear');
  const dagPanelEl = document.getElementById('tasks-dag-panel');
  const dagBodyEl = document.getElementById('tasks-dag-body');
  const dagCountEl = document.getElementById('tasks-dag-count');
  const dagNewBtn = document.getElementById('tasks-dag-new');
  const tidyBtn = document.getElementById('tasks-dag-tidy');   // 一键整理：清手动位置回自动布局
  const focusBtn = document.getElementById('tasks-dag-focus'); // 聚焦模式退出 chip
  const critBtn = document.getElementById('tasks-dag-crit');  // 关键路径开关（048-6.1）
  const layoutBtn = document.getElementById('tasks-dag-layout'); // 布局切换：拓扑/泳道/甘特（048-P2）
  const aiBtn = document.getElementById('tasks-dag-ai');       // AI 分析（048-P2 AI 联动）
  const filterInputEl = document.getElementById('tasks-filter');     // 清单标题过滤（048-R12）
  const filterPrioEl = document.getElementById('tasks-filter-prio'); // 清单优先级筛选（048-R12）

  const LS_KEY = (p) => 'myide-tasks:' + p; // 旧存储 / 文件写失败时的降级存储
  const FILE = (p) => (p ? String(p).replace(/[\\/]+$/, '') + '/.myide/tasks.json' : null);
  const DIR_OF = (f) => f.slice(0, f.lastIndexOf('/'));
  const FOLD_KEY = 'myide-tasks-done-fold';  // 旧「已完成」分组折叠键：一次性迁移到 GROUP_FOLD_KEY
  const GROUP_FOLD_KEY = 'myide-tasks-group-fold'; // 各状态组收起态 {todo,doing,done}：仅侧栏清单展示层，不影响右侧依赖图
  const VIS_KEY = 'myide-tasks-vis';         // 可见度菜单：'all' | 'ready' | 'doing' | 'hideDone' | 'doneChain'
  const VIS_MODES = ['all', 'ready', 'doing', 'hideDone', 'doneChain'];
  const VIS_META = {
    all: { icon: '◉', label: '显示全部' },
    ready: { icon: '▶', label: '只看可执行' },
    doing: { icon: '◐', label: '只看进行中' },
    hideDone: { icon: '☑', label: '不显示已完成' },
    doneChain: { icon: '⊘', label: '隐藏完结链路' }, // 连通块内全 done 才整块隐藏；有一个未完成就整块显示
  };
  const VIS_SVG = {
    all: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.7 8s2.4-4.2 6.3-4.2S14.3 8 14.3 8s-2.4 4.2-6.3 4.2S1.7 8 1.7 8z"/><circle cx="8" cy="8" r="1.9"/></svg>',
    ready: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 3.2l8 4.8-8 4.8z"/></svg>',
    doing: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path class="fill" d="M8 2.5A5.5 5.5 0 0 1 8 13.5z"/></svg>',
    hideDone: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8s2.3-4 6-4 6 4 6 4-2.3 4-6 4-6-4-6-4z"/><path d="M3 13L13 3"/></svg>',
    doneChain: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.4"/><path d="M4.2 11.8L11.8 4.2"/></svg>',
  };
  const TK_IC = {
    close: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    closeSm: '<svg class="ic" style="width:11px;height:11px" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    checkBox: '<svg class="ic" style="width:12px;height:12px;display:inline-block;vertical-align:-2px;margin-right:3px" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M5.2 8.2l2 2 3.8-4.2"/></svg>',
    target: '<svg class="ic" style="width:12px;height:12px" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="2.3"/></svg>',
    chain: '<svg class="ic" style="width:11px;height:11px;display:inline-block;vertical-align:-1.5px;margin-right:2px" viewBox="0 0 16 16" aria-hidden="true"><path d="M6.4 9.6a2.6 2.6 0 0 0 3.9.3l1.9-1.9a2.6 2.6 0 0 0-3.7-3.7l-1.1 1.1"/><path d="M9.6 6.4a2.6 2.6 0 0 0-3.9-.3L3.8 8a2.6 2.6 0 0 0 3.7 3.7l1.1-1.1"/></svg>',
    chevRight: '<svg class="ic" style="width:10px;height:10px;display:inline-block;vertical-align:-1px" viewBox="0 0 16 16" aria-hidden="true"><path d="M6.2 4.4 9.8 8l-3.6 3.6"/></svg>',
    chevDown: '<svg class="ic" style="width:10px;height:10px;display:inline-block;vertical-align:-1px" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.4 6.2 8 9.8l3.6-3.6"/></svg>',
  };
  const READY_KEY = 'myide-tasks-ready-only';// 旧「只看可执行」键：仅做一次性迁移
  const HIDE_KEY = 'myide-tasks-hide-done';  // 旧「不显示已完成」键：仅做一次性迁移
  const STATUSES = ['todo', 'doing', 'done'];
  const PRIOS = ['low', 'normal', 'high'];

  let root = null;
  let tasks = [];
  let view = 'dag';        // 图视图常开（任务工具一打开就是依赖图；侧栏清单常驻对照）
  // 各状态组收起态：待办/进行中/已成都可独立收起（仅影响左侧清单，右侧依赖图照常显示）
  let groupFold = { todo: false, doing: false, done: false };
  {
    let loaded = null;
    try { loaded = JSON.parse(localStorage.getItem(GROUP_FOLD_KEY) || 'null'); } catch {}
    if (loaded && typeof loaded === 'object') {
      for (const k of ['todo', 'doing', 'done']) if (typeof loaded[k] === 'boolean') groupFold[k] = loaded[k];
    } else {
      try { groupFold.done = localStorage.getItem(FOLD_KEY) === '1'; } catch {} // 旧键一次性迁移
    }
  }
  let visMode = 'all';     // 单按钮循环：全部 → 只看可执行 → 不显示已完成 → 隐藏完结链路
  let focusId = null;       // 聚焦模式：只看此任务及关联（上下传导），null = 关
  // 048-6.1 关键路径：开关态 + 当前链（renderDag 每次重算；hover/测试要读）
  let critOn = false;
  try { critOn = localStorage.getItem('myide-tasks-crit') === '1'; } catch {}
  let critIds = [];        // 链上任务 id（有序）
  let critEdgeKeys = new Set(); // 'from→to' 相邻对
  // 048-R12 清单过滤（临时视图不持久化）
  let listFilter = '';
  let listPrio = 'all';
  // 048-P2 布局模式：'topo' 拓扑分层 | 'lane' 泳道（按状态）| 'gantt' 甘特（按最早开始时间排横条）
  const LAYOUTS = ['topo', 'lane', 'gantt'];
  const LAYOUT_META = {
    topo: { icon: '⛓', label: '拓扑布局' },
    lane: { icon: '☰', label: '泳道布局' },
    gantt: { icon: '▤', label: '甘特图' },
  };
  const LAYOUT_SVG = {
    topo: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="4.5" height="3.5" rx=".8"/><rect x="9.5" y="2.5" width="4.5" height="3.5" rx=".8"/><rect x="5.8" y="10" width="4.5" height="3.5" rx=".8"/><path d="M4.2 6v2h7.6V6M8 8v2"/></svg>',
    lane: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="2.8" rx=".7"/><rect x="2" y="6.6" width="12" height="2.8" rx=".7"/><rect x="2" y="10.7" width="12" height="2.8" rx=".7"/></svg>',
    gantt: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4h5M5.5 8h7M3.5 12h6" stroke-width="2"/></svg>',
  };
  let layoutMode = 'topo';
  try {
    const lm = localStorage.getItem('myide-tasks-layout');
    if (LAYOUTS.includes(lm)) layoutMode = lm;
  } catch {}
  // 048-P2 子任务折叠：折叠组集合（父任务 id）。折叠只影响展示（图+清单），不动数据
  const FOLD_KEY2 = 'myide-tasks-sub-fold';
  let subFolded = new Set();
  try {
    const raw = JSON.parse(localStorage.getItem(FOLD_KEY2) || '[]');
    if (Array.isArray(raw)) subFolded = new Set(raw.filter((x) => typeof x === 'string'));
  } catch {}
  function saveFold() { try { localStorage.setItem(FOLD_KEY2, JSON.stringify([...subFolded])); } catch {} }
  // 子任务分组（048-P2）：parentId 树。folded 时组内子任务不渲染（图上边转接到父节点）
  function childrenOf(pid) { return tasks.filter((t) => t.parentId === pid); }
  // 组内全部成员（父 + 全部后代，递归）
  function groupIds(pid) {
    const out = new Set([pid]);
    const walk = (p) => { for (const c of childrenOf(p)) { if (!out.has(c.id)) { out.add(c.id); walk(c.id); } } };
    walk(pid);
    return out;
  }
  let selId = null;        // 清单与图共享的选中项（双向联动；多选时的主选中）
  let selIds = new Set();  // 多选集合（Ctrl+点击 / 框选累计；Ctrl+C / Delete 对整组生效）
  let storeMode = 'file';  // 'file' | 'ls'
  const okDirs = new Set(); // 已确认存在的 .myide 目录（按路径记账：切项目后旧路径的记账不失效）
  let saveChain = Promise.resolve(); // 串行写：快速连续操作不乱序
  let generation = 0, requestId = 0, context = null;
  let loadState = 'ready', loadError = '';
  let loadPromise = Promise.resolve({ ok: true, source: 'empty' });
  const pendingWrites = new Map();
  // 两处都写失败也不能在切项目后丢掉内存；跨重启恢复版本仍由后续恢复包负责。
  const recovery = new Map();
  const isCurrent = (c) => !!c && c === context && c.root === root && c.generation === generation;
  function canEdit() {
    if (root && loadState === 'ready') return true;
    if (window.MI) MI.toast(loadState === 'loading' ? '任务正在载入，请稍后再操作' : (loadError || '请先打开项目'), 'err');
    return false;
  }
  function ownsEdit(c, original) {
    if (!isCurrent(c) || (original && byId(original.id) !== original)) return false;
    return canEdit();
  }
  // ---------- 统一撤销/重做（048-5.2）----------
  // 快照式命令栈：每个写操作在 save 前把「操作后」的全量深拷贝压栈（数据量小，最简单可靠）。
  // hist[0] = 载入时的初始态；undo = histIdx-- 恢复上一快照，redo = histIdx++。
  // 旧「删除回收栈 undoStack」已并入：删除也只是普通一次快照，依赖引用随快照整体恢复。
  let hist = [], histIdx = -1; // 上限 50
  const HIST_MAX = 50;
  function pushHist(label) {
    hist = hist.slice(0, histIdx + 1); // undo 中途的新操作：丢弃 redo 分支
    hist.push({ label, tasks: JSON.parse(JSON.stringify(tasks)) });
    if (hist.length > HIST_MAX) hist.shift();
    histIdx = hist.length - 1;
  }
  function resetHist() { hist = []; histIdx = -1; }
  // 恢复快照：深拷贝落地（不能直接引用栈内对象，后续写操作会污染历史）
  function restoreSnap(list) {
    tasks = JSON.parse(JSON.stringify(list));
    // 选中/聚焦指向已不存在的任务时清掉
    if (selId && !byId(selId)) selId = null;
    selIds = new Set([...selIds].filter((x) => byId(x)));
    if (focusId && !byId(focusId)) focusId = null;
    save(); render();
  }
  function undoHist() {
    if (!canEdit()) return null;
    if (histIdx <= 0) return null;
    const undone = hist[histIdx].label; // 正在撤销的操作
    histIdx--;
    restoreSnap(hist[histIdx].tasks);
    return undone;
  }
  function redoHist() {
    if (!canEdit()) return null;
    if (histIdx >= hist.length - 1) return null;
    histIdx++;
    restoreSnap(hist[histIdx].tasks);
    return hist[histIdx].label;
  }
  const lastPos = new Map(); // 最近一次渲染各节点的画布坐标（前后继任务就近落位用）
  let curLay = null;         // 最近一次 renderDag 的布局结果（框选命中计算用；监听挂常驻容器，需跨渲染取）
  // ---------- 画布缩放（048-5.1）----------
  // 缩放 = 布局尺寸缩放：viewBox 恒为逻辑尺寸，width/height 属性 = 逻辑 × zoom。
  // 这样滚动条随缩放自然出现，grow 扩画布只改逻辑尺寸、属性同步乘即可。
  const ZOOM_KEY = 'myide-tasks-zoom';
  const ZOOM_MIN = 0.25, ZOOM_MAX = 2, ZOOM_STEP = 1.1;
  let zoom = 1;
  try {
    const z = parseFloat(localStorage.getItem(ZOOM_KEY) || '');
    if (z) zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
  } catch {}
  let spaceDown = false;   // 空格按住 = 抓手平移模式
  let curSvg = null;       // 当前渲染的 svg（常驻容器上的监听需跨渲染访问它）
  let miniEl = null;       // 小地图容器（5.3）
  let lastMouse = { x: 0, y: 0 }; // 最近一次鼠标屏幕位置（新建任务就近落位用）
  document.addEventListener('mousemove', (e) => {
    lastMouse.x = e.clientX; lastMouse.y = e.clientY;
  }, { passive: true });
  // 无极画布：画布逻辑区域是「粘滞」的 —— 只随内容/滚动增长，不随内容缩小回缩。
  // 纯内容包围盒会把滚动范围钳死在最左上~最右下节点之间（「永远保持任务框范围」的根因）；
  // 粘滞区域 + 滚动逼近边缘自动扩展（extendCanvas）→ 四个方向都滚不到头。
  let cvs = { x: 0, y: 0, w: 0, h: 0 };
  let cvsInit = false;     // 首次渲染/重载数据时按内容包围盒初始化
  let miniRaf = 0;

  (function initVisMode() {
    let m = null;
    try { m = localStorage.getItem(VIS_KEY); } catch {}
    if (VIS_MODES.includes(m)) { visMode = m; return; }
    // 旧的两个独立开关 → 一次性迁移进三态
    let r = false, h = false;
    try { r = localStorage.getItem(READY_KEY) === '1'; } catch {}
    try { h = localStorage.getItem(HIDE_KEY) === '1'; } catch {}
    visMode = r ? 'ready' : (h ? 'hideDone' : 'all');
    try { localStorage.setItem(VIS_KEY, visMode); } catch {}
  })();

  // ---------- 小工具 ----------
  function esc(s) {
    const d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML;
  }
  // 新建无依赖任务的就近落位：鼠标在画布上 → 鼠标处；鼠标不在画布（如侧栏输入框
  // 创建）→ 当前视口中心。不再落进自动布局的链尾远处（用户：创建的任务应该靠近
  // 鼠标位置）。图不可见 / 无布局（jsdom）时返回 null，回落自动布局。
  function nearMousePos() {
    if (!dagBodyEl || !curSvg || !curSvg.isConnected) return null;
    if (dagPanelEl && dagPanelEl.classList.contains('hidden')) return null;
    const sr = curSvg.getBoundingClientRect();
    if (!sr.width || !sr.height) return null;
    const br = dagBodyEl.getBoundingClientRect();
    const inBody = lastMouse.x >= br.left && lastMouse.x <= br.right
      && lastMouse.y >= br.top && lastMouse.y <= br.bottom;
    const px = inBody ? lastMouse.x : br.left + br.width / 2;
    const py = inBody ? lastMouse.y : br.top + br.height / 2;
    const vb = vbSize(curSvg);
    return {
      x: (px - sr.left) * vb.w / sr.width + vb.x,
      y: (py - sr.top) * vb.h / sr.height + vb.y,
    };
  }
  function clip(s, n) {
    const str = String(s || '');
    return str.length > n ? str.slice(0, n - 1) + '…' : str;
  }
  function newId() {
    return 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  }
  const byId = (id) => tasks.find((t) => t.id === id) || null;
  const touch = (t) => { t.updatedAt = Date.now(); };

  // ---------- 存储 ----------
  function parseStore(raw) {
    let d;
    try { d = JSON.parse(raw); } catch { return { ok: false, errorCode: 'INVALID_JSON' }; }
    if (d?.version != null && d.version !== 1 && d.version !== 2) return { ok: false, errorCode: 'UNKNOWN_VERSION' };
    if (!d || !Array.isArray(d.tasks)) return { ok: false, errorCode: 'INVALID_TASKS' };
    if (d.version === 2 && (typeof d.datasetId !== 'string' || !d.datasetId || !Number.isSafeInteger(d.revision) || d.revision < 0 || typeof d.pendingFileWrite !== 'boolean')) return { ok: false, errorCode: 'INVALID_TASKS' };
    if (d.tasks.some(t => !t || typeof t !== 'object' || Array.isArray(t))) return { ok: false, errorCode: 'INVALID_TASKS' };
    const data = validate(d.tasks);
    const changed = d.tasks.filter((t, i) => t.id !== data[i]?.id || JSON.stringify(t.deps || []) !== JSON.stringify(data[i]?.deps || []) || (t.parentId || null) !== data[i]?.parentId).length;
    return { ok: true, data, envelope: d, report: changed ? '已修正 ' + changed + ' 项重复标识、无效引用或循环关系；写回前会先备份原文' : '' };
  }
  function readLs(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw == null ? { ok: true, raw: null, data: [] } : { ...parseStore(raw), raw };
    } catch { return { ok: false, errorCode: 'LOCAL_READ_FAILED' }; }
  }
  const newDatasetId = () => window.crypto?.randomUUID?.() || 'tasks-' + Date.now().toString(36) + Math.random().toString(36).slice(2);
  function adoptEnvelope(c, parsed) {
    c.store.datasetId = parsed.envelope.datasetId || c.store.datasetId;
    c.store.logicalRevision = parsed.envelope.revision || 0;
    c.report = parsed.report || (parsed.envelope.version !== 2 ? '旧版任务已载入；首次保存会先备份原文再升级' : '');
  }
  function recoveryChoice(c, disk, candidate, reason, listed) {
    c.choice = { disk, candidate, listed, reason };
    loadState = 'recovery'; loadError = reason;
    tasks = disk?.parsed?.data || candidate?.parsed?.data || [];
    resetHist(); render();
    return { ok: false, errorCode: 'RECOVERY_CHOICE', recoveryState: reason };
  }
  async function loadDurable(c) {
    let r, listed;
    try { r = await myIDE.fs.readFile(c.store.f); } catch { r = { errorCode: 'READ_FAILED' }; }
    if (!isCurrent(c)) return { ok: false, obsolete: true };
    try { listed = await myIDE.tasks.inspect(c.root); } catch { listed = { errorCode: 'RECOVERY_READ_FAILED' }; }
    if (!isCurrent(c)) return { ok: false, obsolete: true };
    const disk = r?.content != null && !r.error ? { raw: r.content, parsed: parseStore(r.content), version: r.version } : null;
    const absent = r?.errorCode === 'ENOENT' || r?.version?.absent;
    c.store.version = disk?.version || (absent ? r.version : null);
    c.disk = disk;
    const legacy = readLs(c.store.key);
    const memory = recovery.get(c.root);
    const candidates = [];
    for (const source of [memory && { raw: memory.raw, kind: 'memory' }, legacy.raw != null && { raw: legacy.raw, kind: 'legacy' }, listed?.latest]) {
      if (!source) continue;
      const parsed = parseStore(source.raw);
      if (parsed.ok) candidates.push({ ...source, parsed });
    }
    // 同一个数据集可按应用 revision 排序；无来源版本的v1和不同数据集不按时间猜测。
    const pending = candidates.filter(v => v.kind !== 'confirmed' || !disk?.parsed?.ok);
    let candidate = pending[0] || null;
    for (const p of pending.slice(1)) {
      if (p.parsed.envelope.datasetId && p.parsed.envelope.datasetId === candidate?.parsed.envelope.datasetId
        && p.parsed.envelope.revision > candidate.parsed.envelope.revision) candidate = p;
      else if (JSON.stringify(p.parsed.data) !== JSON.stringify(candidate?.parsed.data) && p.parsed.envelope.datasetId !== candidate?.parsed.envelope.datasetId) {
        return recoveryChoice(c, disk, candidate, '发现多份来源不同的本机任务，请查看后选择；全部来源仍保留', listed);
      }
    }
    if (!disk?.parsed.ok && disk) return recoveryChoice(c, disk, candidate, '任务文件损坏或版本暂不支持，原文件已保留；可查看备份与恢复副本', listed);
    if (!listed?.ok || listed.errors?.length || !legacy.ok) return recoveryChoice(c, disk, candidate, '恢复来源读取或校验失败，已暂停修改；请查看数据后重试', listed);
    if (disk?.parsed.ok) {
      adoptEnvelope(c, disk.parsed);
      if (candidate) {
        const d = disk.parsed.envelope, p = candidate.parsed.envelope;
        const sameData = JSON.stringify(d.tasks) === JSON.stringify(p.tasks);
        if (!sameData && (!p.datasetId || d.datasetId && p.datasetId !== d.datasetId || !candidate.baseFileVersion && !p.baseFileVersion
          || (candidate.baseFileVersion || p.baseFileVersion)?.hash !== disk.version?.hash)) {
          return recoveryChoice(c, disk, candidate, '项目文件与本机副本不同，两份均保留；请查看后选择继续使用哪份', listed);
        }
        if (!sameData) {
          adoptEnvelope(c, candidate.parsed);
          if (candidate.localOnly) {
            c.store.mode = 'ls';
            return finishLoad(c, candidate.parsed.data, 'fallback');
          }
          const result = await enqueueSave(JSON.stringify({ version: 1, tasks: candidate.parsed.data }), c);
          if (!isCurrent(c)) return { ok: false, obsolete: true };
          return { ...finishLoad(c, candidate.parsed.data, result.destination === 'file' ? 'file' : 'fallback'), saveResult: result };
        }
      }
      return finishLoad(c, disk.parsed.data, 'file');
    }
    if (!absent && !candidate) return failLoad(c, r?.errorCode || 'READ_FAILED');
    if (candidate) {
      adoptEnvelope(c, candidate.parsed);
      if (!absent) c.store.mode = 'ls';
      const result = await enqueueSave(JSON.stringify({ version: 1, tasks: candidate.parsed.data }), c, candidate.kind === 'legacy' ? candidate.raw : undefined);
      if (!isCurrent(c)) return { ok: false, obsolete: true };
      return { ...finishLoad(c, candidate.parsed.data, result.destination === 'file' ? 'file' : 'fallback'), saveResult: result };
    }
    return finishLoad(c, [], 'empty');
  }
  async function chooseRecovery(source, owner = context) {
    if (!isCurrent(owner) || !owner.choice) return { ok: false, obsolete: true };
    const choice = owner.choice, selected = source === 'file' ? choice.disk : choice.candidate;
    if (!selected?.parsed?.ok) return { ok: false, errorCode: 'INVALID_TASKS' };
    const legacy = readLs(owner.store.key);
    if (legacy.ok && legacy.raw != null && source === 'file') {
      const kept = await myIDE.tasks.save(owner.root, legacy.raw, null, true);
      if (!isCurrent(owner)) return { ok: false, obsolete: true };
      if (!kept?.ok) return { ok: false, errorCode: kept?.errorCode || 'RECOVERY_WRITE_FAILED' };
    }
    adoptEnvelope(owner, selected.parsed);
    // 明确选择仍保持两份备份。选择本机副本先本地继续，写回项目另有确认按钮。
    if (source === 'local') owner.store.mode = 'ls';
    owner.store.logicalRevision = Math.max(owner.store.logicalRevision, choice.candidate?.parsed?.envelope.revision || 0, choice.disk?.parsed?.envelope.revision || 0);
    loadState = 'loading'; render();
    const result = await enqueueSave(JSON.stringify({ version: 1, tasks: selected.parsed.data }), owner);
    if (!isCurrent(owner)) return { ok: false, obsolete: true, saveResult: result };
    if (result.destination === 'file' && legacy.raw != null) {
      try { if (localStorage.getItem(owner.store.key) === legacy.raw) localStorage.removeItem(owner.store.key); } catch {}
    }
    owner.choice = null;
    return { ...finishLoad(owner, selected.parsed.data, result.destination === 'file' ? 'file' : 'fallback'), saveResult: result };
  }
  async function openRecovery() {
    const owner = context;
    if (!owner?.root || !window.myIDE?.tasks) return;
    let listed;
    try { listed = await myIDE.tasks.list(owner.root); } catch { listed = { errorCode: 'RECOVERY_READ_FAILED' }; }
    if (!isCurrent(owner)) return;
    const box = document.createElement('div'); box.className = 'tk-recovery'; box.dataset.selfEsc = '1';
    const heading = document.createElement('div'); heading.className = 'm-head'; heading.innerHTML = '<span>任务恢复</span><button type="button" class="x" aria-label="关闭">' + TK_IC.close + '</button>';
    const body = document.createElement('div'); body.className = 'm-body';
    const project = document.createElement('div'); project.className = 'tk-recovery-project'; project.textContent = owner.root;
    const notice = document.createElement('p'); notice.textContent = owner.choice?.reason || '查看保留的任务原文。恢复到项目会先备份当前文件，再检查版本；备份失败时不会替换。';
    const sources = document.createElement('div'); sources.className = 'tk-recovery-sources';
    const columns = document.createElement('div'); columns.className = 'tk-recovery-columns';
    const taskColumns = document.createElement('div'); taskColumns.className = 'tk-recovery-columns';
    const diskSummary = document.createElement('div'), localSummary = document.createElement('div'); taskColumns.append(diskSummary, localSummary);
    const describe = (host, label, raw) => {
      host.replaceChildren(); const heading = document.createElement('strong'); heading.textContent = label; host.appendChild(heading);
      const parsed = raw && parseStore(raw), p = document.createElement('p');
      p.textContent = parsed?.ok ? parsed.data.length + ' 个任务' : '当前没有可直接使用的任务数据，原文仍保留'; host.appendChild(p);
      if (parsed?.ok) {
        const list = document.createElement('ul'); list.className = 'tk-recovery-task-list';
        for (const task of parsed.data.slice(0, 100)) {
          const li = document.createElement('li'); li.textContent = task.title + ' · ' + ({ todo: '待办', doing: '进行中', done: '已完成' })[task.status];
          if (task.note) li.title = task.note; list.appendChild(li);
        }
        if (parsed.data.length > 100) { const li = document.createElement('li'); li.textContent = '其余 ' + (parsed.data.length - 100) + ' 个任务可在原文中查看'; list.appendChild(li); }
        host.appendChild(list);
      }
    };
    const makeText = (label, raw) => {
      const wrap = document.createElement('label'); wrap.textContent = label;
      const text = document.createElement('textarea'); text.readOnly = true; text.spellcheck = false; text.value = raw || '当前无法读取';
      text.setAttribute('aria-label', label); wrap.appendChild(text); columns.appendChild(wrap); return text;
    };
    const diskText = makeText('项目文件原文', owner.choice?.disk?.raw || owner.disk?.raw);
    const localText = makeText('本机副本原文', owner.choice?.candidate?.raw);
    describe(diskSummary, '项目文件', owner.choice?.disk?.raw || owner.disk?.raw);
    describe(localSummary, '本机副本', owner.choice?.candidate?.raw);
    const rawDetails = document.createElement('details'), rawTitle = document.createElement('summary'); rawTitle.textContent = '查看 JSON 原文'; rawDetails.append(rawTitle, columns);
    const status = document.createElement('div'); status.setAttribute('role', 'status'); status.className = 'tk-recovery-status';
    const foot = document.createElement('div'); foot.className = 'm-foot';
    const close = () => {
      if (Modal.stack?.includes(box)) {
        const i = Modal.stack.indexOf(box); Modal.stack.splice(i, 1); box.remove();
        if (!Modal.stack.length) document.getElementById('modal-mask')?.classList.add('hidden');
      } else box.remove();
      document.removeEventListener('keydown', onKey);
    };
    const onKey = e => { if (Modal.stack?.at(-1) === box && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    box.onModalHide = () => document.removeEventListener('keydown', onKey); const headClose = heading.querySelector('.x'); if (headClose) headClose.onclick = close;
    const button = (label, fn, host = foot) => {
      const b = document.createElement('button'); b.className = 'tb-btn'; b.textContent = label;
      b.onclick = async () => {
        if (!isCurrent(owner) || !box.isConnected || Modal.stack?.at(-1) !== box) return;
        b.disabled = true;
        try {
          await fn();
          if (host === sources && box.isConnected) {
            for (const other of sources.querySelectorAll('button')) other.setAttribute('aria-pressed', String(other === b));
          }
        } catch (e) { status.textContent = '操作失败，数据仍保留：' + String(e.message || e); }
        finally { if (b.isConnected) b.disabled = false; }
      };
      host.appendChild(b); return b;
    };
    if (owner.choice?.disk?.parsed?.ok) button('继续使用项目文件', async () => {
      const r = await chooseRecovery('file', owner); if (r.ok) close(); else status.textContent = '选择未完成：' + (r.errorCode || '请重试');
    });
    let selected = owner.choice?.candidate || null;
    button('使用本机副本', async () => {
      const parsed = selected?.raw && parseStore(selected.raw);
      if (!parsed?.ok) { status.textContent = '先选择有效的任务副本'; return; }
      owner.choice = { disk: owner.disk, candidate: { ...selected, parsed } };
      const r = await chooseRecovery('local', owner); if (r.ok) close(); else status.textContent = '选择未完成：' + (r.errorCode || '请重试');
    });
    button('复制项目原文', () => MI.copyText(diskText.value));
    button('复制本机原文', () => MI.copyText(localText.value));
    button('恢复到项目', async () => {
      if (!selected?.id || !parseStore(localText.value).ok) { status.textContent = '先选择有效的恢复记录'; return; }
      if (owner.disk?.parsed?.errorCode === 'UNKNOWN_VERSION' || owner.choice?.disk?.parsed?.errorCode === 'UNKNOWN_VERSION') { status.textContent = '未来版本文件保持只读，请另存副本'; return; }
      const revision = owner.store.revision;
      const yes = await Modal.confirm('恢复任务到项目', '将选中的恢复数据写回项目任务文件？当前文件会先保留原字节备份。');
      if (!yes || !isCurrent(owner) || revision !== owner.store.revision || !box.isConnected) return;
      loadState = 'loading'; render();
      const r = await myIDE.tasks.restore(owner.root, selected.id, owner.store.version);
      if (!isCurrent(owner)) return;
      if (r?.ok && r.destination === 'file') { recovery.delete(owner.root); close(); await reload(); }
      else {
        loadState = owner.choice ? 'recovery' : 'ready'; render();
        status.textContent = '恢复未写入项目，原文件和副本均保留：' + (r?.fileErrorCode || r?.errorCode || '请重试');
      }
    });
    button('另存副本', async () => {
      if (!selected?.id) { status.textContent = '先选择恢复记录'; return; }
      const target = await myIDE.fs.pickSave('另存任务恢复副本', 'tasks-recovery.json', [{ name: 'JSON', extensions: ['json'] }]);
      if (!target || !isCurrent(owner) || !box.isConnected) return;
      const r = await myIDE.tasks.exportCopy(owner.root, selected.id, target);
      if (isCurrent(owner)) status.textContent = r?.ok ? '副本已保存：' + target : '另存失败，来源仍保留：' + (r?.errorCode || '请重试');
    });
    button('关闭', close);
    if (owner.choice?.candidate) button('当前本机副本', () => { selected = owner.choice.candidate; localText.value = selected.raw; describe(localSummary, '本机副本', selected.raw); }, sources);
    const legacy = readLs(owner.store.key);
    if (legacy.raw != null) button('旧本地数据', () => { selected = { raw: legacy.raw }; localText.value = legacy.raw; describe(localSummary, '旧本地数据', legacy.raw); }, sources);
    for (const row of listed?.records || []) {
      button((row.kind === 'original' ? '原文件备份' : row.kind === 'pending' ? '未落盘副本' : '已保存快照') + ' · ' + new Date(row.createdAt).toLocaleString(), async () => {
        const r = await myIDE.tasks.read(owner.root, row.id);
        if (!isCurrent(owner) || !box.isConnected) return;
        if (!r?.ok) { status.textContent = '记录读取失败：' + (r?.errorCode || '请重试'); return; }
        selected = r; localText.value = r.readErrorCode ? '原文件含非文本字节，请用“另存副本”保留完整原字节' : r.raw;
        describe(localSummary, row.kind === 'original' ? '原文件备份' : '本机副本', r.raw);
        const parsed = parseStore(r.raw); status.textContent = parsed.ok ? (parsed.report || '记录校验通过，' + parsed.data.length + ' 个任务') : '原字节备份可另存，当前内容不能直接作为任务恢复';
      }, sources);
    }
    if (!listed?.ok || listed.errors?.length) status.textContent = '部分恢复记录读取或校验失败，已保留文件，请另存取证后检查';
    body.append(project, notice, sources, taskColumns, rawDetails, status); box.append(heading, body, foot);
    Modal.show(box); document.addEventListener('keydown', onKey);
    foot.querySelector('button')?.focus();
  }
  function failLoad(c, errorCode) {
    if (!isCurrent(c)) return { ok: false, obsolete: true };
    loadState = 'error';
    loadError = errorCode === 'UNKNOWN_VERSION' ? '任务文件版本暂不支持，已暂停修改并保留原文件'
      : errorCode === 'SOURCE_CHANGED' ? '迁移期间本地任务数据已变化，已暂停修改并保留来源' : '任务载入失败，已暂停修改并保留原数据';
    c.errorCode = errorCode;
    render();
    return { ok: false, errorCode };
  }
  function finishLoad(c, data, source) {
    if (!isCurrent(c)) return { ok: false, obsolete: true };
    tasks = data;
    storeMode = c.store.mode;
    loadState = 'ready'; loadError = '';
    resetHist(); pushHist('载入');
    render();
    return { ok: true, source, data, fileVersion: c.store.version };
  }
  async function load(c) {
    const f = c.store.f;
    // 同路径已入队的写先结束；否则重载可能读到旧正文，随后拿新版本覆盖刚保存的数据。
    const pending = pendingWrites.get(f);
    if (pending) {
      await pending;
      if (!isCurrent(c)) return { ok: false, obsolete: true };
    }
    if (c.root && window.myIDE?.tasks) return loadDurable(c);
    let r;
    if (f && window.myIDE && myIDE.fs) {
      try { r = await myIDE.fs.readFile(f); } catch { r = { errorCode: 'READ_FAILED' }; }
      if (!isCurrent(c)) return { ok: false, obsolete: true };
      if (r && r.content != null && !r.error) {
        const parsed = parseStore(r.content);
        if (!parsed.ok) return failLoad(c, parsed.errorCode);
        c.store.version = r.version;
        okDirs.add(DIR_OF(f));
        const kept = recovery.get(c.root);
        if (kept) {
          c.store.mode = kept.result.destination === 'fallback' ? 'ls' : 'file';
          c.store.result = kept.result;
          return finishLoad(c, parseStore(kept.raw).data, 'memory');
        }
        return finishLoad(c, parsed.data, 'file');
      }
      if (!r || !(r.errorCode === 'ENOENT' || r.version && r.version.absent)) return failLoad(c, r && r.errorCode || 'READ_FAILED');
      c.store.version = r.version;
    } else c.store.mode = 'ls';
    const kept = recovery.get(c.root);
    if (kept) {
      c.store.mode = kept.result.destination === 'fallback' ? 'ls' : c.store.mode;
      c.store.result = kept.result;
      return finishLoad(c, parseStore(kept.raw).data, 'memory');
    }
    const legacy = readLs(c.store.key);
    if (!legacy.ok) return failLoad(c, legacy.errorCode);
    if (f && c.store.mode === 'file' && legacy.raw != null) {
      const data = JSON.stringify({ version: 1, tasks: legacy.data });
      const result = await enqueueSave(data, c, legacy.raw);
      if (!isCurrent(c)) return { ok: false, obsolete: true, saveResult: result };
      if (result.errorCode === 'SOURCE_CHANGED') {
        tasks = legacy.data;
        return { ...failLoad(c, 'SOURCE_CHANGED'), saveResult: result };
      }
      // 不能用一次可变的 storeMode 当迁移凭证，更不能在 await 后重新找当前项目键。
      if (result.ok && result.destination === 'file') {
        try { if (localStorage.getItem(c.store.key) === legacy.raw) localStorage.removeItem(c.store.key); } catch {}
      }
      return { ...finishLoad(c, legacy.data, result.destination === 'file' ? 'file' : 'fallback'), saveResult: result };
    }
    return finishLoad(c, legacy.data, legacy.raw == null ? 'empty' : 'fallback');
  }
  function save() {
    if (!canEdit()) return Promise.resolve({ ok: false, destination: null, errorCode: 'TASKS_NOT_READY' });
    return enqueueSave(JSON.stringify({ version: 1, tasks }), context);
  }
  function enqueueSave(data, c, sourceRaw) {
    const store = c.store;
    const revision = ++store.revision;
    if (window.myIDE?.tasks) {
      const d = JSON.parse(data);
      data = JSON.stringify({ version: 2, datasetId: store.datasetId, revision: ++store.logicalRevision,
        baseFileVersion: store.version, pendingFileWrite: true, tasks: d.tasks });
    }
    store.result = { ok: false, destination: null, pending: true, revision };
    saveChain = saveChain.then(() => writeStore(data, store, revision, sourceRaw)).then((result) => {
      if (revision === store.revision) store.result = result;
      // 来源已更新时保留新来源；旧候选只用于本次只读导出。
      if (result.errorCode !== 'SOURCE_CHANGED') {
        if (result.destination !== 'file') recovery.set(c.root, { raw: data, result });
        else recovery.delete(c.root);
      }
      if (isCurrent(c) && revision === store.revision) {
        storeMode = store.mode;
        if (result.destination === 'file') c.report = '';
        renderStoreState();
        if (!result.ok && window.MI) MI.toast('任务保存失败，修改仍在内存中，请重试或复制导出', 'err');
      }
      return result;
    });
    pendingWrites.set(store.f, saveChain);
    const pending = saveChain;
    pending.then(() => { if (pendingWrites.get(store.f) === pending) pendingWrites.delete(store.f); });
    if (isCurrent(c)) renderStoreState();
    return saveChain;
  }
  async function writeStore(data, store, revision, sourceRaw) {
    const f = store.f;
    let errorCode = 'FILE_UNAVAILABLE';
    if (window.myIDE?.tasks) {
      let r;
      try {
        if (sourceRaw !== undefined && localStorage.getItem(store.key) !== sourceRaw) return { ok: false, destination: null, revision, errorCode: 'SOURCE_CHANGED' };
        r = await myIDE.tasks.save(store.root, data, store.version, store.mode === 'ls');
      } catch { r = { errorCode: 'RECOVERY_WRITE_FAILED' }; }
      if (r?.ok) {
        if (r.destination === 'file') {
          store.version = r.version; store.mode = 'file';
          try {
            const local = localStorage.getItem(store.key), d = local && parseStore(local);
            if (local === sourceRaw || d?.ok && d.envelope.datasetId === store.datasetId && d.envelope.revision <= JSON.parse(data).revision) localStorage.removeItem(store.key);
          } catch {}
        } else store.mode = 'ls';
        store.recoveryWarning = r.recoveryWarning;
        return { ...r, revision };
      }
      errorCode = r?.errorCode || 'RECOVERY_WRITE_FAILED';
      // 恢复目录失效时仍尝试本地保全，但不能冒充独立恢复备份已成功。
      try {
        localStorage.setItem(store.key, data); store.mode = 'ls';
        return { ok: true, destination: 'fallback', pathOrKey: store.key, revision, recoveryWarning: errorCode };
      } catch { return { ok: false, destination: null, revision, errorCode: 'LOCAL_WRITE_FAILED', recoveryWarning: errorCode }; }
    }
    if (store.mode !== 'ls' && f && window.myIDE && myIDE.fs) {
      try {
        const dir = DIR_OF(f);
        if (!okDirs.has(dir)) {
          const made = await myIDE.fs.mkdir(dir);
          if (!made || !made.ok) throw Object.assign(new Error('mkdir failed'), { code: made && made.errorCode });
          okDirs.add(dir);
        }
        let r = await myIDE.fs.writeFile(f, data, undefined, { expectedVersion: store.version });
        if (r && r.errorCode === 'ENOENT') {
          const made = await myIDE.fs.mkdir(dir);
          if (made && made.ok) r = await myIDE.fs.writeFile(f, data, undefined, { expectedVersion: store.version });
        }
        if (r && r.ok) {
          store.version = r.version;
          return { ok: true, destination: 'file', pathOrKey: f, revision };
        }
        errorCode = r && r.errorCode || 'FILE_WRITE_FAILED';
      } catch (e) { errorCode = e.code || 'FILE_WRITE_FAILED'; }
    }
    try {
      // 迁移失败时也不能用旧快照覆盖另一个窗口刚更新的来源。
      if (sourceRaw !== undefined && localStorage.getItem(store.key) !== sourceRaw) {
        return { ok: false, destination: null, revision, errorCode: 'SOURCE_CHANGED', fileErrorCode: errorCode };
      }
      localStorage.setItem(store.key, data);
      store.mode = 'ls';
      return { ok: true, destination: 'fallback', pathOrKey: store.key, revision, fileErrorCode: errorCode };
    } catch {
      return { ok: false, destination: null, revision, errorCode: 'LOCAL_WRITE_FAILED', fileErrorCode: errorCode };
    }
  }
  function exportData() {
    return JSON.stringify({ version: 1, tasks }, null, 2);
  }
  async function copyExport() {
    try {
      await MI.copyText(exportData());
      MI.toast('已复制任务数据，请粘贴到文件保存', 'ok');
    } catch {
      if (window.MI) MI.toast('复制失败，任务数据仍保留，请重试', 'err');
    }
  }
  function renderStoreState() {
    const owner = context;
    const result = context && context.store.result;
    const text = loadState === 'loading' ? '正在载入任务…' : loadState === 'recovery' ? loadError : loadState === 'error' ? loadError
      : result && result.pending ? '正在保存任务…' : result && !result.ok ? '任务未保存，修改仍在内存中'
        : result?.recoveryWarning ? '独立恢复备份失败，请复制导出；' + (storeMode === 'ls' ? '任务只存本地' : '项目文件已保存')
          : storeMode === 'ls' && root ? '任务已存本地，不随项目目录' : owner?.report || '';
    for (const host of [bodyEl, dagBodyEl]) {
      if (!host) continue;
      for (const old of host.querySelectorAll(':scope > .tk-store-state')) old.remove();
      if (!text) continue;
      const box = document.createElement('div');
      box.className = 'tk-store-state';
      box.setAttribute('role', 'status');
      const label = document.createElement('span'); label.textContent = text;
      box.appendChild(label);
      if (loadState !== 'loading') {
        if (owner?.choice) {
          const compare = document.createElement('button'); compare.className = 'tb-btn'; compare.textContent = '查看恢复数据';
          compare.onclick = () => { if (isCurrent(owner)) openRecovery(); }; box.appendChild(compare);
        }
        const retry = document.createElement('button'); retry.className = 'tb-btn'; retry.textContent = '重试';
        retry.onclick = () => {
          if (!isCurrent(owner)) return;
          if (loadState === 'error' || loadState === 'recovery') return reload();
          if (context && context.store.mode === 'ls') context.store.mode = 'file';
          return save();
        };
        box.appendChild(retry);
        if (tasks.length) {
          const exp = document.createElement('button'); exp.className = 'tb-btn'; exp.textContent = '复制导出';
          exp.onclick = () => { if (isCurrent(owner)) return copyExport(); }; box.appendChild(exp);
        }
      }
      host.prepend(box);
    }
  }

  // 读入清洗：结构补全 + deps 只引用存在的 id + 断环（外来数据/手工改文件的唯一防线）
  function validate(list) {
    const src = Array.isArray(list) ? list : [];
    const out = [];
    const ids = new Set();
    const rawDeps = new Map();
    for (const raw of src) {
      if (!raw || typeof raw !== 'object') continue;
      let id = typeof raw.id === 'string' && raw.id ? raw.id : newId();
      while (ids.has(id)) id = newId();
      ids.add(id);
      const st = STATUSES.includes(raw.status) ? raw.status : 'todo';
      out.push({
        id,
        title: String(raw.title || '未命名任务').slice(0, 500),
        note: typeof raw.note === 'string' ? raw.note : '',
        ...(typeof raw.owner==='string'?{owner:raw.owner.slice(0,200)}:{}),
        ...(typeof raw.dueDate==='string'?{dueDate:raw.dueDate.slice(0,100)}:{}),
        ...(Array.isArray(raw.files)?{files:raw.files.filter(p=>typeof p==='string').slice(0,200)}:{}),
        status: st,
        priority: PRIOS.includes(raw.priority) ? raw.priority : 'normal',
        deps: [], // 下一步统一清洗（此时部分 id 可能尚未登记）
        createdAt: Number(raw.createdAt) || Date.now(),
        updatedAt: Number(raw.updatedAt) || Number(raw.createdAt) || Date.now(),
        doneAt: st === 'done' ? (Number(raw.doneAt) || Date.now()) : null,
        // 048-P2 子任务：父任务引用（清洗统一做，此处先原样带出）
        parentId: (typeof raw.parentId === 'string' && raw.parentId) ? raw.parentId : null,
        estimateMin: (Number.isFinite(raw.estimateMin) && raw.estimateMin > 0) ? raw.estimateMin : null,
        // 依赖图自由位置（可选字段：拖动过的节点才有，未拖过的走自动布局）
        x: Number.isFinite(raw.x) ? raw.x : null,
        y: Number.isFinite(raw.y) ? raw.y : null,
      });
      rawDeps.set(id, Array.isArray(raw.deps) ? raw.deps.filter((x) => typeof x === 'string') : []);
    }
    for (const t of out) {
      const seen = new Set();
      t.deps = (rawDeps.get(t.id) || []).filter((d) => {
        if (d === t.id || !ids.has(d) || seen.has(d)) return false;
        seen.add(d);
        return true;
      });
    }
    // 048-P2 子任务清洗：悬空 parentId 丢弃；parentId 链成环（A→B→A）按「谁先出现谁保留」断开
    for (const t of out) {
      if (!t.parentId || !ids.has(t.parentId) || t.parentId === t.id) { t.parentId = null; continue; }
      const chain = new Set([t.id]);
      let p = t.parentId, bad = false;
      while (p) {
        if (chain.has(p)) { bad = true; break; } // 环：断掉本任务的 parentId
        chain.add(p);
        p = (out.find((x) => x.id === p) || {}).parentId || null;
        if (p && !ids.has(p)) { bad = true; break; } // 链上引用悬空
      }
      if (bad) t.parentId = null;
    }
    if (breakCycles(out) && window.MI) MI.toast('任务数据存在循环依赖，已自动断开', 'err');
    return out;
  }

  // 断环：按创建时间升序接受节点，只保留指向「更早节点」的边 → 边一律由晚指向早，必然无环
  function breakCycles(list) {
    const byTime = list.slice().sort((a, b) => (a.createdAt - b.createdAt) || (a.id < b.id ? -1 : 1));
    const acc = new Set();
    let dropped = 0;
    for (const t of byTime) {
      const kept = [];
      for (const d of t.deps) {
        if (acc.has(d)) kept.push(d);
        else dropped++;
      }
      t.deps = kept;
      acc.add(t.id);
    }
    return dropped;
  }

  // ---------- 图算法 ----------
  // 后继表：边方向为「被依赖者 → 依赖者」（dep → task）
  function succMap(list) {
    const m = {};
    for (const t of list) for (const d of (Array.isArray(t.deps) ? t.deps : [])) (m[d] = m[d] || []).push(t.id);
    return m;
  }
  function reachable(succ, from, to) {
    if (from === to) return true;
    const seen = new Set([from]);
    const stack = [from];
    while (stack.length) {
      const cur = stack.pop();
      for (const n of (succ[cur] || [])) {
        if (n === to) return true;
        if (!seen.has(n)) { seen.add(n); stack.push(n); }
      }
    }
    return false;
  }
  // 给 taskId 增加依赖 depId 是否成环（新增边 depId→taskId）
  function wouldCycle(taskId, depId) {
    if (taskId === depId) return true; // 自引用
    return reachable(succMap(tasks), taskId, depId);
  }

  // 未完成的依赖任务（阻塞徽章数字 + tooltip 具体是谁）
  function blockedList(t) {
    const out = [];
    for (const d of t.deps) { const p = byId(d); if (p && p.status !== 'done') out.push(p); }
    return out;
  }
  function blockedCount(t) { return blockedList(t).length; }
  function isReady(t) { return t.status !== 'done' && blockedCount(t) === 0; }

  // 「隐藏完结链路」：按依赖边建无向连通块，块内全部 done 才整块隐藏；
  // 块里有一个未完成 → 整块保留（活跃链路里的已完成前置仍要看见）
  function chainHiddenIds() {
    const hidden = new Set();
    if (visMode !== 'doneChain') return hidden;
    const adj = new Map(tasks.map((t) => [t.id, []]));
    for (const t of tasks) {
      for (const d of t.deps) {
        if (!adj.has(d)) continue;
        adj.get(t.id).push(d);
        adj.get(d).push(t.id);
      }
    }
    const seen = new Set();
    for (const t of tasks) {
      if (seen.has(t.id)) continue;
      const comp = [];
      const st = [t.id];
      seen.add(t.id);
      while (st.length) {
        const c = st.pop();
        comp.push(c);
        for (const nb of adj.get(c) || []) {
          if (!seen.has(nb)) { seen.add(nb); st.push(nb); }
        }
      }
      if (comp.every((id) => { const x = byId(id); return x && x.status === 'done'; })) {
        comp.forEach((id) => hidden.add(id));
      }
    }
    return hidden;
  }

  // 聚焦关联集：自身 + 全部上游（直接/间接被它依赖）+ 全部下游（直接/间接依赖它）
  function relatedOf(id) {
    const res = new Set([id]);
    let st = [id];
    while (st.length) {
      const c = st.pop();
      const t = byId(c);
      if (!t) continue;
      for (const d of t.deps) if (!res.has(d)) { res.add(d); st.push(d); }
    }
    st = [id];
    while (st.length) {
      const c = st.pop();
      for (const t of tasks) {
        if (t.deps.includes(c) && !res.has(t.id)) { res.add(t.id); st.push(t.id); }
      }
    }
    return res;
  }

  // 已完成链条（整链语义）：从 seed 沿依赖边无向扩散得到整条连通链。
  // 整链全部完成 → 返回链成员（可整链删除）；链上有一个未完成 → 整条链保留（返回 []，
  // 活跃链上的已完成前置仍有上下文价值，不许删）
  function doneChainOf(seedId) {
    const seed = byId(seedId);
    if (!seed || seed.status !== 'done') return [];
    const comp = [];
    const seen = new Set([seedId]);
    const st = [seedId];
    while (st.length) {
      const c = st.pop();
      const ct = byId(c);
      if (!ct) continue;
      comp.push(c);
      const nbs = ct.deps.concat(tasks.filter((t) => t.deps.includes(c)).map((t) => t.id));
      for (const nb of nbs) {
        if (!seen.has(nb)) { seen.add(nb); st.push(nb); }
      }
    }
    return comp.every((id) => { const x = byId(id); return x && x.status === 'done'; }) ? comp : [];
  }

  // 一键识别：所有「整链完成」连通块的成员合集（部分完成链上的已完成任务保留）。
  // 工具栏「清理已完成链条」按钮的数据源
  function doneChainIds() {
    const out = new Set();
    const seen = new Set();
    for (const t of tasks) {
      if (seen.has(t.id)) continue;
      const chain = doneChainOf(t.id);
      if (chain.length) {
        chain.forEach((id) => { out.add(id); seen.add(id); });
      } else {
        // 未完成链也要标记，防止同链成员重复扩散（各自都返回 []）
        const rel = relatedOf(t.id);
        rel.forEach((id) => seen.add(id));
      }
    }
    return [...out];
  }

  // 前后继任务就近落位：以源任务渲染坐标为基点，正上/正下先试，占住了往右让
  function spotNear(id, dy) {
    const p = lastPos.get(id);
    if (!p) return null;
    let cx = p.x, cy = Math.max(0, p.y + dy * (NH + 16));
    for (let i = 0; i < 24; i++) {
      let hit = false;
      for (const q of lastPos.values()) {
        if (Math.abs(cx - q.x) < NW + 16 && Math.abs(cy - q.y) < NH + 16) { hit = true; break; }
      }
      if (!hit) break;
      cx += NW + GX;
    }
    return { x: Math.round(cx), y: Math.round(cy) };
  }

  // ---------- DAG 布局（纯函数，无 DOM 依赖，供单测）----------
  const NW = 160, NH = 40, GX = 28, GY = 56, PAD = 14;
  // 层内重排：以相邻层邻居位置的平均值（barycenter）为键排序，减少边交叉
  function sweep(layers, adj, from, step) {
    const pos = {};
    layers.forEach((l) => l.forEach((id, i) => { pos[id] = i; }));
    for (let i = from; i >= 0 && i < layers.length; i += step) {
      const key = new Map();
      for (const id of layers[i]) {
        const ns = (adj[id] || []).map((n) => pos[n]).filter((v) => v !== undefined);
        key.set(id, ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : pos[id]);
      }
      layers[i].sort((a, b) => (key.get(a) - key.get(b)) || (pos[a] - pos[b]));
      layers[i].forEach((id, k) => { pos[id] = k; });
    }
  }
  function dagLayout(list, mode) {
    if (mode === 'lane') return laneLayout(list);
    if (mode === 'gantt') return ganttLayout(list);
    const src = Array.isArray(list) ? list : [];
    const ids = new Set(src.map((t) => t && t.id));
    const deps = {};
    for (const t of src) {
      deps[t.id] = (Array.isArray(t.deps) ? t.deps : []).filter((d) => ids.has(d) && d !== t.id);
    }
    // ① 层级：level = max(前驱 level) + 1，无入度=0（onPath 截断异常环数据）
    const lv = {};
    const onPath = new Set();
    const levelOf = (id) => {
      if (lv[id] !== undefined) return lv[id];
      if (onPath.has(id)) return 0;
      onPath.add(id);
      let v = 0;
      for (const d of (deps[id] || [])) v = Math.max(v, levelOf(d) + 1);
      onPath.delete(id);
      lv[id] = v;
      return v;
    };
    for (const t of src) levelOf(t.id);
    // ② 分层 + ③ 两轮 barycenter 扫掠
    const maxLv = src.reduce((m, t) => Math.max(m, lv[t.id] || 0), 0);
    const layers = [];
    for (let i = 0; i <= maxLv; i++) layers.push([]);
    for (const t of src) layers[lv[t.id] || 0].push(t.id);
    const preds = {}, succs = {};
    for (const t of src) {
      for (const d of deps[t.id]) {
        (succs[d] = succs[d] || []).push(t.id);
        (preds[t.id] = preds[t.id] || []).push(d);
      }
    }
    for (let r = 0; r < 2; r++) {
      sweep(layers, preds, 1, 1);                    // 参考上一层
      sweep(layers, succs, layers.length - 2, -1);   // 参考下一层
    }
    // ④ 坐标：y 按层级、x 按层内序
    const nodes = [];
    let maxW = PAD * 2 + NW;
    layers.forEach((layer, i) => {
      layer.forEach((id, k) => {
        nodes.push({ id, x: PAD + k * (NW + GX), y: PAD + i * (NH + GY), level: i, task: src.find((t) => t.id === id) });
      });
      maxW = Math.max(maxW, PAD * 2 + layer.length * (NW + GX) - GX);
    });
    const edges = [];
    for (const t of src) {
      for (const d of deps[t.id]) {
        const dep = src.find((x) => x.id === d);
        edges.push({ from: d, to: t.id, blocked: !!dep && dep.status !== 'done' });
      }
    }
    return { nodes, edges, width: maxW, height: PAD * 2 + (maxLv + 1) * (NH + GY) - GY };
  }

  // ---------- 泳道布局（048-P2）----------
  // y 按状态分三条泳道（待办/进行中/已完成），x 按拓扑序换行排布；
  // 自由位置无意义（渲染层跳过覆盖）——状态变了泳道就变，手放的位置留不住
  const LANE_ORDER = ['todo', 'doing', 'done'];
  const LANE_HEAD = 26, LANE_GAP = 16, LANE_COLS = 6;
  function laneLayout(list) {
    const src = Array.isArray(list) ? list : [];
    const ids = new Set(src.map((t) => t && t.id));
    const deps = {};
    for (const t of src) deps[t.id] = (Array.isArray(t.deps) ? t.deps : []).filter((d) => ids.has(d) && d !== t.id);
    // 拓扑层级（同 topo：level = max(前驱)+1）——泳道内排序键
    const lv = {};
    const onPath = new Set();
    const levelOf = (id) => {
      if (lv[id] !== undefined) return lv[id];
      if (onPath.has(id)) return 0;
      onPath.add(id);
      let v = 0;
      for (const d of (deps[id] || [])) v = Math.max(v, levelOf(d) + 1);
      onPath.delete(id);
      lv[id] = v;
      return v;
    };
    for (const t of src) levelOf(t.id);
    const byStatus = { todo: [], doing: [], done: [] };
    for (const t of src) byStatus[t.status] && byStatus[t.status].push(t);
    const nodes = [], lanes = [];
    let y = PAD;
    let maxCols = 1;
    for (const st of LANE_ORDER) {
      const group = byStatus[st].sort((a, b) => (lv[a.id] - lv[b.id]) || (a.id < b.id ? -1 : 1));
      if (!group.length) continue;
      const cols = Math.min(group.length, LANE_COLS);
      maxCols = Math.max(maxCols, cols);
      const rows = Math.ceil(group.length / LANE_COLS);
      const laneH = LANE_HEAD + rows * (NH + GY) - GY;
      lanes.push({ status: st, y, h: laneH, count: group.length });
      group.forEach((t, i) => {
        nodes.push({
          id: t.id, x: PAD + (i % LANE_COLS) * (NW + GX),
          y: y + LANE_HEAD + Math.floor(i / LANE_COLS) * (NH + GY),
          level: lv[t.id] || 0, task: t,
        });
      });
      y += laneH + LANE_GAP;
    }
    const edges = [];
    for (const t of src) {
      for (const d of deps[t.id]) {
        const dep = src.find((x) => x.id === d);
        edges.push({ from: d, to: t.id, blocked: !!dep && dep.status !== 'done' });
      }
    }
    return {
      nodes, edges, lanes,
      width: PAD * 2 + maxCols * (NW + GX) - GX,
      height: Math.max(PAD * 2 + NH, y - LANE_GAP + PAD),
    };
  }

  // ---------- 甘特布局（048-P2）----------
  // 每任务一根横条：x 起点 = 拓扑最早开始时间（所有前置做完的最早时刻），宽度 = 预计耗时；
  // 无耗时按默认 30 分钟占位；行序 = 最早开始时间 → 拓扑层级。关键路径（工期最长链）在渲染层直读高亮
  const G_LABEL_W = 190, G_BAR_H = 26, G_ROW_GAP = 14, G_TIME_PAD = 30, G_DEF_MIN = 30, G_PPM = 1;
  function ganttLayout(list) {
    const src = Array.isArray(list) ? list : [];
    const ids = new Set(src.map((t) => t && t.id));
    const deps = {};
    for (const t of src) deps[t.id] = (Array.isArray(t.deps) ? t.deps : []).filter((d) => ids.has(d) && d !== t.id);
    const dur = (t) => (Number.isFinite(t.estimateMin) && t.estimateMin > 0 ? t.estimateMin : G_DEF_MIN);
    // Kahn 拓扑序上做最早开始时间：ES(t) = max(ES(dep) + dur(dep))，无前置 = 0
    const indeg = new Map(), succ = new Map(), es = new Map();
    for (const t of src) { indeg.set(t.id, deps[t.id].length); succ.set(t.id, []); }
    for (const t of src) for (const d of deps[t.id]) succ.get(d).push(t.id);
    const q = src.filter((t) => indeg.get(t.id) === 0).map((t) => t.id);
    for (const t of src) if (!q.includes(t.id)) es.set(t.id, 0);
    for (let h = 0; h < q.length; h++) {
      const u = q[h];
      if (!es.has(u)) es.set(u, 0);
      const ut = src.find((t) => t.id === u);
      for (const v of succ.get(u)) {
        es.set(v, Math.max(es.get(v) || 0, es.get(u) + dur(ut)));
        indeg.set(v, indeg.get(v) - 1);
        if (indeg.get(v) === 0) q.push(v);
      }
    }
    for (const t of src) if (!es.has(t.id)) es.set(t.id, 0); // 环残留：兜底 0
    // 行序：最早开始 → 层级 → id（同刻任务上下贴紧，链路读起来顺）
    const lv = {};
    const levelOf = (id, seen) => {
      if (lv[id] !== undefined) return lv[id];
      if (seen.has(id)) return 0;
      seen.add(id);
      let v = 0;
      for (const d of (deps[id] || [])) v = Math.max(v, levelOf(d, seen) + 1);
      seen.delete(id);
      lv[id] = v;
      return v;
    };
    for (const t of src) levelOf(t.id, new Set());
    const rows = src.slice().sort((a, b) =>
      (es.get(a.id) - es.get(b.id)) || ((lv[a.id] || 0) - (lv[b.id] || 0)) || (a.id < b.id ? -1 : 1));
    const nodes = [];
    let totalMin = 0;
    rows.forEach((t, i) => {
      const st = es.get(t.id) || 0, d = dur(t);
      totalMin = Math.max(totalMin, st + d);
      nodes.push({
        id: t.id, x: G_LABEL_W + st * G_PPM, y: G_TIME_PAD + i * (G_BAR_H + G_ROW_GAP),
        w: Math.max(18, Math.round(d * G_PPM)), h: G_BAR_H,
        es: st, dur: d, level: lv[t.id] || 0, task: t,
      });
    });
    const edges = [];
    for (const t of src) {
      for (const d of deps[t.id]) {
        const dep = src.find((x) => x.id === d);
        edges.push({ from: d, to: t.id, blocked: !!dep && dep.status !== 'done' });
      }
    }
    return {
      nodes, edges,
      width: G_LABEL_W + Math.ceil(totalMin * G_PPM) + PAD,
      height: G_TIME_PAD + rows.length * (G_BAR_H + G_ROW_GAP) + PAD,
      totalMin, ppm: G_PPM, labelW: G_LABEL_W, timePad: G_TIME_PAD,
    };
  }

  // ---------- API（写操作：校验 → save → render）----------
  // opts.x/y（可选）：图上双击/快捷创建的鼠标落点 —— 无依赖的新任务就地创建，
  // 不再被自动布局丢到别的位置（「创建的任务无依赖就靠近鼠标位置」）
  function add(title, opts) {
    if (!canEdit()) return null;
    const t = {
      id: newId(), title: String(title || '').trim() || '未命名任务',
      note: '', status: 'todo', priority: 'normal', deps: [],
      createdAt: Date.now(), updatedAt: Date.now(), doneAt: null,
      estimateMin: null, // 预计耗时（分钟；甘特图排期用，null = 默认 30 分钟）
      parentId: null,   // 048-P2 子任务：所属父任务 id（null = 顶层）
      x: null, y: null, // 依赖图自由位置（拖动过才有值）
    };
    if (opts && Number.isFinite(opts.x) && Number.isFinite(opts.y)) {
      t.x = opts.x;
      t.y = opts.y;
    } else if (!opts || !opts.noPos) {
      // 无依赖的新任务就近落位（鼠标处 / 视口中心）；noPos = 调用方明确要自动布局
      // （如内联＋创建后继：位置由布局就近排在源任务方向）
      const p = nearMousePos();
      if (p) { t.x = Math.round(p.x); t.y = Math.round(p.y); }
    }
    tasks.push(t);
    selId = t.id;
    selIds = new Set();
    pushHist('新建任务'); save(); render();
    return t;
  }
  function rename(id, title) {
    if (!canEdit()) return undefined;
    const t = byId(id);
    if (!t) return;
    const v = String(title || '').trim();
    if (!v) return;
    t.title = v.slice(0, 500);
    touch(t); pushHist('重命名'); save(); render();
  }
  function setNote(id, note) {
    if (!canEdit()) return undefined;
    const t = byId(id);
    if (!t) return;
    t.note = String(note || '');
    touch(t); pushHist('改备注'); save(); render();
  }
  function setStatus(id, st) {
    if (!canEdit()) return undefined;
    const t = byId(id);
    if (!t || !STATUSES.includes(st)) return;
    // 完成的前置约束：前置任务全部完成才允许标记完成（热区/右键/勾选统一走这里）
    if (st === 'done') {
      const bl = blockedList(t);
      if (bl.length) {
        if (window.MI) MI.toast('前置未完成，不能标记完成：' + bl.map((p) => p.title).join('、'), 'err');
        return;
      }
    }
    t.status = st;
    t.doneAt = st === 'done' ? Date.now() : null; // 撤销完成必须清空
    touch(t); pushHist('改状态'); save(); render();
  }
  // 勾选语义保持二元简洁：非完成 → 完成；完成 → 回到待办（「进行中」只走右键）
  function cycleCheck(id) {
    const t = byId(id);
    if (!t) return;
    setStatus(id, t.status === 'done' ? 'todo' : 'done');
  }
  function setPriority(id, pr) {
    if (!canEdit()) return undefined;
    const t = byId(id);
    if (!t || !PRIOS.includes(pr)) return;
    t.priority = pr;
    touch(t); pushHist('改优先级'); save(); render();
  }
  // 批量改状态：整个选中集一个撤销条目。「完成」仍受前置约束——未满足的跳过并计数
  function setStatusMany(ids, st) {
    if (!canEdit()) return { n: 0, blocked: 0 };
    if (!STATUSES.includes(st)) return { n: 0, blocked: 0 };
    const list = (ids || []).map(byId).filter(Boolean);
    let n = 0, blocked = 0;
    for (const t of list) {
      if (t.status === st) continue;
      if (st === 'done' && blockedList(t).length) { blocked++; continue; }
      t.status = st;
      t.doneAt = st === 'done' ? Date.now() : null;
      touch(t);
      n++;
    }
    if (n) { pushHist('批量改状态（' + n + ' 个）'); save(); render(); }
    return { n, blocked };
  }
  // 批量改优先级：一个撤销条目
  function setPriorityMany(ids, pr) {
    if (!canEdit()) return 0;
    if (!PRIOS.includes(pr)) return 0;
    const list = (ids || []).map(byId).filter(Boolean);
    let n = 0;
    for (const t of list) {
      if (t.priority === pr) continue;
      t.priority = pr;
      touch(t);
      n++;
    }
    if (n) { pushHist('批量改优先级（' + n + ' 个）'); save(); render(); }
    return n;
  }
  // 预计耗时（分钟）：甘特图排期依据；0/null/负数 = 清除（回落默认 30 分钟占位）
  function setEstimate(id, min) {
    if (!canEdit()) return false;
    const t = byId(id);
    if (!t) return false;
    const v = Number(min);
    t.estimateMin = (Number.isFinite(v) && v > 0) ? Math.round(v) : null;
    touch(t); pushHist(t.estimateMin ? '改预计耗时' : '清除预计耗时'); save(); render();
    return true;
  }
  // ---------- 子任务分组（048-P2）----------
  // 把 child 挂到 parent 下（parent = null = 提升为顶层）。防线：自引用 / parent 是自己后代（成环）/ parent 不存在
  function setParent(childId, parentId) {
    if (!canEdit()) return { ok: false, why: '任务尚未载入或已暂停修改' };
    const c = byId(childId);
    if (!c) return { ok: false, why: '任务不存在' };
    if (!parentId) {
      if (c.parentId == null) return { ok: false, why: '已是顶层任务' };
      c.parentId = null;
      touch(c); pushHist('移出任务组'); save(); render();
      return { ok: true };
    }
    if (parentId === childId) return { ok: false, why: '不能作为自己的子任务' };
    const p = byId(parentId);
    if (!p) return { ok: false, why: '父任务不存在' };
    if (c.parentId === parentId) return { ok: false, why: '已在该组内' };
    // 挂到自己的后代下会成环（c → p → ... → c）
    if (groupIds(childId).has(parentId)) return { ok: false, why: '不能挂到自己的子任务下（会成环）' };
    c.parentId = parentId;
    subFolded.delete(parentId); // 换组后展开目标组（立刻看到落点）
    saveFold();
    touch(c); pushHist('移入任务组'); save(); render();
    return { ok: true };
  }
  // 多选合并为组：主选中（selId）为父，其余为子（入口：右键菜单「创建子任务组」）
  function groupFromSelection() {
    if (!canEdit()) return { ok: false, why: '任务尚未载入或已暂停修改' };
    const ids = selectionIds();
    if (ids.length < 2) return { ok: false, why: '至少选中 2 个任务（Ctrl+点击 / 框选）' };
    const parent = ids[0];
    if (groupIds(parent).has(ids[1])) {
      // 乱序多选含父子关系：先全部提层再挂到主选中下（先脱钩，防半挂状态）
      for (let i = 1; i < ids.length; i++) { const t = byId(ids[i]); if (t) t.parentId = null; }
    }
    let n = 0;
    for (let i = 1; i < ids.length; i++) {
      const t = byId(ids[i]);
      if (t) { t.parentId = parent; touch(t); n++; }
    }
    subFolded.delete(parent); saveFold();
    pushHist('创建子任务组'); save(); render();
    return { ok: true, n };
  }
  // 组解散：父的直接子任务提升为顶层（孙任务随父走——parent 还在，只是 parentId 变 null）
  function ungroup(pid) {
    if (!canEdit()) return { ok: false, why: '任务尚未载入或已暂停修改' };
    const p = byId(pid);
    if (!p || !childrenOf(pid).length) return { ok: false, why: '不是任务组' };
    for (const c of childrenOf(pid)) { c.parentId = null; touch(c); }
    subFolded.delete(pid); saveFold();
    pushHist('解散任务组'); save(); render();
    return { ok: true };
  }
  function toggleSubFold(pid) {
    if (!byId(pid) || !childrenOf(pid).length) return false;
    if (subFolded.has(pid)) subFolded.delete(pid); else subFolded.add(pid);
    saveFold();
    render();
    return true;
  }
  function setDeps(id, deps) {
    if (!canEdit()) return 0;
    const t = byId(id);
    if (!t) return 0;
    const saved = t.deps.slice();
    t.deps = [];
    let rejected = 0;
    for (const d of (deps || [])) {
      const dt = byId(d);
      if (d === t.id || !dt || wouldCycle(t.id, d)) rejected++;
      else if (t.status === 'done' && dt.status !== 'done') rejected++; // 已完成任务不能新增未完成依赖
      else t.deps.push(d);
    }
    if (rejected && window.MI) MI.toast(rejected + ' 项依赖会造成循环依赖或与已完成状态冲突，已跳过', 'err');
    if (rejected && !t.deps.length) t.deps = saved; // 全被拒：回滚到原状而不是清空
    // 实际有变化才入历史（全被拒回滚后 deps 与原状相同，不该产生一次空撤销）
    if (JSON.stringify(t.deps) !== JSON.stringify(saved)) pushHist('修改依赖');
    touch(t); save(); render();
    return rejected;
  }
  // 图上拖拽连线的原子操作：给 taskId 单独加一条 depId 依赖（返回 ok 供调用方提示）
  function addDep(taskId, depId) {
    if (!canEdit()) return { ok: false, why: '任务尚未载入或已暂停修改' };
    const t = byId(taskId), d = byId(depId);
    if (!t || !d) return { ok: false, why: '任务不存在' };
    if (depId === taskId) return { ok: false, why: '不能依赖自己' };
    if (t.deps.includes(depId)) return { ok: false, why: '已存在这条依赖' };
    if (wouldCycle(taskId, depId)) return { ok: false, why: '会造成循环依赖' };
    if (t.status === 'done' && d.status !== 'done') {
      return { ok: false, why: '「' + clip(t.title, 16) + '」已完成，不能依赖未完成任务' };
    }
    t.deps.push(depId);
    touch(t); pushHist('建立依赖'); save(); render();
    return { ok: true };
  }
  // 图上右键删边的原子操作：移除一条依赖
  function removeDep(taskId, depId) {
    if (!canEdit()) return false;
    const t = byId(taskId);
    if (!t) return false;
    const i = t.deps.indexOf(depId);
    if (i < 0) return false;
    t.deps.splice(i, 1);
    touch(t); pushHist('删除依赖'); save(); render();
    return true;
  }
  // 图上拖动节点落盘自由位置（有 x/y 的节点不再跟随自动布局；坐标可为负 = 无极画布）
  function moveNode(id, x, y) {
    if (!canEdit()) return false;
    const t = byId(id);
    if (!t || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    t.x = Math.round(x);
    t.y = Math.round(y);
    touch(t); pushHist('移动节点'); save(); render(); // render：画布尺寸按自由位置扩大，节点不会停在可视区外
    return true;
  }
  // 清除自由位置：节点回到自动布局
  function resetNodePos(id) {
    if (!canEdit()) return false;
    const t = byId(id);
    if (!t) return false;
    t.x = null; t.y = null;
    touch(t); pushHist('回自动布局'); save(); render();
    return true;
  }
  // 多选整体拖动落盘：整组位移共用一个撤销栈条目（⟲ 一次撤回整组）
  function moveManyNodes(entries) {
    if (!canEdit()) return 0;
    let n = 0;
    for (const en of entries || []) {
      const t = byId(en.id);
      if (!t || !Number.isFinite(en.x) || !Number.isFinite(en.y)) continue;
      t.x = Math.round(en.x);
      t.y = Math.round(en.y);
      touch(t);
      n++;
    }
    if (n) { pushHist(n > 1 ? '移动 ' + n + ' 个节点' : '移动节点'); save(); render(); }
    return n;
  }
  // 一键整理：清掉手动位置回自动布局。
  // 传 ids = 只整理选中的（选中的回自动布局、未选中的手动位置保留）；不传 = 整图
  function tidyLayout(ids) {
    if (!canEdit()) return 0;
    const only = Array.isArray(ids) && ids.length ? new Set(ids) : null;
    let n = 0;
    for (const t of tasks) {
      if (only && !only.has(t.id)) continue;
      if (t.x != null || t.y != null) { t.x = null; t.y = null; touch(t); n++; }
    }
    if (n) {
      pushHist(only ? '整理选中' : '一键整理'); save();
      // 整图整理 = 收纳干净：画布随内容回缩（粘滞的空旷区域一并丢弃；整理选中不动画布）
      if (!only) cvsInit = false;
      render();
    }
    return n;
  }

  // 删除（单个 / 批量共用）：级联清洗引用；撤销走统一历史栈（快照整体恢复，依赖引用随之回来）
  function deleteMany(ids) {
    if (!canEdit()) return null;
    const idSet = new Set(ids);
    const removed = tasks.filter((t) => idSet.has(t.id));
    if (!removed.length) return null;
    tasks = tasks.filter((t) => !idSet.has(t.id));
    for (const o of tasks) {
      const before = o.deps.length;
      o.deps = o.deps.filter((d) => !idSet.has(d));
      if (o.parentId && idSet.has(o.parentId)) { o.parentId = null; touch(o); } // 048-P2 孤儿任务提层
      if (before !== o.deps.length) touch(o);
    }
    pushHist(removed.length > 1 ? '删除 ' + removed.length + ' 个任务' : '删除任务');
    if (selId && idSet.has(selId)) selId = null;
    selIds = new Set([...selIds].filter((x) => !idSet.has(x)));
    if (focusId && idSet.has(focusId)) focusId = null;
    save(); render();
    return removed;
  }
  function remove(id) { return deleteMany([id]); }
  // 一键清理已完成链条：只删「整链完成」的任务；
  // 链上有未完成 → 链上已完成任务保留（上下文仍在用）
  function clearDone() {
    const ids = doneChainIds();
    if (!ids.length) return null;
    return deleteMany(ids);
  }

  // ---------- 渲染 ----------
  const PRIO_W = { high: 0, normal: 1, low: 2 };
  const PRIO_NAME = { high: '高', normal: '中', low: '低' };

  function render() {
    if (!bodyEl) return;
    renderCount();
    renderChrome();
    // 全量重建后恢复滚动位置：勾选/折叠/删除不再把视图弹回顶部
    const st = bodyEl.scrollTop;
    renderList();
    bodyEl.scrollTop = st;
    if (view === 'dag') renderDag();
    else if (dagBodyEl) dagBodyEl.innerHTML = '';
    renderStoreState();
  }
  function refresh() { render(); }

  function renderCount() {
    if (!countEl) return;
    const done = tasks.filter((t) => t.status === 'done').length;
    countEl.innerHTML = TK_IC.checkBox + '<span class="sr-only">☑ </span>' + done + '/' + tasks.length;
    countEl.title = '已完成 ' + done + ' / 共 ' + tasks.length + ' 个任务';
  }
  function renderChrome() {
    const locked = !root || loadState !== 'ready';
    for (const el of [inputEl, dagNewBtn, tidyBtn, undoBtn, clearBtn]) if (el) el.disabled = locked;
    if (bodyEl) bodyEl.setAttribute('aria-busy', String(loadState === 'loading'));
    if (dagBodyEl) dagBodyEl.setAttribute('aria-busy', String(loadState === 'loading'));
    if (visBtn) {
      visBtn.innerHTML = VIS_SVG[visMode] || VIS_SVG.all;
      visBtn.dataset.mode = visMode;
      visBtn.title = '可见度：' + VIS_META[visMode].label + '（点击选择模式）';
      visBtn.classList.toggle('active', visMode !== 'all');
    }
    if (undoBtn) undoBtn.classList.toggle('hidden', histIdx <= 0);
    if (critBtn) { // 048-6.1 关键路径开关
      critBtn.classList.toggle('active', critOn);
      critBtn.title = critOn ? '关键路径：开（最长链 ' + Math.max(critIds.length, 0) + ' 步，点击关闭）' : '关键路径：高亮最长依赖链（点击开启）';
    }
    if (layoutBtn) { // 048-P2 布局切换（拓扑/泳道/甘特）
      layoutBtn.innerHTML = LAYOUT_SVG[layoutMode] || LAYOUT_SVG.topo;
      layoutBtn.dataset.mode = layoutMode;
      layoutBtn.title = '布局：' + LAYOUT_META[layoutMode].label + '（点击选择模式）';
      layoutBtn.classList.toggle('active', layoutMode !== 'topo');
    }
    if (tidyBtn) tidyBtn.classList.toggle('hidden', layoutMode !== 'topo'); // 一键整理只对自由位置有意义（拓扑模式专属）
    if (focusBtn) {
      const ft = focusId ? byId(focusId) : null;
      focusBtn.classList.toggle('hidden', !ft);
      if (ft) {
        focusBtn.innerHTML = TK_IC.target + '<span>' + esc(clip(ft.title, 10)) + '</span>' + TK_IC.closeSm;
        focusBtn.title = '正在聚焦「' + ft.title + '」及其关联任务，点击退出聚焦';
      }
    }
    if (clearBtn) {
      // 显隐按「可清理数」算：已完成全在未完成链上时无可删项，按钮隐藏
      const n = doneChainIds().length;
      clearBtn.classList.toggle('hidden', !n);
      clearBtn.title = '清理已完成链条（一键删除 ' + n + ' 个整链完成任务，链上有未完成则整链保留，可撤销）';
    }
  }

  function empty(msg, into) {
    const host = into || bodyEl;
    const d = document.createElement('div');
    d.className = 'git-empty sb-empty';
    d.innerHTML = '<svg class="ic sb-empty-ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.4" y="2.4" width="11.2" height="11.2" rx="2"/><path d="M5.2 8.2l1.9 1.9 3.8-4.2"/></svg><div class="sb-empty-title"></div><div class="sb-empty-sub">按 Enter 添加，或打开 DAG 依赖图</div>';
    d.querySelector('.sb-empty-title').textContent = msg;
    host.appendChild(d);
  }

  // 分组头（foldKey 有值 = 可收起；收起仅影响左侧清单，右侧依赖图照常显示）
  function appendGroup(label, items, opts = {}) {
    const foldKey = opts.foldKey || null; // 'todo' | 'doing' | 'done'
    const folded = foldKey ? !!groupFold[foldKey] : false;
    const head = document.createElement('div');
    head.className = 'tk-group';
    // ▾ 箭头只给可折叠的组：不可折叠的组画箭头却点不动，是视觉欺骗
    if (foldKey) {
      const ar = document.createElement('span');
      ar.className = 'tk-arrow';
      ar.innerHTML = folded ? TK_IC.chevRight : TK_IC.chevDown;
      head.appendChild(ar);
    }
    const nm = document.createElement('span');
    nm.className = 'tk-group-name';
    nm.textContent = label;
    head.appendChild(nm);
    const n = document.createElement('span');
    n.className = 'tk-group-n';
    n.textContent = items.length;
    head.appendChild(n);
    if (foldKey) {
      head.title = (folded ? '展开「' + label + '」' : '收起「' + label + '」') + '（仅左侧清单收起，不影响右侧依赖图）';
      head.style.cursor = 'pointer';
      head.onclick = () => {
        groupFold[foldKey] = !groupFold[foldKey];
        try { localStorage.setItem(GROUP_FOLD_KEY, JSON.stringify(groupFold)); } catch {}
        render();
      };
    }
    bodyEl.appendChild(head);
    if (folded) return;
    if (!items.length) {
      const none = document.createElement('div');
      none.className = 'tk-none';
      none.textContent = '（空）';
      bodyEl.appendChild(none);
      return;
    }
    // 048-P2 子任务：每个顶层任务行后紧跟其缩进子行（层级语义优先于状态分组）；
    // 父行收起（subFolded）或组收起（folded）时子行不渲染
    const inPool = new Set((opts.pool || items).map((t) => t.id));
    const emitTree = (t, depth) => {
      bodyEl.appendChild(rowEl(t, depth));
      if (subFolded.has(t.id)) return;
      for (const k of tasks) {
        if (k.parentId === t.id && inPool.has(k.id)) emitTree(k, depth + 1);
      }
    };
    for (const t of items) emitTree(t, 0);
  }

  function renderList() {
    bodyEl.innerHTML = '';
    // 048-R12 清单过滤：标题关键字 + 优先级（临时视图，不改数据；与可见度/聚焦/收起叠加）
    const kw = listFilter.trim().toLowerCase();
    const match = (t) =>
      (!kw || t.title.toLowerCase().includes(kw)) &&
      (listPrio === 'all' || t.priority === listPrio);
    if (filterInputEl) filterInputEl.classList.toggle('active', !!kw || listPrio !== 'all');
    if (tasks.length && !tasks.some(match)) {
      empty('没有匹配「' + (kw || PRIO_NAME[listPrio] || '') + '」的任务');
      return;
    }
    if (!tasks.length) {
      if (loadState === 'ready') empty(root ? '暂无任务，在下方输入框添加' : '打开项目后可添加任务');
      return;
    }
    // 聚焦优先于完结链路隐藏（用户点名要看的链路，即使全部完成也给看）
    const focusSet = focusId ? relatedOf(focusId) : null;
    let pool = focusSet
      ? tasks.filter((t) => focusSet.has(t.id))
      : tasks.filter((t) => !chainHiddenIds().has(t.id));
    pool = pool.filter(match); // 过滤在可见度之后叠加
    // 048-P2 层级语义优先于状态分组：父在 pool 的子任务不单独出现在状态组，
    // 而是作为缩进行跟在父行后（父被过滤时子任务才升为顶层）
    const inPool = new Set(pool.map((t) => t.id));
    const isTop = (t) => !t.parentId || !inPool.has(t.parentId);
    if (visMode === 'ready') {
      const ready = pool.filter((t) => isTop(t) && isReady(t))
        .sort((a, b) => (PRIO_W[a.priority] - PRIO_W[b.priority]) || (a.createdAt - b.createdAt));
      appendGroup('现在能做', ready, { pool });
      return;
    }
    if (visMode === 'doing') {
      const doing = pool.filter((t) => isTop(t) && t.status === 'doing')
        .sort((a, b) => (PRIO_W[a.priority] - PRIO_W[b.priority]) || (a.createdAt - b.createdAt));
      appendGroup('进行中', doing, { pool });
      return;
    }
    const hideDone = visMode === 'hideDone';
    const groups = [
      { key: 'doing', label: '进行中' },
      { key: 'todo', label: '待办' },
      { key: 'done', label: '已完成' },
    ];
    for (const g of groups) {
      if (g.key === 'done' && hideDone) continue; // 不显示已完成：整组不渲染（不是折叠）
      const items = pool.filter((t) => t.status === g.key && isTop(t))
        .sort((a, b) => (PRIO_W[a.priority] - PRIO_W[b.priority]) || (a.createdAt - b.createdAt));
      appendGroup(g.label, items, { foldKey: g.key, pool }); // 三个状态组均可收起（仅侧栏）；子行缩进随父
    }
  }

  function rowEl(t, depth) {
    const blockers = blockedList(t);
    const n = blockers.length;
    const row = document.createElement('div');
    row.className = 'tk-row' + (t.status === 'done' ? ' done' : '') + (isSel(t.id) ? ' sel' : '') +
      (depth ? ' sub d' + Math.min(depth, 3) : '');
    if (t.status !== 'done' && n > 0) row.classList.add('blocked');
    row.dataset.id = t.id;
    row.dataset.st = t.status; // 状态色条钩子：CSS 按 todo/doing/done 染左缘

    // 048-P2 任务组行：折叠箭头（▾/▸），点击只折叠子行（不动状态组）；无子任务的行保持原样
    if (childrenOf(t.id).length) {
      const ar = document.createElement('span');
      ar.className = 'tk-arrow sub-arr';
      ar.innerHTML = (subFolded.has(t.id) ? TK_IC.chevRight : TK_IC.chevDown) + '<span class="sr-only">' + (subFolded.has(t.id) ? '▸' : '▾') + '</span>';
      ar.title = subFolded.has(t.id) ? '展开 ' + childrenOf(t.id).length + ' 个子任务' : '收起 ' + childrenOf(t.id).length + ' 个子任务';
      ar.onclick = (e) => { e.stopPropagation(); toggleSubFold(t.id); };
      row.appendChild(ar);
    } else if (depth) { // 深层子行占位（对齐有箭头的兄弟行）
      const sp = document.createElement('span');
      sp.className = 'tk-arrow sp';
      sp.textContent = '·';
      row.appendChild(sp);
    }

    const ck = document.createElement('span');
    ck.className = 'tk-check ' + t.status;
    ck.textContent = t.status === 'done' ? '●' : (t.status === 'doing' ? '◐' : '○');
    ck.title = t.status === 'done' ? '点击回到待办' : '点击标记完成';
    ck.onclick = (e) => { e.stopPropagation(); cycleCheck(t.id); };
    row.appendChild(ck);

    const main = document.createElement('div');
    main.className = 'tk-main';
    const line = document.createElement('div');
    line.className = 'tk-line';
    const titleEl = document.createElement('span');
    titleEl.className = 'tk-title';
    titleEl.textContent = t.title;
    titleEl.title = t.title;
    line.appendChild(titleEl);
    if (t.status !== 'done' && n > 0) {
      const b = document.createElement('span');
      b.className = 'tk-badge';
      b.innerHTML = TK_IC.chain + '<span class="sr-only">⛓</span>' + n;
      // 说不清「被谁阻塞」的徽章等于没说：tooltip 直接列出任务名
      b.title = '被未完成任务阻塞：' + blockers.map((p) => p.title).join('、');
      line.appendChild(b);
    }
    if (t.priority !== 'normal') {
      const p = document.createElement('span');
      p.className = 'tk-prio ' + t.priority; // CSS 色点（不用 emoji：主题适配与字体一致性）
      p.title = '优先级：' + PRIO_NAME[t.priority];
      line.appendChild(p);
    }
    main.appendChild(line);
    if (t.note) {
      const sub = document.createElement('div');
      sub.className = 'tk-note';
      sub.textContent = t.note.split('\n')[0];
      sub.title = t.note;
      main.appendChild(sub);
    }
    row.appendChild(main);
    // 048-R12/6.2 清单行 hover → 图上链路联动高亮（图不在 dag 视图时是空操作）
    row.addEventListener('mouseenter', () => highlightChain(t.id));
    row.addEventListener('mouseleave', () => clearChainHi());
    // 单击只切选中样式不重建 DOM（重建会丢滚动位置）；选中态由 applySel 统一同步
    // Ctrl+点击：加入/移出多选；Shift+点击：从上次点击行到当前行的范围多选（Ctrl+C 复制、Delete 批删对整组生效）
    row.onclick = (e) => {
      const ctrl = !!(e && (e.ctrlKey || e.metaKey));
      if (e && e.shiftKey && lastRowId && lastRowId !== t.id) {
        selectRange(lastRowId, t.id, bodyEl);
      } else {
        selectOne(t.id, ctrl);
        if (!ctrl) lastRowId = t.id; // 普通点击更新 Shift 范围锚点
      }
      ensureNodeVisible(t.id); // 图上面板可见时把节点滚进画面
    };
    row.ondblclick = () => editTitle(t.id); // 与 DAG 节点一致：双击改名
    row.oncontextmenu = (e) => {
      e.preventDefault(); e.stopPropagation();
      // 右键已选中的任务 = 保持整组多选（批量操作入口）；右键组外任务才重置为单选
      if (!isSel(t.id)) selectOne(t.id, false);
      showCtx(e, t);
    };
    return row;
  }

  // ---------- 选中（单选 + Ctrl 多选 + 框选共用）----------
  // 焦点是否会被输入控件吞键：全屏工具面板（浏览器/数据库/依赖图）以 absolute 盖住
  // 编辑区，viewer 不 display:none → 残留在 CM6/输入框里的焦点仍「可见」。
  // 用户操作对象已是面板，Delete/Ctrl+Z 却被「看不见的编辑器」吃掉（「按键无效」根因）。
  // 被面板盖住的编辑区焦点、以及隐藏容器里的输入框焦点，都不算数。
  // （不用 offsetParent 判可见性：jsdom 无布局引擎恒为 null，测试全跑偏）
  function isBlockedFocus() {
    const ae = document.activeElement;
    if (!ae || ae === document.body) return false;
    if (!(/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable)) return false;
    if (ae.closest && ae.closest('.hidden')) return false; // 隐藏容器里的输入框（面板收起后残留）：不吞键
    const covered = ['browser-panel', 'db-panel', 'tasks-dag-panel']
      .map((id) => document.getElementById(id))
      .some((p) => p && !p.classList.contains('hidden'));
    if (covered && ae.closest && ae.closest('#viewer')) return false; // 被面板盖住的编辑区
    return true;
  }
  function isSel(id) { return id === selId || selIds.has(id); }
  function selectionIds() {
    const out = selId ? [selId] : [];
    for (const x of selIds) if (x !== selId) out.push(x);
    return out;
  }
  function selectOne(id, ctrl) {
    if (ctrl) {
      // 主选中并入集合再切换：否则第一次 Ctrl+点别的会把原选中挤掉
      if (selId && selId !== id && !selIds.has(selId) && byId(selId)) selIds.add(selId);
      if (selIds.has(id)) {
        selIds.delete(id);
        if (selId === id) selId = selIds.size ? [...selIds][selIds.size - 1] : null;
      } else {
        selIds.add(id);
        selId = id;
      }
    } else {
      selId = id;
      selIds.clear();
    }
    applySel();
  }
  // Shift 范围多选（侧栏清单）：按清单渲染顺序取「锚点行 → 当前行」之间的全部任务
  let lastRowId = null; // Shift 范围锚点（最近一次普通点击的行）
  function selectRange(fromId, toId, host) {
    const rows = host ? [...host.querySelectorAll('.tk-row')] : [];
    // 折叠分组里的行（祖先 display:none）不进范围（与 git 面板键盘导航同款判定）
    const visibleRow = (r) => {
      let n = r;
      while (n && n !== host) {
        if (n.style && n.style.display === 'none') return false;
        n = n.parentElement;
      }
      return true;
    };
    const i1 = rows.findIndex((r) => r.dataset.id === fromId);
    const i2 = rows.findIndex((r) => r.dataset.id === toId);
    if (i1 < 0 || i2 < 0) { selectOne(toId, false); return; }
    const a = Math.min(i1, i2), b = Math.max(i1, i2);
    selIds = new Set(rows.slice(a, b + 1).filter(visibleRow).map((r) => r.dataset.id).filter((x) => byId(x)));
    selId = toId;
    applySel();
  }
  // 侧栏选中任务不在图画面内时，把视角滚过去（节点居中）。图不可见 / 节点被
  // 过滤或折叠隐藏时静默跳过（用户：侧边栏选中任务要能把视角移到这个任务）
  function ensureNodeVisible(id) {
    if (!dagBodyEl || !curSvg || !curSvg.isConnected) return;
    if (dagPanelEl && dagPanelEl.classList.contains('hidden')) return;
    const br = dagBodyEl.getBoundingClientRect();
    if (!br.width || !br.height) return; // jsdom 无布局
    const n = curLay ? curLay.nodes.find((x) => x.id === id) : null;
    if (!n) return;
    const vb = vbSize(curSvg);
    const nx1 = (n.x - vb.x) * zoom, ny1 = (n.y - vb.y) * zoom;
    const nx2 = nx1 + (n.w || NW) * zoom, ny2 = ny1 + (n.h || NH) * zoom;
    const px1 = dagBodyEl.scrollLeft, py1 = dagBodyEl.scrollTop;
    const px2 = px1 + dagBodyEl.clientWidth, py2 = py1 + dagBodyEl.clientHeight;
    if (nx1 >= px1 && nx2 <= px2 && ny1 >= py1 && ny2 <= py2) return; // 已在画面内
    dagBodyEl.scrollLeft = (nx1 + nx2) / 2 - dagBodyEl.clientWidth / 2;
    dagBodyEl.scrollTop = (ny1 + ny2) / 2 - dagBodyEl.clientHeight / 2;
  }

  // 选中态同步（清单 + 图两处），只切 class 不重建
  function applySel() {
    const sync = (host) => {
      if (!host) return;
      host.querySelectorAll('.tk-row, g.tk-node').forEach((el) => {
        el.classList.toggle('sel', !!(el.dataset && isSel(el.dataset.id)));
      });
    };
    sync(bodyEl);
    sync(dagBodyEl);
  }

  // ---------- DAG 视图（主区全宽）----------
  const ST_NAME = { todo: '待办', doing: '进行中', done: '已完成' };

  // ---------- 缩放辅助（048-5.1）----------
  // viewBox 恒为逻辑尺寸（原点可为负 = 无极画布向左/上扩展）；width/height 属性 = 逻辑 × zoom
  function setSvgSize(svg, w, h, vx, vy) {
    if (!svg) return;
    const x = Number.isFinite(vx) ? vx : 0;
    const y = Number.isFinite(vy) ? vy : 0;
    svg.setAttribute('viewBox', `${x} ${y} ${Math.max(w, 1)} ${Math.max(h, 1)}`);
    svg.setAttribute('width', Math.max(1, Math.ceil(w * zoom)));
    svg.setAttribute('height', Math.max(1, Math.ceil(h * zoom)));
  }
  // 读 viewBox 的逻辑区域（含负原点）：svg.viewBox.baseVal 在 jsdom 下不可靠 → 解析属性
  function vbSize(svg) {
    const p = String((svg && svg.getAttribute('viewBox')) || '0 0 1 1').split(/[\s,]+/).map(Number);
    return { x: p[0] || 0, y: p[1] || 0, w: p[2] || 1, h: p[3] || 1 };
  }
  function updateZoomLabel() {
    const zl = document.getElementById('tasks-dag-zoom');
    if (zl) zl.textContent = Math.round(zoom * 100) + '%';
  }
  // anchor = 容器内像素坐标；缩放后把光标指向的那个内容点滚回光标下（光标下的内容不动）
  function applyZoom(z, anchor) {
    const zOld = zoom;
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
    if (!Number.isFinite(next) || next === zOld) return;
    zoom = next;
    try { localStorage.setItem(ZOOM_KEY, String(zoom)); } catch {}
    if (curSvg && curSvg.isConnected) {
      const vb = vbSize(curSvg);
      setSvgSize(curSvg, vb.w, vb.h, vb.x, vb.y);
    }
    if (anchor && dagBodyEl) {
      const br = dagBodyEl.getBoundingClientRect();
      const offX = anchor.x - br.left, offY = anchor.y - br.top;
      const ax = (offX + dagBodyEl.scrollLeft) / zOld; // 光标指向的逻辑坐标（缩放前）
      const ay = (offY + dagBodyEl.scrollTop) / zOld;
      dagBodyEl.scrollLeft = ax * zoom - offX;
      dagBodyEl.scrollTop = ay * zoom - offY;
    }
    updateZoomLabel();
    if (miniEl) scheduleMinimap();
  }
  // 适应画布：整图缩放进可视区（不超过 100%）并居中。
  // 居中对象 = 内容包围盒（curLay.vx/vy/width/height），不是整个画布 ——
  // 无极画布可能远大于内容（粘滞扩展的空旷区），按画布居中会把内容顶出视野
  function fitView() {
    if (!dagBodyEl || !curLay) return;
    const cw = dagBodyEl.clientWidth, ch = dagBodyEl.clientHeight;
    if (!cw || !ch) return; // jsdom 无布局：别把 zoom 压到下限
    const W = curLay.width || 1, H = curLay.height || 1;
    applyZoom(Math.min(cw / W, ch / H, 1), null);
    const vb = curSvg && curSvg.isConnected ? vbSize(curSvg) : { x: cvs.x, y: cvs.y };
    // 内容在画布元素里的像素起点 = (内容原点 - 画布原点) × zoom，再把内容中心对到视口中心
    dagBodyEl.scrollLeft = Math.max(0, ((curLay.vx || 0) - vb.x) * zoom + (W * zoom - cw) / 2);
    dagBodyEl.scrollTop = Math.max(0, ((curLay.vy || 0) - vb.y) * zoom + (H * zoom - ch) / 2);
  }
  function zoomBy(f) { applyZoom(zoom * f, null); }
  // 无极画布：滚动逼近画布边缘时向该方向再扩一截 —— 滚不到头。
  // 向左/上扩 = viewBox 原点外移，内容在元素里同步位移 → 补偿滚动量，视觉位置不动
  const EXT_TH = 400, EXT_STEP = 1000; // 距边缘 400 逻辑单位触发，每次向外扩 1000
  function extendCanvas() {
    if (!curSvg || !curSvg.isConnected || !dagBodyEl) return;
    const cw = dagBodyEl.clientWidth, ch = dagBodyEl.clientHeight;
    if (!cw || !ch) return; // 无布局（jsdom）：不扩
    const vb = vbSize(curSvg);
    let nx = vb.x, ny = vb.y, nw = vb.w, nh = vb.h;
    if (dagBodyEl.scrollLeft < EXT_TH * zoom) { nx -= EXT_STEP; nw += EXT_STEP; }
    if (dagBodyEl.scrollTop < EXT_TH * zoom) { ny -= EXT_STEP; nh += EXT_STEP; }
    if (dagBodyEl.scrollLeft + cw > (vb.x + vb.w) * zoom - EXT_TH * zoom) nw += EXT_STEP;
    if (dagBodyEl.scrollTop + ch > (vb.y + vb.h) * zoom - EXT_TH * zoom) nh += EXT_STEP;
    if (nx === vb.x && ny === vb.y && nw === vb.w && nh === vb.h) return;
    setSvgSize(curSvg, nw, nh, nx, ny);
    cvs = { x: nx, y: ny, w: nw, h: nh };
    // 原点向左/上移：内容随之右/下移同样的量，补偿滚动保持视口内容不动
    if (nx < vb.x) dagBodyEl.scrollLeft += (vb.x - nx) * zoom;
    if (ny < vb.y) dagBodyEl.scrollTop += (vb.y - ny) * zoom;
  }

  // ---------- 小地图（048-5.3）----------
  // 可见节点 > MM_MIN_NODES 时右下角出现；只画节点色块 + 当前视口虚线框（点击/拖拽 = 导航）
  const MM_W = 160, MM_H = 96, MM_MIN_NODES = 30;
  function scheduleMinimap() {
    if (miniRaf) return;
    const raf = window.requestAnimationFrame || ((fn) => setTimeout(fn, 16));
    miniRaf = raf(() => { miniRaf = 0; renderMinimap(); });
  }
  function renderMinimap() {
    if (!miniEl || !miniEl.isConnected || !curLay) return;
    const svg = miniEl.querySelector('svg');
    if (!svg) return;
    // 逻辑区域实时读主图 viewBox（无极画布：原点可为负 + 拖动中 grow 会扩）；
    // 小地图与主图共用同一 viewBox → rect 直接用逻辑坐标，无需平移
    const vb = curSvg && curSvg.isConnected
      ? vbSize(curSvg)
      : { x: curLay.vx || 0, y: curLay.vy || 0, w: curLay.width || 1, h: curLay.height || 1 };
    svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${Math.max(vb.w, 1)} ${Math.max(vb.h, 1)}`);
    const s = Math.min(MM_W / Math.max(vb.w, 1), MM_H / Math.max(vb.h, 1)); // 等比缩进 160×96（短边贴合）
    // 节点色块：几百个 rect 的 innerHTML 重建代价可忽略（rAF 节流下）
    let html = '';
    for (const n of curLay.nodes) {
      if (!n.task) continue;
      html += '<rect class="tk-mm-n" data-status="' + n.task.status + '" x="' + n.x + '" y="' + n.y + '" width="' + (n.w || NW) + '" height="' + (n.h || NH) + '" rx="3"></rect>';
    }
    // 视口框：屏幕像素（scrollLeft/Top + clientWidth/Height）→ 逻辑坐标（÷zoom + viewBox 原点）
    const cw = dagBodyEl ? dagBodyEl.clientWidth : 0, ch = dagBodyEl ? dagBodyEl.clientHeight : 0;
    if (cw && ch) {
      html += '<rect class="tk-mm-vp" x="' + (dagBodyEl.scrollLeft / zoom + vb.x) + '" y="' + (dagBodyEl.scrollTop / zoom + vb.y) + '" width="' + (cw / zoom) + '" height="' + (ch / zoom) + '"></rect>';
    }
    svg.innerHTML = html;
    const w = Math.max(1, vb.w * s), h = Math.max(1, vb.h * s);
    svg.setAttribute('width', Math.ceil(w));
    svg.setAttribute('height', Math.ceil(h));
  }
  // 拖动节点扩画布时小地图比例已变：grow 处调用（renderDag 重建时不需要——创建即绘制）
  function onCanvasGrow() { if (miniEl) scheduleMinimap(); }

  // ---------- 关键路径（048-6.1）----------
  // 在可见集合上做拓扑 DP 最长链（按跳数；done 不参与，否则链永远指向历史任务）。
  // Kahn 拓扑序保证 dist[u] 出队时已定，松弛后继即可。返回有序 id 链。
  function critChain(list) {
    const ids = new Set(list.filter((t) => t.status !== 'done').map((t) => t.id));
    if (!ids.size) return [];
    const indeg = new Map(), succ = new Map();
    for (const id of ids) { indeg.set(id, 0); succ.set(id, []); }
    for (const t of list) {
      if (!ids.has(t.id)) continue;
      for (const d of t.deps) {
        if (!ids.has(d)) continue;
        indeg.set(t.id, indeg.get(t.id) + 1);
        succ.get(d).push(t.id);
      }
    }
    const dist = new Map(), prev = new Map();
    const q = [];
    for (const id of ids) if (indeg.get(id) === 0) { dist.set(id, 1); q.push(id); }
    for (let h = 0; h < q.length; h++) {
      const u = q[h];
      for (const v of succ.get(u)) {
        if ((dist.get(v) || 0) < dist.get(u) + 1) { dist.set(v, dist.get(u) + 1); prev.set(v, u); }
        indeg.set(v, indeg.get(v) - 1);
        if (indeg.get(v) === 0) { if (!dist.has(v)) dist.set(v, 1); q.push(v); }
      }
    }
    let best = null, bd = 0;
    for (const [id, d] of dist) if (d > bd) { bd = d; best = id; }
    const chain = [];
    while (best) { chain.unshift(best); best = prev.get(best) || null; }
    return chain;
  }
  function toggleCrit() {
    critOn = !critOn;
    try { localStorage.setItem('myide-tasks-crit', critOn ? '1' : '0'); } catch {}
    render();
  }
  // 048-P2 布局切换：拓扑/泳道/甘特（持久化；切换后重适应画布）
  function setLayoutMode(m) {
    if (!LAYOUTS.includes(m) || m === layoutMode) return false;
    layoutMode = m;
    try { localStorage.setItem('myide-tasks-layout', layoutMode); } catch {}
    render();
    fitView(); // 布局变了内容尺寸大变：自动适应一次（jsdom 无布局时内部跳过）
    return true;
  }
  // ---------- AI 联动（048-P2）----------
  // 任务数据序列化：紧凑 + AI 友好（id 用短名，依赖用「标题(id3)」人读得懂的格式；
  // 含状态/优先级/预计耗时/备注摘要 + 关键路径 + 阻塞关系，聚焦「找瓶颈」）
  function serializeForAI() {
    const nm = {}; // id → 短名 T1..Tn（按创建序稳定编号）
    tasks.slice().sort((a, b) => (a.createdAt - b.createdAt) || (a.id < b.id ? -1 : 1))
      .forEach((t, i) => { nm[t.id] = 'T' + (i + 1); });
    const lines = tasks.map((t) => {
      let s = nm[t.id] + ' 「' + t.title + '」 [' + ST_NAME[t.status] + '/' + PRIO_NAME[t.priority] + ']';
      if (t.estimateMin) s += ' 预计' + t.estimateMin + '分钟';
      if (t.parentId && nm[t.parentId]) s += ' (子任务of ' + nm[t.parentId] + ')';
      if (t.deps.length) s += ' 依赖: ' + t.deps.filter((d) => nm[d]).map((d) => nm[d]).join(',');
      const bl = blockedList(t);
      if (bl.length) s += ' ←被阻塞: ' + bl.map((p) => nm[p.id]).join(',');
      if (t.note) s += ' 备注: ' + t.note.split('\n')[0].slice(0, 40);
      return s;
    });
    const chain = critChain(tasks).map((id) => nm[id]).join(' → ') || '（无）';
    const done = tasks.filter((t) => t.status === 'done').length;
    const doing = tasks.filter((t) => t.status === 'doing').length;
    return '共 ' + tasks.length + ' 个任务（已完成 ' + done + ' / 进行中 ' + doing + ' / 待办 ' + (tasks.length - done - doing) + '）\n'
      + lines.join('\n')
      + '\n关键路径（最长依赖链）: ' + chain
      + '\n\n请基于以上任务数据：1) 找出进度瓶颈（谁卡住了关键路径/谁阻塞了最多任务）；2) 给出关键路径上的推进建议（优先做什么、什么可以并行）；3) 指出可疑的依赖设计（不必要的串行）；4) 如有大任务适合拆分为子任务，给出拆分建议。用简洁的中文分点回答。';
  }
  function aiAnalyze() {
    if (!tasks.length) { if (window.MI) MI.toast('暂无任务可分析', 'err'); return false; }
    if (!window.AiPanel || !AiPanel.ask) { if (window.MI) MI.toast('AI 面板未就绪', 'err'); return false; }
    const ok = AiPanel.ask(serializeForAI());
    if (!ok && window.MI) MI.toast('AI 正在生成中，请稍候', 'err');
    return ok;
  }

  // ---------- hover 链路高亮（048-6.2，清单行联动共用）----------
  function highlightChain(id) {
    if (!dagBodyEl || view !== 'dag') return;
    const svg = dagBodyEl.querySelector('.tk-svg');
    if (!svg) return;
    const rel = relatedOf(id); // 上下游传导集合（含自身）
    svg.querySelectorAll('g.tk-node').forEach((g) => {
      const on = rel.has(g.dataset.id);
      g.classList.toggle('dim', !on);
      g.classList.toggle('hl', on);
    });
    svg.querySelectorAll('path.tk-edge').forEach((p) => {
      const on = rel.has(p.dataset.from) && rel.has(p.dataset.to);
      p.classList.toggle('dim', !on);
    });
  }
  function clearChainHi() {
    if (!dagBodyEl) return;
    dagBodyEl.querySelectorAll('.dim, .hl').forEach((x) => x.classList.remove('dim', 'hl'));
  }

  // ---------- hover 信息卡片（048-6.3）----------
  let hoverCard = null, hoverTimer = 0;
  function showHoverCard(g, n) {
    const t = n.task;
    if (!t) return;
    hideHoverCard();
    hoverTimer = setTimeout(() => {
      if (!dagBodyEl || !g.isConnected) return;
      hideHoverCard();
      const card = document.createElement('div');
      card.className = 'tk-hover-card';
      const lines = [
        '状态：' + ST_NAME[t.status] + ' · 优先级：' + PRIO_NAME[t.priority],
        '依赖：' + t.deps.length + ' 项 · 被 ' + tasks.filter((x) => x.deps.includes(t.id)).length + ' 个任务依赖',
      ];
      if (t.note) lines.push('备注：' + t.note.split('\n').slice(0, 3).join(' / '));
      card.innerHTML = '<div class="tk-hc-title"></div><div class="tk-hc-body"></div>';
      card.querySelector('.tk-hc-title').textContent = t.title;
      card.querySelector('.tk-hc-body').textContent = lines.join('\n');
      // 定位：节点右下角（逻辑坐标 × zoom + 容器滚动补偿）
      const vb = curSvg ? vbSize(curSvg) : { x: 0, y: 0 };
      const left = (n.x - vb.x + (n.w || NW)) * zoom - dagBodyEl.scrollLeft + 8;
      const top = (n.y - vb.y + (n.h || NH)) * zoom - dagBodyEl.scrollTop + 6;
      card.style.left = Math.max(4, Math.min(left, dagBodyEl.clientWidth - 200)) + 'px';
      card.style.top = Math.max(4, Math.min(top, Math.max(4, dagBodyEl.clientHeight - 120))) + 'px';
      dagBodyEl.appendChild(card);
      hoverCard = card;
    }, 150); // 防快速划过误弹
  }
  function hideHoverCard() {
    if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = 0; }
    if (hoverCard && hoverCard.parentNode) hoverCard.parentNode.removeChild(hoverCard);
    hoverCard = null;
  }

  function renderDag() {
    if (!dagBodyEl) return;
    // ★ 保留视口位置（按「逻辑坐标」锚定）：innerHTML 清空重建会把滚动归零；
    // 且重建后画布 viewBox/尺寸常会随内容变化（新任务、粘滞扩展、grow），
    // 只恢复旧 scrollTop/Left 像素值会指向不同内容 → 视野漂移（用户：位置老飞走）。
    // 这里记录重建前视口左上角的画布逻辑坐标，重建后按新 viewBox 原点换算回
    // 滚动位置 —— 无论画布怎么长，视野锁在原来的内容上。
    const vbBefore = (curSvg && curSvg.isConnected) ? vbSize(curSvg) : null;
    const hasLayout = dagBodyEl.clientWidth > 0 || dagBodyEl.clientHeight > 0;
    const vpAnchor = (vbBefore && hasLayout && Number.isFinite(dagBodyEl.scrollLeft))
      ? { lx: vbBefore.x + dagBodyEl.scrollLeft / zoom, ly: vbBefore.y + dagBodyEl.scrollTop / zoom }
      : null;
    const restoreScroll = () => {
      if (!vpAnchor) return;
      const vbNow = (curSvg && curSvg.isConnected) ? vbSize(curSvg) : null;
      if (!vbNow) return;
      dagBodyEl.scrollLeft = (vpAnchor.lx - vbNow.x) * zoom;
      dagBodyEl.scrollTop = (vpAnchor.ly - vbNow.y) * zoom;
    };
    dagBodyEl.innerHTML = '';
    if (!tasks.length && loadState !== 'ready') {
      if (dagCountEl) dagCountEl.textContent = loadState === 'loading' ? '正在载入' : '载入失败';
      return;
    }
    // 可见度过滤（菜单四态）：全部 / 只看可执行 / 不显示已完成 / 隐藏完结链路。
    // 左侧清单的分组收起（groupFold）只管清单展示，不影响右侧依赖图 —— 图的显示只由可见度菜单决定。
    // 聚焦模式优先：只看焦点任务及上下传导的关联链。阻塞判定仍按全量数据算（byId 全局查），语义不失真
    const focusSet = focusId ? relatedOf(focusId) : null;
    const vis = focusSet
      ? tasks.filter((t) => focusSet.has(t.id))
      : tasks.filter((t) =>
        (visMode !== 'ready' || isReady(t)) &&
        (visMode !== 'doing' || t.status === 'doing') &&
        (t.status !== 'done' || visMode !== 'hideDone') &&
        !chainHiddenIds().has(t.id));
    const filtered = vis.length < tasks.length;
    // 关键路径（048-6.1）：无论开关都重算（链数据供 count/测试读；渲染只看 critOn）
    critIds = critChain(vis);
    critEdgeKeys = new Set();
    for (let i = 0; i + 1 < critIds.length; i++) critEdgeKeys.add(critIds[i] + '→' + critIds[i + 1]);
    if (dagCountEl) {
      const bl = vis.reduce((m, t) => m + blockedCount(t), 0);
      const depN = vis.reduce((m, t) => m + t.deps.length, 0);
      let s = vis.length + ' 任务 · ' + depN + ' 依赖' + (bl ? ' · ' + bl + ' 个阻塞' : '');
      if (critIds.length >= 2) s += ' · 最长链 ' + critIds.length + ' 步';
      if (focusSet) {
        const ft = byId(focusId);
        s += ' · 聚焦「' + (ft ? clip(ft.title, 12) : focusId) + '」';
      }
      if (filtered) {
        const why = [];
        if (focusSet) why.push('聚焦');
        if (visMode === 'ready') why.push('只看可执行');
        if (visMode === 'doing') why.push('只看进行中');
        if (visMode === 'hideDone') why.push('不显示已完成');
        if (visMode === 'doneChain') why.push('隐藏完结链路');
        s += ' · 已过滤（' + why.join(' + ') + '，共 ' + tasks.length + ' 个）';
      }
      dagCountEl.textContent = s;
    }
    if (!tasks.length) { empty('暂无任务，双击空白处或点击右上「新建」添加', dagBodyEl); return; }
    if (!vis.length) {
      empty('没有符合当前过滤条件的任务（点上方按钮切换可见度）', dagBodyEl);
      return;
    }
    // 048-P2 甘特视图：同套 vis/统计/选中/框选/缩放基础设施，走独立渲染
    if (layoutMode === 'gantt') { renderGantt(vis, restoreScroll); return; }
    // 048-P2 子任务折叠（仅拓扑/泳道）：折叠组的子任务从可见集合剔除，
    // 子任务的组外依赖边转接到父节点（组内边省略）——图读起来「组」就是一个大节点。
    // 实现：克隆任务对象并替换 deps（布局函数零改动；克隆体只用于本帧渲染，写操作全按 id 走原数据）
    let vis2 = vis;
    let hiddenByFold = null; // 被折叠隐藏的任务 id → 所属折叠组父 id
    if (layoutMode !== 'gantt') {
      hiddenByFold = new Map();
      for (const t of vis) {
        if (!t.parentId || !subFolded.has(t.parentId)) continue;
        // 沿 parentId 链向上找最近的「已折叠且在可见集内」的祖先（嵌套组归最近的折叠组）
        let p = t.parentId, host = null;
        const seen = new Set([t.id]);
        while (p && !seen.has(p)) {
          seen.add(p);
          if (subFolded.has(p) && vis.some((x) => x.id === p)) { host = p; break; }
          p = (byId(p) || {}).parentId || null;
        }
        if (host) hiddenByFold.set(t.id, host);
      }
      if (hiddenByFold.size) {
        const rep = (id) => hiddenByFold.get(id) || id;
        // 被隐藏成员的「出边」（它依赖组外任务）转接并入宿主组父的 deps——
        // 只处理 vis2 成员的 deps 会丢掉隐藏任务自己的出边（如 子B→外部 折叠后消失）
        const extra = new Map(); // 宿主 → 并入的依赖 Set
        for (const t of vis) {
          const host = hiddenByFold.get(t.id);
          if (!host) continue;
          for (const d of t.deps) {
            const r = rep(d);
            if (r === host) continue; // 组内边
            if (!extra.has(host)) extra.set(host, new Set());
            extra.get(host).add(r);
          }
        }
        vis2 = vis.filter((t) => !hiddenByFold.has(t.id)).map((t) => {
          const ex = extra.get(t.id);
          if (!ex && !t.deps.length) return t;
          const base = [...new Set([...t.deps.map(rep), ...(ex || [])])];
          const nd = [];
          for (const d of base) {
            if (d !== t.id && !nd.includes(d)) nd.push(d);
          }
          if (!ex && nd.length === t.deps.length && nd.every((x, i) => x === t.deps[i])) return t;
          return Object.assign({}, t, { deps: nd }); // 浅克隆换 deps
        });
      }
    }
    const hasDep = vis.some((t) => t.deps.length);
    const lay = dagLayout(vis2, layoutMode === 'lane' ? 'lane' : 'topo'); // 只对可见子图布局，隐藏节点的关联边一并消失（无断头线）
    curLay = lay; // 框选监听挂常驻容器（dagBodyEl），需跨渲染取最新布局
    // 自由位置：拖动过的节点（x/y 非空）覆盖自动布局坐标；画布尺寸随之扩大。
    // 泳道模式下位置无意义（y 由状态泳道决定），跳过覆盖
    if (layoutMode === 'topo') {
      for (const n of lay.nodes) {
        const t = n.task;
        if (t && Number.isFinite(t.x) && Number.isFinite(t.y)) { n.x = t.x; n.y = t.y; }
      }
      // 048-P2 展开的子任务：围绕父节点就近排布（父下方一列，避免跨大半个画布找子任务）
      for (const n of lay.nodes) {
        const t = n.task;
        if (!t || !t.parentId) continue;
        const p = lay.nodes.find((x) => x.id === t.parentId);
        if (!p) continue; // 父被过滤（聚焦/可见度）：子按普通节点自动布局
        const sibs = lay.nodes.filter((x) => x.task && x.task.parentId === t.parentId);
        const idx = sibs.indexOf(n);
        const col = idx % 3, row = Math.floor(idx / 3);
        n.x = p.x + col * (NW + GX);
        n.y = p.y + NH + GY + row * (NH + GY);
      }
    }
    // 画布尺寸 = 内容包围盒 + 边距；无极画布：手动位置可为负 → viewBox 原点取内容最小坐标
    // （自动布局恒非负，原点退化为 0 0，与旧行为一致）
    let minX = 0, minY = 0;
    for (const n of lay.nodes) {
      lay.width = Math.max(lay.width, n.x + (n.w || NW) + PAD);
      lay.height = Math.max(lay.height, n.y + (n.h || NH) + PAD + 12); // 底部锚点余量
      minX = Math.min(minX, Math.floor(n.x - PAD));
      minY = Math.min(minY, Math.floor(n.y - PAD));
    }
    lay.vx = minX; lay.vy = minY;
    if (minX < 0) lay.width += -minX;
    if (minY < 0) lay.height += -minY;
    // 无极画布（粘滞区域）：画布 = 内容包围盒 ∪ 历史画布区域（只增不减）。
    // 滚出去的空旷地带在重渲染后仍保留 —— 拖动节点/改状态不会把视口弹回内容包围盒
    if (!cvsInit) {
      cvs = { x: lay.vx, y: lay.vy, w: lay.width, h: lay.height };
      cvsInit = true;
    } else {
      const x2 = Math.min(cvs.x, lay.vx), y2 = Math.min(cvs.y, lay.vy);
      const r2 = Math.max(cvs.x + cvs.w, lay.vx + lay.width);
      const b2 = Math.max(cvs.y + cvs.h, lay.vy + lay.height);
      cvs = { x: x2, y: y2, w: r2 - x2, h: b2 - y2 };
    }
    // 记录本帧各节点画布坐标：前后继任务就近落位的基点（在过滤后可见节点上）
    lastPos.clear();
    for (const n of lay.nodes) lastPos.set(n.id, { x: n.x, y: n.y });
    const NS = 'http://www.w3.org/2000/svg';
    const el = (tag, attrs) => {
      const e = document.createElementNS(NS, tag);
      for (const k in attrs) e.setAttribute(k, attrs[k]);
      return e;
    };

    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'tk-svg');
    setSvgSize(svg, cvs.w, cvs.h, cvs.x, cvs.y); // width/height 属性 = 逻辑 × zoom，viewBox = 画布区域（原点可为负）
    curSvg = svg; // 常驻容器上的滚轮/平移监听需要跨渲染访问当前 svg

    // 箭头（正常 / 阻塞两色）
    // ★ 配色一律走 CSS 类：SVG 表现属性里的 var(--x) 在 Chromium 不生效，
    //   而写成 inline style 又会盖掉 :hover 规则（优先级更高），两条路都不能要
    const defs = el('defs');
    [['tk-arrow', 'tk-arrow-head'], ['tk-arrow-b', 'tk-arrow-head blocked']].forEach(([id, cls]) => {
      const m = el('marker', {
        id, viewBox: '0 0 10 10', refX: 9, refY: 5,
        markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse',
      });
      m.appendChild(el('path', { class: cls, d: 'M 0 0 L 10 5 L 0 10 z' }));
      defs.appendChild(m);
    });
    svg.appendChild(defs);

    // 048-P2 泳道模式：三条状态带垫底（整块浅色区分 + 泳道标签），节点/边画在其上
    if (layoutMode === 'lane' && Array.isArray(lay.lanes)) {
      for (const ln of lay.lanes) {
        svg.appendChild(el('rect', {
          class: 'tk-lane-band', 'data-status': ln.status,
          x: lay.vx || 0, y: ln.y, width: Math.max(lay.width, 200), height: ln.h, rx: 8,
        }));
        const lb = el('text', { class: 'tk-lane-label', x: (lay.vx || 0) + PAD + 4, y: ln.y + 18 });
        lb.textContent = ST_NAME[ln.status] + '（' + ln.count + '）';
        svg.appendChild(lb);
      }
    }

    const pos = {};
    for (const n of lay.nodes) pos[n.id] = n;
    // 边先画（垫在节点下层）
    for (const e of lay.edges) {
      const a = pos[e.from], b = pos[e.to];
      if (!a || !b) continue;
      const x1 = a.x + NW / 2, y1 = a.y + NH;
      const x2 = b.x + NW / 2, y2 = b.y;
      const k = Math.max(10, (y2 - y1) * 0.5);
      const onCrit = critOn && critEdgeKeys.has(e.from + '→' + e.to); // 048-6.1 关键路径边
      const p = el('path', {
        class: 'tk-edge' + (e.blocked ? ' blocked' : '') + (onCrit ? ' crit' : ''), // 阻塞链：虚线红；关键路径：加粗着色
        d: `M ${x1} ${y1} C ${x1} ${y1 + k}, ${x2} ${y2 - k}, ${x2} ${y2}`,
        'marker-end': e.blocked ? 'url(#tk-arrow-b)' : 'url(#tk-arrow)',
      });
      p.setAttribute('data-from', e.from);
      p.setAttribute('data-to', e.to);
      // tooltip：说清谁依赖谁（边方向 = 箭头方向）
      const fT = byId(e.from), tT = byId(e.to);
      p.appendChild(el('title')).textContent =
        (tT ? tT.title : e.to) + ' 依赖 ' + (fT ? fT.title : e.from) + '（右键删除这条依赖）';
      p.oncontextmenu = (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        const f2 = byId(e.from), t2 = byId(e.to);
        if (!f2 || !t2) return;
        openCtxMenu(ev, (mk, mkTitle) => {
          mkTitle(clip(t2.title, 20) + ' ← ' + clip(f2.title, 20));
          mk('✂ 删除这条依赖', () => {
            removeDep(t2.id, f2.id);

          }, true);
        });
      };
      svg.appendChild(p);
    }
    for (const n of lay.nodes) {
      const t = n.task;
      if (!t) continue;
      // 048-P2 任务组：直接子任务数（折叠态徽章数据）。折叠时链上成员的组父也算 crit（组代表成员显示）
      const kids = childrenOf(n.id);
      const isGroup = !!kids.length;
      const folded = isGroup && subFolded.has(n.id);
      const onCrit = critOn && (critIds.includes(n.id) ||
        (hiddenByFold && critIds.some((cid) => hiddenByFold.get(cid) === n.id))); // 048-6.1 关键路径节点（含折叠组代表）
      const g = el('g', {
        class: 'tk-node' + (isSel(n.id) ? ' sel' : '') + (onCrit ? ' crit' : '') + (isGroup ? ' grp' : '') + (folded ? ' folded' : ''),
      });
      g.setAttribute('transform', `translate(${n.x},${n.y})`);
      g.setAttribute('data-id', n.id);
      g.setAttribute('data-status', t.status); // 状态着色交给 CSS（主题变量 + hover 可覆盖）
      g.appendChild(el('rect', { class: 'tk-n-box', x: 0, y: 0, width: NW, height: NH, rx: 6 }));
      if (t.priority === 'high') {
        g.appendChild(el('rect', { class: 'tk-n-prio', x: 0, y: 0, width: 4, height: NH, rx: 2 }));
      }
      // 048-6.3 备注角标：右上角小圆点（有 note 才有；详情看 hover 卡片）
      if (t.note) {
        const nb = el('circle', { class: 'tk-n-note', cx: NW - 8, cy: 8, r: 3 });
        nb.appendChild(el('title')).textContent = '有备注：' + t.note.split('\n')[0];
        g.appendChild(nb);
      }
      // 048-P2 任务组徽章：子任务进度（done/total），点击折叠/展开（不冒泡成选中）
      if (isGroup) {
        const all = groupIds(n.id);
        let kd = 0;
        for (const id of all) { const x = byId(id); if (x && x.status === 'done') kd++; }
        const badge = el('g', { class: 'tk-n-grp' + (folded ? ' folded' : '') });
        badge.appendChild(el('rect', { class: 'tk-n-grp-bg', x: NW - 8, y: -9, width: 34, height: 15, rx: 7.5 }));
        const bt = el('text', { class: 'tk-n-grp-t', x: NW + 9, y: 2 });
        bt.textContent = (folded ? '▸' : '▾') + kd + '/' + (all.size - 1);
        badge.appendChild(bt);
        badge.appendChild(el('title')).textContent = folded
          ? '展开 ' + (all.size - 1) + ' 个子任务'
          : '收起 ' + (all.size - 1) + ' 个子任务（图上子任务隐藏，外部依赖转接到本节点）';
        badge.onclick = (ev) => { ev.stopPropagation(); toggleSubFold(n.id); };
        g.appendChild(badge);
      }
      const t1 = el('text', { class: 'tk-n-title', x: 11, y: 17 });
      t1.textContent = clip(t.title, 16);
      g.appendChild(t1);
      const t2 = el('text', { class: 'tk-n-sub', x: 11, y: 32 });
      const blockers = blockedList(t);
      t2.textContent = (t.status === 'done' ? '● ' : t.status === 'doing' ? '◐ ' : '○ ') + n.id;
      g.appendChild(t2);
      // 048-6.3 内联操作（hover 出现）：＋ = 原地建后继（自动挂依赖）；✓ = 切换状态
      const ops = el('g', { class: 'tk-ops' });
      const opAdd = el('g', { class: 'tk-op' });
      opAdd.appendChild(el('circle', { class: 'tk-op-bg', cx: NW - 12, cy: -10, r: 8 }));
      const opAddT = el('text', { class: 'tk-op-t', x: NW - 12, y: -6.5 });
      opAddT.textContent = '＋';
      opAdd.appendChild(opAddT);
      opAdd.appendChild(el('title')).textContent = '新建后继任务（自动依赖本任务）';
      opAdd.onclick = (ev) => {
        ev.stopPropagation();
        const r = dagBodyEl.getBoundingClientRect();
        openDagNewInput(r.left + (n.x + NW / 2) * zoom, r.top + (n.y + NH + 30) * zoom, n.id);
      };
      ops.appendChild(opAdd);
      const opDone = el('g', { class: 'tk-op' });
      opDone.appendChild(el('circle', { class: 'tk-op-bg', cx: NW - 32, cy: -10, r: 8 }));
      const opDoneT = el('text', { class: 'tk-op-t', x: NW - 32, y: -6.5 });
      opDoneT.textContent = t.status === 'done' ? '↺' : '✓';
      opDone.appendChild(opDoneT);
      opDone.appendChild(el('title')).textContent = t.status === 'done' ? '回到待办' : '标记完成';
      opDone.onclick = (ev) => { ev.stopPropagation(); cycleCheck(n.id); };
      ops.appendChild(opDone);
      g.appendChild(ops);
      // 048-6.2 hover：链路高亮（上下游淡出其余）+ 6.3 hover 信息卡片（150ms 防误弹）
      g.addEventListener('mouseenter', () => {
        highlightChain(n.id);
        showHoverCard(g, n);
      });
      g.addEventListener('mouseleave', () => {
        clearChainHi();
        hideHoverCard();
      });
      // 状态快切热区：只覆盖第二行的状态图标（原来 24×NH 盖住节点左列，点击选中常误触改状态）
      const hot = el('rect', { class: 'tk-hot', x: 5, y: 22, width: 20, height: 15 });
      hot.appendChild(el('title')).textContent =
        t.status === 'done' ? '点击回到待办' : '点击标记完成（右键节点可选进行中）';
      hot.onclick = (ev) => { ev.stopPropagation(); cycleCheck(n.id); };
      g.appendChild(hot);
      // 连线锚点（节点底部小圆点）：从锚点拖出 = 建立依赖；节点本体拖动 = 移动位置
      const anchor = el('circle', { class: 'tk-anchor', cx: NW / 2, cy: NH + 6, r: 5 });
      anchor.appendChild(el('title')).textContent = '从此拖到目标任务 = 建立依赖（' + clip(t.title, 12) + ' → 目标）';
      g.appendChild(anchor);
      // tooltip：所有节点统一给出全量信息（原来只有被阻塞节点有提示）
      const tip = [t.title, '状态：' + ST_NAME[t.status] + ' · 优先级：' + PRIO_NAME[t.priority]];
      if (t.estimateMin) tip.push('预计耗时：' + t.estimateMin + ' 分钟');
      if (t.note) tip.push('备注：' + t.note.split('\n')[0]);
      if (t.status !== 'done' && blockers.length) {
        tip.push('被未完成任务阻塞：' + blockers.map((p) => p.title).join('、'));
      }
      tip.push('单击选中 · 双击改名 · 右键更多 · 拖动=移动 · 从底部锚点拖=建立依赖');
      g.appendChild(el('title')).textContent = tip.join('\n');
      // 选中保留 onclick（与拖拽的 mouseup 选中幂等共存；合成 click 事件也能选中）
      // 真实浏览器点击 = mouseup(onUp 已选中) + 紧随的合成 click：80ms 内的 click 让位，否则 Ctrl+点击会切换两次互相抵消
      g.onclick = (ev) => { if (Date.now() - upClickAt < 80) return; selectOne(n.id, !!(ev && (ev.ctrlKey || ev.metaKey))); };
      g.ondblclick = () => editTitle(n.id);
      g.oncontextmenu = (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        if (!isSel(n.id)) selectOne(n.id, false); // 右键组内节点保持多选，批量操作可达
        showCtx(ev, t); // 与清单右键同一套菜单
      };
      svg.appendChild(g);
    }

    // ---- 拖拽双模式：节点本体拖动=移动位置；从底部锚点拖到目标=建立依赖 ----
    // mousedown 记起点；位移>4px 判定开始拖，否则松手时按普通点击=选中
    let drag = null;
    let upClickAt = 0; // onUp 处理“未拖动的点击”选中时间：紧接着浏览器合成的 click 事件据此让位（防双触发）
    const svgPt = (ev) => {
      const r = svg.getBoundingClientRect();
      if (!r.width || !r.height) return { x: 0, y: 0 }; // jsdom 无布局：别产出 NaN
      // ★ 换算一律以 viewBox（逻辑区域，原点可为负）为准：缩放后 width 属性 = 逻辑 × zoom，
      //   拿 width 属性做换算会把屏幕像素当成逻辑坐标，拖拽/框选/连线全部漂移
      const vb = vbSize(svg); // 实时读：拖动中画布会扩大（grow），层局部变量已过期
      return {
        x: (ev.clientX - r.left) * vb.w / r.width + vb.x,
        y: (ev.clientY - r.top) * vb.h / r.height + vb.y,
      };
    };
    const nodeAt = (p) => lay.nodes.find(
      (n) => p.x >= n.x && p.x <= n.x + NW && p.y >= n.y && p.y <= n.y + NH) || null;
    const dropOk = (src, tgt) => {
      if (tgt.id === src.id) return false;
      const tT = byId(tgt.id);
      return !!tT && !tT.deps.includes(src.id) && !wouldCycle(tgt.id, src.id);
    };
    const clearHi = () => {
      svg.querySelectorAll('g.tk-node.drop-ok, g.tk-node.drop-no')
        .forEach((x) => x.classList.remove('drop-ok', 'drop-no'));
    };
    // 拖动中实时扩画布（无极：四个方向都可无限扩展）：节点拖出边缘外，svg viewBox 跟着长。
    // 向左/上扩 = viewBox 原点变负 + 宽高增大；内容在 svg 内整体平移 → 同步补偿滚动量，
    // 视觉位置不动（否则拖到左边缘时节点会瞬移、脱手）
    const grow = (x, y) => {
      const vb = vbSize(svg);
      const nx = Math.min(vb.x, Math.floor(x - PAD)); // 新原点（向左扩时为负）
      const ny = Math.min(vb.y, Math.floor(y - PAD));
      const nw = Math.max(vb.x + vb.w, Math.ceil(x + NW + PAD)) - nx;
      const nh = Math.max(vb.y + vb.h, Math.ceil(y + NH + PAD + 12)) - ny;
      if (nw === vb.w && nh === vb.h) return;
      setSvgSize(svg, nw, nh, nx, ny);
      cvs = { x: nx, y: ny, w: nw, h: nh }; // 拖动中的扩展同步进粘滞画布（松手后 render 不回缩）
      // 滚动补偿：原点向左/上移了多少逻辑单位，内容就在 svg 里右/下移多少像素
      if (dagBodyEl) {
        if (nx < vb.x) dagBodyEl.scrollLeft += (vb.x - nx) * zoom;
        if (ny < vb.y) dagBodyEl.scrollTop += (vb.y - ny) * zoom;
      }
      onCanvasGrow(); // viewBox 变了，小地图比例要跟着重算
    };
    // 移动节点时同步重算它的关联边（拖动中边跟手，不必全量重画）
    const relink = (id) => {
      svg.querySelectorAll('path.tk-edge').forEach((p2) => {
        const a = lay.nodes.find((x) => x.id === p2.dataset.from);
        const b = lay.nodes.find((x) => x.id === p2.dataset.to);
        if (!a || !b || (a.id !== id && b.id !== id)) return;
        const x1 = a.x + NW / 2, y1 = a.y + NH, x2 = b.x + NW / 2, y2 = b.y;
        const k = Math.max(10, (y2 - y1) * 0.5);
        p2.setAttribute('d', `M ${x1} ${y1} C ${x1} ${y1 + k}, ${x2} ${y2 - k}, ${x2} ${y2}`);
      });
    };
    svg.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0) return;
      if (!canEdit()) return;
      const owner = context;
      if (spaceDown) return; // 空格按住 = 平移模式：节点拖拽让位（见常驻容器上的平移监听）
      const gEl = ev.target.closest ? ev.target.closest('g.tk-node') : null;
      if (!gEl) return;
      const n = lay.nodes.find((x) => x.id === gEl.dataset.id);
      if (!n) return;
      ev.preventDefault();
      // ★ preventDefault 会阻止浏览器把焦点从输入框移走：点选节点后焦点仍留在
      // 侧栏输入框（如刚用输入框建过任务），随后按 Delete 全被输入框吃掉
      // （「选中图中的任务按 Delete 无效」的根因）。点进图 = 图上下文 → 释放外部输入焦点。
      const aeDn = document.activeElement;
      if (aeDn && aeDn !== document.body && !(dagBodyEl && dagBodyEl.contains(aeDn))) {
        try { aeDn.blur(); } catch {}
      }
      const mode = (ev.target.closest && ev.target.closest('.tk-anchor')) ? 'link' : 'move';
      // 048-P2 泳道/甘特模式：节点位置由布局决定（状态/时间），拖动位移忽略——
      // 但点击仍要选中（onUp 的 !moved 分支），所以不能直接 return
      const noMove = mode === 'move' && layoutMode !== 'topo';
      const x0 = ev.clientX, y0 = ev.clientY;
      const p0 = svgPt(ev); // move 模式基点（svg 坐标系）
      const origX = n.x, origY = n.y;
      const ctrl = !!(ev.ctrlKey || ev.metaKey); // Ctrl+拖起（没拖动=点击）参与多选
      drag = { src: n, mode, moved: false, line: null, target: null };
      // 多选整体拖动：抓起的是选中组内节点（且组 ≥2）→ 整组一起位移
      // （只收当前画布上可见的组员；框选/聚焦过滤掉的选中项不跟着动）
      const groupMove = (mode === 'move' && isSel(n.id) && selectionIds().length > 1)
        ? selectionIds()
            .filter((x) => x !== n.id && byId(x) && lay.nodes.some((m) => m.id === x))
            .map((x) => {
              const m = lay.nodes.find((y) => y.id === x);
              return { m, g: svg.querySelector('g.tk-node[data-id="' + x + '"]'), ox: m.x, oy: m.y };
            })
        : null;
      const onMove = (e2) => {
        if (!drag) return;
        if (!svg.isConnected) { cleanup(); return; } // 中途重渲染把 svg 换掉了
        if (noMove) return; // 泳道/甘特：位移忽略（点击走 onUp 选中分支）
        if (!drag.moved) {
          if (Math.hypot(e2.clientX - x0, e2.clientY - y0) < 4) return;
          drag.moved = true;
          svg.classList.add(drag.mode === 'link' ? 'tk-dragging' : 'tk-moving');
          if (drag.mode === 'link') {
            drag.line = el('path', { class: 'tk-drag-line' });
            svg.appendChild(drag.line);
          }
        }
        const p = svgPt(e2);
        if (drag.mode === 'move') {
          const dx = p.x - p0.x, dy = p.y - p0.y;
          n.x = origX + dx; // 无极画布：允许负坐标（grow 向左/上扩展 viewBox）
          n.y = origY + dy;
          gEl.setAttribute('transform', `translate(${n.x},${n.y})`);
          relink(n.id);
          let gx = n.x, gy = n.y; // 画布增长按整组最大边界算
          if (groupMove) {
            for (const o of groupMove) {
              o.m.x = o.ox + dx;
              o.m.y = o.oy + dy;
              if (o.g) o.g.setAttribute('transform', `translate(${o.m.x},${o.m.y})`);
              relink(o.m.id);
              gx = Math.max(gx, o.m.x); gy = Math.max(gy, o.m.y);
            }
          }
          grow(gx, gy);
          // 滚动跟随：节点拖到容器可视区边缘外时，把容器滚到节点处（否则扩了画布仍看不见）
          // 节点坐标是逻辑值（viewBox 原点可为负）→ 先减原点再乘 zoom 才是容器内像素
          const box = dagBodyEl;
          const vb2 = vbSize(svg);
          const py = (n.y + NH - vb2.y) * zoom, px = (n.x + NW - vb2.x) * zoom;
          if (py > box.scrollTop + box.clientHeight - 24) {
            box.scrollTop = py + 24 - box.clientHeight;
          }
          if (px > box.scrollLeft + box.clientWidth - 24) {
            box.scrollLeft = px + 24 - box.clientWidth;
          }
          return;
        }
        const ax = drag.src.x + NW / 2, ay = drag.src.y + NH + 6;
        drag.line.setAttribute('d', `M ${ax} ${ay} C ${ax} ${ay + 18}, ${p.x} ${p.y - 18}, ${p.x} ${p.y}`);
        clearHi();
        const t2 = nodeAt(p);
        drag.target = (t2 && t2.id !== drag.src.id) ? t2 : null;
        if (drag.target) {
          const gT = svg.querySelector('g.tk-node[data-id="' + drag.target.id + '"]');
          if (gT) gT.classList.add(dropOk(drag.src, drag.target) ? 'drop-ok' : 'drop-no');
        }
      };
      const onUp = () => {
        const src = drag && drag.src, tgt = drag && drag.target;
        const moved = drag && drag.moved, mode = drag && drag.mode;
        cleanup();
        if (!src || !ownsEdit(owner) || !svg.isConnected) return;
        if (!moved) { selectOne(src.id, ctrl); upClickAt = Date.now(); return; } // 普通点击=选中（Ctrl 加多选）；记时间戳让紧随的合成 click 让位
        if (mode === 'move') {
          // 整组落盘：一个历史条目（⟲ 一次撤回整组位移）；组外/单选拖动走原单节点路径
          if (groupMove && groupMove.length) {
            const entries = [{ id: src.id, x: src.x, y: src.y }]
              .concat(groupMove.map((o) => ({ id: o.m.id, x: o.m.x, y: o.m.y })));
            moveManyNodes(entries);

            return;
          }
          moveNode(src.id, src.x, src.y); return; // 落盘自由位置
        }
        if (!tgt) return; // 拖到空白：取消
        const r = addDep(tgt.id, src.id); // B 依赖 A（箭头 A→B）
        if (r.ok) {
          // 边已直接绘制，无需弹提示
        } else if (window.MI) {
          MI.toast(r.why + '，未添加', 'err');
        }
      };
      const cleanup = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (drag && drag.line && drag.line.parentNode) drag.line.parentNode.removeChild(drag.line);
        svg.classList.remove('tk-dragging', 'tk-moving');
        clearHi();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });

    // 框选监听已移至常驻容器 dagBodyEl（见 init 区）：svg 高度只到内容底边，
    // 若挂在 svg 上，其下方空白无法作为框选起点（用户实测：起点只能压着最下面一行元素）

    const wrap = document.createElement('div');
    wrap.className = 'tk-dag';
    wrap.appendChild(svg);
    dagBodyEl.appendChild(wrap);

    if (!hasDep) {
      const hint = document.createElement('div');
      hint.className = 'tk-dag-hint';
      hint.textContent = '任务之间还没有依赖关系：右键节点「依赖…」，或直接从一个节点拖到另一个节点';
      dagBodyEl.appendChild(hint);
    }
    // 图例（固定右下角）
    const legend = document.createElement('div');
    legend.className = 'tk-legend';
    legend.innerHTML =
      '<span><i class="lg lg-todo"></i>待办</span>' +
      '<span><i class="lg lg-doing"></i>进行中</span>' +
      '<span><i class="lg lg-done"></i>已完成</span>' +
      '<span><i class="lg lg-edge"></i>依赖</span>' +
      '<span><i class="lg lg-edge-b"></i>阻塞中</span>' +
      '<span><i class="lg lg-drag"></i>拖拽建立</span>';
    dagBodyEl.appendChild(legend);

    // 小地图（048-5.3）：可见节点 > 30 时右下角出现，图例让位上移（.has-mini）
    createMinimap(lay);
    restoreScroll(); // ★ 重建完成：恢复重建前的视口位置（画布不飞走）
  }

  // 小地图创建（renderDag / renderGantt 共用）：mkEl = svg 工厂（不同视图的 el 助手）
  function createMinimap(lay, mkEl) {
    miniEl = null;
    if (!dagBodyEl || !lay || lay.nodes.length <= MM_MIN_NODES) {
      if (dagBodyEl) dagBodyEl.classList.remove('has-mini');
      return;
    }
    const NS2 = 'http://www.w3.org/2000/svg';
    const elM = mkEl || ((tag, attrs) => {
      const e = document.createElementNS(NS2, tag);
      for (const k in attrs) e.setAttribute(k, attrs[k]);
      return e;
    });
    dagBodyEl.classList.add('has-mini');
    const mini = document.createElement('div');
    mini.className = 'tk-mini';
    mini.title = '小地图：点击/拖拽定位视图';
    const msvg = elM('svg', { class: 'tk-mm-svg' });
    msvg.setAttribute('viewBox', `${lay.vx || 0} ${lay.vy || 0} ${Math.max(1, lay.width)} ${Math.max(1, lay.height)}`);
    mini.appendChild(msvg);
    // 点击/拖拽 = 把大图视图中心移到该点（小地图屏幕像素 → 逻辑坐标 → 大图滚动量）
    const nav = (ev) => {
      const r = msvg.getBoundingClientRect();
      if (!r.width || !r.height) return; // jsdom 无布局：别把滚动量算成 NaN
      const vb = vbSize(msvg); // 与主图同域（renderMinimap 实时同步；原点可为负）
      const lx = (ev.clientX - r.left) / r.width * vb.w + vb.x;
      const ly = (ev.clientY - r.top) / r.height * vb.h + vb.y;
      const cw = dagBodyEl.clientWidth, ch = dagBodyEl.clientHeight;
      dagBodyEl.scrollLeft = Math.max(0, (lx - vb.x) * zoom - cw / 2);
      dagBodyEl.scrollTop = Math.max(0, (ly - vb.y) * zoom - ch / 2);
      scheduleMinimap();
    };
    mini.onmousedown = (ev) => {
      if (ev.button !== 0) return;
      ev.stopPropagation(); ev.preventDefault(); // 别冒泡成框选/节点拖拽
      nav(ev);
      const mv = (e2) => nav(e2);
      const up = () => {
        window.removeEventListener('mousemove', mv);
        window.removeEventListener('mouseup', up);
      };
      window.addEventListener('mousemove', mv);
      window.addEventListener('mouseup', up);
    };
    dagBodyEl.appendChild(mini);
    miniEl = mini;
    renderMinimap(); // 创建即绘制一次（其后靠 scroll/zoom/grow 的 rAF 节流同步）
  }

  // ---------- 甘特视图渲染（048-P2）----------
  // 横条 = 任务（x 起点 = 最早开始，宽 = 预计耗时）；关键路径常亮（甘特的价值就是直读工期瓶颈）。
  // 选中/框选/缩放/平移/小地图复用 DAG 基础设施（节点统一 g.tk-node + data-id）
  function renderGantt(vis, restoreScroll) {
    if (!dagBodyEl) return;
    const lay = ganttLayout(vis);
    curLay = lay;
    lastPos.clear(); // 甘特无自由位置：就近落位基点不适用
    const NS = 'http://www.w3.org/2000/svg';
    const el = (tag, attrs) => {
      const e = document.createElementNS(NS, tag);
      for (const k in attrs) e.setAttribute(k, attrs[k]);
      return e;
    };
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'tk-svg tk-gantt');
    setSvgSize(svg, lay.width, lay.height);
    curSvg = svg;
    const defs = el('defs');
    [['tk-arrow', 'tk-arrow-head'], ['tk-arrow-b', 'tk-arrow-head blocked']].forEach(([id, cls]) => {
      const m = el('marker', {
        id, viewBox: '0 0 10 10', refX: 9, refY: 5,
        markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse',
      });
      m.appendChild(el('path', { class: cls, d: 'M 0 0 L 10 5 L 0 10 z' }));
      defs.appendChild(m);
    });
    svg.appendChild(defs);

    // 时间网格：每 60 分钟一条竖线 + 刻度标签（>8h 改 120 分钟稀疏化）
    const step = lay.totalMin > 480 ? 120 : 60;
    for (let m = step; m <= lay.totalMin; m += step) {
      const gx = lay.labelW + m * lay.ppm;
      svg.appendChild(el('line', { class: 'tk-g-grid', x1: gx, y1: 0, x2: gx, y2: lay.height }));
      const gt = el('text', { class: 'tk-g-tick', x: gx + 3, y: 14 });
      gt.textContent = m >= 60 ? (m / 60) + 'h' : m + 'm';
      svg.appendChild(gt);
    }
    // 标签列与横条的竖直分隔线
    svg.appendChild(el('line', { class: 'tk-g-grid strong', x1: lay.labelW, y1: 0, x2: lay.labelW, y2: lay.height }));

    const pos = {};
    for (const n of lay.nodes) pos[n.id] = n;
    // 依赖连线（横条终点 → 依赖横条起点的折线箭头）
    for (const e of lay.edges) {
      const a = pos[e.from], b = pos[e.to];
      if (!a || !b) continue;
      const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2;
      const midX = Math.max(x1 + 8, x2 - 8);
      const p = el('path', {
        class: 'tk-edge tk-g-edge' + (e.blocked ? ' blocked' : ''),
        d: `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2 - 2} ${y2}`,
        'marker-end': e.blocked ? 'url(#tk-arrow-b)' : 'url(#tk-arrow)',
      });
      p.setAttribute('data-from', e.from);
      p.setAttribute('data-to', e.to);
      p.appendChild(el('title')).textContent = '依赖：前置完成后开始';
      svg.appendChild(p);
    }
    // 横条 + 左侧标签
    for (const n of lay.nodes) {
      const t = n.task;
      if (!t) continue;
      const onCrit = critIds.includes(n.id); // 甘特常亮关键路径（与 ⛓ 开关无关：排期视图的立身之本）
      const g = el('g', {
        class: 'tk-node tk-g-node' + (isSel(n.id) ? ' sel' : '') + (onCrit ? ' crit' : ''),
      });
      g.setAttribute('data-id', n.id);
      g.setAttribute('data-status', t.status);
      // 左侧标签（标题 + 耗时）——热点区覆盖整行，点击选中
      const lb = el('text', { class: 'tk-g-label', x: 8, y: n.y + n.h / 2 + 4 });
      lb.textContent = clip(t.title, 13);
      g.appendChild(lb);
      const lt = el('text', { class: 'tk-g-dur', x: lay.labelW - 8, y: n.y + n.h / 2 + 4 });
      lt.textContent = (n.dur >= 60 ? (Math.round(n.dur / 60 * 10) / 10) + 'h' : n.dur + 'm');
      g.appendChild(lt);
      // 横条本体
      const bar = el('rect', {
        class: 'tk-g-bar', x: n.x, y: n.y, width: n.w, height: n.h, rx: 4,
      });
      if (onCrit) bar.classList.add('crit');
      g.appendChild(bar);
      // 条内起始偏移提示（宽条才放文字，窄条 tooltip 里看）
      if (n.w >= 64) {
        const bt = el('text', { class: 'tk-g-bar-t', x: n.x + 6, y: n.y + n.h / 2 + 4 });
        bt.textContent = n.es === 0 ? '开始' : '+' + (n.es >= 60 ? (n.es / 60) + 'h' : n.es + 'm');
        g.appendChild(bt);
      }
      // tooltip：甘特语境的信息（最早开始/耗时/占用）
      const tip = [
        t.title,
        '状态：' + ST_NAME[t.status] + ' · 优先级：' + PRIO_NAME[t.priority],
        '最早开始：+' + (n.es >= 60 ? (n.es / 60) + 'h' : n.es + 'm') + ' · 预计耗时：' + (n.dur >= 60 ? (n.dur / 60) + 'h' : n.dur + 'm'),
        '依赖：' + t.deps.length + ' 项',
      ];
      if (t.note) tip.push('备注：' + t.note.split('\n')[0]);
      g.appendChild(el('title')).textContent = tip.join('\n');
      g.onclick = (ev) => { if (Date.now() - gUpClickAt < 80) return; selectOne(n.id, !!(ev && (ev.ctrlKey || ev.metaKey))); };
      g.ondblclick = () => editTitle(n.id);
      g.oncontextmenu = (ev) => { ev.preventDefault(); ev.stopPropagation(); if (!isSel(n.id)) selectOne(n.id, false); showCtx(ev, t); };
      g.addEventListener('mouseenter', () => highlightChain(n.id));
      g.addEventListener('mouseleave', () => clearChainHi());
      svg.appendChild(g);
    }

    const wrap = document.createElement('div');
    wrap.className = 'tk-dag';
    wrap.appendChild(svg);
    dagBodyEl.appendChild(wrap);

    // 图例（甘特语境）
    const legend = document.createElement('div');
    legend.className = 'tk-legend';
    legend.innerHTML =
      '<span><i class="lg lg-todo"></i>待办</span>' +
      '<span><i class="lg lg-doing"></i>进行中</span>' +
      '<span><i class="lg lg-done"></i>已完成</span>' +
      '<span><i class="lg lg-crit"></i>关键路径</span>' +
      '<span>空白起点 = 无前置</span>';
    dagBodyEl.appendChild(legend);
    createMinimap(lay, el);
    if (restoreScroll) restoreScroll(); // ★ 甘特重建同样保留视口位置
  }
  let gUpClickAt = 0; // 甘特条 click 让位变量（对齐 DAG 的 upClickAt 机制；防合成 click 双触发）

  // 双击图空白处 → 原地弹出输入框新建任务（位置即所见；自动布局不承诺节点停在该点）
  // depOnId（048-6.3 内联＋）：新建后自动依赖该任务（建后继）
  function openDagNewInput(cx, cy, depOnId) {
    if (!canEdit()) return undefined;
    const owner = context;
    if (!dagBodyEl || dagBodyEl.querySelector('.tk-dag-new')) return;
    const input = document.createElement('input');
    input.className = 'tk-dag-new';
    input.placeholder = '任务标题 · Enter 新建 · Esc 取消';
    input.spellcheck = false;
    const r = dagBodyEl.getBoundingClientRect();
    // ★ 绝对定位子元素随内容滚动：落点要补 scrollLeft/Top，否则滚动后输入框
    //   出现在离双击位置很远的地方（视觉上「位置乱飞」的一部分）
    input.style.left = Math.max(4, Math.min(cx - r.left + dagBodyEl.scrollLeft - 90, dagBodyEl.scrollLeft + r.width - 200)) + 'px';
    input.style.top = Math.max(4, cy - r.top + dagBodyEl.scrollTop - 14) + 'px';
    // ★ 双击点 → 画布逻辑坐标（新建任务的落点）：与节点拖拽同源换算（viewBox 原点可为负）。
    //   无依赖的新任务就近鼠标落位；有 depOnId 的后继走自动布局（就近排在源任务下方）
    let lx = null, ly = null;
    const svg = dagBodyEl.querySelector('.tk-svg');
    if (svg) {
      const sr = svg.getBoundingClientRect();
      if (sr.width && sr.height) {
        const vb = vbSize(svg);
        lx = (cx - sr.left) * vb.w / sr.width + vb.x;
        ly = (cy - sr.top) * vb.h / sr.height + vb.y;
      }
    }
    dagBodyEl.appendChild(input);
    setTimeout(() => { try { input.focus(); } catch {} }, 30);
    // settled 幂等：Esc 触发 close → 移除聚焦元素 → blur 再触发 commit，不能重复执行
    let settled = false;
    const close = () => { if (settled) return; settled = true; if (input.parentNode) input.parentNode.removeChild(input); };
    const commit = () => {
      if (settled) return;
      const v = input.value.trim();
      close();
      if (v && ownsEdit(owner)) {
        // depOnId（创建后继）：noPos → 位置交给自动布局就近排在源任务方向；
        // 普通新建：双击点即落点；换算失败（无布局）也走 noPos
        add(v, (depOnId || lx == null || ly == null) ? { noPos: true } : { x: lx, y: ly }); // add 内部已选中并渲染
        if (depOnId) { // 内联＋：新任务自动依赖源任务（后继）
          addDep(selId, depOnId);

        }
      }
    };
    input.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.isComposing) return; // 输入法组词中：Enter 是确认候选词，不是提交
      if (ev.key === 'Enter') commit();
      else if (ev.key === 'Escape') close(); // Esc = 放弃
    });
    input.addEventListener('blur', commit); // 点到别处：已输入的内容不丢（提交而非丢弃）
  }

  // ---------- 弹窗 ----------
  // 多行输入（Modal.prompt 是单行 input，备注需要 textarea）
  function promptArea(title, label, value) {
    return new Promise((resolve) => {
      const box = document.createElement('div');
      box.innerHTML =
        `<div class="m-head">${esc(title)} <button type="button" class="x" id="tk-px" aria-label="关闭">${TK_IC.close}</button></div>` +
        `<div class="m-body"><label class="m-label">${esc(label)}</label>` +
        `<textarea id="tk-pa" spellcheck="false" ` +
        `style="width:100%;height:130px;background:var(--bg-input);border:1px solid var(--btn-border);` +
        `border-radius:4px;color:var(--text-bright);padding:6px 8px;outline:none;resize:vertical">${esc(value)}</textarea>` +
        `<div class="m-hint">Ctrl+Enter 保存 · Esc 取消</div></div>` +
        `<div class="m-foot"><button class="tb-btn m-cancel" id="tk-pn">取消</button>` +
        `<button class="tb-btn m-ok" id="tk-py">确定</button></div>`;
      Modal.show(box);
      const ta = box.querySelector('#tk-pa');
      setTimeout(() => { try { ta.focus(); } catch {} }, 50);
      const done = (v) => { Modal.hide(); resolve(v); };
      box.querySelector('#tk-py').onclick = () => done(ta.value);
      box.querySelector('#tk-pn').onclick = () => done(null);
      box.querySelector('#tk-px').onclick = () => done(null);
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); done(null); }
        else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.stopPropagation(); done(ta.value); }
      });
    });
  }

  async function editTitle(id) {
    const t = byId(id);
    const owner = context;
    if (!t || !canEdit()) return;
    const v = await Modal.prompt('重命名任务', '任务标题', t.title);
    if (v != null && ownsEdit(owner, t)) rename(id, v);
  }

  // 依赖选择弹窗：列出其余全部任务，复选；保存时逐条防环；支持搜索过滤
  function openDepsDialog(id) {
    const t = byId(id);
    const owner = context;
    if (!t || !canEdit()) return;
    const box = document.createElement('div');
    const others = tasks.filter((x) => x.id !== id);
    const rows = others.map((o) => {
      const mark = o.status === 'done' ? '●' : (o.status === 'doing' ? '◐' : '○');
      return `<label class="tk-dep-item"><input type="checkbox" value="${esc(o.id)}"${t.deps.includes(o.id) ? ' checked' : ''}>` +
        `<span class="tk-dep-st ${o.status}">${mark}</span>` +
        `<span class="tk-dep-title">${esc(o.title)}</span></label>`;
    }).join('');
    box.innerHTML =
      `<div class="m-head">依赖… <button type="button" class="x" id="tk-dx" aria-label="关闭">${TK_IC.close}</button></div>` +
      `<div class="m-body"><div class="m-label">「${esc(clip(t.title, 30))}」依赖以下任务（全部完成后才不阻塞）</div>` +
      `<input id="tk-dq" type="text" placeholder="搜索任务…" spellcheck="false" autocomplete="off" ` +
      `style="width:100%;margin-top:8px;background:var(--bg-input);color:var(--text);border:1px solid var(--btn-border);border-radius:4px;padding:5px 8px;outline:none">` +
      `<div class="tk-dep-list" id="tk-dl">${rows || '<div class="tk-none">没有其他任务可依赖</div>'}</div></div>` +
      `<div class="m-foot"><button class="tb-btn m-cancel" id="tk-dn">取消</button>` +
      `<button class="tb-btn m-ok" id="tk-dy">确定</button></div>`;
    Modal.show(box);
    const q = box.querySelector('#tk-dq');
    const close = () => Modal.hide();
    if (q) {
      q.addEventListener('input', () => {
        const kw = q.value.trim().toLowerCase();
        box.querySelectorAll('.tk-dep-item').forEach((it) => {
          it.style.display = !kw || it.textContent.toLowerCase().includes(kw) ? '' : 'none';
        });
      });
      setTimeout(() => { try { q.focus(); } catch {} }, 50);
    }
    box.querySelector('#tk-dx').onclick = close;
    box.querySelector('#tk-dn').onclick = close;
    box.querySelector('#tk-dy').onclick = () => {
      const pick = [...box.querySelectorAll('#tk-dl input[type=checkbox]')]
        .filter((c) => c.checked).map((c) => c.value);
      if (ownsEdit(owner, t)) setDeps(id, pick);
      close();
    };
  }

  // ---------- 右键菜单（复用 #ctx-menu，节点/边/空白共用骨架）----------
  function openCtxMenu(e, build) {
    const owner = context;
    const menu = document.getElementById('ctx-menu');
    if (!menu) return;
    menu.innerHTML = '';
    const mk = (label, fn, danger) => {
      const d = document.createElement('div');
      d.className = 'ctx-item' + (danger ? ' danger' : '');
      d.textContent = label;
      d.onclick = () => { menu.classList.add('hidden'); if (ownsEdit(owner)) fn(); };
      menu.appendChild(d);
    };
    const mkTitle = (label) => {
      const d = document.createElement('div');
      d.className = 'ctx-item ctx-title';
      d.textContent = label;
      menu.appendChild(d);
    };
    build(mk, mkTitle);
    menu.classList.remove('hidden');
    const mw = menu.offsetWidth || 160, mh = menu.offsetHeight || 200;
    menu.style.left = Math.min(e.clientX, window.innerWidth - mw - 8) + 'px';
    menu.style.top = Math.min(e.clientY, window.innerHeight - mh - 8) + 'px';
  }

  function showCtx(e, t) {
    if (!canEdit()) return;
    const owner = context;
    // 右键时右键目标必在选中集内（contextmenu 已保证：组外右键会先重置为单选）
    // 注意：本函数内不再声明局部 selIds —— 旧实现 const selIds 遮蔽了模块级变量，
    // 「选中整条链」回调里 selIds = new Set(rel) 对 const 赋值直接抛 TypeError（点击无效果）
    const curSel = selectionIds().filter((x) => byId(x));
    const selN = curSel.length;
    const multi = selN >= 2;
    // 批量改状态的统一出口：汇报改了几个、跳过几个（前置未完成不能完成）
    const bulkStatus = (st, name) => {
      const r = setStatusMany(curSel, st);
      if (!window.MI) return;
      if (r.blocked) MI.toast(r.blocked + ' 个任务前置未完成，已跳过', 'err');

    };
    openCtxMenu(e, (mk, mkTitle) => {
      // ===== 批量段（多选才出现）：状态 / 优先级 / 建组 / 整理 对整个选中集生效 =====
      if (multi) {
        mkTitle('已选中 ' + selN + ' 个任务 —— 以下操作对全部生效');
        mk('○ 全部设为待办', () => bulkStatus('todo', '待办'));
        mk('⏳ 全部设为进行中', () => bulkStatus('doing', '进行中'));
        {
          const blN = curSel.filter((id) => {
            const x = byId(id);
            return x && x.status !== 'done' && blockedList(x).length;
          }).length;
          mk('✅ 全部标记完成' + (blN ? '（' + blN + ' 个前置未完成将跳过）' : ''), () => bulkStatus('done', '已完成'));
        }
        mkTitle('优先级（全部）');
        for (const p of ['high', 'normal', 'low']) {
          mk('　' + PRIO_NAME[p], () => setPriorityMany(curSel, p));
        }
        mk('📦 创建子任务组（主选中为父）', () => {
          const r = groupFromSelection();
          if (!r.ok && window.MI) MI.toast(r.why, 'err');
        });
        // 整理选中的：只有选中的清手动位置回自动布局（未选中的位置不动）
        mk('🧩 整理选中的 ' + selN + ' 个任务（回自动布局）', () => {
          tidyLayout(curSel);

        });
        mkTitle('对右键的任务「' + clip(t.title, 14) + '」单独操作');
      }
      // ===== 单目标任务操作（多选时 = 只对右键的目标执行；状态/优先级走上方批量段）=====
      mk('✎ 重命名', () => editTitle(t.id));
      mk('📝 编辑备注', async () => {
        const v = await promptArea('任务备注', '备注（多行）', t.note);
        if (v != null && ownsEdit(owner, t)) setNote(t.id, v);
      });
      mk('⏱ 预计耗时…（分钟，甘特图排期用）', async () => {
        const v = await Modal.prompt('预计耗时', '分钟（留空 = 清除，默认按 30 分钟占位）', t.estimateMin || '');
        if (v == null || !ownsEdit(owner, t)) return;
        setEstimate(t.id, v);
      });
      if (!multi) {
        mkTitle('优先级');
        for (const p of ['high', 'normal', 'low']) {
          mk((t.priority === p ? '● ' : '') + '　' + PRIO_NAME[p],
            () => setPriority(t.id, p));
        }
        if (t.status !== 'doing') mk('⏳ 标记进行中', () => setStatus(t.id, 'doing'));
        if (t.status !== 'done') {
          const bl = blockedList(t);
          if (bl.length) mkTitle('⛔ 前置未完成，暂不能标记完成');
          else mk('✅ 标记完成', () => setStatus(t.id, 'done'));
        }
        if (t.status !== 'todo') mk('↩︎ 回到待办', () => setStatus(t.id, 'todo'));
      }
      // 创建 + 连线一步到位（省去「先建任务再拖线」两步）；新任务落位在源任务上/下方（就近可见）
      mk('➕ 新建后继任务（依赖本任务）', async () => {
        const v = await Modal.prompt('新建后继任务', '标题（新任务将依赖「' + clip(t.title, 16) + '」）', '');
        if (!v || !ownsEdit(owner, t)) return;
        const nb = add(v);
        const sp = spotNear(t.id, 1);
        if (sp) moveNode(nb.id, sp.x, sp.y);
        addDep(nb.id, t.id);
      });
      if (t.status !== 'done') {
        mk('➕ 新建前置任务（本任务依赖它）', async () => {
          const v = await Modal.prompt('新建前置任务', '标题（「' + clip(t.title, 16) + '」将依赖新任务）', '');
          if (!v || !ownsEdit(owner, t)) return;
          const nx = add(v);
          const sp = spotNear(t.id, -1);
          if (sp) moveNode(nx.id, sp.x, sp.y);
          addDep(t.id, nx.id);
        });
      }
      // 聚焦：只看此任务及上下传导的关联链（再点一次 / 点工具栏 chip 退出）
      mk(focusId === t.id ? '🎯 退出聚焦（显示全部）' : '🎯 只看此任务及关联', () => {
        focusId = (focusId === t.id) ? null : t.id;
        render();
      });
      // 一次选中整条链：此任务 + 上下游全部传导（多选操作的基础；链成员仍可 Ctrl+点增减）
      {
        const rel = [...relatedOf(t.id)];
        if (rel.length >= 2) {
          mk('🔗 选中整条链（上下游共 ' + rel.length + ' 个）', () => {
            selIds = new Set(rel); // 模块级选中集（curSel 不再遮蔽它）
            selId = t.id;
            applySel();

          });
        }
      }
      if (t.parentId) {
        const pt = byId(t.parentId);
        mk('⬆ 移出任务组' + (pt ? '（当前：' + clip(pt.title, 12) + '）' : ''), () => setParent(t.id, null));
      }
      if (childrenOf(t.id).length) {
        mk(subFolded.has(t.id) ? '▾ 展开子任务' : '▴ 收起子任务', () => toggleSubFold(t.id));
        mk('🗑 解散任务组（子任务提升为顶层）', () => ungroup(t.id), true);
      }
      mk('⛓ 依赖…', () => openDepsDialog(t.id));
      // 拖动过的节点可交还自动布局（x/y 清空后跟随 dagLayout 排布）
      if (Number.isFinite(t.x) && Number.isFinite(t.y)) {
        mk('⟲ 回到自动布局（清除手动位置）', () => {
          resetNodePos(t.id);
        });
      }
      // 已完成链条（整链语义）：整链全部完成才可整链删；有一个未完成 → 不出此项（活跃链上下文保留）
      if (t.status === 'done') {
        const chain = doneChainOf(t.id);
        if (chain.length >= 2) {
          mk('🧹 删除已完成链条（整链 ' + chain.length + ' 个）', async () => {
            const yes = await Modal.confirm('删除已完成链条',
              '「' + clip(t.title, 16) + '」所在链整链完成，共 ' + chain.length + ' 个任务，整链删除？\n（可点标题栏 ⟲ 撤销）');
            if (yes && ownsEdit(owner, t)) {
              deleteMany(chain);

            }
          }, true);
        }
      }
      // 多选批删（右键组内节点保持多选 → 这里可达；与 Delete 键同一条路径、同一个撤销条目）
      if (multi) {
        mk('🗑 删除选中 ' + selN + ' 个任务', async () => {
          const yes = await Modal.confirm('批量删除', '删除选中的 ' + selN + ' 个任务？\n（可点标题栏 ⟲ 撤销）');
          if (yes && ownsEdit(owner, t)) {
            deleteMany(curSel);

          }
        }, true);
      } else {
        mk('🗑 删除', async () => {
          const yes = await Modal.confirm('删除任务', t.title + '\n（可点标题栏 ⟲ 撤销）');
          if (yes && ownsEdit(owner, t)) { remove(t.id); if (window.MI) MI.toast('已删除，点 ⟲ 可撤销', 'ok'); }
        }, true);
      }
    });
  }

  // ---------- 事件绑定 ----------
  if (inputEl) {
    inputEl.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      if (e.isComposing || !canEdit()) return;
      const v = inputEl.value.trim();
      if (!v) return;
      add(v);
      inputEl.value = '';
    });
  }
  // viewBtn/dagListBtn/dagCloseBtn 已退役（图视图常开，无切换/收起入口）
  if (visBtn) {
    // 可见度下拉菜单（替代单按钮循环：所有模式直接可选，不再靠连点猜）
    visBtn.onclick = (e) => {
      e.stopPropagation();
      const menu = document.getElementById('ctx-menu');
      if (!menu) return;
      menu.innerHTML = '';
      window.App?.resetCtxMenu?.(); menu.innerHTML = '';
      VIS_MODES.forEach((m) => {
        const d = document.createElement('div');
        d.className = 'ctx-item' + (m === visMode ? ' sel' : '');
        d.textContent = (m === visMode ? '● ' : '　') + VIS_META[m].icon + ' ' + VIS_META[m].label;
        d.onclick = () => {
          menu.classList.add('hidden');
          if (m === visMode) return;
          visMode = m;
          try { localStorage.setItem(VIS_KEY, visMode); } catch {}
          render();
        };
        menu.appendChild(d);
      });
      menu.classList.remove('hidden');
      const r = visBtn.getBoundingClientRect();
      const mw = menu.offsetWidth || 180;
      menu.style.left = Math.min(r.left, window.innerWidth - mw - 8) + 'px';
      menu.style.top = Math.min(r.bottom + 2, window.innerHeight - menu.offsetHeight - 8) + 'px';
    };
  }
  if (dagNewBtn) {
    dagNewBtn.onclick = async () => {
      if (!canEdit()) return;
      const owner = context;
      const v = await Modal.prompt('新建任务', '任务标题', '');
      if (v && ownsEdit(owner)) add(v); // 新节点进 level 0，可立即拖线/右键设置
    };
  }
  // 一键整理：清掉全部手动位置，整图回到自动布局（依赖关系不动）
  if (tidyBtn) {
    tidyBtn.onclick = () => {
      tidyLayout();

    };
  }
  // 聚焦模式退出 chip（进入入口在节点右键菜单「🎯 只看此任务及关联」）
  if (focusBtn) {
    focusBtn.onclick = () => {
      focusId = null;
      render();
    };
  }
  // 048-6.1 关键路径开关
  if (critBtn) critBtn.onclick = () => toggleCrit();
  // 048-P2 AI 联动：任务数据交给 AI 面板找瓶颈（未配置模型时 AiPanel.ask 内部会引导配置）
  if (aiBtn) aiBtn.onclick = () => aiAnalyze();
  // 048-R12 清单过滤：标题关键字 + 优先级（输入即过滤，不改数据）
  if (filterInputEl) {
    filterInputEl.addEventListener('input', () => {
      listFilter = filterInputEl.value;
      const st = bodyEl.scrollTop;
      renderList();
      bodyEl.scrollTop = st; // 过滤时保持滚动位置
    });
    // Esc = 清空过滤（焦点在输入框时）
    filterInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        filterInputEl.value = '';
        listFilter = '';
        renderList();
      }
    });
  }
  if (filterPrioEl) {
    filterPrioEl.addEventListener('change', () => {
      listPrio = filterPrioEl.value;
      renderList();
    });
  }
  // 048-P2 布局切换下拉（拓扑 / 泳道 / 甘特；与可见度菜单同一套 ctx-menu）
  if (layoutBtn) {
    layoutBtn.onclick = (e) => {
      e.stopPropagation();
      const menu = document.getElementById('ctx-menu');
      if (!menu) return;
      menu.innerHTML = '';
      window.App?.resetCtxMenu?.(); menu.innerHTML = '';
      LAYOUTS.forEach((m) => {
        const d = document.createElement('div');
        d.className = 'ctx-item' + (m === layoutMode ? ' sel' : '');
        d.textContent = (m === layoutMode ? '● ' : '　') + LAYOUT_META[m].icon + ' ' + LAYOUT_META[m].label;
        d.onclick = () => {
          menu.classList.add('hidden');
          setLayoutMode(m);
        };
        menu.appendChild(d);
      });
      const r = layoutBtn.getBoundingClientRect();
      menu.classList.remove('hidden');
      const mw = menu.offsetWidth || 160, mh = menu.offsetHeight || 120;
      menu.style.left = Math.max(4, Math.min(r.left, window.innerWidth - mw - 8)) + 'px';
      menu.style.top = Math.max(4, Math.min(r.bottom + 4, window.innerHeight - mh - 8)) + 'px';

    };
  }
  // 框选：空白按下拖出虚线框，框内节点整组进入多选（Ctrl+C 复制 / Delete 批删）。
  // 挂在常驻容器 dagBodyEl 上（与双击/右键同模式，不随 renderDag 重建叠加）——
  // svg 高度只到内容底边，挂在 svg 上时其下方空白无法作为起点
  if (dagBodyEl) {
    dagBodyEl.addEventListener('mousedown', (ev) => {
      if (view !== 'dag' || ev.button !== 0) return;
      if (spaceDown) return; // 空格按住 = 平移模式：框选让位（同容器的平移监听会接管）
      // 点图空白 = 图上下文：释放外部输入框焦点（与节点拖拽同款，否则焦点残留在
      // 侧栏输入框/编辑器里，后续 Delete / Ctrl+Z 全被它吃掉）
      const aeBox = document.activeElement;
      if (aeBox && aeBox !== document.body && !(dagBodyEl && dagBodyEl.contains(aeBox))) {
        try { aeBox.blur(); } catch {}
      }
      if (ev.target.closest && ev.target.closest('g.tk-node, path.tk-edge, .tk-legend, .tk-mini, .tk-dag-hint, .tk-dag-new, input, button, textarea, select')) return; // 节点/边/小地图/浮层各有归属
      const svg = dagBodyEl.querySelector('.tk-svg');
      if (!svg || !curLay) return;
      const svgPt = (e2) => {
        const r = svg.getBoundingClientRect();
        if (!r.width || !r.height) return { x: 0, y: 0 }; // jsdom 无布局：别产出 NaN
        // 与 renderDag 内同源：以 viewBox 逻辑尺寸换算（缩放后 width 属性 ≠ 逻辑尺寸）
        const vb = vbSize(svg);
        // ★ 必须加 viewBox 原点（vb.x/y）：无极画布扩展后原点非 0，漏加会整体错位
        //   （「框选还是失败」的根因：鼠标画的框与实际命中区域错开）
        // 鼠标可拖出 svg 底边之外（容器空白区）：换算出的 y 超出 svg 高度是正确语义
        return { x: (e2.clientX - r.left) * vb.w / r.width + vb.x, y: (e2.clientY - r.top) * vb.h / r.height + vb.y };
      };
      const x0 = ev.clientX, y0 = ev.clientY;
      let active = false;
      let last = { x: x0, y: y0 };
      const band = document.createElement('div');
      band.className = 'tk-rubber';
      const boxedIds = () => {
        const pa = svgPt({ clientX: x0, clientY: y0 });
        const pb = svgPt({ clientX: last.x, clientY: last.y });
        const b = { x1: Math.min(pa.x, pb.x), y1: Math.min(pa.y, pb.y), x2: Math.max(pa.x, pb.x), y2: Math.max(pa.y, pb.y) };
        return curLay.nodes.filter((n2) =>
          n2.x < b.x2 && n2.x + (n2.w || NW) > b.x1 && n2.y < b.y2 && n2.y + (n2.h || NH) > b.y1).map((n2) => n2.id);
      };
      const onMove = (e2) => {
        if (!svg.isConnected) { cleanup(); return; } // 中途重渲染把 svg 换掉了
        last = { x: e2.clientX, y: e2.clientY };
        if (!active) {
          if (Math.hypot(e2.clientX - x0, e2.clientY - y0) < 5) return;
          active = true;
          e2.preventDefault(); // 拖框时避免选中文本/节点 title
          dagBodyEl.appendChild(band);
        }
        const br = dagBodyEl.getBoundingClientRect();
        band.style.left = (Math.min(x0, e2.clientX) - br.left + dagBodyEl.scrollLeft) + 'px';
        band.style.top = (Math.min(y0, e2.clientY) - br.top + dagBodyEl.scrollTop) + 'px';
        band.style.width = Math.abs(e2.clientX - x0) + 'px';
        band.style.height = Math.abs(e2.clientY - y0) + 'px';
        // 实时高亮框内节点
        const hits = new Set(boxedIds());
        svg.querySelectorAll('g.tk-node').forEach((g2) => {
          g2.classList.toggle('sel', hits.has(g2.dataset.id));
        });
      };
      const onUp = () => {
        cleanup();
        if (!active) { selId = null; selIds.clear(); applySel(); return; } // 空白单击 = 取消选中
        const hits = boxedIds();
        selIds = new Set(hits);
        selId = hits.length ? hits[0] : null; // 主选中 = 框内第一个
        applySel();

      };
      const cleanup = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (band.parentNode) band.parentNode.removeChild(band);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }
  // Ctrl/⌘ + 滚轮：以光标为锚缩放（无修饰键的滚轮保持原生滚动，不劫持）
  if (dagBodyEl) {
    dagBodyEl.addEventListener('wheel', (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      applyZoom(zoom * (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP), { x: e.clientX, y: e.clientY });
    }, { passive: false });
    // 空格按住 / 中键按住：光标变抓手，拖拽 = 滚动容器（平移）
    dagBodyEl.addEventListener('mousedown', (e) => {
      const wantPan = spaceDown || e.button === 1;
      if (!wantPan) return;
      e.preventDefault();
      // 同节点拖拽：preventDefault 保住了旧焦点 → 点图后按 Delete 被输入框吃掉。释放外部焦点。
      const aePan = document.activeElement;
      if (aePan && aePan !== document.body && !(dagBodyEl && dagBodyEl.contains(aePan))) {
        try { aePan.blur(); } catch {}
      }
      const sx = dagBodyEl.scrollLeft, sy = dagBodyEl.scrollTop;
      const x0 = e.clientX, y0 = e.clientY;
      dagBodyEl.classList.add('tk-pan', 'tk-panning');
      const onMove = (e2) => {
        dagBodyEl.scrollLeft = sx - (e2.clientX - x0);
        dagBodyEl.scrollTop = sy - (e2.clientY - y0);
      };
      const onUp = () => {
        dagBodyEl.classList.remove('tk-panning');
        if (!spaceDown) dagBodyEl.classList.remove('tk-pan');
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
    // 容器滚动：先按需扩展画布（无极），再同步小地图视口框
    dagBodyEl.addEventListener('scroll', () => { extendCanvas(); if (miniEl) scheduleMinimap(); }, { passive: true });
  }
  // 空格状态：输入态不劫持（否则打字打不出空格）
  const isTyping = () => {
    const ae = document.activeElement;
    return !!ae && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable);
  };
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || isTyping()) return;
    if (e.target.closest && e.target.closest('#tasks-dag-panel')) e.preventDefault(); // 别让空格滚页面
    spaceDown = true;
    if (dagBodyEl) dagBodyEl.classList.add('tk-pan'); // 按下即变抓手（体感），不必等到点下鼠标
  });
  document.addEventListener('keyup', (e) => {
    if (e.code !== 'Space') return;
    spaceDown = false;
    if (dagBodyEl) dagBodyEl.classList.remove('tk-pan');
  });
  window.addEventListener('blur', () => {
    spaceDown = false;
    if (dagBodyEl) dagBodyEl.classList.remove('tk-pan');
  });
  // 工具栏：⛶ 适应画布
  const fitBtn = document.getElementById('tasks-dag-fit');
  if (fitBtn) fitBtn.onclick = () => fitView();

  // 双击图空白处新建（绑在常驻容器上，不随 renderDag 重建叠加监听）
  if (dagBodyEl) {
    dagBodyEl.addEventListener('dblclick', (e) => {
      if (view !== 'dag') return;
      if (e.target.closest && e.target.closest('g.tk-node, path.tk-edge, .tk-legend, .tk-dag-hint, .tk-dag-new')) return;
      openDagNewInput(e.clientX, e.clientY);
    });
    // 右键图空白 → 菜单（新建入口；节点/边有自己的菜单，用 closest 排除）
    dagBodyEl.addEventListener('contextmenu', (e) => {
      if (view !== 'dag') return;
      if (e.target.closest && e.target.closest('g.tk-node, path.tk-edge, .tk-legend, .tk-dag-hint, .tk-dag-new, input, button')) return;
      e.preventDefault();
      openCtxMenu(e, (mk) => {
        mk('＋ 新建任务', () => openDagNewInput(e.clientX, e.clientY));
      });
    });
  }
  // Delete 键删除选中任务（多选时整组批删，共用一个撤销栈条目）：输入态、弹窗、右键菜单打开时不劫持
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Delete' && e.key !== 'Del') return;
    if (e.isComposing) return;
    if (isBlockedFocus()) return; // 可见输入框才吞键；被面板盖住/隐藏的编辑器残留焦点不吞
    if (window.Modal && Modal.stack && Modal.stack.length) return;
    const cm = document.getElementById('ctx-menu');
    if (cm && !cm.classList.contains('hidden')) return;
    // 任务工具可见才响应（侧栏清单或主区图任一）
    const pt = document.getElementById('panel-tasks');
    const visList = pt && !pt.classList.contains('hidden');
    const visDag = dagPanelEl && !dagPanelEl.classList.contains('hidden');
    if (!visList && !visDag) return;
    const ids = selectionIds().filter((x) => byId(x));
    if (!ids.length) return;
    e.preventDefault();
    const label = ids.length > 1
      ? '已删除 ' + ids.length + ' 个任务，点 ⟲ 可撤销'
      : '已删除「' + clip(byId(ids[0]).title, 20) + '」，点 ⟲ 可撤销'; // 先取标题再删（删完 byId 查不到）
    deleteMany(ids);
    if (window.MI) MI.toast(label, 'ok');
  });
  // Ctrl+Enter 快捷创建（任务工具打开时）：侧栏输入框可见 → 聚焦直接打字；否则图中央弹原地输入框
  function quickNew() {
    if (!canEdit()) return undefined;
    const pt = document.getElementById('panel-tasks');
    const visList = pt && !pt.classList.contains('hidden');
    if (visList && inputEl) {
      inputEl.focus();

      return;
    }
    if (dagPanelEl && !dagPanelEl.classList.contains('hidden') && dagBodyEl) {
      const r = dagBodyEl.getBoundingClientRect();
      openDagNewInput(r.left + r.width / 2, r.top + Math.min(r.height / 2, 200));
    }
  }
  // Ctrl+C 复制选中任务描述（清单/图通用）：多选时逐行标题，单选附备注。
  // 由 shortcuts.js 的 copy-files（Ctrl+C）在任务工具激活时转发到这里
  async function copySelection() {
    const ids = selectionIds().filter((x) => byId(x));
    if (!ids.length) {
      if (window.MI) MI.toast('先选中要复制的任务（清单或图，Ctrl+点击可多选）', 'err');
      return;
    }
    // 复制按任务创建顺序排版（选中顺序抖动不该影响输出）
    const idSet = new Set(ids);
    const list = tasks.filter((t) => idSet.has(t.id));
    const text = list.length === 1
      ? (list[0].note ? list[0].title + '\n' + list[0].note : list[0].title)
      : list.map((t) => t.title).join('\n');
    try {
      await MI.copyText(text);

    } catch (err) {
      if (window.MI) MI.toast('复制失败: ' + String(err), 'err');
    }
  }
  if (undoBtn) {
    undoBtn.onclick = () => {
      undoHist();

    };
  }
  if (clearBtn) {
    clearBtn.onclick = async () => {
      if (!canEdit()) return;
      const owner = context, revision = context.store.revision;
      // 一键识别删除：只收「整链完成」的任务；部分完成链上的已完成保留
      const ids = doneChainIds();
      if (!ids.length) {
        if (window.MI) MI.toast('没有整链完成的任务（链上有未完成则整链保留）', 'err');
        return;
      }
      const yes = await Modal.confirm('清理已完成链条',
        '一键删除 ' + ids.length + ' 个已完成任务（整链完成的链条）？\n（链上有未完成任务时，链上已完成任务会保留）\n（可点标题栏 ⟲ 撤销）');
      if (yes && ownsEdit(owner) && revision === owner.store.revision) {
        deleteMany(ids);
      }
    };
  }

  // ---------- 对外 ----------
  const recoveryBtn = document.getElementById('tasks-recovery');
  if (recoveryBtn) recoveryBtn.onclick = openRecovery;
  function setRoot(p) {
    root = p ? String(p).replace(/[\\/]+$/, '') : null;
    generation++;
    const kept = recovery.get(root);
    tasks = kept ? parseStore(kept.raw).data : [];
    inputEl && (inputEl.value = '');
    listFilter = ''; listPrio = 'all';
    if (filterInputEl) { filterInputEl.value = ''; filterInputEl.classList.remove('active'); }
    if (filterPrioEl) filterPrioEl.value = 'all';
    return startLoad();
  }
  function startLoad() {
    const c = { root, generation, requestId: ++requestId,
      store: { root, f: FILE(root), key: LS_KEY(root), version: null, mode: 'file', revision: 0, result: null,
        datasetId: newDatasetId(), logicalRevision: 0 } };
    context = c;
    loadState = 'loading'; loadError = '';
    cvsInit = false;
    selId = null;
    selIds = new Set();
    focusId = null;
    resetHist();
    storeMode = 'file';
    render();
    loadPromise = load(c).catch(() => failLoad(c, 'READ_FAILED'));
    return loadPromise;
  }
  function reload() { return startLoad(); }
  function setView() {
    // 图视图常开（任务工具激活即显示依赖图，侧栏清单常驻对照）。
    // 保留函数签名兼容历史调用：忽略参数，恒为 dag
    view = 'dag';
    render();
    // 主区图面板的显隐跟工具窗口状态走（App.renderToolStrip 统一裁决）
    if (window.App && App.renderToolStrip) App.renderToolStrip();
    // 打开图工具时释放编辑区残留焦点（全屏面板盖住 viewer 后 CM6/输入框焦点还在，
    // Delete / Ctrl+Z 会被看不见的编辑器吃掉）
    const aeSv = document.activeElement;
    if (aeSv && aeSv !== document.body && aeSv.closest && aeSv.closest('#viewer')) {
      try { aeSv.blur(); } catch {}
    }
    fitView(); // 打开任务工具自动适应一次画布（面板此时已可见；jsdom 无布局时内部跳过）
  }

  async function aiControl(args) {
    await loadPromise;if(!canEdit())return {ok:false,errorCode:'TASKS_NOT_READY',error:'任务数据尚未就绪或需要恢复选择'};
    const owner=context,old=byId(args.task);
    if(args.operation==='focus'){if(!old)return {ok:false,errorCode:'TASK_NOT_FOUND',error:'任务不存在'};App.showTool('tasks');selId=old.id;focusId=old.id;render();fitView();return {ok:true,task:old.id};}
    if(args.operation!=='add'&&!old)return {ok:false,errorCode:'TASK_NOT_FOUND',error:'任务不存在'};
    if(args.operation==='delete'){deleteMany([old.id]);await saveChain;return {ok:context===owner&&owner.store.result?.ok===true,committed:true,saveResult:owner.store.result};}
    const next=old?{...old,deps:old.deps.slice()}:{id:newId(),title:'',note:'',status:'todo',priority:'normal',deps:[],createdAt:Date.now(),updatedAt:Date.now(),doneAt:null,parentId:null,estimateMin:null,x:null,y:null};
    for(const k of ['title','note','status','priority','owner','dueDate','files'])if(Object.hasOwn(args,k))next[k]=args[k];
    if(!next.title.trim())return {ok:false,errorCode:'INVALID_TASK',error:'任务标题不能为空'};
    if(args.deps)next.deps=[...new Set(args.deps)];if(Object.hasOwn(args,'parent'))next.parentId=args.parent||null;if(Object.hasOwn(args,'estimate'))next.estimateMin=args.estimate||null;
    if(next.deps.some(id=>id===next.id||!byId(id)))return {ok:false,errorCode:'INVALID_DEPENDENCY',error:'依赖必须引用其它真实任务'};
    const candidate=tasks.filter(t=>t.id!==next.id).concat(next),map=new Map(candidate.map(t=>[t.id,t]));
    for(const kind of ['deps','parentId']){const seen=new Set(),visiting=new Set();const visit=id=>{if(visiting.has(id))throw Error('任务依赖或分组会形成循环');if(seen.has(id))return;visiting.add(id);const t=map.get(id);if(!t)throw Error('父任务不存在');for(const other of kind==='deps'?t.deps:t.parentId?[t.parentId]:[])visit(other);visiting.delete(id);seen.add(id);};try{candidate.forEach(t=>visit(t.id));}catch(error){return {ok:false,errorCode:'TASK_CYCLE',error:error.message};}}
    if(args.status==='done'&&next.deps.some(id=>map.get(id)?.status!=='done'))return {ok:false,errorCode:'TASK_BLOCKED',error:'前置任务未完成'};
    next.updatedAt=Date.now();next.doneAt=next.status==='done'?(old?.doneAt||Date.now()):null;
    if(old)tasks.splice(tasks.indexOf(old),1,next);else tasks.push(next);
    pushHist(args.operation==='add'?'AI新建任务':'AI编辑任务');save();render();await saveChain;
    return {ok:context===owner&&owner.store.result?.ok===true,committed:true,task:next,saveResult:owner.store.result};
  }

  return {
    setRoot, reload, refresh, render, setView, save, exportData, aiControl, openRecovery, chooseRecovery,
    get ready() { return loadPromise; },
    get loadState() { return loadState; },
    get saveResult() { return context && context.store.result; },
    get whenSaved() { return saveChain; },
    add, rename, setNote, setStatus, cycleCheck, setPriority, setDeps, setEstimate, setStatusMany, setPriorityMany,
    addDep, removeDep, moveNode, moveManyNodes, resetNodePos, tidyLayout, doneChainOf, doneChainIds,
    fitView, zoomBy, applyZoom,
    get zoom() { return zoom; },
    focusOn(id) { focusId = (byId(id) ? id : null); render(); },   // 聚焦/退出（传 null 退出）
    get focusId() { return focusId; },
    toggleCrit, // 048-6.1 关键路径开关
    get critOn() { return critOn; },
    get criticalPath() { return critIds.slice(); }, // 当前最长链（有序 id）
    setLayoutMode, // 048-P2 布局切换（'topo' | 'lane' | 'gantt'）
    get layoutMode() { return layoutMode; },
    setParent, groupFromSelection, ungroup, toggleSubFold, // 048-P2 子任务分组
    get subFolded() { return [...subFolded]; },
    aiAnalyze, serializeForAI, // 048-P2 AI 联动
    relatedOf,
    remove, clearDone, undo: undoHist, redo: redoHist, copySelection, selectionIds, selectOne, quickNew,
    get tasks() { return tasks; },
    get view() { return view; },
    get visMode() { return visMode; },
    get onlyReady() { return visMode === 'ready'; },
    get root() { return root; },
    get storeMode() { return storeMode; },
    get canUndo() { return histIdx > 0; },
    get canRedo() { return histIdx < hist.length - 1; },
    blockedCount, wouldCycle, validate, breakCycles,
    _dagLayout: dagLayout, // 纯函数导出供单测
  };
})();
window.Tasks = Tasks;
