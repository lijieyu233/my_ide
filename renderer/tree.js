// tree.js —— 文件树：懒加载、扁平行模型 + 虚拟滚动（大目录不卡）、单击复制全路径、右键菜单、Ctrl/Shift 多选
const Tree = (() => {
  const el = document.getElementById('tree');
  let rootPath = null;
  let openFilesKey = null;
  let showHidden = false;
  // ---------- 应用内隐藏（三态视图）----------
  // hiddenSet：右键「隐藏」的项（仅本应用生效，存 localStorage 按项目隔离）
  // hideMode：'normal' 默认（不显示隐藏项）| 'all' 全部显示 | 'hidden' 只看隐藏项
  let hideMode = 'normal';
  let hiddenSet = new Set();
  // 与工具窗口共用 --tool-font（状态栏最左侧 A−/A+），由 App.applyToolFont 统一下发；
  // 此处只做兜底取值，避免本模块先于 App 初始化时拿到错误的 13
  let treeFontSize = 13;
  try {
    const cssVar = parseInt(
      (getComputedStyle(document.documentElement).getPropertyValue('--tool-font') || '').trim(), 10);
    const legacy = parseInt(localStorage.getItem('myide-tree-font') || '', 10);
    const raw = cssVar || legacy || 13;
    treeFontSize = Math.min(18, Math.max(11, raw));
  } catch {}
  // ---------- 目录树排序（全局设置，存 localStorage）----------
  // name 名称升序（默认）| mtime 修改时间新→旧 | ctime 创建时间新→旧 | size 大小大→小 | type 按扩展名分组
  const SORT_LABELS = {
    name: '名称（A→Z）',
    mtime: '修改时间（新→旧）',
    ctime: '创建时间（新→旧）',
    size: '大小（大→小）',
    type: '类型（按扩展名）',
  };
  let sortMode = 'name';
  try { sortMode = localStorage.getItem('myide-tree-sort') || 'name'; } catch {}
  if (!SORT_LABELS[sortMode]) sortMode = 'name';
  function saveSort() { try { localStorage.setItem('myide-tree-sort', sortMode); } catch {} }
  // 排序按钮状态同步（init 后生效；非默认模式高亮提示）
  let sortBtnEl = null;
  function applySortBtn() {
    if (!sortBtnEl) return;
    sortBtnEl.title = '排序：' + SORT_LABELS[sortMode] + '（点击更改）';
    sortBtnEl.classList.toggle('active', sortMode !== 'name');
  }
  const extOf = (n) => { const i = n.lastIndexOf('.'); return i > 0 ? n.slice(i + 1).toLowerCase() : ''; };
  // 目录始终优先（PyCharm/Obsidian 惯例），文件按当前模式排
  function sortItems(items) {
    const arr = [...items];
    arr.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      switch (sortMode) {
        case 'mtime': return (b.mtime || 0) - (a.mtime || 0);
        case 'ctime': return (b.ctime || 0) - (a.ctime || 0);
        case 'size': return (b.size || 0) - (a.size || 0);
        case 'type': { const ea = extOf(a.name), eb = extOf(b.name); return ea < eb ? -1 : ea > eb ? 1 : (a.name < b.name ? -1 : 1); }
        default: return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      }
    });
    return arr;
  }
  function hiddenKey() { return 'myide-hidden:' + norm(rootPath); }
  function loadHidden() {
    hiddenSet = new Set();
    if (!rootPath) return;
    try { hiddenSet = new Set(JSON.parse(localStorage.getItem(hiddenKey()) || '[]').map(norm)); } catch {}
  }
  function saveHidden() {
    try { localStorage.setItem(hiddenKey(), JSON.stringify([...hiddenSet])); } catch {}
  }
  // 自身或祖先被隐藏
  function isHiddenTree(p) {
    const n = norm(p);
    if (hiddenSet.has(n)) return true;
    for (const h of hiddenSet) if (n.startsWith(h + '/')) return true;
    return false;
  }
  function applyTreeFont() {
    el.style.fontSize = treeFontSize + 'px';
    el.style.setProperty('--tree-row-h', rowH() + 'px');
  }
  function rowH() { return Math.round(treeFontSize * 1.7); }

  let selectedPath = null;       // 主选中（最后点击的，单选语义操作用）
  let selectedType = null;
  const selectedPaths = new Set(); // 多选集合（规范化路径，Ctrl/点击 / Shift+范围）
  let anchorPath = null;         // Shift 范围选择的锚点
  let copiedPaths = []; // 内部复制的文件（优先于系统剪贴板）
  let cutMode = false;  // 剪切态：Ctrl+X 后粘贴 = 移动而非复制
  const expanded = new Set();   // 展开的目录路径（根默认展开）
  const nodeCache = {};         // 目录路径 -> readDir 结果（懒加载缓存）
  let gitStatus = {};           // 规范路径 -> git 状态（modified/added/deleted）

  const parentDirOf = (p) => {
    const clean = String(p || '').replace(/[\\/]+$/, '');
    const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
    if (idx < 0) return '';
    if (idx === 2 && /^[a-z]:/i.test(clean)) return clean.slice(0, 3);
    return idx === 0 ? clean.slice(0, 1) : clean.slice(0, idx);
  };
  const droppedPathsOf = (fileList) => [...(fileList || [])]
    .map((f) => (f?.path || window.myIDE?.fs?.pathOfDroppedFile?.(f) || '').trim())
    .filter(Boolean);
  const busyToastOpts = (result, targetPath) => (
    targetPath && !/^remote:\/\//i.test(targetPath) && window.FileLocks?.isBusyError?.(result)
      ? { actionLabel: '查看谁在占用', onAction: () => FileLocks.open(targetPath) }
      : undefined
  );
  const canMoveToDir = (s, dest) => !!s && !!dest
    && norm(s) !== norm(dest)
    && norm(parentDirOf(s)) !== norm(dest)
    && !isInside(s, dest);

  // 树空白区域（非行上）作为外部拖入目标：资源管理器拖文件到树任意空白处 = 复制到根目录
  //（仅外部文件；内部拖拽仍按行为目标，空白处不响应）
  {
    let extDragOnTree = false;
    el.addEventListener('dragover', (e) => {
      const isExternal = [...(e.dataTransfer.types || [])].includes('Files') && !dragSrcPaths;
      if (isExternal && rootPath) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        extDragOnTree = true;
      }
    });
    el.addEventListener('drop', (e) => {
      if (!extDragOnTree) return;
      extDragOnTree = false;
      // 行级 handler 已处理（行 drop 开头 preventDefault 后冒泡到此）→ 不重复复制
      if (e.defaultPrevented) return;
      const files = e.dataTransfer.files || [];
      if (!files.length || !rootPath) return;
      e.preventDefault();
      const extPaths = droppedPathsOf(files);
      if (extPaths.length) copyInto(extPaths, rootPath, '拖入');
    });
  }
  let visibleRows = [];         // 当前可见行（键盘导航用）
  const VIRTUAL_THRESHOLD = 300;

  // ---------- 只看 Git 跟踪的文件（视图过滤，全局设置，存 localStorage）----------
  // 语义 = 「被 git 管理的文件」：存在于 HEAD 或 index（等价 `git ls-files`），
  // 未跟踪 / 被 .gitignore 忽略的文件连同没有跟踪文件的目录一起隐藏。
  // 清单由 GitPanel 的 status() 结果下发（见 setGitStatus 第二个参数），本模块不再单独探测。
  let fileView = 'project';
  try { if (localStorage.getItem('myide-tree-git-only') === '1') fileView = 'git'; } catch {}
  const isOpenView = () => fileView === 'open';
  let gitIsRepo = null;
  let gitTrackedKnown = false;  // 跟踪清单是否真的拿到了（status 报错时是 false —— **未知 ≠ 空**：
                                // 未知却按"空"过滤 = 整棵树凭空消失，比不过滤更糟）
  let gitSig = '';              // 跟踪集合签名（变了才重建缓存，避免每次 git 刷新都重画整棵树）
  let gitTrackedVersion = null; // 后端索引版本号（相同版本 O(1) 跳过重建）
  let pendingTracked = null;    // 非 git 视图下暂存原始清单，切到「只看 Git 文件」时再懒构建
  let gitTracked = new Set();   // 规范路径 → 被跟踪的文件
  let gitTrackedDirs = new Set(); // 含被跟踪文件的目录（含各级祖先）
  // 数据齐了才敢过滤
  const gitReady = () => gitIsRepo && gitTrackedKnown;
  // 过滤当前是否真的生效（用户开了开关 + 仓库 + 清单到手）
  const gitActive = () => fileView === 'git' && gitReady();

  const norm = (p) => String(p == null ? '' : p).replace(/\\/g, '/');
  // 选中判定用规范化路径（Windows 大小写/分隔符差异不再导致高亮错位）
  const isSelected = (p) => selectedPaths.has(norm(p));
  // parent 是否包含 child（防止把目录拖进自己的子目录）
  const isInside = (parent, child) => norm(child).startsWith(norm(parent) + '/');

  // Git 状态着色（PyCharm 式；颜色是**跨主题固定**的，见 styles.css 的 --git-* 色板）
  const GIT_CLASSES = ['git-added', 'git-modified', 'git-deleted', 'git-conflict'];
  function gitClassFor(path) {
    let st = gitStatus[norm(path)];
    if (!st) return '';
    if (st[0] === '*') st = st.slice(1); // '*modified' = 已暂存：与工作区同色（PyCharm 同款，不再分色）
    if (st === 'added') return 'git-added';
    if (st === 'modified') return 'git-modified';
    if (st === 'deleted') return 'git-deleted';
    if (st === 'conflict') return 'git-conflict';
    return '';
  }
  // 「只看 Git 文件」用：把 repo 相对路径清单转成两套绝对路径集合（文件 + 目录祖先）
  function setTracked(relList, repoRoot, version) {
    const base = norm(repoRoot || rootPath).replace(/\/+$/, '');
    if (version && gitTrackedVersion && version === gitTrackedVersion && gitSig.startsWith(base + '\u0000')) {
      return false;
    }
    const list = Array.isArray(relList) ? relList : [];
    const abs = list.map((rel) => norm(base + '/' + String(rel).replace(/\\/g, '/')));
    // 签名带上 base：两个项目的跟踪清单恰好相同时，也不能沿用上一个项目的索引
    const sig = version ? (base + '\u0000v:' + version) : (base + '\u0000' + abs.slice().sort().join('|'));
    if (sig === gitSig) return false;
    gitSig = sig;
    gitTrackedVersion = version || null;
    gitTracked = new Set(abs);
    gitTrackedDirs = new Set();
    for (const p of abs) {
      let i = p.lastIndexOf('/');
      while (i > base.length) {
        const d = p.slice(0, i);
        if (gitTrackedDirs.has(d)) break; // 该祖先已收录 → 更上层也一定收录过
        gitTrackedDirs.add(d);
        i = d.lastIndexOf('/');
      }
    }
    return true;
  }
  function flushPendingTracked() {
    if (!pendingTracked) return false;
    const p = pendingTracked;
    pendingTracked = null;
    return setTracked(p.list, p.root, p.version);
  }
  function setFileView(next) {
    if (next === fileView) return;
    const wasOpen = isOpenView();
    fileView = next;
    if (next === 'git') flushPendingTracked();
    if (!isOpenView()) {
      try { localStorage.setItem('myide-tree-git-only', next === 'git' ? '1' : '0'); } catch {}
    }
    applyFileView();
    if (wasOpen || isOpenView()) {
      openFilesKey = null;
      updateTreeSearch(true);
    } else render();
    if (next === 'git' && rootPath && !gitReady()) {
      MI.toast(gitIsRepo === false ? '当前项目不是 Git 仓库，暂时显示项目文件'
        : '正在获取 Git 跟踪清单，暂时显示项目文件', 'ok');
      if (gitIsRepo !== false) window.App?.refreshGit?.();
    }
  }
  let viewbarManualOpen = false;
  function syncTreeFilterToggle() {
    const head = document.getElementById('tree-head');
    const btn = document.getElementById('tree-filter-toggle');
    if (!head) return;
    const activeFilter = fileView !== 'project' || hideMode !== 'normal';
    const open = viewbarManualOpen || activeFilter;
    head.classList.toggle('viewbar-open', open);
    if (btn) {
      btn.classList.toggle('has-active-filter', activeFilter);
      btn.setAttribute('aria-expanded', String(open));
    }
  }
  function applyFileView() {
    for (const button of document.querySelectorAll('[data-tree-view]')) {
      const active = button.dataset.treeView === fileView;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    const hideControl = document.querySelector('.tree-hide-control');
    if (hideControl) hideControl.hidden = isOpenView();
    const input = document.getElementById('tree-search');
    if (input) {
      input.placeholder = isOpenView() ? '在已打开文件中查找…' : '文件名或相对路径…';
      input.title = '在当前视图查找文件名或相对路径';
    }
    applyGitViewStatus();
    updateTreeActions();
    syncTreeFilterToggle();
  }
  function applyGitViewStatus() {
    const btn = document.getElementById('tree-git-only');
    if (!btn) return;
    btn.title = gitReady() ? '只显示 Git 跟踪的文件'
      : gitIsRepo === false ? '当前项目不是 Git 仓库'
        : 'Git 跟踪清单暂不可用';
  }
  function setGitStatus(map, info) {
    // 失败结果不能替代同一项目已有的可信跟踪清单，否则过滤会突然藏掉整棵树。
    if(info?.completeness&& !['complete','not-repo'].includes(info.completeness))return;
    gitStatus = {};
    for (const k in (map || {})) gitStatus[norm(k)] = map[k];
    const st = info || {};
    const wasRepo = gitIsRepo;
    const wasKnown = gitTrackedKnown;
    gitIsRepo = st.isRepo !== false;
    // 清单缺失（status 报错 / 老调用方）→ 标为"未知"，宁可不生效也不清空整棵树
    gitTrackedKnown = Array.isArray(st.tracked);
    let trackedChanged = false;
    if (fileView === 'git') {
      pendingTracked = null;
      trackedChanged = setTracked(gitTrackedKnown ? st.tracked : [], st.root || rootPath, st.trackedVersion);
    } else {
      pendingTracked = gitTrackedKnown ? { list: st.tracked, root: st.root || rootPath, version: st.trackedVersion } : null;
    }
    applyGitViewStatus();
    // 过滤生效时，清单或仓库状态一变就得重画（否则列表还是旧的）—— render 里自带重新着色。
    // 缓存是全量的（过滤在视图层）→ 只需重画，不必失效重读
    if (fileView === 'git' && (trackedChanged || wasRepo !== gitIsRepo || wasKnown !== gitTrackedKnown)) {
      render();
      return;
    }
    // 不整体重建：只刷新已有行的颜色（大目录下更轻量）
    el.querySelectorAll('.tree-row').forEach((r) => {
      const nmEl = r.querySelector('.nm');
      if (!nmEl) return;
      const cls = gitClassFor(nmEl.title || r.dataset.path);
      for (const c of GIT_CLASSES) nmEl.classList.toggle(c, c === cls);
    });
  }

  function setRoot(p) {
    clearTimeout(searchDeb);
    searchState = null; fileIndex = null; searchIdx = 0;
    const input = document.getElementById('tree-search');
    if (input) input.value = '';
    rootPath = p;
    selectedPath = null;
    selectedType = null;
    selectedPaths.clear();
    anchorPath = null;
    expanded.clear();
    expanded.add(p); // 根默认展开
    loadHidden();
    applyTreeFont();
    // 换项目 → 上一份跟踪清单已不代表当前项目（未知 ≠ 空：直接按"未知"处理，
    // 否则新项目会先拿旧清单过滤一下 → 用户看到闪一下空树）。新状态到达后自然生效
    gitIsRepo = null;
    gitTrackedKnown = false;
    gitTrackedVersion = null;
    pendingTracked = null;
    applyGitViewStatus();
    // 主进程递归监听目录变化（外部增删改 → 自动刷新树）
    if (p && window.myIDE && window.myIDE.fs.watch) {
      try { window.myIDE.fs.watch(p); } catch {}
    }
    if (!isOpenView()) syncOpenFiles();
    render();
  }

  // 展开状态持久化（按项目隔离，切换项目后恢复目录结构）
  function persistExpanded() { if (window.Session) Session.save(); }
  function getExpandedPaths() { return [...expanded]; }
  function setExpandedPaths(paths) {
    expanded.clear();
    if (rootPath) expanded.add(rootPath);
    const rootN = norm(rootPath);
    for (const p of (paths || [])) {
      if (rootPath && norm(p).startsWith(rootN + '/')) expanded.add(p);
    }
    render();
  }

  async function loadDir(p) {
    if (!nodeCache[p]) {
      const includeHidden = showHidden || hideMode === 'all';
      let items = await window.myIDE.fs.readDir(p, includeHidden);
      if (includeHidden !== (showHidden || hideMode === 'all')) return loadDir(p);
      // 应用内隐藏过滤：
      //   normal → 去掉隐藏项（含被隐藏目录的子孙）
      //   hidden → 只留隐藏项 + 其祖先目录链（保证层级可读）
      //   all    → 不过滤
      if (hideMode === 'normal') items = items.filter((it) => !isHiddenTree(it.path));
      else if (hideMode === 'hidden') {
        items = items.filter((it) =>
          isHiddenTree(it.path) ||
          (it.type === 'dir' && hasHiddenDescendant(it.path))
        );
      }
      // ⚠ 「只看 Git 文件」**不在这一层过滤**：过滤放视图层（buildRows），开关切换才不用
      //   失效全部目录缓存重读一遍（否则每次点开关 = N 个展开目录串行 IPC，肉眼可见的卡）
      nodeCache[p] = sortItems(items);
    }
    return nodeCache[p];
  }
  // 目录下是否有隐藏项（hidden 态下保留祖先链）
  function hasHiddenDescendant(dirPath) {
    const dn = norm(dirPath);
    for (const h of hiddenSet) if (h.startsWith(dn + '/')) return true;
    return false;
  }

  // 文件操作成功后失效所有目录缓存（重建时重新懒加载）
  function invalidateAll() {
    for (const k in nodeCache) delete nodeCache[k];
    fileIndex = null;
    if (searchState) { searchState.files = null; searchState.loading = false; searchState.request = null; searchState.error = ''; }
  }
  // 精准失效受影响目录缓存：
  //   · exactDirs：仅直接子项列表变化（如在父目录粘贴/新建/删掉单个文件），不影响其它已展开兄弟子目录；
  //   · subtreeDirs：目录本身可能被改名/移动/删除/合并，连同其已缓存后代一并失效。
  function invalidateDirs(exactDirs, subtreeDirs) {
    const exactKeys = new Set((Array.isArray(exactDirs) ? exactDirs : [exactDirs]).filter(Boolean).map((d) => DocumentPaths.key(d)));
    const subKeys = (Array.isArray(subtreeDirs) ? subtreeDirs : []).filter(Boolean).map((d) => DocumentPaths.key(d));
    if (!exactKeys.size && !subKeys.length) return;
    for (const cached of Object.keys(nodeCache)) {
      const ck = DocumentPaths.key(cached);
      if (exactKeys.has(ck) || subKeys.some((k) => ck === k || ck.startsWith(k + '/'))) {
        delete nodeCache[cached];
      }
    }
    for (const iconPath of [...nativeIconCache.keys()]) {
      const ik = DocumentPaths.key(iconPath);
      const dirK = ik.replace(/\/[^/]+$/, '');
      if (exactKeys.has(dirK) || subKeys.some((k) => dirK === k || dirK.startsWith(k + '/'))) {
        nativeIconCache.delete(iconPath);
      }
    }
    fileIndex = null;
    window.DirGrid?.refreshVisible?.();
    if (searchState) { searchState.files = null; searchState.loading = false; searchState.request = null; searchState.error = ''; }
  }
  function invalidateForPaths(paths, extraExactDirs = []) {
    const exact = new Set((Array.isArray(extraExactDirs) ? extraExactDirs : [extraExactDirs]).filter(Boolean));
    const sub = new Set();
    for (const p of (Array.isArray(paths) ? paths : [paths])) {
      if (!p) continue;
      sub.add(p);
      const parent = parentDirOf(p);
      if (parent) exact.add(parent);
    }
    if (exact.size || sub.size) invalidateDirs([...exact], [...sub]);
    else invalidateAll();
  }

  // 可见行（扁平）：根行 + DFS 展开目录。
  // 「只看 Git 文件」是**视图层过滤**（在这里做，不进目录缓存）：开关切换零 IPC、即刻生效；
  // 目录在 gitTrackedDirs 里才会下钻（没有跟踪文件的目录整枝隐藏）
  function buildRows() {
    const rows = [];
    if (!rootPath) return rows;
    const active = gitActive();
    rows.push({ item: { name: rootPath.split(/[\\/]/).pop() || rootPath, path: rootPath, type: 'dir' }, depth: 0 });
    const walk = (dirPath, depth) => {
      const list = nodeCache[dirPath] || [];
      for (const it of list) {
        if (active) {
          const n = norm(it.path);
          if (it.type === 'dir' ? !gitTrackedDirs.has(n) : !gitTracked.has(n)) continue;
        }
        rows.push({ item: it, depth });
        if (it.type === 'dir' && expanded.has(it.path)) walk(it.path, depth + 1);
      }
    };
    walk(rootPath, 1);
    return rows;
  }

  // 渲染：小树全量，大树虚拟窗口。
  // 串行化：并发 render（展开/粘贴连续触发）按序执行，防止旧数据覆盖新数据
  let renderChain = Promise.resolve();
  function render() {
    updateTreeActions();
    if (isOpenView()) return syncOpenFiles();
    if (rootPath && searchState && searchState.q) return renderSearch();
    renderChain = renderChain.then(doRender).catch(() => {});
    return renderChain;
  }
  function focusedTreeRowPath() {
    const active = document.activeElement;
    return el.contains(active) && active.matches('.tree-row') ? active.dataset.path : null;
  }

  async function doRender() {
    if (isOpenView()) return;
    // 搜索态：平铺显示匹配行（忽略展开态）—— renderSearch 自己会清空并重画
    if (rootPath && searchState && searchState.q) { renderSearch(); return; }
    if (!rootPath) { el.innerHTML = ''; el.onscroll = null; visibleRows = []; return; }
    // ⚠ 先把数据取齐，最后才动 DOM。
    //   原来这里第一行就是 `el.innerHTML = ''`，然后 `await loadDir(...)` 一串异步 ——
    //   中间浏览器会把**空树**绘制一帧，看起来就是"切换文件时闪一下"。
    const renderingRoot = rootPath;
    // 缓存失效后并发重载缺失的展开目录（避免串行 IPC 逐层等待）
    const dirsToLoad = new Set([renderingRoot, ...expanded]);
    const missing = [...dirsToLoad].filter((d) => !nodeCache[d]);
    if (missing.length) await Promise.all(missing.map((d) => loadDir(d)));
    if (rootPath !== renderingRoot || searchState || isOpenView()) return;
    const rows = buildRows();
    visibleRows = rows; // 键盘导航用（↑↓ 移动选中）
    // 重画会移除获得焦点的旧行，须按路径恢复，以免 Delete 落到页面正文。
    const focusedPath = focusedTreeRowPath();
    el.innerHTML = '';
    el.onscroll = null;
    // 「只看 Git 文件」下连根行都没有子项 → 明说一句，别让用户对着空面板猜
    const gitEmpty = gitActive() && rows.length <= 1;
    if (rows.length <= VIRTUAL_THRESHOLD) {
      for (const r of rows) el.appendChild(makeRowEl(r));
      if (gitEmpty) {
        const hint = document.createElement('div');
        hint.className = 'tree-search-empty';
        // 「项目根本身不在仓库跟踪范围内」（被 .gitignore 忽略的子目录当项目打开）要说清原因，
        // 否则用户只看到空面板，会以为是这个开关坏了
        const rp = norm(rootPath).replace(/\/+$/, '');
        const noneHere = gitTracked.size > 0 && ![...gitTracked].some((p) => p === rp || p.startsWith(rp + '/'));
        hint.textContent = noneHere ? '此文件夹不在 Git 跟踪范围内' : '没有 Git 跟踪的文件';
        el.appendChild(hint);
      }
      if (focusedPath) rowElOf(focusedPath)?.focus({ preventScroll: true });
      return;
    }
    const RH = rowH();
    const spacer = document.createElement('div');
    spacer.style.position = 'relative';
    spacer.style.height = rows.length * RH + 'px';
    el.appendChild(spacer);
    const paint = (path = focusedTreeRowPath()) => {
      spacer.querySelectorAll('.tree-row').forEach((x) => x.remove());
      const top = el.scrollTop || 0;
      const viewH = el.clientHeight || RH * 20;
      const start = Math.max(0, Math.floor(top / RH) - 5);
      const end = Math.min(rows.length, start + Math.ceil(viewH / RH) + 10);
      for (let i = start; i < end; i++) {
        const rowEl = makeRowEl(rows[i]);
        rowEl.style.position = 'absolute';
        rowEl.style.top = i * RH + 'px';
        rowEl.style.left = '0';
        rowEl.style.right = '0';
        spacer.appendChild(rowEl);
      }
      if (path) rowElOf(path)?.focus({ preventScroll: true });
    };
    el.onscroll = () => paint();
    paint(focusedPath);
  }

  // Windows 原生应用图标（.exe/.lnk/.msi/.ico/.url）：异步提取并按路径 LRU 缓存，
  // 命中缓存时同步渲染零闪烁，大目录限并发避免阻塞主线程。
  const NATIVE_ICON_RE = /\.(?:exe|msi|lnk|ico|url|appref-ms)$/i;
  const nativeIconCache = new Map();
  const nativeIconWaiters = new Map();
  const nativeIconQueue = [];
  let nativeIconActive = 0;

  function setNativeIconImg(el, dataUrl) {
    const img = document.createElement('img');
    img.className = 'ft-native-ic';
    img.src = dataUrl;
    img.alt = '';
    img.draggable = false;
    el.replaceChildren(img);
  }
  function pumpNativeIcons() {
    while (nativeIconActive < 4 && nativeIconQueue.length) {
      const filePath = nativeIconQueue.shift();
      nativeIconActive++;
      Promise.resolve(window.myIDE?.fs?.fileIcon?.(filePath))
        .then((res) => (res && res.ok && typeof res.data === 'string' ? res.data : ''))
        .catch(() => '')
        .then((data) => {
          if (nativeIconCache.size >= 256) nativeIconCache.delete(nativeIconCache.keys().next().value);
          nativeIconCache.set(filePath, data);
          const targets = nativeIconWaiters.get(filePath);
          nativeIconWaiters.delete(filePath);
          if (data && targets) {
            for (const el of targets) {
              if (el.isConnected && el.dataset.iconPath === filePath) setNativeIconImg(el, data);
            }
          }
        })
        .finally(() => {
          nativeIconActive--;
          pumpNativeIcons();
        });
    }
  }
  function applyFileIcon(icEl, filePath, fileName) {
    if (filePath && NATIVE_ICON_RE.test(fileName || filePath) && !/^remote:\/\//i.test(filePath)) {
      icEl.dataset.iconPath = filePath;
      if (nativeIconCache.has(filePath)) {
        const cached = nativeIconCache.get(filePath);
        if (cached) { setNativeIconImg(icEl, cached); return; }
      } else if (typeof window.myIDE?.fs?.fileIcon === 'function') {
        icEl.innerHTML = window.App?.ftIcon ? App.ftIcon(fileName) : fileIcon(fileName);
        let waiters = nativeIconWaiters.get(filePath);
        if (!waiters) {
          waiters = new Set();
          nativeIconWaiters.set(filePath, waiters);
          nativeIconQueue.push(filePath);
          pumpNativeIcons();
        }
        waiters.add(icEl);
        return;
      }
    }
    icEl.innerHTML = window.App?.ftIcon ? App.ftIcon(fileName) : fileIcon(fileName);
  }

  function makeFileResult(file, selected, tag = 'div') {
    const row = document.createElement(tag);
    row.className = 'tree-row tree-search-row' + (selected ? ' selected' : '');
    row.dataset.path = file.path;
    row.title = file.path;
    const icon = document.createElement('span');
    icon.className = 'ic';
    icon.setAttribute('aria-hidden', 'true');
    applyFileIcon(icon, file.path, file.name);
    const name = document.createElement('span');
    name.className = 'nm';
    name.textContent = file.name;
    name.title = file.path;
    const rel = document.createElement('span');
    rel.className = 'tree-search-rel';
    rel.textContent = file.rel;
    row.append(icon, name, rel);
    return row;
  }

  function syncOpenFiles() {
    const prefix = DocumentPaths.key(rootPath) + '/';
    const tabs = rootPath ? (window.Viewer?.openTabs || [])
      .filter(tab => DocumentPaths.key(tab.path).startsWith(prefix)) : [];
    const count = document.getElementById('tree-open-count');
    if (count && count.textContent !== String(tabs.length)) count.textContent = String(tabs.length);
    if (!isOpenView()) return;
    const query = norm(document.getElementById('tree-search').value.trim()).toLowerCase();
    const files = tabs
      .map(tab => ({ path: tab.path, name: tab.name, rel: norm(tab.path).slice(prefix.length) }))
      .filter(file => file.rel.toLowerCase().includes(query));
    const key = JSON.stringify([rootPath, query, files.map(file => file.path)]);
    if (key !== openFilesKey) {
      openFilesKey = key;
      const focused = document.activeElement?.closest('.tree-open-file')?.dataset.path;
      el.replaceChildren();
      el.onscroll = null;
      visibleRows = [];
      for (const file of files) {
        const row = makeFileResult({ ...file, rel: file.rel.slice(0, Math.max(0, file.rel.lastIndexOf('/'))) }, false, 'button');
        row.type = 'button';
        row.classList.add('tree-open-file');
        row.onclick = () => {
          if (isOpenView() && row.isConnected) Viewer.openFile(file.path, { intent: 'browse', reveal: false });
        };
        el.append(row);
        if (file.path === focused) row.focus({ preventScroll: true });
      }
      if (!files.length) {
        const empty = document.createElement('div');
        empty.className = 'tree-search-empty';
        empty.setAttribute('role', 'status');
        empty.textContent = query ? '没有匹配的已打开文件' : '当前项目没有已打开的文件';
        el.append(empty);
      }
    }
    const activePath = window.Viewer?.activeTab?.path;
    const active = DocumentPaths.key(activePath);
    let hasActiveRow = false;
    for (const row of el.querySelectorAll('.tree-open-file')) {
      const current = DocumentPaths.key(row.dataset.path) === active;
      row.classList.toggle('selected', current);
      if (current) {
        hasActiveRow = true;
        row.setAttribute('aria-current', 'true');
      }
      else row.removeAttribute('aria-current');
    }
    if (hasActiveRow) select(activePath, 'file');
    else { selectedPaths.clear(); selectedPath = selectedType = anchorPath = null; }
  }

  // ---------- 目录树搜索（平铺匹配行，回车/点击打开）----------
  let searchState = null, fileIndex = null, searchDeb = null, searchComposing = false;
  let searchIdx = 0;
  const searchCurrent = state => !isOpenView() && searchState === state && rootPath === state.root && !searchComposing
    && document.getElementById('tree-search').value.trim() === state.q;
  const searchUsable = state => searchCurrent(state) && !state.loading && !!state.files && !state.error;
  function searchNotice(message, retryState = null, srOnlyText = '', titleText = '') {
    el.innerHTML = ''; el.onscroll = null; visibleRows = [];
    const note = document.createElement('div'); note.className = 'tree-search-summary'; note.setAttribute('role', 'status');
    note.textContent = message;
    if (titleText) note.title = titleText;
    if (srOnlyText) {
      const sr = document.createElement('span'); sr.className = 'sr-only'; sr.textContent = srOnlyText;
      note.append(sr);
    }
    el.append(note);
    if (retryState) {
      const button = document.createElement('button'); button.className = 'tree-search-action'; button.textContent = '重试读取文件';
      button.onclick = () => { if (!searchCurrent(retryState)) return; fileIndex = null; retryState.files = null; retryState.error = ''; renderSearch(); };
      el.append(button);
    }
  }
  async function renderSearch() {
    const state = searchState;
    if (!state || !searchCurrent(state)) return;
    const includeDots = showHidden || hideMode === 'all', indexKey = state.root + '\u0000' + includeDots;
    if (state.indexKey !== indexKey) { state.files = null; state.loading = false; state.error = ''; state.indexKey = indexKey; }
    if (!state.files && !state.loading && !state.error) {
      const request = {}; state.request = request; state.loading = true;
      searchNotice('检索中…', null, ' 当前项目：' + state.root, state.root);
      // 查询改变可共享同一份项目索引，写回仍必须核对查询、根路径和请求；不让旧响应复活关闭的搜索。
      if (!fileIndex || fileIndex.key !== indexKey) fileIndex = { key: indexKey,
        promise: Promise.resolve().then(() => window.myIDE.fs.listAll(state.root, includeDots)) };
      try {
        const r = await fileIndex.promise;
        if (!searchCurrent(state) || state.request !== request || state.indexKey !== indexKey) return;
        if (!r || !Array.isArray(r.files) || r.files.some(full => typeof full !== 'string') || r.error) throw Error(r && r.error || '服务未返回有效文件列表');
        const base = norm(state.root).replace(/\/+$/, ''), seen = new Set();
        state.files = r.files.filter(full => {
          const value = norm(full), key = value.toLowerCase();
          if (!key.startsWith(base.toLowerCase() + '/') || seen.has(key)) return false;
          const parts = value.slice(base.length + 1).split('/');
          if (parts.some(part => !part || part === '.' || part === '..' || part === '.git' || part === 'node_modules') || !includeDots && parts.some(part => part.startsWith('.'))) return false;
          seen.add(key); return true;
        }).map(full => { const rel = norm(full).slice(base.length + 1); return { name: rel.split('/').pop(), rel, path: norm(full), type: 'file' }; });
        state.truncated = r.truncated === true; state.loading = false;
      } catch (error) {
        if (!searchCurrent(state) || state.request !== request) return;
        state.loading = false; state.error = String(error && error.message || error); fileIndex = null;
      }
    }
    if (!searchCurrent(state) || state.loading) return;
    if (state.error) { searchNotice('文件检索失败：' + state.error + '；当前文档仍保留。', state); return; }
    const ql = state.q.replace(/\\/g, '/').toLowerCase();
    // 搜索结果同样尊重「只看 Git 文件」视图（否则搜出来的全是未跟踪文件，与左侧视图自相矛盾）
    const pool = state.files.filter(f => (hideMode === 'all' || (hideMode === 'hidden' ? isHiddenTree(f.path) : !isHiddenTree(f.path)))
      && (!gitActive() || gitTracked.has(norm(f.path))));
    const rank = f => f.name.toLowerCase() === ql ? 0 : f.name.toLowerCase().startsWith(ql) ? 1 : f.name.toLowerCase().includes(ql) ? 2 : 3;
    const matches = pool.filter(f => f.rel.toLowerCase().includes(ql)).sort((a, b) => rank(a) - rank(b) || a.rel.localeCompare(b.rel));
    const hits = matches.slice(0, state.limit);
    const remembered = hits.findIndex(f => f.path === state.selectedPath);
    if (remembered >= 0) searchIdx = remembered;
    if (searchIdx >= hits.length) searchIdx = 0;
    state.selectedPath = hits[searchIdx] && hits[searchIdx].path;
    const summary = '匹配 ' + matches.length + ' 项'
      + (hits.length < matches.length ? '（显示 ' + hits.length + '）' : '')
      + (gitActive() ? ' · 仅Git跟踪' : fileView === 'git' ? ' · Git未生效' : '')
      + (hideMode === 'all' ? ' · 含隐藏' : hideMode === 'hidden' ? ' · 仅隐藏' : '')
      + (state.truncated ? ' · 结果不完整' : '');
    searchNotice(summary, null, ' · ' + state.root, state.root);
    visibleRows = hits.map(f => ({ item: { name: f.name, path: f.path, type: 'file' }, depth: 0 }));
    if (!hits.length) {
      const empty = document.createElement('div'); empty.className = 'tree-search-empty'; empty.textContent = '没有匹配「' + state.q + '」的文件' + (state.truncated ? '（仅已索引范围，不能认定项目中不存在）' : ''); el.append(empty);
      return;
    }
    hits.forEach((f, i) => {
      const rowEl = makeFileResult(f, i === searchIdx);
      rowEl.onclick = e => {
        if (!searchUsable(state)) return;
        searchIdx = i; state.selectedPath = f.path;
        el.querySelectorAll('.tree-search-row').forEach(row => row.classList.toggle('selected', row === rowEl));
        const browsing=Viewer.previewEnabled()&&e.detail<2;
        // 浏览时保留搜索行，第二次点击才能落在同一对象上并形成双击。
        if(!browsing)endSearch();Viewer.openFile(f.path,{intent:browsing?'browse':'regular',reveal:!browsing});
      };
      rowEl.ondblclick=()=>{if(searchUsable(state)){endSearch();Viewer.openFile(f.path,{intent:'regular'});}};
      rowEl.oncontextmenu = (e) => { e.preventDefault(); };
      el.appendChild(rowEl);
    });
    if (matches.length > hits.length) {
      const more = document.createElement('button'); more.className = 'tree-search-action'; more.textContent = '显示更多结果（还有' + (matches.length - hits.length) + '项）';
      more.onclick = async () => { if (!searchUsable(state)) return; state.limit += 200; await renderSearch(); if (searchCurrent(state)) document.getElementById('tree-search').focus(); }; el.append(more);
    }
    const selEl = el.querySelectorAll('.tree-search-row')[searchIdx];
    if (selEl && selEl.scrollIntoView) { try { selEl.scrollIntoView({ block: 'nearest' }); } catch {} }
  }
  function endSearch() {
    clearTimeout(searchDeb);
    const input = document.getElementById('tree-search');
    if (input) input.value = '';
    syncTreeSearchClear();
    searchState = null;
    searchIdx = 0;
    render();
  }
  function syncTreeSearchClear() {
    const clr = document.getElementById('tree-search-clear');
    const input = document.getElementById('tree-search');
    if (clr && input) clr.hidden = !input.value;
  }

  // ---------- 右键运行 ----------
  async function runItem(item) {
    if (item.type === 'dir') return;
    const r = await window.myIDE.shell.runFile(item.path);
    if (!r || !r.ok) MI.toast('运行失败: ' + ((r && r.error) || '未知错误'), 'err');
  }
  const RUNNABLE = ['exe', 'html', 'htm', 'py', 'js', 'bat', 'cmd', 'ps1', 'sh'];
  function canRun(name) { return RUNNABLE.includes((name.split('.').pop() || '').toLowerCase()); }

  function makeRowEl(row) {
    const item = row.item;
    const depth = row.depth;
    const rowEl = document.createElement('div');
    // 剪切待粘贴项半透明显示（资源管理器剪切语义的视觉反馈）
    const isCut = cutMode && copiedPaths.some((p) => norm(p) === norm(item.path));
    rowEl.className = 'tree-row' + (isSelected(item.path) ? ' selected' : '') + (isCut ? ' cut-pending' : '');
    rowEl.dataset.depth = depth;
    rowEl.style.paddingLeft = (depth * 14 + 4) + 'px';

    const ic = document.createElement('span');
    ic.className = 'ic';
    // 图标列：目录的折叠三角就是它的标志（与文件图标同列对齐），文件显示类型图标
    // 图标统一走 SVG（emoji 与 ▶▼ 字符在不同字号下宽度/基线都不一致，一列看下来就"乱"）
    if (item.type === 'dir') {
      ic.innerHTML = (window.App && App.dirIcon) ? App.dirIcon(expanded.has(item.path)) : (expanded.has(item.path) ? '▼' : '▶');
    } else {
      applyFileIcon(ic, item.path, item.name);
    }
    ic.classList.add(item.type === 'dir' ? 'ic-dir' : 'ic-file');
    rowEl.appendChild(ic);

    const nm = document.createElement('span');
    nm.className = 'nm' + (item.type === 'dir' ? ' nm-dir' : '')
      + (gitClassFor(item.path) ? ' ' + gitClassFor(item.path) : '');
    nm.textContent = item.name;
    nm.title = item.path;
    rowEl.appendChild(nm);
    // 根行只显示项目名（曾经在右侧再挂一遍完整绝对路径 —— 230px 宽的树里必然截断，
    // 而且项目名就在同一行左边、路径在编辑器工具条的 title 里也有，纯占地方）
    rowEl.dataset.path = item.path;
    rowEl.tabIndex = -1; // 可编程聚焦：点击后焦点留在树（Delete 删文件 / 方向键导航）

    let gridBtn = null;
    if (item.type === 'dir') {
      gridBtn = document.createElement('span');
      gridBtn.className = 'dir-grid-btn';
      gridBtn.title = '以网格视图打开';
      gridBtn.setAttribute('role', 'button');
      gridBtn.setAttribute('aria-label', '以网格视图打开');
      gridBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.4" y="2.4" width="4.6" height="4.6" rx="1"/><rect x="9" y="2.4" width="4.6" height="4.6" rx="1"/><rect x="2.4" y="9" width="4.6" height="4.6" rx="1"/><rect x="9" y="9" width="4.6" height="4.6" rx="1"/></svg>';
      rowEl.appendChild(gridBtn);
    }

    const cp = document.createElement('span');
    cp.className = 'path-copy';
    cp.textContent = '复制路径';
    cp.title = '复制完整路径';
    rowEl.appendChild(cp);

    rowEl.addEventListener('click', async (e) => {
      if (gridBtn && e.target.closest?.('.dir-grid-btn') === gridBtn) {
        e.stopPropagation();
        window.Viewer?.openDir?.(item.path);
        return;
      }
      // 悬停出现的「复制路径」：多选时复制整组（与右键菜单一致），
      // 否则选 10 个文件点它只得到 1 行，用户还得再走右键。
      if (e.target.closest?.('.path-copy') === cp) {
        e.stopPropagation();
        const isMulti = isSelected(item.path) && selectedPaths.size > 1;
        const ok = isMulti ? await copyPath(getSelection().join('\n')) : await copyPath(item.path);
        if (ok) flashPathCopied(cp, isMulti ? selectedPaths.size : 1);
        return;
      }
      rowEl.focus(); // 焦点进树行：Delete 删文件 / 方向键导航（否则焦点永远停在右侧编辑器）
      // Ctrl+点击：增减多选；Shift+点击：范围选择（均不打开文件/切目录）
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        select(item.path, item.type, { toggle: true });
        return;
      }
      if (e.shiftKey) {
        e.preventDefault();
        select(item.path, item.type, { range: true });
        return;
      }
      select(item.path, item.type);
      if (item.type === 'dir') { toggleDir(item); return; }
      // 单击文件 = 打开（复制路径改为显式入口：悬停「复制路径」或 Ctrl+Shift+C）
      const openedRoot=rootPath;
      Viewer.openFile(item.path,{intent:e.detail>=2?'regular':'browse'}).then(()=>setTimeout(()=>{if(norm(rootPath)!==norm(openedRoot)||norm(Viewer.activeTab?.path)!==norm(item.path)||Modal.stack.length)return;rowElOf(item.path)?.focus();},0));
      select(item.path, item.type);
    });
    rowEl.addEventListener('dblclick',e=>{if(item.type==='file'&&e.target.closest?.('.path-copy')!==cp&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey)Viewer.openFile(item.path,{intent:'regular'});});

    rowEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      // 右键的项不在多选集合中 → 右键重置为单选该项
      if (!isSelected(item.path)) select(item.path, item.type);
      showCtxMenu(e.clientX, e.clientY, item);
    });

    // 树内拖拽移动：拖到目录行上 = 移动进去（支持多选拖拽）
    rowEl.draggable = true;
    rowEl.addEventListener('dragstart', (e) => {
      // 拖拽源集合：被拖项在多选集合中 → 整组；否则仅该项
      dragSrcPaths = isSelected(item.path) ? getSelection() : [item.path];
      try {
        e.dataTransfer.setData('text/myide-paths', JSON.stringify(dragSrcPaths));
        e.dataTransfer.setData('text/myide-path', item.path);
      } catch {}
      e.dataTransfer.effectAllowed = 'move';
      rowEl.classList.add('dragging-src');
    });
    rowEl.addEventListener('dragend', () => { rowEl.classList.remove('dragging-src'); dragSrcPaths = null; });
    // 拖放目标目录：目录行 → 移入该目录；文件行 → 移入其所在目录
    // （拖到文件夹「下面」的文件行 = 移入那个文件夹，符合主流 IDE 行为）
    const dropDirOf = (it) => {
      if (it.type === 'dir') return it.path;
      const p = String(it.path).replace(/\\/g, '/');
      const i = p.lastIndexOf('/');
      if (i <= 0) return rootPath;
      return it.path.slice(0, i);
    };
    {
      rowEl.addEventListener('dragover', (e) => {
        // 注意：dragover 里 dataTransfer.getData 恒为空（Chromium 安全限制），
        // 必须用 dragstart 时记录的模块级变量判断，否则 drop 永远不触发
        const srcs = readDragSources(e);
        const dest = dropDirOf(item);
        // 外部文件（资源管理器拖入）：types 含 'Files'（Chromium 对外暴露完整列表，drop 时读）
        const isExternal = !srcs && [...(e.dataTransfer.types || [])].includes('Files');
        if (isExternal && dest) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          rowEl.classList.add('drop-target');
          return;
        }
        if (srcs && srcs.length && dest && !srcs.some((s) => norm(s) === norm(dest) || isInside(s, dest)) && srcs.some((s) => canMoveToDir(s, dest))) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          rowEl.classList.add('drop-target');
        }
      });
      rowEl.addEventListener('dragleave', () => rowEl.classList.remove('drop-target'));
      rowEl.addEventListener('drop', (e) => {
        e.preventDefault();
        rowEl.classList.remove('drop-target');
        const dest = dropDirOf(item);
        if (!dest) return;
        // 外部文件（资源管理器拖入）：Electron 32+ 必须通过 webUtils.getPathForFile 取路径
        if (!dragSrcPaths && (e.dataTransfer.files || []).length) {
          const extPaths = droppedPathsOf(e.dataTransfer.files);
          if (extPaths.length) { copyInto(extPaths, dest, '拖入'); return; }
        }
        let srcs = readDragSources(e);
        if (!srcs || !srcs.length) return;
        srcs = srcs.filter((s) => canMoveToDir(s, dest));
        if (srcs.length) moveTo(srcs, dest);
        dragSrcPaths = null;
      });
    }

    return rowEl;
  }

  // 展开/收起目录（懒加载 + 重建行列表）
  async function toggleDir(item) {
    if (expanded.has(item.path)) {
      expanded.delete(item.path);
    } else {
      await loadDir(item.path);
      expanded.add(item.path);
    }
    render();
    persistExpanded();
  }

  // 一键收起全部目录（保留根目录展开，PyCharm Collapse All 行为）
  async function collapseAll() {
    if (!rootPath) return;
    const rootKey = rootPath;
    expanded.clear();
    expanded.add(rootKey);
    render();
    persistExpanded();
  }
  // 一键展开全部目录（广度优先，逐层懒加载）
  async function expandAll() {
    if (!rootPath) return;
    const queue = [rootPath];
    const visited = new Set();
    while (queue.length) {
      const dir = queue.shift();
      if (visited.has(dir)) continue;
      visited.add(dir);
      const items = await loadDir(dir);
      for (const it of items) {
        if (it.type === 'dir') {
          expanded.add(it.path);
          queue.push(it.path);
        }
      }
    }
    render();
    persistExpanded();
  }

  // 树定位：展开目录链 + 高亮目标文件（打开文件后调用）
  async function reveal(filePath) {
    if (!rootPath || !filePath || isOpenView() || !DocumentPaths.contains(rootPath, filePath)) return;
    const rootN = DocumentPaths.normalize(rootPath);
    const fileN = DocumentPaths.normalize(filePath);
    if (DocumentPaths.key(rootN) === DocumentPaths.key(fileN)) return;
    const relParts = fileN.slice(rootN.length + 1).split('/');
    let curPath = rootPath;
    let structural = false; // 展开链是否有变化（只有它需要重建整棵树）
    for (let i = 0; i < relParts.length - 1; i++) {
      const items = nodeCache[curPath] || await loadDir(curPath);
      if (!items) break;
      const dir = items.find((it) => it.type === 'dir' && DocumentPaths.key(it.name) === DocumentPaths.key(relParts[i]));
      if (!dir) break;
      if (!expanded.has(dir.path)) {
        await loadDir(dir.path);
        expanded.add(dir.path);
        structural = true;
      }
      curPath = dir.path;
    }
    select(filePath, 'file'); // 高亮立刻切（只改类名，不动结构）
    // ⚠ 只有展开链变了才 render()。原来无条件重建 —— 而重建要清空再重画，
    //   切换文件时看到的就是那一帧空白（用户反馈的"闪"）。
    if (structural) render();
    // 只有目标行不在可视区时才滚动（点击树内文件不上下跳动）
    setTimeout(() => {
      const targetKey = DocumentPaths.key(filePath);
      const row = [...el.querySelectorAll('.tree-row')].find((r) => DocumentPaths.key(r.querySelector('.nm')?.title) === targetKey);
      if (!row) return;
      const trect = el.getBoundingClientRect();
      const rrect = row.getBoundingClientRect();
      if (rrect.top < trect.top || rrect.bottom > trect.bottom) {
        try { row.scrollIntoView({ block: 'nearest' }); } catch {}
      }
    }, 0);
  }

  // ---------- 选中（单选 / Ctrl+增减 / Shift+范围）----------
  // 多选集合中的原始路径列表（供复制/删除/拖拽用）
  function getSelection() { return [...selectedPaths]; }
  // Shift 范围选择：按可见行顺序取锚点 → 当前项之间的所有行
  function rangeSelect(targetN) {
    if (!anchorPath) return false;
    const rows = buildRows();
    const paths = rows.map((r) => norm(r.item.path));
    const i1 = paths.indexOf(norm(anchorPath));
    const i2 = paths.indexOf(targetN);
    if (i1 < 0 || i2 < 0) return false;
    const [lo, hi] = i1 <= i2 ? [i1, i2] : [i2, i1];
    selectedPaths.clear();
    for (let i = lo; i <= hi; i++) selectedPaths.add(paths[i]);
    return true;
  }

  function select(p, type, opts) {
    const n = norm(p);
    if (opts && opts.toggle) {
      // Ctrl+点击：切换该项（移除时保持主选中有效）
      if (selectedPaths.has(n)) {
        selectedPaths.delete(n);
        if (norm(selectedPath) === n) {
          const rest = getSelection();
          selectedPath = rest.length ? rest[rest.length - 1] : null;
          selectedType = null;
        }
      } else {
        selectedPaths.add(n);
        selectedPath = p;
        selectedType = type || null;
      }
      anchorPath = n;
    } else if (opts && opts.range && rangeSelect(n)) {
      // Shift+点击：范围选择成功
      selectedPath = p;
      selectedType = type || null;
    } else {
      // 普通点击：单选
      selectedPaths.clear();
      selectedPaths.add(n);
      selectedPath = p;
      selectedType = type || null;
      anchorPath = n;
    }
    applySelection(); // 立即刷新已有行的高亮，不等整树重建
  }
  // 只切换已有行的 selected 类（虚拟滚动下也轻量）
  function applySelection() {
    if (isOpenView()) return;
    el.querySelectorAll('.tree-row').forEach((r) => {
      const p = r.dataset.path || ((r.querySelector('.nm') || {}).title || '');
      r.classList.toggle('selected', !!p && isSelected(p));
    });
  }

  const pathCopyTimers = new WeakMap();
  function flashPathCopied(cp, count = 1) {
    if (!cp || !cp.isConnected) return;
    const prev = pathCopyTimers.get(cp);
    if (prev) clearTimeout(prev);
    cp.classList.add('copied');
    const label = count > 1 ? '已复制 ' + count + ' 项' : '已复制';
    cp.innerHTML = '<svg class="path-copy-ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.5l3.1 3.1 6.5-6.8"/></svg><span>' + label + '</span>';
    pathCopyTimers.set(cp, setTimeout(() => {
      pathCopyTimers.delete(cp);
      if (!cp.isConnected) return;
      cp.classList.remove('copied');
      cp.textContent = '复制路径';
    }, 1300));
  }

  async function copyPath(p) {
    try {
      await MI.copyText(p);
      return true;
    } catch (e) {
      MI.toast('复制失败: ' + String(e), 'err');
      return false;
    }
  }

  // ---------- 文件复制 / 剪切 / 粘贴 ----------
  async function copySelected() {
    const paths = getSelection();
    if (!paths.length) { MI.toast('先在文件树中选择要复制的文件', 'err'); return; }
    copiedPaths = paths;
    cutMode = false; // 复制覆盖剪切态
    await window.myIDE.clip.copyFiles(copiedPaths, false);
    render(); // 清除可能的剪切半透明标记
  }

  // Ctrl+X 剪切：记录来源 + 标记剪切态，粘贴时改为移动
  async function cutSelected() {
    const paths = getSelection();
    if (!paths.length) { MI.toast('先在文件树中选择要剪切的文件', 'err'); return; }
    copiedPaths = paths;
    cutMode = true;
    await window.myIDE.clip.copyFiles(copiedPaths, true); // move=true：外部粘贴时资源管理器执行移动（剪切语义）
    render(); // 剪切项半透明反馈（否则树上看不出剪切已生效）
  }

  // 粘贴目标：选中目录 → 该目录；选中文件 → 所在目录；无选中 → 根目录
  function getPasteTarget() {
    if (!rootPath) return null;
    if (selectedPath && selectedType === 'dir') return selectedPath;
    if (selectedPath) return selectedPath.replace(/[\\/][^\\/]+$/, '');
    return rootPath;
  }

  // 复制 sources 到 destDir（粘贴 / 外部拖入共用）：同名冲突先弹确认框（覆盖 / 取消）
  async function copyInto(sources, destDir, actionLabel) {
    if(!rootPath)return 0;
    const operationRoot=rootPath;
    // 源目录=目标目录的项直接跳过（复制到自己所在文件夹无意义，且会触发"覆盖自己"的假冲突）
    const movable = sources.filter((s) => norm(s.replace(/[\\/][^\\/]+$/, '')) !== norm(destDir));
    const skipped = sources.length - movable.length;
    if (skipped) MI.toast(skipped + ' 个项目已在目标目录，跳过', 'ok');
    if (!movable.length) return 0;
    const targets=movable.map(s=>destDir+'/'+s.split(/[\\/]/).pop());
    const perform=async(dirty=[])=>{
      if(dirty.length&&!await Modal.confirm('复制与未保存的输入',dirty.map(d=>d.path.split(/[\\/]/).pop()).join('、')+' 有未保存的输入。\n\n复制使用磁盘版本；目标输入仍保留，之后需比较磁盘或另存副本。是否继续？'))return {cancelled:true};
      if(rootPath!==operationRoot)return {error:'项目已切换，复制未执行',errorCode:'PROJECT_CHANGED'};
      const prepared=await window.myIDE.fs.copyPrepare(operationRoot,movable,destDir);
      if(!prepared?.ok)return prepared;
      let overwrite=false;
      if(prepared.conflicts.length){
        window.PathProgress?.hide?.(0);
        const n=prepared.conflicts.length;
        const targets=prepared.conflicts.slice(0,5).map((name)=>({name,title:name}));
        overwrite=await Modal.confirm('覆盖同名文件？','',{
          tone:'warn',
          icon:'info',
          subtitle:n===1?'目标目录已存在同名项，继续将覆盖该文件或合并同名目录':`目标目录已存在 ${n} 个同名项，继续将合并目录并覆盖同名文件`,
          targets,
          moreCount:Math.max(0,n-targets.length),
          hint:'覆盖前已自动备份，可在「恢复文件操作」中随时撤回',
          okText:'确定覆盖',
          danger:false,
        });
        if(!overwrite){
          // 用户取消覆盖确认时清理未执行的 prepared 备份，避免残留长期占用恢复预算
          if(rootPath===operationRoot&&prepared.operationId)await window.myIDE.fs.copyClear?.(operationRoot,prepared.operationId).catch(()=>{});
          return {cancelled:true,operationId:prepared.operationId};
        }
      }
      if(rootPath!==operationRoot)return {error:'项目已切换，复制未执行；恢复记录已保留',errorCode:'PROJECT_CHANGED'};
      const result=await window.myIDE.fs.copyCommit(operationRoot,prepared.operationId,overwrite);
      return {...result,operationId:prepared.operationId,targets:prepared.targets};
    };
    const runOperation=()=>window.Viewer?.withCopyChange?Viewer.withCopyChange(movable,targets,perform):perform();
    const result=await (window.PathProgress?PathProgress.track(runOperation):runOperation());
    if(result?.operationId&&result.published)pushUndo({type:'copy',operationId:result.operationId,projectRoot:operationRoot,targets:result.targets,label:actionLabel+' '+result.targets.length+' 项'});
    if(result?.cancelled)return 0;
    if(result?.changedPaths?.length&&rootPath===operationRoot){invalidateForPaths(result.changedPaths,[destDir]);render();App.refreshGit();}
    if(!result?.ok){
      if(result?.errorCode==='RECOVERY_LIMIT'){
        if(await Modal.confirm('恢复预算不足',(result.error||'未完成的恢复记录已达预算上限')+'\n\n是否现在打开「恢复文件操作」查看并清理？'))showCopyRecovery();
        return 0;
      }
      const suffix=(result?.partial||result?.published||result?.changedPaths?.length)?'；可从「恢复文件操作」核对已完成部分':'';
      const lockTarget = movable.find((p) => !/^remote:\/\//i.test(p)) || (!/^remote:\/\//i.test(destDir) ? destDir : '');
      MI.toast(actionLabel+'失败: '+(result?.error||'未返回成功')+suffix,'err',busyToastOpts(result,lockTarget));
      return 0;
    }
    return result.targets.length;
  }

  async function restoreCopy(operationRoot,record) {
    const perform=async(dirty=[])=>{
      if(dirty.length&&!await Modal.confirm('恢复与未保存的输入','恢复只改变磁盘文件；当前输入仍保留，之后需比较磁盘或另存副本。是否继续？'))return {cancelled:true};
      if(rootPath!==operationRoot)return {error:'项目已切换，恢复未执行',errorCode:'PROJECT_CHANGED'};
      return record.kind==='delete'?window.myIDE.fs.deleteUndo(operationRoot,record.operationId):window.myIDE.fs.copyUndo(operationRoot,record.operationId);
    };
    const runOperation=()=>window.Viewer?.withCopyChange?Viewer.withCopyChange([],record.targets||[],perform,'恢复'):perform();
    const r=await (window.PathProgress?PathProgress.track(runOperation):runOperation());
    if(r?.changedPaths?.length&&rootPath===operationRoot){invalidateForPaths(r.changedPaths);render();App.refreshGit();}
    if(r?.ok){for(let i=undoStack.length-1;i>=0;i--)if(undoStack[i].operationId===record.operationId)undoStack.splice(i,1);}
    else if(!r?.cancelled){
      const lockTarget=(record.targets||[]).find((p)=>!/^remote:\/\//i.test(p));
      MI.toast('恢复未完成: '+(r?.error||'未返回成功')+'；记录已保留，可重试或导出','err',busyToastOpts(r,lockTarget));
    }
    return r;
  }

  async function showCopyRecovery() {
    if(!rootPath)return;
    const operationRoot=rootPath,box=document.createElement('div');box.className='copy-recovery';
    const head=document.createElement('div');head.className='m-head';head.textContent='恢复文件操作';
    const close=document.createElement('button');close.type='button';close.className='x';close.setAttribute('aria-label','关闭');close.innerHTML='<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';close.onclick=()=>{const i=Modal.stack.indexOf(box);if(i>=0)Modal.stack.splice(i,1);box.remove();if(!Modal.stack.length)document.getElementById('modal-mask').classList.add('hidden');};head.appendChild(close);
    const body=document.createElement('div');body.className='m-body';box.append(head,body);Modal.show(box);
    let busy=false;
    const phases={preparing:'准备中断',prepared:'已准备，未提交','prepare-failed':'准备失败',copying:'复制中断',deleting:'删除中断',complete:'已完成',partial:'部分完成','undo-partial':'部分恢复',undone:'已恢复',uncertain:'结果待核对',corrupt:'记录不可读取'};
    async function refresh(){const r=await window.myIDE.fs.copyList(operationRoot);if(!box.isConnected)return;body.replaceChildren();
      const note=document.createElement('p');note.textContent='覆盖或删除前的原字节与实际新增项按项目持久保留。恢复会核对当前版本；后来编辑的文件不会被旧记录删除或覆盖。';body.appendChild(note);
      if(!r?.ok){note.textContent=r?.error||'无法读取恢复记录';return;}
      const fmtSize=n=>{if(!Number.isFinite(n)||n<=0)return '0 B';if(n>=1024*1024)return (n/(1024*1024)).toFixed(1)+' MiB';if(n>=1024)return Math.round(n/1024)+' KiB';return n+' B';};
      if(r.budget){
        const meta=document.createElement('div');meta.className='copy-recovery-budget';
        const cap=Math.round((r.budget.maxBytes||1024*1024*1024)/(1024*1024));
        const fin=r.budget.finishedCount?` · 已完成历史 ${r.budget.finishedCount} 条（${fmtSize(r.budget.finishedBytes)}，不占新操作预算）`:'';
        meta.textContent=`未完成预算占用：${r.budget.count} / ${r.budget.maxCount||50} 条 · ${fmtSize(r.budget.bytes)} / ${cap} MiB${fin}`;
        body.appendChild(meta);
      }
      const otherList=Array.isArray(r.otherUnfinished)?r.otherUnfinished:[];
      if(!r.records.length&&!otherList.length){const empty=document.createElement('p');empty.textContent='当前项目没有恢复记录';body.appendChild(empty);}
      // 批量清理：一次清掉当前项目不需要保留原字节的已完成记录。
      const finished=r.records.filter(x=>!['preparing','prepared','copying','deleting','undoing','restoring','partial','undo-partial','uncertain','corrupt'].includes(x.phase)&&!x.temporaryPaths?.length);
      if(finished.length>1){
        const bulk=document.createElement('div');bulk.className='copy-recovery-bulk';
        const b=document.createElement('button');b.className='tb-btn';b.textContent='清理已完成记录（'+finished.length+' 条）';
        b.title='只清理已完成、且没有暂存项残留的记录；未完成的会保留';
        b.onclick=async()=>{
          if(busy)return;
          if(!await Modal.confirm('批量清理已完成记录','将清理 '+finished.length+' 条已完成记录的原字节副本，之后不能用它们撤销。\n\n磁盘上的文件不受影响；未完成/待核对的记录会保留。是否继续？'))return;
          busy=true;b.disabled=true;
          try{
            const res=await window.myIDE.fs.copyClearFinished(operationRoot);
            if(!res?.ok)MI.toast(res?.error||'批量清理失败','err');
          }catch(e){MI.toast(String(e.message||e),'err');}finally{busy=false;await refresh();}
        };
        bulk.appendChild(b);body.appendChild(bulk);
      }
      const renderRow=(record,otherProject)=>{
        const targetRoot=otherProject?(record.projectRoot||operationRoot):operationRoot;
        const row=document.createElement('div');row.className='copy-recovery-row';
        const text=document.createElement('div');
        const sizePart=Number.isFinite(record.bytes)&&record.bytes>0?' · '+fmtSize(record.bytes):'';
        const projPart=otherProject&&record.projectRoot?' · 项目：'+record.projectRoot.split(/[\\/]/).filter(Boolean).pop():'';
        text.textContent=record.label+' · '+(phases[record.phase]||'结果待核对')+sizePart+projPart+(record.createdAt?' · '+new Date(record.createdAt).toLocaleString():'');
        row.appendChild(text);
        if(record.temporaryPaths?.length){const pending=document.createElement('p');pending.textContent='保留的暂存项：'+record.temporaryPaths.join('、');row.appendChild(pending);}
        const buttons=document.createElement('div');buttons.className='copy-recovery-actions';row.appendChild(buttons);
        const add=(label,action,disabled=false,title='')=>{const b=document.createElement('button');b.className='tb-btn';b.textContent=label;b.disabled=disabled;if(title)b.title=title;b.onclick=async()=>{
          if(busy)return;if(rootPath!==operationRoot){MI.toast('项目已切换，请重新打开恢复文件操作','err');return;}
          busy=true;buttons.querySelectorAll('button').forEach(x=>x.disabled=true);
          try{await action();}catch(e){MI.toast(String(e.message||e),'err');}finally{busy=false;await refresh();}
        };buttons.appendChild(b);};
        if(!otherProject)add('恢复',()=>restoreCopy(operationRoot,record),!record.hasChanges||['corrupt','uncertain'].includes(record.phase));
        add('导出副本',async()=>{const res=await window.myIDE.fs.copyExport(targetRoot,record.operationId);if(!res?.ok&&!res?.cancelled)MI.toast(res?.error||'导出失败，记录已保留','err');},record.phase==='corrupt');
        add('打开恢复目录',async()=>{const res=await window.myIDE.fs.copyOpen(record.operationId);if(res?.error)MI.toast(res.error,'err');});
        add('清理记录',async()=>{
          const confirmMsg=record.phase==='corrupt'
            ? '该恢复记录已损坏且会阻塞新的复制/删除预算；清理仅移除损坏的恢复缓存，不会改动项目里的正常文件。是否继续？'
            : '将永久删除此记录的原字节恢复副本，之后不能用它撤销。磁盘目标不变。建议先导出副本。是否继续？';
          if(!await Modal.confirm('清理恢复记录',confirmMsg))return;
          if(rootPath!==operationRoot)return;
          const res=await window.myIDE.fs.copyClear(targetRoot,record.operationId);
          if(!res?.ok)MI.toast(res?.error||'清理失败，记录已保留','err');
        },false);
        body.appendChild(row);
      };
      for(const record of r.records)renderRow(record,false);
      if(otherList.length){
        const sep=document.createElement('div');sep.className='copy-recovery-sec';
        sep.textContent=`其它项目占用预算的未完成记录（${otherList.length} 条）`;
        body.appendChild(sep);
        for(const record of otherList)renderRow(record,true);
      }
    }
    await refresh();
  }

  async function pasteTo(destDir) {
    if (!destDir) { MI.toast('请先打开一个项目', 'err'); return; }
    // 剪切态（Ctrl+X）：粘贴即移动——剪切必然来自应用内记录（cutMode 只由 Ctrl+X 置位）
    if (cutMode) {
      const targets = copiedPaths.filter((s) => norm(parentDirOf(s)) !== norm(destDir));
      const moved = targets.length ? await moveTo(targets, destDir) : 0;
      if (!targets.length) MI.toast('源目录与目标相同，无需移动', 'err');
      if (moved > 0 || !targets.length) {
        cutMode = false; // 至少成功一项（或本就在目标目录）后才退出剪切态；全部失败时保留剪切状态便于重试
        render(); // 清除剪切半透明标记
      }
      return;
    }
    // 优先系统剪贴板（应用内 / 资源管理器复制的完整列表，主进程已修复外部多文件读取）
    let sources = await window.myIDE.clip.getFiles();
    if (!sources.length) {
      // 没有文件路径时先看是不是「一张截图」——QQ/微信/系统截图贴进来的是图片，
      // 不是文件路径。以前这里直接报「剪贴板中没有文件」，用户以为图没截上
      // （2026-11-05 实测：剪贴板 formats=["image/png"]，paste 事件的 types=["Files"]，
      //  items=["file:image/png"]，但 getFiles() 返回 [] → 报错，图片内容从未被读取）。
      //
      // ⚠ 顺序很关键：图片要排在 copiedPaths 兜底**前面**。
      // copiedPaths 是上一次 Ctrl+C 留下的内存记录，剪贴板换成截图后它并不会清空；
      // 若让兜底先命中，用户「复制过文件 → QQ 截图 → Ctrl+V」就会粘出上一批旧文件，
      // 截图静默丢失（2026-11-06 由 DOM 用例暴露）。
      // 剪贴板里有图片本身就是「用户刚截了图」的确证，旧记录应当让位。
      if (await pasteClipboardImage(destDir)) return;
      sources = copiedPaths.slice();
    }
    if (!sources.length) { MI.toast('剪贴板中没有文件', 'err'); return; }
    await copyInto(sources, destDir, '粘贴');
  }

  // 剪贴板里是图片时落盘：优先落成截图文件放进目标目录（用户的直觉是「贴到这儿」）。
  // 主进程直接落盘，避免在两个进程之间来回传输整张图片。
  // 返回 true 表示「已经处理过（成功或已报错）」，调用方不要再报「剪贴板中没有文件」。
  async function pasteClipboardImage(destDir) {
    const name = '截图-' + timestampName() + '.png';
    const target = destDir.replace(/[\\/]+$/, '') + '\\' + name;
    try {
      const w = await window.myIDE.clip.pasteImageTo(target);
      if (w?.empty) return false;
      if (!w?.ok) { MI.toast('粘贴截图失败: ' + (w?.error || '写入未确认'), 'err'); return true; }
      invalidateDirs([destDir]); render(); App.refreshGit();
      return true;
    } catch (e) {
      MI.toast('粘贴截图失败: ' + String((e && e.message) || e), 'err');
      return true;
    }
  }
  // 截图文件名的时间戳：20261105-184733
  function timestampName() {
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }

  // ---------- 拖拽移动 / 撤销 ----------
  let dragSrcPaths = null; // dragstart 时记录的拖拽源集合（dragover 中 getData 不可用）
  // 读取拖拽源：优先模块级变量（真实浏览器），回退 dataTransfer（测试 mock / 特殊环境）
  function readDragSources(e) {
    if (dragSrcPaths && dragSrcPaths.length) return dragSrcPaths;
    try {
      const raw = e.dataTransfer.getData('text/myide-paths');
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr) && arr.length) return arr;
      }
    } catch {}
    try {
      const single = e.dataTransfer.getData('text/myide-path');
      if (single) return [single];
    } catch {}
    return null;
  }
  async function moveTo(sources, destDir) {
    if (!rootPath || !destDir) return 0;
    const raw = Array.isArray(sources) ? sources : [sources];
    const unique = [...new Map(raw.filter(Boolean).map((p) => [norm(p), p])).values()];
    const srcs = unique.filter((s, _i, all) => canMoveToDir(s, destDir) && !all.some((other) => other !== s && DocumentPaths.contains(other, s)));
    if (!srcs.length) return 0;
    let ok = 0;
    // 与重命名同理：移动大目录同样要遍历条目，全程要有浮层和 busy 态。
    for (const src of srcs) markBusy(src, true);
    try {
      for (const src of srcs) {
        const oldDir = parentDirOf(src);
        // 自动另名的最终路径由main选择；锁目标目录才能覆盖准备期间未知的后缀名。
        const targetRange=destDir;
        const run=()=>performPathChange(src,targetRange,(condition)=>window.myIDE.fs.move(src,destDir,condition),undefined,{fast:true});
        const r = await (window.PathProgress?PathProgress.track(run):run());
        if (r.ok) {
          if(!r.noop)pushUndo({ type: 'move', oldPath: src, newPath: r.target, oldDir, after: r.after, label: src.split(/[\\/]/).pop() + ' 的移动' });
          ok++;
        } else {
          MI.toast('移动失败: ' + (r.error || src), 'err', busyToastOpts(r, src));
        }
      }
    } finally { for (const src of srcs) markBusy(src, false); }
    if (ok) {
      invalidateForPaths(srcs, [destDir]);
      render();
      App.refreshGit();
      MI.log('INFO', 'tree', 'move ' + ok + ' item(s) → ' + destDir);
    }
    return ok;
  }

  // Ctrl+Z 撤销栈（文件操作：粘贴/新建/重命名/删除/移动）
  const undoStack = [];
  let undoBusy = false;
  function remapTree(from,to) {
    const map=p=>DocumentPaths.map(p,from,to);
    selectedPath=selectedPath?map(selectedPath):selectedPath;anchorPath=anchorPath?map(anchorPath):anchorPath;
    for(const set of [selectedPaths,hiddenSet]) {const list=[...set].map(map);set.clear();list.forEach(p=>set.add(norm(p)));}
    const dirs=[...expanded].map(map);expanded.clear();dirs.forEach(p=>expanded.add(p));
    copiedPaths=copiedPaths.map(map);saveHidden();invalidateForPaths([from,to]);
  }
  async function performPathChange(source,targetRange,operation,expectedSource,options) {
    const operationRoot=rootPath;
    if(DocumentPaths.key(source)===DocumentPaths.key(operationRoot))return {error:'请先打开父目录，再移动或重命名此项目文件夹',errorCode:'PROJECT_ROOT'};
    const perform=async(documents=[],openTargets=[])=>{
      if(rootPath!==operationRoot)return {error:'项目已切换，路径操作未执行',errorCode:'PROJECT_CHANGED'};
      let snapshot=expectedSource;
      // fast 模式（重命名/移动）：不预取全量内容快照。
      // 这一步原来会对整个目录做一次完整哈希 —— 5000 个文件要 3.5 秒，纯粹是为了
      // 给 operation 一个 expectedSource；而主进程的快速路径自己会在移动前后各比对一次
      // stat 清单，能挡住并发增删改。多做一次全量哈希等于把省下的时间又还回去（实测）。
      if(!snapshot&&!options?.fast) {
        const r=await window.myIDE.fs.pathSnapshot(source);
        if(!r?.snapshot)return r||{error:'源版本读取失败'};
        snapshot=r.snapshot;
      }
      if(rootPath!==operationRoot)return {error:'项目已切换，路径操作未执行',errorCode:'PROJECT_CHANGED'};
      const r=await operation({...(snapshot?{expectedSource:snapshot}:{}),...(options?.fast?{fast:true}:{}),documents,openTargets});
      if(r?.ok&&!r.noop&&rootPath===operationRoot)remapTree(source,r.newPath||r.path||r.target);
      if(r?.warning)MI.toast(r.warning+'；输入仍保留，请通过保存恢复继续', 'err');
      return r;
    };
    try {
      return window.Viewer?.withPathChange?await Viewer.withPathChange(source,targetRange,perform):await perform();
    }catch(e){return {error:String(e.message||e),errorCode:e.code||'MOVE_FAILED'};}
  }
  function pushUndo(a) { undoStack.push(a); if (undoStack.length > 50) undoStack.shift(); }
  async function undo() {
    if(undoBusy)return;
    const latest=undoStack[undoStack.length-1];
    if(latest?.operationId&&['copy','delete'].includes(latest.type)){
      if(DocumentPaths.key(rootPath)!==DocumentPaths.key(latest.projectRoot)){MI.toast('此撤销属于另一项目，请先切回；记录已保留','err');return;}
      undoBusy=true;try{await restoreCopy(latest.projectRoot,latest);}finally{undoBusy=false;}return;
    }
    if(latest?.type==='create') {
      if(DocumentPaths.key(rootPath)!==DocumentPaths.key(latest.projectRoot||'')){MI.toast('此撤销属于项目 '+latest.projectRoot+'，请先切回该项目；记录已保留','err');return;}
      if(!latest.after){MI.toast('新建后的版本未能核对，记录已保留，请先核对磁盘','err');return;}
      undoBusy=true;
      const operationRoot=rootPath;
      try {
        const perform=()=>rootPath===operationRoot?window.myIDE.fs.undoCreate(latest.projectRoot,latest.path,latest.after):{error:'项目已切换，未撤销',errorCode:'PROJECT_CHANGED'};
        // 撤销新建要删掉刚建的目录（可能已有内容），同样给浮层。
        const run=()=>window.Viewer?.withCreatedPathRemoval?Viewer.withCreatedPathRemoval(latest.path,perform):perform();
        const r=await (window.PathProgress?PathProgress.track(run):run());
        if(!r?.ok){MI.toast('撤销失败: '+(r?.error||'未返回成功')+'；记录已保留，可重试','err',busyToastOpts(r,latest.path));return;}
        const i=undoStack.indexOf(latest);if(i>=0)undoStack.splice(i,1);
        if(rootPath===operationRoot){invalidateAll();render();App.refreshGit();}
      }catch(e){MI.toast('撤销失败: '+String(e.message||e)+'；记录已保留，可重试','err');}
      finally{undoBusy=false;}
      return;
    }
    if(latest && ['rename','move'].includes(latest.type)) {
      if(!latest.oldPath||!latest.after){MI.toast('迁移后的版本未能核对，撤销记录已保留，请先核对磁盘', 'err');return;}
      undoBusy=true;
      try {
        // 重命名为了速度只做了 stat 清单（after.verified==='identity'），那份指纹不足以
        // 证明「内容没被改过」。撤销是必须较真的时刻，这里按需补算一次真正的内容摘要
        // （把读全盘从「每次重命名」推迟到「用户真的按了 Ctrl+Z」）。
        let expected=latest.after;
        if(expected.verified==='identity'){
          const snap=await window.myIDE.fs.pathSnapshot(latest.newPath);
          if(!snap?.snapshot){MI.toast('撤销前无法核对磁盘版本，记录已保留','err');return;}
          expected=snap.snapshot;
        }
        const r=await performPathChange(latest.newPath,latest.oldPath,(condition)=>window.myIDE.fs.relocate(latest.newPath,latest.oldPath,condition),expected);
        if(!r?.ok){MI.toast('撤销失败: '+(r?.error||'未返回成功')+'；记录已保留，可重试', 'err', busyToastOpts(r, latest.newPath));return;}
        const i=undoStack.indexOf(latest);if(i>=0)undoStack.splice(i,1);
        invalidateAll();render();App.refreshGit();
      }finally{undoBusy=false;}
      return;
    }
    const a = undoStack.pop();
    if (!a) { MI.toast('没有可撤销的文件操作', 'err'); return; }
    try {
      if (a.type === 'rename') await window.myIDE.fs.rename(a.newPath, a.oldName);
      else if (a.type === 'move') await window.myIDE.fs.move(a.newPath, a.oldDir);
      invalidateAll();
      render();
      App.refreshGit();
    } catch (e) {
      MI.toast('撤销失败: ' + String((e && e.message) || e), 'err');
    }
  }

  // ---------- 新建文件/文件夹 ----------
  // 新建文件不写扩展名时补 .md：MyIDE 主要写 Markdown，裸名字建出来的无后缀文件
  // 只能当纯文本打开，用户每次都要自己补。目录、已有扩展名、`.env` 这类点文件都不改。
  const defaultFileName = name => {
    if (typeof name !== 'string') return name;
    const clean = name.trim();
    return clean && !clean.includes('.') ? clean + '.md' : name;
  };

  async function createItem(anchor, type, suppliedName) {
    if (!rootPath) return;
    const operationRoot=rootPath;
    const baseDir = anchor.type === 'dir' ? anchor.path : anchor.path.replace(/[\\/][^\\/]+$/, '');
    const label = type === 'drawio' ? '新建 draw.io 图表' : type === 'dir' ? '新建文件夹' : '新建文件';
    let name = suppliedName ?? await Modal.prompt(label, '名称：', '');
    if (suppliedName == null && typeof name === 'string') name = name.trim();
    if (typeof name === 'string' && !name.trim()) return;
    if (type === 'drawio' && typeof name === 'string') {
      name = name.trim();
      if (!/\.drawio$/i.test(name)) name += '.drawio';
    }
    if (type === 'drawio') type = 'file';
    if (type === 'file') name = defaultFileName(name);
    if (!name) return;
    if(rootPath!==operationRoot){MI.toast('项目已切换，新建未执行','err');return;}
    const target=baseDir+'\\'+name;
    if(window.Viewer?.openTabs?.some(t=>DocumentPaths.contains(target,t.path))){MI.toast('新建位置有已打开文档，请先处理保存恢复','err');return;}
    let r;
    try {
      // 新建本身很快，但在网络盘/大目录里也可能卡住；统一走浮层，避免「点了没反应」。
      const run=()=>window.myIDE.fs.createItem(operationRoot,baseDir,name,type);
      r=await (window.PathProgress?PathProgress.track(run):run());
    }
    catch(e){MI.toast('创建失败: '+String(e.message||e),'err');return;}
    if(!r?.ok){MI.toast('创建失败: '+(r?.error||'未返回成功')+(r?.pendingPath?'；临时项已保留：'+r.pendingPath:''),'err',busyToastOpts(r,baseDir));return;}
    pushUndo({type:'create',path:r.path,projectRoot:operationRoot,after:r.after,label:'新建 '+name});
    if(r.warning)MI.toast(r.warning+'；撤销记录已保留','err');
    if(rootPath===operationRoot){
      invalidateForPaths([r.path],[baseDir]);render();App.refreshGit();
      try{if(type==='file')await Viewer.openFile(r.path);}
      catch(e){MI.toast('文件已创建并保留，但无法打开：'+String(e.message||e),'err');}
    }
    return r;
  }

  // ---------- 右键菜单 ----------
  const menu = document.getElementById('ctx-menu');

  /**
   * 右键菜单图标（2026-10-28）：统一改成内联 SVG 线条图标。
   *
   * 为什么不用 emoji：Windows 上这些 emoji 各有各的字体（彩色字形大小、基线都不一致），
   * 与菜单里其它行（全 SVG）并排时明显不齐。这里用一个 16×16、stroke=currentColor
   * 的线条风格，跟随主题色，也和应用内其它图标一致。
   */
  const CTX_ICONS = {
    grid: '<rect x="2.4" y="2.4" width="4.6" height="4.6" rx="1"/><rect x="9" y="2.4" width="4.6" height="4.6" rx="1"/><rect x="2.4" y="9" width="4.6" height="4.6" rx="1"/><rect x="9" y="9" width="4.6" height="4.6" rx="1"/>',
    run: '<path d="M5 3.4l7 4.6-7 4.6z"/>',
    shield: '<path d="M8 1.8 13.2 4v3.8c0 3.1-2.6 5.3-5.2 6.4-2.6-1.1-5.2-3.3-5.2-6.4V4z"/><path d="m5.6 8 1.6 1.6 3.4-3.4"/>',
    hide: '<path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4z"/><circle cx="8" cy="8" r="1.7"/>',
    unhide: '<path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4z"/><circle cx="8" cy="8" r="1.7"/><path d="M2.4 2.4l11.2 11.2"/>',
    file: '<path d="M9 1.8H4.6a1 1 0 0 0-1 1v10.4a1 1 0 0 0 1 1h6.8a1 1 0 0 0 1-1V5.2z"/><path d="M9 1.8v3.4h3.4"/>',
    diagram: '<rect x="2" y="2" width="5" height="4" rx=".7"/><rect x="9" y="10" width="5" height="4" rx=".7"/><path d="M4.5 6v6H9"/>',
    folder: '<path d="M1.8 4h4l1.2 1.6h7.2v6.9a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z"/>',
    copy: '<rect x="5.4" y="5.4" width="8" height="8" rx="1"/><path d="M10.6 5.4V3.2a1 1 0 0 0-1-1H3.2a1 1 0 0 0-1 1v6.4a1 1 0 0 0 1 1h2.2"/>',
    paste: '<path d="M6 2.6h4M5.2 4.2H3.6a1 1 0 0 0-1 1v8.2a1 1 0 0 0 1 1h8.8a1 1 0 0 0 1-1V5.2a1 1 0 0 0-1-1h-1.6"/><rect x="5.6" y="1.6" width="4.8" height="2.6" rx=".8"/>',
    undo: '<path d="M6 4.2H3.2v-2.8"/><path d="M3.4 4.4a5 5 0 1 1-1.2 4.6"/>',
    trash: '<path d="M2.6 4.6h10.8M5.6 4.6V2.8h4.8v1.8M4 4.6l.6 8.6h6.8l.6-8.6"/>',
    rename: '<path d="M2.4 8h1.4M4.4 4.6V11.4M11 8h2.6"/><path d="M9.6 4.6H6.2a3.4 3.4 0 0 0 0 6.8h3.4"/>',
    path: '<path d="M6.6 9.4a2.6 2.6 0 0 0 3.7 0l2.1-2.1a2.6 2.6 0 0 0-3.7-3.7l-1 1"/><path d="M9.4 6.6a2.6 2.6 0 0 0-3.7 0L3.6 8.7a2.6 2.6 0 0 0 3.7 3.7l1-1"/>',
    reveal: '<path d="M2.2 4h4.2l1.2 1.6h6.2v6.6a1 1 0 0 1-1 1H3.2a1 1 0 0 1-1-1z"/><path d="M8 7.4v3.4M6.6 8.8 8 7.4l1.4 1.4"/>',
    lock: '<rect x="3.2" y="7" width="9.6" height="6.8" rx="1.4"/><path d="M5.4 7V5a2.6 2.6 0 0 1 5.2 0v2"/>',
    terminal: '<rect x="1.8" y="2.8" width="12.4" height="10.4" rx="1.2"/><path d="M4.6 6.4 6.8 8.4l-2.2 2M8.4 10.6h3"/>',
    project: '<path d="M1.8 4h4l1.2 1.6h7.2v6.9a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z"/><path d="M8 6.6v3.2M6.4 8.2 8 9.8l1.6-1.6"/>',
    history: '<circle cx="8" cy="8" r="5.6"/><path d="M8 5v3.2l2.2 1.3"/>',
    export: '<path d="M8 1.8v7.6M5.2 6.6 8 9.4l2.8-2.8"/><path d="M2.4 10.6v2.2a1 1 0 0 0 1 1h9.2a1 1 0 0 0 1-1v-2.2"/>',
  };
  const ctxIcon = name => '<span class="ctx-item-ic">' + (CTX_ICONS[name]
    ? '<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + CTX_ICONS[name] + '</svg>'
    : '') + '</span>';

  /**
   * 选中集合 → 条目列表（含类型）。批量操作要区分目录/文件（导出、显示历史只对文件有意义），
   * 而 selectedPaths 只存路径。从可见行/目录缓存里反查，查不到的按文件处理。
   */
  function selectedItems() {
    const byPath = new Map();
    for (const r of visibleRows) byPath.set(norm(r.item.path), r.item);
    for (const dir of Object.keys(nodeCache)) {
      for (const it of (nodeCache[dir] || [])) byPath.set(norm(it.path), it);
    }
    return getSelection().map((p) => byPath.get(norm(p)) || {
      path: p, name: p.split(/[\\/]/).pop(), type: 'file',
    });
  }

  const shieldPending=new Set();
  window.myIDE?.fs?.onShieldProgress?.(state=>{if(state&&shieldPending.has(norm(state.path)))MI.toast(state.message||'绿盾处理结果尚未确认，当前文件保持锁定','err');});
  async function decryptShieldFile(item){
    const project=rootPath,target=item.path,key=norm(target);
    if(shieldPending.has(key)){MI.toast('当前文件正在等待绿盾处理，请勿重复提交','err');return;}
    shieldPending.add(key);
    try{
      const perform=async dirty=>{
        if(norm(rootPath)!==norm(project))return {ok:false,error:'项目已变化，未执行绿盾解密'};
        if(dirty?.length||(window.Viewer?.openTabs||[]).some(t=>norm(t.path)===key&&(t.dirty||t.formatBusy)))return {ok:false,error:'文件有未保存的修改，请先保存或另存后再解密'};
        MI.toast('等待绿盾解密确认；只处理当前文件','ok');
        return await window.myIDE.fs.decryptShield(project,target);
      };
      const result=window.Viewer?.withCopyChange?await Viewer.withCopyChange([target],[target],perform,'绿盾解密'):await perform([]);
      if(result?.code==='CANCELLED'||result?.errorCode==='CANCELLED')return;
      if(result?.changedPaths?.length&&norm(rootPath)===norm(project)){invalidateAll();await render();window.App?.refreshGit?.();}
      if(!result?.ok){MI.toast(result?.error||result?.message||'绿盾工具未确认完成，请核对文件状态','err');return;}
      MI.toast(result.message||'绿盾工具已完成，请以绿盾客户端状态为准','ok');
    }catch(error){MI.toast('绿盾解密未完成：'+String(error.message||error),'err');}
    finally{shieldPending.delete(key);}
  }

  function showCtxMenu(x, y, item) {
    menu.innerHTML = '';
    const multi = selectedPaths.size > 1;
    // 多选时作用对象是整组，单选时就是右键那一项。
    // （右键已保证：右键项不在选中集里 → 先重置为单选，见 rowEl 的 contextmenu）
    const targets = multi ? selectedItems() : [item];
    const n = targets.length;
    const files = targets.filter((t) => t.type === 'file');
    const mk = (label, fn, danger, icon) => {
      const d = document.createElement('div');
      // 复用全局 .ctx-item.with-icon + .ctx-item-ic 规范（styles.css 已定义），
      // 不再自己造一套 class，否则两边对齐规则会打架。
      d.className = 'ctx-item with-icon' + (danger ? ' danger' : '');
      d.innerHTML = ctxIcon(icon) + '<span class="ctx-label"></span>';
      d.querySelector('.ctx-label').textContent = label;
      d.onclick = () => { hideCtxMenu(); fn(); };
      menu.appendChild(d);
    };
    // 分组（2026-10-28 用户要求）：原来 15 项平铺成一长条，扫读要一行行找。
    // 按语义分成 5 组：执行类 → 新建 → 剪贴板/操作 → 定位/打开 → 破坏性操作。
    // 分隔线只在「前后都有内容」时插入，避免条件性菜单项缺失时出现双线或首尾线。
    let sepOpen = false;      // 自上一条分隔线以来是否已插入过菜单项
    const sep = () => {
      // 没有前置内容（开头）或刚插过线，都不再插，防止首线 / 双线
      if (!sepOpen) return;
      const d = document.createElement('div');
      d.className = 'ctx-sep';
      menu.appendChild(d);
      sepOpen = false;
    };

    // 顺序按使用频率：运行/隐藏 → 新建 → 复制粘贴 → 重命名 → 定位 → 删除
    // 「打开」已去掉（单击即打开，菜单项无意义）
    //
    // 多选支持（2026-10-30 用户：「这里没有多选隐藏，你看下所有操作 尽量都支持多选」）：
    // 原来只有复制/回收站/复制路径/删除认多选，其余一律 `!multi` 直接不显示 ——
    // 选中 5 个文件想一起隐藏或一起看历史，菜单里根本没有入口。
    // 现在除「天然只能作用于单个目标」的项（新建/粘贴/重命名/作为项目打开，
    // 它们都需要一个明确的落点）之外，全部对整组生效，并在标签上标出项数。
    const cnt = multi ? '（' + n + ' 项）' : '';
    if (!multi && item.type === 'dir' && window.Viewer?.openDir) {
      mk('以网格视图打开', () => window.Viewer.openDir(item.path), false, 'grid');
      sepOpen = true;
    }
    const runnable = targets.filter((t) => t.type === 'file' && canRun(t.name));
    if (runnable.length) {
      mk(multi ? '运行' + cnt : '运行', () => {
        if (!multi) { runItem(item); return; }
        for (const t of runnable) runItem(t);
        if (runnable.length < n) MI.toast('已运行 ' + runnable.length + ' 个可执行文件，' + (n - runnable.length) + ' 项不是可运行类型', 'ok');
      }, false, 'run');
      sepOpen = true;
    }
    if(!multi&&item.type==='file'&&!/^remote:\/\//i.test(item.path)&&window.myIDE?.fs?.decryptShield){
      mk('绿盾解密',()=>decryptShieldFile(item),false,'shield');sepOpen=true;
    }
    // 隐藏 / 取消隐藏：按「是否全部已隐藏」决定显示哪一项。
    // 混合状态给「隐藏」（把没隐藏的补上），这比按主选中项的单一状态判断更符合直觉。
    {
      const allHidden = targets.every((t) => hiddenSet.has(norm(t.path)));
      if (allHidden) {
        mk('取消隐藏' + cnt, () => unhideItems(targets.map((t) => t.path)), false, 'unhide');
      } else {
        mk('隐藏（仅本应用）' + cnt, () => hideItems(targets.map((t) => t.path)), false, 'hide');
      }
      sepOpen = true;
    }

    sep();   // ① 执行/可见性 ｜ 新建
    mk('新建文件', () => createItem(item, 'file'), false, 'file');
    mk('新建 draw.io 图表', () => createItem(item, 'drawio'), false, 'diagram');
    mk('新建文件夹', () => createItem(item, 'dir'), false, 'folder');
    sepOpen = true;

    sep();   // ② 新建 ｜ 剪贴板与文件操作
    mk('复制文件' + cnt, () => copySelected(), false, 'copy');
    mk('粘贴到此处', () => pasteTo(item.type === 'dir' ? item.path : item.path.replace(/[\\/][^\\/]+$/, '')), false, 'paste');
    mk('恢复文件操作', () => showCopyRecovery(), false, 'undo');
    mk('移到系统回收站' + cnt, () => trashItems(multi ? getSelection() : [item.path]), false, 'trash');
    if (!multi) mk('重命名', () => renameItem(item), false, 'rename');
    sepOpen = true;

    sep();   // ③ 文件操作 ｜ 定位与打开
    mk('复制完整路径' + cnt, async () => {
      const ok = multi ? await copyPath(getSelection().join('\n')) : await copyPath(item.path);
      if (ok) flashPathCopied(rowElOf(item.path)?.querySelector('.path-copy'), multi ? selectedPaths.size : 1);
    }, false, 'path');
    mk('在资源管理器中显示' + cnt, () => {
      if (!multi) { window.myIDE.shell.showInFolder(item.path); return; }
      // 一次开一堆资源管理器窗口是灾难：按**所在目录**去重，每个目录只开一个窗口，
      // 选中该目录里的第一个目标；封顶 8 个，超出的明确告知。
      // （目录项按它自己的父目录分组 —— showItemInFolder 的语义是「在父目录里选中它」）
      const groups = new Map();
      for (const t of targets) {
        const dir = t.path.replace(/[\\/][^\\/]+$/, '');
        if (!groups.has(dir)) groups.set(dir, t.path);
      }
      const list = [...groups.values()].slice(0, 8);
      for (const p of list) window.myIDE.shell.showInFolder(p);
      if (groups.size > list.length) MI.toast('已打开 ' + list.length + ' 个目录，其余 ' + (groups.size - list.length) + ' 个未打开', 'err');
    }, false, 'reveal');
    if (!multi && !/^remote:\/\//i.test(item.path) && window.FileLocks && window.myIDE?.fs?.checkLocks) {
      mk('查看文件占用', () => FileLocks.open(item.path), false, 'lock');
    }
    // 命令行打开：目录用自身，文件用所在目录
    mk('在命令行中打开' + cnt, () => {
      const dirs = [...new Set(targets.map((t) => (t.type === 'dir' ? t.path : t.path.replace(/[\\/][^\\/]+$/, ''))))];
      const open = multi ? dirs.slice(0, 8) : dirs;
      for (const dir of open) {
        window.myIDE.shell.openTerminal(dir).then((r) => {
          if (r && r.error) MI.toast(r.error, 'err');
        });
      }
      if (dirs.length > open.length) MI.toast('已打开 ' + open.length + ' 个终端，其余 ' + (dirs.length - open.length) + ' 个未打开', 'err');
    }, false, 'terminal');
    if (item.type === 'dir' && !multi) mk('作为项目打开', () => { if (window.App) App.openProject(item.path); }, false, 'project');
    // Git 文件历史（PyCharm 式：日志窗口过滤到该文件；多选时过滤到整组文件）
    if (files.length && window.GitLog && GitLog.showFileHistory) {
      mk('显示历史' + cnt, () => GitLog.showFileHistory(files.length === 1 ? files[0].path : files.map((f) => f.path)), false, 'history');
    }
    // 导出为 HTML：文件树右键是最自然的入口（用户就是在这里找的，之前只加在
    // 标签页右键上，等于给了个他看不见的地方）。
    // 不要求先打开文件 —— 直接读盘拿内容，「项目树里右键一个 md 就能导」才成立。
    // 多选：只挑 md，导出到各自源目录（nextToSource）—— 否则 N 个文件要弹 N 次保存框。
    const mdFiles = targets.filter((t) => t.type === 'file' && /\.(md|markdown)$/i.test(t.name || t.path));
    if (mdFiles.length && window.MdExport) {
      mk('导出为 HTML' + (multi ? cnt : ''), async () => {
        for (const f of mdFiles) {
          try {
            const read = await window.myIDE.fs.readFile(f.path);
            if (read?.error) throw Error(read.error);
            await MdExport.exportTab({
              path: f.path,
              name: f.name || f.path.split(/[\\/]/).pop(),
              content: read.content ?? '',
            }, multi ? { nextToSource: true } : {});
          } catch (error) {
            MI.toast('导出 ' + (f.name || f.path) + ' 失败：' + ((error && error.message) || error), 'err');
          }
        }
      }, false, 'export');
    }
    // 文件：以所在文件夹为项目根打开；文件就在当前项目根下时无意义，不显示
    if (item.type === 'file' && !multi) {
      const pdir = item.path.replace(/[\\/][^\\/]+$/, '');
      if (pdir && pdir !== MI.activeRoot) mk('作为项目打开（所在文件夹）', () => { if (window.App) App.openProject(pdir); }, false, 'project');
    }
    sepOpen = true;

    sep();   // ④ 定位与打开 ｜ 删除
    mk('删除' + cnt, () => {
      if (multi) removeItems(getSelection());
      else removeItem(item);
    }, true, 'trash');
    menu.classList.remove('hidden');
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    menu.style.left = Math.min(x, window.innerWidth - mw - 8) + 'px';
    menu.style.top = Math.min(y, window.innerHeight - mh - 8) + 'px';
  }

  // ---------- 应用内隐藏 ----------
  // 批量版（2026-10-30）：一次写一次 localStorage、一次重渲染 ——
  // 逐项调 hideItem 会把整棵树重画 N 遍，选 50 个文件就卡成幻灯片。
  function hideItems(paths) {
    const list = (paths || []).map(norm).filter(Boolean);
    if (!list.length) return;
    for (const p of list) hiddenSet.add(p);
    saveHidden();
    invalidateAll();
    render();
  }
  function unhideItems(paths) {
    const list = (paths || []).map(norm).filter(Boolean);
    if (!list.length) return;
    for (const p of list) hiddenSet.delete(p);
    saveHidden();
    invalidateAll();
    render();
  }
  function hideItem(item) {
    hideItems([item.path]);
  }
  function unhideItem(item) {
    unhideItems([item.path]);
  }
  function cycleHideMode() {
    setHideMode(hideMode === 'normal' ? 'hidden' : hideMode === 'hidden' ? 'all' : 'normal');
  }
  function setHideMode(mode) {
    if (mode === hideMode) return;
    hideMode = mode;
    applyHideModeBtn();
    invalidateAll();
    render();
  }
  const IC_HIDE_OFF = '<path d="M2.5 2.5l11 11M6.3 4.3A6.4 6.4 0 0 1 8 4c3.9 0 6.2 4 6.2 4a11 11 0 0 1-2.1 2.5M9.7 11.7A6.4 6.4 0 0 1 8 12c-3.9 0-6.2-4-6.2-4a11 11 0 0 1 2.2-2.6"/>';
  const IC_HIDE_ON = '<path d="M1.8 8s2.3-4 6.2-4 6.2 4 6.2 4-2.3 4-6.2 4-6.2-4-6.2-4z"/><circle cx="8" cy="8" r="1.8"/>';
  function applyHideModeBtn() {
    const btn = document.getElementById('tree-hide-mode');
    if (!btn) return;
    const shortLabel = { normal: '隐藏项', hidden: '仅隐藏', all: '含隐藏' }[hideMode];
    const fullLabel = { normal: '不显示隐藏项', hidden: '仅显示隐藏项', all: '包含隐藏项' }[hideMode];
    const span = btn.querySelector('span');
    if (span) span.textContent = shortLabel;
    const svg = btn.querySelector('svg.ic');
    if (svg) svg.innerHTML = hideMode === 'normal' ? IC_HIDE_OFF : IC_HIDE_ON;
    btn.title = '隐藏项：' + fullLabel;
    btn.classList.toggle('active', hideMode !== 'normal');
    for (const option of document.querySelectorAll('#tree-hide-menu button')) {
      option.setAttribute('aria-pressed', String(option.dataset.hideMode === hideMode));
    }
    syncTreeFilterToggle();
  }
  function hideCtxMenu() { menu.classList.add('hidden'); }
  document.addEventListener('click', (e) => { if (!menu.contains(e.target)) hideCtxMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideCtxMenu(); });

  async function renameItem(item, suppliedName) {
    const operationRoot=rootPath;
    let name = suppliedName ?? await Modal.prompt('重命名', '新名称：', item.name, { splitExtension: item.type === 'file' });
    if (suppliedName == null && typeof name === 'string') name = name.trim();
    if (!name || name === item.name) return;
    if(rootPath!==operationRoot){MI.toast('项目已切换，重命名未执行', 'err');return;}
    const targetRange=item.path.replace(/[\\/][^\\/]+$/, '')+'/'+name;
    // 大目录重命名要遍历全部条目做 stat 清单（5000 项原来要 20 秒），期间必须有反馈，
    // 否则用户以为没点上会重复提交。浮层复用删除那套（path-progress.js）。
    markBusy(item.path, true);
    let r;
    try {
      const run=()=>performPathChange(item.path,targetRange,(condition)=>window.myIDE.fs.rename(item.path,name,condition),undefined,{fast:true});
      r=await (window.PathProgress?PathProgress.track(run):run());
    } finally { markBusy(item.path, false); }
    if (r.ok) {
      if(!r.noop)pushUndo({ type: 'rename', oldPath: item.path, newPath: r.path, after:r.after, oldName: item.name, label: item.name + ' 的重命名' });
      invalidateForPaths([item.path, r.path]); render(); App.refreshGit();
    }
    else {
      MI.toast('重命名失败: ' + r.error, 'err', busyToastOpts(r, item.path));
    }
    return r;
  }
  /**
   * 把某个路径标成「正在处理」的视觉态（半透明、不响应点击）。
   *
   * 为什么需要：重命名/移动都是异步的，结果回来前界面毫无变化。文件多时要好几秒，
   * 用户会以为没点上而重复触发（实测重复删除就是这么来的）。
   * 这里只做瞬时提示，不参与业务判断；render() 重建 DOM 后自然丢失，正好收尾。
   */
  function markBusy(targetPath, busy) {
    if (!targetPath) return;
    for (const node of document.querySelectorAll('[data-path]')) {
      if (node.dataset.path !== targetPath) continue;
      node.classList.toggle('busy', !!busy);
      if (busy) node.setAttribute('aria-busy', 'true');
      else node.removeAttribute('aria-busy');
    }
  }

  async function removeItem(item) {
    return removeItems([item.path]);
  }

  // 父子选择归并为一条持久记录，撤销来源必须在首个公共对象删除之前全部保全。
  async function removeItems(paths,systemTrash=false,approved=false) {
    if(!rootPath||!paths.length)return;
    const operationRoot=rootPath;
    const stillHere=()=>rootPath===operationRoot;
    const uniquePaths=[...new Map(paths.map(p=>[norm(p),p])).values()];
    const displayTargets=uniquePaths.filter((p,_i,all)=>!all.some(other=>other!==p&&DocumentPaths.contains(other,p)));
    const isDirPath=(p)=>{
      const np=norm(p);
      const row=visibleRows.find((r)=>norm(r.item.path)===np);
      if(row)return row.item.type==='dir';
      const parent=p.replace(/[\\/][^\\/]+$/,'');
      const list=nodeCache[parent];
      if(Array.isArray(list)){
        const hit=list.find((it)=>norm(it.path)===np);
        if(hit)return hit.type==='dir';
      }
      return false;
    };
    const total=displayTargets.length;
    const targetChips=displayTargets.slice(0,5).map((p)=>{
      const base=p.split(/[\\/]/).pop();
      const isDir=isDirPath(p);
      return {name:isDir?base+'/':base,title:p,isDir};
    });
    const singleDir=total===1&&targetChips[0]?.isDir;
    const hasDirty=!!window.Viewer?.openTabs?.some(t=>t.dirty&&displayTargets.some(p=>DocumentPaths.contains(p,t.path)));
    const confirmTitle=systemTrash
      ?(total===1?'移到系统回收站？':`将 ${total} 个项目移到回收站？`)
      :(total===1?(singleDir?'删除此目录？':'删除此文件？'):`删除 ${total} 个项目？`);
    const confirmSub=systemTrash
      ?'跳过应用内备份，直接移入系统回收站'
      :(total===1?(singleDir?'目录及其内容将从项目移除':'文件将从项目目录移除'):'以下文件与目录将从工作区移除');
    const warnParts=[];
    if(hasDirty)warnParts.push('所选文件在编辑器中仍有未保存的修改；删除仅移除磁盘文件，当前编辑内容会留在标签页，建议先另存副本。');
    if(systemTrash)warnParts.push('移入系统回收站后无法通过本应用 Ctrl+Z 撤销，需前往系统回收站手动还原。');
    const confirmHint=systemTrash
      ?''
      :(hasDirty?'删除前自动备份磁盘原文件，可按 Ctrl+Z 撤回':'删除前自动备份，可按 Ctrl+Z 或在「恢复文件操作」中撤回');
    const okText=systemTrash
      ?'移到回收站'
      :(hasDirty?'仍然删除':(total===1?'删除':`删除 ${total} 项`));
    // 先即时弹出确认框（0ms 无等待），确认后再进入备份/删除，避免点完「删除」干等目录扫描和整份备份才见到弹窗。
    if(!approved){
      window.PathProgress?.hide?.(0);
      if(!await Modal.confirm(confirmTitle,'',{
        tone:systemTrash?'warn':'danger',
        icon:'trash',
        subtitle:confirmSub,
        targets:targetChips,
        moreCount:Math.max(0,total-targetChips.length),
        warn:warnParts.join(' '),
        hint:confirmHint,
        okText,
        danger:true,
      }))return {cancelled:true};
    }
    if(!stillHere())return {error:'项目已切换，删除未执行',errorCode:'PROJECT_CHANGED'};
    const setTargetsBusy=busy=>{for(const p of displayTargets)markBusy(p,busy);};
    setTargetsBusy(true);
    // 确认后立即反馈进度胶囊，不等 Worker 启动或首个主进程 IPC 才出现反馈。
    window.PathProgress?.show?.({label:systemTrash?'移到回收站':'删除',phase:systemTrash?'trash':'scanning',done:0,total:0});
    const perform=async()=>{
      if(!stillHere())return {error:'项目已切换，删除未执行',errorCode:'PROJECT_CHANGED'};
      let prepared;
      // 目标在磁盘上已经不存在（例如对同一条路径重复删除）：删除是幂等操作，
      // 主进程会直接回 ok + changedPaths。这里立刻当作已完成返回，
      // 不建恢复记录、也不去 commit 一个不存在的 operationId（2026-11-05 实测的报错来源）。
      const settled=result=>result?.ok&&!result.targets?.length;
      if(!systemTrash){
        prepared=await window.myIDE.fs.deletePrepare(operationRoot,paths);
        if(!stillHere())return {error:'项目已切换，删除未执行；恢复记录已保留',errorCode:'PROJECT_CHANGED'};
        if(settled(prepared))return {...prepared,kind:'delete',targets:[],changedPaths:prepared.changedPaths||paths};
        if(!prepared?.ok){
          window.PathProgress?.hide?.(0);
          if(!await Modal.confirm('备份未成功，是否改用回收站？','',{
            tone:'warn',
            icon:'warn',
            subtitle:prepared?.error||'未能创建应用内恢复备份，原文件仍安全保留',
            warn:'改用系统回收站后无法通过本应用 Ctrl+Z 撤销，需前往系统回收站手动还原。',
            okText:'改用回收站',
            danger:true,
          }))return prepared;
          systemTrash=true;
          window.PathProgress?.show?.({label:'移到回收站',phase:'scanning',done:0,total:0});
        }
      }
      if(!stillHere())return {error:'项目已切换，删除未执行',errorCode:'PROJECT_CHANGED'};
      if(systemTrash)prepared=await window.myIDE.fs.trashPlan(operationRoot,paths);
      if(settled(prepared))return {...prepared,kind:systemTrash?'trash':'delete',targets:[],changedPaths:prepared.changedPaths||paths};
      if(!prepared?.ok)return prepared;
      if(!stillHere())return {error:'项目已切换，删除未执行',errorCode:'PROJECT_CHANGED'};
      const result=systemTrash?await window.myIDE.fs.trashCommit(operationRoot,prepared):await window.myIDE.fs.deleteCommit(operationRoot,prepared.operationId);
      return {...result,kind:systemTrash?'trash':'delete',operationId:systemTrash?undefined:prepared.operationId,targets:prepared.targets};
    };
    // 大目录删除要持续备份与逐项删，进度浮层由主进程 fs:path-progress 驱动；
    // 这里只负责「操作结束一定收起并解除忙碌态」，否则失败/取消时浮层会永久挂在右下角。
    const runOperation=()=>window.Viewer?.withCopyChange?Viewer.withCopyChange([],paths,perform,'删除'):perform();
    let r;
    try{r=await (window.PathProgress?PathProgress.track(runOperation):runOperation());}
    finally{setTargetsBusy(false);}
    if(r?.operationId&&r.published)pushUndo({type:'delete',kind:'delete',operationId:r.operationId,targets:r.targets,projectRoot:operationRoot,label:'删除 '+r.targets.length+' 项'});
    if(r?.changedPaths?.length&&rootPath===operationRoot){invalidateForPaths(r.changedPaths);render();App.refreshGit();}
    if(r?.cancelled)return r;
    if(!r?.ok){
      const lockTarget = paths.find((p) => !/^remote:\/\//i.test(p));
      const busyOpts = lockTarget && window.FileLocks?.isBusyError?.(r)
        ? { actionLabel: '查看谁在占用', onAction: () => FileLocks.open(lockTarget) }
        : undefined;
      MI.toast('删除未完成: '+(r?.error||'未返回成功')+(r?.kind==='trash'?'；请核对系统回收站与原路径':'；恢复记录已保留，可从「恢复文件操作」核对'),'err',busyOpts);
      return r;
    }
    return r;
  }
  const trashItems=paths=>removeItems(paths,true);

  // Shift+F6 没在树里选中东西时，退回当前打开的本地文件；远程虚拟路径不可重命名。
  function currentFileItem() {
    const tab = window.Viewer?.activeTab;
    if (!tab?.path || /^remote:\/\//i.test(tab.path) || !rootPath) return null;
    if (!DocumentPaths.contains(rootPath, tab.path)) return null;
    return { path: tab.path, name: tab.path.split(/[\\/]/).pop(), type: 'file' };
  }
  function fileIcon(name) {
    const ext = name.split('.').pop().toLowerCase();
    if (['md', 'markdown'].includes(ext)) return '📝';
    if (['html', 'htm'].includes(ext)) return '🌐';
    if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico'].includes(ext)) return '🖼';
    if (['mp4', 'webm', 'ogv', 'm4v', 'mkv', 'mov', 'avi', 'wmv', 'flv'].includes(ext)) return '🎬';
    if (['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus', 'wma'].includes(ext)) return '🎵';
    if (['js', 'ts', 'json', 'css', 'py', 'java', 'c', 'cpp', 'go', 'rs'].includes(ext)) return '📄';
    if (['csv', 'xlsx', 'xls'].includes(ext)) return '📊';
    if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return '🗜';
    return '📄';
  }

  // ---------- 外部文件变化实时同步（主进程 fs.watch → 失效缓存 + 防抖重渲染）----------
  let fsRenderTimer = null;
  if (window.myIDE && window.myIDE.fs.onChanged) {
    window.myIDE.fs.onChanged((info) => {
      if (!rootPath || !info || !info.root) return;
      if (norm(info.root) !== norm(rootPath)) return; // 非当前项目
      if (Array.isArray(info.dirs) && info.dirs.length) invalidateDirs(info.dirs);
      else invalidateAll();
      clearTimeout(fsRenderTimer);
      fsRenderTimer = setTimeout(() => {
        render();
        if (window.QuickOpen) QuickOpen.invalidate();
      }, 120);
      // 外部变化同样触发 Git 状态刷新：否则树用旧状态重渲染，着色停留在过期值（refreshGit 自带防抖）
      if (window.App) App.refreshGit();
    });
  }
  // 点击树空白处清空多选
  el.addEventListener('click', (e) => {
    if (e.target === el && selectedPaths.size > 1) {
      selectedPaths.clear();
      if (selectedPath) selectedPaths.add(norm(selectedPath));
      applySelection();
    }
  });

  // ---------- 键盘导航（↑↓ 移动选中，← 收起/到父级，→ 展开/进子级，Enter 打开/切换） ----------
  function rowElOf(path) {
    for (const r of el.querySelectorAll('.tree-row')) {
      if (r.dataset.path === path) return r;
    }
    return null;
  }
  function scrollRowIntoView(path) {
    const rowEl = rowElOf(path);
    if (rowEl) { rowEl.scrollIntoView?.({ block: 'nearest' }); return; }
    if (visibleRows.length <= VIRTUAL_THRESHOLD) return;
    const index = visibleRows.findIndex(row => row.item.path === path);
    if (index >= 0) el.scrollTop = index * rowH();
  }
  function moveSelection(delta) {
    if (!visibleRows.length) return;
    let idx = visibleRows.findIndex((r) => norm(r.item.path) === norm(selectedPath));
    idx = idx < 0 ? 0 : Math.min(visibleRows.length - 1, Math.max(0, idx + delta));
    const item = visibleRows[idx].item;
    select(item.path, item.type);
    scrollRowIntoView(item.path);
  }
  async function keyNav(key) {
    if (!rootPath) return;
    if (key === 'ArrowUp') { moveSelection(-1); return; }
    if (key === 'ArrowDown') { moveSelection(1); return; }
    const cur = visibleRows.find((r) => norm(r.item.path) === norm(selectedPath));
    if (!cur) return;
    const item = cur.item;
    if (key === 'ArrowRight') {
      if (item.type === 'dir' && !expanded.has(item.path)) { await toggleDir(item); return; }
      if (item.type === 'dir') moveSelection(1); // 已展开 → 进第一个子项
      return;
    }
    if (key === 'ArrowLeft') {
      if (item.type === 'dir' && expanded.has(item.path)) { await toggleDir(item); return; }
      // 跳到父级目录
      const sep = item.path.includes('\\') ? '\\' : '/';
      const parent = item.path.split(/[\\/]/).slice(0, -1).join(sep);
      const parentRow = visibleRows.find((r) => norm(r.item.path) === norm(parent) && r.item.type === 'dir');
      if (parentRow) { select(parentRow.item.path, 'dir'); scrollRowIntoView(parentRow.item.path); }
      return;
    }
    if (key === 'Enter') {
      if (item.type === 'dir') toggleDir(item);
      else Viewer.openFile(item.path).then(() => setTimeout(() => {
        if (window.Viewer?.activeTab?.diagramView?.focusEditor) return;
        const row = rowElOf(item.path);
        if (row) row.focus();
      }, 0));
    }
  }
  // 无输入焦点时接管方向键（输入框 / CM6 编辑器内不干扰）
  document.addEventListener('keydown', (e) => {
    if (isOpenView() || e.defaultPrevented || e.isComposing || e.target?.closest?.('#tree-head button, #panel-project > .panel-title button')) return;
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Delete'].includes(e.key)) return;
    // 有弹窗打开（设置 / 确认框等）时方向键归弹窗，目录树不接管
    if (window.Modal && Modal.stack.length) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (t?.closest?.('.cm-editor,.diagram-canvas-panel')) return;
    // 侧栏收起或项目面板隐藏时导航无意义
    if (document.body.classList.contains('sidebar-collapsed')) return;
    const panel = document.getElementById('panel-project');
    if (!panel || panel.classList.contains('hidden')) return;
    if (e.key === 'Enter') {
      // Enter 只在已有树选中时生效（避免劫持全局 Enter）
      if (!selectedPath) return;
    }
    // 打开文档也会高亮树节点，只有键盘焦点在树中时 Delete 才属于文件操作。
    if (e.key === 'Delete') {
      if (!selectedPath || !el.contains(t)) return;
      e.preventDefault();
      if (selectedPaths.size > 1) removeItems(getSelection());
      else removeItem({ path: selectedPath, name: selectedPath.split(/[\\/]/).pop(), type: selectedType || 'file' });
      return;
    }
    e.preventDefault();
    keyNav(e.key);
  });

  function updateTreeActions() {
    const sort = document.getElementById('tree-sort');
    if (sort) sort.disabled = isOpenView();
    for (const id of ['tree-collapse', 'tree-expand']) {
      const button = document.getElementById(id);
      if (button) button.disabled = isOpenView() || Boolean(searchState);
    }
  }

  function updateTreeSearch(immediate = false) {
    const q = document.getElementById('tree-search')?.value.trim();
    syncTreeSearchClear();
    clearTimeout(searchDeb);
    searchIdx = 0;
    searchState = !isOpenView() && q && rootPath ? { q, root: rootPath, files: null, limit: 200, loading: false, error: '' } : null;
    updateTreeActions();
    if (!searchState) {
      if (!searchComposing) render();
      return;
    }
    if (immediate && !searchComposing) return renderSearch();
    searchNotice(searchComposing ? '正在输入，完成中文组合后检索文件名/相对路径。' : '等待检索当前项目：' + rootPath);
    if (!searchComposing) searchDeb = setTimeout(renderSearch, 160);
  }

  // ---------- 项目面板顶部控件 ----------
  (function bindHead() {
    const searchInput = document.getElementById('tree-search');
    const searchClear = document.getElementById('tree-search-clear');
    if (searchClear && searchInput) {
      syncTreeSearchClear();
      searchClear.onclick = (e) => {
        e.stopPropagation();
        endSearch();
        searchInput.focus();
      };
    }
    if (searchInput) {
      searchInput.addEventListener('input', () => updateTreeSearch());
      searchInput.addEventListener('compositionstart', () => { searchComposing = true; clearTimeout(searchDeb); });
      searchInput.addEventListener('compositionend', () => { searchComposing = false; updateTreeSearch(); });
      searchInput.addEventListener('keydown', (e) => {
        if (searchComposing || e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Escape') { e.preventDefault(); endSearch(); searchInput.blur(); return; }
        if (isOpenView()) {
          const first = el.querySelector('.tree-open-file');
          if (e.key === 'Enter' && first) { e.preventDefault(); first.click(); }
          if (e.key === 'ArrowDown' && first) { e.preventDefault(); first.focus(); }
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          if (!searchState || !searchUsable(searchState)) return;
          // 打开当前高亮的搜索结果
          const selEl = el.querySelector('.tree-search-row.selected');
          if (selEl && selEl.dataset.path) { endSearch(); Viewer.openFile(selEl.dataset.path); }
          return;
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (!searchState || !searchUsable(searchState)) return;
          const rows = [...el.querySelectorAll('.tree-search-row')];
          if (!rows.length) return;
          const cur = rows.findIndex((r) => r.classList.contains('selected'));
          let next = e.key === 'ArrowDown' ? cur + 1 : cur - 1;
          next = Math.min(rows.length - 1, Math.max(0, next));
          if (cur >= 0) rows[cur].classList.remove('selected');
          rows[next].classList.add('selected');
          searchIdx = next;
          searchState.selectedPath = rows[next].dataset.path;
          try { rows[next].scrollIntoView({ block: 'nearest' }); } catch {}
        }
      });
    }
    for (const button of document.querySelectorAll('[data-tree-view]')) {
      button.onclick = () => setFileView(button.dataset.treeView);
    }
    const filterToggle = document.getElementById('tree-filter-toggle');
    if (filterToggle) {
      filterToggle.onclick = () => {
        viewbarManualOpen = !document.getElementById('tree-head')?.classList.contains('viewbar-open');
        syncTreeFilterToggle();
      };
    }
    applyFileView();
    const hm = document.getElementById('tree-hide-mode');
    const hideMenu = document.getElementById('tree-hide-menu');
    if (hm && hideMenu) {
      const control = hm.parentElement;
      const showHideMenu = (show) => {
        hideMenu.hidden = !show;
        hm.setAttribute('aria-expanded', String(show));
      };
      applyHideModeBtn();
      hm.onclick = () => {
        showHideMenu(hideMenu.hidden);
        if (!hideMenu.hidden) hideMenu.querySelector('[aria-pressed="true"]').focus();
      };
      for (const option of hideMenu.querySelectorAll('button')) {
        option.onclick = () => {
          setHideMode(option.dataset.hideMode);
          showHideMenu(false);
          hm.focus();
        };
      }
      document.addEventListener('click', (e) => {
        if (!hideMenu.hidden && !control.contains(e.target)) showHideMenu(false);
      }, true);
      control.addEventListener('focusout', (e) => {
        if (!hideMenu.hidden && e.relatedTarget && !control.contains(e.relatedTarget)) showHideMenu(false);
      });
      control.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || hideMenu.hidden) return;
        e.preventDefault();
        e.stopPropagation();
        showHideMenu(false);
        hm.focus();
      });
    }
    // 排序菜单（复用全局 ctx-menu popover；当前模式标 ●）
    const sb = document.getElementById('tree-sort');
    if (sb) {
      sortBtnEl = sb;
      applySortBtn();
      sb.onclick = (e) => {
        e.stopPropagation();
        const menu = document.getElementById('ctx-menu');
        menu.innerHTML = '';
        Object.keys(SORT_LABELS).forEach((k) => {
          const d = document.createElement('div');
          d.className = 'ctx-item' + (k === sortMode ? ' sel' : '');
          d.textContent = (k === sortMode ? '● ' : '') + SORT_LABELS[k];
          d.onclick = () => {
            menu.classList.add('hidden');
            if (k === sortMode) return;
            Tree.setSortMode(k);
          };
          menu.appendChild(d);
        });
        menu.classList.remove('hidden');
        const r = sb.getBoundingClientRect();
        menu.style.left = Math.min(r.left, window.innerWidth - 230) + 'px';
        menu.style.top = Math.min(r.bottom + 2, window.innerHeight - 200) + 'px';
      };
    }
  })();

  async function aiControl(args) {
    const fail=(errorCode,error)=>({ok:false,errorCode,error});
    const relative=value=>{if(typeof value!=='string'||!value||/^[\\/]|^[A-Za-z]:/.test(value)||value.replace(/\\/g,'/').split('/').some(p=>p==='..'||!p||p!=='.'&&/[. ]$/.test(p)))throw Error('需要项目内相对路径');return rootPath+'/'+value.replace(/\\/g,'/');};
    if(!rootPath)return fail('PROJECT_REQUIRED','未打开项目');
    const target=relative(args.path||'.');
    if(args.operation==='create') {if(!args.name||!args.type)return fail('INVALID_TOOL_ARGS','缺少名称或类型');return await createItem({path:target,type:'dir'},args.type,args.name)||fail('CREATE_FAILED','创建未完成，原内容已保留');}
    if(args.operation==='rename') {if(!args.name)return fail('INVALID_TOOL_ARGS','缺少新名称');return await renameItem({path:target,name:target.split('/').pop()},args.name)||fail('RENAME_FAILED','重命名未完成');}
    if(args.operation==='move') {const directory=relative(args.destination),next=directory+'/'+target.split('/').pop();
      // AI 触发的移动同样要有浮层：用户看不到进度就不知道 AI 在干什么。
      const run=()=>performPathChange(target,next,condition=>myIDE.fs.move(target,directory,condition),undefined,{fast:true});
      const r=await (window.PathProgress?PathProgress.track(run):run());
      if(r?.ok){if(!r.noop)pushUndo({type:'move',oldPath:target,newPath:r.path,after:r.after,label:'AI移动'});invalidateAll();await render();App.refreshGit();}return r;}
    if(args.operation==='delete')return removeItems([target],false,true);
    if(args.operation==='copy') {const directory=relative(args.destination),operationRoot=rootPath,targets=[directory+'/'+target.split('/').pop()];
      const perform=async dirty=>{if(dirty?.length)return fail('UNSAVED_CHANGES','相关标签有未保存内容，已保留');const prepared=await myIDE.fs.copyPrepare(operationRoot,[target],directory);if(!prepared?.ok)return prepared;if(prepared.conflicts?.length){if(prepared.operationId)await myIDE.fs.copyClear?.(operationRoot,prepared.operationId).catch(()=>{});return {...fail('COPY_CONFLICT','目标已存在，未覆盖'),conflicts:prepared.conflicts};}if(rootPath!==operationRoot)return fail('PROJECT_CHANGED','项目已切换');return {...await myIDE.fs.copyCommit(operationRoot,prepared.operationId,false),operationId:prepared.operationId,targets:prepared.targets};};
      const r=await Viewer.withCopyChange([target],targets,perform);if(r?.published)pushUndo({type:'copy',operationId:r.operationId,projectRoot:operationRoot,targets:r.targets,label:'AI复制'});if(r?.changedPaths?.length){invalidateAll();await render();App.refreshGit();}return r;
    }
    return fail('INVALID_TOOL_ARGS','未知文件树操作');
  }

  return {
    setRoot, render, select, collapseAll, expandAll, setGitStatus, aiControl, syncOpenFiles,
    /**
     * 在当前选中项处新建文件/文件夹（供 Alt+Enter 调用，2026-10-28）。
     * 目标位置规则与右键菜单一致：
     *   · 选中目录 → 建在它里面；选中文件 → 建在它所在目录；未选/多选 → 建在项目根
     * 复用 createItem，不复制创建逻辑（否则撤销栈与路径校验会不一致）。
     */
    createItemAt: type => {
      if (!rootPath) { MI.toast('请先打开一个项目', 'err'); return; }
      const picked = getSelection();
      let anchor;
      if (picked.length === 1) {
        const target = norm(picked[0]);
        let found = null;
        for (const dir of Object.keys(nodeCache)) {
          found = (nodeCache[dir] || []).find(it => norm(it.path) === target);
          if (found) break;
        }
        anchor = found || { type: 'dir', path: picked[0] };
      } else {
        anchor = { type: 'dir', path: rootPath };
      }
      return createItem(anchor, type === 'dir' || type === 'drawio' ? type : 'file');
    },
    // 仅自检用：让右键菜单的图标/对齐可被稳定验证
    __testCtx: (x, y, item) => showCtxMenu(x, y, item),
    async refreshDirectories(){invalidateAll();await render();},
    async controlDirectory(target,value,verify){verify();if(value){await loadDir(target);verify();expanded.add(target);}else if(target!==rootPath)expanded.delete(target);await render();verify();persistExpanded();},
    async revealTarget(target, verify, { openDirectory = false, ensureVisible = false } = {}) {
      verify();
      if (!rootPath || !DocumentPaths.contains(rootPath, target)) throw Error('目标不在当前项目');
      const relative = DocumentPaths.normalize(target).slice(DocumentPaths.normalize(rootPath).length + 1);
      const parts = relative ? relative.split('/') : [];
      if (openDirectory || ensureVisible) {
        if (searchState || document.getElementById('tree-search')?.value) endSearch();
        setFileView('project');
        if (hideMode === 'hidden' || isHiddenTree(target) || parts.some(part => part.startsWith('.'))) setHideMode('all');
      }
      let item = { path: rootPath, type: 'dir' };
      const parents = [];
      for (const part of parts) {
        if (item.type !== 'dir') throw Error('父目录不在当前文件树');
        const children = await loadDir(item.path);
        verify();
        parents.push(item.path);
        item = children.find(child => DocumentPaths.key(child.name) === DocumentPaths.key(part));
        if (!item) throw Error('目标在当前文件树中不可见');
      }
      if (openDirectory) {
        if (item.type !== 'dir') throw Error('链接目标已不是目录');
        await loadDir(item.path);
        verify();
        parents.push(item.path);
      }
      for (const parent of parents) expanded.add(parent);
      select(item.path, item.type);
      await render();
      verify();
      scrollRowIntoView(item.path);
      persistExpanded();
    },
    getExpandedPaths, setExpandedPaths, undo,
    get selectedPath() { return selectedPath; },
    get selectedType() { return selectedType; },
    get selection() { return getSelection(); },
    copySelected, cutSelected, pasteTo, getPasteTarget, reveal,
    scrollSelectedIntoView: () => { if (selectedPath) scrollRowIntoView(selectedPath); },
    // 仅自检用：清掉「上次 Ctrl+C 留下的内存记录」，让粘贴用例从确定状态开始
    // （真实用户每次 Ctrl+C 都会重设它，测试里连跑多个用例则需要显式复位）。
    __testClearCopied: () => { copiedPaths = []; cutMode = false; },
    renameItem,
    createItem, copyInto, showCopyRecovery, removeItem, removeItems, trashItems,
    // 快捷键入口：对当前选中项重命名；没有树选中项时用当前打开的文件（Shift+F6，PyCharm 同款）。
    renameSelected() {
      const item = selectedPath && selectedType !== null
        ? { path: selectedPath, name: selectedPath.split(/[\\/]/).pop(), type: selectedType }
        : currentFileItem();
      if (!item) { MI.toast('请先在目录树中选择要重命名的文件/文件夹', 'err'); return; }
      renameItem(item);
    },
    set showHidden(v) { showHidden = v; invalidateAll(); if (rootPath) render(); },
    // 由 App.applyToolFont 统一下发（绝对值，px），不再自行持久化：单一数据源在 App 侧
    setFontPx: (px) => {
      const next = Math.min(18, Math.max(11, parseInt(px, 10) || 13));
      if (next === treeFontSize) return;
      treeFontSize = next;
      applyTreeFont();
      render();
    },
    get font() { return treeFontSize; },
    cycleHideMode,
    setGitOnly: (v) => setFileView(v ? 'git' : 'project'),
    get gitOnly() { return fileView === 'git'; },
    get gitIsRepo() { return gitIsRepo === true; },
    // 自检/调试用：跟踪清单是否可用 + 条数（区分「未知」与「空」）
    get gitTrackedCount() { return gitTrackedKnown ? gitTracked.size : -1; },
    endSearch,
    refresh: render,
    get sortMode() { return sortMode; },
    setSortMode: (m) => {
      if (!SORT_LABELS[m] || m === sortMode) return;
      sortMode = m;
      saveSort();
      applySortBtn();
      invalidateAll(); // 缓存重载（含时间/大小排序）
      if (rootPath) render();
    },
  };
})();
window.Tree = Tree;
