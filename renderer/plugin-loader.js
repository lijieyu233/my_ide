// plugin-loader.js —— 渲染器插件机制
// 插件 API：api.registerRenderer(['.ext1', '.ext2'], ({path, name, ext, content}) => HTMLElement)
// 后注册的插件优先；内置渲染器最先注册。
window.MI = window.MI || {};

MI.renderers = []; // [{exts:Set, fn}]

MI.registerRenderer = function (exts, fn) {
  const set = new Set(exts.map((e) => String(e).toLowerCase().replace(/^\./, '')));
  MI.renderers.push({ exts: set, fn });
};

MI.renderFor = function (file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  for (let i = MI.renderers.length - 1; i >= 0; i--) {
    if (MI.renderers[i].exts.has(ext)) return MI.renderers[i].fn;
  }
  return null; // 无匹配 → 走默认文本编辑器
};

// ---------- marked 扩展：Obsidian 的 ==高亮== ----------
// 为什么必须扩展而不是事后正则：marked 的内联 tokenizer 顺序是「扩展 → 内置规则」，
// 扩展匹配不上时反引号代码段会整段被 codespan 吃掉，所以代码块里的 == 不会被误染
// （事后对 HTML 做正则会连 <code> 里的内容一起改，行级正则又会漏掉跨行/嵌套）。
// 不注册的后果：同一份文档在实时预览里是高亮、在预览里是裸 ==文本== ——
// 用户报的「实时预览和预览差别非常大」里就有这一条。
if (window.marked && typeof window.marked.use === 'function') {
  try {
    window.marked.use({
      extensions: [{
        name: 'mdHighlight',
        level: 'inline',
        start(src) { const i = src.indexOf('=='); return i < 0 ? undefined : i; },
        tokenizer(src) {
          const m = /^==(?=\S)([\s\S]*?\S)==/.exec(src);
          if (!m) return undefined;
          return { type: 'mdHighlight', raw: m[0], tokens: this.lexer.inlineTokens(m[1]) };
        },
        renderer(token) { return '<mark>' + this.parser.parseInline(token.tokens) + '</mark>'; },
      }],
    });
  } catch (e) { MI.logErr('md.markedExt', e); }
}

