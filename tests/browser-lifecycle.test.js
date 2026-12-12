// tests/browser-lifecycle.test.js —— 浏览器 / WebContentsView 全生命周期、B 站解码、跨空间清理、AI 链接不跳空间与水平收藏入口回归测试
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const rootDir = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');
const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('ok ' + name);
}

(async () => {
  await test('1. 主进程 Space Gate、overlay 白名单、stale 防残留与解码偏好（HEVC 12 → AVC 7）契约与行为', async () => {
    const mainSrc = read('main.js');
    const preloadSrc = read('preload.js');

    // preload 暴露 app.setSpace 与 browser.setImmersiveState
    assert(preloadSrc.includes("setSpace: (space) => ipcRenderer.invoke('app:set-space', space)"), 'preload 暴露 app.setSpace');
    assert(preloadSrc.includes("setImmersiveState: (enabled) => ipcRenderer.invoke('browser:immersive-state', !!enabled)"), 'preload 暴露 browser.setImmersiveState');

    // 主进程 Space Gate + 互斥卸载 + 禁止把 studyBiliView 当 overlay
    assert(mainSrc.includes("ipcMain.handle('app:set-space'"), '主进程注册 app:set-space');
    assert(mainSrc.includes('function getOverlayChildViews(cv)'), '主进程仅重排白名单浮层视图');
    assert(!mainSrc.includes("typeof aiApprovalView !== 'undefined'"), '已清理未定义的 aiApprovalView 死代码');
    assert(mainSrc.includes("if (activeAppSpace === 'bookshelf')") && mainSrc.includes('blockedBySpace: true'), 'browser:view-open / view-bounds 具备 bookshelf 空间门禁');
    assert(mainSrc.includes("if (activeAppSpace === 'bookshelf' || activeAppSpace === 'browser')"), 'study:bili-dock-mount / bounds 具备 bookshelf/browser 空间门禁');
    assert(mainSrc.includes('pauseAndMuteStudyView(target)'), '卸载非浮窗 studyBiliView 时静音并暂停');
    assert(mainSrc.includes('mainWindow.on(\'restore\', refreshMountedNativeViews)'), '最小化恢复时重绘已挂载原生视图');
    assert(mainSrc.includes('try { closeBwPopout(); } catch {}'), '主窗口关闭时清理 bwPopoutWin');
    assert(mainSrc.includes("cmd = 'toggle-tab-layout'") && mainSrc.includes("cmd = 'exit-immersive'"), 'bwView 透传 Ctrl+Shift+, 与 Esc 退出沉浸模式');
    assert(mainSrc.includes("cmd === 'focus-url'") && mainSrc.includes('mainWindow.webContents.focus()'), 'Ctrl+L 拉回宿主焦点到地址栏');

    // createBwView 也接入 applyBiliCodecPreference，防止共享 partition 时写脏 videoCodec: 12
    const createBwSection = mainSrc.slice(mainSrc.indexOf('function createBwView('), mainSrc.indexOf('let bwHideDesired = false;'));
    assert(createBwSection.includes('applyBiliCodecPreference(wc)'), 'createBwView 访问 B 站同样执行解码偏好保护');

    // 直接抽取并执行 applyBiliCodecPreference 内嵌脚本，验证 HEVC(12)/缺失 → AVC(7)，放行 7 与 13
    const fnStart = mainSrc.indexOf('function applyBiliCodecPreference(');
    const fnEnd = mainSrc.indexOf('function pauseAndMuteStudyView(');
    const fnSrc = mainSrc.slice(fnStart, fnEnd);
    const scriptMatch = fnSrc.match(/wc\.executeJavaScript\(`([\s\S]*?)`,\s*false\)/);
    assert(scriptMatch, '应提取到 applyBiliCodecPreference 注入脚本');
    const rawTemplate = scriptMatch[1].replace(/\\\\\./g, '\\.');

    const runCodecScript = (initialProfile, forceWrite = false) => {
      const store = new Map();
      if (initialProfile !== undefined) store.set('bpx_player_profile', JSON.stringify(initialProfile));
      const code = rawTemplate.replace('${JSON.stringify(!!force)}', JSON.stringify(!!forceWrite));
      const sandbox = {
        location: { hostname: 'www.bilibili.com' },
        localStorage: {
          getItem: (k) => (store.has(k) ? store.get(k) : null),
          setItem: (k, v) => { store.set(k, String(v)); },
        },
      };
      const changed = vm.runInNewContext(code, sandbox);
      return { changed, profile: JSON.parse(store.get('bpx_player_profile') || '{}') };
    };

    const rHevc = runCodecScript({ media: { videoCodec: 12 } });
    assert.equal(rHevc.changed, true, 'HEVC (12) 必须被拦截并改写');
    assert.equal(rHevc.profile.media.videoCodec, 7, 'HEVC (12) 应强制切回 AVC (7)');

    const rEmpty = runCodecScript({});
    assert.equal(rEmpty.changed, true, '缺失 videoCodec 时写入默认 AVC (7)');
    assert.equal(rEmpty.profile.media.videoCodec, 7);

    const rAvc = runCodecScript({ media: { videoCodec: 7 } });
    assert.equal(rAvc.changed, false, '已是 AVC (7) 时保持不变');
    assert.equal(rAvc.profile.media.videoCodec, 7);

    const rAv1 = runCodecScript({ media: { videoCodec: 13 } });
    assert.equal(rAv1.changed, false, '已是 AV1 (13) 时允许放行');
    assert.equal(rAv1.profile.media.videoCodec, 13);

    const rForce = runCodecScript({ media: { videoCodec: 13 } }, true);
    assert.equal(rForce.changed, true, '自愈 force=true 时强制切回 AVC (7)');
    assert.equal(rForce.profile.media.videoCodec, 7);

    // 验证 study-popout.js 认领视图时触发 onClaimBiliView 避免竞态
    const popoutMod = require('../src/main/study/study-popout');
    let claimed = 0;
    const fakeView = {
      webContents: {
        isDestroyed: () => false,
        getURL: () => 'https://www.bilibili.com/video/BV1xx411c7mD',
        setBackgroundThrottling() {},
      },
      setBounds() {},
    };
    const mainCvChildren = [fakeView];
    const fakeMainWin = {
      isDestroyed: () => false,
      webContents: { isDestroyed: () => false, send() {} },
      contentView: {
        children: mainCvChildren,
        removeChildView(v) { const i = mainCvChildren.indexOf(v); if (i >= 0) mainCvChildren.splice(i, 1); },
      },
    };
    class FakeBW {
      constructor() {
        this.destroyed = false;
        this.webContents = { isDestroyed: () => false, send() {}, on() {}, setWindowOpenHandler() {}, getZoomFactor: () => 1 };
        this.contentView = { children: [], addChildView(v) { this.children.push(v); }, removeChildView() {} };
      }
      isDestroyed() { return this.destroyed; }
      on() {}
      once() {}
      setTitle() {}
      setAlwaysOnTop() {}
      getContentSize() { return [720, 432]; }
      loadFile() { return Promise.resolve(); }
      close() { this.destroyed = true; }
      destroy() { this.destroyed = true; }
    }
    const svc = popoutMod.createService({
      BrowserWindow: FakeBW,
      headless: true,
      getMainWindow: () => fakeMainWin,
      getStudyMiniView: () => fakeView,
      setStudyMiniView() {},
      findBiliView: () => fakeView,
      isBiliWebContents: () => true,
      isSafeBiliNavUrl: () => true,
      getPendingUrl: () => '',
      ensureStudyMiniCss: async () => true,
      wakeStudyMiniView() {},
      onClaimBiliView: () => { claimed++; },
      onReturnBiliView() {},
    });
    const popRes = await svc.open({ mode: 'bilibili', biliUrl: 'https://www.bilibili.com/video/BV1xx411c7mD' });
    assert.equal(popRes.ok, true);
    assert.equal(claimed, 1, 'studyPopout.open 必须先调用 onClaimBiliView 递增序号');
    assert.equal(mainCvChildren.includes(fakeView), false, '浮窗接管后从主窗口摘除视图');
    svc.dispose();

    // 验证 ai-approval-ui 导出 getApprovalViews / getApprovalView
    const approvalUi = require('../src/main/ai/ai-approval-ui').createUI({
      ipcMain: { handle() {} },
      WebContentsView: function () {},
      getWindow: () => null,
      stopRequest() {},
    });
    assert.equal(typeof approvalUi.getApprovalViews, 'function');
    assert.equal(typeof approvalUi.getApprovalView, 'function');
    assert.deepEqual(approvalUi.getApprovalViews(null), []);
  });

  await test('2. 跨空间切换（学习空间 B 站小窗/中栏 → 阅读空间 / 浏览器空间 / 开发空间）强制卸载并通知主进程', async () => {
    const dom = new JSDOM(read('renderer/index.html'), {
      url: 'https://lifecycle-space.test/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    const d = w.document;

    const spaceCalls = [];
    const studyEvents = [];
    let studyCenter = true;
    let bwVisible = false;
    let bwScope = 'dev';

    w.MI = { activeRoot: null, toast() {}, log() {}, loadPlugins: async () => {} };
    w.DocumentPaths = require('../renderer/document-paths.js');
    w.Shortcuts = { label: () => '', bindings: () => [], format: () => '', invalidateContext() {}, init() {}, onChanged() {}, execute() {}, isCapturing: () => false };
    w.Theme = { initPicker() {}, toggle() {} };
    w.NavigationHistory = { init() {}, reset() {}, state: () => ({ busy: false, back: 0, forward: 0 }) };
    w.QuickOpen = { invalidate() {} };
    w.Outline = { refresh() {} };
    w.MdEditor = { invalidateWikiIndex() {} };
    w.Bookshelf = { visible: false, show() { this.visible = true; }, hide() { this.visible = false; }, refresh() {}, projectChanged() {} };
    w.ReadingSpace = { active: false, enter() { this.active = true; }, leave() { this.active = false; }, isActive() { return this.active; }, showShelf() {} };
    w.LaunchPanel = { init() {}, refresh() {} };
    w.QuickLaunch = { init() {}, show() {}, hide() {} };
    w.DbPanel = { init() {}, syncVisible() {} };
    w.RemotePanel = { init() {}, syncVisible() {} };
    w.ClipboardPanel = { syncVisible() {} };
    w.GitLog = { setRoot() {}, isOpen: () => false, open() {}, hide() {} };
    w.GitPanel = { rootDir: null, refresh() {}, syncVisible() {} };
    w.Tree = { setRoot() {}, setFontPx() {}, refresh() {}, collapseAll() {}, expandAll() {}, getExpandedPaths: () => [], setExpandedPaths() {}, select() {} };
    w.Session = { save() {}, saveNow: () => ({ ok: true }), async restore() {} };
    w.AiPanel = { init() {}, syncVisible() {}, syncSessionSidebar() {}, onPageChange() {}, onProjectsChange() {}, beforeProjectChange() {}, onEditorProjectChange() {} };
    w.Viewer = {
      openTabs: [], activeTab: null,
      async saveAllDirty() { return { ok: true }; },
      swapWorkspace() { return true; },
      getWorkspaceKey: () => 'dev',
      closeAll() {}, syncEmptyState() {}, renderActive() {}, refreshSelectionStatus() {}, syncFontLabel() {},
    };
    w.StudyPanel = {
      init() {},
      syncVisible(v, opts) { studyEvents.push({ op: 'syncVisible', v: !!v, force: !!opts?.force }); },
      getState: () => ({ centerStageMode: studyCenter }),
      async setCenterStageMode(v) { studyCenter = !!v; studyEvents.push({ op: 'center', v: !!v }); return { ok: true }; },
      refreshDirCard() {}, syncDockBounds() {}, onProjectChange() {}, async onStudyScopeChange() {},
      async pauseIfNotPopout() { studyEvents.push({ op: 'pause' }); },
      async flushPersistence() {},
      getStudyRoot: () => 'D:/study-demo',
    };
    w.BrowserPanel = {
      init() {},
      setTabScope(s) { bwScope = s; },
      getTabScope: () => bwScope,
      show() { bwVisible = true; d.getElementById('browser-panel').classList.remove('hidden'); },
      hide() { bwVisible = false; d.getElementById('browser-panel').classList.add('hidden'); },
      setProject() {}, saveTabs: () => ({ ok: true }), syncOverlay() {}, syncEditorVisibility() {}, syncBounds() {},
      get visible() { return bwVisible; },
    };
    w.myIDE = {
      app: {
        getVersion: async () => '0.8.5',
        setSpace: async (sp) => { spaceCalls.push(sp); return { ok: true, space: sp }; },
        onOpenProject() {},
      },
      win: {
        isMaximized: async () => false,
        getState: async () => ({ maximized: false, fullscreen: false }),
        onStateChanged() {}, onFullscreenChanged() {}, onZoom() {},
      },
      fs: {
        getRecent: async () => [],
        setRecent: async () => {},
        inspectDirectory: async () => ({ ok: true }),
        watch: async () => {},
        onChanged() {},
      },
      settings: { mirrorReadSync: () => ({ ok: false, data: null }) },
      plugins: { loadAll: async () => [], onChanged() {} },
    };

    w.eval(read('renderer/app.js'));

    // 进入学习空间
    await w.App.enterStudySpace();
    assert.equal(w.App.getSpaceMode(), 'study');
    assert.equal(spaceCalls.at(-1), 'study');

    // 从学习空间（带中栏）切到阅读空间
    studyCenter = true;
    studyEvents.length = 0;
    await w.App.enterBookshelfSpace();
    assert.equal(w.App.getSpaceMode(), 'bookshelf');
    assert.equal(spaceCalls.at(-1), 'bookshelf', '进入阅读空间第一时间通知主进程 app:set-space("bookshelf")');
    assert.equal(studyCenter, false, '进入阅读空间自动退出学习中栏');
    assert(studyEvents.some((e) => e.op === 'syncVisible' && e.v === false && e.force === true), '进入阅读空间强制卸载 StudyPanel 原生视图');
    assert.equal(bwVisible, false, '阅读空间隐藏浏览器视图');
    assert.equal(bwScope, 'dev', '阅读空间重置浏览器 scope');

    // 在阅读空间调用 showTool('project', { auto: true }) 与 backToEditor() 不得踢出阅读空间
    w.App.showTool('project', { auto: true });
    w.App.backToEditor();
    assert.equal(w.App.getSpaceMode(), 'bookshelf', 'auto:true 与 backToEditor 不破坏阅读空间');

    // 切回学习空间再切到浏览器空间
    await w.App.enterStudySpace();
    studyCenter = true;
    studyEvents.length = 0;
    await w.App.enterBrowserSpace();
    assert.equal(w.App.getSpaceMode(), 'browser');
    assert.equal(spaceCalls.at(-1), 'browser', '进入浏览器空间通知主进程');
    assert.equal(studyCenter, false, '进入浏览器空间退出学习中栏');
    assert(studyEvents.some((e) => e.op === 'syncVisible' && e.v === false && e.force === true), '进入浏览器空间强制卸载学习原生视图');
    w.App.backToEditor();
    assert.equal(w.App.getSpaceMode(), 'browser', 'backToEditor 不破坏浏览器空间');

    // 切回学习空间再切回开发空间
    await w.App.enterStudySpace();
    studyCenter = true;
    studyEvents.length = 0;
    await w.App.leaveStudySpace();
    assert.equal(w.App.getSpaceMode(), 'dev');
    assert.equal(spaceCalls.at(-1), 'dev', '离开学习空间通知主进程切回 dev');
    assert.equal(studyCenter, false, '离开学习空间退出中栏');
    assert(studyEvents.some((e) => e.op === 'syncVisible' && e.v === false && e.force === true), '离开学习空间强制卸载学习原生视图');

    w.close();
  });

  await test('3. 浏览器水平标签栏「收藏」入口清晰可见可展开 + 拖拽遮罩立即让位 + 崩溃恢复清 mountedTabs + 快捷键透传', async () => {
    const dom = new JSDOM(read('renderer/index.html'), {
      url: 'https://lifecycle-bw.test/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    const d = w.document;
    const calls = [];
    let pushState, pushCmd;
    w.MI = { toast() {} };
    w.Theme = { current: () => 'crimson', isLight: () => false };
    w.App = {
      root: null,
      getSpaceMode: () => 'browser',
      getTool: () => 'browser',
      showTool() { w.BrowserPanel.show(); },
      switchTool() {},
      closeBrowser() {},
      setEditorCollapsed() {},
      toggleSidebar() {},
      toggleRightSidebar() {},
    };
    w.Modal = { stack: [], prompt: async () => '', confirm: async () => true };
    w.myIDE = {
      browser: {
        viewOpen: async (url, id, bounds) => { calls.push({ op: 'open', url, id, bounds }); return { ok: true }; },
        viewHide: async (opts) => { calls.push({ op: 'hide', opts }); return { ok: true, image: null, detached: true }; },
        viewBounds: (rect) => { calls.push({ op: 'bounds', rect }); },
        viewNav: async (cmd) => { calls.push({ op: 'nav', cmd }); },
        closeTabs: async () => ({ ok: true }),
        selectTab: async () => ({ ok: true }),
        setColorScheme: async () => ({ ok: true }),
        setImmersiveState: async (on) => { calls.push({ op: 'immersive', on }); return { ok: true }; },
        onState: (cb) => { pushState = cb; },
        onCmd: (cb) => { pushCmd = cb; },
        onNewTab() {},
      },
    };
    w.eval(read('renderer/browser-tabs.js'));
    w.eval(read('renderer/browser.js'));
    w.BrowserPanel.init();
    w.BrowserPanel.show();
    const viewEl = d.getElementById('browser-view');
    viewEl.getBoundingClientRect = () => ({ left: 40, top: 80, right: 940, bottom: 680, x: 40, y: 80, width: 900, height: 600 });

    // Edge 收藏夹栏（#bw-favbar）默认 always + 书签/文件夹渲染 + 三档切换持久化 + Ctrl+Shift+B
    w.BrowserPanel.setTabLayout('horizontal');
    assert.equal(w.BrowserPanel.tabLayout, 'horizontal');
    assert.equal(d.getElementById('bw-htabs-favs'), null, '水平标签栏移除旧重复入口 #bw-htabs-favs');
    const favBar = d.getElementById('bw-favbar');
    assert(favBar && !favBar.classList.contains('hidden'), 'Edge 收藏夹栏默认 always 显示');
    assert.equal(w.BrowserPanel.getFavBarMode(), 'always');

    // 添加文件夹与书签并验证收藏夹栏实时同步
    w.BrowserPanel.addFolder('工作文档');
    w.BrowserPanel.addFav('https://docs.example.com', '示例文档', '工作文档');
    w.BrowserPanel.addFav('https://edge-root.example.com', '根书签', '');
    assert(d.querySelector('#bw-favbar .bw-favbar-item[data-fav-url="https://edge-root.example.com"]'), '根目录书签实时显示在 #bw-favbar');
    const barFolder = d.querySelector('#bw-favbar .bw-favbar-folder[data-fav-folder="工作文档"]');
    assert(barFolder, '书签文件夹实时显示在 #bw-favbar');
    barFolder.click();
    assert(!d.getElementById('ctx-menu').classList.contains('hidden') && d.getElementById('ctx-menu').textContent.includes('示例文档'), '点击收藏夹栏文件夹弹出文件夹内书签菜单');
    d.getElementById('ctx-menu').classList.add('hidden');

    // newtab / never / always 三档策略与持久化 + Ctrl+Shift+B 双向切换
    w.BrowserPanel.setFavBarMode('newtab');
    assert.equal(w.localStorage.getItem('myide-browser-favbar'), 'newtab');
    assert(!favBar.classList.contains('hidden'), 'newtab 模式在空白新标签页显示收藏夹栏');
    w.BrowserPanel.go('https://edge-root.example.com');
    await tick(15);
    assert(favBar.classList.contains('hidden'), 'newtab 模式进入真实网页后自动收起收藏夹栏');
    pushCmd('toggle-favbar');
    assert.equal(w.BrowserPanel.getFavBarMode(), 'always', 'newtab 状态下 Ctrl+Shift+B 切到 always');
    assert(!favBar.classList.contains('hidden'));
    pushCmd('toggle-favbar');
    assert.equal(w.BrowserPanel.getFavBarMode(), 'never', 'always 状态下 Ctrl+Shift+B 切到 never');
    assert(favBar.classList.contains('hidden'));
    pushCmd('toggle-favbar');
    assert.equal(w.BrowserPanel.getFavBarMode(), 'always', 'never 状态下 Ctrl+Shift+B 切回 always');

    // 地址栏右侧 #bw-favs-btn 与推挤式右侧 Edge 收藏夹面板 #bw-favs-panel（不触发 overlay hide，仅 syncBounds 收缩宽度）
    const favsBtn = d.getElementById('bw-favs-btn');
    const favsPanel = d.getElementById('bw-favs-panel');
    assert(favsBtn && favsPanel && favsPanel.classList.contains('hidden'));
    calls.length = 0;
    viewEl.getBoundingClientRect = () => ({ left: 40, top: 110, right: 652, bottom: 680, x: 40, y: 110, width: 612, height: 570 });
    favsBtn.click();
    assert(!favsPanel.classList.contains('hidden'), '点击 #bw-favs-btn 展开右侧收藏夹面板');
    assert.equal(favsBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(calls.filter((c) => c.op === 'hide').length, 0, '展开右侧推挤式收藏夹面板绝不触发 overlay viewHide');
    assert(calls.some((c) => c.op === 'bounds' && c.rect.width === 612), '展开右侧面板立刻 syncBounds 收缩 WebContentsView 宽度');

    // 右侧收藏夹面板实时搜索过滤 + 收藏夹栏模式菜单 + 添加当前页 + Ctrl+Shift+O 关闭
    const searchInput = d.getElementById('bw-favs-search');
    searchInput.value = '示例文档';
    searchInput.dispatchEvent(new w.Event('input', { bubbles: true }));
    assert(d.querySelector('#bw-favs-tree [data-fav-url="https://docs.example.com"]'), '搜索匹配显示文件夹内目标书签');
    assert.equal(d.querySelector('#bw-favs-tree [data-fav-url="https://edge-root.example.com"]'), null, '搜索过滤隐藏不匹配书签');
    d.getElementById('bw-favs-search-clear').click();
    assert(d.querySelector('#bw-favs-tree [data-fav-url="https://edge-root.example.com"]'), '清空搜索恢复全部书签');

    d.getElementById('bw-favs-bar-menu').click();
    assert(d.querySelector('#ctx-menu [data-favbar-mode="newtab"]'), '顶栏收藏夹栏设置按钮弹出三档菜单');
    d.getElementById('ctx-menu').classList.add('hidden');

    w.BrowserPanel.go('https://brand-new.example.com');
    await tick(15);
    d.getElementById('bw-favs-add-cur').click();
    assert(w.BrowserPanel.isFav('https://brand-new.example.com'), '点击添加当前页按钮立即写入收藏夹');
    assert(d.querySelector('#bw-favbar .bw-favbar-item[data-fav-url="https://brand-new.example.com"]'), '新增收藏立即同步到顶部 #bw-favbar');

    pushCmd('toggle-favs-panel');
    assert(favsPanel.classList.contains('hidden'), 'Ctrl+Shift+O 透传关闭右侧收藏夹面板');
    viewEl.getBoundingClientRect = () => ({ left: 40, top: 80, right: 940, bottom: 680, x: 40, y: 80, width: 900, height: 600 });

    // Ctrl+Shift+, 透传切换横竖布局
    pushCmd('toggle-tab-layout');
    assert.equal(w.BrowserPanel.tabLayout, 'vertical', '主进程转发 toggle-tab-layout 切回垂直标签');
    pushCmd('toggle-tab-layout');
    assert.equal(w.BrowserPanel.tabLayout, 'horizontal', '再次转发切回水平标签');

    // Esc 退出页内沉浸模式
    w.BrowserPanel.setImmersive(true);
    assert.equal(w.BrowserPanel.immersive, true);
    assert(calls.some((c) => c.op === 'immersive' && c.on === true), '同步 immersive=true 给主进程');
    pushCmd('exit-immersive');
    assert.equal(w.BrowserPanel.immersive, false, '主进程转发 exit-immersive 退出页内全屏');

    // 导航页面后，验证未展开的 <details> 内 .reader-more-menu 不误判为浮层
    w.BrowserPanel.go('https://example.com/page');
    await tick(20);
    const details = d.createElement('details');
    const moreMenu = d.createElement('div');
    moreMenu.className = 'reader-more-menu';
    details.appendChild(moreMenu);
    d.body.appendChild(details);
    calls.length = 0;
    w.BrowserPanel.syncOverlay();
    assert.equal(calls.filter((c) => c.op === 'hide').length, 0, '折叠的 details > .reader-more-menu 不得触发隐藏原生视图');
    details.remove();

    // 拖拽遮罩触发立即 detach（snapshot: false，不走 deferDetach: true）
    const dragOverlay = d.createElement('div');
    dragOverlay.className = 'editor-pane-drag-overlay';
    d.body.appendChild(dragOverlay);
    w.BrowserPanel.syncOverlay();
    const dragHide = calls.find((c) => c.op === 'hide');
    assert(dragHide && dragHide.opts?.snapshot === false && !dragHide.opts?.deferDetach, '拖拽遮罩必须立即 detach（不走 350ms 延迟截图）');
    dragOverlay.remove();
    w.BrowserPanel.syncOverlay();
    await tick(20);

    // 0x0 尺寸下不发 viewBounds(0x0) 而是直接 hide
    calls.length = 0;
    viewEl.getBoundingClientRect = () => ({ left: 40, top: 80, right: 40, bottom: 80, x: 40, y: 80, width: 0, height: 0 });
    w.BrowserPanel.syncBounds();
    assert.equal(calls.filter((c) => c.op === 'bounds').length, 0, '0x0 占位区不发送 0x0 bounds');
    assert(calls.some((c) => c.op === 'hide'), '0x0 占位区直接隐藏原生视图');
    viewEl.getBoundingClientRect = () => ({ left: 40, top: 80, right: 940, bottom: 680, x: 40, y: 80, width: 900, height: 600 });
    w.BrowserPanel.syncBounds();
    await tick(20);

    // 渲染进程崩溃后清除 mountedTabs，重试或切回携带 URL 重建
    const crashedTabId = w.BrowserPanel.activeTabId;
    pushState({ tabId: crashedTabId, err: '网页进程意外终止（crashed）', failedUrl: 'https://example.com/page', crashed: true });
    calls.length = 0;
    w.BrowserPanel.reload();
    await tick(20);
    const recoverOpen = calls.find((c) => c.op === 'open');
    assert(recoverOpen && recoverOpen.url === 'https://example.com/page', '崩溃重试必须带 URL 重建而非传 null 卡在 about:blank');

    w.BrowserPanel.hide();
    w.close();
  });

  await test('4. AI 助手在学习空间点击文件链接（含相对路径与行号）停留在学习空间，不调用 openProject / showTool("project")', async () => {
    const aiSrc = read('renderer/ai-panel.js');
    // 静态 + 行为级验证：构造最小运行环境抽取并执行 replyLinkTarget + openReplyLink 逻辑
    const startIdx = aiSrc.indexOf('function replyLinkTarget(href)');
    const endIdx = aiSrc.indexOf('function positionAiContextMenu(');
    assert(startIdx > 0 && endIdx > startIdx, '应定位到 replyLinkTarget 与 openReplyLink 源码');
    const linkCode = aiSrc.slice(startIdx, endIdx);

    const calls = { openProject: [], showTool: [], openFile: [], revealLine: [], toasts: [], locateRoots: null };
    let currentSpace = 'study';
    const ctx = {
      DocumentPaths: require('../renderer/document-paths.js'),
      URL,
      window: {
        App: {
          root: 'D:/study-root',
          getSpaceMode: () => currentSpace,
          knownProjects: () => ['D:/dev-project'],
          openProject: async (p) => { calls.openProject.push(p); return true; },
          showTool: (name, opts) => { calls.showTool.push({ name, opts }); },
        },
        StudyPanel: {
          getActiveRoot: () => 'D:/study-root',
          getStudyRoot: () => 'D:/study-root',
        },
        myIDE: {
          fs: {
            locateFileProject: async (targetPath, roots) => {
              calls.locateRoots = roots;
              return { ok: true, path: targetPath, root: 'D:/study-root', directory: false };
            },
          },
          shell: { openExternal: async () => {} },
        },
      },
      App: null,
      MI: { toast: (m, t) => calls.toasts.push({ m, t }) },
      Viewer: {
        activeTab: null,
        openFile: async (p) => {
          calls.openFile.push(p);
          ctx.Viewer.activeTab = { path: p };
          return { ok: true };
        },
        revealLine: (line) => { calls.revealLine.push(line); },
      },
      Tree: { revealTarget: async () => { throw Error('学习空间不应调用 Tree.revealTarget'); } },
      BrowserPanel: { newTab() {} },
      sessionRoot: () => 'D:/dev-project',
      resolveInRoot: (rel, root) => (root ? { root, rel: rel.replace(/^\.\//, '') } : null),
      currentCodexCatalog: () => null,
      agyDesktopCatalog: null,
      catalogUsable: () => false,
      dshCatalog: { workspaces: new Map() },
    };
    ctx.App = ctx.window.App;

    const api = vm.runInNewContext(linkCode + '\n({ replyLinkTarget, openReplyLink })', ctx);

    // 学习空间点击相对路径链接 测试.md#L12
    const target = api.replyLinkTarget('测试.md#L12');
    assert(target && target.path === 'D:/study-root/测试.md' && target.line === 12, '相对路径优先解析到当前学习根目录');
    await api.openReplyLink(target);
    assert.equal(calls.openProject.length, 0, '学习空间绝不调用 App.openProject');
    assert.equal(calls.showTool.length, 0, '学习空间绝不调用 App.showTool("project")');
    assert.deepEqual(calls.openFile, ['D:/study-root/测试.md'], '在学习空间直接打开文件');
    assert.deepEqual(calls.revealLine, [12], '正确跳转到目标行号');
    assert.equal(calls.locateRoots[0], 'D:/study-root', 'locateFileProject 优先搜索当前学习根目录');

    // 阅读空间点击链接同样绝不跳空间
    currentSpace = 'bookshelf';
    calls.openFile.length = 0;
    calls.openProject.length = 0;
    calls.showTool.length = 0;
    await api.openReplyLink({ path: 'D:/study-root/测试.md', line: 1 });
    assert.equal(calls.openProject.length, 0, '阅读空间不调用 openProject');
    assert.equal(calls.showTool.length, 0, '阅读空间不调用 showTool');
    assert.equal(calls.openFile.length, 0, '阅读空间不强行打断当前阅读视图');
  });

  await test('5. 开发空间打开学习侧栏正常挂载 B 站小窗与中栏，切回项目/阅读/浏览器空间强制卸载', async () => {
    const dom = new JSDOM(read('renderer/index.html'), {
      url: 'https://dev-study-dock.test/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    const d = w.document;
    let curSpace = 'dev';
    let curTool = 'study';
    const dockCalls = [];

    w.MI = { activeRoot: 'D:/dev-proj', toast() {}, log() {}, copyText: async () => {} };
    w.DocumentPaths = require('../renderer/document-paths.js');
    w.App = {
      root: 'D:/dev-proj',
      getSpaceMode: () => curSpace,
      getTool: () => curTool,
      getStudyRoot: () => 'D:/study-root',
      backToEditor() {},
    };
    w.Viewer = { openTabs: [], activeTab: null, async openFile() { return { ok: true }; } };
    w.myIDE = {
      fs: {
        readDir: async () => ({ ok: true, entries: [] }),
        onChanged() {},
      },
      win: { onZoom() {} },
      study: {
        cacheRoot: async () => ({ ok: true, scopeId: 'dev', scopeDir: 'D:/cache/dev' }),
        cacheRead: async () => ({ ok: false }),
        cacheWrite: async () => ({ ok: true }),
        cacheDelete: async () => ({ ok: true }),
        watchRoot: async () => ({ ok: true }),
        onFsChanged() {},
        onBiliDockKey() {},
        onPopoutState() {},
        onPopoutClosed() {},
        biliOpenBackground: async (url) => ({ ok: true, url }),
        biliState: async () => ({ ok: true, url: 'https://www.bilibili.com/video/BV1GJ411x7h7', title: '测试视频', currentTime: 12, duration: 180, paused: false, playbackRate: 1, hasVideo: true, videoWidth: 1280, videoHeight: 720, hasCanvas: false }),
        biliSeek: async (sec, pause) => { dockCalls.push({ op: 'seek', sec, pause }); return { ok: true, currentTime: sec, duration: 180, paused: !!pause, playbackRate: 1 }; },
        biliDockMount: async (rect, url) => { dockCalls.push({ op: 'mount', rect, url, space: curSpace }); return { ok: true, url }; },
        biliDockBounds: async (rect) => { dockCalls.push({ op: 'bounds', rect, space: curSpace }); return { ok: true }; },
        biliDockHide: async () => { dockCalls.push({ op: 'hide', space: curSpace }); return { ok: true }; },
      },
    };

    w.eval(read('renderer/study.js'));
    w.StudyPanel.init();

    // 模拟真实布局矩形
    const miniSlot = d.getElementById('study-bili-mini-slot');
    assert(miniSlot, '存在小窗挂载槽');
    miniSlot.getBoundingClientRect = () => ({ left: 52, top: 96, right: 292, bottom: 231, x: 52, y: 96, width: 240, height: 135 });

    // 开发空间（dev）打开左侧学习侧栏并载入 B 站视频
    curSpace = 'dev';
    w.StudyPanel.syncVisible(true);
    await w.StudyPanel.openBilibiliUrl('https://www.bilibili.com/video/BV1GJ411x7h7');
    await w.StudyPanel.syncDock();
    assert.equal(w.StudyPanel.getState().biliDockMounted, true, '开发空间打开学习侧栏必须成功挂载 B 站小窗');
    assert(dockCalls.some((c) => c.op === 'mount' && c.space === 'dev'), '在 dev 空间触发了 biliDockMount');

    // 开发空间放大中栏再缩回小窗，画面挂载正常
    const centerRes = await w.StudyPanel.setCenterStageMode(true);
    assert.equal(centerRes.ok, true, '开发空间允许进入中栏分屏');
    const centerSlot = d.getElementById('study-center-slot');
    if (centerSlot) centerSlot.getBoundingClientRect = () => ({ left: 320, top: 80, right: 960, bottom: 440, x: 320, y: 80, width: 640, height: 360 });
    await w.StudyPanel.syncDock();
    assert.equal(w.StudyPanel.getState().biliDockMounted, true, '开发空间中栏正常挂载 B 站画面');
    await w.StudyPanel.setCenterStageMode(false);
    await w.StudyPanel.syncDock();
    assert.equal(w.StudyPanel.getState().biliDockMounted, true, '开发空间从中栏缩回小窗后必须保持挂载');

    // 从开发空间学习侧栏切到开发空间项目侧栏 → 卸载小窗
    dockCalls.length = 0;
    w.StudyPanel.syncVisible(false);
    await tick(20);
    assert.equal(w.StudyPanel.getState().biliDockMounted, false, '切回开发空间项目侧栏时必须卸载小窗');
    assert(dockCalls.some((c) => c.op === 'hide'), '切回项目侧栏触发 biliDockHide');

    // 重新挂载后切到阅读空间（bookshelf）→ 强制卸载且禁止挂载
    w.StudyPanel.syncVisible(true);
    await w.StudyPanel.syncDock();
    assert.equal(w.StudyPanel.getState().biliDockMounted, true);
    dockCalls.length = 0;
    curSpace = 'bookshelf';
    d.body.dataset.appSpace = 'bookshelf';
    w.StudyPanel.syncVisible(false, { force: true });
    await tick(20);
    assert.equal(w.StudyPanel.getState().biliDockMounted, false, '切到阅读空间必须卸载小窗');
    assert(dockCalls.some((c) => c.op === 'hide'), '切到阅读空间触发 biliDockHide');
    dockCalls.length = 0;
    await w.StudyPanel.syncDock();
    assert.equal(dockCalls.filter((c) => c.op === 'mount').length, 0, '阅读空间严禁挂载学习 B 站小窗');

    // 回到开发空间重新挂载，再切到浏览器空间（browser）→ 强制卸载且禁止挂载
    curSpace = 'dev';
    delete d.body.dataset.appSpace;
    w.StudyPanel.syncVisible(true);
    await w.StudyPanel.syncDock();
    assert.equal(w.StudyPanel.getState().biliDockMounted, true);
    dockCalls.length = 0;
    curSpace = 'browser';
    d.body.dataset.appSpace = 'browser';
    w.StudyPanel.syncVisible(false, { force: true });
    await tick(20);
    assert.equal(w.StudyPanel.getState().biliDockMounted, false, '切到浏览器空间必须卸载小窗');
    assert(dockCalls.some((c) => c.op === 'hide'), '切到浏览器空间触发 biliDockHide');

    // 验证 app.js 的 renderToolStrip 对 dev 空间放行 sidePanel === 'study'，对 bookshelf/browser 严格传 false
    const appSrc = read('renderer/app.js');
    assert(appSrc.includes("const studyHostSpaceAllowed = spaceMode !== 'bookshelf' && spaceMode !== 'browser';"), 'app.js renderToolStrip 放行 dev 与 study 空间承载学习侧栏');

    w.close();
  });

  await test('6. 水平模式全屏彻底隐藏顶部标签栏与收藏夹栏，且接管 HTML5 视频全屏', async () => {
    const css = read('renderer/styles.css');
    assert(/body\.browser-fullscreen\s+#bw-htabs\s*\{\s*display:\s*none\s*!important;?\s*\}/.test(css), 'styles.css 中 body.browser-fullscreen #bw-htabs 必须使用 !important 覆盖水平标签模式');
    assert(css.includes('body.browser-fullscreen #browser-panel > :is(.browser-toolbar, .browser-prog, #bw-save-status, #bw-htabs, #bw-favbar)'), 'styles.css 全屏隐藏规则覆盖 toolbar/htabs/favbar');
    assert(css.includes('body.browser-fullscreen #browser-panel :is(#bw-vtabs, #bw-favs-panel)'), 'styles.css 全屏隐藏规则覆盖 vtabs 与右侧 favs-panel');

    const mainSrc = read('main.js');
    assert(mainSrc.includes("wc.on('enter-html-full-screen'"), 'main.js 监听 enter-html-full-screen');
    assert(mainSrc.includes("wc.on('leave-html-full-screen'"), 'main.js 监听 leave-html-full-screen');
    assert(mainSrc.includes('htmlFullscreen: true') && mainSrc.includes('htmlFullscreen: false'), 'main.js 回推 htmlFullscreen 状态');
    assert(mainSrc.includes('applyFullContentBounds('), 'main.js 在 HTML5 全屏下撑满 contentView');
    assert(mainSrc.includes('const CAPTURE_TIMEOUT_MS = 100;'), 'main.js browser:view-hide 抓拍超时收紧至 100ms');
    assert(mainSrc.includes('bwDeferDetachTimer'), 'main.js 具备 deferDetach 120ms 硬兜底定时器');

    const dom = new JSDOM(read('renderer/index.html'), {
      url: 'https://fullscreen-check.test/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    const d = w.document;
    const boundsCalls = [];
    w.MI = { activeRoot: 'D:/proj', toast() {}, log() {} };
    w.App = {
      root: 'D:/proj',
      getSpaceMode: () => 'browser',
      showTool() {},
      switchTool() {},
      setEditorCollapsed() {},
      toggleSidebar() {},
      toggleRightSidebar() {},
      resetCtxMenu(extra = '') {
        const m = d.getElementById('ctx-menu');
        if (m) { m.innerHTML = ''; m.className = extra ? extra + ' hidden' : 'hidden'; }
      },
    };
    w.myIDE = {
      win: { onZoom() {} },
      browser: {
        viewOpen: async () => ({ ok: true }),
        viewHide: async () => ({ ok: true, detached: true }),
        viewBounds: (r) => boundsCalls.push(r),
        viewNav() {},
        selectTab() {},
        setColorScheme: async () => ({ ok: true }),
        fullscreen: async (on) => ({ ok: true, fullscreen: !!on }),
        onState() {},
        onCmd() {},
        onNewTab() {},
        onTranslate() {},
      },
    };
    w.eval(read('renderer/browser-tabs.js'));
    w.eval(read('renderer/browser.js'));
    w.BrowserPanel.init();
    w.BrowserPanel.setTabLayout('horizontal');
    w.BrowserPanel.show();
    const viewEl = d.getElementById('browser-view');
    viewEl.getBoundingClientRect = () => ({ left: 0, top: 96, right: 1280, bottom: 800, x: 0, y: 96, width: 1280, height: 704 });
    w.BrowserPanel.go('https://example.com/video');
    await tick(30);

    // 收到 HTML5 视频全屏状态 → 立即加上 body.browser-fullscreen
    w.BrowserPanel.onState({ htmlFullscreen: true });
    assert.equal(w.BrowserPanel.htmlFullscreen, true, 'htmlFullscreen 状态置为 true');
    assert.equal(d.body.classList.contains('browser-fullscreen'), true, 'HTML5 全屏时 body 获得 browser-fullscreen 类');

    // 退出 HTML5 全屏 → 移除 browser-fullscreen 并重新同步 bounds
    boundsCalls.length = 0;
    w.BrowserPanel.onState({ htmlFullscreen: false });
    assert.equal(w.BrowserPanel.htmlFullscreen, false, 'htmlFullscreen 状态复位');
    assert.equal(d.body.classList.contains('browser-fullscreen'), false, '退出 HTML5 全屏移除 browser-fullscreen 类');
    assert(boundsCalls.length >= 1, '退出 HTML5 全屏后重新同步 bwView bounds');

    w.close();
  });

  await test('7. 浮层弹窗（收藏到）立即阻断在途 mountView 并在 deferDetach 竞态下强制摘除 bwView', async () => {
    const dom = new JSDOM(read('renderer/index.html'), {
      url: 'https://overlay-race.test/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    const d = w.document;
    const hideCalls = [];
    let openResolve = null;
    let openCount = 0;

    w.MI = { activeRoot: 'D:/proj', toast() {}, log() {} };
    w.App = {
      root: 'D:/proj',
      getSpaceMode: () => 'browser',
      showTool() {},
      switchTool() {},
      setEditorCollapsed() {},
      toggleSidebar() {},
      toggleRightSidebar() {},
      resetCtxMenu(extra = '') {
        const m = d.getElementById('ctx-menu');
        if (m) { m.innerHTML = ''; m.className = extra ? extra + ' hidden' : 'hidden'; }
      },
    };
    w.myIDE = {
      win: { onZoom() {} },
      browser: {
        viewOpen: () => {
          openCount++;
          if (openCount === 1) return Promise.resolve({ ok: true });
          return new Promise((resolve) => { openResolve = resolve; });
        },
        viewHide: (opts) => {
          hideCalls.push(opts || {});
          if (opts && opts.deferDetach) {
            return Promise.resolve({ ok: true, image: 'data:image/png;base64,AA==', detached: false });
          }
          return Promise.resolve({ ok: true, detached: true });
        },
        viewBounds() {},
        viewNav() {},
        selectTab() {},
        setColorScheme: async () => ({ ok: true }),
        onState() {},
        onCmd() {},
        onNewTab() {},
        onTranslate() {},
      },
    };
    w.eval(read('renderer/browser-tabs.js'));
    w.eval(read('renderer/browser.js'));
    w.BrowserPanel.init();
    w.BrowserPanel.show();

    const viewEl = d.getElementById('browser-view');
    const ctxMenu = d.getElementById('ctx-menu');
    const favBtn = d.getElementById('bw-fav');
    viewEl.getBoundingClientRect = () => ({ left: 0, top: 100, right: 1280, bottom: 800, x: 0, y: 100, width: 1280, height: 700 });
    favBtn.getBoundingClientRect = () => ({ left: 960, top: 64, right: 990, bottom: 92, x: 960, y: 64, width: 30, height: 28 });
    ctxMenu.getBoundingClientRect = () => ({ left: 820, top: 96, right: 1040, bottom: 280, x: 820, y: 96, width: 220, height: 184 });

    // 加载真实网页
    w.BrowserPanel.go('https://example.com/article');
    await tick(30);
    hideCalls.length = 0;

    // 点击地址栏 ☆ 弹出「收藏到」菜单
    favBtn.click();
    await tick(80);

    assert.equal(ctxMenu.classList.contains('hidden'), false, '点击 #bw-fav 后弹出 #ctx-menu');
    assert(ctxMenu.textContent.includes('收藏到'), '弹出菜单包含「收藏到」标题');
    assert(hideCalls.some((c) => c.deferDetach === true), '首阶段调用了 deferDetach 快照摘除');
    assert(hideCalls.some((c) => c.snapshot === false), '二阶段调用了 snapshot:false 确保彻底摘除原生 bwView');

    // 关闭菜单触发第 2 次在途 viewOpen，在 viewOpen 尚未 resolve 时立刻再次弹出菜单
    ctxMenu.classList.add('hidden');
    w.BrowserPanel.syncOverlay();
    await tick(10);
    assert.equal(openCount, 2, '菜单关闭后发起了新的 mountView');
    hideCalls.length = 0;

    // 在途期间再次点击 #bw-fav 打开菜单，随后才让旧 viewOpen resolve
    favBtn.click();
    if (openResolve) openResolve({ ok: true });
    await tick(80);
    assert(hideCalls.some((c) => c.snapshot === false), '旧 viewOpen 后发先至时被阻断，且二阶段摘除保证执行');

    w.close();
  });

  console.log(`\n全部通过 (${passed}/${passed})`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
