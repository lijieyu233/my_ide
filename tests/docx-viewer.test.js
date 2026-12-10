const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const pluginSrc = fs.readFileSync(path.join(__dirname, '../renderer/plugin-loader.js'), 'utf8');
const idx = pluginSrc.indexOf('// ---------- Office 预览（docx / xlsx / pptx，只读）----------');
const end = pluginSrc.indexOf('// Excel（.xlsx）');
const docxSrc = pluginSrc.slice(idx, end);

(async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="viewer"></div></body></html>', {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url: 'http://docx-viewer.test',
  });
  const w = dom.window;
  const doc = w.document;
  const lightboxCalls = [];
  const renderers = {};

  w.myIDE = { fs: { readBuffer: async () => ({ buffer: new Uint8Array([80, 75, 3, 4]).buffer }) } };
  w.MI = {
    registerRenderer(exts, fn) { for (const e of exts) renderers[e] = fn; },
    perf: async (_k, fn) => fn(),
    logErr(_k, e) { throw e; },
    showImgLightbox(src, alt) { lightboxCalls.push({ src, alt }); },
  };
  w.docxPreview = {
    async renderAsync(_buf, body) {
      body.innerHTML = `
        <div class="docx-wrapper">
          <section class="docx" style="width: 794px; min-height: 1122px;">
            <article>
              <p class="docx_1"><span style="color: rgb(0, 0, 0); font-size: 22px; font-weight: 700;">1. 系统架构拓扑图</span></p>
              <table style="width: auto;"><tr><td style="background-color: rgb(240, 244, 255); padding: 3px 6px;"><p><span style="color: rgb(0, 0, 0);">文件说明内容</span></p></td></tr></table>
              <p class="docx_2"><span style="color: rgb(37, 99, 235); font-size: 17px; font-weight: 600;">1.1 核心能力</span></p>
              <p><img src="data:image/png;base64,iVBORw0KGgo=" alt="架构图"></p>
            </article>
          </section>
        </div>`;
    },
  };

  try {
    w.eval(docxSrc);
    const wrap = renderers.docx({ path: 'C:/doc.docx', name: '架构图册.docx' });
    doc.getElementById('viewer').appendChild(wrap);
    Object.defineProperty(wrap, 'clientWidth', { configurable: true, value: 960 });
    const res = await wrap.previewReady;
    assert.equal(res.ok, true);

    // 1) 缺失页边距补齐、提示框边框与深色适配打标
    const sec = wrap.querySelector('section.docx');
    assert(sec.classList.contains('docx-default-margins'), '缺失页边距的 section 应自动补齐默认 A4 边距');
    const callout = wrap.querySelector('table.docx-callout-box');
    assert(callout, '无边框浅底单格提示框应补齐 docx-callout-box');
    assert(callout.querySelector('td.docx-callout-pad[data-docx-tinted="1"]'), '提示框单元格应补齐舒适内边距并打标');
    assert(wrap.querySelector('[data-docx-dark-ink="1"]'), '纯黑文字应打标供深色模式反白');
    const blueSpan = wrap.querySelector('.docx_2 span');
    assert.equal(blueSpan.getAttribute('data-docx-dark-ink'), null, '彩色强调文字不应被误标为黑字');

    // 2) 图片点击打开灯箱
    const img = wrap.querySelector('img.docx-img');
    assert(img, '内嵌图片应挂载 docx-img');
    img.click();
    assert.equal(lightboxCalls.length, 1);
    assert.equal(lightboxCalls[0].alt, '架构图');

    // 3) 缩放控制：放大 / 缩小 / 重置 / 适应宽度 / Ctrl+滚轮 / 键盘快捷键 + 持久化
    const zoomVal = wrap.querySelector('.docx-zoom-val');
    const body = wrap.querySelector('.docx-body');
    assert.equal(zoomVal.textContent, '100%');
    wrap.querySelector('.docx-zoom-in').click();
    assert.equal(zoomVal.textContent, '110%');
    assert.equal(body.style.zoom, '1.1');
    assert.equal(JSON.parse(w.localStorage.getItem('myide-docx-zoom')).scale, 1.1);

    wrap.dispatchEvent(new w.WheelEvent('wheel', { deltaY: -100, ctrlKey: true, cancelable: true }));
    assert.equal(zoomVal.textContent, '120%');

    wrap.dispatchEvent(new w.KeyboardEvent('keydown', { key: '-', ctrlKey: true, cancelable: true }));
    assert.equal(zoomVal.textContent, '110%');

    wrap.querySelector('.docx-zoom-val').click();
    assert.equal(zoomVal.textContent, '100%');

    wrap.querySelector('.docx-fit-btn').click();
    assert.equal(wrap.querySelector('.docx-fit-btn').getAttribute('aria-pressed'), 'true');
    assert.equal(JSON.parse(w.localStorage.getItem('myide-docx-zoom')).mode, 'fit');

    // 4) 纸张 / 深色阅读底色切换 + 持久化
    assert.equal(wrap.dataset.docxTheme, 'paper');
    wrap.querySelector('.docx-theme-btn').click();
    assert.equal(wrap.dataset.docxTheme, 'dark');
    assert.equal(w.localStorage.getItem('myide-docx-theme'), 'dark');

    // 5) 文档目录浮层提取与点击关闭
    const tocBtn = wrap.querySelector('.docx-toc-btn');
    assert(tocBtn, '含标题的文档应显示目录入口');
    tocBtn.click();
    const items = [...wrap.querySelectorAll('.docx-toc-item')];
    assert.equal(items.length, 2);
    assert.equal(items[0].textContent, '1. 系统架构拓扑图');
    items[0].click();
    assert.equal(wrap.querySelector('.docx-toc-pop'), null, '点击目录跳转后应关闭浮层');

    console.log('docx 查看器增强测试：全部 5 组通过');
  } finally {
    w.close();
  }
})().catch(e => {
  console.error(e);
  process.exit(1);
});
