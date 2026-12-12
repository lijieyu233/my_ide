// tests/reading-space.test.js —— 独立阅读空间（左侧栏与中间编辑栏合并、多书标签切换、不跳开发编辑器）专项测试
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const readRenderer = (f) => fs.readFileSync(path.join(__dirname, '../renderer', f), 'utf8');
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const dom = new JSDOM(`<!doctype html><html><body data-app-space="bookshelf">
    <div id="main">
      <aside id="sidebar"><div id="panel-bookshelf"><span>书架导航条目</span></div></aside>
      <div id="sidebar-resizer"></div>
      <div id="content"><div id="bookshelf-main">书架主页内容</div></div>
      <section id="reading-space" class="hidden"></section>
    </div>
  </body></html>`, {
    url: 'https://readingspace.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;

  let spaceMode = 'bookshelf';
  let viewerOpened = 0;
  let pdfMountCalls = 0;
  let readerMountCalls = 0;
  let releasedTabs = [];
  let outlineRenders = [];

  w.App = {
    getSpaceMode: () => spaceMode,
  };
  w.Viewer = {
    openFile() { viewerOpened++; return { ok: true }; },
  };
  w.Bookshelf = {
    show() { d.getElementById('bookshelf-main').classList.remove('hidden'); },
    hide() { d.getElementById('bookshelf-main').classList.add('hidden'); },
    refresh() {},
    syncSidebarVisible() {},
  };
  w.PdfReader = {
    mount({ path: p }) {
      pdfMountCalls++;
      const el = d.createElement('div');
      el.className = 'pdf-reader-shell';
      el.dataset.pdfPath = p;
      el.textContent = 'PDF:' + p;
      el.previewDispose = () => { el.dataset.disposed = '1'; };
      return el;
    },
  };
  w.Reader = {
    flush() {},
    async sync() {},
    getPdfState: () => ({ index: 0, total: 10, bookmarks: [] }),
    setPendingPdfPage() {},
    gotoPdfPage() {},
    async load(tab) {
      tab.readerInfo = { title: 'Hello 算法', kind: 'epub', chapters: [{ title: '第 1 章' }], version: 'v1', session: 's1' };
      tab.readerIndex = 0;
    },
    mount(tab, parent) {
      readerMountCalls++;
      const el = d.createElement('div');
      el.className = 'reader-view';
      el.textContent = 'EPUB:' + tab.readerInfo.title;
      el.previewDispose = () => { el.dataset.disposed = '1'; };
      parent.appendChild(el);
    },
    release(tab) { releasedTabs.push(tab.path); },
    renderOutline(el, tab) { outlineRenders.push('epub:' + tab.path); el.textContent = 'EPUB目录:' + tab.readerInfo.title; },
    renderPdfOutline(el, tab) { outlineRenders.push('pdf:' + tab.path); el.textContent = 'PDF目录:' + tab.name; },
  };

  w.eval(readRenderer('reading-space.js'));

  // 1. 进入阅读空间：接管 #panel-bookshelf 与 #bookshelf-main 到统一容器内
  w.ReadingSpace.enter();
  const rs = d.getElementById('reading-space');
  assert(!rs.classList.contains('hidden'), '独立阅读空间可见');
  assert(rs.querySelector('.rs-rail-shelf #panel-bookshelf'), '左侧书架导航已合并接入阅读空间');
  assert(rs.querySelector('.rs-pane-shelf #bookshelf-main'), '书架主页已合并接入阅读空间');
  assert.equal(w.ReadingSpace.activeTab(), null, '初始停留在书架主页');

  // 2. 打开 EPUB 与 PDF：均留在阅读空间标签内，绝不触发 Viewer.openFile（不跳开发编辑器）
  await w.ReadingSpace.openBook('D:/books/hello_algo.epub');
  await tick();
  assert.equal(viewerOpened, 0, '严禁跳回开发编辑器 Viewer');
  assert.equal(readerMountCalls, 1);
  assert.equal(w.ReadingSpace.activeTab()?.path, 'D:/books/hello_algo.epub');
  assert(rs.querySelector('.rs-rail-outline').textContent.includes('EPUB目录:Hello 算法'), '左侧栏自动切为当前书籍目录');
  assert(rs.querySelector('.rs-pane-shelf').hidden, '阅读书籍时隐藏书架主页');

  await w.ReadingSpace.openBook('D:/books/dict.pdf');
  await tick();
  assert.equal(pdfMountCalls, 1);
  assert.equal(w.ReadingSpace.activeTab()?.path, 'D:/books/dict.pdf');
  assert.equal(rs.querySelectorAll('.rs-tab').length, 3, '顶部标签栏包含：书架 + Hello算法 + PDF');
  assert(rs.querySelector('.rs-rail-outline').textContent.includes('PDF目录:dict.pdf'));

  // 3. 切回书架再切回 PDF：PDF 保持 DOM 缓存不重复挂载
  w.ReadingSpace.showShelf();
  assert(!rs.querySelector('.rs-pane-shelf').hidden);
  assert.equal(w.ReadingSpace.activeTab(), null);
  await w.ReadingSpace.openBook('D:/books/dict.pdf');
  assert.equal(pdfMountCalls, 1, '再次切回已打开的 PDF 零重载');

  // 4. 关闭标签与离开阅读空间：正确释放资源并归还书架 DOM
  await w.ReadingSpace.closeBookTab(w.ReadingSpace.openTabs()[0].id);
  assert.deepEqual(releasedTabs, ['D:/books/hello_algo.epub']);
  assert.equal(w.ReadingSpace.openTabs().length, 1);

  w.ReadingSpace.leave();
  assert(rs.classList.contains('hidden'));
  assert(d.querySelector('#sidebar #panel-bookshelf'), '离开后归还侧栏 DOM');
  assert(d.querySelector('#content #bookshelf-main'), '离开后归还书架 DOM');

  dom.window.close();
  console.log('PASS 独立阅读空间（合并侧栏与编辑区 / 多书标签 / 零跳开发模块 / 资源释放）全部通过');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