// ---------- 脚注（Obsidian 的 [^1]） ----------
// 不做的话 marked 会把 `[^1]: 脚注内容` 当成**链接引用定义**（`[label]: url`）→ 正文里的
// `[^1]` 变成指向"脚注内容文字。"的怪链接、脚注正文整段从页面消失（实测）。
// 做法：**预扫描**（跳过代码围栏）把定义行收集起来并从源码里摘掉，再让 marked 正常解析；
// 行内 `[^1]` 用一个内联扩展渲染成上标。序号按定义出现顺序 —— 与 live 侧
// MI.footnoteNoIn 同一套规则（各写一套会出现 live [1] / 预览 [2]）。
// ⚠ 序号必须在 parse **之前**就算好：引用在正文、定义在文末时，marked 是先渲染引用
//   后渲染定义的（渲染期采集表还是空的，实测会退回显示标签文本）。
let mdFootnoteDefs = new Map();   // label -> { no, text }
function stripAndCollectFootnotes(src, locations = null) {
  const lines = String(src).split('\n');
  const out = [];
  const kept = [];
  const defs = new Map();
  let fence = null, no = 0;
  // ⚠ `\r?$`：文档多为 CRLF，按 `\n` 切分后行尾留着 `\r`，`(.*)$` 会把 `\r` 吃进脚注正文
  const defRe = /^ {0,3}\[\^([^\]]+)\]:[ \t]*(.*?)\r?$/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fm = /^\s*(```+|~~~+)/.exec(line);
    if (fm) {
      const mark = fm[1][0];
      if (!fence) fence = mark;
      else if (fence === mark) fence = null;
      out.push(line);
      kept.push(i);
      continue;
    }
    if (!fence) {
      const d = defRe.exec(line);
      if (d) {
        no++;
        // 续行（缩进 2 空格以上）也算定义内容
        let text = d[2];
        while (i + 1 < lines.length && /^[ \t]{2,}\S/.test(lines[i + 1])) { text += '\n' + lines[++i].trim(); }
        defs.set(d[1], { no, text: text.trim() });
        continue;   // 定义行从源码里摘掉
      }
    }
    out.push(line);
    kept.push(i);
  }
  mdFootnoteDefs = defs;
  if (locations) PreviewLocation.filterLines(locations, kept);
  return out.join('\n');
}
MI.footnoteCount = () => mdFootnoteDefs.size;
MI.resetFootnotes = () => { mdFootnoteDefs = new Map(); };
if (window.marked && typeof window.marked.use === 'function') {
  try {
    window.marked.use({
      extensions: [{
        name: 'mdFootnoteRef',
        level: 'inline',
        start(src) { const i = src.indexOf('[^'); return i < 0 ? undefined : i; },
        tokenizer(src) {
          const m = /^\[\^([^\]]+)\]/.exec(src);
          if (!m) return undefined;
          return { type: 'mdFootnoteRef', raw: m[0], label: m[1] };
        },
        renderer(token) {
          const def = mdFootnoteDefs.get(token.label);
          const no = def ? def.no : token.label;
          return '<sup class="md-fnref" id="fnref-' + escapeAttr(token.label) + '">[' + no + ']</sup>';
        },
      }],
    });
  } catch (e) { MI.logErr('md.markedExt', e); }
}
function escapeAttr(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
// 文末脚注区（parse 之后调用）
MI.renderFootnotes = function (container) {
  if (!container || !mdFootnoteDefs.size) return;
  const list = document.createElement('div');
  list.className = 'md-footnotes';
  [...mdFootnoteDefs.entries()].forEach(([label, def]) => {
    const row = document.createElement('div');
    row.className = 'md-footnote';
    row.id = 'fn-' + label;
    const no = document.createElement('span');
    no.className = 'md-footnote-no';
    no.textContent = '[' + def.no + ']';
    const body = document.createElement('span');
    body.className = 'md-footnote-body';
    // 脚注内容里允许行内 markdown
    try { body.innerHTML = window.marked.parseInline(def.text); } catch { body.textContent = def.text; }
    row.appendChild(no); row.appendChild(body);
    list.appendChild(row);
  });
  container.appendChild(list);
  mdFootnoteDefs = new Map();
};

// ---------- 使用日志（性能埋点 + 错误捕获，定位卡顿/卡死用）----------
MI.log = function (level, tag, msg) {
  try { if (window.myIDE && window.myIDE.log) window.myIDE.log.write(level, tag, msg); } catch {}
};
MI.logErr = function (tag, e) { MI.log('ERROR', tag, (e && e.stack) || String(e)); };
// 性能埋点：包装 fn（同步/异步皆可），耗时超过 threshold 才记录
MI.perf = function (tag, fn, threshold = 200) {
  const t0 = performance.now();
  const done = () => {
    const ms = performance.now() - t0;
    if (ms >= threshold) MI.log('PERF', tag, ms.toFixed(0) + 'ms');
    return ms;
  };
  let r;
  try { r = fn(); } catch (e) { done(); MI.logErr(tag, e); throw e; }
  if (r && typeof r.then === 'function') {
    return r.then((v) => { done(); return v; }, (e) => { done(); MI.logErr(tag, e); throw e; });
  }
  done();
  return r;
};
window.addEventListener('error', (e) => {
  MI.log('ERROR', 'renderer', (e.message || 'error') + ' @ ' + (e.filename || '') + ':' + (e.lineno || 0));
});
window.addEventListener('unhandledrejection', (e) => {
  MI.log('ERROR', 'renderer-promise', String((e.reason && e.reason.stack) || e.reason));
});

// ---------- 内置渲染器 ----------
// 页内锚点滚动（markdown 链接跳转用）
function scrollToAnchor(container, rawId) {
  if (!container || !rawId) return;
  const id = decodeURIComponent(rawId);
  const target = [...container.querySelectorAll('[id]')].find((el) => el.id === id);
  if (target) { try { target.scrollIntoView({ block: 'start' }); } catch {} }
}
// ---------- 缩放查看器（图片 / SVG 通用，零依赖）----------
// 实现要点：
//   ① 缩放用「显式像素宽高 + 滚动容器」，不用 transform —— 放大后可直接用滚动条 / 拖拽平移，
//      且容器高度真实反映缩放结果（transform 不改变布局尺寸，父容器高度会失效）。
//   ② 居中用「容器 flex + 子元素 margin:auto」而不用 justify-content:center ——
//      后者在内容溢出时会把左上角推到容器外、滚动条也够不着（经典坑）。
//   ③ 尺寸未知（图片未 load 完 / jsdom）时不写死像素，退回 CSS max-width:100%，
//      等 load 事件再 refresh 一次重新适应。
// 返回：{ scale, setScale, zoomBy, fit, reset, refresh, apply, destroy }
MI.createZoomer = function (opts) {
  const stage = opts.stage;
  let el = opts.el;
  const MIN = opts.min || 0.05;
  const MAX = opts.max || 16;
  const STEP = opts.step || 1.25;
  let scale = 1;
  let nat = { w: 0, h: 0 };
  let mode = opts.initial === 1 ? 'free' : 'fit'; // fit：跟随窗口自动重算；free：用户指定倍数

  const bar = opts.bar || null;
  const pct = document.createElement('span');
  pct.className = 'zoom-pct';

  function measure() {
    const tag = String(el.tagName || '').toLowerCase();
    let w = 0, h = 0;
    if (tag === 'svg') {
      try {
        const vb = el.viewBox && el.viewBox.baseVal;
        if (vb && vb.width && vb.height) { w = vb.width; h = vb.height; }
      } catch {}
    } else {
      w = el.naturalWidth || 0;
      h = el.naturalHeight || 0;
    }
    if (!w || !h) {
      const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
      w = (r && r.width) || w;
      h = (r && r.height) || h;
    }
    nat = { w, h };
    return nat;
  }

  function stageSize() {
    const r = stage.getBoundingClientRect ? stage.getBoundingClientRect() : null;
    let w = stage.clientWidth || (r && r.width) || 0;
    let h = stage.clientHeight || (r && r.height) || 0;
    // 减去 padding：clientWidth 含内边距，不减的话「适应」出来的图会刚好溢出、平白多出滚动条
    try {
      const cs = window.getComputedStyle(stage);
      w -= (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      h -= (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    } catch {}
    if (opts.padX) w -= opts.padX;
    if (opts.padY) h -= opts.padY;
    return { w: Math.max(0, w), h: Math.max(0, h) };
  }

  // 适应窗口：位图默认不放大（避免糊）；矢量 SVG 可通过 maxFitScale 适度放大
  const MAX_FIT = opts.maxFitScale || 1;
  function fitScale() {
    measure();
    const s = stageSize();
    if (!s.w || !s.h || !nat.w || !nat.h) return 1;
    const slack = 4; // 缩放元素按 content-box 计宽（边框不计入），留几像素余量免得「刚好」时冒出滚动条
    return Math.min(MAX_FIT, (s.w - slack) / nat.w, (s.h - slack) / nat.h);
  }

  function apply() {
    if (!nat.w || !nat.h) { // 尺寸未知：交给 CSS
      el.style.maxWidth = '100%';
      el.style.maxHeight = '100%';
      return;
    }
    // content-box：width/height 就是图片内容尺寸（全局 * 是 border-box，会因 1px 边框挤压并轻微变形）
    el.style.boxSizing = 'content-box';
    el.style.width = Math.max(1, Math.round(nat.w * scale)) + 'px';
    el.style.height = Math.max(1, Math.round(nat.h * scale)) + 'px';
    el.style.maxWidth = 'none';
    el.style.maxHeight = 'none';
    pct.textContent = Math.round(scale * 100) + '%';
  }

  // ev 给定时以光标为锚点：缩放前后光标下的那一点保持不动
  function setScale(next, ev) {
    const before = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    scale = Math.min(MAX, Math.max(MIN, next));
    mode = 'free';
    apply();
    if (ev && before && before.width && before.height) {
      const rx = (ev.clientX - before.left) / before.width;
      const ry = (ev.clientY - before.top) / before.height;
      const after = el.getBoundingClientRect();
      stage.scrollLeft += (after.left + rx * after.width) - ev.clientX;
      stage.scrollTop += (after.top + ry * after.height) - ev.clientY;
    }
    return scale;
  }
  function zoomBy(k, ev) { return setScale(scale * k, ev); }
  function fit() { mode = 'fit'; scale = fitScale(); apply(); return scale; }
  function reset() { return setScale(1); }
  function refresh(reFit) {
    if (mode === 'fit' || reFit) return fit();
    measure();
    apply();
    return scale;
  }
  function resized() { if (mode === 'fit') { scale = fitScale(); apply(); } }

  // ---------- 控制条：－ 100% ＋ | 适应 1:1 | 附加按钮 ----------
  if (bar) {
    const IC_MINUS = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9"/></svg>';
    const IC_PLUS = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>';
    const mkBtn = (label, title, fn, cls, html) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'zoom-btn' + (cls ? ' ' + cls : '');
      if (html) b.innerHTML = html;
      else b.textContent = label;
      b.title = title;
      b.addEventListener('mousedown', (e) => e.preventDefault()); // 不抢焦点（编辑器/快捷键）
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); fn(); });
      return b;
    };
    const mkSep = () => {
      const s = document.createElement('span');
      s.className = 'zoom-sep';
      s.setAttribute('aria-hidden', 'true');
      return s;
    };
    bar.appendChild(mkBtn('－', '缩小（Ctrl+滚轮向下 / -）', () => zoomBy(1 / STEP), '', IC_MINUS + '<span class="sr-only">－</span>'));
    pct.title = '当前缩放比例（点击恢复 100%）';
    pct.addEventListener('click', (e) => { e.stopPropagation(); reset(); });
    bar.appendChild(pct);
    bar.appendChild(mkBtn('＋', '放大（Ctrl+滚轮向上 / +）', () => zoomBy(STEP), '', IC_PLUS + '<span class="sr-only">＋</span>'));
    bar.appendChild(mkSep());
    bar.appendChild(mkBtn('适应', '适应窗口（0）', () => fit()));
    bar.appendChild(mkBtn('1:1', '原始像素 100%（1）', () => reset()));
    if ((opts.extra || []).length) bar.appendChild(mkSep());
    for (const [label, title, fn, html] of (opts.extra || [])) bar.appendChild(mkBtn(label, title, fn, 'zoom-extra', html));
  }

  // ---------- 滚轮：默认滚动（画布习惯），Ctrl/⌘ + 滚轮才缩放 ----------
  // 早期版本无修饰键也缩放，于是"滚轮被缩放抢走了，放大后没法上下滑动"。
  // 现在纯滚轮不拦截 —— 交给容器的原生滚动（放大后就是平移看图），只处理 Ctrl+滚轮：
  const onWheel = (e) => {
    if (!(e.ctrlKey || e.metaKey)) return; // 不 preventDefault：垂直/Shift 横滚都按原生行为走
    e.preventDefault(); // 挡掉 Chromium 自己的整页缩放
    zoomBy(e.deltaY < 0 ? STEP : 1 / STEP, e);
  };
  stage.addEventListener('wheel', onWheel, { passive: false });

  // ---------- 拖拽平移（左键：内容溢出才接管；中键：画布习惯，随时可拖） ----------
  let drag = null;
  const canPan = () => stage.scrollWidth > stage.clientWidth + 1 || stage.scrollHeight > stage.clientHeight + 1;
  const onDown = (e) => {
    const mid = e.button === 1;
    if (e.button !== 0 && !mid) return;
    if (!mid && !canPan()) return;
    drag = { x: e.clientX, y: e.clientY, sl: stage.scrollLeft, st: stage.scrollTop };
    stage.classList.add('panning');
    e.preventDefault(); // 阻止图片被当作拖拽源、阻止选中、阻止中键自动滚动
  };
  const onMove = (e) => {
    if (!drag) return;
    stage.scrollLeft = drag.sl - (e.clientX - drag.x);
    stage.scrollTop = drag.st - (e.clientY - drag.y);
  };
  const onUp = () => { if (drag) { drag = null; stage.classList.remove('panning'); } };
  stage.addEventListener('mousedown', onDown);
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);

  // ---------- 双击切换「适应 ↔ 100%」 ----------
  const onDblClick = () => { if (mode === 'fit') reset(); else fit(); };
  if (opts.dblclick) el.addEventListener('dblclick', onDblClick);

  // ---------- 窗口尺寸变化：仅 fit 态自动重算 ----------
  let ro = null;
  if (typeof window.ResizeObserver === 'function') {
    ro = new window.ResizeObserver(resized);
    try { ro.observe(stage); } catch {}
  }

  // ---------- 快捷键（全屏浮层用；Esc 由调用方处理） ----------
  const onKey = (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return; // 组合键归应用快捷键（Ctrl+= 字号等）
    const t = String((e.target && e.target.tagName) || '').toLowerCase();
    if (t === 'input' || t === 'textarea') return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomBy(STEP); }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomBy(1 / STEP); }
    else if (e.key === '0') { e.preventDefault(); fit(); }
    else if (e.key === '1') { e.preventDefault(); reset(); }
  };
  const keyTarget = opts.keys === true ? window : opts.keys || null;
  keyTarget?.addEventListener('keydown', onKey);

  function setElement(nextEl, reFit) {
    if (!nextEl || nextEl === el) return refresh(reFit);
    if (opts.dblclick) el.removeEventListener('dblclick', onDblClick);
    el = nextEl;
    if (opts.dblclick) el.addEventListener('dblclick', onDblClick);
    return refresh(reFit !== false);
  }

  function destroy() {
    stage.removeEventListener('wheel', onWheel);
    stage.removeEventListener('mousedown', onDown);
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    if (opts.dblclick) el.removeEventListener('dblclick', onDblClick);
    keyTarget?.removeEventListener('keydown', onKey);
    if (ro) { try { ro.disconnect(); } catch {} }
  }

  measure();
  if (mode === 'fit') scale = fitScale();
  apply();

  return { get scale() { return scale; }, setScale, zoomBy, fit, reset, refresh, setElement, apply, destroy };
};

// ---------- 图片查看器（标签页内嵌）：缩放工具条 + 滚轮缩放 + 拖拽平移 ----------
MI.buildImageViewer = function (src, alt) {
  const root = document.createElement('div');
  root.className = 'img-view';
  const stage = document.createElement('div');
  stage.className = 'img-stage';
  const img = document.createElement('img');
  img.src = src;
  img.alt = alt || '图片预览';
  img.draggable = false;
  stage.appendChild(img);
  const bar = document.createElement('div');
  bar.className = 'zoom-bar img-bar';
  root.appendChild(stage);
  root.appendChild(bar);
  const z = MI.createZoomer({
    stage, el: img, bar, dblclick: true,
    extra: [['⛶ 全屏', '全屏查看（Esc 关闭）', () => MI.showImgLightbox(src, alt), '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:12px;height:12px"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg><span class="sr-only">⛶ </span>全屏']],
  });
  // 图片解码完成才有真实尺寸：重新量一次并按适应态收口
  img.addEventListener('load', () => z.refresh(true));
  root.__zoomer = z; // 供测试/调试直接驱动缩放
  return root;
};

// ---------- 图片全屏查看：Markdown / 图片查看器 / 图文画布共用 ----------
// 滚轮缩放、拖拽平移、双击切换、Esc / 点击空白关闭；同一时刻只有一个实例
let closeImgLightbox = null;
MI.showImgLightbox = function (src, alt, onClose) {
  closeImgLightbox?.();
  const origin = document.activeElement;
  const box = document.createElement('dialog');
  box.className = 'img-lightbox';
  box.setAttribute('aria-label', '图片预览');
  const stage = document.createElement('div');
  stage.className = 'img-stage img-lb-stage';
  const img = document.createElement('img');
  img.src = src;
  img.alt = alt || '';
  img.draggable = false;
  stage.appendChild(img);
  const bar = document.createElement('div');
  bar.className = 'zoom-bar img-bar img-lb-bar';
  box.appendChild(stage);
  box.appendChild(bar);
  document.body.appendChild(box);
  if (typeof box.showModal === 'function') box.showModal();
  else box.setAttribute('open', '');
  function close() {
    if (closeImgLightbox !== close) return;
    closeImgLightbox = null;
    z.destroy();
    box.remove();
    if (origin?.isConnected) origin.focus({ preventScroll: true });
    onClose?.();
  }
  const z = MI.createZoomer({
    stage, el: img, bar, initial: 'fit', keys: box, dblclick: true,
    extra: [['关闭', '关闭（Esc）', close, '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:12px;height:12px"><path d="M4 4l8 8M12 4l-8 8"/></svg>关闭']],
  });
  closeImgLightbox = close;
  img.addEventListener('load', () => z.refresh(true));
  // 点空白关闭（图本身是拖拽起点，不算空白）
  stage.addEventListener('click', (e) => { if (e.target === stage) close(); });
  box.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  box.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  bar.querySelector('button').focus({ preventScroll: true });
  return Object.assign(z, { close });
};

// ---------- Mermaid 排列方式切换（纯预览重排，不修改原 Markdown 源码） ----------
// 支持：流程图（原样 / 紧凑竖排 / 直角竖排 / 多列 ELK / 横排 / 横排直角）及状态/类/ER图（原样 / 竖排 / 横排）。
// 预览、Live Preview、全屏查看器三处共用同一套预设、源码改写与 SVG 缓存；ELK 引擎按需懒加载。
MI.MermaidLayout = (() => {
  const FLOW_MODES = [
    { id: 'auto', short: '原样', title: '源码原样（保持原图方向与间距）', dir: null, init: null },
    { id: 'td-compact', short: '紧凑', title: '紧凑竖排（TD · 宽节点少折行 · 压缩高度）', dir: 'TD', init: { flowchart: { ranker: 'tight-tree', rankSpacing: 28, nodeSpacing: 24, wrappingWidth: 340, padding: 10, curve: 'basis' } } },
    { id: 'td-ortho', short: '直角', title: '直角竖排（TD · 正交折线 · 宽节点）', dir: 'TD', init: { flowchart: { ranker: 'network-simplex', rankSpacing: 34, nodeSpacing: 30, wrappingWidth: 340, padding: 10, curve: 'stepAfter' } } },
    { id: 'elk', short: '多列', title: '智能多列（ELK · 紧凑二维正交排布 · 一屏总览）', dir: 'TD', needsElk: true, init: { layout: 'elk', elk: { mergeEdges: false, nodePlacementStrategy: 'NETWORK_SIMPLEX' }, flowchart: { wrappingWidth: 420 } } },
    { id: 'lr', short: '横排', title: '横向展开（LR · 自左向右 · 宽屏视角）', dir: 'LR', init: { flowchart: { ranker: 'tight-tree', rankSpacing: 38, nodeSpacing: 24, wrappingWidth: 220, padding: 10, curve: 'basis' } } },
    { id: 'lr-ortho', short: '横直角', title: '横向直角（LR · 正交折线 · 宽屏视角）', dir: 'LR', init: { flowchart: { ranker: 'network-simplex', rankSpacing: 42, nodeSpacing: 26, wrappingWidth: 230, padding: 10, curve: 'stepAfter' } } },
  ];
  const DIR_MODES = [
    { id: 'auto', short: '原样', title: '源码原样（保持原图方向）', dir: null, init: null },
    { id: 'td', short: '竖排', title: '纵向展开（TD · 自上而下）', dir: 'TB', init: null },
    { id: 'lr', short: '横排', title: '横向展开（LR · 自左向右）', dir: 'LR', init: null },
  ];
  const prefMap = new Map();     // hash(code) -> modeId（同会话内记住每张图的选择）
  const svgCache = new Map();    // theme|mode|code -> svg string
  let lastTheme = null;
  let lastMermaid = null;
  let elkRegisteredFor = null;

  function hashCode(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36) + ':' + s.length;
  }

  // 提取去掉前置 frontmatter / 注释 / 空行后的首个有效声明行
  function inspectDiagram(code) {
    const raw = String(code || '').replace(/^\uFEFF/, '');
    let pos = 0;
    let frontmatterEnd = 0;
    const fm = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(raw);
    if (fm) { pos = fm[0].length; frontmatterEnd = fm[0].length; }
    const rest = raw.slice(pos);
    const lines = rest.split(/\r?\n/);
    let headerIdx = -1;
    let headerLine = '';
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim();
      if (!t || t.startsWith('%%')) continue;
      headerIdx = i;
      headerLine = t;
      break;
    }
    if (headerIdx < 0) return { kind: 'other', frontmatterEnd };
    if (/^(?:flowchart|graph)(?:\s|$)/i.test(headerLine)) return { kind: 'flowchart', frontmatterEnd, headerIdx, lines };
    if (/^(?:stateDiagram(?:-v2)?|classDiagram(?:-v2)?|erDiagram)\b/i.test(headerLine)) return { kind: 'directional', frontmatterEnd, headerIdx, lines };
    return { kind: 'other', frontmatterEnd };
  }

  function modesFor(code) {
    const info = inspectDiagram(code);
    if (info.kind === 'flowchart') return FLOW_MODES;
    if (info.kind === 'directional') return DIR_MODES;
    return [];
  }

  function getMode(code) {
    const modes = modesFor(code);
    if (!modes.length) return 'auto';
    const saved = prefMap.get(hashCode(String(code || '').trim()));
    return modes.some((m) => m.id === saved) ? saved : 'auto';
  }

  function setMode(code, modeId) {
    const modes = modesFor(code);
    if (!modes.length) return 'auto';
    const valid = modes.some((m) => m.id === modeId) ? modeId : 'auto';
    prefMap.set(hashCode(String(code || '').trim()), valid);
    return valid;
  }

  function isHorizontal(code, modeId) {
    const m = modesFor(code).find((x) => x.id === modeId);
    return !!(m && m.dir === 'LR');
  }

  function rewrite(code, modeId) {
    const modes = modesFor(code);
    const mode = modes.find((m) => m.id === modeId);
    if (!mode || mode.id === 'auto') return String(code || '');
    const raw = String(code || '').replace(/^\uFEFF/, '');
    const info = inspectDiagram(raw);
    const prefix = raw.slice(0, info.frontmatterEnd);
    const lines = info.lines ? info.lines.slice() : raw.slice(info.frontmatterEnd).split(/\r?\n/);
    if (info.kind === 'flowchart') {
      if (mode.dir && info.headerIdx >= 0) {
        const line = lines[info.headerIdx];
        if (/^(\s*(?:flowchart|graph)\s+)(?:TB|TD|BT|RL|LR)\b/i.test(line)) {
          lines[info.headerIdx] = line.replace(/^(\s*(?:flowchart|graph)\s+)(?:TB|TD|BT|RL|LR)\b/i, '$1' + mode.dir);
        } else {
          lines[info.headerIdx] = line.replace(/^(\s*(?:flowchart|graph)\b)/i, '$1 ' + mode.dir);
        }
      }
      let body = lines.join('\n');
      if (mode.init && !/%%\{\s*init\s*:/i.test(body)) {
        body = '%%{init: ' + JSON.stringify(mode.init) + '}%%\n' + body;
      }
      return prefix + body;
    }
    if (info.kind === 'directional' && mode.dir && info.headerIdx >= 0) {
      let replaced = false;
      for (let i = info.headerIdx + 1; i < lines.length; i++) {
        if (/^\s*direction\s+(?:TB|TD|BT|RL|LR)\b/i.test(lines[i])) {
          lines[i] = lines[i].replace(/(direction\s+)(?:TB|TD|BT|RL|LR)\b/i, '$1' + mode.dir);
          replaced = true;
          break;
        }
      }
      if (!replaced) lines.splice(info.headerIdx + 1, 0, '  direction ' + mode.dir);
      return prefix + lines.join('\n');
    }
    return raw;
  }

  function currentTheme() {
    // 浅色判断走 Theme.isLight()：写死 contains('theme-light') 时，
    // 新加的浅色主题（雾白/樱雾/纸墨）会被当成深色，mermaid 出白底白框。
    return (window.Theme && Theme.isLight && Theme.isLight()) ? 'default' : 'dark';
  }

  function ensureTheme() {
    if (!window.mermaid || !mermaid.initialize) return currentTheme();
    const want = currentTheme();
    if (lastTheme === want && lastMermaid === window.mermaid) return want;
    try { mermaid.initialize({ startOnLoad: false, securityLevel: 'loose', theme: want }); } catch {}
    lastTheme = want;
    lastMermaid = window.mermaid;
    svgCache.clear();
    return want;
  }

  function cacheKey(code, modeId) {
    return currentTheme() + '|' + (modeId || 'auto') + '|' + String(code || '');
  }

  function getCached(code, modeId) {
    if (lastTheme !== currentTheme() || lastMermaid !== window.mermaid) return null;
    return svgCache.has(cacheKey(code, modeId)) ? svgCache.get(cacheKey(code, modeId)) : null;
  }

  async function ensureElk() {
    if (!window.mermaid || typeof mermaid.registerLayoutLoaders !== 'function') return;
    if (elkRegisteredFor === window.mermaid) return;
    if (!window.mermaidLayoutElk && window.VendorLoader) {
      await VendorLoader.load('mermaidElk');
    }
    if (Array.isArray(window.mermaidLayoutElk)) {
      mermaid.registerLayoutLoaders(window.mermaidLayoutElk);
      elkRegisteredFor = window.mermaid;
    }
  }

  async function render(code, modeId) {
    if (window.VendorLoader) await VendorLoader.load('mermaid');
    if (!window.mermaid || !mermaid.render) throw new Error('mermaid 未加载');
    const mode = modeId || getMode(code);
    const modeObj = modesFor(code).find((m) => m.id === mode);
    if ((modeObj && modeObj.needsElk) || /\blayout\s*:\s*['"]?elk\b/i.test(String(code || ''))) {
      await ensureElk();
    }
    const theme = ensureTheme();
    const key = theme + '|' + mode + '|' + String(code || '');
    if (svgCache.has(key)) return svgCache.get(key);
    const prepared = rewrite(code, mode);
    const id = 'mmd-' + Math.random().toString(36).slice(2);
    const { svg } = await mermaid.render(id, prepared);
    if (svgCache.size > 120) svgCache.clear();
    svgCache.set(key, svg);
    return svg;
  }

  function clearCache() { svgCache.clear(); }

  return { modesFor, getMode, setMode, isHorizontal, rewrite, ensureTheme, getCached, render, clearCache };
})();

// ---------- SVG（mermaid 图）全屏查看 ----------
// md 预览 / Live Preview 两处的 mermaid 图共用：克隆 SVG 进浮层，可缩放、双击切换、Esc/点空白关闭；
// 传入 opts.code 时在底部悬浮条同步提供排列方式分段切换，重排后自动适应窗口并回同步卡片。
MI.showSvgFullscreen = function (svgEl, opts) {
  if (!svgEl) return null;
  const old = document.querySelector('.svg-fullscreen');
  if (old) old.remove();
  const box = document.createElement('div');
  box.className = 'svg-fullscreen';
  const stage = document.createElement('div');
  stage.className = 'img-stage svg-fs-stage';
  const card = document.createElement('div');
  card.className = 'svg-fs-card';
  const prepareSvg = (srcSvg) => {
    const s = srcSvg.cloneNode(true);
    // 清掉原图的尺寸约束（内联 max-width / width 属性），交给缩放器接管
    try {
      s.removeAttribute('width');
      s.removeAttribute('height');
      s.style.maxWidth = 'none';
      s.style.maxHeight = 'none';
    } catch {}
    return s;
  };
  let svg = prepareSvg(svgEl);
  card.appendChild(svg);
  stage.appendChild(card);
  const bar = document.createElement('div');
  bar.className = 'zoom-bar img-bar svg-fs-bar';
  box.appendChild(stage);
  box.appendChild(bar);
  document.body.appendChild(box);
  function close() {
    box.remove();
    window.removeEventListener('keydown', onKey);
    z.destroy();
  }
  function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); close(); } }
  const z = MI.createZoomer({
    stage, el: svg, bar, initial: 'fit', keys: true, dblclick: true, maxFitScale: 1.5, padX: 60, padY: 52,
    extra: [['关闭', '关闭（Esc）', () => close(), '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:12px;height:12px;vertical-align:-2px"><path d="M4 4l8 8M12 4l-8 8"/></svg>关闭']],
  });
  // 若该图支持排列切换，在「关闭」之前插入分段切换组（实时重排 + 自动 fit）
  const code = opts && opts.code;
  const modes = code && MI.MermaidLayout ? MI.MermaidLayout.modesFor(code) : [];
  if (modes.length) {
    let curMode = (opts && opts.mode) || MI.MermaidLayout.getMode(code);
    let seq = 0;
    const seps = bar.querySelectorAll('.zoom-sep');
    const sepBeforeClose = seps.length ? seps[seps.length - 1] : null;
    const seg = document.createElement('span');
    seg.className = 'zoom-seg';
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', '排列方式');
    const btns = new Map();
    const syncActive = () => {
      btns.forEach((btn, id) => {
        const on = id === curMode;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', String(on));
      });
    };
    for (const m of modes) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'zoom-btn zoom-mode-btn';
      b.textContent = m.short;
      b.title = m.title;
      b.dataset.mmdMode = m.id;
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (m.id === curMode) return;
        const mySeq = ++seq;
        curMode = MI.MermaidLayout.setMode(code, m.id);
        syncActive();
        try {
          const nextHtml = await MI.MermaidLayout.render(code, curMode);
          if (mySeq !== seq || !box.isConnected) return;
          const tmp = document.createElement('div');
          tmp.innerHTML = nextHtml;
          const rawNext = tmp.querySelector('svg');
          if (!rawNext) return;
          const nextSvg = prepareSvg(rawNext);
          card.innerHTML = '';
          card.appendChild(nextSvg);
          svg = nextSvg;
          z.setElement(nextSvg, true);
          if (opts && typeof opts.onModeChange === 'function') opts.onModeChange(curMode, nextHtml);
        } catch {}
      });
      btns.set(m.id, b);
      seg.appendChild(b);
    }
    syncActive();
    const extraSep = document.createElement('span');
    extraSep.className = 'zoom-sep';
    extraSep.setAttribute('aria-hidden', 'true');
    if (sepBeforeClose) {
      bar.insertBefore(extraSep, sepBeforeClose);
      bar.insertBefore(seg, sepBeforeClose);
    } else {
      bar.appendChild(extraSep);
      bar.appendChild(seg);
    }
  }
  stage.addEventListener('click', (e) => { if (e.target === stage) close(); });
  window.addEventListener('keydown', onKey);
  return z;
};

// ---------- Markdown 宽表布局助手（方案 B 破框全宽 + 智能列宽 + 全局一键模式 + 全屏浮层）----------
// Live Preview（md-editor.js）与预览模式（.md-view）共用同一套列宽分级、破框测量、全局模式与全屏视图。
const MD_TABLE_MODE_KEY = 'myide-md-table-mode';
MI.MD_TABLE_MODES = [
  { id: 'auto', label: '智能默认', short: '表格', desc: '宽表自动铺满编辑区，窄表贴合正文' },
  { id: 'fit', label: '全部一屏自适应', short: '一屏自适应', desc: '所有表格铺满且自动换行，一屏看完不横滚' },
  { id: 'wide', label: '全部全宽铺满', short: '全部全宽', desc: '所有表格统一铺满编辑区，超宽列内部横滚' },
  { id: 'prose', label: '全部贴合正文', short: '贴合正文', desc: '所有表格对齐正文阅读列宽居中' },
];
MI.getTableMode = function () {
  try {
    const v = localStorage.getItem(MD_TABLE_MODE_KEY);
    if (v && MI.MD_TABLE_MODES.some((m) => m.id === v)) return v;
  } catch {}
  return 'auto';
};
MI.applyPreviewTablesMode = function (mode) {
  const m = mode || MI.getTableMode();
  document.querySelectorAll('.md-view .md-table-box').forEach((box) => {
    const holder = box.querySelector('.md-table-wrap');
    const tbl = holder && holder.querySelector('table');
    if (!tbl) return;
    delete box.dataset.wideManual;
    const info = MI.classifyTableCols(tbl, m);
    box.classList.toggle('is-wide', !!info.isWide);
    const wideBtn = box.querySelector('.md-table-wide-btn');
    if (wideBtn) {
      wideBtn.hidden = !info.autoWide && !info.isWide && m === 'auto';
      wideBtn.classList.toggle('active', !!info.isWide);
      const sp = wideBtn.querySelector('span');
      if (sp) sp.textContent = info.isWide ? '全宽' : '切全宽';
    }
    const mdView = box.closest('.md-view');
    if (mdView) MI.syncTableBleed(mdView);
    requestAnimationFrame(() => MI.syncTableScrollFade(box, holder));
  });
};
MI.setTableMode = function (mode) {
  const next = MI.MD_TABLE_MODES.some((m) => m.id === mode) ? mode : 'auto';
  try { localStorage.setItem(MD_TABLE_MODE_KEY, next); } catch {}
  try { document.body.dataset.mdTableMode = next; } catch {}
  MI.applyPreviewTablesMode(next);
  try {
    window.dispatchEvent(new CustomEvent('myide-md-table-mode-change', { detail: { mode: next } }));
  } catch {}
  return next;
};
try { document.body.dataset.mdTableMode = MI.getTableMode(); } catch {}

const _tableBleedObserved = new WeakSet();
MI.syncTableBleed = function (scroller) {
  if (!scroller || !scroller.style) return 0;
  const apply = () => {
    if (!scroller.isConnected) return 0;
    let padL = 0, padR = 0;
    try {
      const cs = window.getComputedStyle(scroller);
      padL = parseFloat(cs.paddingLeft) || 0;
      padR = parseFloat(cs.paddingRight) || 0;
    } catch {}
    const bleed = Math.max(0, Math.floor(Math.min(padL, padR) - 20));
    scroller.style.setProperty('--md-table-bleed', bleed + 'px');
    return bleed;
  };
  const bleed = apply();
  if (window.ResizeObserver && !_tableBleedObserved.has(scroller)) {
    _tableBleedObserved.add(scroller);
    try { new ResizeObserver(apply).observe(scroller); } catch {}
  }
  return bleed;
};

MI.classifyTableCols = function (table, modeOverride) {
  const mode = modeOverride || MI.getTableMode();
  if (!table || !table.rows || !table.rows.length) return { cols: 0, estimatedWidth: 0, autoWide: false, isWide: false, mode, tiers: [] };
  const rows = [...table.rows];
  const cols = Math.max(0, ...rows.map((r) => r.cells.length));
  const tiers = [];
  let estimatedWidth = 24;
  for (let c = 0; c < cols; c++) {
    let maxLen = 0;
    for (const r of rows) {
      const cell = r.cells[c];
      if (!cell) continue;
      const len = String(cell.textContent || '').trim().length;
      if (len > maxLen) maxLen = len;
    }
    const tier = maxLen <= 14 ? 'md-col-s' : maxLen <= 90 ? 'md-col-m' : 'md-col-l';
    tiers.push(tier);
    estimatedWidth += tier === 'md-col-s' ? 96 : tier === 'md-col-m' ? 184 : 268;
  }
  const fitMode = mode === 'fit';
  const needScrollCols = !fitMode && (cols >= 4 || estimatedWidth > 680);
  const autoWide = cols >= 4 && estimatedWidth > 680;
  const isWide = mode === 'wide' || mode === 'fit' ? true : mode === 'prose' ? false : autoWide;
  table.classList.toggle('md-table-wide-cols', needScrollCols);
  table.classList.toggle('md-table-fit', fitMode);
  for (const r of rows) {
    for (let c = 0; c < r.cells.length; c++) {
      const cell = r.cells[c];
      cell.classList.remove('md-col-s', 'md-col-m', 'md-col-l');
      if (needScrollCols && tiers[c]) cell.classList.add(tiers[c]);
    }
  }
  return { cols, estimatedWidth, autoWide, isWide, mode, tiers };
};

MI.syncTableScrollFade = function (wrap, scroller) {
  if (!wrap || !scroller) return;
  const maxScroll = (scroller.scrollWidth || 0) - (scroller.clientWidth || 0);
  wrap.classList.toggle('can-scroll-r', maxScroll > 4 && scroller.scrollLeft < maxScroll - 2);
  wrap.classList.toggle('can-scroll-l', scroller.scrollLeft > 2);
};

MI.tableToTsv = function (table) {
  if (!table || !table.rows) return '';
  return [...table.rows].map((r) => [...r.cells].map((c) => String(c.textContent || '').replace(/\r?\n/g, ' ').trim()).join('\t')).join('\n');
};

MI.showTableFullscreen = function (tableEl, opts) {
  if (!tableEl) return null;
  const old = document.querySelector('.md-table-fullscreen');
  if (old) old.remove();
  const editable = !!(opts && opts.editable && typeof opts.getCellText === 'function' && typeof opts.onCellCommit === 'function');
  const box = document.createElement('div');
  box.className = 'md-table-fullscreen';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', '表格全屏视图');

  const card = document.createElement('div');
  card.className = 'md-table-fs-card';

  const head = document.createElement('div');
  head.className = 'md-table-fs-head';
  const rowCount = tableEl.rows ? tableEl.rows.length : 0;
  const colCount = tableEl.rows && tableEl.rows[0] ? tableEl.rows[0].cells.length : 0;
  const titleEl = document.createElement('strong');
  titleEl.textContent = (opts && opts.title) || '表格全屏视图';
  const metaEl = document.createElement('span');
  metaEl.className = 'md-table-fs-meta';
  metaEl.textContent = `${rowCount} 行 × ${colCount} 列` + (editable ? ' · 点击单元格可直接编辑 · Esc 关闭' : ' · Esc 关闭');

  const acts = document.createElement('div');
  acts.className = 'md-table-fs-acts';

  // 全屏默认一屏自适应（不把列挤出屏幕）；超多列时可一键切换「宽松横滚」
  const wrapToggleBtn = document.createElement('button');
  wrapToggleBtn.type = 'button';
  wrapToggleBtn.className = 'md-table-btn md-table-fs-wrap active';
  wrapToggleBtn.title = '切换「一屏自适应（自动换行）」与「宽松横滚（适合 10+ 列超宽表）」';
  wrapToggleBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h12M4.5 5.5L2 8l2.5 2.5M11.5 5.5L14 8l-2.5 2.5"/></svg><span>一屏自适应</span>';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'md-table-btn';
  copyBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="8.5" height="8.5" rx="1.5"/><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5"/></svg><span>复制 TSV</span>';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'md-table-btn md-table-fs-close';
  closeBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg><span>关闭</span>';
  acts.append(wrapToggleBtn, copyBtn, closeBtn);
  head.append(titleEl, metaEl, acts);

  const body = document.createElement('div');
  body.className = 'md-table-fs-body';
  const holder = document.createElement('div');
  holder.className = 'md-table-fs-scroll';
  const clone = tableEl.cloneNode(true);
  clone.querySelectorAll('.cm-md-cell-active').forEach((el) => el.classList.remove('cm-md-cell-active'));
  clone.querySelectorAll('.cm-md-cell-editor').forEach((el) => {
    const td = el.closest('th,td');
    if (td && editable && opts.renderCell) {
      const r = Number(td.dataset.row), c = Number(td.dataset.col);
      td.replaceChildren(opts.renderCell(opts.getCellText(r, c)));
    }
  });
  // 默认按 fit 模式渲染，避免全屏反而因为 max-content 把列挤出视口
  MI.classifyTableCols(clone, 'fit');
  wrapToggleBtn.onclick = () => {
    const scrollWide = holder.classList.toggle('is-scroll-wide');
    MI.classifyTableCols(clone, scrollWide ? 'wide' : 'fit');
    wrapToggleBtn.classList.toggle('active', !scrollWide);
    const sp = wrapToggleBtn.querySelector('span');
    if (sp) sp.textContent = scrollWide ? '宽松横滚' : '一屏自适应';
  };
  holder.appendChild(clone);
  body.appendChild(holder);
  card.append(head, body);
  box.appendChild(card);
  document.body.appendChild(box);

  let activeEdit = null;
  const finishEdit = (commit = true) => {
    if (!activeEdit) return;
    const { cell, ta, row, col, orig } = activeEdit;
    activeEdit = null;
    const next = ta.value;
    cell.classList.remove('cm-md-cell-active');
    if (commit && next !== orig) {
      try { opts.onCellCommit(row, col, next); } catch {}
    }
    const finalText = commit ? next : orig;
    if (opts && typeof opts.renderCell === 'function') cell.replaceChildren(opts.renderCell(finalText));
    else cell.textContent = finalText;
  };

  if (editable) {
    clone.addEventListener('click', (e) => {
      if (e.target.closest('.md-table-fs-input')) return;
      const cell = e.target.closest('th,td');
      if (!cell || cell.dataset.row == null || cell.dataset.col == null) return;
      finishEdit(true);
      const row = Number(cell.dataset.row), col = Number(cell.dataset.col);
      const orig = String(opts.getCellText(row, col) ?? '');
      const ta = document.createElement('textarea');
      ta.className = 'md-table-fs-input';
      ta.value = orig;
      ta.setAttribute('aria-label', `表格第${row + 1}行第${col + 1}列`);
      const autoSize = () => {
        ta.style.height = 'auto';
        ta.style.height = Math.max(44, ta.scrollHeight) + 'px';
      };
      ta.addEventListener('input', autoSize);
      ta.addEventListener('keydown', (ke) => {
        if (ke.key === 'Escape') { ke.preventDefault(); ke.stopPropagation(); finishEdit(false); }
        else if (ke.key === 'Enter' && (ke.ctrlKey || ke.metaKey)) { ke.preventDefault(); finishEdit(true); }
      });
      ta.addEventListener('blur', () => finishEdit(true));
      cell.classList.add('cm-md-cell-active');
      cell.replaceChildren(ta);
      activeEdit = { cell, ta, row, col, orig };
      autoSize();
      ta.focus();
    });
  }

  copyBtn.onclick = async () => {
    finishEdit(true);
    const tsv = (opts && typeof opts.getTsv === 'function') ? opts.getTsv() : MI.tableToTsv(clone);
    let ok = false;
    try { await MI.copyText(tsv); ok = true; } catch {}
    const sp = copyBtn.querySelector('span');
    if (sp) sp.textContent = ok ? '已复制' : '失败';
    copyBtn.classList.toggle('is-ok', ok);
    setTimeout(() => {
      if (sp) sp.textContent = '复制 TSV';
      copyBtn.classList.remove('is-ok');
    }, 1200);
  };

  function close() {
    finishEdit(true);
    box.remove();
    window.removeEventListener('keydown', onKey, true);
  }
  function onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (activeEdit) { finishEdit(false); return; }
      close();
    }
  }
  closeBtn.onclick = close;
  box.addEventListener('click', (e) => { if (e.target === box) close(); });
  window.addEventListener('keydown', onKey, true);
  return { close, box, table: clone };
};

// 给承载 mermaid 图的容器挂「点击放大」+ 右上角操作组（md 预览 .mermaid-box / Live Preview .cm-md-mermaid-card）
// 方案 A：悬停右上角分段切换排列方式（仅对流程图/状态图/类图/ER图出现）+ 源码 + 全屏
MI.attachMermaidFullscreen = function (container, svg, opts) {
  if (!container || !svg) return;
  container.classList.add('has-fs-btn');
  container.title = '点击放大查看';
  // 重新挂载前先清掉旧浮层控件，防止切换排列重绘时叠出重复按钮
  [...container.children].forEach((n) => {
    if (n.classList && (n.classList.contains('mmd-actions') || n.classList.contains('mmd-zoom-hint'))) n.remove();
  });
  const code = opts && opts.code;
  const modes = code && MI.MermaidLayout ? MI.MermaidLayout.modesFor(code) : [];
  const curMode = (opts && opts.mode) || (code && MI.MermaidLayout ? MI.MermaidLayout.getMode(code) : 'auto');
  container.classList.toggle('mmd-layout-lr', !!(code && MI.MermaidLayout && MI.MermaidLayout.isHorizontal(code, curMode)));

  const openFs = () => {
    const liveSvg = [...container.children].find((n) => n.tagName && n.tagName.toLowerCase() === 'svg') || svg;
    MI.showSvgFullscreen(liveSvg, code ? {
      code,
      mode: container.dataset.mmdMode || curMode,
      onModeChange: (nextMode, nextSvgHtml) => {
        if (opts && typeof opts.onApplySvg === 'function') opts.onApplySvg(nextMode, nextSvgHtml);
        else if (opts && typeof opts.onRenderMode === 'function') opts.onRenderMode(nextMode);
      },
    } : undefined);
  };
  container.dataset.mmdMode = curMode;
  container.__mmdOpenFs = openFs;

  const actions = document.createElement('div');
  actions.className = 'mmd-actions';
  if (modes.length && opts && typeof opts.onRenderMode === 'function') {
    const seg = document.createElement('div');
    seg.className = 'mmd-seg';
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', '排列方式');
    for (const m of modes) {
      const mb = document.createElement('button');
      mb.type = 'button';
      mb.className = 'mmd-seg-btn' + (m.id === curMode ? ' active' : '');
      mb.textContent = m.short;
      mb.title = m.title;
      mb.dataset.mmdMode = m.id;
      mb.setAttribute('aria-pressed', String(m.id === curMode));
      mb.addEventListener('mousedown', (e) => e.preventDefault());
      mb.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (m.id === (container.dataset.mmdMode || curMode)) return;
        opts.onRenderMode(m.id);
      });
      seg.appendChild(mb);
    }
    actions.appendChild(seg);
  }
  if (opts && typeof opts.onEditSource === 'function') {
    const srcBtn = document.createElement('button');
    srcBtn.type = 'button';
    srcBtn.className = 'mmd-src-btn';
    srcBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5M9 3l-2 10"/></svg><span>源码</span>';
    srcBtn.setAttribute('aria-label', '编辑 Mermaid 源码');
    srcBtn.title = '切换到源码编辑';
    srcBtn.addEventListener('mousedown', (e) => e.preventDefault());
    srcBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      opts.onEditSource();
    });
    actions.appendChild(srcBtn);
  }
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mmd-fs-btn';
  b.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg>';
  b.setAttribute('aria-label', '全屏查看此图');
  b.title = '全屏查看此图（Esc 关闭）';
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    container.__mmdOpenFs?.();
  });
  actions.appendChild(b);
  container.appendChild(actions);
  const hint = document.createElement('span');
  hint.className = 'mmd-zoom-hint';
  hint.setAttribute('aria-hidden', 'true');
  hint.textContent = '点击放大';
  container.appendChild(hint);
  if (!container.__mmdClickBound) {
    container.__mmdClickBound = true;
    container.addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest('.mmd-actions')) return;
      const sel = window.getSelection && window.getSelection();
      if (sel && sel.type === 'Range' && String(sel).trim()) return;
      e.preventDefault();
      e.stopPropagation();
      container.__mmdOpenFs?.();
    });
  }
};

// Markdown
MI.registerRenderer(['md', 'markdown'], ({ path, content }) => {
  const wrap = document.createElement('div');
  wrap.className = 'md-view';
  let html = '';
  const embeds = [];   // 嵌入笔记占位（parse 之后替换成内嵌卡片）
  let parsedLocation = null;
  // 以笔记所在目录为基准解析相对路径（与下面 img/a 的 resolveLocal 同一套规则；
  // 这里单独抽出来是因为嵌入块要在 resolveLocal 定义之前用到）
  const resolveRel = (rel) => {
    const parts = String(path || '').split(/[\\/]/);
    parts.pop();
    for (const seg of String(rel).split(/[\\/]/)) {
      if (!seg || seg === '.') continue;
      if (seg === '..') parts.pop();
      else parts.push(seg);
    }
    let p = parts.join(String(path || '').includes('\\') ? '\\' : '/');
    if (!/\.[A-Za-z0-9]{1,8}$/.test(p.split(/[\\/]/).pop() || '')) p += '.md';
    return p;
  };
  try {
    if (window.marked && window.marked.parse) {
      const locations = window.PreviewLocation?.start(content || '');
      let src = locations ? locations.text : content || '';
      // 脚注：先摘掉定义行（顺便跳过代码围栏）再交给 marked，避免它把 `[^1]:` 当链接引用定义
      src = stripAndCollectFootnotes(src, locations);
      const replaceSource = (pattern, replacement) => locations ? PreviewLocation.replace(locations, pattern, replacement) : src.replace(pattern, replacement);
      // 去掉内嵌的 <!DOCTYPE html> 等声明，避免在预览顶部显示成乱文本
      src = replaceSource(/<!DOCTYPE[^>]*>/gi, '');
      // Obsidian 风格 wiki 链接：[[笔记]] / [[笔记|别名]] / [[笔记#标题]] / ![[图片.png]] → 标准链接
      // ⚠ 显示文字与 live 侧必须一致：没写别名时只显示**笔记名**，`#标题` 不进 label
      //   （Obsidian 同款；早先直接把整串当 label，两种模式会显示得不一样）。
      // 嵌入笔记 ![[笔记]] / ![[笔记#标题]]（非图片）：先摘出来占位，parse 完再换成内嵌卡片
      // （直接转成 ![](笔记) 会变裂图 —— 实测，比不做还糟；文档 046 §2.4）。
      // ⚠ 行尾必须容忍 CRLF：文档常常是 CRLF 换行，多行模式下的 `$` 落在 `\r` 之前匹配不上
      //   → 整个嵌入占位替换会静默失效（实测：预览里一个嵌入卡片都没有）
      // ⚠ 占位符不能用 `\u0000`：`wrap.innerHTML = html` 时 HTML 解析器会把 NUL 直接丢掉，
      //   剩下 "EMBED0" 就再也匹配不上了（实测踩过）。用一个不可能出现在正文里的安全标记。
      src = replaceSource(/^[ \t]*!\[\[([^\]|#]+)(#[^\]|]*)?\]\][ \t]*\r?$/gm, (m, t, h) => {
        if (/\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i.test(t.trim())) return m;
        const key = 'MYIDEEMBEDPLACEHOLDER' + embeds.length + 'X';
        embeds.push({ target: t.trim(), heading: (h || '').replace(/^#/, '') });
        return key;
      });
      src = replaceSource(/!\[\[([^\]|#]+)(#[^\]|]*)?(\|([^\]]*))?\]\]/g, (m, t, _h, _p, alias) =>
        `![${/^\d+(?:x\d+)?$/.test(alias||'')?t+'|'+alias:(alias || t).trim()}](${(t + (_h || '')).trim()})`);
      src = replaceSource(/\[\[([^\]|#]+)(#[^\]|]*)?(\|([^\]]*))?\]\]/g, (m, t, h, _p, alias, offset) => {
        const next = `[${(alias || t).trim()}](${(t + (h || '')).trim()})`;
        return locations ? PreviewLocation.wiki(locations, m, t, alias, offset, next) : next;
      });
      parsedLocation = locations ? PreviewLocation.parse(locations) : null;
      html = parsedLocation ? parsedLocation.html : window.marked.parse(src, { breaks: true, gfm: true });
    } else {
      html = '<pre>' + (content || '') + '</pre>';
    }
  } catch (e) {
    html = '<pre>渲染错误: ' + String(e) + '</pre>';
  }
  wrap.innerHTML = html;
  // 嵌入笔记：把占位文本换成内嵌卡片（异步读盘 + 用同一套 md 渲染器渲染，深度限 1 层）
  if (embeds.length) {
    const nodes = [];
    const walker = document.createTreeWalker(wrap, NodeFilter.SHOW_TEXT);
    let n;
    const PH = /MYIDEEMBEDPLACEHOLDER(\d+)X/;
    while ((n = walker.nextNode())) {
      if (n.nodeValue && PH.test(n.nodeValue)) nodes.push(n);
    }
    nodes.forEach((tn) => {
      const parts = String(tn.nodeValue).split(/(MYIDEEMBEDPLACEHOLDER\d+X)/);
      if (parts.length < 2) return;
      const frag = document.createDocumentFragment();
      parts.forEach((part) => {
        const em = /^MYIDEEMBEDPLACEHOLDER(\d+)X$/.exec(part);
        if (!em) { if (part) frag.appendChild(document.createTextNode(part)); return; }
        const info = embeds[+em[1]];
        const box = document.createElement('div');
        box.className = 'md-embed';
        box.textContent = '载入中…';
        frag.appendChild(box);
        (async () => {
          try {
            const p = resolveRel(info.target);
            const r = await window.myIDE.fs.readFile(p);
            if (!r || typeof r.content !== 'string') throw new Error('读不到 ' + p);
            let content = r.content;
            if (info.heading) content = (MI.sliceMdSection ? MI.sliceMdSection(content, info.heading) : content);
            const inner = MI.renderFor({ path: p, name: p.split(/[\\/]/).pop(), ext: 'md' })({ path: p, name: p.split(/[\\/]/).pop(), ext: 'md', content });
            inner.classList.add('md-embed-body');
            box.innerHTML = '';
            box.appendChild(inner);
          } catch (e) {
            box.className = 'md-embed md-embed-err';
            box.textContent = '嵌入失败：' + info.target + '（' + ((e && e.message) || e) + '）';
          }
        })();
      });
      if (tn.parentNode) tn.parentNode.replaceChild(frag, tn);
    });
  }
  // Callout（Obsidian 的 > [!note] 提示块）：marked 只会把 `> [!note]` 当普通引用，
  // 这里后处理成容器 + 图标标题行 —— 与 live 侧（md-editor.js 的 CALLOUT_TYPES/CALLOUT_CLS）
  // 共用同一张类型表（MI.calloutMeta）与同一套 .co-* 颜色 class（styles.css），两边不会各写一套。
  wrap.querySelectorAll('blockquote').forEach((bq) => {
    const first = bq.firstElementChild;
    if (!first) return;
    const m = /^\s*\[!([A-Za-z]+)\][-+]?[ \t]*([\s\S]*)$/.exec(first.textContent || '');
    if (!m) return;
    const meta = MI.calloutMeta && MI.calloutMeta(m[1]);
    if (!meta) return;
    const raw = String(m[2] || '');
    // ⚠ marked 配了 `breaks: true` → 引用块里换行被渲染成 **<br> 元素**，textContent 里
    // 根本没有 `\n`（实测：标题会把后面的正文整段吞掉）。所以标题/正文必须按**首个 <br>**
    // 切分，而且要用 **DOM 节点**搬运正文 —— 早先版本把正文 toString() 出来再 textContent
    // 塞回去，正文里的 **加粗**/`代码`/换行全被抹平（截图里 callout 两行正文挤成一行）。
    let titleText = raw;
    const bodyNodes = [];
    const brs = [...first.querySelectorAll('br')];
    if (brs.length) {
      const rg = document.createRange();
      rg.setStart(first, 0); rg.setEndBefore(brs[0]);
      titleText = rg.toString().replace(/^\s*\[![A-Za-z]+\][-+]?[ \t]*/, '');
      // 标题行之后的节点整段搬走（保留 <strong>/<code>/<br> 原样）
      const frag = document.createDocumentFragment();
      let n = brs[0].nextSibling;
      while (n) { const next = n.nextSibling; frag.appendChild(n); n = next; }
      brs[0].remove();
      if (frag.childNodes.length) bodyNodes.push(frag);
    } else {
      const nl = raw.indexOf('\n');
      if (nl >= 0) titleText = raw.slice(0, nl);
    }
    titleText = titleText.trim();
    const box = document.createElement('div');
    box.className = 'md-callout ' + meta.cls;
    const title = document.createElement('div');
    title.className = 'md-callout-title';
    const ic = document.createElement('span');
    ic.className = 'co-ic';
    ic.textContent = meta.icon;
    const tx = document.createElement('span');
    tx.textContent = titleText || meta.title;
    title.appendChild(ic); title.appendChild(tx);
    // 引用块的其余内容（除首段）搬进 callout，标题行放最前
    const restNodes = [...bq.children].filter((c) => c !== first);
    // 首段里标题之后的正文 → 单独一个 <p>（节点级搬运，行内格式与换行都保留）
    if (bodyNodes.length) {
      const body = document.createElement('p');
      bodyNodes.forEach((n) => body.appendChild(n));
      restNodes.unshift(body);
    }
    box.appendChild(title);
    restNodes.forEach((n) => box.appendChild(n));
    bq.replaceWith(box);
  });
  // 脚注区：定义行已被块级扩展吃掉（渲染为空），这里在文末汇总成 Obsidian 同款脚注列表
  if (MI.renderFootnotes) MI.renderFootnotes(wrap);
  // 表格包一层滚动容器 + 方案 B 自动破框全宽 + 全屏查看 + TSV 复制（与 Live Preview .cm-md-table 同源）
  wrap.querySelectorAll('table').forEach((tbl) => {
    if (tbl.parentElement && tbl.parentElement.classList.contains('md-table-wrap')) return;
    const box = document.createElement('div');
    box.className = 'md-table-box';
    const holder = document.createElement('div');
    holder.className = 'md-table-wrap';
    const fadeL = document.createElement('div');
    fadeL.className = 'md-table-fade-l';
    fadeL.setAttribute('aria-hidden', 'true');
    const fadeR = document.createElement('div');
    fadeR.className = 'md-table-fade-r';
    fadeR.setAttribute('aria-hidden', 'true');

    tbl.parentNode.insertBefore(box, tbl);
    holder.appendChild(tbl);
    box.append(fadeL, fadeR, holder);

    const mode = MI.getTableMode();
    const info = MI.classifyTableCols(tbl, mode);
    if (info.isWide) box.classList.add('is-wide');
    MI.syncTableBleed(wrap);

    const tools = document.createElement('div');
    tools.className = 'md-table-tools';
    const wideBtn = document.createElement('button');
    wideBtn.type = 'button';
    wideBtn.className = 'md-table-btn md-table-wide-btn' + (info.isWide ? ' active' : '');
    wideBtn.hidden = !info.autoWide && !info.isWide && mode === 'auto';
    wideBtn.title = '切换宽表全宽 / 正文居中';
    wideBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h12M4.5 5.5L2 8l2.5 2.5M11.5 5.5L14 8l-2.5 2.5"/></svg><span>' + (info.isWide ? '全宽' : '切全宽') + '</span>';
    wideBtn.onclick = (e) => {
      e.stopPropagation();
      const on = box.classList.toggle('is-wide');
      wideBtn.classList.toggle('active', on);
      const sp = wideBtn.querySelector('span');
      if (sp) sp.textContent = on ? '全宽' : '切全宽';
      requestAnimationFrame(() => MI.syncTableScrollFade(box, holder));
    };
    tools.appendChild(wideBtn);
    const fsBtn = document.createElement('button');
    fsBtn.type = 'button';
    fsBtn.className = 'md-table-btn md-table-fs-btn';
    fsBtn.title = '全屏查看表格';
    fsBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5L9 7M2.5 13.5L7 9"/></svg><span>全屏</span>';
    fsBtn.onclick = (e) => {
      e.stopPropagation();
      MI.showTableFullscreen(tbl);
    };
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'md-table-btn md-table-copy-btn';
    copyBtn.title = '复制整表（TSV，可直接粘进 Excel）';
    copyBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="8.5" height="8.5" rx="1.5"/><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5"/></svg><span>复制</span>';
    copyBtn.onclick = async (e) => {
      e.stopPropagation();
      let ok = false;
      try { await MI.copyText(MI.tableToTsv(tbl)); ok = true; } catch {}
      const sp = copyBtn.querySelector('span');
      if (sp) sp.textContent = ok ? '已复制' : '失败';
      copyBtn.classList.toggle('is-ok', ok);
      setTimeout(() => { if (sp) sp.textContent = '复制'; copyBtn.classList.remove('is-ok'); }, 1200);
    };
    tools.append(fsBtn, copyBtn);
    box.appendChild(tools);

    const syncFade = () => MI.syncTableScrollFade(box, holder);
    holder.addEventListener('scroll', syncFade, { passive: true });
    if (window.ResizeObserver) {
      try { new ResizeObserver(syncFade).observe(holder); } catch {}
    }
    requestAnimationFrame(syncFade);
  });
  // 代码块语法高亮 + 复制/运行按钮（运行 = run:code IPC 写临时文件新开 cmd 执行）
  const RUNNABLE = ['js', 'javascript', 'node', 'py', 'python', 'bat', 'cmd', 'batch', 'powershell', 'ps1', 'pwsh', 'sh', 'bash'];
  wrap.querySelectorAll('pre code').forEach((el) => {
    if (window.hljs) { try { window.hljs.highlightElement(el); } catch {} }
    const lang = (el.className.match(/(?:language|lang)-([\w-]+)/) || [])[1] || '';
    const btn = document.createElement('span');
    btn.className = 'code-copy';
    btn.textContent = '复制';
    btn.onclick = () => {
      MI.copyText(el.innerText);
      btn.textContent = '已复制';
      setTimeout(() => { btn.textContent = '复制'; }, 1200);
    };
    const pre = el.parentElement;
    pre.style.position = 'relative';
    pre.insertBefore(btn, pre.firstChild);
    if (RUNNABLE.includes(lang.toLowerCase())) {
      const r = document.createElement('span');
      const runIcon = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:11px;height:11px;vertical-align:-1px;margin-right:3px"><path d="M5 3.5l7.5 4.5-7.5 4.5z"/></svg>运行';
      r.className = 'code-copy';
      r.innerHTML = runIcon;
      r.title = '在新 cmd 窗口中运行此代码块';
      r.style.marginRight = '4px';
      r.onclick = async () => {
        r.textContent = '启动中…';
        try {
          const res = await window.myIDE.shell.runCode(el.innerText, lang);
          if (res && res.error) { r.textContent = '失败'; MI.toast('运行失败: ' + res.error, 'err'); }
          else r.textContent = '已运行';
        } catch (e) {
          r.textContent = '失败';
          MI.toast('运行失败: ' + e, 'err');
        }
        setTimeout(() => { r.innerHTML = runIcon; }, 1500);
      };
      pre.insertBefore(r, pre.firstChild);
    }
  });
  // mermaid 图（```mermaid 围栏）：mermaid.render 转 SVG 替换代码块（支持方案 A 悬停/全屏排列切换）
  if (window.mermaid || window.VendorLoader) {
    const blocks = [...wrap.querySelectorAll('pre code.language-mermaid, pre code.lang-mermaid')];
    if (blocks.length) {
      blocks.forEach((el) => {
        const code = el.textContent;
        const pre = el.parentElement;
        const div = document.createElement('div');
        div.className = 'mermaid-box';
        div.dataset.mermaidSource = code;
        pre.replaceWith(div);
        let renderSeq = 0;
        const mountSvg = (modeId, svgHtml) => {
          div.innerHTML = svgHtml;
          const svgNode = [...div.children].find((n) => n.tagName && n.tagName.toLowerCase() === 'svg') || div.querySelector('svg');
          MI.attachMermaidFullscreen(div, svgNode, {
            code,
            mode: modeId,
            onRenderMode: (nextMode) => paint(nextMode),
            onApplySvg: (nextMode, nextSvgHtml) => mountSvg(nextMode, nextSvgHtml),
          });
        };
        const paint = async (targetMode) => {
          const seq = ++renderSeq;
          const modeId = targetMode ? MI.MermaidLayout.setMode(code, targetMode) : MI.MermaidLayout.getMode(code);
          try {
            const svg = await MI.MermaidLayout.render(code, modeId);
            if (seq !== renderSeq || !div.isConnected) return;
            mountSvg(modeId, svg);
          } catch (e) {
            if (seq !== renderSeq) return;
            // 首次渲染失败：显示源码（可读可改），不吞错；切排列失败保留当前图
            if (targetMode) { MI.toast && MI.toast('切换排列失败: ' + String((e && e.message) || e), 'err'); return; }
            const pre2 = document.createElement('pre');
            pre2.className = 'mermaid-err';
            pre2.textContent = 'mermaid 渲染失败:\n' + code + '\n\n' + String((e && e.message) || e);
            div.replaceWith(pre2);
          }
        };
        paint();
      });
    }
  }
  // 图片相对路径 → 本地文件（以笔记所在目录为基准；交给浏览器规范化编码，避免双重编码）
  wrap.querySelectorAll('img').forEach((img) => {
    const src = (img.getAttribute('src') || '').trim();
    // 加载失败（路径错 / 网络图 404）：不显示裂图，改成虚线占位框 ——
    // 与 live 的 .cm-md-img-broken 同款（两种模式都得看得出"这里本来有张图"）
    img.addEventListener('error', () => {
      if (img.dataset.brokenHandled) return;
      img.dataset.brokenHandled = '1';
      const ph = document.createElement('span');
      ph.className = 'md-img-broken';
      ph.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="vertical-align:-2px;margin-right:4px"><rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="5.5" cy="6.5" r="1"/><path d="M2.5 11.5l3-3 2.5 2.5 2-2 3.5 2.5"/></svg>';
      ph.appendChild(document.createTextNode(img.getAttribute('alt') || src));
      img.replaceWith(ph);
    });
    if (!src || /^(https?:|data:|blob:|file:)/i.test(src)) return;
    const baseDir = String(path || '').split(/[\\/]/);
    baseDir.pop(); // 去掉文件名，保留所在目录
    for (const seg of src.split(/[\\/]/)) {
      if (!seg || seg === '.') continue;
      if (seg === '..') baseDir.pop();
      else baseDir.push(seg);
    }
    img.src = 'file:///' + baseDir.join('/');
  });
  // 空文字链接 [](url)：marked 会渲染成没有任何文字的 <a>（页面上那一截直接消失），
  // 而 live 侧显示 URL —— 统一成显示 URL（Obsidian 同款，标签为空时不丢信息）
  wrap.querySelectorAll('a').forEach((a) => {
    if (!a.textContent.trim()) a.textContent = a.getAttribute('href') || '';
  });
  // 图片点击 → 全屏查看（lightbox：滚轮缩放/拖动平移/Esc 关闭）
  wrap.querySelectorAll('img').forEach((img) => {
    window.MarkdownImages?.bind(img);
    img.title = '点击全屏查看';
    img.addEventListener('click', (e) => {
      e.preventDefault();
      MI.showImgLightbox(img.src, img.alt);
    });
  });
  // 链接跳转：外链 → 系统浏览器；相对路径 → 打开本地文件；#锚点 → 页内滚动
  const resolveLocal = (rel) => {
    const base = String(path || '');
    const sep = base.includes('\\') ? '\\' : '/';
    const parts = base.split(/[\\/]/);
    parts.pop(); // 去掉文件名，保留所在目录
    for (const seg of rel.split(/[\\/]/)) {
      if (!seg || seg === '.') continue;
      if (seg === '..') parts.pop();
      else parts.push(seg);
    }
    return parts.join(sep);
  };
  wrap.querySelectorAll('a').forEach((a) => {
    a.addEventListener('click', (e) => {
      const href = a.getAttribute('href') || '';
      if (!href) return;
      e.preventDefault();
      e.stopPropagation();
      if (/^(https?:|mailto:)/i.test(href)) {
        if (window.myIDE && window.myIDE.shell) window.myIDE.shell.openExternal(href);
        return;
      }
      const hashIdx = href.indexOf('#');
      const filePart = hashIdx >= 0 ? href.slice(0, hashIdx) : href;
      const anchor = hashIdx >= 0 ? href.slice(hashIdx + 1) : '';
      if (!filePart) { scrollToAnchor(wrap, anchor); return; }
      let target = resolveLocal(filePart);
      // wiki 风格无扩展名 → 默认按 .md 打开（Obsidian 习惯）
      if (target && !/\.[A-Za-z0-9]{1,8}$/.test(target.split(/[\\/]/).pop() || target)) target += '.md';
      if (window.Viewer) Viewer.openFile(target);
      if (anchor) setTimeout(() => scrollToAnchor(document.querySelector('#viewer .md-view'), anchor), 300);
    });
  });
  if (parsedLocation) PreviewLocation.bind(wrap, parsedLocation);
  return wrap;
});

// HTML 独立源预览：srcdoc 会继承宿主 CSP，内联脚本与交互无法正常执行。
MI.registerRenderer(['html', 'htm'], ({ path, content,htmlDiskPreview }) => {
  const frame = document.createElement('iframe');
  frame.className = 'html-frame';frame.title='HTML 预览';
  frame.sandbox = 'allow-scripts allow-modals allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-downloads allow-pointer-lock';
  frame.allow = 'fullscreen';
  let disposed=false,lease=null;
  frame.previewDispose=()=>{disposed=true;if(lease)window.myIDE.htmlPreview.close(lease);};
  let src=String(content||'').replace(/^\uFEFF/,'').replace(/^\s*< ?!DOCTYPE/i,'<!DOCTYPE');
  // 放在末尾，保留 DOCTYPE 的首 token 位置和页面原有的相对资源基准。
  src+='<scr'+'ipt>document.addEventListener("keydown",function(e){parent.postMessage({__myideKey:1,key:e.key,code:e.code,repeat:e.repeat,isComposing:e.isComposing,ctrlKey:e.ctrlKey,shiftKey:e.shiftKey,altKey:e.altKey,metaKey:e.metaKey},"*");});<\/scr'+'ipt>';
  frame.previewReady=window.myIDE.htmlPreview.open({path,...(htmlDiskPreview?{disk:true}:{content:src}),root:window.App?.root||''}).then(result=>{
    if(!result?.ok)throw Error(result?.error||'HTML 预览加载失败');
    lease=result.id;
    if(disposed){window.myIDE.htmlPreview.close(lease);return;}
    frame.src=result.url;
  }).catch(error=>{if(!disposed){MI.toast(error.message,'err');const message=document.createElement('div');message.className='viewer-msg';message.textContent='预览未载入';frame.replaceWith(message);}return {ok:false,error:error.message};});
  return frame;
});

// JSON → 美化后的只读文本（可切源码编辑）
MI.registerRenderer(['json'], ({ content }) => {
  try { return JSON.stringify(JSON.parse(content), null, 2); } catch { return content; }
});

// 图片（解码交给 Chromium，零依赖；工具条缩放/适应/全屏见 MI.buildImageViewer）
MI.registerRenderer(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico'], ({ path }) => {
  return MI.buildImageViewer('file:///' + String(path).split('\\').join('/'), '图片预览');
});

// 视频（Chromium 解码，零依赖）
MI.registerRenderer(['mp4', 'webm', 'ogv', 'm4v', 'mkv', 'mov'], ({ path }) => {
  const wrap = document.createElement('div');
  wrap.className = 'media-view';
  const v = document.createElement('video');
  v.controls = true;
  v.src = 'file:///' + String(path).split('\\').join('/');
  wrap.appendChild(v);
  return wrap;
});

// 音频（Chromium 解码，零依赖）
MI.registerRenderer(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac'], ({ path }) => {
  const wrap = document.createElement('div');
  wrap.className = 'media-view audio';
  const a = document.createElement('audio');
  a.controls = true;
  a.src = 'file:///' + String(path).split('\\').join('/');
  wrap.appendChild(a);
  return wrap;
});

// PDF（Chromium 内置查看器 + 书架页码记忆/书签/快速笔记联动）
function countPdfPagesFromBuffer(buffer) {
  if (!buffer) return null;
  try {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    let raw = '';
    const limit = Math.min(bytes.length, 8 * 1024 * 1024);
    for (let i = 0; i < limit; i += 32768) {
      raw += String.fromCharCode(...bytes.subarray(i, Math.min(limit, i + 32768)));
    }
    if (!raw.startsWith('%PDF-')) return null;
    const pageMatches = raw.match(/\/Type\s*\/Page(?![a-zA-Z0-9])/g);
    if (pageMatches && pageMatches.length > 0) return pageMatches.length;
    let maxCount = 0;
    for (const m of raw.matchAll(/\/Type\s*\/Pages\b[\s\S]{0,240}?\/Count\s+(\d+)/g)) {
      const n = parseInt(m[1], 10);
      if (n > maxCount) maxCount = n;
    }
    return maxCount > 0 ? maxCount : null;
  } catch {
    return null;
  }
}

MI.registerRenderer(['pdf'], ({ path, buffer }) => {
  const shell = document.createElement('div');
  shell.className = 'pdf-reader-shell';
  shell.dataset.pdfPath = path;

  const baseUrl = 'file:///' + String(path).split('\\').join('/');
  const saved = window.Reader?.getPdfState?.(path) || { index: 0, total: null, bookmarks: [] };
  const pendingIdx = window.Reader?.consumePendingPdfPage?.(path);
  let currentIndex = pendingIdx != null ? pendingIdx : (saved.index || 0);
  let totalPages = saved.total || countPdfPagesFromBuffer(buffer) || null;

  const bar = document.createElement('div');
  bar.className = 'pdf-reader-bar';
  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'reader-button';
  prevBtn.textContent = '上一页';
  const pageInput = document.createElement('input');
  pageInput.type = 'number';
  pageInput.min = '1';
  pageInput.className = 'pdf-page-input';
  pageInput.setAttribute('aria-label', 'PDF 当前页码');
  const totalSpan = document.createElement('span');
  totalSpan.className = 'pdf-page-total';
  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'reader-button';
  nextBtn.textContent = '下一页';
  const spacer = document.createElement('span');
  spacer.className = 'pdf-bar-spacer';
  const markBtn = document.createElement('button');
  markBtn.type = 'button';
  markBtn.className = 'reader-button';
  markBtn.textContent = '书签';
  const noteBtn = document.createElement('button');
  noteBtn.type = 'button';
  noteBtn.className = 'reader-button';
  noteBtn.textContent = '快速笔记';
  bar.append(prevBtn, pageInput, totalSpan, nextBtn, spacer, markBtn, noteBtn);

  const frameWrap = document.createElement('div');
  frameWrap.className = 'pdf-frame-wrap';
  const frame = document.createElement('iframe');
  frame.className = 'html-frame';
  frameWrap.append(frame);

  const noteDrawer = document.createElement('div');
  noteDrawer.className = 'pdf-note-drawer';
  noteDrawer.hidden = true;
  noteDrawer.innerHTML =
    '<div class="pdf-note-head"><strong>PDF 快速笔记</strong><button type="button" class="reader-button" data-pdf-note-close>关闭</button></div>' +
    '<div class="pdf-note-list"></div>' +
    '<div class="pdf-note-compose"><textarea rows="3" placeholder="记录当前页的想法…"></textarea><button type="button" class="reader-button pdf-note-save">保存到当前页</button></div>';

  shell.append(bar, frameWrap, noteDrawer);

  function syncUi(reloadFrame = true) {
    if (totalPages && currentIndex >= totalPages) currentIndex = totalPages - 1;
    if (currentIndex < 0) currentIndex = 0;
    pageInput.value = String(currentIndex + 1);
    if (totalPages) pageInput.max = String(totalPages);
    totalSpan.textContent = totalPages ? '/ ' + totalPages + ' 页' : '页';
    prevBtn.disabled = currentIndex <= 0;
    nextBtn.disabled = !!totalPages && currentIndex >= totalPages - 1;
    if (reloadFrame) {
      frame.src = baseUrl + (currentIndex > 0 ? '#page=' + (currentIndex + 1) : '');
    }
  }

  function gotoPage(nextIdx) {
    currentIndex = Math.max(0, Number.isSafeInteger(nextIdx) ? nextIdx : (parseInt(nextIdx, 10) || 0));
    syncUi(true);
    window.Reader?.syncPdfProgress?.(path, currentIndex, totalPages);
  }
  shell.__pdfGoto = gotoPage;

  prevBtn.onclick = () => gotoPage(currentIndex - 1);
  nextBtn.onclick = () => gotoPage(currentIndex + 1);
  pageInput.onchange = () => gotoPage((parseInt(pageInput.value, 10) || 1) - 1);
  markBtn.onclick = () => {
    try {
      window.Reader?.addPdfBookmark?.(path, currentIndex);
    } catch (err) {
      window.MI?.toast?.(err.message, 'err');
    }
  };

  async function refreshPdfNotes() {
    const listEl = noteDrawer.querySelector('.pdf-note-list');
    listEl.replaceChildren();
    const ctx = window.Reader?.notesContext?.({ path });
    if (!ctx || !window.myIDE?.reader?.notesRead) {
      listEl.textContent = '请将 PDF 放入书库工作区后保存笔记';
      return;
    }
    const res = await window.myIDE.reader.notesRead(ctx.root, ctx.book);
    const notes = res?.ok ? (res.notes || []) : [];
    if (!notes.length) {
      listEl.textContent = '暂无笔记，可在下方输入并保存到当前页';
      return;
    }
    for (const n of notes) {
      const row = document.createElement('div');
      row.className = 'pdf-note-item';
      const meta = document.createElement('small');
      meta.textContent = n.source?.chapterTitle || ('第 ' + ((n.source?.index || 0) + 1) + ' 页');
      const jump = document.createElement('button');
      jump.type = 'button';
      jump.className = 'reader-button';
      jump.textContent = '跳至该页';
      jump.onclick = () => gotoPage(n.source?.index || 0);
      const body = document.createElement('p');
      body.textContent = n.body || n.title || '';
      row.append(meta, body, jump);
      listEl.append(row);
    }
  }

  noteBtn.onclick = () => {
    noteDrawer.hidden = !noteDrawer.hidden;
    if (!noteDrawer.hidden) void refreshPdfNotes();
  };
  noteDrawer.querySelector('[data-pdf-note-close]').onclick = () => { noteDrawer.hidden = true; };
  noteDrawer.querySelector('.pdf-note-save').onclick = async () => {
    const ta = noteDrawer.querySelector('textarea');
    const body = ta.value.trim();
    if (!body) return;
    const ctx = window.Reader?.notesContext?.({ path });
    if (!ctx || !window.myIDE?.reader?.notesRead || !window.myIDE?.reader?.notesSave) {
      window.MI?.toast?.('请将 PDF 放入书库工作区后再保存笔记', 'err');
      return;
    }
    const readRes = await window.myIDE.reader.notesRead(ctx.root, ctx.book);
    if (!readRes?.ok) { window.MI?.toast?.(readRes?.error || '读取笔记失败', 'err'); return; }
    const nextNotes = [{
      id: (window.crypto?.randomUUID ? window.crypto.randomUUID() : 'n-' + Date.now()),
      kind: 'note',
      title: '第 ' + (currentIndex + 1) + ' 页笔记',
      body: body.slice(0, 10000),
      quote: '',
      source: { index: currentIndex, version: ctx.version, chapterTitle: '第 ' + (currentIndex + 1) + ' 页', anchor: { block: 0, fraction: 0 } },
      created: Date.now(),
      updated: Date.now(),
    }, ...(readRes.notes || [])];
    const saveRes = await window.myIDE.reader.notesSave(ctx.root, ctx.book, nextNotes, readRes.version);
    if (!saveRes?.ok) { window.MI?.toast?.(saveRes?.error || '保存笔记失败', 'err'); return; }
    ta.value = '';
    window.Reader?.invalidateAllNotesCache?.();
    await refreshPdfNotes();
  };

  syncUi(true);
  if (totalPages) {
    window.Reader?.syncPdfProgress?.(path, currentIndex, totalPages);
  } else if (window.myIDE?.fs?.readBuffer) {
    window.myIDE.fs.readBuffer(path).then(res => {
      if (!shell.isConnected || !res?.buffer) return;
      const detected = countPdfPagesFromBuffer(res.buffer);
      if (detected) {
        totalPages = detected;
        syncUi(false);
        window.Reader?.syncPdfProgress?.(path, currentIndex, totalPages);
      }
    }).catch(() => {});
  }
  return shell;
});

// ---------- Office 预览（docx / xlsx / pptx，只读）----------
// 统一骨架：同步返回滚动容器（loading 态），内部异步 readBuffer → 前端库渲染；
// 失败 → 错误信息 + 重试（容器销毁时仍在跑的异步结果直接丢弃）
function officeShell(kind) {
  const wrap = document.createElement('div');
  wrap.className = 'office-view office-' + kind; // 顶层滚动容器：renderView 滚动恢复自动生效
  const status = document.createElement('div');
  status.className = 'office-status';
  status.textContent = '正在加载…';
  wrap.appendChild(status);
  return { wrap, status };
}
function officeFail(status, msg, retry) {
  status.className = 'office-status office-err';
  status.textContent = '';
  const p = document.createElement('div');
  p.textContent = '预览失败: ' + msg;
  const btn = document.createElement('button');
  btn.className = 'vt-btn office-retry';
  btn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.5L13 6"/><path d="M13 3v3h-3"/></svg>重试';
  btn.onclick = retry;
  status.append(p, btn);
}
async function officeLoad(path) {
  const r = await window.myIDE.fs.readBuffer(path);
  if (r && r.error) throw new Error(r.error);
  if (r && r.tooLarge) throw new Error('文件过大（' + Math.round(r.size / 1048576) + ' MB），超出 50MB 预览上限');
  if (!r || !r.buffer) throw new Error('无法读取文件内容');
  return r.buffer;
}

// Word（.docx）：docx-preview 渲染 + 缺失页边距/边框补齐 + 缩放/适应宽度/目录/纸张深色切换 + 图片灯箱
// useBase64URL：图片/字体走 data: URL（CSP 已放行），容器销毁时无 blob URL 泄漏
const DOCX_ZOOM_KEY = 'myide-docx-zoom';
const DOCX_THEME_KEY = 'myide-docx-theme';
const DOCX_MIN_ZOOM = 0.5;
const DOCX_MAX_ZOOM = 2.5;
const DOCX_ZOOM_STEP = 0.1;

function loadDocxZoomPref() {
  try {
    const raw = JSON.parse(localStorage.getItem(DOCX_ZOOM_KEY) || 'null');
    if (raw && raw.mode === 'fit') return { mode: 'fit', scale: 1 };
    if (raw && typeof raw.scale === 'number' && Number.isFinite(raw.scale)) {
      return { mode: 'manual', scale: Math.max(DOCX_MIN_ZOOM, Math.min(DOCX_MAX_ZOOM, raw.scale)) };
    }
  } catch {}
  return { mode: 'manual', scale: 1 };
}
function saveDocxZoomPref(pref) {
  try { localStorage.setItem(DOCX_ZOOM_KEY, JSON.stringify(pref)); } catch {}
}
function loadDocxThemePref() {
  try {
    const v = localStorage.getItem(DOCX_THEME_KEY);
    if (v === 'dark' || v === 'paper') return v;
  } catch {}
  return 'paper';
}
function saveDocxThemePref(theme) {
  try { localStorage.setItem(DOCX_THEME_KEY, theme); } catch {}
}
function parseRgbChannels(color) {
  const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(String(color || '').trim());
  if (!m) return null;
  const a = m[4] === undefined ? 1 : Number(m[4]);
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a };
}
function isLightNonWhiteBg(color) {
  const c = parseRgbChannels(color);
  if (!c || c.a < 0.05) return false;
  if (c.r >= 248 && c.g >= 248 && c.b >= 248) return false;
  return (c.r + c.g + c.b) / 3 >= 185;
}
function isDarkInkColor(color) {
  const c = parseRgbChannels(color);
  if (!c || c.a < 0.1) return false;
  const maxC = Math.max(c.r, c.g, c.b), minC = Math.min(c.r, c.g, c.b);
  // 仅标记接近纯黑/深灰的中性文字，保留蓝色/绿色/橙色等强调色
  return maxC <= 95 && (maxC - minC) <= 28;
}

function polishDocxDom(body, docName) {
  const sections = [...body.querySelectorAll('section.docx')];
  for (const sec of sections) {
    // 飞书/Pandoc 等导出的 .docx 常省略 <w:pgMar>，docx-preview 会渲染成 0px 内边距导致文字贴边；
    // 补齐标准 Word A4 页边距，使其与 Word/WPS 观感一致。
    const hasInlinePad = !!(sec.style.paddingTop || sec.style.paddingRight || sec.style.paddingBottom || sec.style.paddingLeft);
    if (!hasInlinePad) sec.classList.add('docx-default-margins');
    else {
      const cs = window.getComputedStyle ? getComputedStyle(sec) : null;
      if (cs && parseFloat(cs.paddingLeft) < 6 && parseFloat(cs.paddingRight) < 6) {
        sec.classList.add('docx-default-margins');
      }
    }
  }

  // 补齐省略 w:sz 导致丢失的提示框/表格边框，并给纯色块提示框补充舒适内边距
  for (const tbl of body.querySelectorAll('table')) {
    const rows = tbl.rows;
    if (!rows || !rows.length) continue;
    const csTbl = window.getComputedStyle ? getComputedStyle(tbl) : null;
    if (rows.length === 1 && rows[0].cells.length === 1) {
      const cell = rows[0].cells[0];
      const csCell = window.getComputedStyle ? getComputedStyle(cell) : null;
      const bg = cell.style.backgroundColor || csCell?.backgroundColor || '';
      if (isLightNonWhiteBg(bg)) {
        cell.setAttribute('data-docx-tinted', '1');
        const noBorder = !(parseFloat(csCell?.borderTopWidth) >= 0.5) && !(parseFloat(csTbl?.borderTopWidth) >= 0.5);
        if (noBorder) tbl.classList.add('docx-callout-box');
        const padLeft = parseFloat(cell.style.paddingLeft || csCell?.paddingLeft);
        const padTop = parseFloat(cell.style.paddingTop || csCell?.paddingTop);
        if (!(padLeft >= 10) || !(padTop >= 8)) cell.classList.add('docx-callout-pad');
      }
    } else {
      const firstCell = rows[0].cells[0];
      const csCell = firstCell && window.getComputedStyle ? getComputedStyle(firstCell) : null;
      const hasAnyBorder = (csTbl && parseFloat(csTbl.borderTopWidth) >= 0.5) || (csCell && parseFloat(csCell.borderTopWidth) >= 0.5);
      if (!hasAnyBorder) tbl.classList.add('docx-soft-table');
      for (const td of tbl.querySelectorAll('td, th')) {
        const bg = td.style.backgroundColor || (window.getComputedStyle ? getComputedStyle(td).backgroundColor : '');
        if (isLightNonWhiteBg(bg)) td.setAttribute('data-docx-tinted', '1');
      }
    }
  }

  // 排版呼吸感：对行高过紧（<1.38）的正文段落提供舒适行高，对深色模式下近黑文字打标以便反白适配
  for (const p of body.querySelectorAll('section.docx p')) {
    const text = (p.textContent || '').trim();
    if (text && window.getComputedStyle) {
      const cs = getComputedStyle(p);
      const fs = parseFloat(cs.fontSize) || 14;
      const lh = parseFloat(cs.lineHeight);
      if (Number.isFinite(lh) && lh / fs < 1.38 && fs <= 22) p.classList.add('docx-relax-lh');
      if (parseFloat(cs.marginBottom) < 2 && parseFloat(cs.marginTop) < 2) p.classList.add('docx-relax-gap');
    }
  }
  for (const el of body.querySelectorAll('section.docx [style*="color"]')) {
    if (isDarkInkColor(el.style.color)) el.setAttribute('data-docx-dark-ink', '1');
  }

  // 文档内嵌图片支持点击全屏灯箱缩放/拖拽查看
  const imgs = [...body.querySelectorAll('img')];
  for (const img of imgs) {
    img.classList.add('docx-img');
    img.title = img.title || '点击放大查看原图';
    img.tabIndex = 0;
    img.setAttribute('role', 'button');
    const openImg = (e) => {
      e.stopPropagation();
      const src = img.currentSrc || img.src;
      if (src && typeof MI.showImgLightbox === 'function') MI.showImgLightbox(src, img.alt || docName || '图片预览');
    };
    img.addEventListener('click', openImg);
    img.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openImg(e); }
    });
  }

  return { pageCount: Math.max(1, sections.length), imageCount: imgs.length };
}

function extractDocxHeadings(body) {
  const out = [];
  const seen = new Set();
  const nodes = body.querySelectorAll('section.docx h1, section.docx h2, section.docx h3, section.docx h4, section.docx p');
  for (const el of nodes) {
    if (el.closest('table, header, footer')) continue;
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 70) continue;
    const tag = el.tagName;
    const cls = String(el.className || '');
    let level = 0;
    if (/^H([1-4])$/.test(tag)) level = Number(tag[1]);
    else if (/(?:^|\s)docx[_-]?(?:heading|h)([1-4])\b/i.test(cls)) level = Number(RegExp.$1);
    else if (/(?:^|\s)docx_([1-4])\b/.test(cls)) level = Number(RegExp.$1);
    else {
      const firstSpan = el.querySelector('span');
      const cs = window.getComputedStyle ? getComputedStyle(firstSpan || el) : null;
      const fs = cs ? parseFloat(cs.fontSize) || 0 : 0;
      const fw = cs ? parseInt(cs.fontWeight, 10) || 400 : 400;
      if (fs >= 20) level = 1;
      else if (fs >= 16.5 && fw >= 600) level = 2;
      else if (fw >= 600 && /^(\d+(\.\d+)?[、.\s]|[一二三四五六七八九十]+[、.])/.test(text) && text.length <= 42) level = 2;
    }
    if (!level) continue;
    const key = level + ':' + text;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ el, text, level });
    if (out.length >= 80) break;
  }
  return out;
}

