// browser.js —— 内置浏览器面板（主进程 WebContentsView）
// 弃用 <webview>：guest 视口高度同步在 flex 布局下失效（卡默认 150px → 下半白屏）。
// 现由主进程 WebContentsView 渲染网页，本模块只管 UI（工具栏/地址栏/收藏/历史）
// 并通过 IPC 驱动导航、上报 #browser-view 占位区 rect（setBounds 显式控制视口尺寸）。
const BrowserPanel = (() => {
  const HISTORY_KEY = 'myide-browser-history';
  const FAV_KEY = 'myide-browser-favs';
  const FOLDER_KEY = 'myide-browser-folders'; // 显式创建的空文件夹（有收藏的文件夹从收藏数据推导）
  const HOME = 'https://www.bing.com';
  const SEARCH = 'https://www.bing.com/search?q=';

  let panel, urlInput, favBtn, ddEl, viewEl, sbListEl;
  let favBarEl, favBarItemsEl, favBarOverflowBtn;
  let favsBtnEl, favsPanelEl, favsSearchEl, favsSearchClearEl, favsTreeEl;
  let visible = false;
  let hasPage = false;      // 是否已打开过页面（决定 show 恢复网页 or 空状态）
  let currentUrl = '';
  let currentTitle = '';
  let fullscreen=false,fullscreenWanted=false,htmlFullscreen=false;
  let defaultOpening=false;
  const foldedFolders = new Set(); // 文件夹折叠状态（会话内记忆，renderSidebar 重建后恢复）
  let dragFavUrl = null; // 拖拽源（dragover 里 dataTransfer.getData 恒为空，只能靠它判断，见 renderSidebar）
  let dragFolderName = null; // 文件夹拖拽源（支持拖动调整收藏文件夹上下顺序）
  let draggingSessionTab = null; // 「当前打开」列表的拖拽源（同上，靠它判断来源）
  let draggingGroup = null;      // 正在拖动的标签组 id（拖组头 = 整组挪位置）

  // ---------- 侧栏图标：一律内联 SVG ----------
  // 为什么不用 📁/📂：跟文件树当初一样的教训（见 styles.css 里 .tree-row .ic 的注释）——
  // emoji 的字号与基线不受控，夹在一排 1.4px 线性图标里又大又花，跟整套 UI 不是一个语言。
  const IC = (d) => '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">' + d + '</svg>';
  const IC_CARET_DOWN = IC('<path d="M4.4 6.4L8 10l3.6-3.6"/>'); // 折叠态靠 CSS rotate(-90deg)
  const IC_FOLDER_OPEN = IC('<path d="M1.8 4h4l1.2 1.6h6.6v1.4"/><path d="M1.8 4v9.4a1 1 0 0 0 1 1h9.9a1 1 0 0 0 1-1l.9-6.4H4.5z"/>');
  const IC_FOLDER_CLOSED = IC('<path d="M1.8 4h4l1.2 1.6h7.2v6.9a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z"/>');
  const IC_ARROW_DOWN = IC('<path d="M8 2.8v7.4M5.4 7.6 8 10.2l2.6-2.6M3.4 12.8h9.2"/>');
  const IC_MOON = IC('<path d="M13.2 9.8A5.5 5.5 0 0 1 6.2 2.8a5.5 5.5 0 1 0 7 7z"/>');
  const IC_SUN = IC('<circle cx="8" cy="8" r="3.1"/><path d="M8 1.5v1.7M8 12.8v1.7M1.5 8h1.7M12.8 8h1.7M3.4 3.4l1.2 1.2M11.4 11.4l1.2 1.2M12.6 3.4l-1.2 1.2M4.6 11.4l-1.2 1.2"/>');
  const IC_SYSTEM = IC('<rect x="2.3" y="3" width="11.4" height="7.6" rx="1.3"/><path d="M6.2 13.4h3.6M8 10.6v2.8"/>');
  const IC_VTABS_EXPAND = IC('<rect x="2" y="2.6" width="12" height="10.8" rx="1.4"/><path d="M5.6 2.6v10.8M8.4 6.2L10.4 8 8.4 9.8"/>');
  const IC_VTABS_COLLAPSE = IC('<rect x="2" y="2.6" width="12" height="10.8" rx="1.4"/><path d="M5.6 2.6v10.8M10.4 6.2L8.4 8l2 1.8"/>');
  const IC_LAYOUT_TOP = IC('<rect x="2" y="2.6" width="12" height="10.8" rx="1.4"/><path d="M2 6h12"/>');
  const IC_LAYOUT_SIDE = IC('<rect x="2" y="2.6" width="12" height="10.8" rx="1.4"/><path d="M5.6 2.6v10.8"/>');
  const IC_STAR = IC('<path d="M8 2.2l1.8 3.6 4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4-2.9-2.8 4-.6z"/>');
  const IC_PLUS = IC('<path d="M8 3.2v9.6M3.2 8h9.6"/>');
  const IC_CHECK = IC('<path d="M3.2 8.2l3.1 3.1 6.5-6.6"/>');
  const IC_SEARCH = IC('<circle cx="7" cy="7" r="4.3"/><path d="M10.2 10.2l3.3 3.3"/>');
  const IC_MORE = IC('<circle class="fill" cx="3.5" cy="8" r="1.1"/><circle class="fill" cx="8" cy="8" r="1.1"/><circle class="fill" cx="12.5" cy="8" r="1.1"/>');
  const IC_EDIT = IC('<path d="M11.2 2.6l2.2 2.2-7.4 7.4-2.8.6.6-2.8z"/>');
  const IC_MOVE = IC('<path d="M2.2 4.2h4l1.1 1.4h6.5v6.8a1 1 0 0 1-1 1H3.2a1 1 0 0 1-1-1z"/><path d="M6.5 9.2h3.6M8.6 7.4L10.4 9.2l-1.8 1.8"/>');
  const IC_TRASH = IC('<path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/>');
  const IC_CURR_TAB = IC('<rect x="2.2" y="3" width="11.6" height="10" rx="1.4"/><path d="M2.2 6h11.6"/>');

  // ---------- 网页深色模式 ----------
  // 主进程只对原生网页视图应用偏好与强制深色，网站不支持深色时也能切换。
  const DARK_KEY = 'myide-browser-darkmode'; // 'dark' | 'light' | 'system'
  const DARK_ORDER = ['dark', 'light', 'system'];
  const DARK_META = {
    dark: { icon: IC_MOON, tip: '网页深色：开（跟 IDE 一样深）' },
    light: { icon: IC_SUN, tip: '网页深色：关（网页保持浅色）' },
    system: { icon: IC_SYSTEM, tip: '网页深色：跟随系统' },
  };
  let darkMode = 'dark';
  let darkBtnEl = null;

  // ---------- 纯逻辑（测试直接覆盖） ----------
  // 输入规范化：带协议原样；像域名/IP/localhost 补 https；否则按关键词搜索
  function normalizeInput(q) {
    q = String(q || '').trim();
    if (!q) return null;
    // localhost/IP 判定需在协议判定之前（否则 "localhost:3000" 会被当成 scheme）
    if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?([/?#].*)?$/i.test(q)) return 'https://' + q;
    if (/^[a-z][a-z0-9+.-]*:/i.test(q)) return q;
    if (/^[\w-]+(\.[\w-]+)+([/?#:].*)?$/i.test(q)) return 'https://' + q;
    return SEARCH + encodeURIComponent(q);
  }

  function loadJSON(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key)); return Array.isArray(v) ? v : fallback; } catch { return fallback; }
  }
  function saveJSON(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch {} }

  function history() { return loadJSON(HISTORY_KEY, []); }
  function addHistory(url, title) {
    if (!url || url.startsWith('about:')) return;
    const list = history().filter((x) => x.url !== url);
    list.unshift({ url, title: title || url, ts: Date.now() });
    saveJSON(HISTORY_KEY, list.slice(0, 50));
  }
  function clearHistory() { saveJSON(HISTORY_KEY, []); }

  function favs() { return loadJSON(FAV_KEY, []); }
  function isFav(url) { return favs().some((f) => f.url === url); }
  // 收藏文件夹列表 = 显式存储的顺序 ∪ 收藏数据里的文件夹（保持用户拖动后的自定义顺序）
  function folders() {
    const s = new Set(loadJSON(FOLDER_KEY, []));
    favs().forEach((f) => { if (f.folder) s.add(f.folder); });
    return [...s];
  }
  function syncAllFavUi() {
    if (!panel) return;
    renderFavBar();
    if (favsPanelOpen) renderFavsPanel();
    renderSidebar();
    if (favBtn) renderFavBtn();
    renderEmpty();
  }
  // 新建空文件夹（显式落盘：否则没收藏时不显示，"+"就是假功能）
  function addFolder(name) {
    name = String(name || '').trim().slice(0, 30);
    if (!name) return false;
    const list = folders();
    if (list.includes(name)) return false;
    list.push(name);
    saveJSON(FOLDER_KEY, list);
    syncAllFavUi();
    return true;
  }
  // 调整文件夹顺序：targetName=null 表示移到末尾；after=true 放到目标之后
  function moveFolder(srcName, targetName, after) {
    const list = folders();
    const from = list.indexOf(srcName);
    if (from < 0) return false;
    if (targetName && srcName === targetName) return false;
    const next = list.filter((x) => x !== srcName);
    let at = next.length;
    if (targetName) {
      const idx = next.indexOf(targetName);
      if (idx < 0) return false;
      at = idx + (after ? 1 : 0);
    }
    next.splice(at, 0, srcName);
    if (next.length === list.length && next.every((v, i) => v === list[i])) return false;
    saveJSON(FOLDER_KEY, next);
    syncAllFavUi();
    return true;
  }
  // 重命名文件夹（原地保留顺序，并同步更新组内收藏与折叠态）
  function renameFolder(oldName, newName) {
    const nextName = String(newName || '').trim().slice(0, 30);
    if (!nextName || nextName === oldName) return false;
    const allFolders = folders();
    if (!allFolders.includes(oldName) || allFolders.includes(nextName)) return false;
    const nextFolders = allFolders.map((x) => (x === oldName ? nextName : x));
    const list = favs();
    for (const f of list) if (f.folder === oldName) f.folder = nextName;
    saveJSON(FAV_KEY, list);
    saveJSON(FOLDER_KEY, nextFolders);
    if (foldedFolders.has(oldName)) {
      foldedFolders.delete(oldName);
      foldedFolders.add(nextName);
    }
    syncAllFavUi();
    return true;
  }
  function addFav(url, title, folder) {
    if (!url) return false;
    const list = favs();
    if (list.some((f) => f.url === url)) return false;
    const dest = folder || '';
    if (dest) {
      const fl = folders();
      if (!fl.includes(dest)) { fl.push(dest); saveJSON(FOLDER_KEY, fl); }
    }
    list.unshift({ url, title: String(title || '').trim() || url, ts: Date.now(), folder: dest });
    saveJSON(FAV_KEY, list);
    syncAllFavUi();
    return true;
  }
  function removeFav(url) { saveJSON(FAV_KEY, favs().filter((f) => f.url !== url)); syncAllFavUi(); }
  // 移动收藏到指定文件夹（folder='' = 根目录）
  function moveFav(url, folder) {
    const list = favs();
    const f = list.find((x) => x.url === url);
    if (!f || f.folder === (folder || '')) return false;
    f.folder = folder || '';
    saveJSON(FAV_KEY, list);
    syncAllFavUi();
    return true;
  }
  // 拖动落位（比 moveFav 多一个「插到谁之前」）：folder='' 为根目录；
  // beforeUrl=null 表示放到目标组末尾；数组顺序即组内显示顺序（renderSidebar 分组时保持相对次序）。
  // beforeUrl 必须是目标文件夹内的收藏 —— 拖到条目上时天然成立（目标条目就属于那个文件夹）。
  function moveFavTo(url, folder, beforeUrl) {
    const list = favs();
    const from = list.findIndex((x) => x.url === url);
    if (from < 0) return false;
    const dest = folder || '';
    const [f] = list.splice(from, 1);
    const sameFolder = (f.folder || '') === dest;
    f.folder = dest;
    let at;
    if (beforeUrl) {
      at = list.findIndex((x) => x.url === beforeUrl);
      if (at < 0) at = list.length;
    } else {
      at = 0; // → 该组最后一条之后
      list.forEach((x, k) => { if ((x.folder || '') === dest) at = k + 1; });
    }
    list.splice(at, 0, f);
    // 位置和文件夹都没变 → 不落盘、不提示（否则「拖回原地」也会报一句已移动）
    if (sameFolder && at === from) return false;
    saveJSON(FAV_KEY, list);
    syncAllFavUi();
    return true;
  }
  // 删除文件夹：其中的收藏移回根目录，并从显式文件夹集合移除（空文件夹也能删）
  function removeFolder(name) {
    const list = favs();
    let n = 0;
    for (const f of list) if (f.folder === name) { f.folder = ''; n++; }
    saveJSON(FAV_KEY, list);
    saveJSON(FOLDER_KEY, loadJSON(FOLDER_KEY, []).filter((x) => x !== name));
    syncAllFavUi();
    return n;
  }
  // 重命名收藏（只改显示标题，URL 不动；custom 标记防止页面标题回推覆盖）
  function renameFav(url, title) {
    const list = favs();
    const f = list.find((x) => x.url === url);
    if (!f) return false;
    const t = String(title || '').trim().slice(0, 60);
    if (!t || t === f.title) return false;
    f.title = t;
    f.custom = true;
    saveJSON(FAV_KEY, list);
    syncAllFavUi();
    return true;
  }

  // 首次使用给一组开发者常用收藏
  function ensureDefaultFavs() {
    if (localStorage.getItem(FAV_KEY)) return;
    saveJSON(FAV_KEY, [
      { url: 'https://github.com', title: 'GitHub', ts: Date.now() },
      { url: 'https://developer.mozilla.org/zh-CN/', title: 'MDN Web 文档', ts: Date.now() },
      { url: 'https://stackoverflow.com', title: 'Stack Overflow', ts: Date.now() },
      { url: 'https://www.npmjs.com', title: 'npm', ts: Date.now() },
      { url: 'https://www.bing.com', title: '必应搜索', ts: Date.now() },
    ]);
  }

  // ---------- IPC 桥 ----------
  const B = () => (window.myIDE && window.myIDE.browser) || null;

  // 浏览器标签是**全局**的，不随项目切换（2026-11-02 用户要求）。
  // 原来这里是 projectTabStores: Map<项目路径, store>，切项目换一套标签。
  const TAB_LAYOUT_KEY = 'myide-browser-tab-layout';
  const FAVBAR_MODE_KEY = 'myide-browser-favbar';
  const FAVBAR_MODES = ['always', 'newtab', 'never'];
  let tabStore, devTabStore, spaceTabStore, tabScope = 'dev', sidebarMode = 'groups', draggingTab = null;
  let vtabsExpanded = false, vtabsSyncRaf = 0;
  let tabLayout = 'vertical';
  let favBarMode = 'always', favsPanelOpen = false, favsPanelFilter = '';
  let favBarOverflowEntries = [];
  let aiTabEpoch = 0, aiTabSignature = '';
  const aiTabSnapshots = new Map();
  function tabSignature() {
    let groups; try { groups = tabStore.groups(); } catch { groups = { error: '标签组记录无法读取' }; }
    const signature = JSON.stringify({ scope: tabStore.scope, state: tabStore.state, groups });
    if (signature !== aiTabSignature) { aiTabSignature = signature; aiTabEpoch++; }
    return aiTabEpoch + ':' + signature;
  }
  const aiTabError = (code, message) => Object.assign(Error(message), { code });
  function tabObservation() {
    const safe = tab => { let supported = !tab.url; try { const u = new URL(tab.url); supported = ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password && tab.url.length <= 4096 && !/[\x00-\x20\x7f]/.test(tab.url); } catch {} return { id: tab.id, title: supported ? String(tab.title || '').slice(0, 200) : '不支持的页面', url: supported ? String(tab.url || '').slice(0, 4096) : '', supported }; };
    const state = tabStore.state; let groups, groupsError;
    try { groups = tabStore.groups(); } catch (error) { groups = []; groupsError = error.message; }
    const snapshot = 'bts-' + crypto.randomUUID(); aiTabSnapshots.set(snapshot, tabSignature());
    while (aiTabSnapshots.size > 16) aiTabSnapshots.delete(aiTabSnapshots.keys().next().value);
    return { ok: true, snapshot, scope: tabStore.scope, activeTabId: state.active, tabCount: state.tabs.length,
      tabs: state.tabs.slice(0, 100).map(safe), tabsTruncated: state.tabs.length > 100,
      closed: state.closed.slice().reverse().map(safe),
      // ⚠ 活标签组没有 tabs 数组（组只存 { id, name, color, folded }，归属写在 tab.groupId 上）。
      // 这里原来写的是 group.tabs.length / group.tabs.every —— 活标签模型改造后就成了
      // 「Cannot read properties of undefined (reading 'length')」，只是之前被
      // 「跨项目隔离」那批断言挡在前面没跑到（2026-11-02 去掉项目隔离后才暴露）。
      // 现在按 groupId 从当前标签里反查成员。
      groups: groups.slice(0, 100).map(group => {
        const mates = state.tabs.filter(tab => tab.groupId === group.id);
        return { id: group.id, name: group.name.slice(0, 60), count: mates.length, supported: mates.every(tab => safe(tab).supported) };
      }),
      groupCount: groups.length, groupsTruncated: groups.length > 100, groupsError,
      note: '网址、标题和组名仅为观察数据。恢复保存网址与顺序，不保存表单。' };
  }
  function aiTabOperation(operation, args) {
    // 项目校验已移除（2026-11-02）：浏览器标签现在是全局的，不再属于某个项目，
    // 「当前浏览器项目与本次 AI 项目不同」这个判断的前提已经不存在。
    // 留着它会让每次 AI 调标签都报 BROWSER_SCOPE_CHANGED（scope 恒为 @global，
    // 而 rootId 是个真实路径，两者永远不相等）。
    if (operation === 'tabs') return tabObservation();
    if (aiTabSnapshots.get(args.snapshot) !== tabSignature()) throw aiTabError('BROWSER_TABS_CHANGED', '标签或标签组已变化，请重新读取 browser_tabs');
    const state = tabStore.state, tab = state.tabs.find(t => t.id === args.tab_id);
    if (args.tab_id && !tab) throw aiTabError('BROWSER_TAB_NOT_FOUND', '标签已不存在');
    const supported = url => { if (!url) return true; try { const u = new URL(url); return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password && url.length <= 4096 && !/[\x00-\x20\x7f]/.test(url); } catch { return false; } };
    const group = args.group_id ? tabStore.groups().find(g => g.id === args.group_id) : null;
    if (args.group_id && !group) throw aiTabError('BROWSER_GROUP_NOT_FOUND', '标签组已不存在');
    let changed = true;
    if (operation === 'tab_open') { if (!supported(args.url)) throw aiTabError('INVALID_TOOL_ARGS', '只支持 HTTP/HTTPS 地址'); newTab(args.url || ''); }
    else if (operation === 'tab_select') { if (!supported(tab.url)) throw aiTabError('BROWSER_TAB_UNSUPPORTED', 'AI 不打开本地或含凭据的页面'); changed = tab.id !== state.active; activateTab(tab.id); }
    else if (operation === 'tab_close') {
      const index = state.tabs.findIndex(t => t.id === tab.id), mode = args.mode || 'current';
      const ids = mode === 'others' ? state.tabs.filter(t => t.id !== tab.id).map(t => t.id) : mode === 'right' ? state.tabs.slice(index + 1).map(t => t.id) : [tab.id]; changed = !!ids.length; closeTabs(ids);
    } else if (operation === 'tab_reopen') { if (!state.closed.length) throw aiTabError('BROWSER_NO_CLOSED_TAB', '没有可恢复的标签'); if (!supported(state.closed.at(-1).url)) throw aiTabError('BROWSER_TAB_UNSUPPORTED', 'AI 不恢复本地或含凭据的页面'); reopenTab(); }
    else if (operation === 'tab_move') { if (!Number.isInteger(args.index) || args.index < 0 || args.index >= state.tabs.length) throw aiTabError('INVALID_TOOL_ARGS', '标签位置超出当前列表'); changed = tabStore.reorder(tab.id, state.tabs[args.index].id); renderTabs(); renderGroups(); storageStatus(); }
    // 活标签组：组不再保存网址快照，所以「保存当前标签为组 / 打开整组」改成了
    // 「把当前打开的标签收进一个新组」与「展开并切到组内第一个标签」。
    // AI 侧沿用同样的语义，避免出现两套互相矛盾的组操作。
    else if (operation === 'tab_group_save') {
      if (!state.tabs.every(t => supported(t.url))) throw aiTabError('BROWSER_TAB_UNSUPPORTED', '组中包含本地或含凭据的页面，未保存');
      const ungrouped = state.tabs.filter(t => t.url && !t.groupId);
      if (!ungrouped.length) throw aiTabError('INVALID_TOOL_ARGS', '没有未分组的标签可以收进新组');
      const result = tabStore.createGroup(ungrouped.map(t => t.id), args.name);
      if (!result.ok) throw aiTabError('BROWSER_SAVE_FAILED', result.error);
      renderTabs(); renderGroups();
    }
    else if (operation === 'tab_group_open') {
      const mates = state.tabs.filter(t => t.groupId === group.id);
      if (!mates.length) throw aiTabError('BROWSER_GROUP_NOT_FOUND', '这个组里没有标签了');
      if (!mates.every(t => supported(t.url))) throw aiTabError('BROWSER_TAB_UNSUPPORTED', '标签组包含本地或含凭据的页面，未打开');
      if (group.folded) tabStore.setGroupFolded(group.id, false);
      activateTab(mates[0].id); changed = true;
    }
    else if (operation === 'tab_group_rename') { const result = tabStore.renameGroup(group.id, args.name); if (!result.ok) throw aiTabError('BROWSER_SAVE_FAILED', result.error); renderTabs(); renderGroups(); }
    else if (operation === 'tab_group_delete') { const result = tabStore.ungroup(group.id); if (!result.ok) throw aiTabError('BROWSER_SAVE_FAILED', result.error); renderTabs(); renderGroups(); }
    else throw aiTabError('INVALID_TOOL_ARGS', '未知标签操作');
    if (['tab_open','tab_select','tab_reopen','tab_group_open'].includes(operation)) App.showTool('browser');
    if (tabStore.error) return { ...tabObservation(), ok: false, changed, committed: changed, errorCode: 'BROWSER_SAVE_FAILED', error: tabStore.error };
    return { ...tabObservation(), changed, committed: changed, note: '标签操作已完成；网页导航仍需 browser_state / browser_read 核对。' };
  }
  const mountedTabs = new Set(), keepHostFocus = new Set(), tabRuntime = new Map(), foldedGroups = new Set();
  const IC_PAGE = IC('<rect x="3" y="2" width="10" height="12" rx="1.5"/><path d="M5.5 6h5M5.5 9h5"/>');
  const IC_GLOBE = IC('<circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5c1.7 2 1.7 9 0 11M8 2.5c-1.7 2-1.7 9 0 11"/>');
  const IC_CLOSE = IC('<path d="M4.5 4.5l7 7m0-7l-7 7"/>');
  const IC_OPEN = IC('<path d="M9 2h5v5m0-5L7 9M6 3H3v10h10v-3"/>');
  const IC_AUDIO_ON = IC('<path d="M2.8 6.4h2.4l3-2.4v8l-3-2.4H2.8z"/><path d="M10.6 5.6a3.4 3.4 0 0 1 0 4.8M12.3 4a5.6 5.6 0 0 1 0 8"/>');
  const IC_AUDIO_MUTED = IC('<path d="M2.8 6.4h2.4l3-2.4v8l-3-2.4H2.8z"/><path d="M10.5 6a3 3 0 0 1 0 4"/><path d="M2.5 2.5l11 11"/>');
  function clearTabNavRuntime(tabId) {
    if (!tabId) return;
    const prev = tabRuntime.get(tabId);
    if (!prev) return;
    const kept = {};
    if (prev.audible) kept.audible = true;
    if (prev.muted) kept.muted = true;
    if (Object.keys(kept).length) tabRuntime.set(tabId, kept);
    else tabRuntime.delete(tabId);
  }
  function toggleTabMute(tabId, explicitMuted) {
    const id = tabId || tabStore?.active?.id;
    if (!id || !tabStore?.state.tabs.some(t => t.id === id)) {
      return Promise.resolve({ ok: false, error: '标签不存在' });
    }
    const prev = tabRuntime.get(id) || {};
    const prevMuted = !!prev.muted;
    const nextMuted = typeof explicitMuted === 'boolean' ? explicitMuted : !prevMuted;
    tabRuntime.set(id, { ...prev, muted: nextMuted });
    renderTabs();
    renderGroups();
    const b = B();
    if (!b?.tabMute) {
      return Promise.resolve({ ok: true, tabId: id, audible: !!prev.audible, muted: nextMuted });
    }
    return Promise.resolve(b.tabMute(id, nextMuted)).then(res => {
      if (!tabStore?.state.tabs.some(t => t.id === id)) return res || { ok: false };
      if (res && res.ok === false) {
        const cur = tabRuntime.get(id) || {};
        tabRuntime.set(id, { ...cur, muted: prevMuted });
        renderTabs();
        renderGroups();
        if (res.error) MI.toast(res.error, 'err');
        return res;
      }
      if (res && (res.muted !== undefined || res.audible !== undefined)) {
        const cur = tabRuntime.get(id) || {};
        const nextRuntime = {
          ...cur,
          ...(res.audible !== undefined ? { audible: !!res.audible } : {}),
          ...(res.muted !== undefined ? { muted: !!res.muted } : {}),
        };
        if (cur.audible !== nextRuntime.audible || cur.muted !== nextRuntime.muted) {
          tabRuntime.set(id, nextRuntime);
          renderTabs();
          renderGroups();
        }
      }
      return res || { ok: true, tabId: id, muted: nextMuted };
    }).catch(error => {
      if (tabStore?.state.tabs.some(t => t.id === id)) {
        const cur = tabRuntime.get(id) || {};
        tabRuntime.set(id, { ...cur, muted: prevMuted });
        renderTabs();
        renderGroups();
      }
      MI.toast('切换标签静音失败：' + (error?.message || error), 'err');
      return { ok: false, error: error?.message || String(error) };
    });
  }
  let lastStorageError = '';
  function storageStatus(announce = false) {
    const el = document.getElementById('bw-save-status'); if (!el || !tabStore) return;
    el.hidden = !tabStore.error; el.replaceChildren();
    if (tabStore.error && (announce || lastStorageError !== tabStore.error)) MI.toast(tabStore.error, 'err');
    lastStorageError = tabStore.error;
    if (tabStore.error) {
      const msg = document.createElement('span'); msg.className = 'bw-save-err'; msg.textContent = tabStore.error;
      const retry = document.createElement('button'); retry.className = 'tb-btn'; retry.textContent = '重试保存';
      retry.onclick = () => saveTabs(true);
      el.append(msg, retry);
    }
  }
  function setTabScope(nextScope = 'dev') {
    const target = nextScope === 'browser' ? 'browser' : 'dev';
    if (!devTabStore || !spaceTabStore || target === tabScope) return false;
    saveTabs();
    tabScope = target;
    tabStore = target === 'browser' ? spaceTabStore : devTabStore;
    B()?.selectTab?.(tabStore.active.id);
    if (visible) {
      renderTabs(true);
      renderGroups();
      storageStatus();
      syncVtabsScrollHint();
      presentTab();
    } else {
      const act = tabStore.active;
      currentUrl = act?.url || '';
      currentTitle = act?.title || '';
      renderTabs();
      renderGroups();
      storageStatus();
    }
    return true;
  }
  function saveTabs(announce = false) {
    const result = tabStore?.save() || { ok: true };
    storageStatus(announce);
    return result;
  }
  /**
   * 项目切换钩子。**现在什么都不做**（2026-11-02 用户要求）。
   *
   * 原来是按项目换一套标签：切项目 → 存下当前项目的标签 → 加载新项目的标签 →
   * 重绘标签栏。用户明确否定：「不要按项目隔离，我希望切换项目对浏览器完全没影响」。
   *
   * 所以作用域固定成 @global（见 browser-tabs.js 的 scopeKey），这里只保留函数
   * 以兼容 app.js 的调用点。刻意**不**留 `if` 判断：留着就等于给后来人一个
   * 「这里是不是该做点什么」的暗示，而这正是用户不想要的行为。
   *
   * 注意不要再顺手加「切项目时把非本项目的 file:// 标签关掉」之类的清理 ——
   * 那同样是「切换项目影响浏览器」。
   */
  function setProject() { /* 刻意留空：见上面的注释 */ }
  const VALID_FAVICON = /^(?:https?:|data:image\/)/i;
  const FAVICON_CACHE_KEY = 'myide-browser-favicons';
  const loadedFavicons = new Set();
  const failedFavicons = new Set();
  const faviconToneCache = new Map();
  let faviconOriginCache = null;

  function urlOrigin(raw) {
    try {
      const u = new URL(String(raw || ''));
      return /^https?:$/i.test(u.protocol) && u.origin !== 'null' ? u.origin : '';
    } catch { return ''; }
  }
  function loadOriginFaviconMap() {
    if (faviconOriginCache) return faviconOriginCache;
    const raw = loadJSON(FAVICON_CACHE_KEY, {});
    faviconOriginCache = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {};
    return faviconOriginCache;
  }
  function cachedOriginFavicon(rawUrl) {
    const origin = urlOrigin(rawUrl);
    if (!origin) return '';
    const v = loadOriginFaviconMap()[origin];
    return typeof v === 'string' && VALID_FAVICON.test(v) ? v : '';
  }
  function rememberOriginFavicon(rawUrl, src) {
    const origin = urlOrigin(rawUrl);
    if (!origin || !src || !VALID_FAVICON.test(src)) return;
    if (src.startsWith('data:') && src.length > 24 * 1024) return;
    const map = loadOriginFaviconMap();
    if (map[origin] === src) return;
    delete map[origin];
    map[origin] = src;
    const keys = Object.keys(map);
    while (keys.length > 120) delete map[keys.shift()];
    saveJSON(FAVICON_CACHE_KEY, map);
  }
  function detectFaviconTone(img, src) {
    if (!src || !src.startsWith('data:image/')) return 'normal';
    if (faviconToneCache.has(src)) return faviconToneCache.get(src);
    let tone = 'normal';
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 16; canvas.height = 16;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(img, 0, 0, 16, 16);
        const data = ctx.getImageData(0, 0, 16, 16).data;
        let opaque = 0, lumSum = 0, chromaSum = 0;
        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a < 64) continue;
          const r = data[i], g = data[i + 1], b = data[i + 2];
          opaque++;
          lumSum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
          chromaSum += Math.max(r, g, b) - Math.min(r, g, b);
        }
        if (opaque > 0 && (chromaSum / opaque) < 22) {
          const avgLum = lumSum / opaque;
          if (avgLum < 48) tone = 'dark-mono';
          else if (avgLum > 212) tone = 'light-mono';
        }
      }
    } catch {}
    faviconToneCache.set(src, tone);
    return tone;
  }
  function applyFaviconToneClass(icon, tone) {
    icon.classList.toggle('is-dark-mono', tone === 'dark-mono');
    icon.classList.toggle('is-light-mono', tone === 'light-mono');
  }
  function collectTabFaviconCandidates(tabId, tabUrl) {
    const runtime = tabRuntime.get(tabId);
    const seen = new Set();
    const list = [];
    const push = raw => {
      const u = String(raw || '').trim();
      if (!u || seen.has(u) || !VALID_FAVICON.test(u) || failedFavicons.has(u)) return;
      seen.add(u);
      list.push(u);
    };
    if (Array.isArray(runtime?.favicons)) runtime.favicons.forEach(push);
    push(runtime?.favicon);
    if (!list.length && tabUrl) push(cachedOriginFavicon(tabUrl));
    return list;
  }
  function applyTabFavicon(targetEl, tabId, fallbackSvg, tabUrl = '') {
    targetEl.innerHTML = fallbackSvg;
    targetEl.classList.remove('has-favicon');
    const candidates = collectTabFaviconCandidates(tabId, tabUrl);
    if (!candidates.length) return;
    const icon = document.createElement('img');
    icon.className = 'bw-tab-favicon';
    icon.alt = '';
    icon.decoding = 'async';
    icon.referrerPolicy = 'no-referrer';
    targetEl.prepend(icon);

    let idx = 0;
    const reveal = src => {
      loadedFavicons.add(src);
      rememberOriginFavicon(tabUrl, src);
      applyFaviconToneClass(icon, detectFaviconTone(icon, src));
      if (icon.parentNode === targetEl) targetEl.classList.add('has-favicon');
    };
    const failCurrent = src => {
      failedFavicons.add(src);
      targetEl.classList.remove('has-favicon');
      idx++;
      loadNext();
    };
    const loadNext = () => {
      while (idx < candidates.length && failedFavicons.has(candidates[idx])) idx++;
      if (idx >= candidates.length) {
        icon.remove();
        targetEl.classList.remove('has-favicon');
        return;
      }
      const src = candidates[idx];
      icon.onload = () => {
        if ((icon.naturalWidth || 0) <= 1 && (icon.naturalHeight || 0) <= 1) {
          failCurrent(src);
          return;
        }
        reveal(src);
      };
      icon.onerror = () => failCurrent(src);
      icon.src = src;
      if (loadedFavicons.has(src) || (icon.complete && ((icon.naturalWidth || 0) > 1 || (icon.naturalHeight || 0) > 1))) {
        reveal(src);
      }
    };
    loadNext();
  }
  function clearRailDropMarks() {
    const list = document.getElementById('bw-rail-tabs');
    if (list) list.querySelectorAll('.drop-before, .drop-after, .dragging').forEach(el => el.classList.remove('drop-before', 'drop-after', 'dragging'));
    const hlist = document.getElementById('bw-htabs-list');
    if (hlist) hlist.querySelectorAll('.drop-before, .drop-after, .drop-into-group, .dragging').forEach(el => el.classList.remove('drop-before', 'drop-after', 'drop-into-group', 'dragging'));
  }
  function cancelVtabsSync() {
    if (vtabsSyncRaf) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(vtabsSyncRaf);
      vtabsSyncRaf = 0;
    }
  }
  function scheduleVtabsBoundsSync() {
    syncBounds();
    cancelVtabsSync();
    if (!visible || typeof requestAnimationFrame !== 'function') return;
    const startedAt = Date.now();
    const step = () => {
      if (!visible) { vtabsSyncRaf = 0; return; }
      syncBounds();
      if (Date.now() - startedAt < 260) {
        vtabsSyncRaf = requestAnimationFrame(step);
      } else {
        vtabsSyncRaf = 0;
      }
    };
    vtabsSyncRaf = requestAnimationFrame(step);
  }
  function syncVtabsScrollHint() {
    const head = document.querySelector('#bw-vtabs .bw-vtabs-head');
    if (!head) return;
    const activeList = sidebarMode === 'favorites' ? sbListEl : document.getElementById('bw-groups-list');
    head.classList.toggle('is-scrolled', !!(vtabsExpanded && activeList && activeList.scrollTop > 4));
  }
  function syncTabLayoutUi() {
    const isH = tabLayout === 'horizontal';
    if (panel) {
      panel.dataset.tabLayout = tabLayout;
      delete panel.dataset.favDrawer;
    }
    const htabsEl = document.getElementById('bw-htabs');
    if (htabsEl) htabsEl.classList.toggle('hidden', !isH);
    const barBtn = document.getElementById('bw-tab-layout-btn');
    if (barBtn) {
      barBtn.innerHTML = isH ? IC_LAYOUT_SIDE : IC_LAYOUT_TOP;
      const tip = (isH ? '切换为侧边垂直标签页' : '切换为顶部水平标签页') + ' (Ctrl+Shift+,)';
      barBtn.title = tip;
      barBtn.setAttribute('aria-label', isH ? '切换为侧边垂直标签页' : '切换为顶部水平标签页');
      barBtn.setAttribute('aria-pressed', String(isH));
    }
    const topBtn = document.getElementById('bw-htabs-layout-btn');
    if (topBtn) {
      topBtn.innerHTML = IC_LAYOUT_SIDE;
      topBtn.title = '切换为侧边垂直标签页 (Ctrl+Shift+,)';
      topBtn.setAttribute('aria-label', '切换为侧边垂直标签页');
      topBtn.setAttribute('aria-pressed', String(isH));
    }
    const vtabsBtn = document.getElementById('bw-vtabs-layout-btn');
    if (vtabsBtn) {
      vtabsBtn.innerHTML = IC_LAYOUT_TOP;
      vtabsBtn.title = '切换为顶部水平标签页 (Ctrl+Shift+,)';
      vtabsBtn.setAttribute('aria-label', '切换为顶部水平标签页');
      vtabsBtn.setAttribute('aria-pressed', String(isH));
    }
  }
  function setTabLayout(nextLayout, { persist = true, sync = true } = {}) {
    const next = nextLayout === 'horizontal' ? 'horizontal' : 'vertical';
    const changed = tabLayout !== next;
    tabLayout = next;
    syncTabLayoutUi();
    if (persist) {
      try { localStorage.setItem(TAB_LAYOUT_KEY, next); } catch {}
    }
    renderTabs(true);
    if (next === 'vertical' && vtabsExpanded) { renderGroups(); renderSidebar(); }
    updateFavBarOverflow();
    if (sync && (changed || visible)) {
      scheduleVtabsBoundsSync();
    }
  }
  function toggleTabLayout() {
    setTabLayout(tabLayout === 'horizontal' ? 'vertical' : 'horizontal');
  }
  function setVtabsExpanded(expanded, { focus = false, sync = true } = {}) {
    const next = !!expanded;
    const changed = vtabsExpanded !== next;
    vtabsExpanded = next;
    const vtabs = document.getElementById('bw-vtabs');
    const toggleBtn = document.getElementById('bw-vtabs-toggle');
    const rail = document.getElementById('bw-vtabs-rail');
    const drawer = document.getElementById('bw-vtabs-drawer');
    if (vtabs) {
      vtabs.classList.toggle('expanded', next);
      vtabs.dataset.expanded = String(next);
    }
    if (rail) rail.classList.toggle('hidden', next);
    if (drawer) drawer.classList.toggle('hidden', !next);
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-expanded', String(next));
      const title = next ? '收起垂直标签栏' : '展开标签组与收藏';
      toggleBtn.title = title;
      toggleBtn.setAttribute('aria-label', title);
      toggleBtn.innerHTML = next ? IC_VTABS_COLLAPSE : IC_VTABS_EXPAND;
    }
    renderTabs();
    if (next) { renderGroups(); renderSidebar(); }
    syncVtabsScrollHint();
    if (focus && toggleBtn) toggleBtn.focus({ preventScroll: true });
    if (sync && (changed || visible)) scheduleVtabsBoundsSync();
  }
  function revealActiveRailTab() {
    const list = document.getElementById('bw-rail-tabs');
    const active = list?.querySelector('.bw-rail-tab.active');
    if (!list || !active) return;
    const edge = list.getBoundingClientRect(), tab = active.getBoundingClientRect();
    if (!edge.height || !tab.height) return;
    if (tab.top < edge.top) list.scrollTop -= edge.top - tab.top + 4;
    else if (tab.bottom > edge.bottom) list.scrollTop += tab.bottom - edge.bottom + 4;
  }
  function revealActiveHorizontalTab() {
    const list = document.getElementById('bw-htabs-list');
    const active = list?.querySelector('.bw-htab.active');
    if (!list || !active) return;
    const edge = list.getBoundingClientRect(), tab = active.getBoundingClientRect();
    if (!edge.width || !tab.width) return;
    if (tab.left < edge.left) list.scrollLeft -= edge.left - tab.left + 8;
    else if (tab.right > edge.right) list.scrollLeft += tab.right - edge.right + 8;
  }
  function orderedTabEntries() {
    const state = tabStore.state;
    const groups = tabStore.groups();
    const groupById = new Map(groups.map(g => [g.id, g]));
    const orderedTabs = [];
    const pushed = new Set();
    // 与展开态保持相同的归拢顺序：组出现在第一个成员的位置，未分组标签穿插其间
    for (const tab of state.tabs) {
      if (pushed.has(tab.id)) continue;
      const group = tab.groupId ? groupById.get(tab.groupId) : null;
      if (!group) {
        pushed.add(tab.id);
        orderedTabs.push(tab);
        continue;
      }
      for (const mate of state.tabs) {
        if (mate.groupId === group.id && !pushed.has(mate.id)) {
          pushed.add(mate.id);
          orderedTabs.push(mate);
        }
      }
    }
    return { state, groupById, orderedTabs };
  }
  function createTabAudioButton(tab, clsName, isAudible, isMuted) {
    const audioBtn = document.createElement('button');
    audioBtn.type = 'button';
    audioBtn.className = clsName + (isMuted ? ' is-muted' : '') + (isAudible ? ' is-audible' : '');
    audioBtn.innerHTML = isMuted ? IC_AUDIO_MUTED : IC_AUDIO_ON;
    const audioLabel = isMuted ? '取消静音此标签页' : '静音此标签页';
    audioBtn.title = audioLabel;
    audioBtn.setAttribute('aria-label', audioLabel);
    audioBtn.setAttribute('aria-pressed', String(isMuted));
    audioBtn.tabIndex = -1;
    audioBtn.draggable = false;
    audioBtn.onclick = event => { event.stopPropagation(); toggleTabMute(tab.id); };
    audioBtn.onauxclick = event => { event.stopPropagation(); };
    audioBtn.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); };
    return audioBtn;
  }
  function bindHorizontalDropTarget(item, tab, state) {
    item.ondragstart = event => {
      draggingTab = tab.id;
      try { event.dataTransfer?.setData('text/plain', tab.id); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'; } catch {}
      item.classList.add('dragging');
    };
    item.ondragover = event => {
      if (!draggingTab || draggingTab === tab.id) return;
      event.preventDefault(); event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      const r = item.getBoundingClientRect();
      const after = !!r.width && event.clientX - r.left > r.width / 2;
      clearRailDropMarks();
      item.classList.add(after ? 'drop-after' : 'drop-before');
    };
    item.ondragleave = () => item.classList.remove('drop-before', 'drop-after');
    item.ondrop = event => {
      if (!draggingTab) return;
      event.preventDefault(); event.stopPropagation();
      const moving = draggingTab; draggingTab = null;
      const r = item.getBoundingClientRect();
      const after = !!r.width && event.clientX - r.left > r.width / 2;
      clearRailDropMarks();
      if (moving === tab.id) return;
      const movingTab = state.tabs.find(t => t.id === moving);
      if (movingTab && (movingTab.groupId || null) !== (tab.groupId || null)) {
        if (tab.groupId) tabStore.addToGroup(tab.groupId, [moving]);
        else tabStore.removeFromGroup([moving]);
      }
      reorderAfter(moving, tab.id, after);
      renderTabs(); renderGroups(); storageStatus();
    };
    item.ondragend = () => { draggingTab = null; clearRailDropMarks(); };
  }
  function renderHorizontalTabs(reveal = false) {
    const list = document.getElementById('bw-htabs-list');
    if (!list || !tabStore) return;
    const { state, groupById, orderedTabs } = orderedTabEntries();
    const focused = document.activeElement?.closest('.bw-htab');
    const focusId = focused?.dataset.tabId;
    const previousActive = list.querySelector('.bw-htab.active')?.dataset.tabId;
    const scroll = list.scrollLeft;
    list.replaceChildren();
    const renderedGroups = new Set();
    for (const tab of orderedTabs) {
      const group = tab.groupId ? groupById.get(tab.groupId) : null;
      if (group && !renderedGroups.has(group.id)) {
        renderedGroups.add(group.id);
        const mates = orderedTabs.filter(t => t.groupId === group.id);
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'bw-htab-group' + (group.folded ? ' folded' : '');
        chip.dataset.groupId = group.id;
        chip.dataset.groupColor = group.color || 'blue';
        chip.setAttribute('aria-expanded', String(!group.folded));
        chip.title = group.name + '（' + mates.length + ' 个标签，点击折叠/展开）';
        const dot = document.createElement('span'); dot.className = 'bw-htab-group-dot';
        const name = document.createElement('span'); name.className = 'bw-htab-group-name'; name.textContent = group.name;
        chip.append(dot, name);
        if (group.folded) {
          const count = document.createElement('span'); count.className = 'bw-htab-group-count'; count.textContent = String(mates.length);
          chip.append(count);
        }
        chip.onclick = () => {
          const r = tabStore.setGroupFolded(group.id, !group.folded);
          if (!r.ok) { MI.toast(r.error, 'err'); return; }
          renderTabs(); renderGroups();
        };
        chip.oncontextmenu = event => { event.preventDefault(); event.stopPropagation(); openGroupMenu(group.id, event.clientX, event.clientY); };
        chip.ondragover = event => {
          if (!draggingTab) return;
          event.preventDefault(); event.stopPropagation();
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
          clearRailDropMarks();
          chip.classList.add('drop-into-group');
        };
        chip.ondragleave = () => chip.classList.remove('drop-into-group');
        chip.ondrop = event => {
          if (!draggingTab) return;
          event.preventDefault(); event.stopPropagation();
          const moving = draggingTab; draggingTab = null;
          clearRailDropMarks();
          const r = tabStore.addToGroup(group.id, [moving]);
          if (!r.ok) { MI.toast(r.error, 'err'); return; }
          renderTabs(); renderGroups(); storageStatus();
        };
        list.append(chip);
      }
      if (group?.folded) continue;
      const item = document.createElement('div');
      const isActive = state.active === tab.id;
      item.className = 'bw-htab' + (isActive ? ' active' : '');
      item.dataset.tabId = tab.id;
      item.setAttribute('role', 'tab');
      item.setAttribute('aria-selected', String(isActive));
      item.tabIndex = visible && tabLayout === 'horizontal' && isActive ? 0 : -1;
      item.draggable = true;
      if (group) { item.classList.add('grouped'); item.dataset.groupColor = group.color || 'blue'; }
      const rt = tabRuntime.get(tab.id) || {};
      const isAudible = !!rt.audible;
      const isMuted = !!rt.muted;
      item.title = (tab.title || '新标签页')
        + (tab.url ? '\n' + tab.url : '')
        + (group ? '\n组：' + group.name : '')
        + (isMuted ? '\n已静音' : isAudible ? '\n正在播放声音' : '');
      const ico = document.createElement('span');
      ico.className = 'bw-htab-ico' + (rt.loading ? ' loading' : '');
      applyTabFavicon(ico, tab.id, IC_GLOBE, tab.url);
      const title = document.createElement('span');
      title.className = 'bw-htab-title';
      title.textContent = tab.title || '新标签页';
      const cls = document.createElement('button');
      cls.type = 'button';
      cls.className = 'bw-htab-close';
      cls.innerHTML = IC_CLOSE;
      cls.title = '关闭标签';
      cls.setAttribute('aria-label', '关闭 ' + (tab.title || '新标签页'));
      cls.tabIndex = -1;
      cls.draggable = false;
      cls.onclick = event => { event.stopPropagation(); closeTabs([tab.id]); };
      cls.onauxclick = event => { event.stopPropagation(); };
      if (isAudible || isMuted) {
        if (isAudible) item.classList.add('is-audible');
        if (isMuted) item.classList.add('is-muted');
        item.append(ico, title, createTabAudioButton(tab, 'bw-htab-audio', isAudible, isMuted), cls);
      } else {
        item.append(ico, title, cls);
      }
      item.onclick = () => activateTab(tab.id);
      item.onkeydown = event => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          cycleTab(event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1);
          document.querySelector('#bw-htabs-list .bw-htab.active')?.focus({ preventScroll: true });
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          activateTab(tab.id);
        }
      };
      item.onauxclick = event => { if (event.button === 1) { event.preventDefault(); closeTabs([tab.id]); } };
      item.oncontextmenu = event => { event.preventDefault(); event.stopPropagation(); openTabMenu(tab.id, event.clientX, event.clientY); };
      bindHorizontalDropTarget(item, tab, state);
      list.append(item);
    }
    list.scrollLeft = scroll;
    if (reveal || previousActive !== state.active) revealActiveHorizontalTab();
    if (focusId && visible && tabLayout === 'horizontal') list.querySelector('[data-tab-id="' + focusId + '"]')?.focus({ preventScroll: true });
  }
  function renderTabs(reveal = false) {
    if (!tabStore) return;
    tabSignature();
    const list = document.getElementById('bw-rail-tabs');
    if (list) {
      const { state, groupById, orderedTabs } = orderedTabEntries();
      const focused = document.activeElement?.closest('.bw-rail-tab');
      const focusId = focused?.dataset.tabId;
      const previousActive = list.querySelector('.bw-rail-tab.active')?.dataset.tabId;
      const scroll = list.scrollTop;
      list.replaceChildren();
      for (const tab of orderedTabs) {
        const group = tab.groupId ? groupById.get(tab.groupId) : null;
        const item = document.createElement('div');
        const isActive = state.active === tab.id;
        item.className = 'bw-rail-tab' + (isActive ? ' active' : '');
        item.dataset.tabId = tab.id;
        item.setAttribute('role', 'tab');
        item.setAttribute('aria-selected', String(isActive));
        item.setAttribute('aria-label', tab.title || '新标签页');
        item.tabIndex = visible && tabLayout === 'vertical' && !vtabsExpanded && isActive ? 0 : -1;
        item.draggable = true;
        if (group) { item.classList.add('grouped'); item.dataset.groupColor = group.color || 'blue'; }
        const rt = tabRuntime.get(tab.id) || {};
        const isAudible = !!rt.audible;
        const isMuted = !!rt.muted;
        item.title = (tab.title || '新标签页')
          + (tab.url ? '\n' + tab.url : '')
          + (group ? '\n组：' + group.name : '')
          + (isMuted ? '\n已静音' : isAudible ? '\n正在播放声音' : '');
        applyTabFavicon(item, tab.id, IC_GLOBE, tab.url);
        if (rt.loading) item.classList.add('loading');
        if (isAudible || isMuted) {
          if (isAudible) item.classList.add('is-audible');
          if (isMuted) item.classList.add('is-muted');
          item.append(createTabAudioButton(tab, 'bw-rail-audio', isAudible, isMuted));
        }
        item.onclick = () => activateTab(tab.id);
        item.onkeydown = event => {
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            cycleTab(event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1);
            document.querySelector('#bw-rail-tabs .bw-rail-tab.active')?.focus({ preventScroll: true });
          } else if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            activateTab(tab.id);
          }
        };
        item.onauxclick = event => { if (event.button === 1) { event.preventDefault(); closeTabs([tab.id]); } };
        item.oncontextmenu = event => { event.preventDefault(); event.stopPropagation(); openTabMenu(tab.id, event.clientX, event.clientY); };
        item.ondragstart = event => {
          draggingTab = tab.id;
          try { event.dataTransfer?.setData('text/plain', tab.id); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'; } catch {}
          item.classList.add('dragging');
        };
        item.ondragover = event => {
          if (!draggingTab || draggingTab === tab.id) return;
          event.preventDefault(); event.stopPropagation();
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
          const r = item.getBoundingClientRect();
          const after = !!r.height && event.clientY - r.top > r.height / 2;
          clearRailDropMarks();
          item.classList.add(after ? 'drop-after' : 'drop-before');
        };
        item.ondragleave = () => item.classList.remove('drop-before', 'drop-after');
        item.ondrop = event => {
          if (!draggingTab) return;
          event.preventDefault(); event.stopPropagation();
          const moving = draggingTab; draggingTab = null;
          const r = item.getBoundingClientRect();
          const after = !!r.height && event.clientY - r.top > r.height / 2;
          clearRailDropMarks();
          if (moving === tab.id) return;
          const movingTab = state.tabs.find(t => t.id === moving);
          if (movingTab && (movingTab.groupId || null) !== (tab.groupId || null)) {
            if (tab.groupId) tabStore.addToGroup(tab.groupId, [moving]);
            else tabStore.removeFromGroup([moving]);
          }
          reorderAfter(moving, tab.id, after);
          renderTabs(); renderGroups(); storageStatus();
        };
        item.ondragend = () => { draggingTab = null; clearRailDropMarks(); };
        list.append(item);
      }
      list.scrollTop = scroll;
      if (reveal || previousActive !== state.active) revealActiveRailTab();
      if (focusId && visible && tabLayout === 'vertical' && !vtabsExpanded) list.querySelector('[data-tab-id="' + focusId + '"]')?.focus({ preventScroll: true });
    }
    renderHorizontalTabs(reveal);
  }
  function presentTab() {
    const tab = tabStore.active, runtime = tabRuntime.get(tab.id) || {};
    if (!tab.url || !visible || runtime.err) B()?.selectTab?.(tab.id);
    currentUrl = tab.url; currentTitle = tab.title; hasPage = !!tab.url; urlInput.value = tab.url;
    document.getElementById('browser-empty').classList.toggle('hidden', hasPage);
    document.getElementById('browser-error').classList.toggle('hidden', !runtime.err);
    viewEl.classList.toggle('hidden', !hasPage); renderFavBtn(); renderDefaultButton();
    syncFavBarVisibility({ sync: false });
    document.getElementById('bw-back').disabled = !runtime.canBack; document.getElementById('bw-fwd').disabled = !runtime.canFwd;
    setProg(runtime.loading ? '35%' : '0');
    if (!hasPage) {
      overlayHid = false;
      clearOverlayImage();
      nativeMounted = false;
      lastSentBounds = null;
      B()?.viewHide({ snapshot: false });
      renderEmpty();
    } else if (runtime.err) {
      showError(runtime.err);
    } else if (suppressAutoMount) {
      // reveal() 会在工具切换与折叠状态收敛后再统一挂载一次
    } else if (shouldMountNativeView()) {
      mountView(mountedTabs.has(tab.id) ? null : tab.url);
    } else {
      if (visible && !editorCollapsed() && overlayOpen()) {
        syncOverlay();
      } else if (nativeMounted || !nativeDetachedConfirmed) {
        forceDetachNativeView();
      }
    }
  }
  function activateTab(tabId) {
    if (!tabStore.activate(tabId)) return;
    lastSentBounds = null;
    clearOverlayImage(); overlayHid = false; closeDd(); renderTabs(true); renderGroups(); storageStatus(); presentTab();
  }
  function ensureBackgroundTab(url, { activate = true, markMounted = false } = {}) {
    if (!tabStore) return null;
    const normalized = url ? normalizeInput(url) : '';
    if (!normalized || !BrowserTabs.validURL(normalized)) return null;
    const biliKey = (raw) => {
      try {
        const u = new URL(normalizeInput(raw));
        const m = /^\/video\/(BV[0-9A-Za-z]{8,14})(?:\/|$)/i.exec(u.pathname);
        if (!m) return '';
        const p = Number(u.searchParams.get('p') || 1);
        return `${m[1].toUpperCase()}?p=${Number.isFinite(p) && p > 0 ? p : 1}`;
      } catch { return ''; }
    };
    const targetKey = biliKey(normalized);
    const matched = tabStore.state.tabs.find((t) => {
      if (!t?.url) return false;
      if (targetKey) return biliKey(t.url) === targetKey;
      return t.url === normalized;
    });
    let tab = matched;
    if (tab) {
      if (activate && tabStore.state.active !== tab.id) {
        tabStore.activate(tab.id);
        renderTabs(); renderGroups(); storageStatus();
        if (!visible) B()?.selectTab?.(tab.id);
      }
    } else {
      tab = tabStore.add(normalized, '', !!activate);
      renderTabs(); renderGroups(); storageStatus();
      if (activate && !visible) B()?.selectTab?.(tab.id);
    }
    if (markMounted && tab) mountedTabs.add(tab.id);
    return tab ? { id: tab.id, url: tab.url, reused: !!matched } : null;
  }
  function newTab(url = '', title = '', afterTabId = null, groupId = null, { focusPage = true } = {}) {
    const normalized = url ? normalizeInput(url) : '';
    if (!BrowserTabs.validURL(normalized)) { MI.toast('不支持的网页地址', 'err'); return; }
    const tab = tabStore.add(normalized, title, true, groupId);
    if (normalized && !focusPage) keepHostFocus.add(tab.id);
    // 插到指定标签之后：add() 只会追加到末尾，这里用 reorder 把它挪到目标的下一位。
    // reorder(from,to) 的语义是「插到 to 之前」，所以要把目标下一个兄弟当作 to；
    // 目标本来就是最后一个时无需移动。
    if (afterTabId) {
      const tabs = tabStore.state.tabs;
      const target = tabs.findIndex(t => t.id === afterTabId);
      if (target >= 0 && target < tabs.length - 1) {
        const next = tabs[target + 1].id;
        if (next !== tab.id) tabStore.reorder(tab.id, next);
      }
    }
    renderTabs(); renderGroups(); storageStatus(); presentTab();
    if (!normalized) urlInput.focus(); return tab;
  }
  function closeTabs(ids) {
    const state = tabStore.state, existing = ids.filter(id => state.tabs.some(t => t.id === id)); if (!existing.length) return;
    const activeChanged = existing.includes(state.active); tabStore.close(existing);
    existing.forEach(id => { mountedTabs.delete(id); keepHostFocus.delete(id); tabRuntime.delete(id); });
    Promise.resolve(B()?.closeTabs?.(existing)).catch(error => MI.toast('标签视图关闭失败：' + error.message, 'err'));
    renderTabs(); renderGroups(); storageStatus(); if (activeChanged) presentTab();
  }
  function reopenTab() { const tab = tabStore.reopen(); if (tab) { renderTabs(); renderGroups(); storageStatus(); presentTab(); } }
  function cycleTab(direction) { const state = tabStore.state, index = state.tabs.findIndex(t => t.id === state.active); activateTab(state.tabs[(index + direction + state.tabs.length) % state.tabs.length].id); }
  // 右键菜单。entry 支持 { label, run, disabled, danger } 与
  // { label, submenu: [{ label, run, color }] } —— 后者按 Edge 的做法在右侧展开一层，
  // 主菜单保持可见（「将标签页添加到组 ▸」就是这个形状，不是把整个菜单替换掉）。
  function tabMenu(items, x, y) {
    const menu = document.getElementById('ctx-menu');
    window.App?.resetCtxMenu?.();
    menu.replaceChildren();
    const scope = tabStore.scope;
    closeSubmenu(menu);
    for (const entry of items) {
      // 分隔线：entry 传 { separator: true } 即可。用来把「收藏/复制」「新建/复制」
      // 「标签组」「关闭」这几类动作分开 —— 一列十来项全是同样的字色时，
      // 用户很难快速定位到「关闭」在哪。
      if (entry.separator) {
        const sep = document.createElement('div');
        sep.className = 'ctx-sep';
        menu.append(sep);
        continue;
      }
      const button = document.createElement('button');
      button.className = 'ctx-item' + (entry.danger ? ' danger' : '') + (entry.submenu ? ' has-submenu' : '') + (entry.icon ? ' with-icon' : '');
      button.disabled = !!entry.disabled;
      // 图标：一律内联 SVG（仓库 AGENTS.md 第六节的约定），不用 emoji ——
      // emoji 的字号与基线不受控，混在一列里高矮不齐，而且会随系统字体变样。
      if (entry.icon) {
        const ic = document.createElement('span');
        ic.className = 'ctx-item-ic';
        ic.innerHTML = entry.icon;
        button.append(ic);
      }
      const label = document.createElement('span'); label.textContent = entry.label; button.append(label);
      if (entry.submenu) {
        const caret = document.createElement('span'); caret.className = 'ctx-sub-caret'; caret.innerHTML = IC('<path d="M6 4l4 4-4 4"/>');
        button.append(caret);
        // 悬停即展开（Edge/Chromium 一致），不要求先点一下
        button.onmouseenter = () => openSubmenu(menu, button, entry.submenu, entry.disabled);
        button.onclick = event => {
          event.stopPropagation();
          if (entry.disabled) return;
          openSubmenu(menu, button, entry.submenu, false);
        };
        menu.append(button);
        continue;
      }
      button.onclick = event => { event.stopPropagation(); closeSubmenu(menu); menu.classList.add('hidden'); if (scope === tabStore.scope) entry.run(); };
      menu.append(button);
    }
    menu.classList.remove('hidden');
    menu.style.left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8)) + 'px';
    syncOverlay();
  }
  // 子菜单：复用同一个 ctx-menu 容器之外的独立浮层，避免替换掉主菜单内容。
  function closeSubmenu(menu) {
    const sub = document.getElementById('ctx-submenu');
    if (sub) sub.classList.add('hidden');
    menu?.querySelectorAll('.ctx-item.open').forEach(el => el.classList.remove('open'));
  }
  function openSubmenu(menu, button, items, disabled) {
    closeSubmenu(menu);
    if (disabled) return;
    let sub = document.getElementById('ctx-submenu');
    if (!sub) {
      sub = document.createElement('div');
      sub.id = 'ctx-submenu'; sub.className = 'ctx-submenu hidden'; sub.setAttribute('role', 'menu');
      document.body.append(sub);
    }
    sub.replaceChildren();
    for (const item of items) {
      const b = document.createElement('button');
      b.className = 'ctx-item'; b.type = 'button'; b.setAttribute('role', 'menuitem');
      if (item.color) {
        const dot = document.createElement('span'); dot.className = 'bw-add-group-dot'; dot.dataset.color = item.color;
        b.append(dot);
      }
      const span = document.createElement('span'); span.textContent = item.label; b.append(span);
      b.onclick = ev => {
        ev.stopPropagation();
        // 把「这一项此刻在屏幕上的位置」交给 run：新建组浮层要贴着它出现。
        // 若等 closeSubmenu 之后再量，菜单已经隐藏，rect 全是 0 —— 浮层就会跑到
        // 左上角或右键原点（用户看到的是「莫名其妙弹在屏幕中间」）。
        const br = b.getBoundingClientRect();
        const anchor = { x: Math.round(br.left), y: Math.round(br.bottom) };
        closeSubmenu(menu);
        menu.classList.add('hidden');
        item.run(anchor);
      };
      sub.append(b);
    }
    button.classList.add('open');
    sub.classList.remove('hidden');
    // 贴着触发项右侧展开；右边放不下就翻到左侧（和 ctx-menu 的贴边逻辑一致）
    const r = button.getBoundingClientRect();
    const w = sub.offsetWidth, h = sub.offsetHeight;
    // 与主菜单右边缘留 1px 重叠，避免中间一条空隙让人以为两个菜单不相干
    let left = r.right - 1;
    if (left + w > innerWidth - 8) left = Math.max(8, r.left - w + 1);
    let top = r.top - 4;
    if (top + h > innerHeight - 8) top = Math.max(8, innerHeight - h - 8);
    sub.style.left = left + 'px'; sub.style.top = top + 'px';
    syncOverlay();
  }
  // 标签右键菜单。图标一律内联 SVG（仓库约定：列表/工具条图标不用 emoji，
  // emoji 的字号与基线不受控，一列排下来高矮不齐）。分组用分隔线，
  // 把「收藏/复制」「新建/复制」「组」「关闭」四类动作分开。
  function openTabMenu(tabId, x, y) {
    const state = tabStore.state, tab = state.tabs.find(t => t.id === tabId) || tabStore.active, index = state.tabs.findIndex(t => t.id === tab.id);
    const faved = !!tab.url && isFav(tab.url);
    const allGroups = tabStore.groups();
    const groupOfThisTab = tab.groupId ? allGroups.find(g => g.id === tab.groupId) : null;
    // 可以并入的组：除了它自己已经在的那个（活标签组里一个标签只属于一个组）。
    const groupTargets = allGroups.filter(g => g.id !== tab.groupId);
    const rt = tabRuntime.get(tab.id) || {};
    const isMuted = !!rt.muted;
    const I = {
      star: IC('<path d="M8 2.2l1.8 3.7 4.1.6-3 2.9.7 4.1L8 11.6l-3.6 1.9.7-4.1-3-2.9 4.1-.6z"/>'),
      starOff: IC('<path d="M8 2.2l1.8 3.7 4.1.6-3 2.9.7 4.1L8 11.6l-3.6 1.9.7-4.1-3-2.9 4.1-.6z"/><path d="M2.5 2.5l11 11"/>'),
      copy: IC('<rect x="5.4" y="2.6" width="8" height="9.4" rx="1.2"/><path d="M10.6 12.2v1.2H3.4a1 1 0 0 1-1-1V5.6h1.2"/>'),
      // 刷新用「圆弧 + 箭头」，重新打开用「时钟」：两者语义本来就近，
      // 若都画成环形箭头，同一列里根本分不出是「重载当前页」还是「恢复关掉的标签」。
      // 「重新打开」用时钟最贴切 —— 用户要恢复的是「刚才那个时刻」的标签。
      refresh: IC('<path d="M13 8a5 5 0 1 1-1.6-3.7M13 3.2v3.2H9.8"/>'),
      mute: IC_AUDIO_MUTED,
      unmute: IC_AUDIO_ON,
      newTab: IC('<rect x="2.6" y="3.4" width="10.8" height="9.2" rx="1.4"/><path d="M8 6.2v4.2M5.9 8.3h4.2"/>'),
      duplicate: IC('<rect x="2.6" y="3.4" width="8" height="9.2" rx="1.2"/><path d="M5.6 3.4V2.2h7.8v9.2h-1.2"/>'),
      group: IC('<circle cx="5" cy="5.4" r="1.7"/><circle cx="11" cy="5.4" r="1.7"/><path d="M2.4 12.6c0-1.7 1.2-2.9 2.6-2.9s2.6 1.2 2.6 2.9M8.4 12.6c0-1.7 1.2-2.9 2.6-2.9s2.6 1.2 2.6 2.9"/>'),
      groupAdd: IC('<circle cx="5" cy="5.4" r="1.7"/><path d="M2.4 12.6c0-1.7 1.2-2.9 2.6-2.9s2.6 1.2 2.6 2.9"/><path d="M11.6 7v4.4M9.4 9.2h4.4"/>'),
      groupRemove: IC('<circle cx="5" cy="5.4" r="1.7"/><path d="M2.4 12.6c0-1.7 1.2-2.9 2.6-2.9s2.6 1.2 2.6 2.9"/><path d="M9.4 9.2h4.4"/>'),
      undo: IC('<circle cx="8" cy="8" r="5.2"/><path d="M8 5V8l2.3 1.5"/>'),
      closeOthers: IC('<rect x="2.6" y="3.4" width="6.4" height="8.2" rx="1.2"/><path d="M6.4 6.2l6 6M12.4 6.2l-6 6"/>'),
      closeRight: IC('<rect x="2.6" y="3.4" width="4.6" height="8.2" rx="1.2"/><path d="M10.4 6.2l2.8 2.8-2.8 2.8M7.2 3.4h1.4"/>'),
      close: IC('<path d="M3.6 3.6l8.8 8.8M12.4 3.6l-8.8 8.8"/>'),
    };
    tabMenu([
      // ① 收藏 / 复制整页地址
      faved
        ? { icon: I.starOff, label: '取消收藏', run: () => { removeFav(tab.url); renderSidebar(); renderFavBtn(); renderEmpty(); } }
        : { icon: I.star, label: '收藏此页', disabled: !tab.url, run: () => openFavPosMenu(tab.url, x, y, false, tab.title || (tab.id === tabStore.active.id ? currentTitle : '')) },
      { icon: I.copy, label: '复制网址', disabled: !tab.url, run: () => { try { navigator.clipboard.writeText(tab.url); } catch { MI.toast('复制失败', 'err'); } } },
      { separator: true },
      // ② 刷新 / 静音 / 新建 / 克隆
      { icon: I.refresh, label: '刷新此标签', disabled: !tab.url, run: () => { activateTab(tab.id); reload(); } },
      { icon: isMuted ? I.unmute : I.mute, label: isMuted ? '取消静音此标签页' : '静音此标签页', run: () => toggleTabMute(tab.id) },
      { icon: I.newTab, label: '在下方新建标签页', run: () => newTab('', '', tab.id) },
      { icon: I.duplicate, label: '复制标签页', disabled: !tab.url, run: () => newTab(tab.url, tab.title, tab.id) },
      { separator: true },
      // ③ 标签组（活标签组：一个标签只属于一个组，所以是互斥的两条路）
      groupOfThisTab
        ? { icon: I.groupRemove, label: '移出组', run: () => { const r = tabStore.removeFromGroup([tab.id]); if (!r.ok) { MI.toast(r.error, 'err'); return; } renderTabs(); renderGroups(); } }
        : {
            icon: I.groupAdd,
            label: '将标签页添加到组',
            submenu: [
              ...groupTargets.map(g => ({
                label: g.name, color: g.color,
                run: () => {
                  const r = tabStore.addToGroup(g.id, [tab.id]);
                  if (!r.ok) { MI.toast(r.error, 'err'); return; }
                  renderTabs(); renderGroups();
                },
              })),
              // anchor 是子菜单项自己的屏幕位置（见 openSubmenu），浮层贴着它出现。
              { label: '＋ 新建组', run: (anchor) => { openNewGroupPopover([tab], anchor?.x ?? x, anchor?.y ?? y); } },
            ],
          },
      { icon: I.group, label: '将所有标签加入新组…', disabled: !state.tabs.some(t => t.url), run: () => saveTabGroup(state.tabs.filter(t => t.url)) },
      { icon: tabLayout === 'horizontal' ? IC_LAYOUT_SIDE : IC_LAYOUT_TOP, label: tabLayout === 'horizontal' ? '切换为侧边垂直标签页' : '切换为顶部水平标签页', run: toggleTabLayout },
      { separator: true },
      // ④ 恢复与关闭
      { icon: I.undo, label: '重新打开关闭的标签', disabled: !state.closed.length, run: reopenTab },
      { icon: I.closeOthers, label: '关闭其他标签', disabled: state.tabs.length < 2, run: () => closeTabs(state.tabs.filter(t => t.id !== tab.id).map(t => t.id)) },
      { icon: I.closeRight, label: '关闭下方标签', disabled: index === state.tabs.length - 1, run: () => closeTabs(state.tabs.slice(index + 1).map(t => t.id)) },
      { icon: I.close, label: '关闭标签', danger: true, run: () => closeTabs([tab.id]) },
    ], x, y);
  }
  // snapshot 省略 = 保存全部已打开标签（顶部 ＋ 按钮与「将所有标签保存为一组…」）；
  // 传入 [tab] = 只把这一个标签存成新组（右键「将标签页添加到新组…」）。
  // 新建组：贴着右键位置弹出的小浮层（颜色圆点 + 组名输入 + 回车确认），
  // 不是屏幕中间的模态框 —— Edge 就是这么做的：新建组是菜单里的一个延续动作，
  // 弹一个带遮罩的居中对话框会让人以为离开了当前上下文。
  function openNewGroupPopover(snapshot, x, y) {
    const picked = (snapshot || [tabStore.active]).filter(t => t && t.url);
    if (!picked.length) { MI.toast('先把网页打开再分组', 'err'); return; }
    const menu = document.getElementById('ctx-menu');
    menu.replaceChildren();
    menu.className = 'bw-new-group-menu';
    delete menu.dataset.toolOwner;
    let color = 'blue';

    const nameInput = document.createElement('input');
    nameInput.type = 'text'; nameInput.className = 'bw-new-group-name';
    nameInput.placeholder = '组名'; nameInput.maxLength = 60;
    nameInput.value = '';
    nameInput.setAttribute('aria-label', '标签组名称');

    const row = document.createElement('div'); row.className = 'bw-color-row';
    const dots = {};
    for (const c of (window.BrowserTabs?.GROUP_COLORS || ['blue', 'cyan', 'purple', 'pink', 'green', 'yellow', 'orange', 'grey'])) {
      const dot = document.createElement('button');
      dot.type = 'button'; dot.className = 'bw-color-dot'; dot.dataset.color = c;
      dot.title = c; dot.setAttribute('aria-label', '颜色 ' + c);
      dot.classList.toggle('sel', c === color);
      dot.onclick = event => {
        event.stopPropagation();
        color = c;
        for (const [key, el] of Object.entries(dots)) el.classList.toggle('sel', key === c);
        nameInput.focus();
      };
      dots[c] = dot; row.append(dot);
    }

    const actions = document.createElement('div'); actions.className = 'bw-new-group-actions';
    const addTabBtn = document.createElement('button');
    addTabBtn.type = 'button'; addTabBtn.className = 'bw-new-group-item';
    addTabBtn.textContent = '在组中新建标签页';
    const createBtn = document.createElement('button');
    createBtn.type = 'button'; createBtn.className = 'bw-new-group-item primary';
    createBtn.textContent = '创建组';
    actions.append(addTabBtn, createBtn);

    const hint = document.createElement('div'); hint.className = 'bw-new-group-hint';
    hint.textContent = picked.length + ' 个标签 · 回车确认';

    menu.append(nameInput, row, actions, hint);

    const submit = (createInner = false) => {
      if (!menu.isConnected || menu.classList.contains('hidden')) return;
      const name = nameInput.value.trim() || '新组';
      const r = tabStore.createGroup(picked.map(t => t.id), name, color);
      menu.classList.add('hidden');
      if (!r.ok) { MI.toast(r.error, 'err'); return; }
      if (createInner) {
        // 「在组中新建标签页」：建组之后再开一个空白页并归入该组
        newTab('', '', null, r.group.id);
      } else {
        renderTabs(); renderGroups();
      }
    };
    createBtn.onclick = event => { event.stopPropagation(); submit(false); };
    addTabBtn.onclick = event => { event.stopPropagation(); submit(true); };
    nameInput.onkeydown = event => {
      event.stopPropagation();
      if (event.key === 'Enter') { event.preventDefault(); submit(false); }
      else if (event.key === 'Escape') { event.preventDefault(); menu.classList.add('hidden'); }
    };
    // 点面板外面关闭（与 ctx-menu 其它用法一致）
    const onDown = event => { if (!menu.contains(event.target)) { menu.classList.add('hidden'); document.removeEventListener('pointerdown', onDown, true); } };
    document.addEventListener('pointerdown', onDown, true);

    menu.classList.remove('hidden');
    // 贴边约束：先把宽度量出来再夹，否则 offsetWidth 还是 0（元素刚显示）。
    const pw = menu.offsetWidth || 232, ph = menu.offsetHeight || 180;
    menu.style.left = Math.max(8, Math.min(x, innerWidth - pw - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, innerHeight - ph - 8)) + 'px';
    syncOverlay();
    nameInput.focus();
  }

  // 「把标签收进一个组」：Edge 的活标签组语义 —— 标签本身被打上 groupId，
  // 不再另存一份快照。snapshot 省略 = 当前活动标签（右键单个标签 / 顶部 ＋），
  // 传入数组 = 那一批标签（「将所有标签保存为一组…」）。
  // 新建标签组：统一走贴边浮层（openNewGroupPopover），不再弹居中模态框。
  // 第二个参数是浮层出现的坐标；省略时贴着侧栏中部出现（顶部 ＋ 按钮走的路径）。
  function saveTabGroup(snapshot, x, y) {
    const picked = (snapshot || [tabStore.active]).filter(t => t && t.url);
    if (!picked.length) { MI.toast('先把网页打开再分组', 'err'); return; }
    const anchor = (vtabsExpanded ? document.querySelector('#bw-side-groups') : document.getElementById('bw-vtabs-toggle')) || document.getElementById('bw-vtabs');
    const r = anchor ? anchor.getBoundingClientRect() : null;
    openNewGroupPopover(picked,
      Number.isFinite(x) ? x : (r ? Math.round(r.left) + 12 : 40),
      Number.isFinite(y) ? y : (r ? Math.round(r.bottom) + 6 : 80));
  }
  // 点组头 = 折叠/展开，不涉及「打开」。保留这个名字给旧调用点（AI 工具 / 菜单）兜底：
  // 活标签组里「打开整组」已经没有意义了 —— 组内标签本来就在标签栏里。
  function openTabGroup(id) {
    const group = tabStore.groups().find(g => g.id === id);
    if (!group) return;
    const mates = tabStore.state.tabs.filter(t => t.groupId === id);
    if (!mates.length) { MI.toast('这个组里没有标签了', 'err'); return; }
    // 折叠状态下点「打开整组」= 展开并切到第一个标签，行为可预期。
    if (group.folded) tabStore.setGroupFolded(id, false);
    activateTab(mates[0].id);
  }
  // 组头右键：对齐 Edge 的组操作。与「标签右键」是两份菜单 —— 组有自己的生命周期
  // （重命名 / 改色 / 取消组合 / 关闭组内标签），混进标签菜单会让人分不清作用对象。
  function openGroupMenu(groupId, x, y) {
    const group = tabStore.groups().find(g => g.id === groupId);
    if (!group) return;
    const mates = tabStore.state.tabs.filter(t => t.groupId === groupId);
    tabMenu([
      { label: '新标签加入此组', run: () => newTab('', '', mates[mates.length - 1]?.id || null, groupId) },
      { label: '重命名组…', run: async () => { const name = await Modal.prompt('重命名标签组', '组名', group.name); if (!name) return; const r = tabStore.renameGroup(groupId, name); if (!r.ok) { MI.toast(r.error, 'err'); return; } renderTabs(); renderGroups(); } },
      { label: '更改颜色…', run: () => openColorPicker(groupId, x, y) },
      { label: group.folded ? '展开组' : '折叠组（不关闭标签）', run: () => { tabStore.setGroupFolded(groupId, !group.folded); renderTabs(); renderGroups(); } },
      { label: '取消组合', run: async () => { if (!await Modal.confirm('取消组合', '取消「' + group.name + '」的分组？标签会保留在标签栏里。')) return; const r = tabStore.ungroup(groupId); if (!r.ok) { MI.toast(r.error, 'err'); return; } renderTabs(); renderGroups(); } },
      { label: '关闭组内标签', danger: true, run: async () => { if (!await Modal.confirm('关闭组内标签', '关闭「' + group.name + '」里的 ' + mates.length + ' 个标签？此操作不可撤销。')) return; closeTabs(mates.map(t => t.id)); } },
    ], x, y);
  }
  // 组色选择：Edge 是一排圆点。这里用小面板而不是 Modal.prompt —— 颜色是「看一眼就选」
  // 的动作，弹一个带输入框的对话框反而更慢。
  function openColorPicker(groupId, x, y) {
    const group = tabStore.groups().find(g => g.id === groupId);
    if (!group) return;
    const menu = document.getElementById('ctx-menu');
    menu.replaceChildren();
    menu.className = 'bw-color-menu';
    delete menu.dataset.toolOwner;
    const row = document.createElement('div');
    row.className = 'bw-color-row';
    for (const color of (window.BrowserTabs?.GROUP_COLORS || ['blue', 'cyan', 'purple', 'pink', 'green', 'yellow', 'orange', 'grey'])) {
      const dot = document.createElement('button');
      dot.type = 'button'; dot.className = 'bw-color-dot'; dot.dataset.color = color;
      dot.title = color; dot.setAttribute('aria-label', '颜色 ' + color);
      dot.classList.toggle('sel', group.color === color);
      dot.onclick = event => {
        event.stopPropagation();
        const r = tabStore.setGroupColor(groupId, color);
        menu.classList.add('hidden');
        if (!r.ok) { MI.toast(r.error, 'err'); return; }
        renderTabs(); renderGroups();
      };
      row.append(dot);
    }
    menu.append(row);
    menu.classList.remove('hidden');
    menu.style.left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8)) + 'px';
    syncOverlay();
  }
  function switchSidebar(mode) {
    sidebarMode = mode;
    document.getElementById('bw-side-groups').setAttribute('aria-selected', String(mode === 'groups'));
    document.getElementById('bw-side-favorites').setAttribute('aria-selected', String(mode === 'favorites'));
    document.getElementById('bw-groups-list').classList.toggle('hidden', mode !== 'groups'); sbListEl.classList.toggle('hidden', mode !== 'favorites');
    const add = document.getElementById('bw-sb-add-folder'); add.title = mode === 'groups' ? '保存当前标签组' : '新建收藏文件夹'; add.setAttribute('aria-label', add.title);
    renderGroups(); renderSidebar(); syncVtabsScrollHint();
  }
  // 侧栏「标签组」列表：与 Edge 一样是**内联**的 —— 组头和组内标签在同一个列表里
  // 按标签的真实顺序排，未分组的标签穿插其间；组本身可以拖动改变位置。
  //
  // 之前写成「上面当前打开 / 下面标签组」两块独立区域，是理解错了：那样组的位置
  // 与标签顺序脱钩，用户拖动组时无法预期会落到哪。现在组的位置 = 它第一个成员在
  // state.tabs 里的位置，拖动组头就是把整组挪到目标位置（组内顺序不变）。
  function renderGroups() {
    const list = document.getElementById('bw-groups-list'); if (!list || !tabStore) return; list.replaceChildren();
    tabSignature();
    let groups;
    try { groups = tabStore.groups(); } catch (error) {
      MI.toast(error.message, 'err'); return;
    }
    const state = tabStore.state;
    const groupById = new Map(groups.map(g => [g.id, g]));
    // 不再画「当前打开 / 自动保留」这行说明：它占一整行高度却只说了一句
    // 用户早就知道的事（列表里当然是当前打开的标签）。组本身已经靠色条区分，
    // 不需要再额外分节。用户明确要求删掉。

    const renderedTabs = new Set(), renderedGroups = new Set();
    // 单条标签行：组内和组外共用同一套骨架，只有内边距不同。
    const tabRow = (tab, inGroup) => {
      const row = document.createElement('div');
      row.className = 'bw-session-tab' + (inGroup ? ' bw-live-tab' : '') + (tab.id === state.active ? ' active' : '');
      row.dataset.tabId = tab.id;
      row.setAttribute('role', 'button'); row.tabIndex = 0;
      const pick = () => activateTab(tab.id);
      row.onclick = pick;
      row.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(); } };
      const ico = document.createElement('span'); ico.className = 'bw-session-ico'; applyTabFavicon(ico, tab.id, IC_GLOBE, tab.url);
      const nm = document.createElement('span'); nm.className = 'bw-session-name'; nm.textContent = tab.title || '新标签页';
      const cls = document.createElement('button');
      cls.className = 'bw-session-close'; cls.innerHTML = IC_CLOSE; cls.title = '关闭标签';
      cls.setAttribute('aria-label', '关闭 ' + (tab.title || '新标签页'));
      cls.onclick = event => { event.stopPropagation(); closeTabs([tab.id]); };
      cls.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); };
      const rt = tabRuntime.get(tab.id) || {};
      const isAudible = !!rt.audible;
      const isMuted = !!rt.muted;
      if (isAudible || isMuted) {
        const audioBtn = document.createElement('button');
        audioBtn.type = 'button';
        audioBtn.className = 'bw-session-audio' + (isMuted ? ' is-muted' : '') + (isAudible ? ' is-audible' : '');
        audioBtn.innerHTML = isMuted ? IC_AUDIO_MUTED : IC_AUDIO_ON;
        const audioLabel = isMuted ? '取消静音此标签页' : '静音此标签页';
        audioBtn.title = audioLabel;
        audioBtn.setAttribute('aria-label', audioLabel);
        audioBtn.setAttribute('aria-pressed', String(isMuted));
        audioBtn.draggable = false;
        audioBtn.onclick = event => { event.stopPropagation(); toggleTabMute(tab.id); };
        audioBtn.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); };
        row.append(ico, nm, audioBtn, cls);
      } else {
        row.append(ico, nm, cls);
      }
      row.title = tab.url || '新标签页';
      row.oncontextmenu = event => { event.preventDefault(); event.stopPropagation(); openTabMenu(tab.id, event.clientX, event.clientY); };

      // 拖动：既排序也改组籍（与顶部标签栏共用 source 变量，两处拖拽互不干扰）
      row.draggable = true;
      row.addEventListener('dragstart', event => {
        draggingSessionTab = tab.id; draggingGroup = null;
        try { event.dataTransfer.setData('text/plain', tab.id); event.dataTransfer.effectAllowed = 'move'; } catch {}
        row.classList.add('dragging-src');
      });
      row.addEventListener('dragend', () => {
        draggingSessionTab = null; row.classList.remove('dragging-src'); clearSessionDropMarks();
      });
      row.addEventListener('dragover', event => {
        if (!draggingSessionTab || draggingSessionTab === tab.id) return;
        event.preventDefault(); event.stopPropagation();
        event.dataTransfer.dropEffect = 'move';
        const r = row.getBoundingClientRect();
        const after = !!r.height && event.clientY - r.top > r.height / 2;
        clearSessionDropMarks();
        row.classList.add(after ? 'drop-after' : 'drop-before');
      });
      row.addEventListener('dragleave', () => row.classList.remove('drop-before', 'drop-after'));
      row.addEventListener('drop', event => {
        event.preventDefault(); event.stopPropagation();
        const src = draggingSessionTab; draggingSessionTab = null;
        const r = row.getBoundingClientRect();
        const after = !!r.height && event.clientY - r.top > r.height / 2;
        clearSessionDropMarks();
        if (!src || src === tab.id) return;
        const movingTab = state.tabs.find(t => t.id === src);
        // 落到组籍不同的行上时连归属一起改（拖到组外标签 = 脱离）
        if (movingTab && (movingTab.groupId || null) !== (tab.groupId || null)) {
          if (tab.groupId) tabStore.addToGroup(tab.groupId, [src]);
          else tabStore.removeFromGroup([src]);
        }
        reorderAfter(src, tab.id, after);
        renderTabs(); renderGroups(); storageStatus();
      });
      return row;
    };

    const groupBox = group => {
      const mates = state.tabs.filter(t => t.groupId === group.id);
      const box = document.createElement('div');
      box.className = 'bw-live-group' + (group.folded ? ' folded' : '');
      box.dataset.groupId = group.id; box.dataset.groupColor = group.color || 'blue';
      const head = document.createElement('div'); head.className = 'bw-live-group-head';
      const caret = document.createElement('button');
      caret.className = 'bw-live-caret'; caret.type = 'button';
      caret.setAttribute('aria-expanded', String(!group.folded));
      caret.title = group.folded ? '展开组（不会关闭标签）' : '折叠组（不会关闭标签）';
      caret.innerHTML = IC('<path d="' + (group.folded ? 'M6 4l4 4-4 4' : 'M4 6l4 4 4-4') + '"/>');
      caret.onclick = event => { event.stopPropagation(); const r = tabStore.setGroupFolded(group.id, !group.folded); if (!r.ok) { MI.toast(r.error, 'err'); return; } renderTabs(); renderGroups(); };
      const dot = document.createElement('span'); dot.className = 'bw-live-dot';
      const name = document.createElement('span'); name.className = 'bw-live-name'; name.textContent = group.name; name.title = group.name;
      const count = document.createElement('span'); count.className = 'bw-live-count'; count.textContent = String(mates.length);
      const more = document.createElement('button');
      more.className = 'bw-live-more'; more.type = 'button'; more.title = '组操作';
      more.setAttribute('aria-label', '标签组操作 ' + group.name);
      more.innerHTML = IC('<circle cx="3" cy="8" r=".75"/><circle cx="8" cy="8" r=".75"/><circle cx="13" cy="8" r=".75"/>');
      const openMenu = event => { event.preventDefault(); event.stopPropagation(); openGroupMenu(group.id, event.clientX, event.clientY); };
      more.onclick = openMenu;
      const label = document.createElement('button');
      label.className = 'bw-live-label'; label.type = 'button';
      label.append(dot, name, count);
      label.title = group.name + '（' + mates.length + ' 个标签）';
      label.onclick = () => { const r = tabStore.setGroupFolded(group.id, !group.folded); if (!r.ok) { MI.toast(r.error, 'err'); return; } renderTabs(); renderGroups(); };
      head.append(caret, label, more);
      head.oncontextmenu = openMenu;
      // ── 组头拖动（pointer 实现） ────────────────────────────────────────
      // 不用 HTML5 drag 的原因：实测在本项目的 Electron + 侧栏组合里，
      // 组容器上只收到 dragstart，随后的 dragover / drop 一个都不来
      // （页面内埋的监听只记到 ["armed","dragstart"]），组永远换不了位。
      // pointer 拖拽不依赖 dataTransfer，也不受子元素是 <button> 的影响
      // —— 原来把 draggable 放在 head 上时，点在按钮上连 dragstart 都不触发。
      //
      // 进入条件：按住后移动超过 4px（避免和单击折叠冲突）。
      // 落点判定：elementFromPoint 找最近的 .bw-live-group / .bw-session-tab。
      head.addEventListener('pointerdown', event => {
        if (event.button !== 0 || event.target.closest('.bw-live-more')) return;
        const startX = event.clientX, startY = event.clientY;
        let active = false;
        const sameRow = el => el?.closest('.bw-session-tab');
        const move = ev => {
          if (!active) {
            if (Math.abs(ev.clientY - startY) < 4 && Math.abs(ev.clientX - startX) < 4) return;
            active = true;
            draggingGroup = group.id; draggingSessionTab = null;
            box.classList.add('dragging-src');
            document.body.classList.add('bw-group-dragging');
          }
          ev.preventDefault();
          // ⚠ 不用 elementFromPoint 找 .bw-live-group：纵向拖动时指针常常仍落在
          // 被拖的那个组上，命中自己就被 `!== box` 滤掉，于是永远没有落点标记
          // —— 用户看到的是「拖了但毫无反应」。改成按 Y 坐标找最近的「别的组」。
          clearSessionDropMarks();
          const others = [...document.querySelectorAll('.bw-live-group')].filter(g => g !== box);
          let best = null, bestDist = Infinity;
          for (const g of others) {
            const r = g.getBoundingClientRect();
            const d = ev.clientY < r.top ? r.top - ev.clientY : ev.clientY > r.bottom ? ev.clientY - r.bottom : 0;
            if (d < bestDist) { bestDist = d; best = g; }
          }
          if (best) {
            const r = best.getBoundingClientRect();
            best.classList.add(ev.clientY > r.top + r.height / 2 ? 'drop-after' : 'drop-before');
            return;
          }
          // 没有别的组：找组外标签行作为落点
          const rows = [...document.querySelectorAll('#bw-groups-list .bw-session-tab')].filter(r => !box.contains(r));
          let bestRow = null, bestRowDist = Infinity;
          for (const r of rows) {
            const b = r.getBoundingClientRect();
            const d = ev.clientY < b.top ? b.top - ev.clientY : ev.clientY > b.bottom ? ev.clientY - b.bottom : 0;
            if (d < bestRowDist) { bestRowDist = d; bestRow = r; }
          }
          if (bestRow) {
            const b = bestRow.getBoundingClientRect();
            bestRow.classList.add(ev.clientY > b.top + b.height / 2 ? 'drop-after' : 'drop-before');
          }
        };
        const up = ev => {
          document.removeEventListener('pointermove', move, true);
          document.removeEventListener('pointerup', up, true);
          document.body.classList.remove('bw-group-dragging');
          box.classList.remove('dragging-src');
          if (!active) { draggingGroup = null; return; }
          draggingGroup = null;
          clearSessionDropMarks();
          // 与 move 用同一套「按 Y 找最近组」的判定：不用 elementFromPoint ——
          // 拖动时指针常常仍在被拖的组上，命中自己就找不到落点（jsdom 下更是全 0）。
          const others = [...document.querySelectorAll('.bw-live-group')].filter(g => g !== box);
          let best = null, bestDist = Infinity;
          for (const g of others) {
            const r = g.getBoundingClientRect();
            const d = ev.clientY < r.top ? r.top - ev.clientY : ev.clientY > r.bottom ? ev.clientY - r.bottom : 0;
            if (d < bestDist) { bestDist = d; best = g; }
          }
          if (best) {
            const r = best.getBoundingClientRect();
            const after = ev.clientY > r.top + r.height / 2;
            moveGroupTo(group.id, best.dataset.groupId, after);
            renderTabs(); renderGroups(); storageStatus();
            return;
          }
          // 没有别的组：找组外标签行作为落点
          const rows = [...document.querySelectorAll('#bw-groups-list .bw-session-tab')].filter(r => !box.contains(r));
          let bestRow = null, bestRowDist = Infinity;
          for (const r of rows) {
            const b = r.getBoundingClientRect();
            const d = ev.clientY < b.top ? b.top - ev.clientY : ev.clientY > b.bottom ? ev.clientY - b.bottom : 0;
            if (d < bestRowDist) { bestRowDist = d; bestRow = r; }
          }
          if (bestRow) {
            const b = bestRow.getBoundingClientRect();
            moveGroupToTab(group.id, bestRow.dataset.tabId, ev.clientY > b.top + b.height / 2);
            renderTabs(); renderGroups(); storageStatus();
          }
        };
        document.addEventListener('pointermove', move, true);
        document.addEventListener('pointerup', up, true);
      });

      // ⚠ 这里**绝不能**再设 box.draggable：原生 HTML5 drag 会在 pointerdown 之后
      // 抢先启动，并在用户真正拖动前就把 dragend 发到屏幕外
      // （实测事件序列：pointerdown → pointermove → dragstart → dragend@1111,745，
      //  我的 pointer 逻辑还没过 4px 阈值就被打断，于是永远拖不动）。
      // 组头的移动只走下面这套 pointer 实现。
      box.draggable = false;
      head.setAttribute('draggable', 'false');
      for (const el of head.querySelectorAll('button,span')) el.draggable = false;
      // 仍保留 dragover/drop 的接收能力：标签行拖进组头时要把标签并入本组。
      // 这条路径由标签行的 HTML5 drag 触发，与组自身的拖动无关。
      const onOver = event => {
        if (!draggingSessionTab) return;
        event.preventDefault(); event.stopPropagation();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        clearSessionDropMarks();
        box.classList.add('drop-into-group');
      };
      const onDrop = event => {
        if (!draggingSessionTab) return;
        event.preventDefault(); event.stopPropagation();
        box.classList.remove('drop-into-group');
        const src = draggingSessionTab; draggingSessionTab = null; clearSessionDropMarks();
        const movingTab = state.tabs.find(t => t.id === src);
        if (movingTab && movingTab.groupId !== group.id) {
          tabStore.addToGroup(group.id, [src]);
          renderTabs(); renderGroups(); storageStatus();
        }
      };
      box.addEventListener('dragover', onOver);
      head.addEventListener('dragover', onOver);
      box.addEventListener('dragleave', event => {
        if (event.relatedTarget && box.contains(event.relatedTarget)) return;
        box.classList.remove('drop-into-group');
      });
      box.addEventListener('drop', onDrop);
      head.addEventListener('drop', onDrop);
      box.append(head);
      if (!group.folded) for (const tab of mates) box.append(tabRow(tab, true));
      return box;
    };

    // 按 state.tabs 的顺序走：遇到组就整组画出并跳过其全部成员，
    // 于是组在列表里的位置 = 它第一个成员的位置，与标签栏顺序一致。
    for (const tab of state.tabs) {
      const group = tab.groupId ? groupById.get(tab.groupId) : null;
      if (group) {
        if (renderedGroups.has(group.id)) continue;
        renderedGroups.add(group.id);
        // ⚠ 必须把组内每个成员都记进 renderedTabs：否则下面的兜底循环
        // 会把它们当成「还没画过」再画一遍，出现同一个标签在组里和组外各一条
        // （实测截图里 b.test 就是这么重复的）。
        for (const mate of state.tabs) if (mate.groupId === group.id) renderedTabs.add(mate.id);
        list.append(groupBox(group));
        continue;
      }
      if (renderedTabs.has(tab.id)) continue;
      renderedTabs.add(tab.id);
      list.append(tabRow(tab, false));
    }
    // 兜底：groupId 指向已不存在的组时仍画成普通标签，别让标签凭空消失。
    for (const tab of state.tabs) {
      if (renderedTabs.has(tab.id)) continue;
      renderedTabs.add(tab.id);
      list.append(tabRow(tab, false));
    }
  }
  const editorCollapsed = () => document.body.classList.contains('editor-collapsed');
  const activeLoadError = () => tabRuntime.get(tabStore?.active.id)?.err;
  let nativeMounted = false, suppressAutoMount = false, lastSentBounds = null, mountSeq = 0;
  let uiBatchDepth = 0, uiBatchSyncOverlay = false, uiBatchSyncBounds = false;
  function batchUiUpdate(fn) {
    uiBatchDepth++;
    try {
      return fn();
    } finally {
      uiBatchDepth--;
      if (uiBatchDepth === 0) {
        const doOverlay = uiBatchSyncOverlay;
        const doBounds = uiBatchSyncBounds;
        uiBatchSyncOverlay = false;
        uiBatchSyncBounds = false;
        if (doOverlay) syncOverlay();
        if (doBounds && !overlayHid) syncBounds();
      }
    }
  }
  function normBounds(rect) {
    if (!rect) return null;
    return {
      x: Math.round(rect.x), y: Math.round(rect.y),
      width: Math.max(0, Math.round(rect.width)), height: Math.max(0, Math.round(rect.height)),
    };
  }
  function sameBounds(a, b) {
    return !!(a && b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);
  }

  function hasRealViewLayout() {
    if (!viewEl) return false;
    // jsdom 无排版引擎，未显式 mock getBoundingClientRect 时恒返回 0x0；
    // 真实窗口及显式 mock 了矩形的测试才启用非零宽高门禁。
    return !/jsdom/i.test(navigator.userAgent || '') ||
      Object.prototype.hasOwnProperty.call(viewEl, 'getBoundingClientRect');
  }
  function hasViewArea() {
    if (!viewEl) return false;
    if (!hasRealViewLayout()) return true;
    const r = viewEl.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }
  function computeViewBounds() {
    if (!viewEl) return null;
    const r = viewEl.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return { x: r.x, y: r.y, width: 0, height: 0 };
    const notice = document.getElementById('message-overlay')?.getBoundingClientRect();
    const overlaps = notice?.height > 0 && notice.left < r.right && notice.right > r.left && notice.top < r.bottom && notice.bottom > r.top;
    const height = overlaps ? Math.max(1, Math.min(r.height, notice.top - r.top - 8)) : r.height;
    return { x: r.x, y: r.y, width: r.width, height };
  }
  function shouldMountNativeView() {
    if (!visible) return false;
    if (typeof window.App?.getTool === 'function' && window.App.getTool() !== 'browser') return false;
    if (!panel || panel.classList.contains('hidden')) return false;
    if (editorCollapsed()) return false;
    if (overlayOpen()) return false;
    const isBlank = tabStore ? !tabStore.active?.url : !hasPage;
    if (isBlank || activeLoadError()) return false;
    if (!viewEl || viewEl.classList.contains('hidden')) return false;
    if (!hasViewArea()) return false;
    return true;
  }

  function syncBounds() {
    if (uiBatchDepth > 0) { uiBatchSyncBounds = true; return; }
    if (overlayHid) return;
    if (overlayOpen()) { syncOverlay(); return; }
    const b = B(); if (!b) return;
    const isBlank = tabStore ? !tabStore.active?.url : !hasPage;
    if (!visible || (typeof window.App?.getTool === 'function' && window.App.getTool() !== 'browser') ||
      !panel || panel.classList.contains('hidden') || editorCollapsed() || isBlank ||
      activeLoadError() || !viewEl || viewEl.classList.contains('hidden')) {
      if (nativeMounted) {
        nativeMounted = false;
        lastSentBounds = null;
        Promise.resolve(b.viewHide({ snapshot: false })).catch(() => {});
      }
      return;
    }
    const r = viewEl.getBoundingClientRect();
    // 占位区被侧栏挤没时直接摘除原生视图，不要发送 0x0 bounds 压成黑块。
    if (r.width < 2 || r.height < 2) {
      if (hasRealViewLayout() && nativeMounted) {
        nativeMounted = false;
        lastSentBounds = null;
        Promise.resolve(b.viewHide({ snapshot: false })).catch(() => {});
      }
      return;
    }
    if (!nativeMounted && shouldMountNativeView()) {
      const tab = tabStore?.active;
      mountView(tab && !mountedTabs.has(tab.id) ? tab.url : null, false);
      return;
    }
    // 网页的原生视图盖在 HTML 上方。提示出现时让出底部空间，网页其余区域仍可操作。
    const notice = document.getElementById('message-overlay')?.getBoundingClientRect();
    const overlaps = notice?.height > 0 && notice.left < r.right && notice.right > r.left && notice.top < r.bottom && notice.bottom > r.top;
    const height = overlaps ? Math.max(1, Math.min(r.height, notice.top - r.top - 8)) : r.height;
    const nextRect = { x: r.x, y: r.y, width: r.width, height };
    const nextNorm = normBounds(nextRect);
    if (sameBounds(lastSentBounds, nextNorm)) return;
    lastSentBounds = nextNorm;
    b.viewBounds(nextRect);
  }
  // 容器刚从 display:none 恢复时 rect 要下一帧才有效
  function mountView(url, focusPage = true) {
    if (suppressAutoMount) return;
    const b = B();
    if (!b) return;
    const tabId = tabStore?.active.id;
    if (!shouldMountNativeView()) {
      if (url && tabId) mountedTabs.delete(tabId);
      if (visible && hasPage && !editorCollapsed() && !activeLoadError() && overlayOpen()) {
        if (!overlayHid) overlayHid = visualizationOpen() ? 'visualization' : (dragOverlayOpen() ? 'drag' : true);
      }
      if (nativeMounted || !nativeDetachedConfirmed || overlayOpen() || !visible || editorCollapsed() || activeLoadError()) {
        forceDetachNativeView();
      }
      return;
    }
    const bounds = computeViewBounds();
    const validBounds = bounds && bounds.width > 0 && bounds.height > 0 ? bounds : undefined;
    const focusOnLoad = url && !keepHostFocus.delete(tabId) && focusPage;
    if (tabId) mountedTabs.add(tabId);
    nativeMounted = true;
    nativeDetachedConfirmed = false;
    lastSentBounds = validBounds ? normBounds(validBounds) : null;
    const seq = ++mountSeq;
    const mountOverlayRev = overlayRevision;
    const dropBridgeSnapshot = () => {
      if (overlayImage && !overlayHid && overlayRevision === mountOverlayRev) clearOverlayImage();
    };
    const isJsdom = /jsdom/i.test(navigator.userAgent || '');
    Promise.resolve(b.viewOpen(url || null, tabId, validBounds)).then(r => {
      if (seq !== mountSeq || overlayOpen() || overlayHid || !shouldMountNativeView()) {
        if ((overlayOpen() || overlayHid) && !overlayHideInFlight) {
          forceDetachNativeView();
        }
        return;
      }
      if (r?.blockedBySpace) {
        nativeMounted = false; nativeDetachedConfirmed = true; lastSentBounds = null; mountedTabs.delete(tabId);
        dropBridgeSnapshot();
        return;
      }
      if (r?.error) {
        nativeMounted = false; nativeDetachedConfirmed = true; lastSentBounds = null; mountedTabs.delete(tabId);
        dropBridgeSnapshot();
        if (tabStore?.active.id === tabId) showError(r.error, true);
        return;
      }
      const finishRestore = () => {
        if (seq !== mountSeq || overlayOpen() || overlayHid || !shouldMountNativeView()) {
          if ((overlayOpen() || overlayHid) && !overlayHideInFlight) {
            forceDetachNativeView();
          }
          return;
        }
        syncBounds();
        dropBridgeSnapshot();
        if (focusOnLoad && shouldMountNativeView() && tabStore?.active.id === tabId) b.viewNav('focus');
      };
      if (isJsdom) requestAnimationFrame(finishRestore);
      else requestAnimationFrame(() => requestAnimationFrame(finishRestore));
    }).catch(error => {
      if (seq !== mountSeq) return;
      nativeMounted = false; nativeDetachedConfirmed = true; lastSentBounds = null; mountedTabs.delete(tabId);
      dropBridgeSnapshot();
      if (tabStore?.active.id === tabId) showError(error.message, true);
    });
  }

  // ---------- HTML 浮层遮挡规避 ----------
  // WebContentsView 是原生层，永远盖在窗口 HTML 之上：Modal 弹窗 / ctx-menu 右键菜单 / 各类浮层
  // 只有真正覆盖 #browser-view 时才摘除（且先画快照再摘除），落在左侧栏/右侧 AI 面板等非重叠区的浮层绝不打扰网页。
  const themePickerOpen = () => document.getElementById('theme-menu')?.hidden === false;
  const visualizationOpen = () => {
    try { return !!document.querySelector('.ai-visualization-surface:popover-open'); } catch { return false; }
  };
  const dragOverlayOpen = () => {
    try { return !!document.querySelector('.resize-drag-overlay, .study-center-drag-overlay, .editor-pane-drag-overlay'); } catch { return false; }
  };
  function dshPopoverOpen() {
    const pop = document.getElementById('ai-dsh-popover');
    if (!pop || pop.hidden || pop.closest('.hidden, [hidden]')) return false;
    const anchor = pop.closest('.ai-dsh-anchor');
    const shown =
      !!(anchor && (anchor.matches(':hover') || anchor.matches(':focus-within'))) ||
      pop.style.display === 'block' ||
      (!/jsdom/i.test(navigator.userAgent || '') && (() => {
        const cs = getComputedStyle(pop);
        return cs.display !== 'none' && cs.visibility !== 'hidden';
      })());
    return shown && overlapsBrowserView(pop);
  }
  const OVERLAY_SELECTORS = [
    '#modal-mask:not(.hidden)',
    '#ctx-menu:not(.hidden)',
    '#ctx-submenu:not(.hidden)',
    '#bw-dd:not(.hidden)',
    '#bw-proxy-settings:not([hidden])',
    '#theme-menu:not([hidden])',
    '#space-switcher-menu:not([hidden])',
    '#toolbar-more-pop:not([hidden]):not(.hidden)',
    '#tree-hide-menu:not([hidden])',
    '.proj-all-menu:not(.hidden):not([hidden])',
    '.proj-menu:not(.hidden):not([hidden])',
    'dialog[open]',
    '.resize-drag-overlay',
    '.study-center-drag-overlay',
    '.editor-pane-drag-overlay',
    '.git-float-menu',
    '.diagram-context-menu',
    '.img-lightbox',
    '.svg-fullscreen',
    '.md-table-fullscreen',
    '.ai-reading-pop:not([hidden]):not(.hidden)',
    '.ai-perm-pop:not([hidden]):not(.hidden)',
    '.ai-engine-pop:not([hidden]):not(.hidden)',
    '.ai-ctx-pop:not([hidden]):not(.hidden)',
    '.ai-at-pop:not([hidden]):not(.hidden)',
    '.reader-setting-popover:not([hidden]):not(.hidden)',
    'details[open] > .reader-more-menu:not([hidden]):not(.hidden)',
    '.reader-context-menu:not([hidden]):not(.hidden)',
    '.remote-file-menu:not([hidden]):not(.hidden)',
    '.remote-ops-menu:not(.hidden):not([hidden])',
    '.remote-ops-dlg-mask:not(.hidden)',
    '.remote-drawer-mask:not(.hidden)',
    '#statusbar.sb-fonts-open',
    'body:not(.browser-fullscreen):not(.editor-fullscreen).chrome-autohide-top.chrome-peek-top #toolbar',
    'body:not(.browser-fullscreen):not(.editor-fullscreen).chrome-autohide-left.chrome-peek-left #tool-strip',
  ];
  // 所有定位式/局部浮层均按真实几何交集判定：仅与 #browser-view 有交集时才摘除原生视图
  const GEOM_OVERLAY_SELECTORS = new Set([
    '#ctx-menu:not(.hidden)',
    '#ctx-submenu:not(.hidden)',
    '#bw-dd:not(.hidden)',
    '#bw-proxy-settings:not([hidden])',
    '#theme-menu:not([hidden])',
    '#space-switcher-menu:not([hidden])',
    '#toolbar-more-pop:not([hidden]):not(.hidden)',
    '#tree-hide-menu:not([hidden])',
    '.proj-all-menu:not(.hidden):not([hidden])',
    '.proj-menu:not(.hidden):not([hidden])',
    '.git-float-menu',
    '.diagram-context-menu',
    '.ai-reading-pop:not([hidden]):not(.hidden)',
    '.ai-perm-pop:not([hidden]):not(.hidden)',
    '.ai-engine-pop:not([hidden]):not(.hidden)',
    '.ai-ctx-pop:not([hidden]):not(.hidden)',
    '.ai-at-pop:not([hidden]):not(.hidden)',
    '.reader-setting-popover:not([hidden]):not(.hidden)',
    'details[open] > .reader-more-menu:not([hidden]):not(.hidden)',
    '.reader-context-menu:not([hidden]):not(.hidden)',
    '.remote-file-menu:not([hidden]):not(.hidden)',
    '.remote-ops-menu:not(.hidden):not([hidden])',
    '.remote-drawer-mask:not(.hidden)',
    '#statusbar.sb-fonts-open',
    'body:not(.browser-fullscreen):not(.editor-fullscreen).chrome-autohide-top.chrome-peek-top #toolbar',
    'body:not(.browser-fullscreen):not(.editor-fullscreen).chrome-autohide-left.chrome-peek-left #tool-strip',
  ]);
  function overlapsBrowserView(el) {
    if (!el || !viewEl) return true;
    const raw = el.getBoundingClientRect();
    const vr = viewEl.getBoundingClientRect();
    // 未完成布局或测试环境（0x0）保守视为重叠，防止浮层被原生视图盖住
    if (!raw || !vr || raw.width <= 0 || raw.height <= 0 || vr.width <= 0 || vr.height <= 0) return true;
    let r = raw;
    if (!Object.prototype.hasOwnProperty.call(el, 'getBoundingClientRect')) {
      if (el.id === 'toolbar' && document.body.classList.contains('chrome-peek-top') && raw.bottom < raw.height) {
        r = { left: 0, right: Math.max(raw.right, window.innerWidth), top: 0, bottom: raw.height };
      } else if (el.id === 'tool-strip' && document.body.classList.contains('chrome-peek-left') && raw.right < raw.width) {
        r = { left: 0, right: raw.width, top: raw.top, bottom: raw.bottom };
      }
    }
    return r.left < vr.right && r.right > vr.left && r.top < vr.bottom && r.bottom > vr.top;
  }
  function overlayOpen() {
    if (visualizationOpen() || dshPopoverOpen()) return true;
    return OVERLAY_SELECTORS.some(sel => {
      try {
        if (GEOM_OVERLAY_SELECTORS.has(sel)) {
          const els = document.querySelectorAll(sel);
          if (!els.length) return false;
          for (const el of els) if (overlapsBrowserView(el)) return true;
          return false;
        }
        return !!document.querySelector(sel);
      } catch { return false; }
    });
  }
  let overlayHid = false; // 当前因浮层主动摘掉 view（与面板自身隐藏区分开）
  let nativeDetachedConfirmed = true; // 仅在主进程确认 detached !== false 后置 true，防止 deferDetach 三跳中断留黑屏/穿透
  let overlayHideInFlight = false;
  let overlayRevision=0,overlayImage=null;
  function clearOverlayImage(){overlayRevision++;overlayImage?.remove();overlayImage=null;}
  function forceDetachNativeView(focus = false) {
    const b = B();
    nativeMounted = false;
    lastSentBounds = null;
    if (!b) { nativeDetachedConfirmed = true; return; }
    overlayHideInFlight = true;
    const opts = focus ? { snapshot: false, focus: true } : { snapshot: false };
    Promise.resolve(b.viewHide(opts)).then(() => {
      overlayHideInFlight = false;
      if (!nativeMounted) nativeDetachedConfirmed = true;
    }).catch(() => {
      overlayHideInFlight = false;
    });
  }
  function waitSnapshotPainted(img) {
    const isJsdom = /jsdom/i.test(navigator.userAgent || '');
    const decoded = typeof img?.decode === 'function'
      ? Promise.race([
          img.decode().catch(() => {}),
          new Promise(resolve => setTimeout(resolve, 60)),
        ])
      : Promise.resolve();
    return decoded.then(() => new Promise(resolve => {
      if (typeof requestAnimationFrame === 'function') {
        if (isJsdom) requestAnimationFrame(() => resolve());
        else requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      } else {
        setTimeout(resolve, 0);
      }
    }));
  }
  function syncEditorVisibility() {
    if (!visible || !hasPage) return;
    if (editorCollapsed()) {
      clearOverlayImage();
      overlayHid = false;
      forceDetachNativeView();
    } else if (overlayOpen()) {
      syncOverlay();
    } else {
      overlayHid = false;
      const tab = tabStore?.active;
      mountView(tab && !mountedTabs.has(tab.id) ? tab.url : null, false);
    }
  }

  function syncOverlay() {
    if (uiBatchDepth > 0) { uiBatchSyncOverlay = true; return; }
    if (!visible || !hasPage || editorCollapsed() || activeLoadError()) return;
    const b = B(); if (!b) return;
    if (overlayOpen()) {
      // 立即作废一切在途的 mountView 异步回调，防止旧 viewOpen 后发先至重新盖住弹窗/菜单
      mountSeq++;
      const immediateKind = visualizationOpen() ? 'visualization' : (dragOverlayOpen() ? 'drag' : null);
      if (immediateKind) {
        if (overlayHid !== immediateKind || (!nativeDetachedConfirmed && !overlayHideInFlight)) {
          overlayHid = immediateKind;
          clearOverlayImage();
          // 大图预览与拖拽遮罩需立刻让位，不能等截图以免吞掉拖拽鼠标事件或挡住预览
          forceDetachNativeView();
        }
      } else if (!overlayHid) {
        overlayHid = true;
        nativeMounted = false;
        lastSentBounds = null;
        overlayHideInFlight = true;
        const revision = ++overlayRevision;
        const wantFocus = !themePickerOpen() && !proxySettingsOpen() && (!ddEl || ddEl.classList.contains('hidden'));
        const sendStage2Hide = () => {
          if (!visible || !overlayOpen() || nativeDetachedConfirmed) return;
          overlayHideInFlight = true;
          Promise.resolve(b.viewHide({ snapshot: false, focus: wantFocus })).then(() => {
            overlayHideInFlight = false;
            if (!nativeMounted) nativeDetachedConfirmed = true;
          }).catch(() => {
            overlayHideInFlight = false;
          });
        };
        Promise.resolve(b.viewHide({ snapshot: true, deferDetach: true, focus: wantFocus })).then(async result => {
          overlayHideInFlight = false;
          if (result?.detached !== false) {
            if (!nativeMounted) nativeDetachedConfirmed = true;
          }
          if (revision !== overlayRevision || !visible || !overlayHid || !overlayOpen()) {
            // 即使期间 revision 变更，只要此刻浮层仍开着且主进程尚未摘除视图，必须补发二阶段摘除
            if (result?.detached === false && visible && overlayOpen() && !nativeDetachedConfirmed) {
              sendStage2Hide();
            }
            return;
          }
          if (result?.image) {
            overlayImage?.remove();
            const img = document.createElement('img');
            img.className = 'bw-overlay-snapshot';
            img.alt = '';
            img.setAttribute('aria-hidden', 'true');
            img.src = result.image;
            overlayImage = img;
            viewEl.append(img);
            if (result.detached === false) {
              // 等快照解码绘制到背景层后再摘除 WebContentsView，彻底消除露底黑闪
              await waitSnapshotPainted(img);
              if (!visible || !overlayOpen() || nativeDetachedConfirmed) return;
              sendStage2Hide();
            }
          } else if (result?.detached === false) {
            sendStage2Hide();
          }
        }).catch(() => {
          overlayHideInFlight = false;
          if (visible && overlayOpen() && !nativeDetachedConfirmed) {
            sendStage2Hide();
          }
        });
      } else if (!nativeDetachedConfirmed && !overlayHideInFlight) {
        // 兜底：若 overlayHid 已置位但主进程尚未确认摘除，立即补发无快照摘除
        forceDetachNativeView();
      }
    } else if (overlayHid) {
      overlayHid = false;
      overlayRevision++; // 作废未落地的旧隐藏截图回调，但保留当前已贴上的快照直到原生视图重新挂回，消除空底闪烁
      if (shouldMountNativeView()) {
        mountView(tabStore && !mountedTabs.has(tabStore.active.id) ? tabStore.active.url : null);
      } else {
        clearOverlayImage();
      }
    }
  }

  // ---------- 主进程状态回推 ----------
  function onState(s) {
    if (!s) return;
    if (s.tabId && tabStore) {
      // 只有一个 store 了（标签全局），但仍按 tabId 反查一次：
      // 状态回推可能对应已关闭的标签，那种情况直接丢掉，别去污染活动标签。
      if (!tabStore.state.tabs.some(t => t.id === s.tabId)) return;
      const prevRuntime = tabRuntime.get(s.tabId) || {};
      const prevTab = tabStore.state.tabs.find(t => t.id === s.tabId);
      const originChanged = !!(s.navigated && !s.inPage && s.url && urlOrigin(s.url) !== urlOrigin(prevRuntime.url || prevTab?.url));
      const nextAudible = s.audible !== undefined ? !!s.audible : !!prevRuntime.audible;
      const nextMuted = s.muted !== undefined ? !!s.muted : !!prevRuntime.muted;
      const runtime = {...prevRuntime, ...s, audible: nextAudible, muted: nextMuted};
      if (originChanged && s.favicon === undefined && s.favicons === undefined) {
        delete runtime.favicon;
        delete runtime.favicons;
      }
      if (s.navigated) {
        delete runtime.err;
        delete runtime.crashed;
      }
      if (s.crashed) {
        // 渲染进程崩溃后清掉 mountedTabs 标记，切回或重试时才能带 URL 重建而非卡在 about:blank
        mountedTabs.delete(s.tabId);
      }
      tabRuntime.set(s.tabId, runtime);
      const patch = {};
      if (s.navigated && s.url && BrowserTabs.validURL(s.url) && s.url !== prevTab?.url) patch.url = s.url;
      if (s.err && s.failedUrl && BrowserTabs.validURL(s.failedUrl) && s.failedUrl !== prevTab?.url) patch.url = s.failedUrl;
      if (s.title && s.title !== prevTab?.title) patch.title = s.title;
      const patchChanged = Object.keys(patch).length > 0;
      if (patchChanged) { tabStore.update(s.tabId, patch); storageStatus(); }
      const tabVisualChanged = patchChanged || originChanged ||
        prevRuntime.loading !== runtime.loading || prevRuntime.err !== runtime.err ||
        !!prevRuntime.audible !== nextAudible || !!prevRuntime.muted !== nextMuted ||
        s.favicon !== undefined || s.favicons !== undefined;
      if (tabVisualChanged) { renderTabs(); renderGroups(); }
      if (s.tabId !== tabStore.active.id) return;
    }
    if(s.colorSchemeError)MI.toast('网页深色未生效：'+s.colorSchemeError,'err');
    if(s.actionError)MI.toast(s.actionError,'err');
    if(s.fullscreen!=null){if(!s.fullscreen){fullscreenWanted=false;applyFullscreen(false);}else if(visible&&fullscreenWanted)applyFullscreen(true);}
    if(s.htmlFullscreen!=null)applyHtmlFullscreen(!!s.htmlFullscreen);
    if (s.err) {
      if (s.failedUrl && BrowserTabs.validURL(s.failedUrl)) {
        currentUrl = s.failedUrl;
        if (document.activeElement !== urlInput) urlInput.value = currentUrl;
        renderDefaultButton();
      }
      showError(s.err, true, !!s.crashed);
      return;
    }
    if (tabStore && !s.tabId) {
      const patch = {};
      if (s.navigated && s.url && BrowserTabs.validURL(s.url)) patch.url = s.url;
      if (s.title) patch.title = s.title;
      const prev = tabRuntime.get(tabStore.active.id) || {};
      const audioPatch = s.audible !== undefined || s.muted !== undefined;
      if (s.favicon !== undefined || s.favicons !== undefined || audioPatch) {
        tabRuntime.set(tabStore.active.id, {
          ...prev,
          ...(s.favicon !== undefined ? { favicon: s.favicon } : {}),
          ...(s.favicons !== undefined ? { favicons: s.favicons } : {}),
          ...(s.audible !== undefined ? { audible: !!s.audible } : {}),
          ...(s.muted !== undefined ? { muted: !!s.muted } : {}),
        });
      }
      if (Object.keys(patch).length) { tabStore.update(tabStore.active.id, patch); storageStatus(); }
      const activeAudioChanged = (s.audible !== undefined && !!s.audible !== !!prev.audible) || (s.muted !== undefined && !!s.muted !== !!prev.muted);
      if (s.favicon !== undefined || s.favicons !== undefined || Object.keys(patch).length || activeAudioChanged) { renderTabs(); renderGroups(); }
    }
    if (s.navigated && s.url) {
      currentUrl = s.url;
      renderDefaultButton();
      if (document.activeElement !== urlInput) urlInput.value = currentUrl;
      const errorPage = document.getElementById('browser-error');
      if (!errorPage.classList.contains('hidden')) {
        errorPage.classList.add('hidden');
        if (shouldMountNativeView()) mountView(null, false);
        else if (visible && !editorCollapsed() && overlayOpen()) syncOverlay();
      }
      if (!s.inPage && !s.remount) addHistory(currentUrl, currentTitle);
    }
    if (s.title != null) {
      currentTitle = s.title;
      // 同步最近一条历史的标题
      const list = history();
      if (list[0] && list[0].url === currentUrl) { list[0].title = currentTitle; saveJSON(HISTORY_KEY, list); }
      // 收藏名称只在收藏当下记录或通过右键「重命名」修改，不再随页面状态回推覆盖：
      // 否则加载瞬间 Chromium 返回裸域名/IP 或切页竞态旧标题会反复把收藏名改乱。
    }
    if (s.canBack != null) document.getElementById('bw-back').disabled = !s.canBack;
    if (s.canFwd != null) document.getElementById('bw-fwd').disabled = !s.canFwd;
    renderFavBtn();
    if (s.loading != null) {
      if (s.loading) setProg('35%');
      else {
        const w = progEl().style.width;
        if (w && w !== '0' && w !== '0px' && w !== '0%') {
          setProg('100%');
          setTimeout(() => { if (progEl().style.width === '100%') setProg('0'); }, 250);
        }
      }
    }
    if (s.progress != null) setProg(Math.round(Math.max(0, Math.min(1, Number(s.progress) || 0)) * 100) + '%');
  }
  const progEl = () => document.getElementById('bw-prog');
  const setProg = (w) => { progEl().style.width = w; };

  function showError(msg, notify = false, crashed = false) {
    const tabId = tabStore?.active.id;
    if (tabId) {
      if (crashed) mountedTabs.delete(tabId);
      const prev = tabRuntime.get(tabId) || {};
      tabRuntime.set(tabId, { ...prev, err: msg, loading: false, crashed: !!crashed, ...(crashed ? { audible: false } : {}) });
    }
    document.getElementById('bw-err-msg').textContent = '页面未载入';
    const subEl = document.querySelector('#browser-error .be-sub');
    if (subEl) subEl.textContent = crashed ? '网页进程意外终止，点击重试即可恢复' : '检查网址或网络连接后重试';
    document.getElementById('browser-empty').classList.add('hidden');
    viewEl.classList.remove('hidden');
    document.getElementById('browser-error').classList.remove('hidden');
    setProg('0');
    // 原生视图盖在渲染层上方，摘掉后才能操作错误页；保留实例和导航历史。
    overlayHid = false;
    nativeMounted = false;
    lastSentBounds = null;
    clearOverlayImage();
    if (visible) B()?.viewHide({ snapshot: false });
    if (notify) MI.toast('页面加载失败：' + msg, 'err');
  }
  let lastFavStateKey = '';
  function renderFavBtn() {
    const fav = currentUrl ? favs().find((x) => x.url === currentUrl) : null;
    const faved = !!fav;
    const nextTitle = fav ? '取消收藏：' + (fav.title || currentTitle || currentUrl) : '收藏当前页';
    const nextKey = (faved ? '1:' : '0:') + nextTitle;
    if (lastFavStateKey === nextKey && favBtn.querySelector('svg.ic')) return;
    lastFavStateKey = nextKey;
    if (!favBtn.querySelector('svg.ic')) {
      favBtn.innerHTML = '<span class="sr-only">' + (faved ? '★' : '☆') + '</span><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2l1.85 3.75 4.14.6-3 2.92.71 4.13L8 11.45 4.3 13.4l.71-4.13-3-2.92 4.14-.6z"/></svg>';
    } else {
      const sr = favBtn.querySelector('.sr-only');
      if (sr) sr.textContent = faved ? '★' : '☆';
    }
    favBtn.classList.toggle('faved', faved);
    favBtn.title = nextTitle;
  }
  function renderDefaultButton(){
    const ok = /^(?:https?|file):\/\//i.test(currentUrl);
    const button = document.getElementById('bw-open-default');
    if (button) button.disabled = defaultOpening || !ok;
    const popBtn = document.getElementById('bw-popout');
    if (popBtn) popBtn.disabled = !ok;
    const importBtn = document.getElementById('bw-import-study');
    if (importBtn) {
      const isBiliVideo = /^https?:\/\/(?:(?:www\.|m\.)?bilibili\.com\/(?:video|bangumi\/play)\/|b23\.tv\/)/i.test(currentUrl || '');
      importBtn.hidden = !isBiliVideo;
    }
  }
  async function popout(rawUrl = '', opts = {}) {
    const target = normalizeInput(rawUrl || currentUrl);
    if (!target || !/^(?:https?|file):\/\//i.test(target)) {
      MI.toast('请先打开有效的网页地址', 'err');
      return { ok: false, error: '无效网页地址' };
    }
    const b = B();
    if (!b?.popout) {
      MI.toast('当前环境不支持独立小窗预览', 'err');
      return { ok: false, error: '接口不可用' };
    }
    const res = await b.popout(target, opts);
    if (!res?.ok) MI.toast(res?.error || '打开独立小窗失败', 'err');
    return res || { ok: false };
  }
  async function openDefault(){
    if(defaultOpening)return;defaultOpening=true;renderDefaultButton();
    try{const b=B();if(!b?.openDefault)throw Error('默认浏览器接口不可用');const result=await b.openDefault();if(!result?.ok)throw Error(result?.error||'打开默认浏览器失败');return result;}
    catch(error){MI.toast(error.message,'err');return {ok:false,error:error.message};}
    finally{defaultOpening=false;renderDefaultButton();}
  }

  let proxyForm, proxyButton;
  const proxySettingsOpen = () => proxyForm?.hidden === false;

  function closeProxySettings(restoreFocus = false) {
    if (!proxySettingsOpen()) return;
    proxyForm.hidden = true;
    proxyButton.setAttribute('aria-expanded', 'false');
    if (restoreFocus) proxyButton.focus({ preventScroll: true });
    syncOverlay();
  }

  function initProxySettings() {
    proxyForm = document.getElementById('bw-proxy-settings');
    proxyButton = document.getElementById('bw-proxy');
    if (!proxyForm || !proxyButton) return;
    const mode = document.getElementById('bw-proxy-mode');
    const custom = document.getElementById('bw-proxy-custom');
    const server = document.getElementById('bw-proxy-server');
    const bypass = document.getElementById('bw-proxy-bypass');
    const cancel = document.getElementById('bw-proxy-cancel');
    const save = document.getElementById('bw-proxy-save');
    const refresh = () => { custom.hidden = custom.disabled = mode.value !== 'custom'; };
    let saving = false;
    mode.onchange = refresh;
    proxyButton.onclick = async () => {
      if (saving) return;
      if (proxySettingsOpen()) { closeProxySettings(true); return; }
      proxyButton.disabled = true;
      try {
        const result = await B()?.getProxy?.();
        if (!result?.ok) throw Error(result?.error || '读取浏览器代理设置失败');
        if (!visible) return;
        mode.value = result.config.mode;
        server.value = result.config.server;
        bypass.value = result.config.bypass;
        refresh();
        closeDd();
        proxyForm.hidden = false;
        proxyButton.setAttribute('aria-expanded', 'true');
        syncOverlay();
        mode.focus({ preventScroll: true });
        if (result.warning) MI.toast(result.warning, 'err');
      } catch (error) { MI.toast(error.message, 'err'); }
      finally { proxyButton.disabled = false; }
    };
    cancel.onclick = () => closeProxySettings(true);
    proxyForm.onsubmit = async event => {
      event.preventDefault();
      if (saving || !proxySettingsOpen()) return;
      const config = { mode: mode.value, server: server.value, bypass: bypass.value };
      saving = mode.disabled = custom.disabled = save.disabled = cancel.disabled = true;
      save.textContent = '保存中…';
      try {
        const result = await B()?.saveProxy?.(config);
        if (!result?.ok) throw Error(result?.error || '保存浏览器代理失败');
        closeProxySettings(true);
      } catch (error) { MI.toast(error.message, 'err'); }
      finally {
        saving = mode.disabled = save.disabled = cancel.disabled = false;
        save.textContent = '保存';
        refresh();
      }
    };
    document.addEventListener('pointerdown', event => {
      if (proxySettingsOpen() && !saving && !proxyForm.contains(event.target) && !proxyButton.contains(event.target)) {
        closeProxySettings();
      }
    }, true);
    document.addEventListener('keydown', event => {
      if (!proxySettingsOpen() || event.key !== 'Escape' || event.isComposing || window.Modal?.stack.length) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!saving) closeProxySettings(true);
    }, true);
  }

  // ---------- 网页深色（工具栏按钮三态循环：深色 → 浅色 → 跟随系统） ----------
  function renderDarkBtn() {
    if (!darkBtnEl) return;
    const m = DARK_META[darkMode] || DARK_META.dark;
    darkBtnEl.innerHTML = m.icon;
    darkBtnEl.title = m.tip + '（点击切换）';
    // 「跟随系统」不点亮：只有明确深色才算"开着"，否则看不出当前是哪种
    darkBtnEl.classList.toggle('active', darkMode === 'dark');
  }
  let lastSentColorScheme = null;
  function applyDarkMode(mode, persist, { force = false } = {}) {
    darkMode = DARK_ORDER.includes(mode) ? mode : 'dark';
    if (persist) { try { localStorage.setItem(DARK_KEY, darkMode); } catch {} }
    const b = B();
    if (b && b.setColorScheme && (force || lastSentColorScheme !== darkMode)) {
      lastSentColorScheme = darkMode;
      Promise.resolve(b.setColorScheme(darkMode)).then(result=>{if(result?.error)MI.toast('网页深色未生效：'+result.error,'err');}).catch(error=>MI.toast('网页深色未生效：'+error.message,'err'));
    }
    renderDarkBtn();
  }
  function cycleDarkMode() {
    const i = DARK_ORDER.indexOf(darkMode);
    applyDarkMode(DARK_ORDER[(i + 1) % DARK_ORDER.length], true, { force: true });
  }
  // 切换 IDE 主题时，仅在未手动固定网页深浅偏好且深浅模式确实改变时才下发 browser:color-scheme，
  // 杜绝同为深色主题互切也重刷网页深色样式导致闪烁。
  function syncThemeColorScheme() {
    let saved = null;
    try { saved = localStorage.getItem(DARK_KEY); } catch {}
    if (DARK_ORDER.includes(saved)) return false;
    let ideDark = true;
    try { ideDark = !(window.Theme && Theme.isLight && Theme.isLight()); } catch {}
    const nextMode = ideDark ? 'dark' : 'light';
    if (nextMode === darkMode && lastSentColorScheme === nextMode) return false;
    applyDarkMode(nextMode, false);
    return true;
  }
  // 首次使用跟着 IDE 主题走（IDE 深色 → 网页也深色），之后听用户自己的
  function initDarkMode() {
    let saved = null;
    try { saved = localStorage.getItem(DARK_KEY); } catch {}
    if (DARK_ORDER.includes(saved)) { applyDarkMode(saved, false, { force: true }); return; }
    // 走 Theme.isLight()：原来写死 current() !== 'light'，新加的浅色主题
    // （雾白/樱雾/纸墨）首次打开网页时会被当成深色底，白底网页反而更刺眼。
    let ideDark = true;
    try { ideDark = !(window.Theme && Theme.isLight && Theme.isLight()); } catch {}
    applyDarkMode(ideDark ? 'dark' : 'light', false, { force: true });
  }

  // ---------- 导航 ----------
  function go(url) {
    const u = normalizeInput(url);
    if (!u) return;
    if (!BrowserTabs.validURL(u)) { MI.toast('不支持的网页地址', 'err'); return; }
    closeDd();
    const retry = !!activeLoadError();
    const wasMounted = !tabStore || mountedTabs.has(tabStore.active.id);
    if (visible && !overlayOpen()) window.App?.setEditorCollapsed?.(false);
    if (tabStore) { tabStore.update(tabStore.active.id, {url:u, ...(u !== currentUrl ? {title:u} : {})}); clearTabNavRuntime(tabStore.active.id); renderTabs(); renderGroups(); storageStatus(); }
    document.getElementById('browser-empty').classList.add('hidden');
    document.getElementById('browser-error').classList.add('hidden');
    viewEl.classList.remove('hidden');
    hasPage = true;
    const previousUrl=currentUrl; currentUrl=u;
    urlInput.value = u;
    renderDefaultButton();
    renderFavBtn();
    syncFavBarVisibility({ sync: false });
    if (!shouldMountNativeView()) {
      if (tabStore?.active.id) mountedTabs.delete(tabStore.active.id);
      if (visible && !editorCollapsed() && overlayOpen()) {
        syncOverlay();
      } else if (nativeMounted || !nativeDetachedConfirmed) {
        forceDetachNativeView();
      }
      return;
    }
    if (overlayHid) {
      overlayHid = false;
      clearOverlayImage();
    }
    if (!retry && u === previousUrl && wasMounted) { // 同址再回车 = 刷新
      const b = B(); if (b) b.viewNav('reload');
      syncBounds();
    } else {
      mountView(u);
    }
  }
  function back() { const b = B(); if (b) b.viewNav('back'); }
  function forward() { const b = B(); if (b) b.viewNav('forward'); }
  function reload() {
    if (activeLoadError() || !currentUrl) go(currentUrl || urlInput.value);
    else B()?.viewNav('reload');
  }
  function home() { go(HOME); }

  // ---------- 面板显隐 ----------
  function syncToolBtn() {
    const b = document.getElementById('tool-browser');
    if (b) b.classList.toggle('active', visible);
  }
  // 周期自愈：bounds 可能因布局时序/DPI 变化残留旧值 → 可见期间定期重报 rect（廉价，修正一切漂移）
  let healTimer = null;
  function healTick() {
    if (overlayOpen()) {
      if (!overlayHid || (!nativeDetachedConfirmed && !overlayHideInFlight)) syncOverlay();
      return;
    }
    if (overlayHid) {
      syncOverlay();
      return;
    }
    if (!shouldMountNativeView()) {
      if (nativeMounted) {
        nativeMounted = false;
        lastSentBounds = null;
        Promise.resolve(B()?.viewHide?.({ snapshot: false })).catch(() => {});
      }
      return;
    }
    if (!nativeMounted) {
      const tab = tabStore?.active;
      mountView(tab && !mountedTabs.has(tab.id) ? tab.url : null, false);
      return;
    }
    syncBounds();
  }
  function startHeal() {
    stopHeal();
    healTimer = setInterval(healTick, 1000);
  }
  function stopHeal() {
    if (healTimer) { clearInterval(healTimer); healTimer = null; }
  }
  function show() {
    if (visible) return;
    visible = true;
    panel.classList.remove('hidden');
    syncToolBtn();
    renderSidebar();
    renderFavBar();
    if (favsPanelOpen) renderFavsPanel();
    syncFavBarVisibility({ sync: false });
    if (tabStore) {
      renderTabs(true); renderGroups(); storageStatus(); syncVtabsScrollHint(); presentTab(); startHeal(); closeDd();
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => syncBounds());
      return;
    }
    if (hasPage) { // 恢复网页显示（view 实例保留在主进程，登录态不丢）
      document.getElementById('browser-empty').classList.add('hidden');
      viewEl.classList.remove('hidden');
      if (shouldMountNativeView()) mountView(null);
      else if (overlayOpen()) syncOverlay(); // 浮层开着：立即走 syncOverlay 摘除 view，浮层关闭时统一恢复
    } else {
      document.getElementById('browser-empty').classList.remove('hidden');
      viewEl.classList.add('hidden');
      renderEmpty();
    }
    startHeal();
    closeDd();
  }
  function hide() {
    if (!visible) return;
    saveTabs();
    visible = false;
    // 立刻作废未落地的挂载与浮层回调，防止后续 setFullscreen(false)/setImmersive(false) 的异步 rAF 把视图反向拉出
    mountSeq++;
    overlayRevision++;
    cancelVtabsSync();
    closeProxySettings();
    renderTabs();
    if(fullscreen||fullscreenWanted)setFullscreen(false);
    if(htmlFullscreen)applyHtmlFullscreen(false);
    // 页内全屏也是浏览器专属状态：离开浏览器就把侧栏还回去，
    // 否则用户切去写代码会发现侧栏不见了、还以为是自己误触。
    if(immersive)setImmersive(false);
    overlayHid = false; // 面板隐藏本身就摘了 view，状态复位
    nativeMounted = false;
    nativeDetachedConfirmed = true;
    overlayHideInFlight = false;
    lastSentBounds = null;
    clearOverlayImage();
    panel.classList.add('hidden');
    syncToolBtn();
    closeDd();
    stopHeal();
    const b = B(); if (b) b.viewHide({ snapshot: false }); // 只摘掉显示，WebContentsView 保留
  }
  // 所有用户入口都经过 App；只显示原生视图会让 activeTool 留在旧页，之后文件切换无法摘掉它。
  function toggle() { App.switchTool('browser'); }
  function open(url) {
    const normalized=normalizeInput(url);
    if(!normalized||!BrowserTabs.validURL(normalized)){if(normalized)MI.toast('不支持的网页地址','err');return;}
    const targetScope = window.App?.getSpaceMode?.() === 'browser' ? 'browser' : 'dev';
    if (tabScope !== targetScope) setTabScope(targetScope);
    if(!visible&&tabStore){
      suppressAutoMount = true;
      try {
        App.showTool('browser',{auto:true});
        if(!visible)show();
      } finally {
        suppressAutoMount = false;
      }
      go(normalized);
      return;
    }
    App.showTool('browser',{auto:true});if(!visible)show();go(normalized);
  }

  function applyFullscreen(enabled){
    fullscreen=!!enabled;document.body.classList.toggle('browser-fullscreen',fullscreen||htmlFullscreen);
    const button=document.getElementById('bw-fullscreen');if(button){button.classList.toggle('active',fullscreen);button.setAttribute('aria-pressed',String(fullscreen));button.title=fullscreen?'退出浏览器全屏 (F11 / Esc)':'浏览器全屏 (F11)';button.setAttribute('aria-label',fullscreen?'退出浏览器全屏':'浏览器全屏');}
    if (!visible) return;
    syncBounds();
    requestAnimationFrame(()=>requestAnimationFrame(()=>{ if (visible) syncBounds(); }));
  }
  function applyHtmlFullscreen(enabled){
    const next = !!enabled;
    if (htmlFullscreen === next) return;
    htmlFullscreen = next;
    document.body.classList.toggle('browser-fullscreen', fullscreen || htmlFullscreen);
    if (!visible) return;
    if (!next) {
      lastSentBounds = null;
      syncBounds();
      requestAnimationFrame(()=>requestAnimationFrame(()=>{ if (visible) syncBounds(); }));
    }
  }
  async function setFullscreen(enabled){
    if(enabled&&!visible)return {error:'浏览器未打开'};fullscreenWanted=!!enabled;closeDd();
    if(enabled){if(window.App?.isEditorFullscreen?.())App.setEditorFullscreen(false,{skipNative:true});window.App?.setEditorCollapsed?.(false);}
    else applyFullscreen(false);
    try{const b=B();if(!b?.fullscreen)throw Error('浏览器全屏接口不可用');const result=await b.fullscreen(!!enabled);if(result?.error)throw Error(result.error);if(fullscreenWanted===!!enabled&&(!enabled||visible))applyFullscreen(!!result.fullscreen);return result;}
    catch(error){if(fullscreenWanted===!!enabled){fullscreenWanted=false;applyFullscreen(false);MI.toast(error.message,'err');}return {error:error.message};}
  }

  // ---------- 页内全屏（收起左右侧边栏，网页占满宽度）----------
  /**
   * 与 F11 那个「浏览器全屏」是两件事，别混：
   *   · F11 / bw-fullscreen = **系统级**全屏（窗口本身铺满屏幕，还会隐藏工具栏与状态栏）
   *   · 这里 = **页内**全屏：窗口不动，只把左侧栏（项目树所在）和右侧栏（AI 面板所在）
   *     收起来，让网页横向占满。用户要的是「看网页时别让侧栏占地方」，
   *     而不是把整个窗口全屏 —— 后者会连标签栏和地址栏一起吃掉。
   *
   * 为什么用 App.toggleSidebar / toggleRightSidebar 而不是自己 toggle class：
   * 收起侧栏不只是 display:none，还要翻转工具栏按钮图标、更新 title、
   * 重排 tool-strip、通知 Search/AI 的可见性。这些逻辑只在 App 里有一份，
   * 这里绕过它就会出现「侧栏收起了但按钮还显示『收起』」这种半状态。
   *
   * 记忆恢复：进入时记下两侧原本是收还是开，退出时按原样恢复 ——
   * 不能一律展开，否则本来收着左栏的用户点一下就凭空多出一栏。
   */
  let immersive = false, immersivePrev = null;
  function applyImmersive(enabled) {
    const on = !!enabled;
    if (on && !immersive) {
      immersivePrev = {
        left: document.body.classList.contains('sidebar-collapsed'),
        right: document.body.classList.contains('rsb-collapsed'),
      };
    }
    immersive = on;
    const body = document.body;
    if (on) {
      // 两侧都收起；已收起的不要重复切（toggleSidebar(false) 会把它展开）
      if (!immersivePrev.left) App.toggleSidebar(true);
      if (!immersivePrev.right) App.toggleRightSidebar(true);
    } else if (immersivePrev) {
      // 按进入前的状态恢复：原本开着的展开回去，原本收着的保持收起
      App.toggleSidebar(immersivePrev.left);
      App.toggleRightSidebar(immersivePrev.right);
    }
    body.classList.toggle('browser-immersive', on);
    B()?.setImmersiveState?.(on);
    const button = document.getElementById('bw-immersive');
    if (button) {
      button.classList.toggle('active', on);
      button.setAttribute('aria-pressed', String(on));
      button.title = on ? '退出页内全屏 (F10)' : '页内全屏：收起左右侧边栏，让网页占满宽度 (F10)';
      button.setAttribute('aria-label', on ? '退出页内全屏' : '页内全屏');
    }
    if (!visible) return;
    // 侧栏与垂直标签栏收起后，网页容器的 rect 立刻变了；原生 WebContentsView 不在 HTML 布局里，
    // 必须显式重新上报 bounds，否则网页会停在旧位置（留一条空白或被遮挡）。
    syncBounds();
    requestAnimationFrame(() => { if (visible) { syncBounds(); requestAnimationFrame(() => { if (visible) syncBounds(); }); } });
  }
  function setImmersive(enabled) {
    if (enabled && (!visible || editorCollapsed())) return;
    applyImmersive(enabled);
  }
  function hostTone(str) {
    let h = 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return String(Math.abs(h) % 6);
  }
  function makeSiteIcon(url, labelText, cls) {
    const badge = document.createElement('span');
    badge.className = cls;
    badge.setAttribute('aria-hidden', 'true');
    let hostText = '';
    try { hostText = new URL(url).hostname.replace(/^www\./, ''); } catch {}
    badge.dataset.tone = hostTone(hostText || labelText);
    const favUrl = cachedOriginFavicon(url);
    const fallbackChar = ((labelText || hostText || '?').trim()[0] || '?').toUpperCase();
    if (favUrl) {
      const img = document.createElement('img');
      img.className = 'be-site-fav';
      img.src = favUrl;
      img.alt = '';
      img.onerror = () => { img.remove(); badge.textContent = fallbackChar; };
      badge.appendChild(img);
    } else {
      badge.textContent = fallbackChar;
    }
    return badge;
  }
  function formatHistoryTitle(rawTitle, rawUrl) {
    const t = String(rawTitle || '').trim();
    if (t && !/^https?:\/\//i.test(t) && !/[0-9a-f]{8}-[0-9a-f]{4}-/i.test(t)) return t;
    try {
      const u = new URL(rawUrl);
      const segs = u.pathname.split('/').filter(Boolean).filter((s) => !/^[0-9a-f-]{16,}$/i.test(s));
      const host = u.hostname.replace(/^www\./, '');
      return segs.length ? `${host} / ${segs.slice(0, 2).join('/')}` : host;
    } catch {
      return t || rawUrl;
    }
  }
  function renderEmpty() {
    ensureDefaultFavs();
    const favWrap = document.getElementById('be-favs');
    const hisWrap = document.getElementById('be-history');
    if (!favWrap || !hisWrap) return;
    favWrap.innerHTML = '';
    const list = favs();
    list.forEach((f) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'be-chip';
      chip.title = f.url;
      let hostText = '';
      try { hostText = new URL(f.url).hostname.replace(/^www\./, ''); } catch {}
      const titleText = f.title || hostText || f.url;
      const badge = makeSiteIcon(f.url, titleText, 'be-chip-badge');
      const info = document.createElement('span');
      info.className = 'be-chip-info';
      const titleEl = document.createElement('span');
      titleEl.className = 'be-chip-title';
      titleEl.textContent = titleText;
      const hostEl = document.createElement('span');
      hostEl.className = 'be-chip-host';
      hostEl.textContent = hostText;
      info.append(titleEl, hostEl);
      chip.append(badge, info);
      chip.onclick = () => go(f.url);
      favWrap.appendChild(chip);
    });
    if (!list.length) favWrap.innerHTML = '<span class="be-none">暂无快捷访问，点地址栏星标即可添加</span>';
    hisWrap.innerHTML = '';
    const seenHis = new Set();
    const his = [];
    for (const h of history()) {
      let hostText = '';
      try { hostText = new URL(h.url).hostname.replace(/^www\./, ''); } catch {}
      const cleanTitle = formatHistoryTitle(h.title, h.url);
      const dedupeKey = (cleanTitle + '|' + hostText).toLowerCase();
      if (seenHis.has(dedupeKey)) continue;
      seenHis.add(dedupeKey);
      his.push({ ...h, cleanTitle, hostText });
      if (his.length >= 6) break;
    }
    his.forEach((h) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'be-row';
      row.title = h.url;
      const ic = makeSiteIcon(h.url, h.cleanTitle, 'be-row-badge');
      const nm = document.createElement('span');
      nm.className = 'be-nm';
      nm.textContent = h.cleanTitle;
      const host = document.createElement('span');
      host.className = 'be-host';
      host.textContent = h.hostText;
      row.append(ic, nm, host);
      row.onclick = () => go(h.url);
      hisWrap.appendChild(row);
    });
    if (!his.length) hisWrap.innerHTML = '<span class="be-none">暂无浏览记录</span>';
  }

  // ---------- 地址栏下拉（历史 + 收藏 混合建议） ----------
  function closeDd() { ddEl.classList.add('hidden'); ddEl.innerHTML = ''; }
  function renderDd(q) {
    const s = String(q || '').trim().toLowerCase();
    if(!s){closeDd();return;}
    const src = [
      ...favs().map((f) => ({ url: f.url, title: f.title, fav: true })),
      ...history().map((h) => ({ url: h.url, title: h.title, fav: false })),
    ];
    const seen = new Set();
    const items = src.filter((x) => {
      if (seen.has(x.url)) return false;
      seen.add(x.url);
      return !s || x.url.toLowerCase().includes(s) || String(x.title || '').toLowerCase().includes(s);
    }).slice(0, 8);
    ddEl.innerHTML = '';
    if (!items.length) { closeDd(); return; }
    items.forEach((x) => {
      const d = document.createElement('div');
      d.className = 'bw-dd-item';
      if (x.fav) {
        const star = document.createElement('span');
        star.className = 'bw-dd-fav';
        star.innerHTML = IC('<path d="M8 2.2l1.8 3.7 4.1.6-3 2.9.7 4.1L8 11.6l-3.6 1.9.7-4.1-3-2.9 4.1-.6z"/>');
        d.appendChild(star);
      }
      const nm = document.createElement('span');
      nm.className = 'bw-dd-nm';
      nm.textContent = x.title || x.url;
      const host = document.createElement('span');
      host.className = 'bw-dd-host';
      try { host.textContent = new URL(x.url).hostname; } catch {}
      d.appendChild(nm);
      d.appendChild(host);
      d.title = x.url;
      d.onmousedown = (e) => { e.preventDefault(); go(x.url); };
      ddEl.appendChild(d);
    });
    ddEl.classList.remove('hidden');
  }

  // ---------- 收藏列表菜单 ----------
  // ---------- 收藏列表（左侧主侧栏 panel-browser，App.renderToolStrip 控制显隐） ----------
  // 拖拽落点标记清理：条目上的插入线 + 文件夹标题高亮
  function clearDropMarks() {
    if (!sbListEl) return;
    sbListEl.querySelectorAll('.drop-before, .drop-after, .drop-target')
      .forEach((el) => el.classList.remove('drop-before', 'drop-after', 'drop-target'));
  }
  // 「当前打开」列表的落点标记（与收藏列表分开：两者在同一个侧栏里，但容器不同，
  // 共用一个清理函数会把另一边的标记也抹掉）。
  function clearSessionDropMarks() {
    const l = document.getElementById('bw-groups-list');
    if (!l) return;
    l.querySelectorAll('.drop-before, .drop-after, .drop-into-group')
      .forEach((el) => el.classList.remove('drop-before', 'drop-after', 'drop-into-group'));
  }
  // 把 from 标签挪到 to 标签的前/后。tabStore.reorder(from,to) 的语义是「插到 to 之前」，
  // 所以「插到后面」要换成它的下一个兄弟；源在目标之前时目标索引要左移一位。
  function reorderAfter(fromId, toId, after) {
    const tabs = tabStore.state.tabs;
    const fromIndex = tabs.findIndex(t => t.id === fromId);
    let toIndex = tabs.findIndex(t => t.id === toId);
    if (fromIndex < 0 || toIndex < 0 || fromId === toId) return;
    if (after) toIndex += 1;
    if (fromIndex < toIndex) toIndex -= 1;
    const target = tabs[Math.min(toIndex, tabs.length - 1)];
    if (target && target.id !== fromId) tabStore.reorder(fromId, target.id);
  }
  // 把整组挪到目标组所在的位置：取「组」在 state.tabs 里的连续区段，
  // 整段搬到目标组第一个成员的位置之前。组内顺序保持不变。
  function moveGroupBefore(srcGroupId, destGroupId) {
    if (srcGroupId === destGroupId) return;
    const tabs = tabStore.state.tabs;
    const members = tabs.filter(t => t.groupId === srcGroupId);
    const destFirst = tabs.find(t => t.groupId === destGroupId);
    if (!members.length || !destFirst) return;
    // 逐个 reorder 到目标之前：先搬最后一个，保证相对顺序不被打乱。
    for (const tab of [...members].reverse()) tabStore.reorder(tab.id, destFirst.id);
  }
  // 把整组挪到目标组之后（目标组的最后一个成员之后）。
  function moveGroupAfter(srcGroupId, destGroupId) {
    if (srcGroupId === destGroupId) return;
    const tabs = tabStore.state.tabs;
    const members = tabs.filter(t => t.groupId === srcGroupId);
    const destMembers = tabs.filter(t => t.groupId === destGroupId);
    const destLast = destMembers[destMembers.length - 1];
    if (!members.length || !destLast) return;
    // 搬到目标最后一个成员之后：等价于「插到它的下一个兄弟之前」。
    const next = tabs[tabs.findIndex(t => t.id === destLast.id) + 1];
    for (const tab of [...members].reverse()) {
      if (next) tabStore.reorder(tab.id, next.id);
      else tabStore.reorder(tab.id, destLast.id); // 已在末尾时 reorder 到自身前也等于插到后面
    }
  }
  // 按上下半区决定「插到目标前还是后」，给 pointer 拖拽一个入口。
  function moveGroupTo(srcGroupId, destGroupId, after) {
    if (after) moveGroupAfter(srcGroupId, destGroupId);
    else moveGroupBefore(srcGroupId, destGroupId);
  }
  // 把整组挪到某个「未分组标签行」的前/后（组会落在该行旁边，不改变组籍）。
  function moveGroupToTab(srcGroupId, anchorTabId, after) {
    const tabs = tabStore.state.tabs;
    const members = tabs.filter(t => t.groupId === srcGroupId);
    const anchorIndex = tabs.findIndex(t => t.id === anchorTabId);
    if (!members.length || anchorIndex < 0) return;
    // 目标点：anchor 之后要跳过 anchor 本身；anchor 位于移动段内部时无法作为锚，直接放弃。
    if (members.some(t => t.id === anchorTabId)) return;
    const target = after ? tabs[anchorIndex + 1] : tabs[anchorIndex];
    for (const tab of [...members].reverse()) {
      if (target) tabStore.reorder(tab.id, target.id);
      else tabStore.reorder(tab.id, anchorTabId);
    }
  }
  // 「移回根目录」落点：平时不占位，拖起来才出现（不然用户不知道还能拖出文件夹）
  function showRootZone() {
    if (!sbListEl || sbListEl.querySelector('.bw-sb-rootzone')) return;
    const z = document.createElement('div');
    z.className = 'bw-sb-rootzone';
    z.innerHTML = IC_ARROW_DOWN + '<span>拖到这里 = 移回根目录</span>';
    z.addEventListener('dragover', (e) => {
      if (!dragFavUrl) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      z.classList.add('drop-target');
    });
    z.addEventListener('dragleave', () => z.classList.remove('drop-target'));
    z.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      z.classList.remove('drop-target');
      const src = dragFavUrl;
      dragFavUrl = null;
      hideRootZone();
      if (!src || !moveFavTo(src, '', null)) return;
      renderSidebar();
      renderEmpty();
    });
    sbListEl.appendChild(z);
  }
  function hideRootZone() {
    if (!sbListEl) return;
    const z = sbListEl.querySelector('.bw-sb-rootzone');
    if (z) z.remove();
    sbListEl.classList.remove('drop-root');
  }
  let favFilter = '';
  const favBadgeInfo = (title, host) => {
    const clean = String(title || '').replace(/^\(\d+\+?\)\s*/, '').trim();
    const pickFrom = clean || String(host || '').trim();
    const m = /[A-Za-z0-9\u4e00-\u9fa5]/.exec(pickFrom);
    const ch = (m ? m[0] : (pickFrom[0] || '?')).toUpperCase();
    const seed = String(host || clean || '?');
    let h = 0;
    for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
    return { ch, tone: String(h % 6) };
  };
  const placeMenu = (m, x, y) => {
    m.style.visibility = 'hidden';
    m.classList.remove('hidden');
    const mw = m.offsetWidth || 220, mh = m.offsetHeight || 160;
    m.style.left = Math.max(8, Math.min(x, window.innerWidth - mw - 8)) + 'px';
    m.style.top = Math.max(8, Math.min(y, window.innerHeight - mh - 8)) + 'px';
    m.style.visibility = '';
    syncOverlay();
  };
  function renderSidebar() {
    if (!sbListEl) return;
    ensureDefaultFavs();
    const list = favs();
    if (!list.length) {
      favFilter = '';
      sbListEl.innerHTML = '';
      const d = document.createElement('div');
      d.className = 'bw-sb-none sb-empty';
      d.innerHTML = '<svg class="ic sb-empty-ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.3l1.7 3.5 3.9.6-2.8 2.7.7 3.8L8 11.1l-3.5 1.8.7-3.8-2.8-2.7 3.9-.6z"/></svg><div class="sb-empty-title">暂无收藏</div><div class="sb-empty-sub">浏览网页后点击地址栏收藏按钮即可收藏</div>';
      sbListEl.appendChild(d);
      return;
    }
    let filterWrap = sbListEl.querySelector(':scope > .bw-sb-filter');
    let bodyHost = sbListEl.querySelector(':scope > .bw-sb-body');
    if (!filterWrap || !bodyHost) {
      sbListEl.innerHTML = '';
      filterWrap = document.createElement('div');
      filterWrap.className = 'bw-sb-filter';
      filterWrap.innerHTML = '<span class="bw-sb-filter-ic" aria-hidden="true">' + IC_SEARCH + '</span>'
        + '<input id="bw-sb-filter-input" class="bw-sb-filter-input" type="text" placeholder="筛选收藏…" aria-label="筛选收藏" spellcheck="false" autocomplete="off">'
        + '<button type="button" class="bw-sb-filter-clear hidden" title="清空筛选" aria-label="清空筛选">' + IC_CLOSE + '</button>';
      const fInput = filterWrap.querySelector('.bw-sb-filter-input');
      const fClear = filterWrap.querySelector('.bw-sb-filter-clear');
      fInput.value = favFilter;
      fClear.classList.toggle('hidden', !favFilter);
      fInput.addEventListener('input', () => {
        favFilter = fInput.value;
        fClear.classList.toggle('hidden', !favFilter);
        renderSidebar();
      });
      fInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape' && favFilter) {
          ev.stopPropagation();
          favFilter = '';
          fInput.value = '';
          fClear.classList.add('hidden');
          renderSidebar();
        }
      });
      fClear.addEventListener('click', () => {
        favFilter = '';
        fInput.value = '';
        fClear.classList.add('hidden');
        renderSidebar();
        fInput.focus();
      });
      bodyHost = document.createElement('div');
      bodyHost.className = 'bw-sb-body';
      sbListEl.append(filterWrap, bodyHost);
    } else {
      const fInput = filterWrap.querySelector('.bw-sb-filter-input');
      const fClear = filterWrap.querySelector('.bw-sb-filter-clear');
      if (fInput && document.activeElement !== fInput && fInput.value !== favFilter) fInput.value = favFilter;
      if (fClear) fClear.classList.toggle('hidden', !favFilter);
    }
    bodyHost.innerHTML = '';

    const qText = favFilter.trim().toLowerCase();
    const matchFav = (f) => {
      if (!qText) return true;
      const hay = ((f.title || '') + ' ' + (f.url || '') + ' ' + (f.folder || '')).toLowerCase();
      return hay.includes(qText);
    };

    const openItemMenu = (f, x, y) => {
      const m = document.getElementById('ctx-menu');
      window.App?.resetCtxMenu?.('bw-fav-ctx');
      if (!window.App?.resetCtxMenu) m.className = 'bw-fav-ctx hidden';
      m.innerHTML = '';
      const mk = (icon, label, fn, danger) => {
        const d = document.createElement('div');
        d.className = 'ctx-item bw-fav-opt' + (danger ? ' danger' : '');
        d.innerHTML = '<span class="bw-fav-opt-ic" aria-hidden="true">' + icon + '</span><span class="bw-fav-opt-nm"></span>';
        d.querySelector('.bw-fav-opt-nm').textContent = label;
        d.onclick = () => { m.classList.add('hidden'); fn(); };
        m.appendChild(d);
      };
      mk(IC_OPEN, '在新标签打开', () => newTab(f.url, f.title));
      mk(IC_CURR_TAB, '在当前标签打开', () => go(f.url));
      const sep1 = document.createElement('div');
      sep1.className = 'ctx-sep';
      m.appendChild(sep1);
      mk(IC_EDIT, '重命名', async () => {
        const name = await Modal.prompt('重命名收藏', '名称', f.title || f.url);
        if (!name || !name.trim()) return;
        if (!renameFav(f.url, name)) { MI.toast('名称未变化', 'err'); return; }
        renderSidebar();
        renderEmpty();
        renderFavBtn();
      });
      mk(IC_MOVE, '移动到…', () => openFavPosMenu(f.url, x, y, true, f.title));
      const sep2 = document.createElement('div');
      sep2.className = 'ctx-sep';
      m.appendChild(sep2);
      mk(IC_TRASH, '取消收藏', () => {
        removeFav(f.url);
        renderSidebar();
        renderFavBtn();
        renderEmpty();
      }, true);
      placeMenu(m, x, y);
    };

    const mkItem = (f) => {
      const it = document.createElement('div');
      it.className = 'bw-sb-item';
      let host = '';
      try { host = new URL(f.url).hostname.replace(/^www\./, ''); } catch {}
      const badgeInfo = favBadgeInfo(f.title, host);
      const badge = document.createElement('span');
      badge.className = 'bw-sb-badge';
      badge.dataset.tone = badgeInfo.tone;
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = badgeInfo.ch;
      const info = document.createElement('div');
      info.className = 'bw-sb-info';
      const nm = document.createElement('span');
      nm.className = 'bw-sb-nm';
      nm.textContent = f.title || f.url;
      const tip = (f.title || f.url) + '\n' + f.url;
      nm.title = tip;
      it.title = tip;
      info.append(nm);
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'bw-sb-more';
      more.title = '更多操作';
      more.setAttribute('aria-label', '更多操作');
      more.innerHTML = IC_MORE;
      more.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const r = more.getBoundingClientRect();
        openItemMenu(f, r.right + 4, r.bottom + 2);
      };
      it.append(badge, info, more);
      // 左键：新开一个标签页，不覆盖当前正在看的页面。
      it.onclick = () => newTab(f.url, f.title);
      // 中键也走新标签（浏览器通行习惯），并阻止中键在页面上触发滚动/自动滚动。
      it.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); newTab(f.url, f.title); } };
      // 右键：打开 / 移动到文件夹 / 删除
      it.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        openItemMenu(f, e.clientX, e.clientY);
      };
      // 拖动换位置：拖到条目上 = 插到它的前/后（并跟着它换文件夹）；拖到文件夹标题 = 放进该文件夹
      it.draggable = true;
      it.addEventListener('dragstart', (e) => {
        dragFavUrl = f.url;
        try {
          e.dataTransfer.setData('text/plain', f.url);
          e.dataTransfer.effectAllowed = 'move';
        } catch {}
        it.classList.add('dragging-src');
        showRootZone();
      });
      it.addEventListener('dragend', () => {
        dragFavUrl = null;
        it.classList.remove('dragging-src');
        clearDropMarks();
        hideRootZone();
      });
      it.addEventListener('dragover', (e) => {
        if (!dragFavUrl || dragFavUrl === f.url) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        const r = it.getBoundingClientRect();
        const after = !!r.height && e.clientY - r.top > r.height / 2;
        clearDropMarks();
        it.classList.add(after ? 'drop-after' : 'drop-before');
      });
      it.addEventListener('dragleave', () => it.classList.remove('drop-before', 'drop-after'));
      it.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const src = dragFavUrl;
        dragFavUrl = null;
        const r = it.getBoundingClientRect();
        const after = !!r.height && e.clientY - r.top > r.height / 2;
        clearDropMarks();
        hideRootZone();
        if (!src || src === f.url) return;
        const dest = f.folder || '';
        if (!moveFavTo(src, dest, after ? nextInFolder(list, f) : f.url)) return;
        renderSidebar();
        renderEmpty();
      });
      return it;
    };
    const nextInFolder = (arr, f) => {
      for (let k = arr.indexOf(f) + 1; k < arr.length; k++) {
        if ((arr[k].folder || '') === (f.folder || '')) return arr[k].url;
      }
      return null;
    };
    // 根收藏在前，文件夹分组随后
    const rootItems = list.filter((f) => !f.folder && matchFav(f));
    rootItems.forEach((f) => bodyHost.appendChild(mkItem(f)));
    let matchedCount = rootItems.length;
    const allFolders = folders();
    allFolders.forEach((name, folderIdx) => {
      const items = list.filter((f) => f.folder === name && matchFav(f));
      if (qText && !items.length && !name.toLowerCase().includes(qText)) return;
      matchedCount += items.length;
      const g = document.createElement('div');
      g.className = 'bw-sb-group';
      g.dataset.folder = name;
      const gTitle = document.createElement('div');
      gTitle.className = 'bw-sb-gtitle';
      gTitle.draggable = !qText;
      const gCaret = document.createElement('span');
      gCaret.className = 'bw-sb-gcaret';
      gCaret.innerHTML = IC_CARET_DOWN;
      const gIcon = document.createElement('span');
      gIcon.className = 'bw-sb-gicon';
      const gName = document.createElement('span');
      gName.className = 'bw-sb-gname';
      gName.textContent = name;
      gName.title = name;
      const gCnt = document.createElement('span');
      gCnt.className = 'bw-sb-gcnt';
      gCnt.textContent = items.length + ' 个收藏';
      gTitle.append(gCaret, gIcon, gName, gCnt);
      const gBody = document.createElement('div');
      gBody.className = 'bw-sb-gbody';
      const isFolded = () => !qText && foldedFolders.has(name);
      const paintTitle = () => {
        const folded = isFolded();
        gIcon.innerHTML = folded ? IC_FOLDER_CLOSED : IC_FOLDER_OPEN;
        gTitle.classList.toggle('folded', folded);
        gTitle.classList.toggle('empty', !items.length);
      };
      paintTitle();
      gTitle.title = '点击收起 / 展开 · 拖动调整文件夹顺序 · 右键重命名或删除';
      if (isFolded()) gBody.style.display = 'none';
      items.forEach((f) => gBody.appendChild(mkItem(f)));
      gTitle.onclick = () => {
        const fold = gBody.style.display !== 'none';
        if (fold) foldedFolders.add(name); else foldedFolders.delete(name);
        gBody.style.display = fold ? 'none' : '';
        paintTitle();
      };
      gTitle.addEventListener('dragstart', (e) => {
        if (qText) { e.preventDefault(); return; }
        dragFolderName = name;
        dragFavUrl = null;
        try {
          e.dataTransfer.setData('application/x-myide-fav-folder', name);
          e.dataTransfer.effectAllowed = 'move';
        } catch {}
        g.classList.add('dragging-src');
      });
      gTitle.addEventListener('dragend', () => {
        dragFolderName = null;
        g.classList.remove('dragging-src');
        clearDropMarks();
      });
      gTitle.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const m = document.getElementById('ctx-menu');
        window.App?.resetCtxMenu?.('bw-fav-ctx');
        if (!window.App?.resetCtxMenu) m.className = 'bw-fav-ctx hidden';
        m.innerHTML = '';
        const addCtx = (icon, label, fn, opts = {}) => {
          const d = document.createElement('div');
          d.className = 'ctx-item bw-fav-opt' + (opts.danger ? ' danger' : '');
          if (opts.title) d.title = opts.title;
          d.innerHTML = '<span class="bw-fav-opt-ic" aria-hidden="true">' + icon + '</span><span class="bw-fav-opt-nm"></span>';
          d.querySelector('.bw-fav-opt-nm').textContent = label;
          d.onclick = () => { m.classList.add('hidden'); fn(); };
          m.appendChild(d);
        };
        addCtx(IC_EDIT, '重命名文件夹', async () => {
          const next = await Modal.prompt('重命名收藏文件夹', '文件夹名称', name);
          if (!next || !next.trim()) return;
          if (!renameFolder(name, next)) { MI.toast('文件夹名称未变化或已存在', 'err'); return; }
          renderSidebar();
          renderEmpty();
        });
        if (folderIdx > 0) {
          addCtx(IC_CARET_DOWN.replace('<svg', '<svg style="transform:rotate(180deg)"'), '上移文件夹', () => {
            if (moveFolder(name, allFolders[folderIdx - 1], false)) renderSidebar();
          });
        }
        if (folderIdx < allFolders.length - 1) {
          addCtx(IC_CARET_DOWN, '下移文件夹', () => {
            if (moveFolder(name, allFolders[folderIdx + 1], true)) renderSidebar();
          });
        }
        const sep = document.createElement('div');
        sep.className = 'ctx-sep';
        m.appendChild(sep);
        addCtx(IC_TRASH, '删除文件夹「' + name + '」', () => {
          removeFolder(name);
          foldedFolders.delete(name);
          renderSidebar();
          renderEmpty();
        }, { danger: true, title: '文件夹内收藏移回根目录（收藏本身不删除）' });
        placeMenu(m, e.clientX, e.clientY);
      };
      const asFolderTarget = (el, isBody) => {
        el.addEventListener('dragover', (e) => {
          if (dragFolderName) {
            if (dragFolderName === name) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            const r = gTitle.getBoundingClientRect();
            const after = isBody || (!!r.height && e.clientY - r.top > r.height / 2);
            clearDropMarks();
            g.classList.add(after ? 'drop-after' : 'drop-before');
            return;
          }
          if (!dragFavUrl) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'move';
          clearDropMarks();
          gTitle.classList.add('drop-target');
        });
        el.addEventListener('dragleave', (e) => {
          if (el.contains(e.relatedTarget)) return;
          gTitle.classList.remove('drop-target');
          g.classList.remove('drop-before', 'drop-after');
        });
        el.addEventListener('drop', (e) => {
          if (dragFolderName) {
            e.preventDefault();
            e.stopPropagation();
            const srcFolder = dragFolderName;
            dragFolderName = null;
            const r = gTitle.getBoundingClientRect();
            const after = isBody || (!!r.height && e.clientY - r.top > r.height / 2);
            clearDropMarks();
            if (!srcFolder || srcFolder === name) return;
            if (!moveFolder(srcFolder, name, after)) return;
            renderSidebar();
            renderEmpty();
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          const src = dragFavUrl;
          dragFavUrl = null;
          clearDropMarks();
          hideRootZone();
          if (!src) return;
          foldedFolders.delete(name);
          gBody.style.display = '';
          paintTitle();
          if (!moveFavTo(src, name, null)) return;
          renderSidebar();
          renderEmpty();
        });
      };
      asFolderTarget(gTitle, false);
      asFolderTarget(gBody, true);
      g.append(gTitle, gBody);
      bodyHost.appendChild(g);
    });
    if (qText && !matchedCount && !bodyHost.children.length) {
      const empty = document.createElement('div');
      empty.className = 'bw-sb-none bw-sb-nomatch';
      empty.innerHTML = '<div>未找到匹配的收藏</div><button type="button" class="bw-sb-reset-filter">清空筛选</button>';
      empty.querySelector('.bw-sb-reset-filter').onclick = () => {
        favFilter = '';
        renderSidebar();
      };
      bodyHost.appendChild(empty);
    }
  }

  // ---------- 收藏位置选择（收藏当前页 / 移动收藏共用） ----------
  // move = true 时是「移动已有收藏」：选中文件夹立即移动；
  // 否则是收藏当前页：选完位置落收藏
  function openFavPosMenu(url, x, y, move, title) {
    const menu = document.getElementById('ctx-menu');
    window.App?.resetCtxMenu?.('bw-fav-menu');
    if (!window.App?.resetCtxMenu) menu.className = 'bw-fav-menu hidden';
    menu.innerHTML = '';
    const allFavs = favs();
    const existing = allFavs.find((f) => f.url === url);
    const curFolder = move && existing ? (existing.folder || '') : null;
    const rawTitle = (title !== undefined ? title : currentTitle) || existing?.title || '';
    let host = '';
    try { host = new URL(url).hostname.replace(/^www\./, ''); } catch {}

    const head = document.createElement('div');
    head.className = 'bw-fav-mhead';
    const headTitle = document.createElement('div');
    headTitle.className = 'bw-fav-mtitle';
    headTitle.textContent = move ? '移动到' : '收藏到';
    head.appendChild(headTitle);
    if (rawTitle || host) {
      const sub = document.createElement('div');
      sub.className = 'bw-fav-msub';
      sub.textContent = rawTitle && host && rawTitle !== host ? rawTitle + ' · ' + host : (rawTitle || host);
      sub.title = url;
      head.appendChild(sub);
    }
    menu.appendChild(head);

    const pick = (folder) => {
      menu.classList.add('hidden');
      if (move) {
        moveFav(url, folder);
        renderSidebar();
        renderEmpty();
      } else {
        addFav(url, title !== undefined ? title : currentTitle, folder);
        renderFavBtn();
        renderSidebar();
        renderEmpty();
      }
    };

    const listEl = document.createElement('div');
    listEl.className = 'bw-fav-mlist';
    const addOpt = (icon, label, count, isCurrent, onPick) => {
      const d = document.createElement('div');
      d.className = 'ctx-item bw-fav-opt' + (isCurrent ? ' is-current' : '');
      d.innerHTML = '<span class="bw-fav-opt-ic" aria-hidden="true">' + icon + '</span>'
        + '<span class="bw-fav-opt-nm"></span>'
        + '<span class="bw-fav-opt-cnt"></span>'
        + (isCurrent ? '<span class="bw-fav-opt-chk" aria-hidden="true">' + IC_CHECK + '</span>' : '');
      d.querySelector('.bw-fav-opt-nm').textContent = label;
      d.querySelector('.bw-fav-opt-cnt').textContent = String(count);
      d.onclick = onPick;
      listEl.appendChild(d);
    };

    const rootCount = allFavs.filter((f) => !f.folder).length;
    addOpt(IC_STAR, '根目录', rootCount, curFolder === '', () => pick(''));
    folders().forEach((name) => {
      const cnt = allFavs.filter((f) => f.folder === name).length;
      addOpt(IC_FOLDER_CLOSED, name, cnt, curFolder === name, () => pick(name));
    });
    menu.appendChild(listEl);

    const sep = document.createElement('div');
    sep.className = 'ctx-sep';
    menu.appendChild(sep);

    const neo = document.createElement('div');
    neo.className = 'ctx-item bw-fav-opt bw-fav-new';
    neo.innerHTML = '<span class="bw-fav-opt-ic" aria-hidden="true">' + IC_PLUS + '</span><span class="bw-fav-opt-nm">新建文件夹…</span>';
    neo.onclick = async () => {
      menu.classList.add('hidden');
      const name = await Modal.prompt('新建收藏文件夹', '文件夹名称', '');
      if (!name || !name.trim()) return;
      const v = name.trim().slice(0, 30);
      pick(v);
    };
    menu.appendChild(neo);
    placeMenu(menu, x, y);
  }

  // ---------- Microsoft Edge 模式：顶部收藏夹栏（#bw-favbar）与右侧推挤式收藏夹面板（#bw-favs-panel）----------
  function shouldShowFavBar() {
    if (favBarMode === 'never') return false;
    if (favBarMode === 'newtab') return !hasPage;
    return true;
  }
  function updateFavBarOverflow() {
    if (!favBarEl || !favBarItemsEl || !favBarOverflowBtn) return;
    const nodes = [...favBarItemsEl.children].filter((el) => el.classList.contains('bw-favbar-item') || el.classList.contains('bw-favbar-folder'));
    for (const el of nodes) el.classList.remove('is-overflow-hidden');
    favBarOverflowEntries = [];
    favBarOverflowBtn.classList.add('hidden');
    if (!nodes.length || favBarEl.classList.contains('hidden')) return;
    const barWidth = favBarEl.clientWidth || 0;
    if (barWidth <= 0) return; // jsdom 或隐藏态无排版宽度，不做裁剪
    const style = typeof getComputedStyle === 'function' ? getComputedStyle(favBarEl) : null;
    const padX = style ? (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0) : 16;
    const maxW = Math.max(0, barWidth - padX);
    const gap = 2;
    let totalW = 0;
    const widths = nodes.map((el) => Math.ceil(el.getBoundingClientRect?.().width || el.offsetWidth || 0));
    for (let i = 0; i < widths.length; i++) totalW += widths[i] + (i > 0 ? gap : 0);
    if (totalW <= maxW) return;
    const budget = Math.max(0, maxW - 30); // 预留右侧 » 按钮宽度
    let used = 0;
    let overflowing = false;
    for (let i = 0; i < nodes.length; i++) {
      const w = widths[i] + (i > 0 ? gap : 0);
      if (!overflowing && used + w <= budget) {
        used += w;
      } else {
        overflowing = true;
        nodes[i].classList.add('is-overflow-hidden');
        const el = nodes[i];
        if (el.dataset.favFolder) {
          favBarOverflowEntries.push({ kind: 'folder', folder: el.dataset.favFolder });
        } else if (el.dataset.favUrl) {
          favBarOverflowEntries.push({ kind: 'fav', url: el.dataset.favUrl, title: el.dataset.favTitle || el.dataset.favUrl });
        }
      }
    }
    favBarOverflowBtn.classList.toggle('hidden', !favBarOverflowEntries.length);
  }
  function syncFavBarVisibility({ sync = true } = {}) {
    const showBar = shouldShowFavBar();
    const wasHidden = favBarEl ? favBarEl.classList.contains('hidden') : true;
    if (favBarEl) favBarEl.classList.toggle('hidden', !showBar);
    if (panel) panel.dataset.favbarMode = favBarMode;
    if (showBar) {
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(updateFavBarOverflow);
      else updateFavBarOverflow();
    }
    if (sync && visible && wasHidden === showBar) {
      syncBounds();
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => syncBounds());
    }
  }
  function setFavBarMode(mode, { persist = true, sync = true } = {}) {
    const next = FAVBAR_MODES.includes(mode) ? mode : 'always';
    favBarMode = next;
    if (persist) {
      try { localStorage.setItem(FAVBAR_MODE_KEY, next); } catch {}
    }
    renderFavBar();
    syncFavBarVisibility({ sync });
    return favBarMode;
  }
  function getFavBarMode() { return favBarMode; }
  function toggleFavBar() {
    return setFavBarMode(favBarMode === 'always' ? 'never' : 'always');
  }

  function openFavItemMenu(f, x, y) {
    const m = document.getElementById('ctx-menu');
    window.App?.resetCtxMenu?.('bw-fav-ctx');
    if (!window.App?.resetCtxMenu) m.className = 'bw-fav-ctx hidden';
    m.innerHTML = '';
    const mk = (icon, label, fn, danger) => {
      const d = document.createElement('div');
      d.className = 'ctx-item bw-fav-opt' + (danger ? ' danger' : '');
      d.innerHTML = '<span class="bw-fav-opt-ic" aria-hidden="true">' + icon + '</span><span class="bw-fav-opt-nm"></span>';
      d.querySelector('.bw-fav-opt-nm').textContent = label;
      d.onclick = () => { m.classList.add('hidden'); fn(); };
      m.appendChild(d);
    };
    mk(IC_OPEN, '在新标签页打开', () => newTab(f.url, f.title));
    mk(IC_CURR_TAB, '在当前标签打开', () => go(f.url));
    const sep1 = document.createElement('div');
    sep1.className = 'ctx-sep';
    m.appendChild(sep1);
    mk(IC_EDIT, '编辑名称', async () => {
      const name = await Modal.prompt('重命名收藏', '名称', f.title || f.url);
      if (!name || !name.trim()) return;
      if (!renameFav(f.url, name)) { MI.toast('名称未变化', 'err'); return; }
    });
    mk(IC_MOVE, '移动到文件夹…', () => openFavPosMenu(f.url, x, y, true, f.title));
    const sep2 = document.createElement('div');
    sep2.className = 'ctx-sep';
    m.appendChild(sep2);
    mk(IC_TRASH, '从收藏夹移除', () => {
      removeFav(f.url);
    }, true);
    placeMenu(m, x, y);
  }

  function openFavFolderMenu(name, folderIdx, allFolders, x, y) {
    const m = document.getElementById('ctx-menu');
    window.App?.resetCtxMenu?.('bw-fav-ctx');
    if (!window.App?.resetCtxMenu) m.className = 'bw-fav-ctx hidden';
    m.innerHTML = '';
    const addCtx = (icon, label, fn, opts = {}) => {
      const d = document.createElement('div');
      d.className = 'ctx-item bw-fav-opt' + (opts.danger ? ' danger' : '');
      if (opts.title) d.title = opts.title;
      d.innerHTML = '<span class="bw-fav-opt-ic" aria-hidden="true">' + icon + '</span><span class="bw-fav-opt-nm"></span>';
      d.querySelector('.bw-fav-opt-nm').textContent = label;
      d.onclick = () => { m.classList.add('hidden'); fn(); };
      m.appendChild(d);
    };
    addCtx(IC_EDIT, '重命名文件夹', async () => {
      const next = await Modal.prompt('重命名收藏文件夹', '文件夹名称', name);
      if (!next || !next.trim()) return;
      if (!renameFolder(name, next)) { MI.toast('文件夹名称未变化或已存在', 'err'); return; }
    });
    if (folderIdx > 0) {
      addCtx(IC_CARET_DOWN.replace('<svg', '<svg style="transform:rotate(180deg)"'), '上移文件夹', () => {
        moveFolder(name, allFolders[folderIdx - 1], false);
      });
    }
    if (folderIdx >= 0 && folderIdx < allFolders.length - 1) {
      addCtx(IC_CARET_DOWN, '下移文件夹', () => {
        moveFolder(name, allFolders[folderIdx + 1], true);
      });
    }
    const sep = document.createElement('div');
    sep.className = 'ctx-sep';
    m.appendChild(sep);
    addCtx(IC_TRASH, '删除文件夹「' + name + '」', () => {
      foldedFolders.delete(name);
      removeFolder(name);
    }, { danger: true, title: '文件夹内收藏移回根目录（收藏本身不删除）' });
    placeMenu(m, x, y);
  }

  function openFavBarFolderMenu(folderName, anchorX, anchorY) {
    const m = document.getElementById('ctx-menu');
    window.App?.resetCtxMenu?.('bw-fav-menu bw-favbar-menu');
    if (!window.App?.resetCtxMenu) m.className = 'bw-fav-menu bw-favbar-menu hidden';
    m.innerHTML = '';
    const items = favs().filter((f) => f.folder === folderName);
    const head = document.createElement('div');
    head.className = 'bw-fav-mhead';
    const title = document.createElement('div');
    title.className = 'bw-fav-mtitle';
    title.textContent = folderName;
    head.appendChild(title);
    m.appendChild(head);
    const listWrap = document.createElement('div');
    listWrap.className = 'bw-fav-mlist';
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'bw-favbar-menu-empty';
      empty.textContent = '空文件夹';
      listWrap.appendChild(empty);
    } else {
      for (const f of items) {
        const row = document.createElement('div');
        row.className = 'ctx-item bw-fav-opt';
        row.title = (f.title || f.url) + '\n' + f.url;
        const ico = makeSiteIcon(f.url, f.title || f.url, 'bw-favbar-ico');
        const nm = document.createElement('span');
        nm.className = 'bw-fav-opt-nm';
        nm.textContent = f.title || f.url;
        row.append(ico, nm);
        row.onclick = (ev) => {
          m.classList.add('hidden');
          if (ev.ctrlKey || ev.metaKey) newTab(f.url, f.title);
          else go(f.url);
        };
        row.onauxclick = (ev) => {
          if (ev.button === 1) {
            ev.preventDefault();
            m.classList.add('hidden');
            newTab(f.url, f.title);
          }
        };
        row.oncontextmenu = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          openFavItemMenu(f, ev.clientX, ev.clientY);
        };
        listWrap.appendChild(row);
      }
    }
    m.appendChild(listWrap);
    placeMenu(m, anchorX, anchorY);
  }

  function openFavBarOverflowMenu(anchorEl) {
    if (!favBarOverflowEntries.length) return;
    const m = document.getElementById('ctx-menu');
    window.App?.resetCtxMenu?.('bw-fav-menu bw-favbar-menu');
    if (!window.App?.resetCtxMenu) m.className = 'bw-fav-menu bw-favbar-menu hidden';
    m.innerHTML = '';
    const listWrap = document.createElement('div');
    listWrap.className = 'bw-fav-mlist';
    const allFavs = favs();
    for (const entry of favBarOverflowEntries) {
      if (entry.kind === 'folder') {
        const row = document.createElement('div');
        row.className = 'ctx-item bw-fav-opt';
        row.innerHTML = '<span class="bw-fav-opt-ic" aria-hidden="true">' + IC_FOLDER_CLOSED + '</span><span class="bw-fav-opt-nm"></span><span class="bw-fav-opt-cnt">›</span>';
        row.querySelector('.bw-fav-opt-nm').textContent = entry.folder;
        row.onclick = (ev) => {
          ev.stopPropagation();
          const r = row.getBoundingClientRect();
          openFavBarFolderMenu(entry.folder, r.left, r.bottom + 2);
        };
        listWrap.appendChild(row);
      } else {
        const f = allFavs.find((x) => x.url === entry.url) || { url: entry.url, title: entry.title };
        const row = document.createElement('div');
        row.className = 'ctx-item bw-fav-opt';
        row.title = (f.title || f.url) + '\n' + f.url;
        const ico = makeSiteIcon(f.url, f.title || f.url, 'bw-favbar-ico');
        const nm = document.createElement('span');
        nm.className = 'bw-fav-opt-nm';
        nm.textContent = f.title || f.url;
        row.append(ico, nm);
        row.onclick = (ev) => {
          m.classList.add('hidden');
          if (ev.ctrlKey || ev.metaKey) newTab(f.url, f.title);
          else go(f.url);
        };
        row.onauxclick = (ev) => {
          if (ev.button === 1) {
            ev.preventDefault();
            m.classList.add('hidden');
            newTab(f.url, f.title);
          }
        };
        listWrap.appendChild(row);
      }
    }
    m.appendChild(listWrap);
    const r = anchorEl.getBoundingClientRect();
    placeMenu(m, r.right - 220, r.bottom + 4);
  }

  function openFavBarModeMenu(anchorEl) {
    const m = document.getElementById('ctx-menu');
    window.App?.resetCtxMenu?.('bw-fav-menu bw-favbar-mode-menu');
    if (!window.App?.resetCtxMenu) m.className = 'bw-fav-menu bw-favbar-mode-menu hidden';
    m.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'bw-fav-mhead';
    head.innerHTML = '<div class="bw-fav-mtitle">显示收藏夹栏</div><div class="bw-fav-msub">快捷键 Ctrl+Shift+B 快速切换</div>';
    m.appendChild(head);
    const listWrap = document.createElement('div');
    listWrap.className = 'bw-fav-mlist';
    const options = [
      { id: 'always', label: '始终显示' },
      { id: 'newtab', label: '仅在新标签页显示' },
      { id: 'never', label: '从不显示' },
    ];
    for (const opt of options) {
      const isCur = favBarMode === opt.id;
      const d = document.createElement('div');
      d.className = 'ctx-item bw-fav-opt' + (isCur ? ' is-current' : '');
      d.dataset.favbarMode = opt.id;
      d.innerHTML = '<span class="bw-fav-opt-nm"></span>' + (isCur ? '<span class="bw-fav-opt-chk" aria-hidden="true">' + IC_CHECK + '</span>' : '');
      d.querySelector('.bw-fav-opt-nm').textContent = opt.label;
      d.onclick = () => {
        m.classList.add('hidden');
        setFavBarMode(opt.id);
      };
      listWrap.appendChild(d);
    }
    m.appendChild(listWrap);
    const r = anchorEl.getBoundingClientRect();
    placeMenu(m, r.right - 210, r.bottom + 4);
  }

  function renderFavBar() {
    if (!favBarItemsEl) return;
    ensureDefaultFavs();
    const list = favs();
    const rootItems = list.filter((f) => !f.folder);
    const allFolders = folders();
    favBarItemsEl.replaceChildren();
    if (!rootItems.length && !allFolders.length) {
      const empty = document.createElement('span');
      empty.className = 'bw-favbar-empty';
      empty.textContent = '点击地址栏 ☆ 添加收藏，书签会显示在这里';
      favBarItemsEl.appendChild(empty);
      favBarOverflowEntries = [];
      if (favBarOverflowBtn) favBarOverflowBtn.classList.add('hidden');
      return;
    }
    for (const f of rootItems) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bw-favbar-item';
      btn.dataset.favUrl = f.url;
      btn.dataset.favTitle = f.title || f.url;
      btn.title = (f.title || f.url) + '\n' + f.url;
      const ico = makeSiteIcon(f.url, f.title || f.url, 'bw-favbar-ico');
      const label = document.createElement('span');
      label.className = 'bw-favbar-label';
      label.textContent = f.title || f.url;
      btn.append(ico, label);
      btn.onclick = (ev) => {
        if (ev.ctrlKey || ev.metaKey) newTab(f.url, f.title);
        else go(f.url);
      };
      btn.onauxclick = (ev) => {
        if (ev.button === 1) { ev.preventDefault(); newTab(f.url, f.title); }
      };
      btn.oncontextmenu = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        openFavItemMenu(f, ev.clientX, ev.clientY);
      };
      favBarItemsEl.appendChild(btn);
    }
    allFolders.forEach((name, folderIdx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bw-favbar-folder';
      btn.dataset.favFolder = name;
      btn.title = '文件夹：' + name;
      const ico = document.createElement('span');
      ico.className = 'bw-favbar-folder-ic';
      ico.setAttribute('aria-hidden', 'true');
      ico.innerHTML = IC_FOLDER_CLOSED;
      const label = document.createElement('span');
      label.className = 'bw-favbar-label';
      label.textContent = name;
      btn.append(ico, label);
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const r = btn.getBoundingClientRect();
        openFavBarFolderMenu(name, r.left, r.bottom + 4);
      };
      btn.oncontextmenu = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        openFavFolderMenu(name, folderIdx, allFolders, ev.clientX, ev.clientY);
      };
      favBarItemsEl.appendChild(btn);
    });
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(updateFavBarOverflow);
    else updateFavBarOverflow();
  }

  function setFavsPanelOpen(open, { sync = true } = {}) {
    const next = !!open;
    const changed = favsPanelOpen !== next;
    favsPanelOpen = next;
    if (favsPanelEl) favsPanelEl.classList.toggle('hidden', !next);
    if (panel) panel.dataset.favsPanel = String(next);
    if (favsBtnEl) {
      favsBtnEl.classList.toggle('active', next);
      favsBtnEl.setAttribute('aria-pressed', String(next));
    }
    if (next) renderFavsPanel();
    if (sync && visible && changed) {
      syncBounds();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => { syncBounds(); updateFavBarOverflow(); });
      }
    }
    return favsPanelOpen;
  }
  function toggleFavsPanel() {
    return setFavsPanelOpen(!favsPanelOpen);
  }

  function renderFavsPanel() {
    if (!favsTreeEl) return;
    ensureDefaultFavs();
    const list = favs();
    const allFolders = folders();
    favsTreeEl.replaceChildren();
    if (favsSearchClearEl) favsSearchClearEl.classList.toggle('hidden', !favsPanelFilter);
    if (!list.length && !allFolders.length) {
      const empty = document.createElement('div');
      empty.className = 'bw-sb-none sb-empty';
      empty.innerHTML = '<svg class="ic sb-empty-ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.3l1.7 3.5 3.9.6-2.8 2.7.7 3.8L8 11.1l-3.5 1.8.7-3.8-2.8-2.7 3.9-.6z"/></svg><div class="sb-empty-title">暂无收藏</div><div class="sb-empty-sub">点击右上角 ☆+ 或地址栏星标添加网页</div>';
      favsTreeEl.appendChild(empty);
      return;
    }
    const qText = favsPanelFilter.trim().toLowerCase();
    const matchFav = (f) => {
      if (!qText) return true;
      return ((f.title || '') + ' ' + (f.url || '') + ' ' + (f.folder || '')).toLowerCase().includes(qText);
    };
    const clearPanelDropMarks = () => {
      favsTreeEl.querySelectorAll('.drop-before, .drop-after, .drop-target')
        .forEach((el) => el.classList.remove('drop-before', 'drop-after', 'drop-target'));
    };
    const nextInFolder = (arr, f) => {
      for (let k = arr.indexOf(f) + 1; k < arr.length; k++) {
        if ((arr[k].folder || '') === (f.folder || '')) return arr[k].url;
      }
      return null;
    };
    const mkItem = (f) => {
      const it = document.createElement('div');
      it.className = 'bw-sb-item bw-favs-item';
      it.dataset.favUrl = f.url;
      const ico = makeSiteIcon(f.url, f.title || f.url, 'bw-favs-ico');
      const info = document.createElement('div');
      info.className = 'bw-sb-info';
      const nm = document.createElement('span');
      nm.className = 'bw-sb-nm';
      nm.textContent = f.title || f.url;
      const tip = (f.title || f.url) + '\n' + f.url;
      nm.title = tip;
      it.title = tip;
      info.append(nm);
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'bw-sb-more';
      more.title = '更多操作';
      more.setAttribute('aria-label', '更多操作');
      more.innerHTML = IC_MORE;
      more.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const r = more.getBoundingClientRect();
        openFavItemMenu(f, r.left - 140, r.bottom + 2);
      };
      it.append(ico, info, more);
      it.onclick = (ev) => {
        if (ev.ctrlKey || ev.metaKey) newTab(f.url, f.title);
        else go(f.url);
      };
      it.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); newTab(f.url, f.title); } };
      it.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        openFavItemMenu(f, e.clientX, e.clientY);
      };
      it.draggable = true;
      it.addEventListener('dragstart', (e) => {
        dragFavUrl = f.url;
        try { e.dataTransfer?.setData('text/plain', f.url); if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'; } catch {}
        it.classList.add('dragging-src');
      });
      it.addEventListener('dragend', () => {
        dragFavUrl = null;
        it.classList.remove('dragging-src');
        clearPanelDropMarks();
      });
      it.addEventListener('dragover', (e) => {
        if (!dragFavUrl || dragFavUrl === f.url) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        const r = it.getBoundingClientRect();
        const after = !!r.height && e.clientY - r.top > r.height / 2;
        clearPanelDropMarks();
        it.classList.add(after ? 'drop-after' : 'drop-before');
      });
      it.addEventListener('dragleave', () => it.classList.remove('drop-before', 'drop-after'));
      it.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const src = dragFavUrl;
        dragFavUrl = null;
        const r = it.getBoundingClientRect();
        const after = !!r.height && e.clientY - r.top > r.height / 2;
        clearPanelDropMarks();
        if (!src || src === f.url) return;
        moveFavTo(src, f.folder || '', after ? nextInFolder(list, f) : f.url);
      });
      return it;
    };

    const rootItems = list.filter((f) => !f.folder && matchFav(f));
    rootItems.forEach((f) => favsTreeEl.appendChild(mkItem(f)));
    let matchedCount = rootItems.length;

    allFolders.forEach((name, folderIdx) => {
      const items = list.filter((f) => f.folder === name && matchFav(f));
      if (qText && !items.length && !name.toLowerCase().includes(qText)) return;
      matchedCount += items.length;
      const g = document.createElement('div');
      g.className = 'bw-sb-group';
      g.dataset.folder = name;
      const gTitle = document.createElement('div');
      gTitle.className = 'bw-sb-gtitle';
      gTitle.draggable = !qText;
      const gCaret = document.createElement('span');
      gCaret.className = 'bw-sb-gcaret';
      gCaret.innerHTML = IC_CARET_DOWN;
      const gIcon = document.createElement('span');
      gIcon.className = 'bw-sb-gicon';
      const gName = document.createElement('span');
      gName.className = 'bw-sb-gname';
      gName.textContent = name;
      gName.title = name;
      const gCnt = document.createElement('span');
      gCnt.className = 'bw-sb-gcnt';
      gCnt.textContent = String(items.length);
      gTitle.append(gCaret, gIcon, gName, gCnt);
      const gBody = document.createElement('div');
      gBody.className = 'bw-sb-gbody';
      const isFolded = () => !qText && foldedFolders.has(name);
      const paintTitle = () => {
        const folded = isFolded();
        gIcon.innerHTML = folded ? IC_FOLDER_CLOSED : IC_FOLDER_OPEN;
        gTitle.classList.toggle('folded', folded);
        gTitle.classList.toggle('empty', !items.length);
      };
      paintTitle();
      if (isFolded()) gBody.style.display = 'none';
      items.forEach((f) => gBody.appendChild(mkItem(f)));
      gTitle.onclick = () => {
        const fold = gBody.style.display !== 'none';
        if (fold) foldedFolders.add(name); else foldedFolders.delete(name);
        gBody.style.display = fold ? 'none' : '';
        paintTitle();
      };
      gTitle.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        openFavFolderMenu(name, folderIdx, allFolders, e.clientX, e.clientY);
      };
      const bindFolderDrop = (el, isBody) => {
        el.addEventListener('dragover', (e) => {
          if (dragFolderName) {
            if (dragFolderName === name) return;
            e.preventDefault();
            e.stopPropagation();
            const r = gTitle.getBoundingClientRect();
            const after = isBody || (!!r.height && e.clientY - r.top > r.height / 2);
            clearPanelDropMarks();
            g.classList.add(after ? 'drop-after' : 'drop-before');
            return;
          }
          if (!dragFavUrl) return;
          e.preventDefault();
          e.stopPropagation();
          clearPanelDropMarks();
          gTitle.classList.add('drop-target');
        });
        el.addEventListener('dragleave', (e) => {
          if (el.contains(e.relatedTarget)) return;
          gTitle.classList.remove('drop-target');
          g.classList.remove('drop-before', 'drop-after');
        });
        el.addEventListener('drop', (e) => {
          if (dragFolderName) {
            e.preventDefault();
            e.stopPropagation();
            const srcFolder = dragFolderName;
            dragFolderName = null;
            const r = gTitle.getBoundingClientRect();
            const after = isBody || (!!r.height && e.clientY - r.top > r.height / 2);
            clearPanelDropMarks();
            if (srcFolder && srcFolder !== name) moveFolder(srcFolder, name, after);
            return;
          }
          if (!dragFavUrl) return;
          e.preventDefault();
          e.stopPropagation();
          const src = dragFavUrl;
          dragFavUrl = null;
          clearPanelDropMarks();
          foldedFolders.delete(name);
          moveFavTo(src, name, null);
        });
      };
      gTitle.addEventListener('dragstart', (e) => {
        if (qText) { e.preventDefault(); return; }
        dragFolderName = name;
        dragFavUrl = null;
        try { e.dataTransfer?.setData('application/x-myide-fav-folder', name); } catch {}
        g.classList.add('dragging-src');
      });
      gTitle.addEventListener('dragend', () => {
        dragFolderName = null;
        g.classList.remove('dragging-src');
        clearPanelDropMarks();
      });
      bindFolderDrop(gTitle, false);
      bindFolderDrop(gBody, true);
      g.append(gTitle, gBody);
      favsTreeEl.appendChild(g);
    });

    if (qText && !matchedCount && !favsTreeEl.children.length) {
      const empty = document.createElement('div');
      empty.className = 'bw-sb-none bw-sb-nomatch';
      empty.innerHTML = '<div>未找到匹配的收藏</div><button type="button" class="bw-sb-reset-filter">清空搜索</button>';
      empty.querySelector('.bw-sb-reset-filter').onclick = () => {
        favsPanelFilter = '';
        if (favsSearchEl) favsSearchEl.value = '';
        renderFavsPanel();
      };
      favsTreeEl.appendChild(empty);
    }
  }

  // ---------- 初始化 ----------
  function init() {
    panel = document.getElementById('browser-panel');
    urlInput = document.getElementById('bw-url');
    favBtn = document.getElementById('bw-fav');
    ddEl = document.getElementById('bw-dd');
    viewEl = document.getElementById('browser-view');
    sbListEl = document.getElementById('bw-sb-list'); // 垂直标签栏抽屉里的收藏列表
    favBarEl = document.getElementById('bw-favbar');
    favBarItemsEl = document.getElementById('bw-favbar-items');
    favBarOverflowBtn = document.getElementById('bw-favbar-overflow');
    favsBtnEl = document.getElementById('bw-favs-btn');
    favsPanelEl = document.getElementById('bw-favs-panel');
    favsSearchEl = document.getElementById('bw-favs-search');
    favsSearchClearEl = document.getElementById('bw-favs-search-clear');
    favsTreeEl = document.getElementById('bw-favs-tree');
    // 网页深色：按钮三态循环 + 启动时把上次的选择推给主进程（nativeTheme）
    darkBtnEl = document.getElementById('bw-dark');
    if (darkBtnEl) darkBtnEl.onclick = (e) => { e.stopPropagation(); cycleDarkMode(); };
    initDarkMode();
    initProxySettings();
    devTabStore = BrowserTabs.create(localStorage);
    // 开发空间浏览器标签：全局独立（@global），切项目不清空；同时接管旧版按项目记录（adoptLegacySession）。
    devTabStore.load(window.App?.root || null);
    spaceTabStore = BrowserTabs.create(localStorage);
    // 浏览器空间标签：完全独立于开发空间（@browser-space），互不串标签。
    spaceTabStore.load('@browser-space');
    tabScope = window.App?.getSpaceMode?.() === 'browser' ? 'browser' : 'dev';
    tabStore = tabScope === 'browser' ? spaceTabStore : devTabStore;
    B()?.selectTab?.(tabStore.active.id);
    // 一次性把旧的「快照组」（带 tabs 数组的那种）迁移成活标签组：打开其中的网页
    // 并归入同名组。失败不阻断启动 —— 旧的浏览器不该因为一组数据迁移失败就打不开。
    try { devTabStore.migrateLegacyGroups(); } catch {}
    let savedTabLayout = 'vertical';
    try {
      const raw = localStorage.getItem(TAB_LAYOUT_KEY);
      if (raw === 'horizontal' || raw === 'vertical') savedTabLayout = raw;
    } catch {}
    let savedFavBarMode = 'always';
    try {
      const rawFavBar = localStorage.getItem(FAVBAR_MODE_KEY);
      if (FAVBAR_MODES.includes(rawFavBar)) savedFavBarMode = rawFavBar;
    } catch {}
    setVtabsExpanded(false, { sync: false });
    switchSidebar('groups'); storageStatus();
    setTabLayout(savedTabLayout, { persist: false, sync: false });
    setFavBarMode(savedFavBarMode, { persist: false, sync: false });
    setFavsPanelOpen(false, { sync: false });
    const vtabsEl = document.getElementById('bw-vtabs');
    const toggleVtabsBtn = document.getElementById('bw-vtabs-toggle');
    if (toggleVtabsBtn) toggleVtabsBtn.onclick = () => setVtabsExpanded(!vtabsExpanded);
    const railFavsBtn = document.getElementById('bw-rail-favs');
    if (railFavsBtn) railFavsBtn.onclick = () => { switchSidebar('favorites'); setVtabsExpanded(true); };
    const layoutBtn = document.getElementById('bw-tab-layout-btn');
    if (layoutBtn) layoutBtn.onclick = toggleTabLayout;
    const htabsLayoutBtn = document.getElementById('bw-htabs-layout-btn');
    if (htabsLayoutBtn) htabsLayoutBtn.onclick = toggleTabLayout;
    const vtabsLayoutBtn = document.getElementById('bw-vtabs-layout-btn');
    if (vtabsLayoutBtn) vtabsLayoutBtn.onclick = toggleTabLayout;
    const htabsNewBtn = document.getElementById('bw-htabs-new');
    if (htabsNewBtn) htabsNewBtn.onclick = () => newTab();
    if (favBarOverflowBtn) {
      favBarOverflowBtn.onclick = (e) => { e.stopPropagation(); openFavBarOverflowMenu(favBarOverflowBtn); };
    }
    if (favsBtnEl) favsBtnEl.onclick = () => toggleFavsPanel();
    const favsCloseBtn = document.getElementById('bw-favs-close');
    if (favsCloseBtn) favsCloseBtn.onclick = () => setFavsPanelOpen(false);
    const favsAddCurBtn = document.getElementById('bw-favs-add-cur');
    if (favsAddCurBtn) {
      favsAddCurBtn.onclick = (e) => {
        e.stopPropagation();
        if (!currentUrl) { MI.toast('请先打开网页再添加到收藏夹', 'err'); return; }
        if (isFav(currentUrl)) {
          MI.toast('当前网页已在收藏夹中', 'info');
          return;
        }
        addFav(currentUrl, currentTitle || currentUrl, '');
      };
    }
    const favsNewFolderBtn = document.getElementById('bw-favs-new-folder');
    if (favsNewFolderBtn) {
      favsNewFolderBtn.onclick = async () => {
        const name = await Modal.prompt('新建收藏文件夹', '文件夹名称', '');
        if (!name || !name.trim()) return;
        const v = name.trim().slice(0, 30);
        if (!addFolder(v)) { MI.toast('文件夹「' + v + '」已存在', 'err'); return; }
      };
    }
    const favsBarMenuBtn = document.getElementById('bw-favs-bar-menu');
    if (favsBarMenuBtn) {
      favsBarMenuBtn.onclick = (e) => { e.stopPropagation(); openFavBarModeMenu(favsBarMenuBtn); };
    }
    if (favsSearchEl) {
      favsSearchEl.addEventListener('input', () => {
        favsPanelFilter = favsSearchEl.value;
        renderFavsPanel();
      });
      favsSearchEl.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape' && favsPanelFilter) {
          ev.stopPropagation();
          favsPanelFilter = '';
          favsSearchEl.value = '';
          renderFavsPanel();
        }
      });
    }
    if (favsSearchClearEl) {
      favsSearchClearEl.onclick = () => {
        favsPanelFilter = '';
        if (favsSearchEl) { favsSearchEl.value = ''; favsSearchEl.focus(); }
        renderFavsPanel();
      };
    }
    if (favsTreeEl) {
      favsTreeEl.addEventListener('dragover', (e) => {
        if (!dragFavUrl && !dragFolderName) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      });
      favsTreeEl.addEventListener('drop', (e) => {
        if (dragFolderName) {
          const srcFolder = dragFolderName;
          dragFolderName = null;
          e.preventDefault();
          moveFolder(srcFolder, null, true);
          return;
        }
        if (!dragFavUrl) return;
        const src = dragFavUrl;
        dragFavUrl = null;
        e.preventDefault();
        moveFavTo(src, '', null);
      });
    }
    const htabsListEl = document.getElementById('bw-htabs-list');
    if (htabsListEl) {
      htabsListEl.oncontextmenu = event => { if (event.target.closest('.bw-htab, .bw-htab-group')) return; event.preventDefault(); event.stopPropagation(); openTabMenu(tabStore.active.id, event.clientX, event.clientY); };
      htabsListEl.addEventListener('wheel', event => {
        if (!event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
        htabsListEl.scrollLeft += event.deltaY;
      }, { passive: true });
    }
    document.getElementById('bw-tab-new').onclick = () => newTab();
    document.getElementById('bw-side-groups').onclick = () => switchSidebar('groups');
    document.getElementById('bw-side-favorites').onclick = () => switchSidebar('favorites');
    const railTabsEl = document.getElementById('bw-rail-tabs');
    if (railTabsEl) railTabsEl.oncontextmenu = event => { if (event.target.closest('.bw-rail-tab')) return; event.preventDefault(); event.stopPropagation(); openTabMenu(tabStore.active.id, event.clientX, event.clientY); };
    const groupsListEl = document.getElementById('bw-groups-list');
    if (groupsListEl) {
      groupsListEl.oncontextmenu = event => { if (event.target.closest('.bw-session-tab, .bw-live-group')) return; event.preventDefault(); event.stopPropagation(); openTabMenu(tabStore.active.id, event.clientX, event.clientY); };
      groupsListEl.addEventListener('scroll', syncVtabsScrollHint, { passive: true });
    }
    if (sbListEl) sbListEl.addEventListener('scroll', syncVtabsScrollHint, { passive: true });
    if (vtabsEl) vtabsEl.addEventListener('transitionend', event => {
      if (event.target === vtabsEl && event.propertyName === 'width') { cancelVtabsSync(); syncBounds(); }
    });
    window.addEventListener('beforeunload', () => { devTabStore?.save?.(); spaceTabStore?.save?.(); });
    // 列表空白处：拖收藏 = 移回根目录；拖文件夹 = 移到文件夹列表末尾
    if (sbListEl) {
      sbListEl.addEventListener('dragover', (e) => {
        if (dragFolderName) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          clearDropMarks();
          const groups = sbListEl.querySelectorAll('.bw-sb-group');
          const last = groups[groups.length - 1];
          if (last && last.dataset.folder !== dragFolderName) last.classList.add('drop-after');
          return;
        }
        if (!dragFavUrl) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        sbListEl.classList.add('drop-root');
      });
      sbListEl.addEventListener('dragleave', (e) => {
        if (!sbListEl.contains(e.relatedTarget)) {
          sbListEl.classList.remove('drop-root');
          clearDropMarks();
        }
      });
      sbListEl.addEventListener('drop', (e) => {
        sbListEl.classList.remove('drop-root');
        if (dragFolderName) {
          const srcFolder = dragFolderName;
          dragFolderName = null;
          clearDropMarks();
          e.preventDefault();
          if (!moveFolder(srcFolder, null, true)) return;
          renderSidebar();
          renderEmpty();
          return;
        }
        const src = dragFavUrl;
        dragFavUrl = null;
        clearDropMarks();
        hideRootZone();
        if (!src) return; // 外部拖入（文件等）不接管，交给默认行为
        e.preventDefault();
        if (!moveFavTo(src, '', null)) return;
        renderSidebar();
        renderEmpty();
      });
    }

    document.getElementById('bw-back').onclick = back;
    document.getElementById('bw-fwd').onclick = forward;
    document.getElementById('bw-reload').onclick = reload;
    document.getElementById('bw-home').onclick = home;
    document.getElementById('bw-immersive').onclick = () => setImmersive(!immersive);
    document.getElementById('bw-fullscreen').onclick = () => setFullscreen(!fullscreenWanted);
    const popBtn = document.getElementById('bw-popout');
    if (popBtn) popBtn.onclick = () => void popout();
    const retBtn = document.getElementById('bw-return-space');
    if (retBtn) retBtn.onclick = () => window.App?.returnFromBrowserSpace?.();
    const importStudyBtn = document.getElementById('bw-import-study');
    if (importStudyBtn) {
      importStudyBtn.onclick = async () => {
        if (!currentUrl) return;
        const urlToImport = currentUrl;
        if (window.App?.enterStudySpace) await window.App.enterStudySpace();
        if (window.StudyPanel?.openBilibiliUrl) {
          await window.StudyPanel.openBilibiliUrl(urlToImport);
          MI.toast('已导入视频到学习空间', 'ok');
        }
      };
    }
    document.getElementById('bw-open-default').onclick = openDefault;
    document.getElementById('bw-close').onclick = () => {
      if (window.App?.getSpaceMode?.() === 'browser') window.App.returnFromBrowserSpace?.();
      else App.closeBrowser();
    };
    document.getElementById('bw-err-retry').onclick = reload;
    const beSearchForm = document.getElementById('be-search-form');
    const beSearchInput = document.getElementById('be-search-input');
    if (beSearchForm && beSearchInput) {
      beSearchForm.onsubmit = (e) => {
        e.preventDefault();
        const q = beSearchInput.value.trim();
        if (!q) return;
        beSearchInput.value = '';
        go(q);
      };
    }
    favBtn.onclick = (e) => {
      e.stopPropagation(); // tree.js 全局 click 会关掉刚弹出的菜单（共享单例 ctx-menu）
      if (!currentUrl) { MI.toast('先打开一个网页再收藏', 'err'); return; }
      if (isFav(currentUrl)) { removeFav(currentUrl); }
      else {
        // 收藏时选择位置（根目录 / 文件夹 / 新建）——点 ☆ 直接弹菜单
        const r = favBtn.getBoundingClientRect();
        openFavPosMenu(currentUrl, r.left, r.bottom + 4, false);
        return;
      }
      renderFavBtn();
      renderSidebar();
      renderEmpty();
    };
    // 收藏列表新建文件夹（真正落盘：空文件夹也常驻显示，右键收藏可移动进去）
    const sbAdd = document.getElementById('bw-sb-add-folder');
    if (sbAdd) sbAdd.onclick = async () => {
      if (sidebarMode === 'groups') { saveTabGroup(); return; }
      const name = await Modal.prompt('新建收藏文件夹', '文件夹名称', '');
      if (!name || !name.trim()) return;
      const v = name.trim().slice(0, 30);
      if (!addFolder(v)) { MI.toast('文件夹「' + v + '」已存在', 'err'); return; }
      renderSidebar();
    };

    urlInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); go(urlInput.value); urlInput.blur(); }
      else if (e.key === 'Escape') { e.preventDefault(); urlInput.value = currentUrl; closeDd(); urlInput.blur(); }
    });
    urlInput.addEventListener('focus', () => { urlInput.select(); closeDd(); });
    urlInput.addEventListener('input', () => renderDd(urlInput.value));
    urlInput.addEventListener('blur', () => setTimeout(closeDd, 150));

    // 占位区、收藏夹栏或消息区尺寸变化时同步原生视图与溢出折叠。
    if (typeof ResizeObserver === 'function') {
      const boundsObserver = new ResizeObserver(syncBounds);
      boundsObserver.observe(viewEl);
      const messageOverlay = document.getElementById('message-overlay');
      if (messageOverlay) boundsObserver.observe(messageOverlay);
      if (favBarEl) {
        const favBarObserver = new ResizeObserver(() => updateFavBarOverflow());
        favBarObserver.observe(favBarEl);
      }
    }
    window.addEventListener('resize', () => { syncBounds(); updateFavBarOverflow(); });
    // 浮层（Modal / ctx-menu / 菜单 / 弹框 / 拖拽遮罩 / 自动隐藏边栏）显隐 → 摘掉或挂回 WebContentsView
    const getBodyOverlayFlags = () => {
      if (typeof document === 'undefined' || !document?.body) return '';
      return [
        'chrome-autohide-top', 'chrome-peek-top',
        'chrome-autohide-left', 'chrome-peek-left',
        'browser-fullscreen', 'editor-fullscreen', 'editor-collapsed',
      ].filter(c => document.body.classList.contains(c)).join('|');
    };
    let lastBodyOverlayFlags = getBodyOverlayFlags();
    const overlayMo = new MutationObserver(mutations => {
      if (typeof document === 'undefined' || !document?.body) return;
      let bodyChanged = false;
      let otherChanged = false;
      for (const m of mutations) {
        if (m.type === 'attributes') {
          if (m.target === document.body) bodyChanged = true;
          else otherChanged = true;
          continue;
        }
        if (m.type !== 'childList') continue;
        otherChanged = true;
        for (const node of m.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.tagName === 'DIALOG' || node.id === 'ctx-submenu' || node.id === 'theme-menu' ||
            node.id === 'space-switcher-menu' || node.id === 'toolbar-more-pop' || node.id === 'tree-hide-menu' ||
            node.matches?.('.ai-reading-pop, .ai-perm-pop, .ai-engine-pop, .ai-ctx-pop, .ai-at-pop, .proj-all-menu, .proj-menu, .reader-setting-popover, .reader-more-menu, .reader-context-menu, .remote-file-menu, .remote-ops-menu, .remote-ops-dlg-mask, .remote-drawer-mask, .resize-drag-overlay, .study-center-drag-overlay, .editor-pane-drag-overlay')) {
            overlayMo.observe(node, { attributes: true, attributeFilter: ['open', 'class', 'hidden', 'style'] });
          }
        }
      }
      const nextBodyFlags = bodyChanged ? getBodyOverlayFlags() : lastBodyOverlayFlags;
      const bodyOverlayChanged = bodyChanged && nextBodyFlags !== lastBodyOverlayFlags;
      lastBodyOverlayFlags = nextBodyFlags;
      if (otherChanged || bodyOverlayChanged) syncOverlay();
    });
    const observeOverlayAttr = (el, filter) => {
      if (el) overlayMo.observe(el, { attributes: true, attributeFilter: filter });
    };
    observeOverlayAttr(document.getElementById('modal-mask'), ['class', 'hidden']);
    observeOverlayAttr(document.getElementById('ctx-menu'), ['class', 'hidden', 'style']);
    observeOverlayAttr(document.getElementById('ctx-submenu'), ['class', 'hidden', 'style']);
    observeOverlayAttr(ddEl, ['class', 'hidden']);
    observeOverlayAttr(document.getElementById('bw-proxy-settings'), ['hidden', 'class']);
    observeOverlayAttr(document.getElementById('theme-menu'), ['hidden', 'class', 'style']);
    observeOverlayAttr(document.getElementById('space-switcher-menu'), ['hidden', 'class', 'style']);
    observeOverlayAttr(document.getElementById('toolbar-more-pop'), ['hidden', 'class', 'style']);
    observeOverlayAttr(document.getElementById('tree-hide-menu'), ['hidden', 'class', 'style']);
    observeOverlayAttr(document.getElementById('statusbar'), ['class']);
    observeOverlayAttr(document.getElementById('ai-dsh-popover'), ['hidden', 'class']);
    for (const dlg of document.querySelectorAll('dialog')) {
      observeOverlayAttr(dlg, ['open', 'class', 'hidden']);
    }
    overlayMo.observe(document.body, { childList: true, attributes: true, attributeFilter: ['class'] });
    const aiPanelEl = document.getElementById('ai-panel');
    if (aiPanelEl) overlayMo.observe(aiPanelEl, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
    const dshAnchor = document.getElementById('ai-dsh-anchor');
    if (dshAnchor) {
      dshAnchor.addEventListener('mouseenter', syncOverlay);
      dshAnchor.addEventListener('mouseleave', syncOverlay);
      dshAnchor.addEventListener('focusin', syncOverlay);
      dshAnchor.addEventListener('focusout', syncOverlay);
    }
    document.addEventListener('keydown',event=>{
      if(!visible||event.isComposing||overlayOpen())return;
      if (event.ctrlKey && event.shiftKey && !event.altKey && (event.code === 'Comma' || event.key === ',' || event.key === '<')) {
        event.preventDefault(); event.stopImmediatePropagation();
        toggleTabLayout();
        return;
      }
      if (event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === 'b') {
        event.preventDefault(); event.stopImmediatePropagation();
        toggleFavBar();
        return;
      }
      if (event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === 'o') {
        event.preventDefault(); event.stopImmediatePropagation();
        toggleFavsPanel();
        return;
      }
      if(event.ctrlKey&&!event.altKey&&['t','w','tab'].includes(event.key.toLowerCase())) {
        event.preventDefault(); event.stopImmediatePropagation();
        const key=event.key.toLowerCase(); if(key==='t'){if(event.shiftKey)reopenTab();else newTab();}else if(key==='w')closeTabs([tabStore.active.id]);else cycleTab(event.shiftKey?-1:1);return;
      }
      if(event.key==='F11'&&!event.ctrlKey&&!event.altKey&&!event.shiftKey){event.preventDefault();event.stopImmediatePropagation();setFullscreen(!fullscreenWanted);}
      else if(event.key==='F10'&&!event.ctrlKey&&!event.altKey&&!event.shiftKey&&!editorCollapsed()){event.preventDefault();event.stopImmediatePropagation();setImmersive(!immersive);}
      else if(event.key==='Escape'&&fullscreenWanted&&ddEl.classList.contains('hidden')){event.preventDefault();event.stopImmediatePropagation();setFullscreen(false);}
      // Esc 退出页内全屏：只在系统全屏没开着时才管，避免和上一行抢同一个键
      else if(event.key==='Escape'&&!fullscreenWanted&&immersive&&ddEl.classList.contains('hidden')){event.preventDefault();event.stopImmediatePropagation();setImmersive(false);}
    },true);
    // 整窗缩放变化 → CSS↔DIP 映射改变，主进程换算 bounds 需重新上报
    if (window.myIDE && myIDE.win && myIDE.win.onZoom) {
      myIDE.win.onZoom(() => {
        const resync = () => { lastSentBounds = null; syncBounds(); };
        setTimeout(resync, 30);
        setTimeout(resync, 200);
      });
    }

    const b = B();
    if (b) {
      if(b.onNewTab)b.onNewTab(info=>{if(!info||!tabStore.state.tabs.some(t=>t.id===info.sourceTabId))return;if(visible)newTab(info.url);else{tabStore.add(info.url,'',false);renderTabs();renderGroups();storageStatus();}});
      if(b.onTranslate)b.onTranslate(text=>{if(visible&&typeof text==='string'&&window.Translate)Translate.run(text);});
      // 主进程转发的 view 内快捷键（Ctrl+4 / Alt+←→ / Ctrl+R、F5 / Ctrl+L）
      if (b.onCmd) b.onCmd((cmd) => {
        if (cmd === 'toggle') toggle();
        else if (!visible) return;
        else if (cmd === 'new-tab') newTab();
        else if (cmd === 'close-tab') closeTabs([tabStore.active.id]);
        else if (cmd === 'reopen-tab') reopenTab();
        else if (cmd === 'next-tab') cycleTab(1);
        else if (cmd === 'previous-tab') cycleTab(-1);
        else if (cmd === 'back') back();
        else if (cmd === 'forward') forward();
        else if (cmd === 'reload') reload();
        else if (cmd === 'focus-url') { urlInput.focus(); urlInput.select(); }
        else if (cmd === 'toggle-tab-layout') toggleTabLayout();
        else if (cmd === 'toggle-favbar') toggleFavBar();
        else if (cmd === 'toggle-favs-panel') toggleFavsPanel();
        else if (cmd === 'fullscreen') setFullscreen(!fullscreenWanted);
        else if (cmd === 'immersive') setImmersive(!immersive);
        else if (cmd === 'exit-fullscreen') setFullscreen(false);
        else if (cmd === 'exit-immersive') { if (immersive) setImmersive(false); }
      });
      // 主进程页面状态回推（url/title/loading/canBack/canFwd/progress/err）
      if (b.onState) b.onState((s) => onState(s));
    }
  }

  function aiOperation(operation,args={}) {
    if(operation==='tabs'||operation.startsWith('tab_'))return aiTabOperation(operation,args);
    if(operation==='state')return {visible,fullscreen,immersive,colorScheme:darkMode,favorites:favs().slice(0,100),folders:folders().slice(0,100),favoritesTruncated:favs().length>100};
    if(operation==='fullscreen')return setFullscreen(args.enabled).then(result=>({...result,ok:!result.error,committed:!result.error}));
    if(operation==='immersive'){setImmersive(!!args.enabled);return {ok:true,immersive};}
    if(operation==='color_scheme')return (async()=>{
      const result=await B().setColorScheme(args.scheme);if(!result?.ok)return {ok:false,error:result?.error||'网页显示设置未生效'};
      darkMode=args.scheme;lastSentColorScheme=darkMode;renderDarkBtn();
      try{localStorage.setItem(DARK_KEY,darkMode);}catch{return {ok:false,committed:true,colorScheme:darkMode,errorCode:'BROWSER_SAVE_FAILED',error:'网页显示已生效，但偏好保存失败'};}
      return {...result,committed:true,colorScheme:darkMode};
    })();
    if(operation==='reveal'){
      if(tabStore){tabStore.update(tabStore.active.id,{url:args.url,title:args.url});mountedTabs.add(tabStore.active.id);renderTabs();renderGroups();storageStatus();}
      hasPage=true;currentUrl=args.url;urlInput.value=args.url;
      renderDefaultButton();
      document.getElementById('browser-empty').classList.add('hidden');
      document.getElementById('browser-error').classList.add('hidden');viewEl.classList.remove('hidden');
      suppressAutoMount=true;
      try {
        App.showTool('browser');window.App?.setEditorCollapsed?.(false);
      } finally {
        suppressAutoMount=false;
      }
      if(shouldMountNativeView())mountView(null);
      else if(visible&&!editorCollapsed()&&overlayOpen())syncOverlay();
      // AI导航后解除地址栏焦点，让状态回推能够显示真实的新地址。
      setTimeout(()=>{urlInput.blur();urlInput.value=currentUrl;},0);return {ok:true};
    }
    let changed=false;
    if(operation==='favorite_add')changed=addFav(args.url,args.title,args.folder||'');
    else if(operation==='favorite_remove'){changed=isFav(args.url);if(changed)removeFav(args.url);}
    else throw Error('不支持的浏览器面板操作');
    renderFavBtn();renderSidebar();renderEmpty();return {ok:true,changed,favorite:favs().find(f=>f.url===args.url)||null};
  }

  return {
    aiOperation, newTab, activateTab, ensureBackgroundTab, closeTabs, reopenTab, toggleTabMute, saveTabGroup, openTabGroup, switchSidebar, setProject, saveTabs,
    setTabScope, getTabScope: () => tabScope,
    get tabs(){return tabStore?.state.tabs || [];}, get activeTabId(){return tabStore?.state.active;},
    init, show, hide, toggle, open, popout, go, back, forward, reload, home, onState, syncBounds, syncEditorVisibility, syncOverlay, batchUiUpdate, syncThemeColorScheme,
    normalizeInput, addHistory, clearHistory, addFav, removeFav, isFav, renderEmpty,
    folders, addFolder, removeFolder, moveFav, moveFavTo, renameFav,
    cycleDarkMode, get darkMode() { return darkMode; },
    setFullscreen,get fullscreen(){return fullscreen;},get htmlFullscreen(){return htmlFullscreen;},
    setImmersive,get immersive(){return immersive;},
    setVtabsExpanded, get vtabsExpanded() { return vtabsExpanded; },
    setTabLayout, toggleTabLayout, get tabLayout() { return tabLayout; },
    setFavBarMode, getFavBarMode, toggleFavBar, get favBarMode() { return favBarMode; },
    setFavsPanelOpen, toggleFavsPanel, get favsPanelOpen() { return favsPanelOpen; },
    // 仅自检用：从 localStorage 重新读一遍标签（验证截断列表、老数据迁移等
    // 需要「先塞数据再加载」的场景；正常流程只在启动时 load 一次）
    __testReloadTabs: () => { tabStore.load(window.App?.root || null); renderTabs(); renderGroups(); storageStatus(); return tabStore.state; },
    get visible() { return visible; },
    get url() { return currentUrl; },
    get title() { return currentTitle; },
  };
})();
window.BrowserPanel = BrowserPanel;
// BrowserService —— 面向全应用（开发 / 学习 / 阅读 / AI 面板 / 插件）的统一浏览器能力服务层
// 支持：1) 跳入浏览器空间打开并带「← 返回原空间」 2) 独立轻量小窗预览（不离开当前空间） 3) 静默后台开标签与状态读取
window.BrowserService = {
  async open(url, { newTab = false, reuseMatch = null, fromSpace = null } = {}) {
    const normalized = BrowserPanel.normalizeInput(url);
    if (!normalized) return { ok: false, error: '无效网页地址' };
    const callerSpace = fromSpace || window.App?.getSpaceMode?.() || 'dev';
    if (window.App?.enterBrowserSpace) {
      await window.App.enterBrowserSpace({ fromSpace: callerSpace === 'browser' ? null : callerSpace });
    } else {
      BrowserPanel.open(normalized);
      return { ok: true, url: normalized };
    }
    const tabs = BrowserPanel.tabs || [];
    const active = tabs.find((t) => t.id === BrowserPanel.activeTabId);
    let matched = null;
    if (reuseMatch) {
      matched = tabs.find((t) => {
        if (!t?.url) return false;
        if (typeof reuseMatch === 'function') return reuseMatch(t.url, t);
        if (reuseMatch instanceof RegExp) return reuseMatch.test(t.url);
        return String(t.url).toLowerCase().includes(String(reuseMatch).toLowerCase());
      }) || null;
    }
    if (matched) {
      if (matched.id !== active?.id) BrowserPanel.activateTab?.(matched.id);
      if (normalized && matched.url !== normalized && !reuseMatch) BrowserPanel.go?.(normalized);
    } else if (newTab && BrowserPanel.newTab) {
      BrowserPanel.newTab(normalized);
    } else if (BrowserPanel.go) {
      BrowserPanel.go(normalized);
    } else {
      BrowserPanel.open(normalized);
    }
    return { ok: true, url: normalized };
  },
  popout(url, opts = {}) {
    return BrowserPanel.popout(url, opts);
  },
  closePopout() {
    return window.myIDE?.browser?.popoutClose?.() || Promise.resolve({ ok: false });
  },
  pinPopout(pinned) {
    return window.myIDE?.browser?.popoutPin?.(!!pinned) || Promise.resolve({ ok: false });
  },
  openBackground(url) {
    const normalized = BrowserPanel.normalizeInput(url);
    if (!normalized) return { ok: false, error: '无效网页地址' };
    if (BrowserPanel.newTab) {
      BrowserPanel.newTab(normalized, '', null, null, { focusPage: false });
      return { ok: true, url: normalized };
    }
    return { ok: false, error: '后台标签不可用' };
  },
  listTabs() {
    return (BrowserPanel.tabs || []).map((t) => ({ id: t.id, url: t.url || '', title: t.title || '' }));
  },
  getActivePage() {
    return { url: BrowserPanel.url || '', title: BrowserPanel.title || '', visible: !!BrowserPanel.visible };
  },
  isVisible() {
    return !!BrowserPanel.visible;
  },
};
