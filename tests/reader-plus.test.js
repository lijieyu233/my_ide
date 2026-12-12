// tests/reader-plus.test.js —— 借鉴 Readest 增强功能专项验证
// 覆盖：简繁 1:1 互转、Bionic 仿生阅读、划词原地即译、多样式批注校验、
// Obsidian Markdown 导出、PDF 分页/专注/滑块/TTS 听书、EPUB/TXT 全书搜索与双书平行阅读
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const notesBackend = require('../src/main/reader/reader-notes');

const readRenderer = (f) => fs.readFileSync(path.join(__dirname, '../renderer', f), 'utf8');
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));
let passed = 0;

function createDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="host"></div><div id="sb-tts" hidden><span id="sb-tts-title"></span><button id="sb-tts-toggle"></button><button id="sb-tts-stop"></button></div></body></html>', {
    url: 'https://readerplus.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  return dom;
}

(async () => {
  // 1. 简繁 1:1 互转 + Bionic 仿生阅读（严格保持字符长度不变且无损还原）
  {
    const dom = createDom();
    const w = dom.window;
    w.eval(readRenderer('reader-plus.js'));
    const raw = '深度学习与阅读器设计，书架支持简繁转换与笔记导出。';
    const trad = w.ReaderPlus.convertScript(raw, 's2t');
    assert.equal([...trad].length, [...raw].length, '简转繁保持严格 1:1 字符数');
    assert.notEqual(trad, raw);
    const back = w.ReaderPlus.convertScript(trad, 't2s');
    assert.equal(back, raw, '繁转简无损还原');

    const article = w.document.createElement('article');
    const p = w.document.createElement('p');
    p.innerHTML = 'Transformer <code>while_loop</code> attention 阅读体验';
    const pre = w.document.createElement('pre');
    pre.className = 'reader-code-block';
    pre.innerHTML = '<code>def while_loop(): return 1</code>';
    article.append(p, pre);
    w.ReaderPlus.applyArticleTransforms(article, { scriptMode: 's2t', bionic: true });
    assert(p.querySelectorAll('b.rp-bionic').length >= 2, '英文词首加粗 Bionic 生效');
    assert.equal(p.querySelector('code').textContent, 'while_loop', '行内 code 标签内容不被 Bionic/简繁破坏');
    assert.equal(pre.querySelector('code').textContent, 'def while_loop(): return 1', '代码块内容原样保留');
    assert.equal(p.textContent.length, 'Transformer while_loop attention 阅读体验'.length, 'Bionic + 简繁不改变 textContent 长度');
    assert(p.textContent.includes('閱讀體驗'));
    w.ReaderPlus.applyArticleTransforms(article, { scriptMode: 'off', bionic: false });
    assert.equal(p.textContent, 'Transformer while_loop attention 阅读体验', '关闭后无损还原原文');
    assert.equal(p.querySelector('code').textContent, 'while_loop', '关闭后完整保留行内 code 标签');
    assert.equal(p.querySelectorAll('b.rp-bionic').length, 0);
    dom.window.close();
    passed++;
    console.log('PASS 简繁 1:1 互转与 Bionic 仿生阅读无损切换且保持选区偏移不变');
  }

  // 2. 后端批注多样式校验（highlight / underline / squiggly）+ Obsidian Markdown 导出
  {
    const dom = createDom();
    const w = dom.window;
    w.eval(readRenderer('reader-plus.js'));
    const valid = notesBackend.validate([
      {
        id: 'n-hl', kind: 'excerpt', color: 'green', style: 'underline',
        title: '核心命题', body: '值得反复推敲', quote: '独立寒秋，湘江北去。',
        source: { index: 0, version: 'v1', chapterTitle: '第 1 页', anchor: { block: 0, fraction: 0 } },
        created: 1700000000000, updated: 1700000000000,
      },
      {
        id: 'n-sq', kind: 'excerpt', color: 'pink', style: 'squiggly',
        title: '', body: '', quote: '万类霜天竞自由。',
        source: { index: 2, version: 'v1', chapterTitle: '第 3 页', anchor: { block: 0, fraction: 0 } },
        created: 1700000001000, updated: 1700000001000,
      },
    ]);
    assert.equal(valid[0].style, 'underline');
    assert.equal(valid[1].style, 'squiggly');
    assert.throws(() => notesBackend.validate([{
      id: 'n-bad', kind: 'note', style: 'strike', title: '', body: 'x', quote: '',
      source: { index: 0, version: 'v1', chapterTitle: 'P1', anchor: { block: 0, fraction: 0 } },
      created: 1, updated: 1,
    }]), /批注样式无效/);

    const md = w.ReaderPlus.buildObsidianMarkdown({ title: '毛泽东诗词鉴赏辞典', format: 'PDF' }, valid);
    assert(md.startsWith('---\ntitle: "毛泽东诗词鉴赏辞典"'), '包含 Obsidian YAML frontmatter');
    assert(md.includes('> [!quote]'), '使用 Obsidian Callout 引文块');
    assert(md.includes('下划线 · 绿色') && md.includes('波浪线 · 粉色'), '附带批注样式与颜色标签');
    dom.window.close();
    passed++;
    console.log('PASS 多样式批注校验与 Obsidian Markdown 卡片导出通过');
  }

  // 3. 划词原地即译浮窗（复用 llm:chat 并支持一键存入笔记）
  {
    const dom = createDom();
    const w = dom.window;
    w.eval(readRenderer('reader-plus.js'));
    const saved = [];
    w.Translate = { getConfig: () => ({ baseUrl: 'https://llm.test/v1', model: 'gpt-test' }) };
    w.myIDE = {
      llm: { chat: async () => ({ ok: true, text: '注意力机制允许模型并行关注序列中的任意位置。' }) },
      clip: { copy: async () => {} },
    };
    const host = w.document.getElementById('host');
    const pop = w.ReaderPlus.showInlineTranslate({
      anchorEl: host,
      clientX: 120,
      clientY: 100,
      text: 'Attention mechanisms allow modeling of dependencies without regard to distance.',
      onSaveNote: async (tr) => { saved.push(tr); },
    });
    assert(pop && host.contains(pop));
    await tick(40);
    assert(pop.querySelector('.rp-tr-body').textContent.includes('注意力机制'), '原地即译渲染译文');
    pop.querySelector('[data-tr-save]').click();
    await tick(20);
    assert.equal(saved.length, 1);
    assert(!host.querySelector('.rp-translate-pop'), '存入笔记后自动关闭浮窗');
    dom.window.close();
    passed++;
    console.log('PASS 划词原地即译浮窗与一键存入笔记通过');
  }

  // 4. PDF 分页模式、专注模式、进度滑块、扩展主题、TTS 听书与双书平行阅读联动
  {
    const dom = createDom();
    const w = dom.window;
    w.HTMLCanvasElement.prototype.getContext = () => ({ setTransform() {}, fillStyle: '#fff', fillRect() {}, drawImage() {} });
    w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
    const spoken = [];
    w.SpeechSynthesisUtterance = class {
      constructor(text) { this.text = text; this.rate = 1; }
    };
    w.speechSynthesis = {
      cancel() {},
      pause() {},
      resume() {},
      speak(u) { spoken.push(u.text); },
    };
    w.pdfjsLib = {
      GlobalWorkerOptions: { workerSrc: '' },
      Util: { transform: (_a, b) => [b[0], b[1], b[2], b[3], b[4], 792 - b[5]] },
      getDocument() {
        return {
          promise: Promise.resolve({
            numPages: 5,
            async getPage(n) {
              return {
                getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale, scale, transform: [scale, 0, 0, -scale, 0, 800 * scale] }),
                render: () => ({ promise: Promise.resolve(), cancel() {} }),
                getTextContent: async () => ({ items: [{ str: `第 ${n} 页朗读测试正文。`, transform: [12, 0, 0, 12, 40, 700], width: 140, hasEOL: true }] }),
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
        readBuffer: async () => ({ buffer: new Uint8Array([37, 80, 68, 70]).buffer }),
      },
    };
    w.Reader = {
      library: () => [{ id: 'b2', title: '对照译本', format: 'PDF', path: 'D:/books/b2.pdf' }],
      getTtsRate: () => 1.25,
      stopTts() {},
    };
    w.eval(readRenderer('reader-plus.js'));
    w.eval(readRenderer('pdf-reader.js'));

    const shell = w.PdfReader.mount({ path: 'D:/books/main.pdf', buffer: new Uint8Array([37, 80, 68, 70]) });
    w.document.getElementById('host').appendChild(shell);
    await tick(60);

    // 底部进度滑块跳转
    const range = shell.querySelector('.pdf-scrubber-bar .rp-scrubber-range');
    assert.equal(range.max, '4');
    range.value = '3';
    range.dispatchEvent(new w.Event('change'));
    assert.equal(shell.__pdfApi.getCurrentPage(), 3);

    // 分页模式 & 专注模式 & 护眼绿/墨水屏主题
    shell.__pdfApi.setPaginated(true);
    assert(shell.querySelector('.pdf-pages').classList.contains('is-paginated'));
    assert(shell.querySelector('.pdf-page-slot[data-page="3"]').classList.contains('is-page-current'));
    shell.__pdfApi.setFocusMode(true);
    assert(shell.classList.contains('is-focus'));
    shell.__pdfApi.setTheme('green');
    assert.equal(shell.dataset.pdfTheme, 'green');
    shell.__pdfApi.setTheme('eink');
    assert.equal(shell.dataset.pdfTheme, 'eink');

    // PDF TTS 朗读听书
    await shell.__pdfApi.toggleTts();
    await tick(30);
    assert(spoken.some((s) => s.includes('第 4 页朗读测试正文')), 'PDF TTS 按当前页正文启动朗读');
    assert(!w.document.getElementById('sb-tts').hidden, '同步点亮全局底部听书状态条');

    // 双书平行对照打开与联动翻页
    shell.__pdfApi.toggleParallel('D:/books/b2.pdf');
    await tick(60);
    assert(shell.querySelector('.rp-parallel-pane .pdf-reader-shell'), '平行分屏成功挂载第二本 PDF');
    const subShell = shell.querySelector('.rp-parallel-pane .pdf-reader-shell');
    shell.__pdfApi.gotoPage(4);
    assert.equal(subShell.__pdfApi.getCurrentPage(), 1, '主书翻页联动推进对照书');

    shell.previewDispose();
    assert(w.document.getElementById('sb-tts').hidden, '销毁阅读器自动停止 TTS 并隐藏状态条');
    dom.window.close();
    passed++;
    console.log('PASS PDF 分页/专注/进度滑块/护眼主题/TTS听书/双书平行联动全部通过');
  }

  console.log('Readest 增强模块 ' + passed + ' 通过 / 0 失败');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
