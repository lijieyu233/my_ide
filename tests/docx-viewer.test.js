const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const pluginSrc = fs.readFileSync(path.join(__dirname, '../renderer/plugin-loader.js'), 'utf8');
const outlineSrc = fs.readFileSync(path.join(__dirname, '../renderer/outline.js'), 'utf8');
const idx = pluginSrc.indexOf('// ---------- Office 预览（docx / xlsx / pptx，只读）----------');
const end = pluginSrc.indexOf('// Excel（.xlsx）');
const docxSrc = pluginSrc.slice(idx, end);

(async () => {
  const dom = new JSDOM(
    '<!doctype html><html><body>' +
      '<div id="panel-outline"><div class="panel-title">大纲</div><div id="outline"></div></div>' +
      '<div id="ctx-menu" class="hidden"></div>' +
      '<div id="viewer"></div>' +
    '</body></html>',
    {
      runScripts: 'outside-only',
      pretendToBeVisual: true,
      url: 'http://docx-viewer.test',
    }
  );
  const w = dom.window;
  const doc = w.document;
  const lightboxCalls = [];
  const copied = [];
  const renderers = {};
  const activeTab = { id: 'tab-docx-1', path: 'C:/doc.docx', name: '架构图册.docx', editRevision: 0 };

  w.myIDE = { fs: { readBuffer: async () => ({ buffer: new Uint8Array([80, 75, 3, 4]).buffer }) } };
  w.Viewer = { activeTab, navigateTo() {} };
  w.MI = {
    registerRenderer(exts, fn) { for (const e of exts) renderers[e] = fn; },
    perf: async (_k, fn) => fn(),
    logErr(_k, e) { throw e; },
    showImgLightbox(src, alt) { lightboxCalls.push({ src, alt }); },
    copyText(t) { copied.push(t); },
    toast() {},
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
    w.eval(outlineSrc);
    w.eval(docxSrc);
    const wrap = renderers.docx({ path: activeTab.path, name: activeTab.name });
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

    // 5) 顶栏不再放独立目录弹窗，目录统一接入左侧大纲面板并支持跳转/折叠/复制标题
    assert.equal(wrap.querySelector('.docx-toc-btn'), null, '顶栏不应保留独立目录按钮');
    const olItems = [...doc.querySelectorAll('#outline .outline-item')];
    assert.equal(olItems.length, 2, '左侧大纲应自动呈现 2 个 Word 标题');
    assert.equal(olItems[0].querySelector('.ol-text').textContent, '1. 系统架构拓扑图');
    assert.equal(olItems[1].querySelector('.ol-text').textContent, '1.1 核心能力');
    assert.equal(olItems[0].getAttribute('aria-level'), '1');
    assert.equal(olItems[1].getAttribute('aria-level'), '2');

    let scrolledTo = null;
    wrap.querySelector('.docx_2').scrollIntoView = (opts) => { scrolledTo = opts; };
    olItems[1].click();
    assert(scrolledTo && scrolledTo.block === 'start', '点击左侧大纲项应滚动定位到对应 Word 标题');
    assert(wrap.querySelector('.docx_2').classList.contains('docx-jump-flash'), '跳转目标应有高亮提示');

    // 右键大纲项复制标题
    olItems[0].dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));
    const copyItem = [...doc.querySelectorAll('#ctx-menu .ctx-item')].find(el => el.textContent.includes('复制标题'));
    assert(copyItem, 'docx 大纲右键应提供复制标题');
    copyItem.click();
    assert.deepEqual(copied, ['1. 系统架构拓扑图']);

    console.log('docx 查看器与左侧大纲联动测试：全部 5 组通过');
  } finally {
    w.close();
  }
})().catch(e => {
  console.error(e);
  process.exit(1);
});