function mountDocxToolbar(wrap, body, meta) {
  wrap.querySelector('.docx-toolbar')?.remove();
  const bar = document.createElement('div');
  bar.className = 'docx-toolbar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Word 文档查看控制');

  const headings = extractDocxHeadings(body);
  wrap._docxHeadings = headings.map((h, idx) => {
    h.el.classList.add('docx-heading-anchor');
    return { level: h.level, text: h.text, line: idx + 1, key: 'docx:' + idx + ':' + h.text, docxEl: h.el };
  });
  const metaParts = [meta.pageCount + ' 页'];
  if (meta.imageCount > 0) metaParts.push(meta.imageCount + ' 张图');

  bar.innerHTML =
    `<div class="docx-tb-left">` +
      `<span class="docx-page-meta">${metaParts.join(' · ')}</span>` +
    `</div>` +
    `<div class="docx-tb-right">` +
      `<div class="docx-zoom-group" role="group" aria-label="缩放控制">` +
        `<button type="button" class="docx-tb-icon docx-zoom-out" title="缩小 (Ctrl+- / Ctrl+滚轮)" aria-label="缩小"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9"/></svg></button>` +
        `<button type="button" class="docx-zoom-val" title="点击重置为 100%" aria-label="重置缩放">100%</button>` +
        `<button type="button" class="docx-tb-icon docx-zoom-in" title="放大 (Ctrl+= / Ctrl+滚轮)" aria-label="放大"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg></button>` +
      `</div>` +
      `<button type="button" class="docx-tb-btn docx-fit-btn" aria-pressed="false" title="自动缩放适应当前视口宽度">适应宽度</button>` +
      `<span class="docx-tb-sep" aria-hidden="true"></span>` +
      `<button type="button" class="docx-tb-btn docx-theme-btn" title="切换纸张 / 深色阅读底色"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M12.8 9.6A5.2 5.2 0 0 1 6.4 3.2a5.2 5.2 0 1 0 6.4 6.4z"/></svg><span class="docx-theme-label">纸张</span></button>` +
    `</div>`;

  wrap.insertBefore(bar, body);

  // 主题模式（纸张 / 深色护眼）
  let theme = loadDocxThemePref();
  const themeBtn = bar.querySelector('.docx-theme-btn');
  const themeLabel = bar.querySelector('.docx-theme-label');
  const applyTheme = (next, persist = false) => {
    theme = next === 'dark' ? 'dark' : 'paper';
    wrap.dataset.docxTheme = theme;
    themeBtn.classList.toggle('is-active', theme === 'dark');
    themeBtn.setAttribute('aria-pressed', String(theme === 'dark'));
    themeLabel.textContent = theme === 'dark' ? '深色' : '纸张';
    if (persist) saveDocxThemePref(theme);
  };
  applyTheme(theme, false);
  themeBtn.onclick = () => applyTheme(theme === 'dark' ? 'paper' : 'dark', true);

  // 缩放控制（原生布局 zoom：文字矢量锐利、滚轮/按钮/适应宽度无缝联动）
  const outBtn = bar.querySelector('.docx-zoom-out');
  const inBtn = bar.querySelector('.docx-zoom-in');
  const valBtn = bar.querySelector('.docx-zoom-val');
  const fitBtn = bar.querySelector('.docx-fit-btn');
  const firstSec = body.querySelector('section.docx');
  let naturalWidth = 794;
  if (firstSec) {
    const prevZoom = body.style.zoom;
    body.style.zoom = '1';
    const w = firstSec.offsetWidth || parseFloat(getComputedStyle(firstSec).width);
    body.style.zoom = prevZoom;
    if (w && w > 240) naturalWidth = w;
  }

  let zoomPref = loadDocxZoomPref();
  let curScale = zoomPref.scale || 1;
  const clampZoom = v => Math.round(Math.max(DOCX_MIN_ZOOM, Math.min(DOCX_MAX_ZOOM, v)) * 100) / 100;

  const computeFitScale = () => {
    const avail = (wrap.clientWidth || 900) - 64;
    if (!(avail > 200)) return 1;
    return clampZoom(Math.max(0.55, Math.min(1.8, avail / naturalWidth)));
  };

  const applyZoom = (nextScale, { mode = 'manual', persist = true } = {}) => {
    zoomPref = { mode, scale: mode === 'fit' ? computeFitScale() : clampZoom(nextScale) };
    curScale = zoomPref.scale;
    body.style.zoom = String(curScale);
    wrap.dataset.docxZoom = String(Math.round(curScale * 100));
    valBtn.textContent = Math.round(curScale * 100) + '%';
    outBtn.disabled = curScale <= DOCX_MIN_ZOOM + 0.001;
    inBtn.disabled = curScale >= DOCX_MAX_ZOOM - 0.001;
    fitBtn.classList.toggle('is-active', mode === 'fit');
    fitBtn.setAttribute('aria-pressed', String(mode === 'fit'));
    if (persist) saveDocxZoomPref(mode === 'fit' ? { mode: 'fit' } : { mode: 'manual', scale: curScale });
  };

  applyZoom(zoomPref.scale, { mode: zoomPref.mode, persist: false });
  outBtn.onclick = () => applyZoom(curScale - DOCX_ZOOM_STEP, { mode: 'manual' });
  inBtn.onclick = () => applyZoom(curScale + DOCX_ZOOM_STEP, { mode: 'manual' });
  valBtn.onclick = () => applyZoom(1, { mode: 'manual' });
  fitBtn.onclick = () => {
    if (zoomPref.mode === 'fit') applyZoom(1, { mode: 'manual' });
    else applyZoom(computeFitScale(), { mode: 'fit' });
  };

  // Ctrl + 滚轮平滑缩放（围绕鼠标位置锚定滚动偏移）
  const onWheel = (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const prev = curScale;
    const delta = e.deltaY < 0 ? DOCX_ZOOM_STEP : -DOCX_ZOOM_STEP;
    const rect = wrap.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const docX = (wrap.scrollLeft + px) / prev;
    const docY = (wrap.scrollTop + py) / prev;
    applyZoom(prev + delta, { mode: 'manual' });
    if (curScale !== prev) {
      wrap.scrollLeft = Math.max(0, docX * curScale - px);
      wrap.scrollTop = Math.max(0, docY * curScale - py);
    }
  };
  const onKeydown = (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (e.key === '=' || e.key === '+') { e.preventDefault(); e.stopPropagation(); applyZoom(curScale + DOCX_ZOOM_STEP, { mode: 'manual' }); }
    else if (e.key === '-') { e.preventDefault(); e.stopPropagation(); applyZoom(curScale - DOCX_ZOOM_STEP, { mode: 'manual' }); }
    else if (e.key === '0') { e.preventDefault(); e.stopPropagation(); applyZoom(1, { mode: 'manual' }); }
  };
  // 滚动时同步高亮左侧大纲当前所在章节
  let scrollRaf = 0;
  const onScroll = () => {
    if (scrollRaf || !wrap._docxHeadings?.length) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      if (!wrap.isConnected) return;
      const topEdge = wrap.getBoundingClientRect().top + 68;
      let activeLine = 1;
      for (const h of wrap._docxHeadings) {
        const r = h.docxEl?.getBoundingClientRect?.();
        if (r && r.top <= topEdge) activeLine = h.line;
        else if (r && r.top > topEdge) break;
      }
      window.Outline?.followCursor?.(activeLine);
    });
  };
  if (wrap._docxCleanup) wrap._docxCleanup();
  wrap.addEventListener('wheel', onWheel, { passive: false });
  wrap.addEventListener('keydown', onKeydown);
  wrap.addEventListener('scroll', onScroll, { passive: true });

  let ro = null;
  if (typeof ResizeObserver === 'function') {
    ro = new ResizeObserver(() => {
      if (!wrap.isConnected) { ro?.disconnect(); return; }
      if (zoomPref.mode === 'fit') applyZoom(computeFitScale(), { mode: 'fit', persist: false });
    });
    ro.observe(wrap);
  }

  wrap._docxCleanup = () => {
    if (scrollRaf) { cancelAnimationFrame(scrollRaf); scrollRaf = 0; }
    wrap.removeEventListener('wheel', onWheel);
    wrap.removeEventListener('keydown', onKeydown);
    wrap.removeEventListener('scroll', onScroll);
    ro?.disconnect();
  };
}

