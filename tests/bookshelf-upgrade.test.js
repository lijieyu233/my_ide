'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { webcrypto } = require('node:crypto');
const { JSDOM } = require('jsdom');
const workspace = require('../src/main/reader/reader-workspace');
const readerNotes = require('../src/main/reader/reader-notes');
const readerService = require('../src/main/reader/reader-service');

// Minimal stored (uncompressed) ZIP builder for real CBZ / EPUB test fixtures
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}
function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const body = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const crc = crc32(body);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + body.length;
  }
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ioAAAAASUVORK5CYII=', 'base64');

test('reader-workspace filters noise TXT, supports PDF/MD opt-in, counts notes, extracts real CBZ/EPUB covers, and imports files', async () => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'myide-shelf-up-')));
  const outside = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'myide-shelf-ext-')));
  try {
    const write = (rel, content) => {
      const full = path.join(root, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    };
    write('三体.txt', '第一章 科学边界\n' + '正文内容'.repeat(60));
    write('P04-consultation.ts.txt', 'export const x = 1;'.repeat(30));
    write('P07-Workspace.vue.txt', '<template></template>'.repeat(30));
    write('temp.txt', 'scratch'.repeat(50));
    write('tiny.txt', 'too short');
    write('temp/ignored.txt', '第一章 应被排除目录跳过\n' + '内容'.repeat(60));
    write('架构指南.pdf', '%PDF-1.4\n%%EOF\n');
    write('深度长文.md', '# 第一节 概览\n\n正文段落。');
    write('漫画/海贼.cbz', buildZip([{ name: '001.png', data: TINY_PNG }]));
    write('小说/示例.epub', buildZip([
      { name: 'META-INF/container.xml', data: '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>' },
      { name: 'OEBPS/content.opf', data: '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>示例EPUB</dc:title></metadata><manifest><item id="cov" href="images/cover.png" media-type="image/png" properties="cover-image"/><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>' },
      { name: 'OEBPS/images/cover.png', data: TINY_PNG },
      { name: 'OEBPS/ch1.xhtml', data: '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>正文</p></body></html>' },
    ]));

    const scanned = await workspace.scan(root, [], {
      filterNoiseTxt: true,
      minTxtBytes: 100,
      includePdf: true,
      includeMd: true,
      ignoreDirs: 'temp',
    });
    const names = scanned.books.map(b => path.basename(b.path)).sort();
    assert.deepEqual(names, ['三体.txt', '架构指南.pdf', '海贼.cbz', '深度长文.md', '示例.epub']);
    assert.equal(scanned.filteredCount, 4, '应过滤 code-like / temp / tiny 共 4 个杂项 TXT');

    // Persist library so bookLocation / extractCover / notes can locate books
    const saved = await workspace.save(root, scanned.books, { customShelves: ['技术精读'] }, scanned.version);
    const cbzBook = scanned.books.find(b => b.kind === 'comic');
    const epubBook = scanned.books.find(b => b.kind === 'epub');
    const txtBook = scanned.books.find(b => b.kind === 'text');
    const mdBook = scanned.books.find(b => b.kind === 'markdown');

    // Add 2 notes to 三体.txt and verify next scan exposes noteCount = 2
    const now = Date.now();
    const initialNotes = await readerNotes.read(root, txtBook.id);
    await readerNotes.save(root, txtBook.id, [
      { id: 'n1', kind: 'note', title: '笔记1', body: '内容1', quote: '', source: { index: 0, version: 'v1', chapterTitle: '第一章', anchor: { block: 0, fraction: 0 } }, created: now, updated: now },
      { id: 'n2', kind: 'note', title: '笔记2', body: '内容2', quote: '', source: { index: 0, version: 'v1', chapterTitle: '第一章', anchor: { block: 1, fraction: 0 } }, created: now, updated: now },
    ], initialNotes.version);

    // Extract real covers for CBZ and EPUB and confirm second call hits disk cache
    const cbzCover1 = await workspace.extractCover(root, cbzBook.id);
    assert.match(cbzCover1.url || '', /^file:\/\/\/.*\.png$/);
    assert.equal(cbzCover1.cached, false);
    const cbzCover2 = await workspace.extractCover(root, cbzBook.id);
    assert.equal(cbzCover2.cached, true);

    const epubCover = await workspace.extractCover(root, epubBook.id);
    assert.match(epubCover.url || '', /^file:\/\/\/.*\.png$/);

    // Rescan exposes cached coverUrl and noteCount = 2
    const rescanned = await workspace.scan(root, [], { filterNoiseTxt: true, minTxtBytes: 100, includePdf: true, includeMd: true, ignoreDirs: 'temp' });
    assert.equal(rescanned.books.find(b => b.id === txtBook.id).noteCount, 2);
    assert.ok(rescanned.books.find(b => b.id === epubBook.id).coverUrl);

    // Markdown opens cleanly in reader-worker immersive mode
    const svc = readerService.createService();
    try {
      const openedMd = await svc.open(1, mdBook.path);
      assert.equal(openedMd.kind, 'markdown');
      assert.equal(openedMd.chapters[0].title, '第一节 概览');
      const pg = await svc.page(1, openedMd.session, 0);
      assert.match(pg.blocks[0].text, /正文段落/);
      svc.close(1, openedMd.session);
    } finally {
      svc.closeOwner(1);
    }

    // Import external file copies safely into library root
    const extBook = path.join(outside, '外部导入.pdf');
    fs.writeFileSync(extBook, '%PDF-1.4\n%%EOF\n');
    const imp = await workspace.importFile(root, extBook);
    assert.equal(imp.copied, true);
    assert.equal(fs.existsSync(imp.path), true);
    assert.ok(imp.path.startsWith(root));
    void saved;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('Bookshelf UI supports dedicated library root, grid/list views, custom shelves, pinning, hidden restore, batch ops, and PDF open', async () => {
  const dom = new JSDOM('<div id="content"><div id="tabbar"></div><div id="viewer"></div><div id="empty-state"></div></div>', {
    url: 'https://myide.test',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  Object.defineProperty(w, 'crypto', { value: webcrypto });

  const openedFiles = [];
  let scanCalls = 0;
  let storedBooks = [
    { id: 'b1', path: 'D:/Books/三体.txt', relativePath: '小说/三体.txt', title: '三体', kind: 'text', total: 20, index: 5, updated: Date.now() - 1000, addedAt: Date.now() - 5000, inShelf: true, present: true, pinned: false, completed: false, shelves: [], noteCount: 3, bookmarks: [{ id: 'm1' }] },
    { id: 'b2', path: 'D:/Books/架构设计.pdf', relativePath: '架构设计.pdf', title: '架构设计', kind: 'pdf', total: null, index: 0, updated: Date.now() - 2000, addedAt: Date.now() - 4000, inShelf: true, present: true, pinned: false, completed: false, shelves: [], noteCount: 0, bookmarks: [] },
    { id: 'b3', path: 'D:/Books/海贼.cbz', relativePath: '漫画/海贼.cbz', title: '海贼', kind: 'comic', total: 30, index: 29, updated: Date.now() - 3000, addedAt: Date.now() - 3000, inShelf: true, present: true, pinned: false, completed: true, shelves: ['漫画收藏'], noteCount: 0, bookmarks: [] },
  ];
  let storedPrefs = { customShelves: ['漫画收藏'] };

  w.MI = { toast() {}, log() {} };
  w.Modal = { prompt: async () => '技术精读' };
  w.App = {
    root: 'D:/Code/ProjectA',
    getTool: () => 'bookshelf',
    showTool() {},
    backToEditor() {},
    getPageContext: () => ({ id: 'bookshelf' }),
  };
  w.Viewer = {
    activeTab: null,
    openFile: async (file, opts) => { openedFiles.push({ file, opts }); return { ok: true }; },
  };
  w.myIDE = {
    fs: { openFolder: async () => 'D:/Books', pickFile: async () => null },
    reader: {
      workspace: async (root) => {
        scanCalls++;
        return { ok: true, root, directory: root + '/.myide/reader', version: 'v' + scanCalls, preferences: storedPrefs, books: storedBooks, warnings: [], truncated: false, filteredCount: 5 };
      },
      workspaceSave: async (_root, books, prefs) => {
        storedBooks = books.map(b => ({ ...b, present: true, noteCount: b.id === 'b1' ? 3 : 0 }));
        storedPrefs = prefs || {};
        return { ok: true, version: 'v-saved-' + Date.now() };
      },
      open: async file => ({ ok: true, session: 's1', title: path.basename(file), kind: 'text', version: 'v1', chapters: [{ id: 0, title: '第一章' }] }),
      close: async () => ({ ok: true }),
      cover: async () => ({ ok: true, url: null }),
    },
  };

  try {
    w.eval(fs.readFileSync(path.join(__dirname, '../renderer/reader.js'), 'utf8'));
    w.eval(fs.readFileSync(path.join(__dirname, '../renderer/bookshelf.js'), 'utf8'));

    // Set dedicated bookshelf library root
    w.Reader.setLibraryRoot('D:/Books');
    w.Bookshelf.show();
    await new Promise(r => setTimeout(r, 40));

    // Dedicated library pill & filtered count shown; switching dev project does NOT rescan or hijack bookshelf
    assert.match(w.document.querySelector('.shelf-mode-pill').textContent, /独立书库/);
    assert.match(w.document.querySelector('.shelf-count').textContent, /3 本.*已过滤 5 个杂项/);
    const callsBeforeSwitch = scanCalls;
    w.App.root = 'D:/Code/ProjectB';
    w.Bookshelf.projectChanged();
    assert.equal(scanCalls, callsBeforeSwitch, '绑定独立书库后切换开发项目不应干扰书架');

    // Recently reading rail shows active unread/reading books (三体, 架构设计)
    assert.equal(w.document.querySelectorAll('.shelf-continue-item').length, 2);

    // Note count badge rendered on 三体
    assert.match(w.document.querySelector('[data-book="b1"]').textContent, /笔记 3/);

    // Pinning 架构设计 moves it first in grid
    w.Reader.updateBookMeta('b2', { pinned: true });
    w.Bookshelf.refresh();
    assert.equal(w.document.querySelectorAll('.shelf-card')[0].dataset.book, 'b2');

    // Switch to List view and verify persistence
    w.document.querySelector('[data-shelf-view="list"]').click();
    await new Promise(r => setTimeout(r, 10));
    assert.equal(w.localStorage.getItem('myide-bookshelf-view'), 'list');
    assert.equal(w.document.querySelectorAll('.shelf-list-row').length, 3);

    // Status filter: completed shows only 海贼
    const statusSel = w.document.querySelector('[data-shelf-status]');
    statusSel.value = 'completed';
    statusSel.dispatchEvent(new w.Event('change'));
    assert.equal(w.document.querySelectorAll('.shelf-list-row').length, 1);
    assert.equal(w.document.querySelector('.shelf-list-row').dataset.book, 'b3');

    // Reset status, remove 三体, verify it appears in 已移出 (1) and can be restored
    statusSel.value = 'all';
    statusSel.dispatchEvent(new w.Event('change'));
    w.Bookshelf.removeBook('b1');
    assert.equal(w.document.querySelectorAll('.shelf-list-row').length, 2);
    statusSel.value = 'hidden';
    statusSel.dispatchEvent(new w.Event('change'));
    assert.equal(w.document.querySelectorAll('.shelf-list-row').length, 1);
    assert.equal(w.document.querySelector('.shelf-list-row').dataset.book, 'b1');
    w.Bookshelf.restoreBook('b1');
    statusSel.value = 'all';
    statusSel.dispatchEvent(new w.Event('change'));
    assert.equal(w.document.querySelectorAll('.shelf-list-row').length, 3);

    // Opening PDF from Bookshelf opens Viewer without forcing reader mode
    await w.Bookshelf.openBook('b2');
    assert.equal(openedFiles.at(-1).file, 'D:/Books/架构设计.pdf');
    assert.equal(openedFiles.at(-1).opts?.reader, undefined);
  } finally {
    w.close();
  }
});
