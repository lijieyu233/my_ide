// pdf-reader.js —— 自研 PDF.js 四层书籍/论文阅读器
// 架构：虚拟滚动 HiDPI Canvas + 透明对齐 TextLayer + 百分比坐标高亮/框选层 + 原生目录 & AI 伴读桥
window.PdfReader = (() => {
  const PREFS_KEY = 'myide-pdf-prefs:v1';
  const HIGHLIGHT_COLORS = ['yellow', 'green', 'blue', 'pink'];
  const DEFAULT_PREFS = {
    fitMode: 'width', // 'width' | 'page' | 'custom'
    scale: 1.2,
    spread: false,
    paginated: false,
    autoCrop: false,
    focusMode: false,
    theme: 'auto', // 'auto' | 'paper' | 'dark' | 'light' | 'green' | 'eink'
  };

  function loadPrefs() {
    try {
      const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
      if (raw && typeof raw === 'object') return { ...DEFAULT_PREFS, ...raw };
    } catch {}
    return { ...DEFAULT_PREFS };
  }

  function savePrefs(p) {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch {}
  }

  function resolveTheme(prefTheme) {
    if (['paper', 'dark', 'light', 'green', 'eink'].includes(prefTheme)) return prefTheme;
    const isLight = !!(window.Theme?.isLight?.() || document.body?.classList?.contains('theme-light-family'));
    return isLight ? 'light' : 'dark';
  }

  /**
   * 扫描页面画布的有效墨迹外接框，用于「自动裁白边」。
   * 返回归一化四边裁切比例 { left, top, right, bottom }（均在 0..0.32 之间，保留呼吸留白）。
   */
  function detectInkCrop(canvas) {
    try {
      const sw = Math.min(200, canvas.width);
      const sh = Math.max(1, Math.round((canvas.height / Math.max(1, canvas.width)) * sw));
      const tmp = document.createElement('canvas');
      tmp.width = sw;
      tmp.height = sh;
      const ctx = tmp.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, sw, sh);
      ctx.drawImage(canvas, 0, 0, sw, sh);
      const data = ctx.getImageData(0, 0, sw, sh).data;
      let minX = sw, minY = sh, maxX = -1, maxY = -1;
      for (let y = 0; y < sh; y++) {
        const row = y * sw * 4;
        for (let x = 0; x < sw; x++) {
          const i = row + x * 4;
          const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          if (lum < 244) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX <= minX || maxY <= minY) return { left: 0, top: 0, right: 0, bottom: 0 };
      const padX = Math.max(3, Math.round(sw * 0.025));
      const padY = Math.max(3, Math.round(sh * 0.02));
      const left = Math.max(0, Math.min(0.28, (minX - padX) / sw));
      const right = Math.max(0, Math.min(0.28, (sw - 1 - maxX - padX) / sw));
      const top = Math.max(0, Math.min(0.28, (minY - padY) / sh));
      const bottom = Math.max(0, Math.min(0.28, (sh - 1 - maxY - padY) / sh));
      if (left + right < 0.04 && top + bottom < 0.04) return { left: 0, top: 0, right: 0, bottom: 0 };
      return { left, top, right, bottom };
    } catch {
      return { left: 0, top: 0, right: 0, bottom: 0 };
    }
  }

  /** 将 PDF.js 原生目录树解析为 { title, pageIndex, items[] } */
  async function resolvePdfOutline(pdfDoc, rawItems, depth = 0) {
    if (!Array.isArray(rawItems) || !rawItems.length || depth > 6) return [];
    const out = [];
    for (const item of rawItems) {
      const title = String(item?.title || '').replace(/\s+/g, ' ').trim();
      if (!title) continue;
      let pageIndex = null;
      try {
        let dest = item.dest;
        if (typeof dest === 'string') dest = await pdfDoc.getDestination(dest);
        if (Array.isArray(dest) && dest[0]) {
          if (typeof dest[0] === 'number') pageIndex = dest[0];
          else pageIndex = await pdfDoc.getPageIndex(dest[0]);
        }
      } catch {}
      const children = item.items?.length ? await resolvePdfOutline(pdfDoc, item.items, depth + 1) : [];
      out.push({ title, pageIndex: Number.isSafeInteger(pageIndex) && pageIndex >= 0 ? pageIndex : null, items: children });
    }
    return out;
  }

  /** 把选中 Range 在页面内的所有 ClientRects 归一化为 0..1 百分比坐标 */
  function normalizeSelectionRects(range, containerEl) {
    const base = containerEl.getBoundingClientRect();
    if (!base.width || !base.height) return [];
    const out = [];
    for (const r of range.getClientRects()) {
      if (r.width < 2 || r.height < 2) continue;
      const x = Math.max(0, Math.min(1, (r.left - base.left) / base.width));
      const y = Math.max(0, Math.min(1, (r.top - base.top) / base.height));
      const w = Math.max(0.002, Math.min(1 - x, r.width / base.width));
      const h = Math.max(0.002, Math.min(1 - y, r.height / base.height));
      out.push({
        x: Math.round(x * 10000) / 10000,
        y: Math.round(y * 10000) / 10000,
        w: Math.round(w * 10000) / 10000,
        h: Math.round(h * 10000) / 10000,
      });
      if (out.length >= 48) break;
    }
    return out;
  }

  /** 将 PDF.js TextContent 精准贴合渲染到透明 TextLayer */
  function paintTextLayer(pdfjsLib, textContent, viewport, layerEl, searchQuery = '') {
    layerEl.replaceChildren();
    const q = String(searchQuery || '').trim().toLowerCase();
    const frag = document.createDocumentFragment();
    const utilTransform = pdfjsLib?.Util?.transform;

    for (const item of textContent.items || []) {
      const str = item?.str;
      if (!str) continue;
      const span = document.createElement('span');
      span.textContent = str;
      const tx = utilTransform
        ? utilTransform(viewport.transform, item.transform)
        : [item.transform[0] * viewport.scale, 0, 0, -item.transform[3] * viewport.scale, item.transform[4] * viewport.scale, viewport.height - item.transform[5] * viewport.scale];
      const fontHeight = Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || 12;
      const angle = Math.atan2(tx[1], tx[0]);
      const left = tx[4];
      const top = tx[5] - fontHeight * 0.88;
      span.style.left = left.toFixed(2) + 'px';
      span.style.top = top.toFixed(2) + 'px';
      span.style.fontSize = fontHeight.toFixed(2) + 'px';
      span.style.fontFamily = 'sans-serif';
      const targetWidth = (item.width || 0) * viewport.scale;
      if (targetWidth > 0 && str.length > 0) {
        span.dataset.targetWidth = String(targetWidth);
      }
      if (Math.abs(angle) > 0.01) {
        span.style.transform = `rotate(${angle.toFixed(4)}rad)`;
      }
      if (q && str.toLowerCase().includes(q)) {
        span.classList.add('pdf-search-hit');
      }
      frag.appendChild(span);
    }
    layerEl.appendChild(frag);

    // 水平比例微调：让透明选区宽度与真实 PDF 排版宽度对齐
    for (const span of layerEl.children) {
      const tw = parseFloat(span.dataset.targetWidth || '0');
      if (!tw) continue;
      const actual = span.getBoundingClientRect().width;
      if (actual > 1) {
        const sx = tw / actual;
        if (Number.isFinite(sx) && sx > 0.35 && sx < 3.2) {
          const prev = span.style.transform ? span.style.transform + ' ' : '';
          span.style.transform = prev + `scaleX(${sx.toFixed(3)})`;
        }
      }
      delete span.dataset.targetWidth;
    }
  }

  function mount({ path, buffer, embedded = false }) {
    const prefs = loadPrefs();
    const shell = document.createElement('div');
    shell.className = 'pdf-reader-shell' + (embedded ? ' is-embedded' : '');
    shell.dataset.pdfPath = path;
    shell.dataset.pdfTheme = resolveTheme(prefs.theme);

    const saved = embedded ? { index: 0, total: null, bookmarks: [] } : (window.Reader?.getPdfState?.(path) || { index: 0, total: null, bookmarks: [] });
    const pendingIdx = embedded ? null : window.Reader?.consumePendingPdfPage?.(path);
    let currentIndex = pendingIdx != null ? pendingIdx : (saved.index || 0);
    let totalPages = saved.total || 0;
    let pdfDoc = null;
    let pdfjsLib = null;
    let disposed = false;
    let outlineTree = [];
    let boxMode = false;
    let activeMarkStyle = 'highlight';
    let noteFilter = 'all';
    let bookNotes = [];
    let notesVersion = null;
    let searchQuery = '';
    let searchMatches = []; // [{ pageIndex }]
    let searchCursor = -1;
    let currentScale = prefs.scale || 1.2;
    let basePageSize = { width: 612, height: 792 };
    let pdfTts = { active: false, paused: false, segments: [], segIdx: 0, pageIdx: 0, seq: 0 };

    const renderedPages = new Map(); // pageIndex -> { task, canvas, scale, crop }
    const pageTextCache = new Map(); // pageIndex -> string
    const pageMeta = new Map(); // pageIndex -> { width, height, crop }
    const slotEls = [];
    let observer = null;
    let scrollSyncTimer = null;
    let relayoutTimer = null;
    let pendingSelection = null; // { pageIndex, text, rects, areaImage }

    // ---------- 1. 顶部工具栏 ----------
    const bar = document.createElement('div');
    bar.className = 'pdf-reader-bar';

    const mkBtn = (label, title, cls = 'pdf-btn') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.textContent = label;
      if (title) b.title = title;
      return b;
    };

    const navGroup = document.createElement('div');
    navGroup.className = 'pdf-bar-group';
    if (!embedded && window.ReadingSpace?.isActive?.()) {
      const backShelfBtn = mkBtn('← 书架', '返回书架');
      backShelfBtn.onclick = () => window.ReadingSpace.showShelf();
      navGroup.append(backShelfBtn);
    }
    const prevBtn = mkBtn('上一页', '上一页 (← / PageUp)');
    const pageInput = document.createElement('input');
    pageInput.type = 'number';
    pageInput.min = '1';
    pageInput.className = 'pdf-page-input';
    pageInput.setAttribute('aria-label', 'PDF 当前页码');
    const totalSpan = document.createElement('span');
    totalSpan.className = 'pdf-page-total';
    const nextBtn = mkBtn('下一页', '下一页 (→ / PageDown)');
    navGroup.append(prevBtn, pageInput, totalSpan, nextBtn);

    const sep1 = document.createElement('span'); sep1.className = 'pdf-bar-sep';

    const zoomGroup = document.createElement('div');
    zoomGroup.className = 'pdf-bar-group';
    const zoomOutBtn = mkBtn('−', '缩小 (Ctrl+滚轮)');
    const zoomVal = document.createElement('span');
    zoomVal.className = 'pdf-zoom-val';
    const zoomInBtn = mkBtn('+', '放大 (Ctrl+滚轮)');
    const fitWidthBtn = mkBtn('适宽', '适合容器宽度');
    const fitPageBtn = mkBtn('整页', '适合整页高度');
    zoomGroup.append(zoomOutBtn, zoomVal, zoomInBtn, fitWidthBtn);

    const viewGroup = document.createElement('div');
    viewGroup.className = 'pdf-bar-group';
    const spreadBtn = mkBtn('双页', '切换单页 / 双页对照');
    const paginatedBtn = mkBtn('分页', '切换连续滚动 / 分页翻页模式');
    const cropBtn = mkBtn('裁白边', '自动检测并裁去页边留白');
    const themeBtn = mkBtn('护眼', '切换跟随 / 纸感 / 深色 / 原白 / 护眼绿 / 墨水屏');

    const spacer = document.createElement('span');
    spacer.className = 'pdf-bar-spacer';

    const toolGroup = document.createElement('div');
    toolGroup.className = 'pdf-bar-group';
    const boxBtn = mkBtn('框选', '框选页面中的公式、图表或表格（也可按住 Alt 拖拽）');
    const searchBtn = mkBtn('搜索', '全文搜索 (Ctrl+F)');
    const ttsBtn = mkBtn('听书', '朗读当前 PDF 页并自动翻页');
    const parallelBtn = mkBtn('平行', '双书平行对照阅读（可并排 PDF 或 EPUB/TXT 并联动翻页）');
    const focusBtn = mkBtn('专注', '沉浸专注模式（Alt+F，自动隐藏顶栏与底栏，悬停边缘呼出）');
    const markBtn = mkBtn('书签', '为当前页添加书签');
    const noteBtn = mkBtn('批注', '打开高亮与图文笔记抽屉');

    const viewDetails = document.createElement('details');
    viewDetails.className = 'pdf-view-menu';
    const viewSummary = document.createElement('summary');
    viewSummary.className = 'pdf-btn';
    viewSummary.textContent = '视图 ▾';
    viewSummary.title = '排版、主题、框选、听书、平行对照与专注模式';
    const viewPop = document.createElement('div');
    viewPop.className = 'pdf-view-pop';
    viewPop.append(fitPageBtn, spreadBtn, paginatedBtn, cropBtn, themeBtn, boxBtn, ttsBtn, parallelBtn, focusBtn, markBtn);
    viewDetails.append(viewSummary, viewPop);

    const aiDetails = document.createElement('details');
    aiDetails.className = 'pdf-ai-menu';
    const aiSummary = document.createElement('summary');
    aiSummary.className = 'pdf-btn';
    aiSummary.textContent = '✦ AI 伴读 ▾';
    aiSummary.title = '携带当前页正文喂给右侧 DSH / 反重力 AI';
    const aiPop = document.createElement('div');
    aiPop.className = 'pdf-ai-pop';
    for (const [mode, lbl] of [
      ['explain', '精讲当前页核心内容'],
      ['summary', '总结当前页要点'],
      ['diagram', '提取概念关系图 (.drawio)'],
      ['translate', '翻译当前页正文'],
      ['feynman', '出 3 道费曼自测题'],
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = lbl;
      b.onclick = () => {
        aiDetails.open = false;
        void askAiOnCurrentPage(mode);
      };
      aiPop.append(b);
    }
    aiDetails.append(aiSummary, aiPop);
    if (embedded) {
      boxBtn.hidden = true;
      ttsBtn.hidden = true;
      parallelBtn.hidden = true;
      focusBtn.hidden = true;
      markBtn.hidden = true;
      noteBtn.hidden = true;
      aiDetails.hidden = true;
      spreadBtn.hidden = true;
      fitPageBtn.hidden = true;
    }
    toolGroup.append(searchBtn, noteBtn, viewDetails, aiDetails);

    bar.append(navGroup, sep1, zoomGroup, spacer, toolGroup);

    // ---------- 2. 悬浮全文搜索栏 ----------
    const searchBar = document.createElement('div');
    searchBar.className = 'pdf-search-bar';
    searchBar.hidden = true;
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'pdf-search-input';
    searchInput.placeholder = '全文搜索 PDF…';
    searchInput.setAttribute('aria-label', '全文搜索 PDF');
    const searchCount = document.createElement('span');
    searchCount.className = 'pdf-search-count';
    searchCount.textContent = '0/0';
    const searchPrev = mkBtn('↑', '上一处');
    const searchNext = mkBtn('↓', '下一处');
    const searchClose = mkBtn('×', '关闭搜索 (Esc)');
    searchBar.append(searchInput, searchCount, searchPrev, searchNext, searchClose);

    // ---------- 3. 主体（滚动页区 + 笔记抽屉 + 浮动划词条） ----------
    const body = document.createElement('div');
    body.className = 'pdf-body';
    const scrollEl = document.createElement('div');
    scrollEl.className = 'pdf-scroll';
    scrollEl.tabIndex = 0;
    const pagesEl = document.createElement('div');
    pagesEl.className = 'pdf-pages';
    pagesEl.innerHTML = '<div class="pdf-loading">正在加载 PDF 文档…</div>';
    scrollEl.append(pagesEl);

    const selPop = document.createElement('div');
    selPop.className = 'pdf-sel-pop';
    selPop.hidden = true;

    const noteDrawer = document.createElement('aside');
    noteDrawer.className = 'pdf-note-drawer';
    noteDrawer.hidden = true;
    noteDrawer.innerHTML =
      '<div class="pdf-note-head"><strong>PDF 高亮与笔记</strong><div style="display:flex;gap:4px"><button type="button" class="pdf-btn" data-pdf-note-export title="导出整书笔记为 Obsidian Markdown">导出 MD</button><button type="button" class="pdf-btn" data-pdf-note-close>关闭</button></div></div>' +
      '<div class="pdf-note-filters">' +
        '<button type="button" class="pdf-btn active" data-note-filter="all">全部</button>' +
        '<button type="button" class="pdf-btn" data-note-filter="highlight">高亮</button>' +
        '<button type="button" class="pdf-btn" data-note-filter="area">图摘</button>' +
        '<button type="button" class="pdf-btn" data-note-filter="note">笔记</button>' +
      '</div>' +
      '<div class="pdf-note-list"></div>' +
      '<div class="pdf-note-compose">' +
        '<textarea rows="3" placeholder="记录当前页的想法…"></textarea>' +
        '<button type="button" class="pdf-btn active pdf-note-save">保存到当前页</button>' +
      '</div>';

    // 底部阅读进度滑块 + 导航历史 + 听书（小幻阅读风格）
    const scrubberBar = document.createElement('div');
    scrubberBar.className = 'pdf-scrubber-bar';
    const footPrevBtn = mkBtn('‹', '上一页', 'reader-foot-icon');
    const histBackBtn = mkBtn('↩', '返回上一浏览位置', 'reader-foot-icon');
    histBackBtn.disabled = true;
    const histFwdBtn = mkBtn('↪', '前进到下一浏览位置', 'reader-foot-icon');
    histFwdBtn.disabled = true;
    const scrubberLabel = document.createElement('span');
    scrubberLabel.className = 'rp-scrubber-meta';
    const scrubberRange = document.createElement('input');
    scrubberRange.type = 'range';
    scrubberRange.min = '0';
    scrubberRange.max = '0';
    scrubberRange.value = '0';
    scrubberRange.className = 'rp-scrubber-range';
    scrubberRange.setAttribute('aria-label', 'PDF 阅读进度滑块');
    const scrubberEta = document.createElement('span');
    scrubberEta.className = 'rp-scrubber-meta';
    const footTtsBtn = embedded ? null : mkBtn('', '听书朗读当前 PDF', 'reader-foot-icon');
    if (footTtsBtn) {
      footTtsBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 9v3a1.5 1.5 0 0 0 1.5 1.5h.5V8.5H4.5A1.5 1.5 0 0 0 3 9zm10 0v3a1.5 1.5 0 0 1-1.5 1.5H11V8.5h.5A1.5 1.5 0 0 1 13 9zM3 9V8a5 5 0 0 1 10 0v1"/></svg>';
      footTtsBtn.onclick = () => void togglePdfTts();
    }
    const footNextBtn = mkBtn('›', '下一页', 'reader-foot-icon');
    const scrubberTip = document.createElement('div');
    scrubberTip.className = 'rp-scrubber-tip';
    scrubberTip.hidden = true;
    scrubberBar.append(footPrevBtn, histBackBtn, histFwdBtn, scrubberLabel, scrubberRange, scrubberEta, ...(footTtsBtn ? [footTtsBtn] : []), footNextBtn);
    const pageHistory = [];
    let pageHistoryPos = -1;
    const syncHistoryBtns = () => {
      histBackBtn.disabled = pageHistoryPos <= 0;
      histFwdBtn.disabled = pageHistoryPos < 0 || pageHistoryPos >= pageHistory.length - 1;
    };
    const pushPageHistory = (idx) => {
      if (!Number.isSafeInteger(idx)) return;
      if (pageHistory[pageHistoryPos] === idx) { syncHistoryBtns(); return; }
      pageHistory.splice(pageHistoryPos + 1);
      pageHistory.push(idx);
      if (pageHistory.length > 50) pageHistory.shift();
      pageHistoryPos = pageHistory.length - 1;
      syncHistoryBtns();
    };
    footPrevBtn.onclick = () => gotoPage(currentIndex - (prefs.spread ? 2 : 1));
    footNextBtn.onclick = () => gotoPage(currentIndex + (prefs.spread ? 2 : 1));
    histBackBtn.onclick = () => {
      if (pageHistoryPos <= 0) return;
      pageHistoryPos--;
      syncHistoryBtns();
      gotoPage(pageHistory[pageHistoryPos], { fromHistory: true });
    };
    histFwdBtn.onclick = () => {
      if (pageHistoryPos < 0 || pageHistoryPos >= pageHistory.length - 1) return;
      pageHistoryPos++;
      syncHistoryBtns();
      gotoPage(pageHistory[pageHistoryPos], { fromHistory: true });
    };

    const hotTop = document.createElement('div');
    hotTop.className = 'rp-focus-hotspot-top';
    const hotBottom = document.createElement('div');
    hotBottom.className = 'rp-focus-hotspot-bottom';
    hotTop.addEventListener('pointerenter', () => shell.classList.add('is-chrome-peek'));
    bar.addEventListener('pointerleave', () => shell.classList.remove('is-chrome-peek'));
    hotBottom.addEventListener('pointerenter', () => shell.classList.add('is-chrome-peek-bottom'));
    scrubberBar.addEventListener('pointerleave', () => shell.classList.remove('is-chrome-peek-bottom'));

    body.append(scrollEl, noteDrawer, selPop);
    shell.append(hotTop, bar, searchBar, body, scrubberTip, scrubberBar, hotBottom);

    const parallel = (!embedded && window.ReaderPlus?.createParallelController) ? window.ReaderPlus.createParallelController({
      hostEl: shell,
      primaryBodyEl: body,
      getPrimaryProgress: () => ({ index: currentIndex, total: totalPages }),
      syncPrimary: ({ ratio }) => {
        if (totalPages > 1 && Number.isFinite(ratio)) gotoPage(Math.round(ratio * (totalPages - 1)));
      },
      onToggle: (opened) => {
        parallelBtn.setAttribute('aria-pressed', String(opened));
        setTimeout(() => relayoutAll(true), 80);
      },
    }) : null;

    const readingTimer = embedded ? null : setInterval(() => {
      if (!disposed && document.visibilityState !== 'hidden' && shell.isConnected) {
        window.ReaderPlus?.recordReadingTick?.(path, 15);
      }
    }, 15000);

    function syncPaginatedSlots() {
      const isPag = !!prefs.paginated;
      pagesEl.classList.toggle('is-paginated', isPag);
      if (!isPag) return;
      const showSet = new Set([currentIndex]);
      if (prefs.spread && currentIndex + 1 < totalPages) showSet.add(currentIndex + 1);
      for (let i = 0; i < slotEls.length; i++) {
        slotEls[i]?.classList.toggle('is-page-current', showSet.has(i));
      }
    }

    // ---------- 状态与布局同步 ----------
    function syncToolbar() {
      if (totalPages > 0 && currentIndex >= totalPages) currentIndex = totalPages - 1;
      if (currentIndex < 0) currentIndex = 0;
      pageInput.value = String(currentIndex + 1);
      if (totalPages > 0) pageInput.max = String(totalPages);
      totalSpan.textContent = totalPages ? `/ ${totalPages} 页` : '页';
      prevBtn.disabled = currentIndex <= 0;
      nextBtn.disabled = !totalPages || currentIndex >= totalPages - 1;
      zoomVal.textContent = Math.round(currentScale * 100) + '%';
      fitWidthBtn.setAttribute('aria-pressed', String(prefs.fitMode === 'width'));
      fitPageBtn.setAttribute('aria-pressed', String(prefs.fitMode === 'page'));
      spreadBtn.setAttribute('aria-pressed', String(!!prefs.spread));
      paginatedBtn.setAttribute('aria-pressed', String(!!prefs.paginated));
      cropBtn.setAttribute('aria-pressed', String(!!prefs.autoCrop));
      focusBtn.setAttribute('aria-pressed', String(!!prefs.focusMode));
      boxBtn.setAttribute('aria-pressed', String(boxMode));
      ttsBtn.setAttribute('aria-pressed', String(pdfTts.active));
      ttsBtn.textContent = pdfTts.active ? (pdfTts.paused ? '继续听' : '暂停听') : '听书';
      shell.classList.toggle('is-box-mode', boxMode);
      shell.classList.toggle('is-focus', !!prefs.focusMode);
      const themeNames = { auto: '跟随', paper: '纸感', dark: '深色', light: '原白', green: '护眼绿', eink: '墨水屏' };
      themeBtn.textContent = '主题:' + (themeNames[prefs.theme] || '跟随');
      shell.dataset.pdfTheme = resolveTheme(prefs.theme);
      pagesEl.classList.toggle('is-spread', !!prefs.spread);
      syncPaginatedSlots();
      const maxIdx = Math.max(0, (totalPages || 1) - 1);
      scrubberRange.max = String(maxIdx);
      scrubberRange.value = String(Math.max(0, Math.min(maxIdx, currentIndex)));
      const pct = totalPages ? Math.round(((currentIndex + 1) / totalPages) * 100) : 0;
      scrubberLabel.textContent = totalPages ? `${currentIndex + 1} / ${totalPages} · ${pct}%` : '加载中…';
      scrubberEta.textContent = totalPages ? (window.ReaderPlus?.estimateRemainingText?.(currentIndex, totalPages, 'pdf', path) || '') : '';
    }

    function computeTargetScale() {
      const availW = Math.max(320, (scrollEl.clientWidth || 760) - 48);
      const availH = Math.max(320, (scrollEl.clientHeight || 640) - 40);
      if (prefs.fitMode === 'width') {
        const colW = prefs.spread ? Math.max(240, (availW - 16) / 2) : Math.min(availW, 1080);
        return Math.max(0.5, Math.min(2.6, colW / Math.max(100, basePageSize.width)));
      }
      if (prefs.fitMode === 'page') {
        return Math.max(0.4, Math.min(2.6, availH / Math.max(100, basePageSize.height)));
      }
      return Math.max(0.5, Math.min(3.0, prefs.scale || 1.2));
    }

    function applySlotGeometry(slot, pageIdx) {
      const meta = pageMeta.get(pageIdx) || basePageSize;
      const fullW = Math.round(meta.width * currentScale);
      const fullH = Math.round(meta.height * currentScale);
      const crop = prefs.autoCrop && meta.crop ? meta.crop : { left: 0, top: 0, right: 0, bottom: 0 };
      const visW = Math.max(80, Math.round(fullW * (1 - crop.left - crop.right)));
      const visH = Math.max(80, Math.round(fullH * (1 - crop.top - crop.bottom)));
      slot.style.width = visW + 'px';
      slot.style.height = visH + 'px';
      const inner = slot.querySelector('.pdf-page-inner');
      if (inner) {
        inner.style.width = fullW + 'px';
        inner.style.height = fullH + 'px';
        inner.style.transform = `translate(${-Math.round(fullW * crop.left)}px, ${-Math.round(fullH * crop.top)}px)`;
      }
    }

    function hideSelPop() {
      selPop.hidden = true;
      pendingSelection = null;
    }

    function showSelPopAt(clientX, clientY, mode) {
      selPop.replaceChildren();
      if (mode === 'text') {
        const styleGroup = document.createElement('span');
        styleGroup.className = 'rp-style-group';
        for (const [st, lbl] of [['highlight', '高亮'], ['underline', '下划'], ['squiggly', '波浪']]) {
          const sb = document.createElement('button');
          sb.type = 'button';
          sb.className = 'rp-style-btn' + (st === activeMarkStyle ? ' active' : '');
          sb.textContent = lbl;
          sb.dataset.markStyle = st;
          sb.setAttribute('aria-pressed', String(st === activeMarkStyle));
          sb.onclick = () => {
            activeMarkStyle = st;
            styleGroup.querySelectorAll('.rp-style-btn').forEach((x) => {
              const on = x.dataset.markStyle === st;
              x.classList.toggle('active', on);
              x.setAttribute('aria-pressed', String(on));
            });
          };
          styleGroup.append(sb);
        }
        selPop.append(styleGroup);
        for (const col of HIGHLIGHT_COLORS) {
          const dot = document.createElement('button');
          dot.type = 'button';
          dot.className = 'pdf-color-dot';
          dot.dataset.color = col;
          dot.title = '标记（' + ({ yellow: '黄', green: '绿', blue: '蓝', pink: '粉' }[col]) + '）';
          dot.onclick = () => { void saveHighlightNote({ color: col, style: activeMarkStyle, openDrawer: false }); };
          selPop.append(dot);
        }
        const sep = document.createElement('span'); sep.className = 'pdf-bar-sep';
        const trAction = mkBtn('即译', '原地弹出即译与词典释义浮窗');
        trAction.onclick = () => {
          const sel = pendingSelection;
          const bRect = selPop.getBoundingClientRect();
          hideSelPop();
          if (sel?.text && window.ReaderPlus?.showInlineTranslate) {
            window.ReaderPlus.showInlineTranslate({
              anchorEl: body,
              clientX: bRect.left + bRect.width / 2,
              clientY: bRect.bottom,
              text: sel.text,
              bookTitle: path.split(/[\\/]/).pop().replace(/\.pdf$/i, ''),
              chapterTitle: `第 ${sel.pageIndex + 1} 页`,
              onSaveNote: async (translated) => {
                pendingSelection = sel;
                await saveHighlightNote({ color: 'blue', style: 'underline', body: '【译文】\n' + translated, openDrawer: false });
                window.MI?.toast?.('已将译文存入本书笔记');
              },
              onAskAi: () => { void askAiWithSelection(sel); },
            });
          }
        };
        const noteAction = mkBtn('记笔记', '高亮并打开笔记编辑');
        noteAction.onclick = () => { void saveHighlightNote({ color: 'yellow', style: activeMarkStyle, openDrawer: true }); };
        const aiAction = mkBtn('✦ 问 AI', '携带选中文字问右侧 AI');
        aiAction.onclick = () => {
          const sel = pendingSelection;
          hideSelPop();
          if (sel) void askAiWithSelection(sel);
        };
        const copyAction = mkBtn('复制', '复制选中文字');
        copyAction.onclick = () => {
          const txt = pendingSelection?.text || '';
          hideSelPop();
          if (txt) {
            if (window.myIDE?.clip?.copy) window.myIDE.clip.copy(txt);
            else navigator.clipboard?.writeText?.(txt).catch(() => {});
          }
        };
        selPop.append(sep, trAction, noteAction, aiAction, copyAction);
      } else if (mode === 'area') {
        const aiAction = mkBtn('✦ 截给 AI 讲解', '把框选的公式/图表高清截图发给右侧 DSH / 反重力 AI', 'pdf-btn active');
        aiAction.onclick = () => {
          const sel = pendingSelection;
          hideSelPop();
          if (sel) void askAiWithAreaSnip(sel);
        };
        const saveAction = mkBtn('存入图文笔记', '将框选区域保存为本书图文笔记');
        saveAction.onclick = () => { void saveAreaSnipNote(); };
        const cancelAction = mkBtn('取消', '取消框选');
        cancelAction.onclick = () => hideSelPop();
        selPop.append(aiAction, saveAction, cancelAction);
      }

      selPop.hidden = false;
      const bodyRect = body.getBoundingClientRect();
      const pw = selPop.offsetWidth || 260;
      const ph = selPop.offsetHeight || 34;
      const left = Math.max(8, Math.min(bodyRect.width - pw - 8, clientX - bodyRect.left - pw / 2));
      const top = Math.max(8, Math.min(bodyRect.height - ph - 8, clientY - bodyRect.top - ph - 10));
      selPop.style.left = left + 'px';
      selPop.style.top = top + 'px';
    }

    // ---------- Layer 3: 高亮与框选层渲染 ----------
    function renderPageHighlights(pageIdx) {
      const slot = slotEls[pageIdx];
      const layer = slot?.querySelector('.pdf-hl-layer');
      if (!layer) return;
      layer.replaceChildren();
      for (const n of bookNotes) {
        if (n.source?.index !== pageIdx || !Array.isArray(n.source?.rects) || !n.source.rects.length) continue;
        const isArea = !!n.source.areaImage;
        const col = HIGHLIGHT_COLORS.includes(n.color) ? n.color : 'yellow';
        const stCls = !isArea && ['highlight', 'underline', 'squiggly'].includes(n.style) ? ' hl-style-' + n.style : '';
        for (const r of n.source.rects) {
          const box = document.createElement('div');
          box.className = 'pdf-hl-rect ' + (isArea ? 'is-area' : 'hl-' + col + stCls);
          box.dataset.noteId = n.id;
          box.style.left = (r.x * 100) + '%';
          box.style.top = (r.y * 100) + '%';
          box.style.width = (r.w * 100) + '%';
          box.style.height = (r.h * 100) + '%';
          box.title = (n.body || n.quote || n.title || '查看笔记').slice(0, 120);
          box.onclick = (e) => {
            e.stopPropagation();
            noteDrawer.hidden = false;
            renderNotesDrawer(n.id);
          };
          layer.appendChild(box);
        }
      }
    }

    function renderAllHighlights() {
      for (let i = 0; i < slotEls.length; i++) renderPageHighlights(i);
    }

    // ---------- Layer 1 + 2: 虚拟滚动单页渲染 ----------
    function trimDistantPages(centerIdx) {
      if (renderedPages.size <= 14) return;
      for (const [idx, entry] of renderedPages) {
        if (Math.abs(idx - centerIdx) <= 7) continue;
        try { entry.task?.cancel?.(); } catch {}
        const slot = slotEls[idx];
        if (slot) {
          const inner = slot.querySelector('.pdf-page-inner');
          const c = inner?.querySelector('canvas');
          if (c) { c.width = 0; c.height = 0; c.remove(); }
          inner?.querySelector('.pdf-text-layer')?.replaceChildren();
          const ph = slot.querySelector('.pdf-page-placeholder');
          if (ph) ph.hidden = false;
        }
        renderedPages.delete(idx);
        if (observer && slot) observer.observe(slot);
      }
    }

    async function renderPage(pageIdx, force = false) {
      if (disposed || !pdfDoc || pageIdx < 0 || pageIdx >= totalPages) return;
      const existing = renderedPages.get(pageIdx);
      if (!force && existing && existing.scale === currentScale && existing.cropOn === !!prefs.autoCrop) return;
      if (existing?.task) {
        try { existing.task.cancel(); } catch {}
      }

      const slot = slotEls[pageIdx];
      if (!slot) return;
      const inner = slot.querySelector('.pdf-page-inner');
      const textLayer = inner.querySelector('.pdf-text-layer');
      const ph = slot.querySelector('.pdf-page-placeholder');

      const record = { task: null, scale: currentScale, cropOn: !!prefs.autoCrop };
      renderedPages.set(pageIdx, record);

      try {
        const page = await pdfDoc.getPage(pageIdx + 1);
        if (disposed || renderedPages.get(pageIdx) !== record) return;
        const baseVp = page.getViewport({ scale: 1 });
        const meta = pageMeta.get(pageIdx) || { width: baseVp.width, height: baseVp.height, crop: null };
        meta.width = baseVp.width;
        meta.height = baseVp.height;
        pageMeta.set(pageIdx, meta);

        const viewport = page.getViewport({ scale: currentScale });
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        let canvas = inner.querySelector('.pdf-page-canvas');
        if (!canvas) {
          canvas = document.createElement('canvas');
          canvas.className = 'pdf-page-canvas';
          inner.prepend(canvas);
        }
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = Math.round(viewport.width) + 'px';
        canvas.style.height = Math.round(viewport.height) + 'px';

        const ctx = canvas.getContext('2d', { alpha: false });
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const task = page.render({ canvasContext: ctx, viewport });
        record.task = task;
        await task.promise;
        if (disposed || renderedPages.get(pageIdx) !== record) return;

        if (prefs.autoCrop && !meta.crop) {
          meta.crop = detectInkCrop(canvas);
        }
        applySlotGeometry(slot, pageIdx);
        if (ph) ph.hidden = true;

        // Layer 2: 透明对齐文字层
        const textContent = await page.getTextContent();
        if (disposed || renderedPages.get(pageIdx) !== record) return;
        const plainText = (textContent.items || []).map((it) => it.str + (it.hasEOL ? '\n' : '')).join('');
        pageTextCache.set(pageIdx, plainText);
        paintTextLayer(pdfjsLib, textContent, viewport, textLayer, searchQuery);
        renderPageHighlights(pageIdx);
        trimDistantPages(currentIndex);
      } catch (err) {
        if (err?.name !== 'RenderingCancelledException' && !disposed) {
          if (ph) { ph.hidden = false; ph.textContent = `第 ${pageIdx + 1} 页渲染失败`; }
        }
      }
    }

    function bindBoxSelection(slot, pageIdx) {
      const boxLayer = slot.querySelector('.pdf-box-layer');
      const inner = slot.querySelector('.pdf-page-inner');
      let start = null;
      let marquee = null;

      const onDown = (e) => {
        if (e.button !== 0) return;
        if (!boxMode && !e.altKey) return;
        e.preventDefault();
        e.stopPropagation();
        hideSelPop();
        const rect = inner.getBoundingClientRect();
        start = {
          x: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
          y: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
          rect,
        };
        marquee = document.createElement('div');
        marquee.className = 'pdf-box-marquee';
        boxLayer.appendChild(marquee);
        boxLayer.style.display = 'block';
        try { boxLayer.setPointerCapture?.(e.pointerId); } catch {}
      };

      const onMove = (e) => {
        if (!start || !marquee) return;
        const cx = Math.max(0, Math.min(start.rect.width, e.clientX - start.rect.left));
        const cy = Math.max(0, Math.min(start.rect.height, e.clientY - start.rect.top));
        const left = Math.min(start.x, cx);
        const top = Math.min(start.y, cy);
        const w = Math.abs(cx - start.x);
        const h = Math.abs(cy - start.y);
        marquee.style.left = left + 'px';
        marquee.style.top = top + 'px';
        marquee.style.width = w + 'px';
        marquee.style.height = h + 'px';
      };

      const onUp = (e) => {
        if (!start) return;
        const s = start;
        start = null;
        if (marquee) { marquee.remove(); marquee = null; }
        if (!boxMode) boxLayer.style.display = '';
        const cx = Math.max(0, Math.min(s.rect.width, e.clientX - s.rect.left));
        const cy = Math.max(0, Math.min(s.rect.height, e.clientY - s.rect.top));
        const left = Math.min(s.x, cx);
        const top = Math.min(s.y, cy);
        const w = Math.abs(cx - s.x);
        const h = Math.abs(cy - s.y);
        if (w < 16 || h < 16 || !s.rect.width || !s.rect.height) return;

        const normRect = {
          x: Math.round((left / s.rect.width) * 10000) / 10000,
          y: Math.round((top / s.rect.height) * 10000) / 10000,
          w: Math.round((w / s.rect.width) * 10000) / 10000,
          h: Math.round((h / s.rect.height) * 10000) / 10000,
        };
        const canvas = inner.querySelector('.pdf-page-canvas');
        const areaImage = cropCanvasRegion(canvas, normRect);
        if (!areaImage) {
          window.MI?.toast?.('请等待当前页渲染完成后再框选', 'err');
          return;
        }
        pendingSelection = { pageIndex: pageIdx, text: '', rects: [normRect], areaImage };
        showSelPopAt(e.clientX, e.clientY, 'area');
      };

      slot.addEventListener('pointerdown', (e) => {
        if (e.altKey && !boxMode && e.button === 0) onDown(e);
      });
      boxLayer.addEventListener('pointerdown', onDown);
      boxLayer.addEventListener('pointermove', onMove);
      boxLayer.addEventListener('pointerup', onUp);
      boxLayer.addEventListener('pointercancel', onUp);
    }

    function cropCanvasRegion(canvas, normRect) {
      if (!canvas || !canvas.width || !canvas.height) return '';
      const sx = Math.max(0, Math.floor(normRect.x * canvas.width));
      const sy = Math.max(0, Math.floor(normRect.y * canvas.height));
      const sw = Math.max(1, Math.min(canvas.width - sx, Math.ceil(normRect.w * canvas.width)));
      const sh = Math.max(1, Math.min(canvas.height - sy, Math.ceil(normRect.h * canvas.height)));
      const maxDim = 960;
      const ratio = Math.min(1, maxDim / Math.max(sw, sh));
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(sw * ratio));
      out.height = Math.max(1, Math.round(sh * ratio));
      const ctx = out.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, out.width, out.height);
      let url = out.toDataURL('image/png');
      if (url.length > 420000) url = out.toDataURL('image/jpeg', 0.86);
      return url;
    }

    function buildPageSlots() {
      pagesEl.replaceChildren();
      slotEls.length = 0;
      renderedPages.clear();
      observer?.disconnect();

      observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const idx = Number(entry.target.dataset.page);
            void renderPage(idx);
          }
        }
      }, { root: scrollEl, rootMargin: '700px 0px' });

      const frag = document.createDocumentFragment();
      for (let i = 0; i < totalPages; i++) {
        const slot = document.createElement('div');
        slot.className = 'pdf-page-slot';
        slot.dataset.page = String(i);
        slot.innerHTML =
          '<div class="pdf-page-inner">' +
            '<div class="pdf-text-layer"></div>' +
            '<div class="pdf-hl-layer"></div>' +
            '<div class="pdf-box-layer"></div>' +
          '</div>' +
          `<div class="pdf-page-placeholder">第 ${i + 1} 页</div>` +
          `<div class="pdf-page-badge">${i + 1} / ${totalPages}</div>`;
        applySlotGeometry(slot, i);
        bindBoxSelection(slot, i);
        slotEls.push(slot);
        frag.appendChild(slot);
        observer.observe(slot);
      }
      pagesEl.appendChild(frag);
    }

    function relayoutAll(preservePage = true) {
      if (!totalPages) return;
      const keepIdx = currentIndex;
      currentScale = computeTargetScale();
      syncToolbar();
      renderedPages.forEach((entry) => { try { entry.task?.cancel?.(); } catch {} });
      renderedPages.clear();
      for (let i = 0; i < slotEls.length; i++) {
        applySlotGeometry(slotEls[i], i);
        observer?.observe(slotEls[i]);
      }
      if (preservePage && slotEls[keepIdx]) {
        slotEls[keepIdx].scrollIntoView?.({ block: 'start' });
      }
      for (let d = -1; d <= 2; d++) void renderPage(keepIdx + d, true);
    }

    function detectVisiblePage() {
      if (!slotEls.length) return currentIndex;
      const vpTop = scrollEl.getBoundingClientRect().top + 56;
      let best = currentIndex;
      for (let i = 0; i < slotEls.length; i++) {
        const r = slotEls[i].getBoundingClientRect();
        if (r.bottom > vpTop) { best = i; break; }
        best = i;
      }
      return best;
    }

    function gotoPage(nextIdx, { flashNoteId = '', fromHistory = false } = {}) {
      const target = Math.max(0, Math.min(Math.max(0, totalPages - 1), Number.isSafeInteger(nextIdx) ? nextIdx : (parseInt(nextIdx, 10) || 0)));
      currentIndex = target;
      if (!fromHistory) pushPageHistory(target);
      syncToolbar();
      const slot = slotEls[target];
      if (slot) {
        if (!prefs.paginated) slot.scrollIntoView?.({ block: 'start' });
        else scrollEl.scrollTop = 0;
        void renderPage(target);
        if (target + 1 < totalPages) void renderPage(target + 1);
      }
      if (!embedded) window.Reader?.syncPdfProgress?.(path, currentIndex, totalPages || null);
      parallel?.notifyPrimaryProgress?.({ index: currentIndex, total: totalPages });
      if (flashNoteId && slot) {
        setTimeout(() => {
          const hit = slot.querySelector(`.pdf-hl-rect[data-note-id="${flashNoteId}"]`);
          if (hit) {
            hit.classList.add('flash');
            hit.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
            setTimeout(() => hit.classList.remove('flash'), 1600);
          }
        }, 120);
      }
    }

    // ---------- 批注与笔记持久化（接通现有 ReaderNotes 书库存储） ----------
    async function loadPdfNotes() {
      const ctx = window.Reader?.notesContext?.({ path });
      if (!ctx || !window.myIDE?.reader?.notesRead) {
        bookNotes = [];
        notesVersion = null;
        return;
      }
      const res = await window.myIDE.reader.notesRead(ctx.root, ctx.book);
      if (res?.ok) {
        bookNotes = Array.isArray(res.notes) ? res.notes : [];
        notesVersion = res.version;
        renderAllHighlights();
        if (!noteDrawer.hidden) renderNotesDrawer();
      }
    }

    async function persistPdfNotes(nextNotes) {
      const ctx = window.Reader?.notesContext?.({ path });
      if (!ctx || !window.myIDE?.reader?.notesRead || !window.myIDE?.reader?.notesSave) {
        window.MI?.toast?.('请将 PDF 放入书库工作区后再保存高亮和笔记', 'err');
        return false;
      }
      const latest = await window.myIDE.reader.notesRead(ctx.root, ctx.book);
      if (!latest?.ok) {
        window.MI?.toast?.(latest?.error || '读取笔记失败', 'err');
        return false;
      }
      const saveRes = await window.myIDE.reader.notesSave(ctx.root, ctx.book, nextNotes, latest.version);
      if (!saveRes?.ok) {
        window.MI?.toast?.(saveRes?.error || '保存笔记失败', 'err');
        return false;
      }
      bookNotes = nextNotes;
      notesVersion = saveRes.version;
      window.Reader?.invalidateAllNotesCache?.();
      renderAllHighlights();
      renderNotesDrawer();
      window.ReadingSpace?.refreshOutline?.();
      return true;
    }

    async function saveHighlightNote({ color = 'yellow', style = 'highlight', body = '', openDrawer = false } = {}) {
      const sel = pendingSelection;
      hideSelPop();
      window.getSelection()?.removeAllRanges?.();
      if (!sel || !sel.text) return;
      const ctx = window.Reader?.notesContext?.({ path });
      if (!ctx) {
        window.MI?.toast?.('请将 PDF 放入书库工作区后再保存高亮', 'err');
        return;
      }
      const note = {
        id: window.crypto?.randomUUID ? window.crypto.randomUUID() : 'hl-' + Date.now(),
        kind: 'excerpt',
        color,
        style,
        title: `第 ${sel.pageIndex + 1} 页摘录`,
        body: String(body || '').slice(0, 10000),
        quote: sel.text.slice(0, 4000),
        source: {
          index: sel.pageIndex,
          version: ctx.version || 'pdf-v1',
          chapterTitle: `第 ${sel.pageIndex + 1} 页`,
          anchor: { block: 0, fraction: sel.rects?.[0]?.y || 0 },
          rects: sel.rects || [],
        },
        created: Date.now(),
        updated: Date.now(),
      };
      const ok = await persistPdfNotes([note, ...bookNotes]);
      if (ok && openDrawer) {
        noteDrawer.hidden = false;
        renderNotesDrawer(note.id);
        noteDrawer.querySelector('textarea')?.focus();
      }
    }

    async function saveAreaSnipNote() {
      const sel = pendingSelection;
      hideSelPop();
      if (!sel || !sel.areaImage) return;
      const ctx = window.Reader?.notesContext?.({ path });
      if (!ctx) {
        window.MI?.toast?.('请将 PDF 放入书库工作区后再保存图文笔记', 'err');
        return;
      }
      const note = {
        id: window.crypto?.randomUUID ? window.crypto.randomUUID() : 'area-' + Date.now(),
        kind: 'note',
        color: 'blue',
        title: `第 ${sel.pageIndex + 1} 页图摘`,
        body: '区域图摘（点击可回跳原页位置）',
        quote: '',
        source: {
          index: sel.pageIndex,
          version: ctx.version || 'pdf-v1',
          chapterTitle: `第 ${sel.pageIndex + 1} 页`,
          anchor: { block: 0, fraction: sel.rects?.[0]?.y || 0 },
          rects: sel.rects || [],
          areaImage: sel.areaImage,
        },
        created: Date.now(),
        updated: Date.now(),
      };
      const ok = await persistPdfNotes([note, ...bookNotes]);
      if (ok) {
        noteDrawer.hidden = false;
        renderNotesDrawer(note.id);
      }
    }

    function renderNotesDrawer(focusId = '') {
      const listEl = noteDrawer.querySelector('.pdf-note-list');
      listEl.replaceChildren();
      const ctx = window.Reader?.notesContext?.({ path });
      if (!ctx) {
        listEl.innerHTML = '<div class="pdf-note-empty">请将 PDF 放入书库工作区，即可保存多色高亮、图摘与页内笔记。</div>';
        return;
      }
      const filtered = bookNotes.filter((n) => {
        if (noteFilter === 'highlight') return n.kind === 'excerpt' && !n.source?.areaImage;
        if (noteFilter === 'area') return !!n.source?.areaImage;
        if (noteFilter === 'note') return n.kind !== 'excerpt' && !n.source?.areaImage;
        return true;
      });
      if (!filtered.length) {
        listEl.innerHTML = '<div class="pdf-note-empty">暂无记录。<br>划选正文可多色高亮，点击顶部「框选」或按住 Alt 拖选公式/图表可存图摘。</div>';
        return;
      }
      for (const n of filtered) {
        const card = document.createElement('div');
        const col = HIGHLIGHT_COLORS.includes(n.color) ? n.color : 'blue';
        card.className = 'pdf-note-item hl-' + col;
        if (n.id === focusId) card.style.outline = '1.5px solid var(--accent)';

        const meta = document.createElement('div');
        meta.className = 'pdf-note-meta';
        meta.innerHTML = `<span>${n.source?.chapterTitle || ('第 ' + ((n.source?.index || 0) + 1) + ' 页')}</span><span>${n.source?.areaImage ? '图摘' : n.kind === 'excerpt' ? '高亮' : '笔记'}</span>`;
        card.append(meta);

        if (n.source?.areaImage) {
          const img = document.createElement('img');
          img.className = 'pdf-note-thumb';
          img.src = n.source.areaImage;
          img.alt = n.title || '图摘';
          card.append(img);
        }
        if (n.quote) {
          const q = document.createElement('blockquote');
          q.className = 'pdf-note-quote';
          q.textContent = n.quote;
          card.append(q);
        }
        if (n.body) {
          const p = document.createElement('p');
          p.className = 'pdf-note-body';
          p.textContent = n.body;
          card.append(p);
        }

        const acts = document.createElement('div');
        acts.className = 'pdf-note-acts';
        const jumpBtn = mkBtn('回到原文', '跳至该页并闪烁定位');
        jumpBtn.onclick = () => gotoPage(n.source?.index || 0, { flashNoteId: n.id });
        const askBtn = mkBtn('问 AI', '发给右侧 AI 解析');
        askBtn.onclick = () => {
          if (n.source?.areaImage) {
            void askAiWithAreaSnip({ pageIndex: n.source.index || 0, areaImage: n.source.areaImage });
          } else {
            void askAiWithSelection({ pageIndex: n.source?.index || 0, text: n.quote || n.body || '' });
          }
        };
        const delBtn = mkBtn('删除', '删除此条记录');
        delBtn.onclick = async () => {
          const next = bookNotes.filter((item) => item.id !== n.id);
          await persistPdfNotes(next);
        };
        acts.append(jumpBtn, askBtn, delBtn);
        card.append(acts);
        listEl.append(card);
      }
    }

    // ---------- 文本提取与 AI 伴读联动（DSH / Antigravity CLI / Codex 共用） ----------
    async function getPageText(pageIdx = currentIndex) {
      if (pageTextCache.has(pageIdx)) return pageTextCache.get(pageIdx);
      if (!pdfDoc || pageIdx < 0 || pageIdx >= totalPages) return '';
      try {
        const page = await pdfDoc.getPage(pageIdx + 1);
        const tc = await page.getTextContent();
        const text = (tc.items || []).map((it) => it.str + (it.hasEOL ? '\n' : '')).join('');
        pageTextCache.set(pageIdx, text);
        return text;
      } catch {
        return '';
      }
    }

    async function askAiOnCurrentPage(mode = 'explain') {
      const text = await getPageText(currentIndex);
      const bookTitle = path.split(/[\\/]/).pop().replace(/\.pdf$/i, '');
      const chapterTitle = `第 ${currentIndex + 1} / ${totalPages || '?'} 页`;
      const prompts = {
        explain: `请结合《${bookTitle}》${chapterTitle} 的原文内容，用通俗易懂的方式精讲核心观点与关键推导。`,
        summary: `请为《${bookTitle}》${chapterTitle} 做结构化要点总结（核心结论、关键术语、可复用知识）。`,
        diagram: `请基于《${bookTitle}》${chapterTitle} 的结构或流程，生成一份可直接导入编辑的 \`.drawio\` XML 概念关系图。`,
        translate: `请将《${bookTitle}》${chapterTitle} 的核心段落精准翻译为流畅自然的简体中文，并解释关键术语。`,
        feynman: `请围绕《${bookTitle}》${chapterTitle} 设计 3 道由浅入深的费曼自测题（先出题并附参考要点）。`,
      };
      return window.AiPanel?.askWithReaderContext?.({
        prompt: prompts[mode] || prompts.explain,
        bookTitle,
        chapterTitle,
        excerpt: text.slice(0, 6000),
        bookPath: path,
        autoSend: true,
      }) || false;
    }

    async function askAiWithSelection({ pageIndex, text }) {
      const bookTitle = path.split(/[\\/]/).pop().replace(/\.pdf$/i, '');
      const chapterTitle = `第 ${pageIndex + 1} 页`;
      return window.AiPanel?.askWithReaderContext?.({
        prompt: `请结合上下文深入解析《${bookTitle}》${chapterTitle} 中我选中的这段内容：\n\n「${String(text || '').slice(0, 1200)}」`,
        bookTitle,
        chapterTitle,
        excerpt: text,
        bookPath: path,
        autoSend: true,
      }) || false;
    }

    async function askAiWithAreaSnip({ pageIndex, areaImage }) {
      const bookTitle = path.split(/[\\/]/).pop().replace(/\.pdf$/i, '');
      const chapterTitle = `第 ${pageIndex + 1} 页（区域框选）`;
      const surrounding = await getPageText(pageIndex);
      return window.AiPanel?.askWithReaderContext?.({
        prompt: `我框选了《${bookTitle}》第 ${pageIndex + 1} 页中的一处公式/图表区域（见附图），请结合本页文字帮我详细讲解它的含义与原理。`,
        bookTitle,
        chapterTitle,
        excerpt: surrounding.slice(0, 3000),
        imageDataUrl: areaImage,
        bookPath: path,
        autoSend: true,
      }) || false;
    }

    // ---------- 全文搜索（Ctrl+F） ----------
    async function runSearch(query) {
      searchQuery = String(query || '').trim();
      searchMatches = [];
      searchCursor = -1;
      if (!searchQuery || !pdfDoc) {
        searchCount.textContent = '0/0';
        for (const [idx] of renderedPages) void renderPage(idx, true);
        return;
      }
      const lower = searchQuery.toLowerCase();
      for (let i = 0; i < totalPages; i++) {
        if (disposed) return;
        const txt = await getPageText(i);
        if (txt.toLowerCase().includes(lower)) searchMatches.push({ pageIndex: i });
      }
      if (!searchMatches.length) {
        searchCount.textContent = '0/0';
        return;
      }
      jumpSearchMatch(0);
    }

    function jumpSearchMatch(nextPos) {
      if (!searchMatches.length) return;
      searchCursor = (nextPos + searchMatches.length) % searchMatches.length;
      searchCount.textContent = `${searchCursor + 1}/${searchMatches.length}`;
      const targetPage = searchMatches[searchCursor].pageIndex;
      gotoPage(targetPage);
      void renderPage(targetPage, true).then(() => {
        const hit = slotEls[targetPage]?.querySelector('.pdf-search-hit');
        if (hit) {
          shell.querySelectorAll('.pdf-search-hit.current').forEach((n) => n.classList.remove('current'));
          hit.classList.add('current');
          hit.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
        }
      });
    }

    // ---------- PDF TTS 朗读听书（逐段朗读并自动翻页，接入全局状态栏） ----------
    function syncPdfTtsStatusBar() {
      const barEl = document.getElementById('sb-tts');
      if (!barEl) return;
      barEl.hidden = !pdfTts.active;
      if (!pdfTts.active) return;
      const titleEl = document.getElementById('sb-tts-title');
      const bookTitle = path.split(/[\\/]/).pop().replace(/\.pdf$/i, '');
      if (titleEl) titleEl.textContent = (pdfTts.paused ? '已暂停：' : '正在朗读：') + `《${bookTitle}》 · P${pdfTts.pageIdx + 1}/${totalPages || '?'}`;
      const toggleBtn = document.getElementById('sb-tts-toggle');
      if (toggleBtn) toggleBtn.onclick = () => void togglePdfTts();
      const stopBtn = document.getElementById('sb-tts-stop');
      if (stopBtn) stopBtn.onclick = () => stopPdfTts();
    }

    function stopPdfTts() {
      pdfTts.seq++;
      pdfTts.active = false;
      pdfTts.paused = false;
      pdfTts.segments = [];
      try { window.speechSynthesis?.cancel?.(); } catch {}
      syncPdfTtsStatusBar();
      syncToolbar();
    }

    async function speakPdfPage(pageIdx, seq) {
      if (disposed || !pdfTts.active || pdfTts.seq !== seq) return;
      if (pageIdx >= totalPages) { stopPdfTts(); return; }
      pdfTts.pageIdx = pageIdx;
      if (pageIdx !== currentIndex) gotoPage(pageIdx);
      const raw = (await getPageText(pageIdx)).replace(/\s+/g, ' ').trim();
      if (disposed || !pdfTts.active || pdfTts.seq !== seq) return;
      const segs = raw ? raw.split(/(?<=[。！？.!?;；])\s*/).map((s) => s.trim()).filter(Boolean) : [];
      if (!segs.length) {
        if (pageIdx + 1 < totalPages) void speakPdfPage(pageIdx + 1, seq);
        else { window.MI?.toast?.('当前页无可朗读文字（可能为纯扫描图）', 'err'); stopPdfTts(); }
        return;
      }
      pdfTts.segments = segs;
      pdfTts.segIdx = 0;
      syncPdfTtsStatusBar();
      const playNext = () => {
        if (disposed || !pdfTts.active || pdfTts.paused || pdfTts.seq !== seq) return;
        if (pdfTts.segIdx >= pdfTts.segments.length) {
          void speakPdfPage(pageIdx + 1, seq);
          return;
        }
        const utter = new window.SpeechSynthesisUtterance(pdfTts.segments[pdfTts.segIdx]);
        utter.rate = window.Reader?.getTtsRate?.() || 1;
        utter.onend = () => {
          if (disposed || !pdfTts.active || pdfTts.paused || pdfTts.seq !== seq) return;
          pdfTts.segIdx++;
          playNext();
        };
        utter.onerror = () => { if (pdfTts.seq === seq) stopPdfTts(); };
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(utter);
      };
      playNext();
    }

    async function togglePdfTts() {
      if (typeof window.speechSynthesis === 'undefined' || typeof window.SpeechSynthesisUtterance !== 'function') {
        window.MI?.toast?.('当前环境不支持语音朗读', 'err');
        return;
      }
      if (pdfTts.active) {
        if (pdfTts.paused) {
          pdfTts.paused = false;
          try { window.speechSynthesis.resume(); } catch {}
        } else {
          pdfTts.paused = true;
          try { window.speechSynthesis.pause(); } catch {}
        }
        syncPdfTtsStatusBar();
        syncToolbar();
        return;
      }
      try { window.Reader?.stopTts?.(); } catch {}
      pdfTts.active = true;
      pdfTts.paused = false;
      const seq = ++pdfTts.seq;
      syncToolbar();
      await speakPdfPage(currentIndex, seq);
    }

    // ---------- 事件绑定 ----------
    prevBtn.onclick = () => gotoPage(currentIndex - (prefs.spread ? 2 : 1));
    nextBtn.onclick = () => gotoPage(currentIndex + (prefs.spread ? 2 : 1));
    pageInput.onchange = () => gotoPage((parseInt(pageInput.value, 10) || 1) - 1);

    scrubberRange.addEventListener('input', () => {
      if (!totalPages) return;
      const idx = Math.max(0, Math.min(totalPages - 1, Number(scrubberRange.value) || 0));
      const pct = Math.round(((idx + 1) / totalPages) * 100);
      scrubberTip.textContent = `第 ${idx + 1} / ${totalPages} 页 (${pct}%)`;
      scrubberTip.hidden = false;
    });
    scrubberRange.addEventListener('change', () => {
      scrubberTip.hidden = true;
      gotoPage(Number(scrubberRange.value) || 0);
    });

    zoomOutBtn.onclick = () => {
      prefs.fitMode = 'custom';
      prefs.scale = Math.max(0.5, Number((currentScale - 0.15).toFixed(2)));
      savePrefs(prefs);
      relayoutAll();
    };
    zoomInBtn.onclick = () => {
      prefs.fitMode = 'custom';
      prefs.scale = Math.min(3.0, Number((currentScale + 0.15).toFixed(2)));
      savePrefs(prefs);
      relayoutAll();
    };
    fitWidthBtn.onclick = () => {
      prefs.fitMode = 'width';
      savePrefs(prefs);
      relayoutAll();
    };
    fitPageBtn.onclick = () => {
      prefs.fitMode = 'page';
      savePrefs(prefs);
      relayoutAll();
    };
    spreadBtn.onclick = () => {
      prefs.spread = !prefs.spread;
      savePrefs(prefs);
      relayoutAll();
    };
    paginatedBtn.onclick = () => {
      prefs.paginated = !prefs.paginated;
      savePrefs(prefs);
      syncToolbar();
      if (prefs.paginated) {
        void renderPage(currentIndex);
        if (prefs.spread && currentIndex + 1 < totalPages) void renderPage(currentIndex + 1);
      }
    };
    cropBtn.onclick = () => {
      prefs.autoCrop = !prefs.autoCrop;
      savePrefs(prefs);
      relayoutAll();
    };
    themeBtn.onclick = () => {
      const order = ['auto', 'paper', 'dark', 'light', 'green', 'eink'];
      prefs.theme = order[(order.indexOf(prefs.theme) + 1) % order.length];
      savePrefs(prefs);
      syncToolbar();
    };
    ttsBtn.onclick = () => { void togglePdfTts(); };
    parallelBtn.onclick = () => { parallel?.toggle(); };
    focusBtn.onclick = () => {
      prefs.focusMode = !prefs.focusMode;
      savePrefs(prefs);
      syncToolbar();
    };
    boxBtn.onclick = () => {
      boxMode = !boxMode;
      hideSelPop();
      syncToolbar();
    };
    searchBtn.onclick = () => {
      searchBar.hidden = !searchBar.hidden;
      if (!searchBar.hidden) { searchInput.focus(); searchInput.select(); }
    };
    searchClose.onclick = () => {
      searchBar.hidden = true;
      searchInput.value = '';
      void runSearch('');
    };
    let searchDebounce = null;
    searchInput.addEventListener('input', () => {
      clearTimeout(searchDebounce);
      searchDebounce = setTimeout(() => { void runSearch(searchInput.value); }, 180);
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); jumpSearchMatch(searchCursor + (e.shiftKey ? -1 : 1)); }
      else if (e.key === 'Escape') { e.preventDefault(); searchClose.click(); }
    });
    searchPrev.onclick = () => jumpSearchMatch(searchCursor - 1);
    searchNext.onclick = () => jumpSearchMatch(searchCursor + 1);

    markBtn.onclick = () => {
      try { window.Reader?.addPdfBookmark?.(path, currentIndex); }
      catch (err) { window.MI?.toast?.(err.message, 'err'); }
    };
    noteBtn.onclick = () => {
      noteDrawer.hidden = !noteDrawer.hidden;
      if (!noteDrawer.hidden) void loadPdfNotes();
    };
    noteDrawer.querySelector('[data-pdf-note-close]').onclick = () => { noteDrawer.hidden = true; };
    noteDrawer.querySelector('[data-pdf-note-export]').onclick = () => {
      const bookTitle = path.split(/[\\/]/).pop().replace(/\.pdf$/i, '');
      void window.ReaderPlus?.exportNotesMarkdown?.({ title: bookTitle, format: 'PDF' }, bookNotes);
    };
    noteDrawer.querySelectorAll('[data-note-filter]').forEach((b) => {
      b.onclick = () => {
        noteFilter = b.dataset.noteFilter;
        noteDrawer.querySelectorAll('[data-note-filter]').forEach((x) => x.classList.toggle('active', x === b));
        renderNotesDrawer();
      };
    });
    noteDrawer.querySelector('.pdf-note-save').onclick = async () => {
      const ta = noteDrawer.querySelector('textarea');
      const text = ta.value.trim();
      if (!text) return;
      const ctx = window.Reader?.notesContext?.({ path });
      if (!ctx) { window.MI?.toast?.('请将 PDF 放入书库工作区后再保存笔记', 'err'); return; }
      const note = {
        id: window.crypto?.randomUUID ? window.crypto.randomUUID() : 'n-' + Date.now(),
        kind: 'note',
        title: `第 ${currentIndex + 1} 页笔记`,
        body: text.slice(0, 10000),
        quote: '',
        source: { index: currentIndex, version: ctx.version || 'pdf-v1', chapterTitle: `第 ${currentIndex + 1} 页`, anchor: { block: 0, fraction: 0 } },
        created: Date.now(),
        updated: Date.now(),
      };
      if (await persistPdfNotes([note, ...bookNotes])) ta.value = '';
    };

    // 真实滚动监听：自动更新当前页码与阅读进度
    scrollEl.addEventListener('scroll', () => {
      hideSelPop();
      if (prefs.paginated) return;
      clearTimeout(scrollSyncTimer);
      scrollSyncTimer = setTimeout(() => {
        const vis = detectVisiblePage();
        if (vis !== currentIndex) {
          currentIndex = vis;
          syncToolbar();
          if (!embedded) window.Reader?.syncPdfProgress?.(path, currentIndex, totalPages || null);
          parallel?.notifyPrimaryProgress?.({ index: currentIndex, total: totalPages });
        }
      }, 120);
    }, { passive: true });

    // Ctrl + 滚轮缩放；分页模式下滚轮触底/触顶顺滑翻页
    let pagWheelTs = 0;
    scrollEl.addEventListener('wheel', (e) => {
      if (e.ctrlKey) {
        e.preventDefault();
        prefs.fitMode = 'custom';
        prefs.scale = Math.max(0.5, Math.min(3.0, Number((currentScale + (e.deltaY < 0 ? 0.12 : -0.12)).toFixed(2))));
        savePrefs(prefs);
        relayoutAll();
        return;
      }
      if (prefs.paginated && Math.abs(e.deltaY) >= 16) {
        const atTop = scrollEl.scrollTop <= 2;
        const atBot = scrollEl.scrollTop + scrollEl.clientHeight >= scrollEl.scrollHeight - 2;
        if ((e.deltaY > 0 && atBot) || (e.deltaY < 0 && atTop)) {
          e.preventDefault();
          const now = Date.now();
          if (now - pagWheelTs > 180) {
            pagWheelTs = now;
            gotoPage(currentIndex + (e.deltaY > 0 ? (prefs.spread ? 2 : 1) : -(prefs.spread ? 2 : 1)));
          }
        }
      }
    }, { passive: false });

    // 划词弹出高亮/笔记/AI 浮条
    scrollEl.addEventListener('mouseup', (e) => {
      if (boxMode || e.altKey) return;
      setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) { hideSelPop(); return; }
        const text = sel.toString().replace(/\s+/g, ' ').trim();
        if (!text) { hideSelPop(); return; }
        const range = sel.getRangeAt(0);
        const anchorNode = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
        const slot = anchorNode?.closest?.('.pdf-page-slot');
        if (!slot || !shell.contains(slot)) { hideSelPop(); return; }
        const inner = slot.querySelector('.pdf-page-inner');
        const pageIndex = Number(slot.dataset.page);
        const rects = normalizeSelectionRects(range, inner);
        const r = range.getBoundingClientRect();
        pendingSelection = { pageIndex, text, rects, areaImage: '' };
        showSelPopAt(r.left + r.width / 2, r.top, 'text');
      }, 10);
    });

    shell.addEventListener('pointerdown', (e) => {
      if (!selPop.hidden && !selPop.contains(e.target)) hideSelPop();
      if (aiDetails.open && !aiDetails.contains(e.target)) aiDetails.open = false;
      if (viewDetails.open && !viewDetails.contains(e.target)) viewDetails.open = false;
    });

    shell.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        e.stopPropagation();
        searchBar.hidden = false;
        searchInput.focus();
        searchInput.select();
      } else if (e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        prefs.focusMode = !prefs.focusMode;
        savePrefs(prefs);
        syncToolbar();
      } else if ((e.key === 'ArrowRight' || e.key === 'PageDown') && !e.target.closest('input,textarea,select')) {
        if (prefs.paginated) { e.preventDefault(); gotoPage(currentIndex + (prefs.spread ? 2 : 1)); }
      } else if ((e.key === 'ArrowLeft' || e.key === 'PageUp') && !e.target.closest('input,textarea,select')) {
        if (prefs.paginated) { e.preventDefault(); gotoPage(currentIndex - (prefs.spread ? 2 : 1)); }
      } else if (e.key === 'Escape') {
        if (!selPop.hidden) hideSelPop();
        else if (boxMode) { boxMode = false; syncToolbar(); }
        else if (!searchBar.hidden) searchClose.click();
      }
    });

    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
      if (disposed || prefs.fitMode === 'custom' || !totalPages) return;
      clearTimeout(relayoutTimer);
      relayoutTimer = setTimeout(() => relayoutAll(true), 160);
    }) : null;
    ro?.observe(scrollEl);

    // 公开句柄（供 Reader / Outline / AiWorkbench 调用）
    shell.__pdfGoto = (idx) => gotoPage(idx);
    shell.__pdfApi = {
      gotoPage,
      getCurrentPage: () => currentIndex,
      getTotalPages: () => totalPages,
      getOutline: () => outlineTree,
      getPageText,
      search: runSearch,
      setSpread: (v) => { prefs.spread = !!v; savePrefs(prefs); relayoutAll(); },
      setPaginated: (v) => { prefs.paginated = !!v; savePrefs(prefs); syncToolbar(); },
      setFocusMode: (v) => { prefs.focusMode = !!v; savePrefs(prefs); syncToolbar(); },
      setAutoCrop: (v) => { prefs.autoCrop = !!v; savePrefs(prefs); relayoutAll(); },
      setTheme: (th) => { prefs.theme = th; savePrefs(prefs); syncToolbar(); },
      toggleParallel: (p) => parallel?.toggle(p),
      toggleTts: () => togglePdfTts(),
    };

    let loadingTask = null;
    let rangeTransport = null;

    shell.previewDispose = () => {
      disposed = true;
      stopPdfTts();
      clearInterval(readingTimer);
      parallel?.dispose?.();
      clearTimeout(scrollSyncTimer);
      clearTimeout(relayoutTimer);
      clearTimeout(searchDebounce);
      observer?.disconnect();
      ro?.disconnect();
      renderedPages.forEach((entry) => { try { entry.task?.cancel?.(); } catch {} });
      renderedPages.clear();
      try { rangeTransport?.abort?.(); } catch {}
      rangeTransport = null;
      try { loadingTask?.destroy?.(); } catch {}
      loadingTask = null;
      try { pdfDoc?.destroy?.(); } catch {}
      pdfDoc = null;
    };

    const showLoadError = (msg) => {
      if (disposed) return;
      const errDiv = document.createElement('div');
      errDiv.className = 'pdf-loading';
      errDiv.textContent = `PDF 加载失败：${String(msg || '未知错误')}`;
      pagesEl.replaceChildren(errDiv);
    };

    // ---------- 异步初始化 PDF.js ----------
    syncToolbar();
    (async () => {
      try {
        pdfjsLib = window.pdfjsLib || await window.VendorLoader.load('pdfjs');
        if (disposed) return;
        if (pdfjsLib.GlobalWorkerOptions) {
          pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.mjs';
        }
        const cMapOpts = {
          cMapUrl: 'vendor/pdfjs/cmaps/',
          cMapPacked: true,
        };
        let docParams = null;

        if (buffer) {
          docParams = { data: new Uint8Array(buffer), ...cMapOpts };
        } else if (window.myIDE?.fs?.readRange && window.myIDE?.fs?.fileSize && pdfjsLib.PDFDataRangeTransport) {
          const stat = await window.myIDE.fs.fileSize(path);
          if (disposed) return;
          if (!stat?.ok) throw Error(stat?.error || '无法读取 PDF 文件信息');
          if (!stat.size || stat.size <= 0) throw Error('PDF 文件为空');

          if (stat.size <= 16 * 1024 * 1024 && window.myIDE?.fs?.readBuffer) {
            const r = await window.myIDE.fs.readBuffer(path);
            if (disposed) return;
            if (r?.error) throw Error(r.error);
            if (r?.buffer) docParams = { data: new Uint8Array(r.buffer), ...cMapOpts };
          }
          if (!docParams) {
            const mb = (stat.size / 1048576).toFixed(1);
            const loadingHint = pagesEl.querySelector('.pdf-loading');
            if (loadingHint) loadingHint.textContent = `正在按需加载大体积 PDF（${mb} MB）…`;

            class LocalRangeTransport extends pdfjsLib.PDFDataRangeTransport {
              constructor(totalLength) {
                super(totalLength, null);
                this._aborted = false;
              }
              requestDataRange(begin, end) {
                if (this._aborted || disposed) return;
                const len = Math.max(0, end - begin);
                Promise.resolve().then(() => window.myIDE.fs.readRange(path, begin, len)).then((res) => {
                  if (this._aborted || disposed) return;
                  if (res && res.buffer) {
                    this.onDataRange(begin, new Uint8Array(res.buffer));
                  } else {
                    this._aborted = true;
                    try { loadingTask?.destroy?.(); } catch {}
                    showLoadError(res?.error || '读取 PDF 分片失败');
                  }
                }).catch((e) => {
                  if (this._aborted || disposed) return;
                  this._aborted = true;
                  try { loadingTask?.destroy?.(); } catch {}
                  showLoadError(e?.message || e);
                });
              }
              abort() {
                this._aborted = true;
              }
            }
            rangeTransport = new LocalRangeTransport(stat.size);
            docParams = {
              range: rangeTransport,
              length: stat.size,
              rangeChunkSize: 256 * 1024,
              disableAutoFetch: true,
              disableStream: true,
              disableRange: false,
              ...cMapOpts,
            };
          }
        } else if (window.myIDE?.fs?.readBuffer) {
          const r = await window.myIDE.fs.readBuffer(path);
          if (disposed) return;
          if (r?.error) throw Error(r.error);
          if (r?.tooLarge) throw Error(`文件过大（${Math.round((r.size || 0) / 1048576)} MB），请重启应用以启用大文件分片读取`);
          if (!r?.buffer) throw Error('无法读取 PDF 文件内容');
          docParams = { data: new Uint8Array(r.buffer), ...cMapOpts };
        } else {
          throw Error('无法读取 PDF 文件内容');
        }

        loadingTask = pdfjsLib.getDocument(docParams);
        pdfDoc = await loadingTask.promise;
        if (disposed) { try { pdfDoc.destroy(); } catch {} return; }

        totalPages = pdfDoc.numPages || 0;
        if (totalPages > 0) {
          const firstPage = await pdfDoc.getPage(1);
          const vp1 = firstPage.getViewport({ scale: 1 });
          basePageSize = { width: vp1.width || 612, height: vp1.height || 792 };
        }
        currentScale = computeTargetScale();
        syncToolbar();
        buildPageSlots();
        await loadPdfNotes();

        // 提取原生 PDF 目录树并同步到左侧大纲栏（嵌入式对照窗格不覆盖主书大纲）
        if (!embedded) {
          try {
            const rawOutline = await pdfDoc.getOutline();
            if (!disposed && rawOutline?.length) {
              outlineTree = await resolvePdfOutline(pdfDoc, rawOutline);
              window.Reader?.setPdfOutline?.(path, outlineTree);
            }
          } catch {}
          window.Reader?.syncPdfProgress?.(path, currentIndex, totalPages);
        }
        if (currentIndex > 0 && slotEls[currentIndex]) {
          slotEls[currentIndex].scrollIntoView?.({ block: 'start' });
        }
        void renderPage(currentIndex);
        if (currentIndex + 1 < totalPages) void renderPage(currentIndex + 1);
      } catch (err) {
        showLoadError(err?.message || err);
      }
    })();

    return shell;
  }

  return {
    mount,
    detectInkCrop,
    resolvePdfOutline,
    normalizeSelectionRects,
    HIGHLIGHT_COLORS,
  };
})();
