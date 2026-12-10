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
    async openFile(p, opts) {
      const tab = { id: 'tab-' + this.openTabs.length, path: p, name: p.split(/[\\/]/).pop(), reader: !!opts?.reader };
      this.openTabs.push(tab);
      this.activeTab = tab;
      if (opts?.reader && w.Reader?.load) await w.Reader.load(tab);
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
      async pickImage() { return 'D:/covers/custom.png'; },
      async pickSave() { return 'D:/lib-a/书库笔记.md'; },
      async writeFile() { return { ok: true }; },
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
      async setCover(_root, bookId, imagePath) {
        return { ok: true, coverUrl: imagePath ? 'file:///D:/covers/' + bookId + '.png' : null };
      },
      async notesAll() {
        return { ok: true, items: [] };
      },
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

test('书架左侧导航、空侧栏根治、拖拽书单、目录树、系列折叠、元数据封面与跨书笔记导出', async () => {
  const { w, d, close } = createBookshelfSpaceFixture();
  try {
    await tick(15);
    const savedWrites = [];
    const setCoverCalls = [];
    const jumpedGotos = [];
    const copiedTexts = [];
    w.MI.copyText = async (val) => { copiedTexts.push(val); };
    w.myIDE.fs.writeFile = async (filePath, content) => { savedWrites.push({ filePath, content }); return { ok: true }; };
    w.myIDE.reader.setCover = async (_root, bookId, imagePath) => {
      setCoverCalls.push({ bookId, imagePath });
      return { ok: true, coverUrl: imagePath ? 'file:///D:/lib-c/.myide/reader/covers/' + bookId + '.png' : null };
    };
    w.myIDE.reader.workspace = async (root) => ({
      ok: true,
      root,
      directory: root + '/.myide/reader',
      version: 'v-ext',
      preferences: { customShelves: ['在追'] },
      books: [
        { id: 's1', path: 'D:/lib-a/科幻/海贼王 第01卷.cbz', relativePath: '科幻/海贼王 第01卷.cbz', title: '海贼王 第01卷', kind: 'comic', total: 24, index: 4, updated: Date.now() - 2000, addedAt: Date.now() - 8000, inShelf: true, present: true, pinned: false, completed: false, shelves: [], noteCount: 1, bookmarks: [] },
        { id: 's2', path: 'D:/lib-a/科幻/海贼王 第02卷.cbz', relativePath: '科幻/海贼王 第02卷.cbz', title: '海贼王 第02卷', kind: 'comic', total: 24, index: 0, updated: 0, addedAt: Date.now() - 7000, inShelf: true, present: true, pinned: false, completed: false, shelves: [], noteCount: 0, bookmarks: [] },
        { id: 's3', path: 'D:/lib-a/随笔/三体.txt', relativePath: '随笔/三体.txt', title: '三体', author: '刘慈欣', tags: ['科幻'], kind: 'text', total: 20, index: 19, updated: Date.now() - 1000, addedAt: Date.now() - 6000, inShelf: true, present: true, pinned: true, completed: true, shelves: [], noteCount: 2, bookmarks: [{ id: 'm1', index: 2, title: '第二章' }] },
      ],
      warnings: [],
      truncated: false,
      filteredCount: 0,
    });
    w.myIDE.reader.notesAll = async () => ({
      ok: true,
      items: [
        { id: 'n1', kind: 'excerpt', title: '黑暗森林', body: '宇宙就是一座黑暗森林', quote: '每个文明都是带枪的猎人', source: { index: 5, chapterTitle: '第五章', anchor: { block: 1, fraction: 0 } }, created: 100, updated: 2000, bookId: 's3', bookTitle: '三体', relativePath: '随笔/三体.txt', bookPath: 'D:/lib-a/随笔/三体.txt', bookKind: 'text', format: 'TXT' },
        { id: 'n2', kind: 'note', title: '东海篇', body: '草帽团启航', quote: '', source: { index: 2, chapterTitle: '003.png', anchor: { block: 0, fraction: 0 } }, created: 90, updated: 1000, bookId: 's1', bookTitle: '海贼王 第01卷', relativePath: '科幻/海贼王 第01卷.cbz', bookPath: 'D:/lib-a/科幻/海贼王 第01卷.cbz', bookKind: 'comic', format: 'CBZ' },
      ],
    });
    const origGoto = w.Reader.goto;
    w.Reader.goto = async (idx, anchor) => { jumpedGotos.push({ idx, anchor }); return { index: idx }; };

    // 0. 开发空间再次点击激活侧栏工具收起时，body.side-panel-empty 生效（根治 340px 空黑框）
    await w.App.openProject('D:/dev-proj');
    await tick(20);
    assert.equal(d.body.classList.contains('side-panel-empty'), false);
    d.getElementById('tool-project').click();
    await tick(10);
    assert.equal(d.body.classList.contains('side-panel-empty'), true, '收起开发侧栏面板时同步标记 side-panel-empty');
    d.getElementById('tool-project').click();
    await tick(10);
    assert.equal(d.body.classList.contains('side-panel-empty'), false);

    // 1. 进入书架空间，#panel-bookshelf 默认展开且无空黑框
    await w.App.openBookshelfLibrary('D:/lib-a');
    await tick(40);
    assert.equal(d.body.classList.contains('side-panel-empty'), false);
    assert.equal(d.getElementById('panel-bookshelf').classList.contains('hidden'), false, '进入书架空间显示 #panel-bookshelf');
    assert.equal(d.querySelectorAll('#panel-bookshelf [data-bs-smart]').length >= 6, true);

    // 2. extractSeriesName 纯函数与系列自动折叠
    assert.equal(w.Bookshelf.extractSeriesName('海贼王 第01卷'), '海贼王');
    assert.equal(w.Bookshelf.extractSeriesName('海贼王 第 1 话'), '海贼王');
    assert.equal(w.Bookshelf.extractSeriesName('One Piece Vol.02'), 'One Piece');
    assert.equal(w.Bookshelf.extractSeriesName('One Piece v3'), 'One Piece');
    assert.equal(w.Bookshelf.extractSeriesName('三体（1）'), '三体');
    assert.equal(w.Bookshelf.extractSeriesName('电锯人 #12'), '电锯人');
    assert.equal(w.Bookshelf.extractSeriesName('三体'), null);

    // 默认系列折叠开启：海贼王两卷折叠为 1 张系列卡 + 三体 1 张普通卡
    assert.equal(d.querySelectorAll('.shelf-series-card').length, 1);
    assert.equal(d.querySelectorAll('.shelf-card').length, 2);
    assert.match(d.querySelector('.shelf-series-card').textContent, /系列 · 2 卷/);
    // 点击展开系列 -> 显示 2 卷与「← 收起系列」条
    d.querySelector('.shelf-series-card .shelf-open').click();
    await tick(10);
    assert.equal(d.querySelector('.shelf-series-bar').hidden, false);
    assert.equal(d.querySelectorAll('.shelf-card').length, 2);
    d.querySelector('.shelf-series-bar button').click();
    await tick(10);
    assert.equal(d.querySelector('.shelf-series-bar').hidden, true);

    // 3. 目录树筛选
    const suibiDir = d.querySelector('#panel-bookshelf [data-bs-dir="随笔"]');
    assert(suibiDir, '目录树应包含「随笔」子目录');
    suibiDir.click();
    await tick(10);
    assert.equal(d.querySelectorAll('.shelf-card').length, 1);
    assert.match(d.querySelector('.shelf-card').textContent, /三体/);
    d.querySelector('#panel-bookshelf [data-bs-dir=""]').click();
    await tick(10);

    // 4. 拖拽书籍卡片到左侧自定义书单松手归类
    const bookCard = d.querySelector('.shelf-card[data-book="s3"]');
    const shelfDrop = d.querySelector('#panel-bookshelf [data-shelf-drop="在追"]');
    assert.equal(bookCard.draggable, true);
    const dt = { data: {}, effectAllowed: '', setData(k, v) { this.data[k] = v; }, getData(k) { return this.data[k] || ''; } };
    bookCard.dispatchEvent(new w.Event('dragstart', { bubbles: true }));
    const dropEvt = new w.Event('drop', { bubbles: true, cancelable: true });
    dropEvt.dataTransfer = dt;
    shelfDrop.dispatchEvent(dropEvt);
    await tick(10);
    assert(w.Reader.libraryBook('s3').shelves.includes('在追'), '拖拽后书籍已加入「在追」书单');

    // 5. 编辑元数据与封面 Modal
    const moreBtn = d.querySelector('.shelf-card[data-book="s3"] [aria-label^="更多操作"]');
    moreBtn.click();
    await tick(10);
    const metaItem = [...d.querySelectorAll('.shelf-ctx-menu .ctx-item')].find(b => b.textContent.includes('编辑元数据与封面'));
    assert(metaItem, '右键/更多菜单包含编辑元数据与封面');
    metaItem.click();
    await tick(10);
    const modal = d.querySelector('.shelf-meta-modal');
    assert(modal, '元数据弹窗打开');
    modal.querySelector('[data-meta-author]').value = '大刘';
    modal.querySelector('[data-meta-tags]').value = '硬科幻, 经典';
    modal.querySelector('.shelf-meta-cover-btns button').click();
    await tick(15);
    assert.equal(setCoverCalls.at(-1).bookId, 's3');
    modal.querySelector('[data-meta-save]').click();
    await tick(10);
    assert.equal(w.Reader.libraryBook('s3').author, '大刘');
    assert.deepEqual([...w.Reader.libraryBook('s3').tags], ['硬科幻', '经典']);

    // 6. 跨书笔记中心 + Markdown 导出 + 回到原文
    d.querySelector('#panel-bookshelf [data-bs-smart="notes"]').click();
    await tick(30);
    assert.equal(d.querySelector('.shelf-notes-center').hidden, false);
    assert.equal(d.querySelectorAll('.shelf-note-card').length, 2);
    d.querySelector('[data-notes-export]').click();
    await tick(20);
    assert.equal(savedWrites.length, 1);
    assert.match(savedWrites[0].content, /^# 书库笔记/);
    assert.match(savedWrites[0].content, /## 三体/);
    assert.match(savedWrites[0].content, /> 每个文明都是带枪的猎人/);
    d.querySelector('[data-notes-jump="n1"]').click();
    await tick(30);
    assert.equal(jumpedGotos.at(-1).idx, 5);
    w.Reader.goto = origGoto;
  } finally {
    close();
  }
});