MI.registerRenderer(['docx'], ({ path, name, buffer }) => {
  const { wrap, status } = officeShell('docx');
  wrap.tabIndex = -1;
  wrap.dataset.docxPath = path || '';
  const run = async () => {
    await Promise.resolve();
    status.className = 'office-status';
    status.textContent = '正在解析文档…';
    try {
      const buf = buffer || await officeLoad(path);
      if (window.VendorLoader) await VendorLoader.load('docx');
      if (!window.docxPreview) throw new Error('docx 渲染库未加载');
      wrap._docxCleanup?.();
      wrap.querySelector('.docx-toolbar')?.remove();
      const stale = wrap.querySelector('.docx-body');
      if (stale) stale.remove(); // 重试时清掉旧内容
      const body = document.createElement('div');
      body.className = 'docx-body';
      wrap.appendChild(body);
      await MI.perf('office.docx ' + name, () => window.docxPreview.renderAsync(buf, body, null, {
        className: 'docx',
        inWrapper: true,
        breakPages: true,
        ignoreLastRenderedPageBreak: true,
        useBase64URL: true,
      }), 500);
      status.remove();
      const meta = polishDocxDom(body, name);
      mountDocxToolbar(wrap, body, meta);
      if (window.Outline?.refresh && window.Viewer?.activeTab?.path === path) {
        window.Outline.refresh(window.Viewer.activeTab);
      }
      return {ok:true};
    } catch (e) {
      MI.logErr('office.docx', e);
      if (status.isConnected) officeFail(status, String((e && e.message) || e), run);
      return {ok:false,error:String(e?.message||e)};
    }
  };
  wrap.previewReady=run();
  return wrap;
});

