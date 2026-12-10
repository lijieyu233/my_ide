'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { webcrypto } = require('node:crypto');
const { JSDOM } = require('jsdom');

const rootDir = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function createBookshelfSpaceFixture() {
  const dom = new JSDOM(read('renderer/index.html'), {
    url: 'https://bookshelf-space.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;
  Object.defineProperty(w, 'crypto', { value: webcrypto });

  const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const validDirs = new Set(['d:/dev-proj', 'd:/study-a', 'd:/lib-a', 'd:/lib-b']);
  const setRecentCalls = [];
  const treeRoots = [];
  const gitRefreshes = [];

  const libBooks = {
    'd:/lib-a': [
      { id: 'a1', path: 'D:/lib-a/三体.txt', relativePath: '科幻/三体.txt', title: '三体', kind: 'text', total: 20, index: 8, updated: Date.now() - 1000, addedAt: Date.now() - 5000, inShelf: true, present: true, pinned: false, completed: false, shelves: ['科幻'], noteCount: 2, bookmarks: [] },
    ],
    'd:/lib-b': [
      { id: 'b1', path: 'D:/lib-b/海贼.cbz', relativePath: '海贼.cbz', title: '海贼', kind: 'comic', total: 30, index: 5, updated: 0, addedAt: Date.now() - 3000, inShelf: true, present: true, pinned: false, completed: false, shelves: [], noteCount: 0, bookmarks: [] },
    ],
  };

  w.MI = { activeRoot: null, toast() {}, log() {}, loadPlugins: async () => {}, copyText: async () => {} };
  w.DocumentPaths = require('../renderer/document-paths.js');
  w.Theme = { initPicker() {}, toggle() {} };
  w.NavigationHistory = { init() {}, reset() {}, state: () => ({ busy: false, back: 0, forward: 0 }) };
  w.QuickOpen = { invalidate() {} };
  w.Outline = { refresh() {} };
  w.MdEditor = { invalidateWikiIndex() {} };
  w.LaunchPanel = { init() {}, refresh() {} };
  w.QuickLaunch = { init() {}, show() {}, hide() {} };
  w.DbPanel = { init() {}, syncVisible() {} };
  w.RemotePanel = { init() {}, syncVisible() {} };
  w.ClipboardPanel = { syncVisible() {} };
  w.StudyPanel = {
    init() {},
    syncVisible() {},
    async flushPersistence() {},
    async onStudyScopeChange() {},
    onProjectChange() {},
  };
  w.BrowserPanel = {
    visible: false,
    url: '',
    title: '',
    init() {},
    show() { this.visible = true; },
    hide() { this.visible = false; },
    setProject() {},
    saveTabs() { return { ok: true }; },
    syncOverlay() {},
  };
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
  w.Viewer = {
    openTabs: [],
    activeTab: null,
    cm: null,
    async saveAllDirty() { return { ok: true }; },
    closeAll() { this.openTabs = []; this.activeTab = null; },
    syncEmptyState() {},
    renderActive() {},
    refreshSelectionStatus() {},
    syncFontLabel() {},
    batchTabs(fn) { return fn(); },
    addLazyTab(p) { this.openTabs.push({ id: 'tab-' + this.openTabs.length, path: p, name: p.split(/[\\/]/).pop() }); },
    activate(i) { this.activeTab = this.openTabs[i] || null; },
    async openFile(p) {
      const tab = { id: 'tab-' + this.openTabs.length, path: p, name: p.split(/[\\/]/).pop(), reader: true };
      this.openTabs.push(tab);
      this.activeTab = tab;
      return { ok: true };
    },
  };
  w.Session = { saveNow() { return { ok: true }; }, async restore() {} };
  w.AiPanel = {
    init() {},
    beforeProjectChange() {},
    onEditorProjectChange() {},
    onPageChange() {},
    syncVisible() {},
    syncSessionSidebar() {},
  };
  w.ToolStrip = { init() {} };
  w.Shortcuts = {
    bindings: () => [{ id: 'open-folder', desc: '打开项目', effectiveCombos: ['Ctrl+O'] }, { id: 'settings', desc: '设置', effectiveCombos: ['Ctrl+Alt+S'] }],
    onChanged() {},
    invalidateContext() {},
    async execute() { return { ok: true }; },
  };

  w.myIDE = {
    fs: {
      async inspectDirectory(p) { return { ok: validDirs.has(norm(p)) }; },
      async openFolder() { return 'D:/lib-b'; },
      async pickFile() { return null; },
      async getRecent() { return null; },
      async setRecent(p) { setRecentCalls.push(p); return { ok: true }; },
      async watch() { return true; },
    },
    reader: {
      async workspace(root) {
        const list = libBooks[norm(root)] || [];
        return { ok: true, root, directory: root + '/.myide/reader', version: 'v1', preferences: { customShelves: [] }, books: JSON.parse(JSON.stringify(list)), warnings: [], truncated: false, filteredCount: 0 };
      },
      async workspaceSave(_root, books) {
        return { ok: true, version: 'v-saved-' + books.length };
      },
      async open(file) {
        return { ok: true, session: 's1', title: path.basename(file), kind: 'text', version: 'v1', chapters: [{ id: 0, title: '第一章' }] };
      },
      async close() { return { ok: true }; },
      async cover() { return { ok: true, url: null }; },
    },
    plugins: { onChanged() {} },
    win: { minimize() {}, maximize() {}, close() {} },
    shell: { showInFolder() {} },
  };

  w.eval(read('renderer/reader.js'));
  w.eval(read('renderer/bookshelf.js'));
  w.eval(read('renderer/app.js'));
  w.App.gitRefreshDelay = 0;
  w.App.init();

  return { w, d, setRecentCalls, treeRoots, gitRefreshes, close: () => dom.window.close() };
}

test('独立书架空间：与学习空间同源切换、多书库独立隔离、克制反馈与返回开发恢复现场', async () => {
  const { w, d, setRecentCalls, treeRoots, gitRefreshes, close } = createBookshelfSpaceFixture();
  try {
    await tick(15);
    await w.App.openProject('D:/dev-proj');
    await tick(25);
    assert.equal(w.App.getSpaceMode(), 'dev');
    assert.equal(w.App.root, 'D:/dev-proj');

    setRecentCalls.length = 0;
    treeRoots.length = 0;
    gitRefreshes.length = 0;

    // 1. 点击左侧书架按钮 → 进入独立书架空间
    d.getElementById('tool-bookshelf').click();
    await tick(30);
    assert.equal(w.App.getSpaceMode(), 'bookshelf');
    assert.equal(d.body.dataset.appSpace, 'bookshelf');
    assert.equal(d.getElementById('space-mode-badge').hidden, false);
    assert.equal(d.getElementById('space-mode-badge').textContent, '书架空间');
    assert.equal(d.getElementById('btn-leave-study').hidden, false);
    assert.equal(d.getElementById('btn-open').getAttribute('aria-label'), '打开书库目录');
    assert.equal(w.Bookshelf.visible, true);
    assert.equal(d.querySelector('[data-shelf-back]').hidden, true, '独立书架空间下不重复显示页内返回工作区按钮');
    assert.equal(w.App.getPageContext().id, 'bookshelf');
    assert.equal(w.App.getPageContext().spaceMode, 'bookshelf');
    assert.equal(treeRoots.length, 0, '进入书架空间不得触发开发文件树扫描');
    assert.equal(gitRefreshes.length, 0, '进入书架空间不得触发 Git 扫描');

    // 2. 添加并切换两个独立书库：顶栏展示书库列表，零污染开发项目清单
    await w.App.openBookshelfLibrary('D:/lib-a');
    await tick(30);
    assert.equal(d.querySelectorAll('.shelf-card').length, 1);
    assert.match(d.querySelector('.shelf-card').textContent, /三体/);
    assert.equal(d.querySelector('.shelf-feedback').classList.contains('is-visible'), false, '常规扫描成功静默，不常驻底部提示条');

    await w.App.openBookshelfLibrary('D:/lib-b');
    await tick(30);
    assert.equal(d.querySelectorAll('.shelf-card').length, 1);
    assert.match(d.querySelector('.shelf-card').textContent, /海贼/);
    assert.equal(setRecentCalls.length, 0, '书库切换绝不污染开发 fs.setRecent');

    const barTexts = [...d.querySelectorAll('#project-bar .proj-btn')].map((el) => el.textContent);
    assert(barTexts.some((t) => t.includes('lib-a')));
    assert(barTexts.some((t) => t.includes('lib-b')));
    assert(barTexts.some((t) => t.includes('+ 添加书库')));

    // 顶栏「全部书库」下拉不含开发项目
    d.querySelector('#project-bar-wrap .proj-all').click();
    await tick(10);
    const pickerItems = [...d.querySelectorAll('#ctx-menu [data-project-open]')].map((el) => el.dataset.projectOpen);
    assert(pickerItems.includes('D:/lib-a') && pickerItems.includes('D:/lib-b'));
    assert(!pickerItems.includes('D:/dev-proj'), '书架空间下拉菜单不混入开发项目');

    // 3. 移出书籍时显示浮层式轻撤销条，点击撤销立即恢复
    w.Bookshelf.removeBook('b1');
    await tick(10);
    assert.equal(d.querySelector('.shelf-feedback').classList.contains('is-visible'), true, '移出书籍后浮现轻撤销条');
    d.querySelector('.shelf-feedback button.shelf-primary').click();
    await tick(10);
    assert.equal(d.querySelector('.shelf-feedback').classList.contains('is-visible'), false);
    assert.equal(d.querySelectorAll('.shelf-card').length, 1);

    // 4. 在书架空间点「大纲」留在书架空间（用于书籍目录），点「返回开发」恢复原开发项目
    d.getElementById('tool-outline').click();
    await tick(15);
    assert.equal(w.App.getSpaceMode(), 'bookshelf', '书架空间内允许打开书籍大纲，不误踢回开发空间');

    d.getElementById('btn-leave-study').click();
    await tick(35);
    assert.equal(w.App.getSpaceMode(), 'dev');
    assert.equal(d.body.dataset.appSpace, undefined);
    assert.equal(d.getElementById('space-mode-badge').hidden, true);
    assert.equal(d.getElementById('btn-leave-study').hidden, true);
    assert.equal(w.App.root, 'D:/dev-proj');
    assert.equal(w.Bookshelf.visible, false);

    // 5. 开发 → 学习空间 → 书架空间 → 返回开发：仍能恢复原开发项目
    d.getElementById('tool-study').click();
    await tick(30);
    assert.equal(w.App.getSpaceMode(), 'study');
    d.getElementById('tool-bookshelf').click();
    await tick(30);
    assert.equal(w.App.getSpaceMode(), 'bookshelf');
    assert.equal(d.getElementById('space-mode-badge').textContent, '书架空间');
    d.getElementById('tool-git').click();
    await tick(35);
    assert.equal(w.App.getSpaceMode(), 'dev');
    assert.equal(w.App.root, 'D:/dev-proj');
  } finally {
    close();
  }
});
