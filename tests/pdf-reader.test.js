// tests/pdf-reader.test.js —— 自研 PDF.js 四层阅读器、原生目录、高亮/图摘校验与 AI 伴读测试
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const notesBackend = require('../src/main/reader/reader-notes');

const readRenderer = (f) => fs.readFileSync(path.join(__dirname, '../renderer', f), 'utf8');
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
let passed = 0;

function createPdfFixture() {
  const dom = new JSDOM('<!doctype html><html><body class="theme-codex"><div id="host"></div><div id="outline"></div></body></html>', {
    url: 'https://pdfreader.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;

  // JSDOM Canvas 2D mock
  w.HTMLCanvasElement.prototype.getContext = function () {
    return {
      setTransform() {},
      fillStyle: '#fff',
      fillRect() {},
      drawImage() {},
      getImageData: (_x, _y, width, height) => ({ data: new Uint8ClampedArray(width * height * 4).fill(255) }),
    };
  };
  w.HTMLCanvasElement.prototype.toDataURL = () =>
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2m8AAAAASUVORK5CYII=';

  // IntersectionObserver mock: 立即触发可视
  w.IntersectionObserver = class {
    constructor(cb) { this.cb = cb; }
    observe(el) {
      const idx = Number(el.dataset.page);
      if (idx <= 1) setTimeout(() => this.cb([{ isIntersecting: true, target: el }]), 0);
    }
    unobserve() {}
    disconnect() {}
  };

  const savedNotes = [];
  let notesVer = 'v1';
  const progressCalls = [];
  const outlineCalls = [];
  const aiCalls = [];

  const pageTexts = [
    [{ str: '第一章 自注意力机制', transform: [14, 0, 0, 14, 40, 720], width: 160, hasEOL: true },
     { str: 'Self-Attention 打破 RNN 串行瓶颈。', transform: [12, 0, 0, 12, 40, 690], width: 220, hasEOL: true }],
    [{ str: '第二章 缩放点积公式', transform: [14, 0, 0, 14, 40, 720], width: 160, hasEOL: true },
     { str: '除以根号 dk 防止 Softmax 梯度消失。', transform: [12, 0, 0, 12, 40, 690], width: 240, hasEOL: true }],
    [{ str: '第三章 多头注意力', transform: [14, 0, 0, 14, 40, 720], width: 140, hasEOL: true },
     { str: 'Multi-Head 并行捕捉不同语义子空间。', transform: [12, 0, 0, 12, 40, 690], width: 240, hasEOL: true }],
  ];

  w.pdfjsLib = {
    GlobalWorkerOptions: { workerSrc: '' },
    Util: {
      transform: (a, b) => [b[0], b[1], b[2], b[3], b[4], 792 - b[5]],
    },
    getDocument() {
      return {
        promise: Promise.resolve({
          numPages: 3,
          async getPage(num) {
            return {
              getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale, scale, transform: [scale, 0, 0, -scale, 0, 800 * scale] }),
              render: () => ({ promise: Promise.resolve(), cancel() {} }),
              getTextContent: async () => ({ items: pageTexts[num - 1] || [] }),
            };
          },
          async getOutline() {
            return [
              {
                title: '第一章 自注意力机制',
                dest: [0],
                items: [{ title: '1.1 缩放点积公式', dest: [1], items: [] }],
              },
              { title: '第三章 多头注意力', dest: 'dest-ch3', items: [] },
            ];
          },
          async getDestination(name) {
            return name === 'dest-ch3' ? [{ ref: 3 }] : null;
          },
          async getPageIndex(ref) {
            return ref?.ref === 3 ? 2 : 0;
          },
          destroy() {},
        }),
      };
    },
  };

  w.MI = { toast() {} };
  w.AiPanel = {
    askWithReaderContext(payload) {
      aiCalls.push(payload);
      return true;
    },
  };
  w.myIDE = {
    reader: {
      notesRead: async () => ({ ok: true, notes: JSON.parse(JSON.stringify(savedNotes)), version: notesVer }),
      notesSave: async (_root, _book, notes) => {
        const clean = notesBackend.validate(notes);
        savedNotes.splice(0, savedNotes.length, ...clean);
        notesVer = 'v' + (Number(notesVer.slice(1)) + 1);
        return { ok: true, version: notesVer };
      },
    },
  };
  w.Reader = {
    getPdfState: () => ({ bookId: 'book-pdf-1', root: 'D:\\books', index: 0, total: 3, bookmarks: [], version: 'pdf-v1' }),
    consumePendingPdfPage: () => null,
    syncPdfProgress: (p, idx, total) => progressCalls.push({ p, idx, total }),
    setPdfOutline: (p, items) => outlineCalls.push({ p, items }),
    addPdfBookmark: () => [],
    notesContext: () => ({ root: 'D:\\books', book: 'book-pdf-1', index: 0, chapterTitle: '第 1 页', version: 'pdf-v1', anchor: { block: 0, fraction: 0 } }),
    invalidateAllNotesCache() {},
  };

  w.eval(readRenderer('pdf-reader.js'));
  const shell = w.PdfReader.mount({ path: 'D:\\books\\transformer.pdf', buffer: Buffer.from('%PDF-1.7\n') });
  d.getElementById('host').appendChild(shell);
  return { w, d, shell, savedNotes, progressCalls, outlineCalls, aiCalls, close: () => { shell.previewDispose?.(); w.close(); } };
}