// Excel（.xlsx）：SheetJS 解析 → sheet 标签条切换 + 只读表格
MI.registerRenderer(['xlsx'], ({ path, name, buffer }) => {
  const { wrap, status } = officeShell('xlsx');
  const run = async () => {
    await Promise.resolve();
    status.className = 'office-status';
    status.textContent = '正在解析表格…（大文件可能需要数秒）';
    try {
      const buf = buffer || await officeLoad(path);
      if (window.VendorLoader) await VendorLoader.load('xlsx');
      if (!window.XLSX) throw new Error('xlsx 渲染库未加载');
      const book = await MI.perf('office.xlsx.parse ' + name,
        () => window.XLSX.read(buf, { type: 'array' }), 500);
      wrap.querySelectorAll('.sheet-tabs, .sheet-pane').forEach((el) => el.remove());
      if (!book.SheetNames || !book.SheetNames.length) throw new Error('工作簿中没有工作表');
      const tabs = document.createElement('div');
      tabs.className = 'sheet-tabs';
      const pane = document.createElement('div');
      pane.className = 'sheet-pane';
      const show = (i) => {
        [...tabs.children].forEach((b, j) => b.classList.toggle('active', i === j));
        // sheet_to_html 返回完整 HTML 文档串，截取 <table> 片段注入
        const html = String(window.XLSX.utils.sheet_to_html(book.Sheets[book.SheetNames[i]]) || '');
        const s = html.indexOf('<table'), e = html.lastIndexOf('</table>');
        pane.innerHTML = s >= 0 && e > s ? html.slice(s, e + 8) : '';
        const tb = pane.querySelector('table');
        if (tb) tb.className = 'sheet-table';
      };
      book.SheetNames.forEach((n, i) => {
        const b = document.createElement('button');
        b.className = 'sheet-tab';
        b.textContent = n;
        b.title = n;
        b.onclick = () => show(i);
        tabs.appendChild(b);
      });
      wrap.append(tabs, pane);
      show(0);
      status.remove();
      return {ok:true};
    } catch (e) {
      MI.logErr('office.xlsx', e);
      if (status.isConnected) officeFail(status, String((e && e.message) || e), run);
      return {ok:false,error:String(e?.message||e)};
    }
  };
  wrap.previewReady=run();
  return wrap;
});

