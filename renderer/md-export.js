// md-export.js —— Markdown 导出为 HTML（单文件自包含）
//
// 关键决策：导出**复用预览的同一套渲染管线**（MI.renderFor），而不是另写一遍
// marked 调用。理由：预览里有一堆自定义规则（Obsidian wiki 链接 [[x]]、![[嵌入]]、
// callout、脚注、代码高亮、mermaid……），另写一份必然与预览不一致 ——
// 那就等于「导出出来的不是我看到的东西」，比没有导出更糟。
//
// 视觉一致性：导出时把当前生效主题的已计算色值、字号、行高、表格（方案B）、
// Mermaid 抬升点阵微卡（方案2）、Callout、代码语法高亮（code-theme）全部固化为
// 静态字面量内联进 <style>（不留任何 var(--...) 依赖），确保导出 HTML 与 MyIDE 内
// Markdown 预览观感一致，且双击即看、发给别人不丢样式。
window.MdExport = (() => {
  const DEFAULT_TOKENS = {
    isLight: false,
    bg: '#1f2223',
    bgPanel: '#16191a',
    bgSelected: '#2c3133',
    text: '#d3d9d7',
    textBright: '#f1f4f2',
    textDim: '#9da8a7',
    mdTitle: '#dce5df',
    mdHeading: '#e8eee9',
    mdTableHead: '#292c2d',
    accent: '#68bb78',
    red: '#e5898a',
    btnBg: '#252a2c',
    borderMid: '#3d4446',
    codeBg: '#1b1e1f',
    codeText: '#d2ddd6',
    fontFamily: '"Segoe UI", "Microsoft YaHei", system-ui, sans-serif',
    fontMono: 'Consolas, "Cascadia Mono", "Courier New", monospace',
    fontSize: '13px',
    lineHeight: '1.7',
    synKw: '#c678dd',
    synStr: '#98c379',
    synNum: '#d19a66',
    synCom: '#7f848e',
    synFn: '#61afef',
    synType: '#e5c07b',
    synProp: '#e06c75',
    synPunct: '#abb2bf',
    synTag: '#e06c75',
    callouts: {
      note: '#448aff',
      info: '#00b8d4',
      tip: '#00bfa5',
      success: '#00c853',
      question: '#64dd17',
      warning: '#ff9100',
      danger: '#ff5252',
      failure: '#ff5252',
      example: '#7c4dff',
      quote: '#9e9e9e',
      bug: '#f50057',
      abstract: '#00b0ff',
      todo: '#448aff',
    },
  };

  /** 把 #hex / rgb() / rgba() / color(srgb ...) 解析为 { r, g, b, a }（0-255, 0-1）。 */
  function parseColor(str) {
    const s = String(str || '').trim();
    if (!s) return null;
    const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
    if (hex) {
      let h = hex[1];
      if (h.length <= 4) h = h.split('').map(c => c + c).join('');
      const r = parseInt(h.slice(0, 2), 16);
      const g = parseInt(h.slice(2, 4), 16);
      const b = parseInt(h.slice(4, 6), 16);
      const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      return { r, g, b, a };
    }
    const rgb = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i);
    if (rgb) {
      let a = 1;
      if (rgb[4] !== undefined) a = rgb[4].endsWith('%') ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
      return { r: +rgb[1], g: +rgb[2], b: +rgb[3], a: isNaN(a) ? 1 : a };
    }
    const srgb = s.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/i);
    if (srgb) {
      let a = 1;
      if (srgb[4] !== undefined) a = srgb[4].endsWith('%') ? parseFloat(srgb[4]) / 100 : parseFloat(srgb[4]);
      return {
        r: Math.round(Math.max(0, Math.min(1, +srgb[1])) * 255),
        g: Math.round(Math.max(0, Math.min(1, +srgb[2])) * 255),
        b: Math.round(Math.max(0, Math.min(1, +srgb[3])) * 255),
        a: isNaN(a) ? 1 : a,
      };
    }
    return null;
  }

  function formatRgb(c, alphaOverride) {
    if (!c) return '';
    const r = Math.round(Math.max(0, Math.min(255, c.r)));
    const g = Math.round(Math.max(0, Math.min(255, c.g)));
    const b = Math.round(Math.max(0, Math.min(255, c.b)));
    const a = alphaOverride !== undefined ? alphaOverride : (c.a !== undefined ? c.a : 1);
    if (a >= 0.999) return 'rgb(' + r + ', ' + g + ', ' + b + ')';
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + Number(a.toFixed(3)) + ')';
  }

  function withAlpha(colorStr, alpha) {
    const c = parseColor(colorStr);
    return c ? formatRgb(c, alpha) : colorStr;
  }

  function mixColors(colorA, colorB, ratioA) {
    const a = parseColor(colorA);
    const b = parseColor(colorB);
    if (!a || !b) return colorA || colorB;
    const t = Math.max(0, Math.min(1, ratioA));
    return formatRgb({
      r: a.r * t + b.r * (1 - t),
      g: a.g * t + b.g * (1 - t),
      b: a.b * t + b.b * (1 - t),
      a: 1,
    });
  }

  /**
   * 抓取当前激活主题的真实计算值并归一化为静态字面量（零 var(--...) 残留）。
   * 通过临时探针元素让浏览器完成所有嵌套 var() 与 color-mix() 求值。
   */
  function snapshotThemeTokens() {
    const t = {
      ...DEFAULT_TOKENS,
      callouts: { ...DEFAULT_TOKENS.callouts },
    };
    const body = document.body;
    if (!body || typeof getComputedStyle !== 'function') return t;

    t.isLight = !!(window.Theme?.isLight?.() || body.classList.contains('theme-light-family'));
    const bodyCs = getComputedStyle(body);
    if (bodyCs.fontFamily && !/var\(--/.test(bodyCs.fontFamily)) {
      t.fontFamily = bodyCs.fontFamily;
    }

    const rawVar = (name) => {
      const v = (bodyCs.getPropertyValue(name) || '').trim();
      return v && !/var\(--/.test(v) ? v : '';
    };
    const rawMono = rawVar('--font-mono');
    if (rawMono) t.fontMono = rawMono;
    const rawLh = rawVar('--md-line-height');
    if (rawLh) t.lineHeight = rawLh;

    const probe = document.createElement('span');
    probe.style.cssText = 'position:fixed;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;';
    body.appendChild(probe);
    try {
      const resolveColor = (cssExpr, fallback) => {
        probe.style.color = '';
        probe.style.color = cssExpr;
        const computed = getComputedStyle(probe).color;
        const parsed = parseColor(computed);
        return parsed ? formatRgb(parsed) : fallback;
      };
      const hasVar = (name) => !!(bodyCs.getPropertyValue(name) || '').trim();

      probe.style.fontSize = 'var(--editor-font-size, 13px)';
      const fs = getComputedStyle(probe).fontSize;
      if (fs && /^\d+(\.\d+)?px$/.test(fs) && parseFloat(fs) >= 10) t.fontSize = fs;

      if (hasVar('--bg')) t.bg = resolveColor('var(--bg)', t.bg);
      if (hasVar('--bg-panel')) t.bgPanel = resolveColor('var(--bg-panel)', t.bgPanel);
      if (hasVar('--bg-selected')) t.bgSelected = resolveColor('var(--bg-selected)', t.bgSelected);
      if (hasVar('--text')) t.text = resolveColor('var(--text)', t.text);
      if (hasVar('--text-bright')) t.textBright = resolveColor('var(--text-bright)', t.textBright);
      if (hasVar('--text-dim')) t.textDim = resolveColor('var(--text-dim)', t.textDim);
      if (hasVar('--accent')) t.accent = resolveColor('var(--accent)', t.accent);
      if (hasVar('--red')) t.red = resolveColor('var(--red)', t.red);
      if (hasVar('--btn-bg')) t.btnBg = resolveColor('var(--btn-bg)', t.btnBg);
      if (hasVar('--border-mid')) t.borderMid = resolveColor('var(--border-mid)', t.borderMid);
      if (hasVar('--code-bg')) t.codeBg = resolveColor('var(--code-bg)', t.codeBg);
      if (hasVar('--code-text')) t.codeText = resolveColor('var(--code-text)', t.codeText);

      t.mdTitle = hasVar('--md-title')
        ? resolveColor('var(--md-title)', t.mdTitle)
        : t.textBright;
      t.mdHeading = hasVar('--md-heading')
        ? resolveColor('var(--md-heading)', mixColors(t.textBright, t.accent, 0.93))
        : mixColors(t.textBright, t.accent, 0.93);
      t.mdTableHead = hasVar('--md-table-head')
        ? resolveColor('var(--md-table-head)', mixColors(t.text, t.bg, t.isLight ? 0.045 : 0.055))
        : mixColors(t.text, t.bg, t.isLight ? 0.045 : 0.055);

      const synMap = [
        ['synKw', '--syn-kw'],
        ['synStr', '--syn-str'],
        ['synNum', '--syn-num'],
        ['synCom', '--syn-com'],
        ['synFn', '--syn-fn'],
        ['synType', '--syn-type'],
        ['synProp', '--syn-prop'],
        ['synPunct', '--syn-punct'],
        ['synTag', '--syn-tag'],
      ];
      for (const [key, cssVar] of synMap) {
        if (hasVar(cssVar)) t[key] = resolveColor('var(' + cssVar + ')', t[key]);
      }

      for (const name of Object.keys(t.callouts)) {
        const cssVar = '--callout-' + name;
        if (hasVar(cssVar)) t.callouts[name] = resolveColor('var(' + cssVar + ')', t.callouts[name]);
      }
    } finally {
      probe.remove();
    }
    return t;
  }

  /**
   * 按当前主题色板生成静态内联 CSS（与 styles.css `.md-view`、`.mermaid-box`、
   * `code-theme.css` 保持 1:1 视觉一致，且绝不包含任何 `var(--...)`）。
   */
  function buildExportCss(t) {
    const scheme = t.isLight ? 'light' : 'dark';
    const bqBorder = withAlpha(t.accent, 0.55);
    const embedBorder = withAlpha(t.accent, 0.45);
    const embedBg = withAlpha(t.bgPanel, 0.55);
    const fnBorder = withAlpha(t.text, 0.12);
    const tableWrapBorder = withAlpha(t.text, 0.12);
    const tableWrapBg = mixColors(t.text, t.bg, 0.018);
    const cellBorderB = withAlpha(t.text, 0.08);
    const cellBorderR = withAlpha(t.text, 0.06);
    const headBorderB = withAlpha(t.text, 0.16);
    const headBorderR = withAlpha(t.text, 0.07);
    const rowEvenBg = withAlpha(t.text, 0.022);
    const rowHoverBg = withAlpha(t.accent, 0.07);
    const hrColor = withAlpha(t.text, 0.10);
    const mmdBg = mixColors(t.text, t.bg, t.isLight ? 0.035 : 0.048);
    const mmdDot = withAlpha(t.text, 0.11);
    const mmdBorder = withAlpha(t.text, t.isLight ? 0.11 : 0.10);
    const mmdHoverBorder = withAlpha(t.accent, 0.45);
    const scrollThumb = withAlpha(t.text, 0.16);
    const scrollThumbHover = withAlpha(t.text, 0.30);
    const outlineBorder = withAlpha(t.text, t.isLight ? 0.10 : 0.08);
    const outlineGuide = withAlpha(t.text, t.isLight ? 0.10 : 0.08);
    const outlineHoverBg = withAlpha(t.text, t.isLight ? 0.055 : 0.06);
    const outlineActiveBg = withAlpha(t.accent, t.isLight ? 0.13 : 0.16);
    const outlineInputBg = mixColors(t.text, t.bgPanel, t.isLight ? 0.04 : 0.05);
    const outlineCountBg = withAlpha(t.text, t.isLight ? 0.08 : 0.09);
    const outlineShadow = t.isLight ? '0 6px 24px rgba(15, 23, 42, 0.12)' : '0 8px 28px rgba(0, 0, 0, 0.42)';

    const calloutRules = [
      ['.co-note', t.callouts.note],
      ['.co-info', t.callouts.info],
      ['.co-tip, .co-hint, .co-important', t.callouts.tip],
      ['.co-success, .co-check, .co-done', t.callouts.success],
      ['.co-question, .co-help, .co-faq', t.callouts.question],
      ['.co-warning, .co-caution, .co-attention', t.callouts.warning],
      ['.co-danger, .co-error', t.callouts.danger],
      ['.co-failure, .co-fail, .co-missing', t.callouts.failure],
      ['.co-example', t.callouts.example],
      ['.co-quote, .co-cite', t.callouts.quote],
      ['.co-bug', t.callouts.bug],
      ['.co-abstract, .co-summary, .co-tldr', t.callouts.abstract],
      ['.co-todo', t.callouts.todo],
    ].map(([sel, col]) => {
      const titleSel = sel.split(',').map(s => '.md-view ' + s.trim() + ' > .md-callout-title').join(', ');
      const boxSel = sel.split(',').map(s => '.md-view ' + s.trim()).join(', ');
      return boxSel + ' { border-left-color: ' + col + '; background: ' + withAlpha(col, 0.08) + '; }\n'
        + titleSel + ' { color: ' + col + '; }';
    }).join('\n');

    return `
:root { color-scheme: ${scheme}; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  background: ${t.bg};
  color: ${t.text};
  font-family: ${t.fontFamily};
  font-size: ${t.fontSize};
  -webkit-font-smoothing: antialiased;
}
::-webkit-scrollbar { width: 8px; height: 8px; }
::-webkit-scrollbar-thumb { background: ${scrollThumb}; border-radius: 4px; border: 2px solid transparent; background-clip: content-box; }
::-webkit-scrollbar-thumb:hover { background: ${scrollThumbHover}; border-radius: 4px; border: 2px solid transparent; background-clip: content-box; }
::-webkit-scrollbar-track { background: transparent; }

.md-view {
  padding: 22px 34px 48px;
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
  line-height: ${t.lineHeight};
  font-size: ${t.fontSize};
  overflow-wrap: anywhere;
}
.md-view > :first-child { margin-top: 0; }
.md-view h1, .md-view h2, .md-view h3, .md-view h4, .md-view h5, .md-view h6 {
  color: ${t.mdTitle};
  margin: 1.38em 0 0.62em;
  line-height: 1.35;
  scroll-margin-top: 1rem;
}
.md-view h1 { font-size: 1.62em; font-weight: 700; margin-top: 1.85em; }
.md-view h2 { font-size: 1.38em; font-weight: 600; margin-top: 1.54em; }
.md-view h3 { font-size: 1.15em; font-weight: 600; }
.md-view h4 { font-size: 1.08em; font-weight: 600; }
.md-view h5 { font-size: 1em; font-weight: 600; }
.md-view h6 { font-size: 1em; font-weight: 500; }
.md-view p { margin: 0.69em 0; }
.md-view ul, .md-view ol { padding-left: 1.85em; margin: 0.62em 0; }
.md-view li { margin: 0.15em 0; }
.md-view li > p { margin: 0.15em 0; }
.md-view li::marker { color: ${t.textDim}; }
.md-view a { color: ${t.accent}; text-decoration: none; }
.md-view a:hover { text-decoration: underline; }
.md-view del { color: ${t.textDim}; }
.md-view mark { background: ${t.bgSelected}; color: inherit; border-radius: 2px; padding: 0 0.08em; }
.md-view input[type="checkbox"] {
  width: 0.95em; height: 0.95em; margin: 0 0.38em 0 0.08em; vertical-align: -0.1em;
  accent-color: ${t.accent};
}
.md-view code {
  background: ${t.btnBg};
  border-radius: 4px;
  padding: 0.08em 0.38em;
  font-family: ${t.fontMono};
  font-size: 0.92em;
  color: ${t.codeText};
}
.md-view pre {
  background: ${t.codeBg};
  border-radius: 8px;
  padding: 1em 1.23em;
  overflow: auto;
  margin: 0.92em 0;
}
.md-view pre code {
  background: none;
  padding: 0;
  color: inherit;
  font-size: 0.96em;
  line-height: 1.6;
}
.md-view pre code.hljs {
  display: block;
  background: none;
  padding: 0;
  color: ${t.synPunct};
}
.md-view blockquote {
  border-left: 2px solid ${bqBorder};
  padding-left: 1.08em;
  color: ${t.textDim};
  margin: 0.77em 0;
}
.md-view hr { border: none; border-top: 1px solid ${hrColor}; margin: 1.38em 0; }
.md-view img { max-width: 100%; height: auto; border-radius: 4px; }
.md-view .md-image-frame { position: relative; display: inline-block; max-width: 100%; vertical-align: middle; line-height: 0; }
.md-view .md-image-frame img { display: block; height: auto; max-width: 100%; }
.md-view .md-img-broken {
  display: inline-block; padding: 0.31em 0.77em; border: 1px dashed ${t.borderMid};
  border-radius: 4px; color: ${t.textDim}; font-size: 0.92em;
}
.md-view kbd {
  padding: 0.1em 0.42em; border-radius: 4px; font-size: 0.85em;
  font-family: ${t.fontMono};
  border: 1px solid ${t.borderMid}; border-bottom-width: 2px; background: ${t.btnBg}; color: ${t.textBright};
}

/* 方案 B 表格：圆角发丝线外框 + 柔和微网格 + 横向滚动不裁切圆角 */
.md-view .md-table-wrap {
  margin: 0.92em 0;
  max-width: 100%;
  overflow-x: auto;
  border-radius: 8px;
  border: 1px solid ${tableWrapBorder};
  background: ${tableWrapBg};
}
.md-view table {
  border-collapse: separate;
  border-spacing: 0;
  width: 100%;
  max-width: 100%;
  margin: 0.92em 0;
  font-size: 0.94em;
  line-height: 1.55;
  font-variant-numeric: tabular-nums;
}
.md-view .md-table-wrap > table {
  display: table;
  margin: 0;
}
.md-view th, .md-view td {
  border: none;
  border-bottom: 1px solid ${cellBorderB};
  border-right: 1px solid ${cellBorderR};
  padding: 0.54em 0.92em;
  vertical-align: top;
  transition: background .1s ease;
}
.md-view th:last-child, .md-view td:last-child { border-right: none; }
.md-view tbody tr:last-child td { border-bottom: none; }
.md-view th:empty::after, .md-view td:empty::after { content: "\\00a0"; }
.md-view th {
  background: ${t.mdTableHead};
  color: ${t.mdHeading};
  font-weight: 700;
  padding: 0.6em 0.92em;
  text-align: left;
  white-space: nowrap;
  border-bottom: 1px solid ${headBorderB};
  border-right: 1px solid ${headBorderR};
}
.md-view tbody tr:nth-child(even) td { background: ${rowEvenBg}; }
.md-view tbody tr:hover td { background: ${rowHoverBg}; }

/* Obsidian 嵌入笔记 ![[笔记]] */
.md-view .md-embed {
  border-left: 3px solid ${embedBorder};
  background: ${embedBg};
  border-radius: 0 6px 6px 0;
  padding: 0.62em 1em 0.62em 0.92em;
  margin: 0.77em 0;
  font-size: 0.96em;
}
.md-view .md-embed > :first-child { margin-top: 0; }
.md-view .md-embed > :last-child { margin-bottom: 0; }
.md-embed .md-embed-body { padding: 0; max-width: none; width: auto; margin: 0; }
.md-view .md-embed-err { border-left-color: ${t.red}; color: ${t.red}; font-size: 0.92em; font-family: ${t.fontMono}; }

/* 脚注 [^1] */
.md-view .md-fnref { color: ${t.accent}; font-size: 0.85em; vertical-align: super; line-height: 0; cursor: pointer; }
.md-view .md-fnref:hover { text-decoration: underline; }
.md-view .md-footnotes {
  margin-top: 1.54em; padding-top: 0.77em;
  border-top: 1px solid ${fnBorder};
  font-size: 0.92em; color: ${t.textDim};
}
.md-view .md-footnote { display: flex; gap: 0.46em; margin: 0.23em 0; }
.md-view .md-footnote-no { color: ${t.accent}; flex-shrink: 0; }

/* Obsidian Callout */
.md-view .md-callout {
  border-left: 3px solid ${t.callouts.note};
  background: ${withAlpha(t.callouts.note, 0.08)};
  border-radius: 0 6px 6px 0;
  padding: 0.62em 1em 0.62em 0.92em;
  margin: 0.92em 0;
  color: ${t.text};
}
.md-view .md-callout > :first-child { margin-top: 0; }
.md-view .md-callout > :last-child { margin-bottom: 0; }
.md-view .md-callout-title {
  display: flex; align-items: center; gap: 0.46em;
  color: ${t.callouts.note}; font-weight: 700;
  margin: 0 0 0.31em;
}
.md-view .md-callout-title .co-ic { font-size: 1.08em; line-height: 1; }
${calloutRules}

/* 代码语法高亮（与 code-theme.css 同源） */
.hljs { color: ${t.synPunct}; }
.hljs-comment, .hljs-quote { color: ${t.synCom}; font-style: italic; }
.hljs-doctag, .hljs-keyword, .hljs-formula { color: ${t.synKw}; }
.hljs-section, .hljs-name, .hljs-selector-tag, .hljs-deletion, .hljs-subst { color: ${t.synTag}; }
.hljs-literal { color: ${t.synNum}; }
.hljs-string, .hljs-regexp, .hljs-addition, .hljs-attribute, .hljs-meta .hljs-string { color: ${t.synStr}; }
.hljs-attr, .hljs-variable, .hljs-template-variable, .hljs-type,
.hljs-selector-class, .hljs-selector-attr, .hljs-selector-pseudo, .hljs-number { color: ${t.synNum}; }
.hljs-symbol, .hljs-bullet, .hljs-link, .hljs-meta, .hljs-selector-id, .hljs-title { color: ${t.synFn}; }
.hljs-built_in, .hljs-title.class_, .hljs-class .hljs-title { color: ${t.synType}; }
.hljs-property, .hljs-params { color: ${t.synProp}; }
.hljs-emphasis { font-style: italic; }
.hljs-strong { font-weight: bold; }
.hljs-link { text-decoration: underline; }

/* Mermaid 方案 2 柔和抬升点阵微卡 */
.md-view .mermaid-box {
  position: relative;
  text-align: center;
  background-color: ${mmdBg};
  background-image: radial-gradient(${mmdDot} 1px, transparent 1px);
  background-size: 16px 16px;
  border: 1px solid ${mmdBorder};
  border-radius: 10px;
  padding: 1.45em 1.2em;
  margin: 1.15em 0;
  overflow: auto;
  max-width: 100%;
  cursor: zoom-in;
  transition: border-color .15s ease, background-color .15s ease;
}
.md-view .mermaid-box:hover { border-color: ${mmdHoverBorder}; }
.md-view .mermaid-box svg { max-width: 100%; height: auto; display: inline-block; vertical-align: middle; }
.md-view .mermaid-box.mmd-layout-lr > svg { max-width: none; }
.md-view .mermaid-err { color: ${t.red}; font-size: 12px; padding: 6px; white-space: pre-wrap; text-align: left; }

/* 图片 / Mermaid 点击放大弹层（支持滚轮缩放、拖拽平移、适应/1:1） */
img.zoomable { cursor: zoom-in; transition: opacity .15s ease; }
img.zoomable:hover { opacity: .88; }
.lightbox {
  position: fixed; inset: 0; z-index: 9999; display: none;
  background: rgba(0, 0, 0, .86); user-select: none;
}
.lightbox.open { display: block; }
.lightbox .lb-stage {
  position: absolute; inset: 0;
  display: flex; align-items: center; justify-content: center;
  overflow: hidden; cursor: zoom-out;
}
.lightbox .lb-content {
  transform-origin: center center;
  flex-shrink: 0; cursor: grab;
  will-change: transform;
}
.lightbox .lb-content.dragging { cursor: grabbing; }
.lightbox .lb-content img {
  display: block; max-width: none; max-height: none;
  border-radius: 6px; box-shadow: 0 8px 40px rgba(0, 0, 0, .6);
  background: ${t.bg}; pointer-events: none;
}
.lightbox .lb-svg-card {
  display: inline-block; padding: 24px 28px; border-radius: 12px;
  background-color: ${mmdBg};
  background-image: radial-gradient(${mmdDot} 1px, transparent 1px);
  background-size: 16px 16px;
  border: 1px solid ${mmdBorder};
  box-shadow: 0 12px 44px rgba(0, 0, 0, .55);
}
.lightbox .lb-svg-card svg {
  display: block; max-width: none; max-height: none;
  pointer-events: none;
}
.lightbox .lb-bar {
  position: absolute; left: 50%; bottom: 18px; transform: translateX(-50%);
  display: flex; align-items: center; gap: 2px;
  height: 34px; padding: 3px 6px; border-radius: 10px;
  background: ${withAlpha(t.bgPanel, 0.92)};
  border: 1px solid ${withAlpha(t.text, 0.14)};
  box-shadow: 0 8px 28px rgba(0, 0, 0, .42);
  color: ${t.text}; font-size: 12px; white-space: nowrap;
}
.lightbox .lb-btn {
  border: 0; background: transparent; color: ${t.text};
  height: 26px; min-width: 26px; padding: 0 8px; border-radius: 6px;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 12px; cursor: pointer;
}
.lightbox .lb-btn:hover { background: ${withAlpha(t.text, 0.1)}; color: ${t.textBright}; }
.lightbox .lb-pct { min-width: 44px; text-align: center; font-variant-numeric: tabular-nums; color: ${t.textDim}; }
.lightbox .lb-sep { width: 1px; height: 14px; margin: 0 4px; background: ${withAlpha(t.text, 0.14)}; }
.lightbox .lb-cap {
  position: absolute; bottom: 58px; left: 0; right: 0;
  text-align: center; color: ${t.textDim}; font-size: .82em;
  padding: 0 1rem; pointer-events: none;
}
.lightbox .lb-close {
  position: absolute; top: .7rem; right: .9rem; z-index: 2;
  width: 2.2rem; height: 2.2rem; border: 0; border-radius: 50%;
  background: rgba(255, 255, 255, .12); color: #fff;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 1.3rem; line-height: 1; cursor: pointer;
}
.lightbox .lb-close:hover { background: rgba(255, 255, 255, .24); }

/* ---------- 文档大纲侧栏（与 KiraKira 左侧大纲同源：搜索过滤 / 层级折叠 / 滚动跟随 / 可收起） ---------- */
.md-export-layout {
  display: flex;
  min-height: 100vh;
}
.md-outline {
  position: fixed;
  top: 0; left: 0; bottom: 0;
  width: 268px;
  z-index: 40;
  display: flex;
  flex-direction: column;
  background: ${t.bgPanel};
  border-right: 1px solid ${outlineBorder};
  color: ${t.text};
  font-size: 12.5px;
  user-select: none;
  transition: transform .18s ease;
}
.md-outline-resizer {
  position: absolute;
  top: 0; right: -3px; bottom: 0;
  width: 6px;
  cursor: col-resize;
  z-index: 2;
}
.md-outline-resizer:hover,
.md-outline-resizer.dragging {
  background: ${withAlpha(t.accent, 0.45)};
}
.md-outline-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 10px 8px 14px;
  flex-shrink: 0;
}
.md-outline-title-wrap {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.md-outline-title {
  font-size: 13px;
  font-weight: 600;
  color: ${t.textBright};
}
.md-outline-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 18px;
  padding: 0 6px;
  border-radius: 999px;
  background: ${outlineCountBg};
  color: ${t.textDim};
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.md-outline-acts {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.md-outline-btn {
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: ${t.textDim};
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background .12s ease, color .12s ease;
}
.md-outline-btn:hover {
  background: ${outlineHoverBg};
  color: ${t.textBright};
}
.md-outline-search-wrap {
  position: relative;
  margin: 0 10px 8px;
  flex-shrink: 0;
}
.md-outline-search-ic {
  position: absolute;
  left: 9px;
  top: 50%;
  transform: translateY(-50%);
  color: ${t.textDim};
  pointer-events: none;
}
.md-outline-search {
  width: 100%;
  height: 28px;
  padding: 0 10px 0 28px;
  border: 1px solid ${outlineBorder};
  border-radius: 6px;
  background: ${outlineInputBg};
  color: ${t.textBright};
  font: inherit;
  font-size: 12px;
  outline: none;
  transition: border-color .14s ease;
}
.md-outline-search::placeholder { color: ${t.textDim}; }
.md-outline-search:focus { border-color: ${t.accent}; }
.md-outline-tree {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 2px 6px 18px;
}
.md-outline-empty {
  padding: 20px 10px;
  text-align: center;
  color: ${t.textDim};
  font-size: 12px;
}
.ol-node.ol-hidden { display: none; }
.ol-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 28px;
  padding: 3px 8px 3px 4px;
  border-radius: 5px;
  cursor: pointer;
  color: ${t.text};
  transition: background .12s ease, color .12s ease;
}
.ol-row:hover {
  background: ${outlineHoverBg};
  color: ${t.textBright};
}
.ol-row.active {
  background: ${outlineActiveBg};
  color: ${t.textBright};
  font-weight: 500;
}
.ol-row.active::before {
  content: "";
  position: absolute;
  left: 0;
  top: 5px;
  bottom: 5px;
  width: 2px;
  border-radius: 2px;
  background: ${t.accent};
}
.ol-row.ol-h1 .ol-link { font-weight: 600; color: ${t.textBright}; }
.ol-tog {
  width: 18px;
  height: 18px;
  border: 0;
  padding: 0;
  border-radius: 4px;
  background: transparent;
  color: ${t.textDim};
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  cursor: pointer;
  transition: transform .14s ease, color .12s ease, background .12s ease;
}
.ol-tog:hover { color: ${t.textBright}; background: ${outlineHoverBg}; }
.ol-tog.leaf { visibility: hidden; pointer-events: none; }
.ol-node.collapsed > .ol-row > .ol-tog svg { transform: rotate(-90deg); }
.ol-node.collapsed > .ol-children { display: none; }
.ol-link {
  flex: 1;
  min-width: 0;
  color: inherit;
  text-decoration: none;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  line-height: 1.45;
}
.ol-lvl {
  flex-shrink: 0;
  font-size: 10px;
  font-family: ${t.fontMono};
  color: ${t.textDim};
  opacity: 0.65;
  margin-left: 4px;
}
.ol-children {
  margin-left: 12px;
  padding-left: 6px;
  border-left: 1px solid ${outlineGuide};
}
.md-export-main {
  flex: 1;
  min-width: 0;
  margin-left: 268px;
  transition: margin-left .18s ease;
}
body.outline-collapsed .md-outline {
  transform: translateX(-100%);
}
body.outline-collapsed .md-export-main {
  margin-left: 0;
}
.md-outline-open {
  position: fixed;
  top: 12px;
  left: 12px;
  z-index: 38;
  height: 30px;
  padding: 0 10px;
  border: 1px solid ${outlineBorder};
  border-radius: 7px;
  background: ${withAlpha(t.bgPanel, 0.92)};
  color: ${t.text};
  font: inherit;
  font-size: 12px;
  display: none;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  box-shadow: ${outlineShadow};
  transition: background .12s ease, color .12s ease, border-color .12s ease;
}
.md-outline-open:hover {
  color: ${t.textBright};
  border-color: ${withAlpha(t.accent, 0.5)};
}
body.outline-collapsed .md-outline-open {
  display: inline-flex;
}
.md-outline-backdrop {
  position: fixed;
  inset: 0;
  z-index: 35;
  background: rgba(0, 0, 0, .42);
  display: none;
}
@media (max-width: 960px) {
  .md-export-main { margin-left: 0 !important; }
  .md-outline { box-shadow: ${outlineShadow}; }
  .md-outline-resizer { display: none; }
  body:not(.outline-collapsed) .md-outline-backdrop { display: block; }
}

@media print {
  :root { color-scheme: light; }
  body { padding: 0; background: #fff; color: #1f2328; }
  .md-outline, .md-outline-open, .md-outline-backdrop { display: none !important; }
  .md-export-main { margin-left: 0 !important; }
  .md-view { max-width: none; padding: 0; }
  .md-view h1, .md-view h2, .md-view h3, .md-view h4, .md-view h5, .md-view h6 { color: #111; }
  .md-view code { background: #f3f4f6; color: #1f2328; }
  .md-view pre { background: #f6f8fa; border: 1px solid #d8dee4; }
  .md-view .md-table-wrap { border-color: #d0d7de; background: #fff; }
  .md-view th { background: #f6f8fa; color: #111; border-color: #d0d7de; }
  .md-view td { border-color: #e5e7eb; }
  .md-view .mermaid-box { background: #fff; border-color: #d0d7de; }
  pre, blockquote, table, .mermaid-box { page-break-inside: avoid; }
  .lightbox { display: none !important; }
}
`;
  }

  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- 图片 / Mermaid 点击放大 ----------
  // 纯原生、零依赖、内联到单文件：支持滚轮缩放、拖拽平移、双击切换适应/1:1、Esc/点击空白关闭。
  const LIGHTBOX_JS = `<script>
(function(){
  var imgs = document.querySelectorAll('.md-view img');
  var mmds = document.querySelectorAll('.md-view .mermaid-box');
  if (!imgs.length && !mmds.length) return;
  var box = document.createElement('div');
  box.className = 'lightbox';
  box.innerHTML = ''
    + '<button type="button" class="lb-close" title="关闭 (Esc)" aria-label="关闭"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>'
    + '<div class="lb-stage"><div class="lb-content"><img alt="" style="display:none"><div class="lb-svg-card" style="display:none"></div></div></div>'
    + '<div class="lb-cap"></div>'
    + '<div class="lb-bar" role="toolbar" aria-label="缩放控制">'
    + '<button type="button" class="lb-btn" data-act="out" title="缩小 (-)">－</button>'
    + '<span class="lb-pct">100%</span>'
    + '<button type="button" class="lb-btn" data-act="in" title="放大 (+)">＋</button>'
    + '<span class="lb-sep"></span>'
    + '<button type="button" class="lb-btn" data-act="fit" title="适应窗口 (0)">适应</button>'
    + '<button type="button" class="lb-btn" data-act="one" title="原始尺寸 (1)">1:1</button>'
    + '</div>';
  document.body.appendChild(box);
  var stage = box.querySelector('.lb-stage');
  var content = box.querySelector('.lb-content');
  var big = box.querySelector('img');
  var svgCard = box.querySelector('.lb-svg-card');
  var cap = box.querySelector('.lb-cap');
  var pctEl = box.querySelector('.lb-pct');
  var scale = 1, tx = 0, ty = 0, natW = 0, natH = 0, padW = 0, padH = 0;
  var dragging = false, moved = false, sx = 0, sy = 0, ox = 0, oy = 0;

  function apply(){
    content.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + scale + ')';
    pctEl.textContent = Math.round(scale * 100) + '%';
  }
  function fitScale(){
    var bw = (natW || 600) + padW, bh = (natH || 400) + padH;
    var vw = Math.max(200, window.innerWidth - 64);
    var vh = Math.max(160, window.innerHeight - 110);
    return Math.max(0.15, Math.min(vw / bw, vh / bh, 1.5));
  }
  function fit(){ scale = fitScale(); tx = 0; ty = 0; apply(); }
  function zoomTo(next){
    scale = Math.max(0.15, Math.min(5, next));
    apply();
  }
  function close(){
    box.classList.remove('open');
    big.style.display = 'none';
    big.removeAttribute('src');
    big.style.width = ''; big.style.height = '';
    svgCard.style.display = 'none';
    svgCard.innerHTML = '';
    cap.textContent = '';
    document.body.style.overflow = '';
  }
  function openImg(src, alt, w, h){
    svgCard.style.display = 'none';
    svgCard.innerHTML = '';
    padW = 0; padH = 0;
    natW = w || 0; natH = h || 0;
    big.alt = alt || '';
    big.style.display = '';
    cap.textContent = alt || '';
    box.classList.add('open'); document.body.style.overflow = 'hidden';
    big.onload = function(){
      natW = big.naturalWidth || natW || 600;
      natH = big.naturalHeight || natH || 400;
      big.style.width = natW + 'px';
      big.style.height = natH + 'px';
      fit();
    };
    big.src = src;
    if (big.complete && big.naturalWidth) big.onload();
  }
  function measureSvg(svgEl){
    var w = 0, h = 0;
    try {
      var vb = svgEl.viewBox && svgEl.viewBox.baseVal;
      if (vb && vb.width > 0 && vb.height > 0) { w = vb.width; h = vb.height; }
    } catch (e) {}
    if (!w || !h) {
      var r = svgEl.getBoundingClientRect ? svgEl.getBoundingClientRect() : null;
      if (r && r.width > 0 && r.height > 0) { w = r.width; h = r.height; }
    }
    if (!w || !h) {
      w = parseFloat(svgEl.getAttribute('width')) || 640;
      h = parseFloat(svgEl.getAttribute('height')) || 420;
    }
    return { w: Math.ceil(w), h: Math.ceil(h) };
  }
  function openSvg(svgEl){
    big.style.display = 'none';
    big.removeAttribute('src');
    svgCard.innerHTML = '';
    var sz = measureSvg(svgEl);
    natW = sz.w; natH = sz.h; padW = 56; padH = 48;
    var clone = svgEl.cloneNode(true);
    clone.removeAttribute('style');
    clone.setAttribute('width', String(natW));
    clone.setAttribute('height', String(natH));
    clone.style.width = natW + 'px';
    clone.style.height = natH + 'px';
    clone.style.maxWidth = 'none';
    clone.style.maxHeight = 'none';
    svgCard.appendChild(clone);
    svgCard.style.display = 'inline-block';
    cap.textContent = '';
    box.classList.add('open'); document.body.style.overflow = 'hidden';
    fit();
  }

  for (var i = 0; i < imgs.length; i++) {
    var img = imgs[i];
    img.classList.add('zoomable');
    img.addEventListener('click', function(e){
      e.preventDefault();
      openImg(this.currentSrc || this.src, this.alt, this.naturalWidth, this.naturalHeight);
    });
  }
  for (var j = 0; j < mmds.length; j++) {
    mmds[j].addEventListener('click', function(e){
      var svg = this.querySelector('svg');
      if (!svg) return;
      e.preventDefault();
      openSvg(svg);
    });
  }
  content.addEventListener('mousedown', function(e){
    if (e.button !== 0) return;
    dragging = true; moved = false;
    sx = e.clientX; sy = e.clientY; ox = tx; oy = ty;
    content.classList.add('dragging');
    e.preventDefault();
  });
  window.addEventListener('mousemove', function(e){
    if (!dragging) return;
    var dx = e.clientX - sx, dy = e.clientY - sy;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
    tx = ox + dx; ty = oy + dy;
    apply();
  });
  window.addEventListener('mouseup', function(){
    if (!dragging) return;
    dragging = false;
    content.classList.remove('dragging');
  });
  content.addEventListener('dblclick', function(e){
    e.stopPropagation();
    if (Math.abs(scale - 1) < 0.05) fit(); else { scale = 1; tx = 0; ty = 0; apply(); }
  });
  box.addEventListener('click', function(e){
    if (e.target.closest('.lb-close')) { close(); return; }
    var btn = e.target.closest('.lb-btn');
    if (btn) {
      var act = btn.getAttribute('data-act');
      if (act === 'in') zoomTo(scale * 1.25);
      else if (act === 'out') zoomTo(scale / 1.25);
      else if (act === 'fit') fit();
      else if (act === 'one') { scale = 1; tx = 0; ty = 0; apply(); }
      return;
    }
    if (e.target === stage && !moved) close();
    moved = false;
  });
  document.addEventListener('keydown', function(e){
    if (!box.classList.contains('open')) return;
    if (e.key === 'Escape' || e.key === 'Esc') { e.preventDefault(); close(); }
    else if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomTo(scale * 1.2); }
    else if (e.key === '-') { e.preventDefault(); zoomTo(scale / 1.2); }
    else if (e.key === '0') { e.preventDefault(); fit(); }
    else if (e.key === '1') { e.preventDefault(); scale = 1; tx = 0; ty = 0; apply(); }
  });
  box.addEventListener('wheel', function(e){
    e.preventDefault();
    var factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    zoomTo(scale * factor);
  }, { passive: false });
})();
</script>`;


  /**
   * 同步等待 Mermaid 块渲染成 SVG。
   * 预览渲染器里 Mermaid 是异步绘制且要求 div.isConnected，脱离文档的导出容器
   * 如果不在这里显式等待渲染，导出的 HTML 里就会留下空的 .mermaid-box。
   */
  async function renderMermaidBlocks(root) {
    const boxes = [...root.querySelectorAll('.mermaid-box')];
    if (!boxes.length) return { rendered: 0, failed: 0 };
    let rendered = 0, failed = 0;
    for (const div of boxes) {
      const code = div.dataset.mermaidSource || '';
      delete div.dataset.mermaidSource;
      if (div.querySelector('svg')) { rendered++; continue; }
      if (!code || !window.MI?.MermaidLayout?.render) continue;
      const modeId = window.MI.MermaidLayout.getMode ? window.MI.MermaidLayout.getMode(code) : 'auto';
      try {
        const svg = await window.MI.MermaidLayout.render(code, modeId);
        div.innerHTML = svg;
        if (modeId === 'lr' || modeId === 'lr-ortho') div.classList.add('mmd-layout-lr');
        rendered++;
      } catch (e) {
        const pre = document.createElement('pre');
        pre.className = 'mermaid-err';
        pre.textContent = 'mermaid 渲染失败:\n' + code + '\n\n' + String((e && e.message) || e);
        div.replaceWith(pre);
        failed++;
      }
    }
    return { rendered, failed };
  }

  /**
   * 清掉只对应用内有意义的交互部件。
   *
   * 预览渲染器会往代码块里塞「▶ 运行 / 复制」按钮、给元素加行号定位属性等 ——
   * 这些在导出的静态 HTML 里既点不动也没意义，留着反而是噪音和无效样式。
   */
  function stripInteractive(root) {
    let removed = 0;
    // 代码块、Mermaid 工具条、图片拖拽角点等应用内交互按钮
    for (const node of root.querySelectorAll('.code-copy, .code-run, [data-code-action], .mmd-actions, .mmd-zoom-hint, .md-image-resize, button')) {
      node.remove(); removed++;
    }
    // 行号定位用的 style（position: relative）留着无害，但导航锚点没用，一并清掉
    for (const pre of root.querySelectorAll('pre')) {
      if (pre.getAttribute('style') === 'position: relative;') pre.removeAttribute('style');
    }
    // 空掉的行号锚点与导出辅助属性
    for (const anchor of root.querySelectorAll('[data-line], [data-preview-line], [data-mermaid-source]')) {
      anchor.removeAttribute('data-line');
      anchor.removeAttribute('data-preview-line');
      anchor.removeAttribute('data-mermaid-source');
    }
    return removed;
  }

  /** Blob → data URL。 */
  const blobToDataUrl = blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

  /**
   * 把图片统一转成 base64 内嵌；失败则保留原 src 并计入 failed。
   *
   * 2026-10-28 改动：以前对 http(s) 图片是**直接跳过**的（只内嵌本地文件），
   * 原因是「外链保持原样」。但配了 COS 图床之后，笔记里的图片几乎全是 https，
   * 导出的 HTML 就变成一堆外链——断网、换设备、桶权限一变，图全没了，
   * 跟「单文件自包含」的承诺相反。现在默认连远程图也下载内嵌。
   *
   * 远程下载失败（离线 / 防盗链 / 图已删）时不抛错，只保留原 src 并计数，
   * 导出照常完成——不能因为一张图挂掉整个导出。
   */
  async function inlineImages(root, mdPath, options = {}) {
    const inlineRemote = options.inlineRemote !== false;   // 默认内嵌远程图
    const dir = String(mdPath || '').replace(/[\\/][^\\/]+$/, '');
    const sep = String(mdPath || '').includes('\\') ? '\\' : '/';
    const images = [...root.querySelectorAll('img')];
    let inlined = 0, failed = 0, remote = 0, skipped = 0;
    for (const img of images) {
      const src = img.getAttribute('src') || '';
      if (!src || /^data:/i.test(src)) { skipped++; continue; }
      if (/^(mailto|tel|javascript|blob):/i.test(src)) { skipped++; continue; }

      const isRemote = /^https?:/i.test(src);
      if (isRemote) {
        remote++;
        if (!inlineRemote) { skipped++; continue; }
        try {
          // ⚠ 不能在这里直接 fetch(src)：CSP 没有 connect-src，渲染层取不到外部字节
          //   （只有 img-src 放行，那只能显示、不能读）。改由主进程下载。
          const r = await window.myIDE?.fetchImageBase64?.(src);
          if (!r?.ok || !r.base64) { failed++; continue; }
          img.setAttribute('src', 'data:' + (r.type || 'image/png') + ';base64,' + r.base64);
          inlined++;
        } catch { failed++; }
        continue;
      }

      // 解析绝对路径：相对路径以 md 所在目录为基准（与预览的 resolveLocal 同一规则）
      let abs = src.replace(/^file:\/\/\//i, '');
      if (!/^[A-Za-z]:[\\/]/.test(abs) && !abs.startsWith('/')) {
        const parts = dir.split(/[\\/]/);
        for (const seg of abs.split(/[\\/]/)) {
          if (!seg || seg === '.') continue;
          if (seg === '..') parts.pop(); else parts.push(seg);
        }
        abs = parts.join(sep);
      }
      try {
        // 渲染进程可以直接 fetch file://（预览里的 <img> 就是这么加载的），
        // 所以不需要为此新增一条读二进制文件的 IPC。
        const response = await fetch('file:///' + abs.replace(/\\/g, '/'));
        if (!response.ok) { failed++; continue; }
        img.setAttribute('src', await blobToDataUrl(await response.blob()));
        inlined++;
      } catch { failed++; }
    }
    return { inlined, failed, total: images.length, remote, skipped };
  }

  /**
   * 提取正文标题（h1–h6），补齐唯一锚点 id，供大纲树与跳转使用。
   * 放在 stripInteractive 之后执行，确保标题文本干净无应用内按钮噪音。
   */
  function extractOutlineHeadings(root) {
    if (!root || !root.querySelectorAll) return [];
    const seen = new Set();
    const list = [];
    let seq = 0;
    for (const el of root.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      if (el.closest?.('.mermaid-box, svg')) continue;
      const text = String(el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      seq++;
      let id = (el.getAttribute('id') || '').trim();
      if (!id || seen.has(id)) {
        id = 'sec-' + seq;
        while (seen.has(id)) id = 'sec-' + (++seq);
        el.setAttribute('id', id);
      }
      seen.add(id);
      list.push({ id, level: Number(el.tagName[1]) || 1, text });
    }
    return list;
  }

  /** 将平铺标题列表折叠为按层级嵌套的树，并生成静态大纲侧栏 HTML（无 JS 也可点击锚点跳转）。 */
  function buildOutlineHtml(headings) {
    if (!headings || !headings.length) return '';
    const roots = [];
    const stack = [];
    for (const h of headings) {
      const node = { ...h, children: [] };
      while (stack.length && stack[stack.length - 1].level >= node.level) stack.pop();
      if (stack.length) stack[stack.length - 1].children.push(node);
      else roots.push(node);
      stack.push(node);
    }

    const chevSvg = '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5"/></svg>';
    const renderNode = (node) => {
      const hasKids = node.children.length > 0;
      const togClass = hasKids ? 'ol-tog' : 'ol-tog leaf';
      const togBtn = '<button type="button" class="' + togClass + '" tabindex="' + (hasKids ? '0' : '-1')
        + '" aria-label="' + (hasKids ? '展开或收起子标题' : '') + '">' + (hasKids ? chevSvg : '') + '</button>';
      const row = '<div class="ol-row ol-h' + node.level + '" data-target="' + esc(node.id) + '" data-level="' + node.level + '">'
        + togBtn
        + '<a class="ol-link" href="#' + esc(node.id) + '" title="' + esc(node.text) + '">' + esc(node.text) + '</a>'
        + '<span class="ol-lvl">H' + node.level + '</span>'
        + '</div>';
      const kidsHtml = hasKids ? '<div class="ol-children">' + node.children.map(renderNode).join('') + '</div>' : '';
      return '<div class="ol-node" data-id="' + esc(node.id) + '">' + row + kidsHtml + '</div>';
    };

    return '<button type="button" class="md-outline-open" id="md-outline-open" aria-label="展开大纲" title="展开大纲">'
      + '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2.8 4.2h10.4M2.8 8h10.4M2.8 11.8h6.4"/></svg>'
      + '<span>大纲</span></button>'
      + '<div class="md-outline-backdrop" id="md-outline-backdrop" aria-hidden="true"></div>'
      + '<aside class="md-outline" id="md-outline" aria-label="文档大纲">'
      + '<div class="md-outline-head">'
      + '<span class="md-outline-title-wrap"><span class="md-outline-title">大纲</span><span class="md-outline-count" id="md-outline-count">' + headings.length + '</span></span>'
      + '<span class="md-outline-acts">'
      + '<button type="button" class="md-outline-btn" id="md-outline-fold-all" title="收起 / 展开全部" aria-label="收起或展开全部"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 6.2 8 3.2l3 3M5 9.8 8 12.8l3-3"/></svg></button>'
      + '<button type="button" class="md-outline-btn" id="md-outline-close" title="收起大纲" aria-label="收起大纲"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6"/></svg></button>'
      + '</span></div>'
      + '<div class="md-outline-search-wrap">'
      + '<svg class="md-outline-search-ic" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.4"/><path d="M10.4 10.4L14 14"/></svg>'
      + '<input type="search" class="md-outline-search" id="md-outline-filter" placeholder="过滤标题…" autocomplete="off" spellcheck="false" aria-label="过滤标题">'
      + '</div>'
      + '<nav class="md-outline-tree" id="md-outline-tree">' + roots.map(renderNode).join('') + '<div class="md-outline-empty" id="md-outline-empty" style="display:none">无匹配标题</div></nav>'
      + '<div class="md-outline-resizer" id="md-outline-resizer" title="拖动调整大纲宽度"></div>'
      + '</aside>';
  }

  // ---------- 导出页大纲交互（纯原生零依赖：筛选 / 折叠 / 全部展开收起 / 拖拽宽度 / 滚动跟随） ----------
  const OUTLINE_JS = `<script>
(function(){
  var aside = document.getElementById('md-outline');
  var tree = document.getElementById('md-outline-tree');
  if (!aside || !tree) return;
  var main = document.querySelector('.md-export-main');
  var filterInput = document.getElementById('md-outline-filter');
  var emptyEl = document.getElementById('md-outline-empty');
  var countEl = document.getElementById('md-outline-count');
  var foldAllBtn = document.getElementById('md-outline-fold-all');
  var closeBtn = document.getElementById('md-outline-close');
  var openBtn = document.getElementById('md-outline-open');
  var backdrop = document.getElementById('md-outline-backdrop');
  var resizer = document.getElementById('md-outline-resizer');
  var rows = Array.prototype.slice.call(tree.querySelectorAll('.ol-row'));
  var totalCount = rows.length;
  var targets = rows.map(function(r){ return document.getElementById(r.getAttribute('data-target')); });
  var isNarrow = function(){ return window.innerWidth <= 960; };
  var outlineWidth = 268;

  function applyWidth(w){
    outlineWidth = Math.max(200, Math.min(460, Math.round(w)));
    aside.style.width = outlineWidth + 'px';
    if (main && !document.body.classList.contains('outline-collapsed') && !isNarrow()) {
      main.style.marginLeft = outlineWidth + 'px';
    }
  }
  function setCollapsed(collapsed){
    document.body.classList.toggle('outline-collapsed', !!collapsed);
    if (main) main.style.marginLeft = (!collapsed && !isNarrow()) ? outlineWidth + 'px' : '';
  }
  if (isNarrow()) setCollapsed(true);

  if (closeBtn) closeBtn.addEventListener('click', function(){ setCollapsed(true); });
  if (openBtn) openBtn.addEventListener('click', function(){ setCollapsed(false); });
  if (backdrop) backdrop.addEventListener('click', function(){ setCollapsed(true); });

  function setActive(id, scrollOutline){
    for (var i = 0; i < rows.length; i++) {
      var act = rows[i].getAttribute('data-target') === id;
      rows[i].classList.toggle('active', act);
      if (act && scrollOutline) {
        var p = rows[i].parentElement;
        while (p && p !== tree) {
          if (p.classList && p.classList.contains('ol-node')) p.classList.remove('collapsed');
          p = p.parentElement;
        }
        try { rows[i].scrollIntoView({ block: 'nearest' }); } catch (e) {}
      }
    }
  }

  tree.addEventListener('click', function(e){
    var tog = e.target.closest('.ol-tog');
    if (tog && !tog.classList.contains('leaf')) {
      e.preventDefault();
      e.stopPropagation();
      var node = tog.closest('.ol-node');
      if (node) node.classList.toggle('collapsed');
      return;
    }
    var row = e.target.closest('.ol-row');
    if (!row) return;
    e.preventDefault();
    var id = row.getAttribute('data-target');
    var el = id ? document.getElementById(id) : null;
    if (el) {
      try { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (err) { el.scrollIntoView(); }
      try { history.replaceState(null, '', '#' + id); } catch (err) {}
      setActive(id, false);
      if (isNarrow()) setCollapsed(true);
    }
  });

  tree.addEventListener('dblclick', function(e){
    var row = e.target.closest('.ol-row');
    if (!row) return;
    var node = row.closest('.ol-node');
    if (node && node.querySelector(':scope > .ol-children')) {
      node.classList.toggle('collapsed');
    }
  });

  if (foldAllBtn) {
    foldAllBtn.addEventListener('click', function(){
      var parents = Array.prototype.slice.call(tree.querySelectorAll('.ol-node')).filter(function(n){
        return !!n.querySelector(':scope > .ol-children');
      });
      if (!parents.length) return;
      var anyExpanded = parents.some(function(n){ return !n.classList.contains('collapsed'); });
      parents.forEach(function(n){ n.classList.toggle('collapsed', anyExpanded); });
    });
  }

  if (filterInput) {
    filterInput.addEventListener('input', function(){
      var kw = (filterInput.value || '').trim().toLowerCase();
      var allNodes = Array.prototype.slice.call(tree.querySelectorAll('.ol-node'));
      if (!kw) {
        allNodes.forEach(function(n){ n.classList.remove('ol-hidden'); });
        if (emptyEl) emptyEl.style.display = 'none';
        if (countEl) countEl.textContent = String(totalCount);
        return;
      }
      var matched = 0;
      allNodes.forEach(function(n){ n.classList.add('ol-hidden'); });
      rows.forEach(function(r){
        var link = r.querySelector('.ol-link');
        var txt = (link ? link.textContent : '').toLowerCase();
        if (txt.indexOf(kw) === -1) return;
        matched++;
        var cur = r.closest('.ol-node');
        while (cur && cur !== tree) {
          if (cur.classList && cur.classList.contains('ol-node')) {
            cur.classList.remove('ol-hidden');
            cur.classList.remove('collapsed');
          }
          cur = cur.parentElement;
        }
      });
      if (emptyEl) emptyEl.style.display = matched ? 'none' : '';
      if (countEl) countEl.textContent = String(matched);
    });
  }

  if (resizer) {
    var drag = false;
    resizer.addEventListener('mousedown', function(e){
      if (e.button !== 0 || isNarrow()) return;
      drag = true;
      resizer.classList.add('dragging');
      document.body.style.cursor = 'col-resize';
      e.preventDefault();
    });
    window.addEventListener('mousemove', function(e){
      if (!drag) return;
      applyWidth(e.clientX);
    });
    window.addEventListener('mouseup', function(){
      if (!drag) return;
      drag = false;
      resizer.classList.remove('dragging');
      document.body.style.cursor = '';
    });
  }

  var raf = 0;
  function updateScrollSpy(){
    raf = 0;
    var activeId = '';
    for (var i = 0; i < targets.length; i++) {
      var el = targets[i];
      if (!el) continue;
      if (el.getBoundingClientRect().top <= 96) activeId = el.id;
      else break;
    }
    if (!activeId && targets[0]) activeId = targets[0].id;
    if (activeId) setActive(activeId, false);
  }
  window.addEventListener('scroll', function(){
    if (!raf) raf = requestAnimationFrame(updateScrollSpy);
  }, { passive: true });
  window.addEventListener('resize', function(){
    if (main) main.style.marginLeft = (!document.body.classList.contains('outline-collapsed') && !isNarrow()) ? outlineWidth + 'px' : '';
  });
  updateScrollSpy();
})();
</script>`;

  /** 生成完整 HTML 文本。 */
  async function build(tab) {
    const render = window.MI?.renderFor?.({ name: tab.name, path: tab.path });
    if (!render) throw Error('这个文件类型没有 Markdown 渲染器');
    // 用真实渲染器产出 DOM —— 与预览完全同一套规则
    const node = render({ path: tab.path, name: tab.name, ext: (tab.name.split('.').pop() || '').toLowerCase(), content: tab.content || '' });
    // 渲染器可能返回 DocumentFragment 或 Element，统一取出 .md-view 容器
    let root = node;
    if (node && node.nodeType === 11) {
      const wrap = document.createElement('div');
      wrap.append(node);
      root = wrap;
    }
    if (root && !root.classList?.contains('md-view')) {
      const inner = root.querySelector?.('.md-view');
      if (inner) root = inner;
    }
    const mermaidStats = await renderMermaidBlocks(root);
    const imgStats = await inlineImages(root, tab.path);
    // 清掉应用内的交互部件（运行/复制按钮、Mermaid 浮条、图片拖拽角点等）
    const stripped = stripInteractive(root);
    const headings = extractOutlineHeadings(root);
    const outlineHtml = buildOutlineHtml(headings);
    const tokens = snapshotThemeTokens();
    const exportCss = buildExportCss(tokens);
    const title = (tab.content || '').match(/^\s*#\s+(.+)$/m)?.[1]?.trim() || tab.name.replace(/\.md$/i, '');
    const contentHtml = root?.outerHTML || '<div class="md-view"><pre>' + esc(tab.content) + '</pre></div>';
    const bodyInner = outlineHtml
      ? '<div class="md-export-layout">' + outlineHtml + '<main class="md-export-main">' + contentHtml + '</main></div>'
      : contentHtml;
    const bodyTag = outlineHtml ? '<body class="has-outline">' : '<body>';
    const html = '<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n'
      + '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
      + '<title>' + esc(title) + '</title>\n'
      + '<meta name="generator" content="KiraKira Markdown 导出">\n'
      + '<style>' + exportCss + '</style>\n</head>\n' + bodyTag + '\n'
      + bodyInner
      + '\n' + (outlineHtml ? OUTLINE_JS + '\n' : '') + LIGHTBOX_JS + '\n</body>\n</html>\n';
    return { html, title, imgStats, mermaidStats, stripped, outlineStats: { count: headings.length } };
  }

  /** 导出当前标签为 HTML。 */
  /**
   * 导出当前标签为 HTML。
   *
   * opts.nextToSource = true：直接导到 md 同目录、同名 .html，**不弹保存框**
   * （工具栏按钮走这条路，用户明确要求「默认导出在 md 所在目录」）。
   * 否则弹保存对话框（快捷键 / 右键菜单走这条路，给用户选位置的自由）。
   */
  async function exportTab(tab, opts = {}) {
    if (!tab) { MI.toast('先打开一个 Markdown 文件', 'err'); return; }
    if (!/\.(md|markdown)$/i.test(tab.name)) { MI.toast('只能导出 Markdown 文件（当前是 ' + tab.name + '）', 'err'); return; }
    try {
      const { html, imgStats } = await build(tab);
      const defaultName = tab.name.replace(/\.(md|markdown)$/i, '.html');
      let target;
      if (opts.nextToSource) {
        if (!tab.path) throw Error('这个文件还没有保存到磁盘，无法确定导出位置');
        const dir = String(tab.path).replace(/[\\/][^\\/]+$/, '');
        const sep = String(tab.path).includes('\\') ? '\\' : '/';
        target = dir + sep + defaultName;
        // 已经存在时问一次是否覆盖 —— 静默覆盖别人的文件不可接受。
        const existing = await window.myIDE.fs.fileVersion?.(target);
        if (existing && !existing.absent && !existing.error) {
          const ok = window.Modal?.confirm
            ? await window.Modal.confirm('覆盖同名文件', esc(target) + '\n\n同目录下已有同名 HTML，是否覆盖？')
            : confirm('同目录下已有同名 HTML，是否覆盖？');
          if (!ok) return;
        }
      } else {
        const picked = await window.myIDE.fs.pickSave('导出为 HTML', defaultName, [{ name: 'HTML', extensions: ['html', 'htm'] }]);
        target = picked?.filePath || picked?.path || picked;
        if (!target) return; // 用户取消
      }
      const written = await window.myIDE.fs.writeFile(target, html, null, null);
      if (written?.error) throw Error(written.error);
      // 失败的要明说到底哪几张没进文件，别让用户以为导出物完整
      if (imgStats.failed) {
        const parts = ['已导出 ' + target.split(/[\\/]/).pop()];
        if (imgStats.inlined) parts.push('内嵌 ' + imgStats.inlined + ' 张图');
        parts.push(imgStats.failed + ' 张图下载/读取失败，仍是外链');
        MI.toast(parts.join('，'), 'err');
      }
    } catch (error) {
      MI.toast('导出失败：' + ((error && error.message) || error), 'err');
    }
  }

  return { exportTab, build };
})();
