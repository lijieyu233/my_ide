'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const rootDir = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function createSpaceFixture() {
  const dom = new JSDOM(read('renderer/index.html'), {
    url: 'https://study-space.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;
  const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

  const validDirs = new Set(['d:/dev-proj', 'd:/dev-proj-2', 'd:/study-a', 'd:/study-b']);
  const files = new Map();
  const cacheStore = new Map();
  const setRecentCalls = [];
  const treeRoots = [];
  const gitRefreshes = [];
  const viewerEvents = [];
  const popoutCalls = [];
  const aiEvents = [];

  w.MI = {
    activeRoot: null,
    toast() {},
    log() {},
    loadPlugins: async () => {},
    copyText: async () => {},
  };

  w.DocumentPaths = require('../renderer/document-paths.js');
  w.Theme = { initPicker() {}, toggle() {} };
  w.NavigationHistory = { init() {}, reset() {}, state: () => ({ busy: false, back: 0, forward: 0 }) };
  w.QuickOpen = { invalidate() {} };
  w.Outline = { refresh() {} };
  w.MdEditor = { invalidateWikiIndex() {} };
  w.Bookshelf = { visible: false, refresh() {}, projectChanged() {} };
  w.LaunchPanel = { init() {}, refresh() {} };
  w.QuickLaunch = { init() {}, show() {}, hide() {} };
  w.DbPanel = { init() {}, syncVisible() {} };
  w.RemotePanel = { init() {}, syncVisible() {} };
  w.ClipboardPanel = { syncVisible() {} };
  w.GitLog = {
    root: null,
    openState: false,
    setRoot(r) { this.root = r; },
    isOpen() { return this.openState; },
    open() { this.openState = true; },
    hide() { this.openState = false; },
  };
  w.GitPanel = {
    rootDir: null,
    refresh(opts) { gitRefreshes.push({ root: this.rootDir, opts }); },
    syncVisible() {},
    openBranchDialog() {},
  };
  w.Tree = {
    root: null,
    expanded: [],
    setRoot(r) { this.root = r; treeRoots.push(r); },
    setFontPx() {},
    refresh() {},
    collapseAll() {},
    expandAll() {},
    scrollSelectedIntoView() {},
    getExpandedPaths() { return this.expanded; },
    setExpandedPaths(list) { this.expanded = [...list]; },
    select() {},
  };
  const viewerWorkspaces = new Map();
  let viewerWsKey = 'dev';
  w.Viewer = {
    openTabs: [],
    activeTab: null,
    cm: null,
    async saveAllDirty() { return { ok: true }; },
    swapWorkspace(nextKey = 'dev') {
      const k = nextKey === 'study' ? 'study' : 'dev';
      if (k === viewerWsKey) return false;
      viewerWorkspaces.set(viewerWsKey, { openTabs: this.openTabs.slice(), activeTab: this.activeTab });
      viewerWsKey = k;
      const saved = viewerWorkspaces.get(k) || { openTabs: [], activeTab: null };
      this.openTabs = saved.openTabs.slice();
      this.activeTab = saved.activeTab;
      viewerEvents.push({ op: 'swap', to: k });
      return true;
    },
    closeAll() {
      viewerEvents.push({ op: 'closeAll', ws: viewerWsKey, root: w.App?.root || null });
      this.openTabs = [];
      this.activeTab = null;
    },
    syncEmptyState() {},
    renderActive() {},
    refreshSelectionStatus() {},
    syncFontLabel() {},
    batchTabs(fn) { return fn(); },
    addLazyTab(p) { this.openTabs.push({ id: 'tab-' + this.openTabs.length, path: p, name: p.split(/[\\/]/).pop() }); },
    activate(i) { this.activeTab = this.openTabs[i] || null; },
    async openFile(p) {
      const tab = { id: 'tab-' + this.openTabs.length, path: p, name: p.split(/[\\/]/).pop() };
      this.openTabs.push(tab);
      this.activeTab = tab;
      return true;
    },
  };
  w.BrowserPanel = {
    visible: false,
    tabs: [],
    activeTabId: null,
    url: '',
    title: '',
    init() {},
    show() { this.visible = true; },
    hide() { this.visible = false; },
    setProject() {},
    saveTabs() { return { ok: true }; },
    syncOverlay() {},
    syncEditorVisibility() {},
  };
  w.AiPanel = {
    init() {},
    syncVisible() {},
    syncSessionSidebar() {},
    onPageChange() {},
    onProjectsChange() {},
    beforeProjectChange(next) { aiEvents.push({ op: 'before', next }); },
    onEditorProjectChange() { aiEvents.push({ op: 'after', root: w.App?.root || null }); },
  };

  w.myIDE = {
    app: { getVersion: async () => '0.8.5', onOpenProject() {} },
    win: {
      minimize: async () => {},
      toggleMaximize: async () => {},
      close: async () => {},
      isMaximized: async () => false,
      getState: async () => ({ maximized: false, fullscreen: false }),
      onStateChanged: () => () => {},
      onFullscreenChanged: () => () => {},
      zoom: async () => {},
      onZoom: () => {},
    },
    plugins: { onChanged() {} },
    shell: { showInFolder() {}, openExternal: async () => ({ ok: true }) },
    browser: { setToolKeys: async () => ({ ok: true }), onToolShortcut() {} },
    fs: {
      inspectDirectory: async (p) => ({ ok: validDirs.has(norm(p)), error: validDirs.has(norm(p)) ? '' : '目录不存在' }),
      getRecent: async () => null,
      setRecent: async (p) => { setRecentCalls.push(p); return { ok: true }; },
      watch: async () => ({ ok: true }),
      mkdir: async () => ({ ok: true }),
      readDir: async (dir) => {
        const prefix = norm(dir) + '/';
        const out = [];
        for (const [k] of files.entries()) {
          if (k.startsWith(prefix)) {
            const rest = k.slice(prefix.length);
            if (rest && !rest.includes('/')) out.push({ name: rest, type: 'file', path: dir + '/' + rest });
          }
        }
        return out;
      },
      readFile: async (p) => {
        const hit = files.get(norm(p));
        return hit === undefined ? { error: 'ENOENT' } : { content: hit };
      },
      writeFile: async (p, c) => { files.set(norm(p), String(c)); return { ok: true }; },
      onChanged() {},
    },
    study: {
      cacheRoot: async (r) => ({ ok: true, scopeId: norm(r) || 'global', scopeDir: 'C:/cache/' + (norm(r) || 'global') }),
      cacheRead: async (r, rel) => {
        const k = (norm(r) || 'global') + ':' + rel;
        return cacheStore.has(k) ? { ok: true, content: cacheStore.get(k) } : { ok: false, errorCode: 'ENOENT' };
      },
      cacheWrite: async (r, rel, content) => {
        const k = (norm(r) || 'global') + ':' + rel;
        cacheStore.set(k, String(content));
        return { ok: true };
      },
      cacheDelete: async (r, rel) => {
        cacheStore.delete((norm(r) || 'global') + ':' + rel);
        return { ok: true };
      },
      pickVideo: async () => ['D:/study-a/lec1.mp4'],
      biliDockMount: async () => ({ ok: true }),
      biliDockHide: async () => ({ ok: true }),
      popoutOpen: async (payload) => { popoutCalls.push({ op: 'open', payload }); return { ok: true, open: true, pinned: true }; },
      popoutClose: async (opts) => { popoutCalls.push({ op: 'close', opts }); return { ok: true }; },
      popoutPin: async (p) => ({ ok: true, pinned: !!p }),
      popoutSync: async () => ({ ok: true }),
      onPopoutState() { return () => {}; },
      onPopoutClosed() { return () => {}; },
      onBiliDockKey() { return () => {}; },
      onFsChanged() { return () => {}; },
    },
  };

  for (const rel of [
    'renderer/session.js',
    'renderer/shortcuts.js',
    'renderer/settings.js',
    'renderer/study.js',
    'renderer/tool-strip.js',
    'renderer/app.js',
  ]) {
    w.eval(read(rel));
  }
  w.App.gitRefreshDelay = 0;
  w.App.init();

  return {
    w, d, validDirs, files, setRecentCalls, treeRoots, gitRefreshes, viewerEvents, popoutCalls, aiEvents,
    close: () => { w.StudyPanel?.syncVisible?.(false); w.close(); },
  };
}

(async () => {
  let passed = 0;
  async function run(name, fn) {
    const f = createSpaceFixture();
    try {
      await tick(10);
      await fn(f);
      passed++;
      console.log('PASS ' + name);
    } finally {
      f.close();
    }
  }

  await run('1. 开发空间 ↔ 学习空间切换：独立项目存储、零污染开发清单、不触发 Git/Tree 扫描', async ({ w, d, setRecentCalls, treeRoots, gitRefreshes }) => {
    await w.App.openProject('D:/dev-proj');
    await tick(20);
    assert.equal(w.App.getSpaceMode(), 'dev');
    assert.equal(w.App.root, 'D:/dev-proj');
    assert.equal(d.getElementById('space-mode-badge').hidden, true);
    assert.equal(d.getElementById('btn-leave-study').hidden, true);

    setRecentCalls.length = 0;
    treeRoots.length = 0;
    gitRefreshes.length = 0;

    // 点击左侧学习工作台进入学习空间
    d.getElementById('tool-study').click();
    await tick(30);
    assert.equal(w.App.getSpaceMode(), 'study');
    assert.equal(d.body.dataset.appSpace, 'study');
    assert.equal(d.getElementById('space-mode-badge').hidden, false);
    assert.equal(d.getElementById('btn-leave-study').hidden, false);
    assert.equal(d.getElementById('btn-open').getAttribute('aria-label'), '打开学习目录');
    assert.equal(w.App.root, null, '初始未绑定学习目录，App.root 为 null');
    assert.equal(w.StudyPanel.getStudyRoot(), '');
    assert.equal(treeRoots.length, 0, '进入学习空间不得触发开发文件树 Tree.setRoot');
    assert.equal(gitRefreshes.length, 0, '进入学习空间不得触发 GitPanel 扫描');

    // 打开学习目录 A/B：写入独立存储，绝不污染开发项目列表与 fs.setRecent
    await w.App.openStudyProject('D:/study-a');
    await w.App.openStudyProject('D:/study-b');
    await tick(25);
    assert.equal(w.App.root, 'D:/study-b');
    assert.equal(w.StudyPanel.getStudyRoot(), 'D:/study-b');
    assert.equal(w.App.getPageContext().id, 'project');
    assert.equal(w.App.getPageContext().projectContext, true);
    assert.equal(w.App.getPageContext().spaceMode, 'study');
    assert.equal(setRecentCalls.length, 0, '学习目录绝不写入开发 fs.setRecent');
    assert.equal(treeRoots.length, 0, '学习目录绝不写入开发 Tree.setRoot');

    const devProjects = JSON.parse(w.localStorage.getItem('myide-projects') || '[]').map((p) => p.path);
    const devRecent = JSON.parse(w.localStorage.getItem('myide-recent-projects') || '[]');
    const studyProjects = JSON.parse(w.localStorage.getItem('myide-study-projects:v1') || '[]').map((p) => p.path);
    assert.deepEqual(devProjects, ['D:/dev-proj']);
    assert.deepEqual(devRecent, ['D:/dev-proj']);
    assert.deepEqual(studyProjects, ['D:/study-a', 'D:/study-b']);
    assert.equal(w.localStorage.getItem('myide-study-active-root:v1'), 'D:/study-b');

    // 顶栏渲染学习项目胶囊 + 未选目录胶囊 + 新建按钮；全部下拉搜索学习目录
    const barTexts = [...d.querySelectorAll('#project-bar .proj-btn')].map((el) => el.textContent);
    assert(barTexts.some((t) => t.includes('study-a')));
    assert(barTexts.some((t) => t.includes('未选目录（仅视频）')));
    assert(barTexts.some((t) => t.includes('+ 新建')));
    d.querySelector('#project-bar-wrap .proj-all').click();
    await tick(10);
    const pickerItems = [...d.querySelectorAll('#ctx-menu [data-project-open]')].map((el) => el.dataset.projectOpen);
    assert(pickerItems.includes('D:/study-a') && pickerItems.includes('D:/study-b'));
    assert(!pickerItems.includes('D:/dev-proj'), '学习空间下拉菜单不混入开发项目');

    // 点击「未选目录（仅视频）」回到无目录态
    d.querySelector('.proj-btn.study-none-btn').click();
    await tick(25);
    assert.equal(w.App.root, null);
    assert.equal(w.StudyPanel.getStudyRoot(), '');
  });

  await run('2. 学习空间内点内置浏览器保持学习空间；点开发工具或「返回开发」切回并保护独立浮窗', async ({ w, d, popoutCalls, treeRoots }) => {
    await w.App.openProject('D:/dev-proj');
    await tick(20);
    await w.App.openStudyProject('D:/study-a');
    await tick(25);

    // 点内置浏览器留在学习空间
    d.getElementById('tool-browser').click();
    await tick(15);
    assert.equal(w.App.getSpaceMode(), 'study');
    assert.equal(w.BrowserPanel.visible, true);
    assert.equal(w.App.getTool(), 'browser');

    // 再点学习工作台仍在学习空间
    d.getElementById('tool-study').click();
    await tick(15);
    assert.equal(w.App.getSpaceMode(), 'study');

    // 开启独立置顶浮窗
    await w.StudyPanel.importLocalVideo(['D:/study-a/lec1.mp4']);
    const popRes = await w.StudyPanel.setPopoutMode(true);
    assert.equal(popRes.ok, true);
    assert.equal(w.StudyPanel.getState().popoutMode, true);
    popoutCalls.length = 0;

    // 点顶栏「返回开发」按钮：恢复 dev-proj，且绝不关闭浮窗
    d.getElementById('btn-leave-study').click();
    await tick(30);
    assert.equal(w.App.getSpaceMode(), 'dev');
    assert.equal(d.body.dataset.appSpace, undefined);
    assert.equal(w.App.root, 'D:/dev-proj');
    assert.equal(d.getElementById('space-mode-badge').hidden, true);
    assert.equal(d.getElementById('btn-leave-study').hidden, true);
    assert.equal(treeRoots.at(-1), 'D:/dev-proj');
    assert.equal(popoutCalls.filter((c) => c.op === 'close').length, 0, '切回开发空间绝不关闭学习浮窗');
    assert.equal(w.StudyPanel.getState().popoutMode, true);

    // 开发空间内切换其他开发项目，同样不关闭学习浮窗
    await w.App.openProject('D:/dev-proj-2');
    await tick(20);
    assert.equal(w.App.root, 'D:/dev-proj-2');
    assert.equal(popoutCalls.filter((c) => c.op === 'close').length, 0, '开发空间内切项目不关闭学习浮窗');
    assert.equal(w.StudyPanel.getState().popoutMode, true);

    // 再次进入学习空间再点左侧「提交(git)」工具，自动切回开发空间并打开 git 工具
    d.getElementById('tool-study').click();
    await tick(25);
    assert.equal(w.App.getSpaceMode(), 'study');
    d.getElementById('tool-git').click();
    await tick(25);
    assert.equal(w.App.getSpaceMode(), 'dev');
    assert.equal(w.App.getTool(), 'git');
    assert.equal(w.App.root, 'D:/dev-proj-2');
  });

  await run('3. 零侵入解耦：开发↔学习切换不关开发标签、不重建文件树/Git、不打断右侧 AI，且浮岛学习目录卡可切换', async ({ w, d, treeRoots, gitRefreshes, viewerEvents, aiEvents }) => {
    await w.App.openProject('D:/dev-proj');
    await tick(20);
    await w.Viewer.openFile('D:/dev-proj/main.js');
    assert.equal(w.Viewer.openTabs.length, 1);

    treeRoots.length = 0;
    gitRefreshes.length = 0;
    viewerEvents.length = 0;
    aiEvents.length = 0;

    // 切入学习空间：不触发 closeAll、不打断 AI 对话、不扫描 Tree/Git
    await w.App.enterStudySpace();
    await tick(25);
    assert.equal(w.App.getSpaceMode(), 'study');
    assert.equal(viewerEvents.filter((e) => e.op === 'closeAll').length, 0, '进入学习空间不关闭开发代码标签');
    assert.equal(aiEvents.length, 0, '进入学习空间不重置右侧 AI 对话');
    assert.equal(w.Viewer.openTabs.length, 0, '学习空间拥有独立空标签区');

    // 在学习空间通过左侧浮岛目录卡切换学习目录并打开笔记
    await w.App.openStudyProject('D:/study-a');
    await tick(20);
    await w.Viewer.openFile('D:/study-a/notes.md');
    assert.equal(w.Viewer.openTabs[0]?.path, 'D:/study-a/notes.md');

    const dirTrigger = d.getElementById('study-dir-trigger');
    const dirMenu = d.getElementById('study-dir-menu');
    assert(dirTrigger && dirMenu, '渲染学习目录浮岛切换卡');
    assert.equal(d.getElementById('study-dir-label').textContent, 'study-a');
    dirTrigger.click();
    assert.equal(dirMenu.hidden, false, '点击学习目录卡展开自定义浮岛下拉菜单');
    assert(dirMenu.textContent.includes('未选学习目录') && dirMenu.textContent.includes('study-a'));
    d.body.dispatchEvent(new w.Event('pointerdown', { bubbles: true }));
    assert.equal(dirMenu.hidden, true, '点击外部自动收起学习目录菜单');
    assert(/\.rs-lib-menu\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/.test(read('renderer/reader-plus.css')), '.rs-lib-menu[hidden] 规则在 #reading-space 外同样生效');

    // 切回开发空间：0ms 还原 main.js 标签，不触发 Tree/Git 重建、不重置 AI
    viewerEvents.length = 0;
    aiEvents.length = 0;
    await w.App.leaveStudySpace();
    await tick(25);
    assert.equal(w.App.getSpaceMode(), 'dev');
    assert.equal(w.App.root, 'D:/dev-proj');
    assert.equal(w.Viewer.openTabs.length, 1, '开发空间原代码标签完整保留');
    assert.equal(w.Viewer.openTabs[0].path, 'D:/dev-proj/main.js');
    assert.equal(viewerEvents.filter((e) => e.op === 'closeAll').length, 0, '离开学习空间不调用 closeAll');
    assert.equal(treeRoots.length, 0, '返回开发空间不重建文件树');
    assert.equal(gitRefreshes.length, 0, '返回开发空间不重扫 Git');
    assert.equal(aiEvents.length, 0, '返回开发空间不打断右侧 AI 对话');

    // 再次切回学习空间：notes.md 学习标签依然完整保留
    await w.App.enterStudySpace();
    await tick(20);
    assert.equal(w.Viewer.openTabs.length, 1, '再次进入学习空间无缝恢复学习笔记标签');
    assert.equal(w.Viewer.openTabs[0].path, 'D:/study-a/notes.md');

    // 主动打开浏览器去 B 站找视频（空关键词开 B 站首页 / 输入关键词直达 B 站搜索页）
    const browseCalls = [];
    w.BrowserService = {
      async open(url, opts) { browseCalls.push({ url, opts }); return { ok: true, url }; },
    };
    d.getElementById('study-add-browse').click();
    await tick(10);
    assert.equal(browseCalls[0]?.url, 'https://www.bilibili.com');
    assert.equal(browseCalls[0]?.opts?.fromSpace, 'study');
    const searchRes = await w.StudyPanel.openVideoInput('线性代数');
    assert.equal(searchRes.detectedKind, 'search');
    assert(browseCalls[1]?.url.startsWith('https://search.bilibili.com/all?keyword='));
  });

  console.log(`\n全部通过 (${passed}/3)`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