// PowerPoint（.pptx）：pptx-preview 渲染（幻灯片纵向排列）
// 宽度按容器自适应初始化一次；窗口后续缩放靠横向滚动兜底
MI.registerRenderer(['pptx'], ({ path, name, buffer }) => {
  const { wrap, status } = officeShell('pptx');
  const run = async () => {
    await Promise.resolve();
    status.className = 'office-status';
    status.textContent = '正在解析幻灯片…（大文件可能需要数秒）';
    try {
      const buf = buffer || await officeLoad(path);
      if (window.VendorLoader) await VendorLoader.load('pptx');
      if (!window.pptxPreview) throw new Error('pptx 渲染库未加载');
      const stale = wrap.querySelector('.pptx-body');
      if (stale) stale.remove();
      const body = document.createElement('div');
      body.className = 'pptx-body';
      wrap.appendChild(body);
      // 异步 IPC 往返后节点已插入 DOM，clientWidth 可靠
      const w = Math.max(Math.min((wrap.clientWidth || 960) - 48, 1280) || 960, 320);
      await MI.perf('office.pptx ' + name, async () => {
        const previewer = window.pptxPreview.init(body, { width: w, height: Math.round(w * 9 / 16) });
        await previewer.preview(buf);
      }, 500);
      status.remove();
      return {ok:true};
    } catch (e) {
      MI.logErr('office.pptx', e);
      if (status.isConnected) officeFail(status, String((e && e.message) || e), run);
      return {ok:false,error:String(e?.message||e)};
    }
  };
  wrap.previewReady=run();
  return wrap;
});