async function runTest(name, fn) {
  const f = createPdfFixture();
  try {
    await fn(f);
    passed++;
    console.log('PASS ' + name);
  } finally {
    f.close();
  }
}

(async () => {
  // 1. 后端 ReaderNotes 校验测试（color / rects / areaImage）
  const fakePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2m8AAAAASUVORK5CYII=';
  const validNotes = notesBackend.validate([
    {
      id: 'hl-1',
      kind: 'excerpt',
      color: 'green',
      title: '第 2 页摘录',
      body: '重要推导',
      quote: '除以根号 dk 防止 Softmax 梯度消失。',
      source: {
        index: 1,
        version: 'pdf-v1',
        chapterTitle: '第 2 页',
        anchor: { block: 0, fraction: 0.25 },
        rects: [{ x: 0.1, y: 0.25, w: 0.5, h: 0.04 }],
      },
      created: 1000,
      updated: 1000,
    },
    {
      id: 'area-1',
      kind: 'note',
      color: 'blue',
      title: '第 2 页图摘',
      body: '核心公式截图',
      quote: '',
      source: {
        index: 1,
        version: 'pdf-v1',
        chapterTitle: '第 2 页',
        anchor: { block: 0, fraction: 0.4 },
        rects: [{ x: 0.15, y: 0.4, w: 0.7, h: 0.2 }],
        areaImage: fakePng,
      },
      created: 1001,
      updated: 1001,
    },
  ]);
  assert.equal(validNotes[0].color, 'green');
  assert.equal(validNotes[0].source.rects.length, 1);
  assert.equal(validNotes[1].source.areaImage, fakePng);
  assert.throws(() => notesBackend.validate([{
    id: 'bad-1', kind: 'note', color: 'purple', title: '', body: 'x', quote: '',
    source: { index: 0, version: 'v1', chapterTitle: 'P1', anchor: { block: 0, fraction: 0 } },
    created: 1, updated: 1,
  }]), /高亮颜色无效/);
  assert.throws(() => notesBackend.validate([{
    id: 'bad-2', kind: 'note', title: '', body: 'x', quote: '',
    source: { index: 0, version: 'v1', chapterTitle: 'P1', anchor: { block: 0, fraction: 0 }, rects: [{ x: 1.5, y: 0, w: 0.2, h: 0.2 }] },
    created: 1, updated: 1,
  }]), /高亮坐标超出范围/);
  passed++;
  console.log('PASS ReaderNotes 后端支持多色高亮坐标 rects 与图摘 areaImage 且拦截非法值');

  await runTest('PDF.js 虚拟滚动、原生目录树提取、透明文字层与页面文本提取', async ({ shell, outlineCalls, progressCalls }) => {
    await tick(60);
    assert.equal(shell.__pdfApi.getTotalPages(), 3);
    assert.equal(shell.querySelectorAll('.pdf-page-slot').length, 3);
    assert(shell.querySelector('.pdf-page-slot[data-page="0"] .pdf-text-layer span'), '透明文字层渲染成功');
    assert.equal(outlineCalls.length, 1, '自动解析并上报原生 PDF 目录树');
    assert.equal(outlineCalls[0].items[0].title, '第一章 自注意力机制');
    assert.equal(outlineCalls[0].items[0].items[0].pageIndex, 1);
    assert.equal(outlineCalls[0].items[1].pageIndex, 2, '具名 destination 解析到正确页码');
    const txt = await shell.__pdfApi.getPageText(1);
    assert(txt.includes('Softmax'), '可直接提取任意页纯文本供 AI / 搜索使用');
    assert(progressCalls.some((c) => c.total === 3), '同步真实总页数到书架进度');
  });

  await runTest('双页模式、裁白边、护眼主题切换、框选模式与全文搜索定位', async ({ shell }) => {
    await tick(60);
    const spreadBtn = [...shell.querySelectorAll('.pdf-btn')].find((b) => b.textContent === '双页');
    const cropBtn = [...shell.querySelectorAll('.pdf-btn')].find((b) => b.textContent === '裁白边');
    const themeBtn = [...shell.querySelectorAll('.pdf-btn')].find((b) => b.textContent.startsWith('主题:'));
    const boxBtn = [...shell.querySelectorAll('.pdf-btn')].find((b) => b.textContent === '框选');

    spreadBtn.click();
    assert(shell.querySelector('.pdf-pages').classList.contains('is-spread'), '切换双页对照模式');
    cropBtn.click();
    assert.equal(cropBtn.getAttribute('aria-pressed'), 'true', '开启自动裁白边');
    themeBtn.click();
    assert.equal(shell.dataset.pdfTheme, 'paper', '切到纸感护眼主题');
    themeBtn.click();
    assert.equal(shell.dataset.pdfTheme, 'dark', '切到深色反色主题');
    boxBtn.click();
    assert(shell.classList.contains('is-box-mode'), '进入框选公式/图表模式');

    await shell.__pdfApi.search('Multi-Head');
    await tick(30);
    assert.equal(shell.__pdfApi.getCurrentPage(), 2, '全文搜索自动跳至匹配页');
    assert.equal(shell.querySelector('.pdf-search-count').textContent, '1/1');
  });

  await runTest('PDF 页内笔记保存、坐标高亮层渲染与 AI 伴读上下文注入', async ({ shell, savedNotes, aiCalls }) => {
    await tick(60);
    // 打开批注抽屉并保存笔记
    const noteBtn = [...shell.querySelectorAll('.pdf-btn')].find((b) => b.textContent === '批注');
    noteBtn.click();
    await tick(30);
    const ta = shell.querySelector('.pdf-note-compose textarea');
    ta.value = '这一页讲清了注意力缩放动机';
    shell.querySelector('.pdf-note-save').click();
    await tick(40);
    assert.equal(savedNotes.length, 1);
    assert.equal(savedNotes[0].body, '这一页讲清了注意力缩放动机');

    // 触发 AI 伴读：携带提取的当前页正文发给右侧 AI
    const explainBtn = [...shell.querySelectorAll('.pdf-ai-pop button')].find((b) => b.textContent.includes('精讲当前页'));
    explainBtn.click();
    await tick(30);
    assert.equal(aiCalls.length, 1);
    assert(aiCalls[0].excerpt.includes('Self-Attention'), 'AI 伴读自动附带 PDF 当前页提取正文');
  });

  {
    const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>', {
      url: 'https://pdfreader.test/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    w.HTMLCanvasElement.prototype.getContext = () => ({ setTransform() {}, fillStyle: '#fff', fillRect() {}, drawImage() {} });
    w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
    const docArgs = [];
    const rangeReads = [];
    const received = [];

    class MockRangeTransport {
      constructor(length, initialData) {
        this.length = length;
        this.initialData = initialData;
      }
      onDataRange(begin, chunk) {
        received.push({ begin, len: chunk.byteLength });
      }
      abort() {}
    }

    w.pdfjsLib = {
      GlobalWorkerOptions: { workerSrc: '' },
      PDFDataRangeTransport: MockRangeTransport,
      getDocument(params) {
        docArgs.push(params);
        if (params.range) params.range.requestDataRange(0, 65536);
        return {
          promise: Promise.resolve({
            numPages: 1200,
            async getPage() {
              return {
                getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale, scale, transform: [scale, 0, 0, -scale, 0, 800 * scale] }),
                render: () => ({ promise: Promise.resolve(), cancel() {} }),
                getTextContent: async () => ({ items: [] }),
              };
            },
            async getOutline() { return []; },
            destroy() {},
          }),
          destroy() {},
        };
      },
    };
    w.myIDE = {
      fs: {
        fileSize: async () => ({ ok: true, size: 94162124 }), // 89.8 MB
        readBuffer: async () => { throw new Error('大文件不得调用整文件 readBuffer'); },
        readRange: async (_p, offset, length) => {
          rangeReads.push({ offset, length });
          return { buffer: new Uint8Array(length).buffer, size: 94162124, bytesRead: length };
        },
      },
    };
    w.eval(readRenderer('pdf-reader.js'));
    const shell = w.PdfReader.mount({ path: 'D:/books/big_90mb.pdf' });
    w.document.getElementById('host').appendChild(shell);
    await tick(60);
    assert.equal(docArgs.length, 1);
    assert(docArgs[0].range instanceof MockRangeTransport, '超过 16MB 的 PDF 自动切换 PDFDataRangeTransport 按需分片加载');
    assert.equal(docArgs[0].length, 94162124);
    assert.equal(docArgs[0].disableAutoFetch, true);
    assert.equal(docArgs[0].disableStream, true);
    assert.deepEqual(rangeReads, [{ offset: 0, length: 65536 }]);
    assert.deepEqual(received, [{ begin: 0, len: 65536 }]);
    assert.equal(shell.__pdfApi.getTotalPages(), 1200);
    shell.previewDispose();
    dom.window.close();
    passed++;
    console.log('PASS 大体积 PDF（89.8MB）自动走 fs:readRange 按需分片加载且不触发 50MB 上限');
  }

  console.log('PDF 阅读器 ' + passed + ' 通过 / 0 失败');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
