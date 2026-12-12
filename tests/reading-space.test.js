// tests/reading-space.test.js —— 极简独立阅读空间（一次只读一本书、无多页签、无重复顶栏、不跳开发编辑器）
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const readRenderer = (f) => fs.readFileSync(path.join(__dirname, '../renderer', f), 'utf8');
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const dom = new JSDOM(`<!doctype html><html><body data-app-space="bookshelf">
    <div id="main">
      <nav id="rs-tool-strip">
        <button id="rs-act-shelf"></button>
        <button id="rs-act-outline"></button>
        <button id="rs-act-notes"></button>
        <button id="rs-act-open"></button>
      </nav>
      <aside id="sidebar"><div id="panel-bookshelf"><button data-bs-smart="all">全部书籍</button><button data-bs-smart="notes">全部笔记</button></div></aside>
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
  let openedLib = null;
  let addFolderClicked = 0;

  w.App = {
    getSpaceMode: () => spaceMode,
    getBookshelfLibraries: () => [{ path: 'D:/obsidian/书库' }, { path: 'D:/papers' }],
    getBookshelfRoot: () => 'D:/obsidian/书库',
    openBookshelfLibrary: (p) => { openedLib = p; },
    openBookshelfFolder: () => { addFolderClicked++; },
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
    renderOutline(el, tab) { el.textContent = 'EPUB目录:' + tab.readerInfo.title; },
    renderPdfOutline(el, tab) { el.textContent = 'PDF目录:' + tab.name; },
  };

  w.eval(readRenderer('reading-space.js'));

  // 1. 进入阅读空间：无页签条、无重复导航条，书库选择器仅在书架导航中显示
  w.ReadingSpace.enter();
  const rs = d.getElementById('reading-space');
  assert(!rs.classList.contains('hidden'));
  assert.equal(rs.querySelector('.rs-tabbar'), null, '不渲染多余阅读页签条');
  assert.equal(rs.querySelector('.rs-rail-tabs'), null, '不渲染重复的导航切换条');
  assert.equal(rs.querySelector('.rs-lib-bar').hidden, false, '逛书架时显示书库选择器');
  const libSel = rs.querySelector('[data-rs-lib-select]');
  libSel.value = 'D:/papers';
  libSel.dispatchEvent(new w.Event('change'));
  assert.equal(openedLib, 'D:/papers');
  rs.querySelector('[data-rs-lib-add]').click();
  assert.equal(addFolderClicked, 1);

  // 2. 打开 EPUB：留在阅读空间，不跳开发编辑器，目录栏自动隐藏书库选择器
  await w.ReadingSpace.openBook('D:/books/hello_algo.epub');
  await tick();
  assert.equal(viewerOpened, 0);
  assert.equal(readerMountCalls, 1);
  assert.equal(w.ReadingSpace.activeTab()?.path, 'D:/books/hello_algo.epub');
  assert.equal(rs.querySelector('.rs-lib-bar').hidden, true, '看书看目录时隐藏书库选择器');
  assert(rs.querySelector('.rs-rail-outline').textContent.includes('EPUB目录:Hello 算法'));

  // 3. 一次只读一本书：打开第二本 PDF 自动释放上一本 EPUB
  await w.ReadingSpace.openBook('D:/books/dict.pdf');
  await tick();
  assert.equal(pdfMountCalls, 1);
  assert.deepEqual(releasedTabs, ['D:/books/hello_algo.epub'], '切换新书自动释放旧书');
  assert.equal(w.ReadingSpace.activeTab()?.path, 'D:/books/dict.pdf');

  // 4. 点最左侧书架切回书架，再点同一本 PDF 零重载恢复
  d.getElementById('rs-act-shelf').click();
  assert.equal(w.ReadingSpace.activeTab(), null);
  assert(!rs.querySelector('.rs-pane-shelf').hidden);
  await w.ReadingSpace.openBook('D:/books/dict.pdf');
  assert.equal(pdfMountCalls, 1, '回到刚才在读的同一本 PDF 零重载');

  // 5. 看书时点最左侧目录图标可收起/展开左侧栏
  d.getElementById('rs-act-outline').click();
  assert.equal(rs.querySelector('.rs-rail').hidden, true, '再次点目录收起左侧栏');
  d.getElementById('rs-act-outline').click();
  assert.equal(rs.querySelector('.rs-rail').hidden, false, '再点展开左侧栏');

  w.ReadingSpace.leave();
  assert(rs.classList.contains('hidden'));
  assert(d.querySelector('#sidebar #panel-bookshelf'));
  assert(d.querySelector('#content #bookshelf-main'));

  dom.window.close();
  console.log('PASS 极简独立阅读空间（单书模型 / 零页签 / 极简侧栏 / 零跳开发）全部通过');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