// ---------- 加载用户插件（支持热重载去重）----------
let builtinCount = 0; // 内置渲染器数量（用户插件重载时截断用）
MI.loadPlugins = async function () {
  try {
    if (!builtinCount) builtinCount = MI.renderers.length; // 首次记录内置数量
    else MI.renderers.length = builtinCount; // 重载：丢弃旧的用户插件注册
    const list = await window.myIDE.plugins.loadAll();
    for (const p of list) {
      try {
        new Function('api', '"use strict";\n' + p.code)(MI);
        console.log('[plugin] loaded:', p.name);
      } catch (e) {
        console.error('[plugin] failed:', p.name, e);
        MI.toast('插件加载失败: ' + p.name + ' — ' + String(e.message || e), 'err');
      }
    }
  } catch (e) {
    console.error('[plugin] loadAll failed:', e);
  }
};

// ---------- 工具 ----------
MI.toast = function (msg, type, opts) {
  const wrap = document.getElementById('toast-wrap');
  const text = String(msg ?? '').trim();
  if (!wrap || !text) return;
  const isError = type === 'err';
  const hasAction = !!(opts && opts.actionLabel && typeof opts.onAction === 'function');
  if (isError && !hasAction && Array.from(wrap.children).some(item => item.classList.contains('err') && item.textContent === text)) return;
  const t = document.createElement('div');
  t.className = 'toast' + (type ? ' ' + type : '') + (hasAction ? ' has-action' : '');
  t.setAttribute('role', isError ? 'alert' : 'status');
  if (hasAction) {
    const body = document.createElement('span');
    body.className = 'toast-msg';
    body.textContent = text;
    const act = document.createElement('button');
    act.type = 'button';
    act.className = 'toast-action';
    act.textContent = opts.actionLabel;
    act.onclick = (e) => {
      e.stopPropagation();
      t.remove();
      opts.onAction();
    };
    t.append(body, act);
  } else {
    t.textContent = text;
  }
  // 原生对话框位于顶层，浮层通知也要进顶层才能保持同一位置。
  if (wrap.showPopover && document.querySelector('dialog[open]') && !wrap.matches(':popover-open')) {
    wrap.setAttribute('popover', 'manual');
    try { wrap.showPopover(); } catch { wrap.removeAttribute('popover'); }
  }
  wrap.appendChild(t);
  while (wrap.childElementCount > 5) wrap.firstChild.remove();
  const duration = hasAction ? 7200 : (isError ? 4800 : 2200);
  const exitDelay = document.body?.classList?.contains('motion-off') ? 20 : 260;
  setTimeout(() => { t.classList.add('toast-out'); }, duration);
  setTimeout(() => {
    t.remove();
    if (!wrap.childElementCount && wrap.hasAttribute('popover')) {
      try { wrap.hidePopover(); } catch {}
      wrap.removeAttribute('popover');
    }
  }, duration + exitDelay);
  return t;
};

MI.copyText = function (text) {
  return window.myIDE.clip.copy(text);
};

MI.activeRoot = null; // 当前项目根目录（app.js 维护）
