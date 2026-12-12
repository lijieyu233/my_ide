// tests/browser-space.test.js —— 第 4 独立浏览器空间 + 统一 BrowserService + 底部 4 空间快捷切换条
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const rootDir = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');
const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const dom = new JSDOM(read('renderer/index.html'), {
    url: 'https://browser-space.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;

  const popoutCalls = [];
  const viewerEvents = [];
  const aiEvents = [];
  let bwVisible = false;
  let bwUrl = '';
  const bwTabs = [{ id: 't1', url: 'https://www.bing.com', title: 'Bing' }];
  let bwActiveId = 't1';

  w.MI = { activeRoot: null, toast() {}, log() {}, loadPlugins: async () => {} };
  w.DocumentPaths = require('../renderer/document-paths.js');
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
  w.StudyPanel = {
    init() {}, syncVisible() {}, refreshDirCard() {}, syncDockBounds() {},
    onProjectChange() {}, async onStudyScopeChange() {},
    async pauseIfNotPopout() {}, async flushPersistence() {},
    getStudyRoot: () => '',
  };
  w.AiPanel = {
    init() {}, syncVisible() {}, syncSessionSidebar() {}, onPageChange() {}, onProjectsChange() {},
    beforeProjectChange(next) { aiEvents.push(next); }, onEditorProjectChange() {},
  };

  const wsMap = new Map();
  let wsKey = 'dev';
  w.Viewer = {
    openTabs: [{ id: 'dev-1', path: 'D:/dev/app.js', name: 'app.js' }],
    activeTab: { id: 'dev-1', path: 'D:/dev/app.js', name: 'app.js' },
    async saveAllDirty() { return { ok: true }; },
    swapWorkspace(next) {
      const k = next === 'study' ? 'study' : 'dev';
      if (k === wsKey) return false;
      wsMap.set(wsKey, { openTabs: this.openTabs.slice(), activeTab: this.activeTab });
      wsKey = k;
      const saved = wsMap.get(k) || { openTabs: [], activeTab: null };
      this.openTabs = saved.openTabs.slice();
      this.activeTab = saved.activeTab;
      return true;
    },
    getWorkspaceKey: () => wsKey,
    closeAll() { viewerEvents.push('closeAll'); this.openTabs = []; this.activeTab = null; },
    syncEmptyState() {}, renderActive() {}, refreshSelectionStatus() {}, syncFontLabel() {},
  };

  w.BrowserPanel = {
    init() {},
    show() { bwVisible = true; d.getElementById('browser-panel').classList.remove('hidden'); },
    hide() { bwVisible = false; d.getElementById('browser-panel').classList.add('hidden'); },
    normalizeInput: (q) => String(q || '').trim(),
    newTab(url) {
      const id = 't' + (bwTabs.length + 1);
      bwTabs.push({ id, url, title: url });
      bwActiveId = id;
      bwUrl = url;
    },
    activateTab(id) { bwActiveId = id; bwUrl = bwTabs.find((t) => t.id === id)?.url || ''; },
    go(url) { bwUrl = url; const cur = bwTabs.find((t) => t.id === bwActiveId); if (cur) cur.url = url; },
    open(url) { this.show(); this.go(url); },
    async popout(url, opts) { popoutCalls.push({ url, opts }); return { ok: true, url }; },
    setProject() {}, saveTabs: () => ({ ok: true }), syncOverlay() {}, syncEditorVisibility() {},
    get visible() { return bwVisible; },
    get url() { return bwUrl; },
    get title() { return bwUrl; },
    get tabs() { return bwTabs; },
    get activeTabId() { return bwActiveId; },
  };
  w.BrowserService = {
    async open(url, { newTab = false, reuseMatch = null, fromSpace = null } = {}) {
      const caller = fromSpace || w.App.getSpaceMode();
      await w.App.enterBrowserSpace({ fromSpace: caller === 'browser' ? null : caller });
      const matched = reuseMatch ? w.BrowserPanel.tabs.find((t) => reuseMatch(t.url, t)) : null;
      if (matched) w.BrowserPanel.activateTab(matched.id);
      else if (newTab) w.BrowserPanel.newTab(url);
      else w.BrowserPanel.go(url);
      return { ok: true, url };
    },
    popout: (url, opts) => w.BrowserPanel.popout(url, opts),
    listTabs: () => w.BrowserPanel.tabs.slice(),
    getActivePage: () => ({ url: w.BrowserPanel.url, title: w.BrowserPanel.title, visible: w.BrowserPanel.visible }),
  };

  w.myIDE = {
    app: { getVersion: async () => '0.8.5', onOpenProject() {} },
    win: {
      minimize: async () => {}, toggleMaximize: async () => {}, close: async () => {},
      isMaximized: async () => false, getState: async () => ({ maximized: false, fullscreen: false }),
      onStateChanged: () => () => {}, onFullscreenChanged: () => () => {},
    },
    fs: { getRecent: async () => null, setRecent: async () => ({ ok: true }), inspectDirectory: async () => ({ ok: true }), watch: async () => {} },
    plugins: { onChanged() {} },
    browser: { popout: async (url, opts) => { popoutCalls.push({ url, opts }); return { ok: true, url }; } },
  };

  w.eval(read('renderer/shortcuts.js'));
  w.eval(read('renderer/tool-strip.js'));
  w.eval(read('renderer/app.js'));
  w.App.init();
  await tick();

  // 1. 底部 4 空间快捷切换条存在且与顶部切换器同步
  const dockBtns = [...d.querySelectorAll('#sb-space-dock [data-switch-space]')];
  assert.deepEqual(dockBtns.map((b) => b.dataset.switchSpace), ['dev', 'bookshelf', 'study', 'browser'], '底部快捷条包含 4 个独立空间');
  assert(dockBtns[0].classList.contains('active'), '初始高亮开发空间');

  // 2. 通过底部快捷条一键切入「浏览器空间」：零关闭开发标签、零重置 AI
  dockBtns[3].click();
  await tick();
  assert.equal(w.App.getSpaceMode(), 'browser');
  assert.equal(d.body.dataset.appSpace, 'browser');
  assert.equal(w.BrowserPanel.visible, true);
  assert(dockBtns[3].classList.contains('active'), '底部快捷条高亮浏览器空间');
  assert.equal(d.getElementById('space-sw-label').textContent, '浏览器空间', '左上角切换器同步显示浏览器空间');
  assert.equal(viewerEvents.length, 0, '切入浏览器空间不关闭开发代码标签');
  assert.equal(aiEvents.length, 0, '切入浏览器空间不打断右侧 AI 对话');
  assert.equal(d.getElementById('bw-return-space').hidden, true, '主动切入浏览器空间不显示返回胶囊');

  // 3. 点底部「开发」秒回开发空间：代码标签原封不动，浏览器自动隐藏
  dockBtns[0].click();
  await tick();
  assert.equal(w.App.getSpaceMode(), 'dev');
  assert.equal(w.BrowserPanel.visible, false);
  assert.equal(w.Viewer.openTabs[0].path, 'D:/dev/app.js', '返回开发空间代码标签完好保留');

  // 4. 在学习空间调用 BrowserService.open → 跳入浏览器空间并显示「← 返回学习」，点返回秒回学习空间
  dockBtns[2].click();
  await tick();
  assert.equal(w.App.getSpaceMode(), 'study');
  await w.BrowserService.open('https://www.bilibili.com/video/BV1test', { newTab: true });
  await tick();
  assert.equal(w.App.getSpaceMode(), 'browser');
  const retBtn = d.getElementById('bw-return-space');
  assert.equal(retBtn.hidden, false, '其他模块调用打开浏览器时显示返回胶囊');
  assert.equal(retBtn.textContent, '← 返回学习');
  await w.App.returnFromBrowserSpace();
  await tick();
  assert.equal(w.App.getSpaceMode(), 'study', '点击返回一键回到学习空间');
  assert.equal(w.BrowserPanel.visible, false);

  // 5. 在开发空间调用 BrowserService.popout → 独立小窗预览，完全不离开当前空间
  dockBtns[0].click();
  await tick();
  const popRes = await w.BrowserService.popout('http://localhost:3000', { alwaysOnTop: true });
  assert.equal(popRes.ok, true);
  assert.equal(popoutCalls.length, 1);
  assert.equal(w.App.getSpaceMode(), 'dev', '独立小窗预览不离开当前开发空间');

  dom.window.close();
  console.log('PASS 第 4 独立浏览器空间 / BrowserService / 独立小窗预览 / 底部 4 空间快捷条全部通过');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
