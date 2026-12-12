// tests/reading-space.test.js —— 小幻阅读风格极简独立阅读空间（无多余竖条、单书模型、书封信息卡、可折叠嵌套目录、底3图标切换）
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const readRenderer = (f) => fs.readFileSync(path.join(__dirname, '../renderer', f), 'utf8');
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const dom = new JSDOM(`<!doctype html><html><body data-app-space="bookshelf">
    <div id="main">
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
  let jumpedChapter = -1;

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
    library: () => [{ id: 'b-epub', path: 'D:/books/hello_algo.epub', title: 'Hello 算法', author: 'krahets' }],
    getPdfState: () => ({ index: 0, total: 10, bookmarks: [] }),
    getPdfOutline: () => [],
    setPendingPdfPage() {},
    gotoPdfPage() {},
    async goto(idx) { jumpedChapter = idx; },
    state: () => ({ bookmarks: [{ id: 'bm1', index: 1, title: '2.2 迭代与递归' }] }),
    notesContext: () => null,
    async load(tab) {
      tab.readerInfo = {
        title: 'Hello 算法',
        author: 'krahets',
        kind: 'epub',
        chapters: [{ title: '第 2 章 复杂度分析' }, { title: '2.2 迭代与递归' }],
        tocTree: [{
          title: '第 2 章 复杂度分析',
          index: 0,
          children: [{ title: '2.2 迭代与递归', index: 1, children: [] }],
        }],
        version: 'v1',
        session: 's1',
      };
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
  };

  w.eval(readRenderer('reading-space.js'));

  // 1. 进入阅读空间（书架态）：显示书库卡片切换器，无页签条、无多余竖条
  w.ReadingSpace.enter();
  const rs = d.getElementById('reading-space');
  assert(!rs.classList.contains('hidden'));
  assert.equal(rs.querySelector('.rs-tabbar'), null, '不渲染多余阅读页签条');
  assert.equal(rs.querySelector('.rs-rail-shelf-wrap').hidden, false, '逛书架时显示书架侧栏');
  assert.equal(rs.querySelector('.rs-rail-book-wrap').hidden, true);
  const libSel = rs.querySelector('[data-rs-lib-select]');
  libSel.value = 'D:/papers';
  libSel.dispatchEvent(new w.Event('change'));
  assert.equal(openedLib, 'D:/papers');
  rs.querySelector('[data-rs-lib-trigger]').click();
  assert.equal(rs.querySelector('[data-rs-lib-menu]').hidden, false, '自定义主题浮岛下拉菜单正常展开');
  const libMenuItems = rs.querySelectorAll('.rs-lib-menu-item:not(.rs-lib-menu-add)');
  assert.equal(libMenuItems.length, 2, '列出全部书库目录');
  libMenuItems[0].click();
  assert.equal(openedLib, 'D:/obsidian/书库', '点击自定义菜单项切换书库');
  assert.equal(rs.querySelector('[data-rs-lib-menu]').hidden, true, '选完后自动收起菜单');
  rs.querySelector('[data-rs-lib-add]').click();
  assert.equal(addFolderClicked, 1);

  // 2. 打开 EPUB：切入阅读态侧栏（书封+作者卡 + 可折叠嵌套目录 + 底部3图标切换）
  await w.ReadingSpace.openBook('D:/books/hello_algo.epub');
  await tick();
  assert.equal(viewerOpened, 0);
  assert.equal(readerMountCalls, 1);
  assert.equal(w.ReadingSpace.activeTab()?.path, 'D:/books/hello_algo.epub');
  assert.equal(rs.querySelector('.rs-rail-shelf-wrap').hidden, true, '阅读态隐藏书库卡片');
  assert.equal(rs.querySelector('.rs-rail-book-wrap').hidden, false, '阅读态显示小幻风书籍侧栏');
  assert(rs.querySelector('.rs-meta-title').textContent.includes('Hello 算法'));
  assert.equal(rs.querySelector('.rs-meta-author').textContent, 'krahets');
  assert.equal(rs.querySelectorAll('.rs-toc-row').length, 2, '展开嵌套子目录');

  // 点击折叠箭头收起子节点，再展开并点击子章节跳转
  rs.querySelector('.rs-toc-caret').click();
  await tick();
  assert.equal(rs.querySelectorAll('.rs-toc-row').length, 1, '折叠父节点后隐藏子目录');
  rs.querySelector('.rs-toc-caret').click();
  await tick();
  assert.equal(rs.querySelectorAll('.rs-toc-row').length, 2);
  rs.querySelectorAll('.rs-toc-btn')[1].click();
  await tick();
  assert.equal(jumpedChapter, 1, '点击目录项跳转对应章节');

  // 底部 3 图标切换（目录 / 笔记 / 书签）
  rs.querySelector('[data-rs-btab="bookmarks"]').click();
  await tick();
  assert(rs.querySelector('.rs-book-panel-body').textContent.includes('2.2 迭代与递归'), '书签面板显示当前书书签');
  rs.querySelector('[data-rs-btab="notes"]').click();
  await tick();
  assert(rs.querySelector('.rs-book-panel-body').textContent.includes('导出 Obsidian MD'), '笔记面板正常渲染');
  rs.querySelector('[data-rs-btab="toc"]').click();
  await tick();

  // 3. 一次只读一本书：打开第二本 PDF 自动释放上一本 EPUB
  await w.ReadingSpace.openBook('D:/books/dict.pdf');
  await tick();
  assert.equal(pdfMountCalls, 1);
  assert.deepEqual(releasedTabs, ['D:/books/hello_algo.epub'], '切换新书自动释放旧书');
  assert.equal(w.ReadingSpace.activeTab()?.path, 'D:/books/dict.pdf');

  // 4. 返回书架再点同一本 PDF 零重载恢复
  w.ReadingSpace.showShelf();
  assert.equal(w.ReadingSpace.activeTab(), null);
  assert(!rs.querySelector('.rs-pane-shelf').hidden);
  await w.ReadingSpace.openBook('D:/books/dict.pdf');
  assert.equal(pdfMountCalls, 1, '回到刚才在读的同一本 PDF 零重载');

  // 5. 阅读态侧栏收起与悬浮按钮展开
  rs.querySelector('[data-rs-book-collapse]').click();
  assert.equal(rs.querySelector('.rs-rail').hidden, true, '点击顶部收起图标收起侧栏');
  assert(rs.classList.contains('is-rail-collapsed'), '收起态为顶栏预留左侧避让空间，不遮挡标题');
  assert.equal(rs.querySelector('[data-rs-expand]').hidden, false, '收起后显示左上角悬浮展开按钮');
  rs.querySelector('[data-rs-expand]').click();
  assert.equal(rs.querySelector('.rs-rail').hidden, false, '点击悬浮按钮恢复侧栏');
  assert(!rs.classList.contains('is-rail-collapsed'));

  w.ReadingSpace.leave();
  assert(rs.classList.contains('hidden'));
  assert(d.querySelector('#sidebar #panel-bookshelf'));
  assert(d.querySelector('#content #bookshelf-main'));

  dom.window.close();
  console.log('PASS 小幻阅读风极简独立阅读空间（单书模型 / 嵌套折叠目录 / 书封信息卡 / 底3图标切换）全部通过');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
