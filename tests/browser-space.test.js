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

  const BrowserTabs = require('../renderer/browser-tabs.js');
  const devStore = BrowserTabs.create(w.localStorage);
  devStore.load(null);
  const spaceStore = BrowserTabs.create(w.localStorage);
  spaceStore.load('@browser-space');
  let activeScope = 'dev';
  const curStore = () => (activeScope === 'browser' ? spaceStore : devStore);

  w.BrowserPanel = {
    init() {},
    setTabScope(scope = 'dev') {
      const target = scope === 'browser' ? 'browser' : 'dev';
      if (target === activeScope) return false;
      activeScope = target;
      bwUrl = curStore().active?.url || '';
      return true;
    },
    getTabScope: () => activeScope,
    show() { bwVisible = true; d.getElementById('browser-panel').classList.remove('hidden'); },
    hide() { bwVisible = false; d.getElementById('browser-panel').classList.add('hidden'); },
    normalizeInput: (q) => String(q || '').trim(),
    newTab(url) {
      curStore().add(url, url, true);
      bwUrl = url;
    },
    activateTab(id) { curStore().activate(id); bwUrl = curStore().active?.url || ''; },
    go(url) { bwUrl = url; curStore().update(curStore().active.id, { url, title: url }); },
    open(url) { this.show(); this.go(url); },
    async popout(url, opts) { popoutCalls.push({ url, opts }); return { ok: true, url }; },
    setProject() {}, saveTabs: () => ({ ok: true }), syncOverlay() {}, syncEditorVisibility() {},
    get visible() { return bwVisible; },
    get url() { return bwUrl; },
    get title() { return bwUrl; },
    get tabs() { return curStore().state.tabs; },
    get activeTabId() { return curStore().state.active; },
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

  // 6. 开发空间手动弹出浏览器 + 与浏览器空间标签页完全独立
  d.getElementById('tool-browser').click();
  await tick();
  assert.equal(w.App.getSpaceMode(), 'dev', '开发空间点浏览器图标留在开发空间内弹出');
  assert.equal(w.BrowserPanel.visible, true);
  assert.equal(w.BrowserPanel.getTabScope(), 'dev');
  w.BrowserPanel.newTab('http://localhost:5173');
  const devUrls = w.BrowserPanel.tabs.map((t) => t.url);
  assert(devUrls.includes('http://localhost:5173'));
  assert(!devUrls.includes('https://www.bilibili.com/video/BV1test'), '开发空间标签绝不混入浏览器空间标签');

  // 切回浏览器空间：只看到浏览器空间的 B 站标签，不含开发空间的 localhost:5173
  dockBtns[3].click();
  await tick();
  assert.equal(w.BrowserPanel.getTabScope(), 'browser');
  const spaceUrls = w.BrowserPanel.tabs.map((t) => t.url);
  assert(spaceUrls.includes('https://www.bilibili.com/video/BV1test'));
  assert(!spaceUrls.includes('http://localhost:5173'), '浏览器空间标签绝不混入开发空间标签');

  // 7. 默认浏览器空间不打开 AI 助手，按需手动展开且不影响其他空间状态
  dockBtns[0].click();
  await tick();
  assert.equal(w.App.getSpaceMode(), 'dev');
  w.App.setAiOpen(true);
  await tick();
  const aiPanel = d.getElementById('ai-panel');
  const toolAi = d.getElementById('tool-ai');
  assert.equal(aiPanel.classList.contains('hidden'), false, '开发空间先打开 AI 助手');
  assert.equal(toolAi.classList.contains('active'), true, '开发空间高亮 #tool-ai');
  assert.equal(w.localStorage.getItem('myide-ai-open'), '1', '开发空间写入全局 AI 开关记忆');

  // 从开发空间切入浏览器空间：默认收起 AI 助手，但保留全局记忆且不打断对话
  const aiEventsBefore = aiEvents.length;

  dockBtns[3].click();
  await tick();
  assert.equal(w.App.getSpaceMode(), 'browser');
  assert.equal(aiPanel.classList.contains('hidden'), true, '切入浏览器空间后默认收起 AI 助手');
  assert.equal(toolAi.classList.contains('active'), false, '浏览器空间默认不高亮 #tool-ai');
  assert.equal(w.localStorage.getItem('myide-ai-open'), '1', '切入浏览器空间不篡改全局 AI 记忆');
  assert.equal(aiEvents.length, aiEventsBefore, '切入浏览器空间不触发 AiPanel.beforeProjectChange');

  // 在浏览器空间内手动点击 #tool-ai 可按需展开/收起，且不污染全局 localStorage
  toolAi.click();
  await tick();
  assert.equal(aiPanel.classList.contains('hidden'), false, '浏览器空间点击 #tool-ai 可按需展开 AI');
  assert.equal(toolAi.classList.contains('active'), true);
  assert.equal(w.localStorage.getItem('myide-ai-open'), '1', '浏览器空间展开 AI 不改写全局记忆');
  toolAi.click();
  await tick();
  assert.equal(aiPanel.classList.contains('hidden'), true, '浏览器空间再次点击 #tool-ai 可收起 AI');
  assert.equal(toolAi.classList.contains('active'), false);
  assert.equal(w.localStorage.getItem('myide-ai-open'), '1', '浏览器空间收起 AI 不覆盖全局 myide-ai-open=1');

  // 切回开发空间自动恢复原先的 AI 展开态；再次切入浏览器空间仍默认收起
  dockBtns[0].click();
  await tick();
  assert.equal(w.App.getSpaceMode(), 'dev');
  assert.equal(aiPanel.classList.contains('hidden'), false, '切回开发空间自动恢复 AI 展开态');
  assert.equal(toolAi.classList.contains('active'), true);

  dockBtns[3].click();
  await tick();
  assert.equal(w.App.getSpaceMode(), 'browser');
  assert.equal(aiPanel.classList.contains('hidden'), true, '再次切入浏览器空间仍默认收起 AI');
  assert.equal(toolAi.classList.contains('active'), false);

  // 8. 校验 CSS：开发空间不隐藏 #tool-browser；底部空间切换条始终固定居中不跳动
  const css = read('renderer/reader-plus.css');
  assert(!/body\[data-app-space="dev"\]\s+#tool-browser/.test(css), '开发空间保留 #tool-browser 手动弹出能力');
  assert(!/\.sb-space-dock\s*\{[^}]*position:\s*static/.test(css), '底部 4 空间切换条位置固定不跳动');

  dom.window.close();
  console.log('PASS 第 4 独立浏览器空间 / BrowserService / 独立小窗预览 / 底部 4 空间快捷条全部通过');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
