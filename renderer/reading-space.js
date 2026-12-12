// reading-space.js —— 极简独立阅读空间（一次只读一本书，零页签、零重复顶栏、与开发空间彻底解耦）
// 左侧由唯一竖条 #rs-tool-strip 驱动：书架 / 目录与书签 / 全部笔记 / 打开书籍
window.ReadingSpace = (() => {
  const RAIL_WIDTH_KEY = 'myide-reading-rail-width:v1';
  const RAIL_COLLAPSED_KEY = 'myide-reading-rail-collapsed:v1';
  const normalize = (p) => String(p || '').replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();

  let rootEl = null;
  let initialized = false;
  let active = false;
  let viewMode = 'shelf'; // 'shelf' | 'book'
  let railMode = 'shelf'; // 'shelf' | 'outline'
  let railCollapsed = false;
  let railWidth = 240;
  try {
    const sw = Number(localStorage.getItem(RAIL_WIDTH_KEY));
    if (Number.isFinite(sw) && sw >= 180 && sw <= 420) railWidth = sw;
    if (localStorage.getItem(RAIL_COLLAPSED_KEY) === '1') railCollapsed = true;
  } catch {}

  // 单书模型：一次只保留当前正在读的一本书
  let currentBook = null; // { id, path, name, title, isPdf, reader, readerInfo, readerIndex, readerPage, readerWorkspace, readerGeneration, error, paneEl, mounted }
  let bookSeq = 1;

  let railEl = null;
  let resizerEl = null;
  let railShelfSlot = null;
  let railOutlineSlot = null;
  let libBarEl = null;
  let libSelectEl = null;
  let stageEl = null;
  let shelfStageSlot = null;
  let bookStageSlot = null;

  let origPanelParent = null;
  let origPanelNext = null;
  let origHostParent = null;
  let origHostNext = null;

  function isActive() {
    return active && window.App?.getSpaceMode?.() === 'bookshelf';
  }

  function activeTab() {
    return active && viewMode === 'book' ? currentBook : null;
  }

  function ensureInit() {
    if (initialized) return !!rootEl;
    rootEl = document.getElementById('reading-space');
    if (!rootEl) return false;
    initialized = true;

    rootEl.innerHTML =
      '<div class="rs-workspace">' +
        '<aside class="rs-rail" aria-label="阅读侧栏">' +
          '<div class="rs-lib-bar">' +
            '<select class="rs-lib-select" data-rs-lib-select aria-label="切换书库"></select>' +
            '<button type="button" class="rs-icon-btn" data-rs-lib-add title="添加本地书库目录" aria-label="添加本地书库目录">' +
              '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>' +
            '</button>' +
          '</div>' +
          '<div class="rs-rail-body">' +
            '<div class="rs-rail-shelf"></div>' +
            '<div class="rs-rail-outline" hidden></div>' +
          '</div>' +
        '</aside>' +
        '<div class="rs-resizer" role="separator" aria-orientation="vertical" title="拖动调整侧栏宽度"></div>' +
        '<div class="rs-stage">' +
          '<div class="rs-pane-shelf"></div>' +
          '<div class="rs-pane-book" hidden></div>' +
        '</div>' +
      '</div>';

    railEl = rootEl.querySelector('.rs-rail');
    resizerEl = rootEl.querySelector('.rs-resizer');
    libBarEl = rootEl.querySelector('.rs-lib-bar');
    libSelectEl = rootEl.querySelector('[data-rs-lib-select]');
    railShelfSlot = rootEl.querySelector('.rs-rail-shelf');
    railOutlineSlot = rootEl.querySelector('.rs-rail-outline');
    stageEl = rootEl.querySelector('.rs-stage');
    shelfStageSlot = rootEl.querySelector('.rs-pane-shelf');
    bookStageSlot = rootEl.querySelector('.rs-pane-book');

    libSelectEl.onchange = () => {
      if (libSelectEl.value) void window.App?.openBookshelfLibrary?.(libSelectEl.value);
    };
    rootEl.querySelector('[data-rs-lib-add]').onclick = () => {
      void window.App?.openBookshelfFolder?.();
    };

    resizerEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || railCollapsed) return;
      e.preventDefault();
      const startX = e.clientX;
      const startW = railWidth;
      const onMove = (ev) => {
        railWidth = Math.max(180, Math.min(420, Math.round(startW + (ev.clientX - startX))));
        railEl.style.width = railWidth + 'px';
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        try { localStorage.setItem(RAIL_WIDTH_KEY, String(railWidth)); } catch {}
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });

    // 在书架导航里点击任意视图/书单时，自动展示书架主页
    railShelfSlot.addEventListener('click', (e) => {
      if (e.target.closest('button') && viewMode !== 'shelf') {
        showShelf();
      }
    });

    wireStripTools();
    syncUi();
    return true;
  }

  function setRailCollapsed(next) {
    railCollapsed = !!next;
    try { localStorage.setItem(RAIL_COLLAPSED_KEY, railCollapsed ? '1' : '0'); } catch {}
    syncUi();
  }

  function wireStripTools() {
    const shelfAct = document.getElementById('rs-act-shelf');
    const outlineAct = document.getElementById('rs-act-outline');
    const notesAct = document.getElementById('rs-act-notes');
    const openAct = document.getElementById('rs-act-open');

    if (shelfAct) shelfAct.onclick = () => {
      if (viewMode === 'shelf' && railMode === 'shelf' && !document.querySelector('#panel-bookshelf [data-bs-smart="notes"].active')) {
        setRailCollapsed(!railCollapsed);
        return;
      }
      showShelf();
      document.querySelector('#panel-bookshelf [data-bs-smart="all"]')?.click();
    };
    if (outlineAct) outlineAct.onclick = () => {
      if (viewMode === 'book' && railMode === 'outline' && !railCollapsed) {
        setRailCollapsed(true);
        return;
      }
      if (currentBook && viewMode !== 'book') {
        viewMode = 'book';
      }
      railMode = 'outline';
      setRailCollapsed(false);
    };
    if (notesAct) notesAct.onclick = () => {
      showShelf();
      document.querySelector('#panel-bookshelf [data-bs-smart="notes"]')?.click();
      syncStripTools('notes');
    };
    if (openAct) openAct.onclick = () => {
      void window.Reader?.open?.().catch((e) => window.MI?.toast?.(e.message, 'err'));
    };
  }

  function syncStripTools(forced) {
    const shelfAct = document.getElementById('rs-act-shelf');
    const outlineAct = document.getElementById('rs-act-outline');
    const notesAct = document.getElementById('rs-act-notes');
    const notesOn = forced === 'notes' || !!document.querySelector('#panel-bookshelf [data-bs-smart="notes"].active');
    if (shelfAct) shelfAct.classList.toggle('active', viewMode === 'shelf' && !notesOn);
    if (outlineAct) {
      outlineAct.classList.toggle('active', viewMode === 'book' && !railCollapsed && railMode === 'outline');
      outlineAct.disabled = !currentBook;
    }
    if (notesAct) notesAct.classList.toggle('active', viewMode === 'shelf' && notesOn);
  }

  function adoptBookshelfDom() {
    if (!ensureInit()) return;
    const panel = document.getElementById('panel-bookshelf');
    if (panel && panel.parentElement !== railShelfSlot) {
      origPanelParent = panel.parentElement;
      origPanelNext = panel.nextSibling;
      panel.classList.remove('hidden');
      railShelfSlot.appendChild(panel);
    }
    const host = document.getElementById('bookshelf-main');
    if (host && host.parentElement !== shelfStageSlot) {
      origHostParent = host.parentElement;
      origHostNext = host.nextSibling;
      shelfStageSlot.appendChild(host);
    }
  }

  function restoreBookshelfDom() {
    const panel = document.getElementById('panel-bookshelf');
    if (panel && origPanelParent && panel.parentElement === railShelfSlot) {
      panel.classList.add('hidden');
      if (origPanelNext && origPanelNext.parentElement === origPanelParent) origPanelParent.insertBefore(panel, origPanelNext);
      else origPanelParent.appendChild(panel);
    }
    const host = document.getElementById('bookshelf-main');
    if (host && origHostParent && host.parentElement === shelfStageSlot) {
      if (origHostNext && origHostNext.parentElement === origHostParent) origHostParent.insertBefore(host, origHostNext);
      else origHostParent.appendChild(host);
    }
  }

  function refreshLibraries() {
    if (!initialized || !libSelectEl) return;
    const libs = window.App?.getBookshelfLibraries?.() || [];
    const activeRoot = window.App?.getBookshelfRoot?.() || window.Reader?.workspaceInfo?.()?.root || '';
    const seen = new Set();
    const list = [];
    for (const item of libs) {
      const p = typeof item === 'string' ? item : item?.path;
      if (!p) continue;
      const k = normalize(p);
      if (seen.has(k)) continue;
      seen.add(k);
      list.push(p);
    }
    if (activeRoot && !seen.has(normalize(activeRoot))) list.unshift(activeRoot);
    libSelectEl.replaceChildren();
    if (!list.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '未选择书库目录';
      libSelectEl.appendChild(opt);
    } else {
      for (const p of list) {
        const opt = document.createElement('option');
        opt.value = p;
        opt.textContent = '书库 · ' + (p.split(/[\\/]/).filter(Boolean).pop() || p);
        opt.title = p;
        libSelectEl.appendChild(opt);
      }
      if (activeRoot) libSelectEl.value = list.find((p) => normalize(p) === normalize(activeRoot)) || list[0];
    }
  }

  function refreshOutline() {
    if (!initialized || !railOutlineSlot) return;
    if (!currentBook) {
      railOutlineSlot.innerHTML = '<div class="rs-outline-empty">打开书籍后此处显示目录与书签</div>';
      return;
    }
    if (currentBook.isPdf) window.Reader?.renderPdfOutline?.(railOutlineSlot, currentBook);
    else if (!currentBook.readerInfo) railOutlineSlot.innerHTML = '<div class="rs-outline-empty">正在读取目录…</div>';
    else window.Reader?.renderOutline?.(railOutlineSlot, currentBook);
  }

  function syncUi() {
    if (!initialized) return;
    shelfStageSlot.hidden = viewMode !== 'shelf';
    bookStageSlot.hidden = viewMode !== 'book';
    railEl.style.width = railWidth + 'px';
    railEl.hidden = railCollapsed;
    resizerEl.hidden = railCollapsed;

    // 书库选择器只在逛书架时出现，看书时目录栏保持纯粹
    const showShelfNav = railMode === 'shelf';
    libBarEl.hidden = !showShelfNav;
    railShelfSlot.hidden = !showShelfNav;
    railOutlineSlot.hidden = showShelfNav;

    if (showShelfNav) window.Bookshelf?.syncSidebarVisible?.(true);
    else refreshOutline();
    syncStripTools();
  }

  async function disposeCurrentBook() {
    if (!currentBook) return;
    const prev = currentBook;
    currentBook = null;
    try { await window.Reader?.sync?.(); } catch {}
    const child = bookStageSlot?.firstElementChild;
    if (child?.previewDispose) {
      try { child.previewDispose(); } catch {}
    }
    bookStageSlot?.replaceChildren();
    if (!prev.isPdf) {
      try { window.Reader?.release?.(prev); } catch {}
    }
  }

  function showShelf() {
    if (!ensureInit()) return;
    window.Reader?.flush?.();
    viewMode = 'shelf';
    railMode = 'shelf';
    railCollapsed = false;
    syncUi();
    window.Bookshelf?.refresh?.();
    window.Shortcuts?.invalidateContext?.();
  }

  function showOutline() {
    if (!ensureInit()) return;
    railMode = 'outline';
    setRailCollapsed(false);
  }

  function setRailMode(mode) {
    railMode = mode === 'outline' ? 'outline' : 'shelf';
    setRailCollapsed(false);
  }

  async function openBook(file, opts = {}) {
    if (!ensureInit()) return { ok: false, error: '阅读空间未就绪' };
    const nf = normalize(file);
    const isPdf = /\.pdf$/i.test(file);

    // 同一本书已加载在内存中：直接切回阅读画布（零重载）
    if (currentBook && normalize(currentBook.path) === nf && currentBook.mounted) {
      viewMode = 'book';
      railMode = 'outline';
      syncUi();
      if (isPdf && Number.isSafeInteger(opts?.pageIndex) && opts.pageIndex >= 0) {
        window.Reader?.gotoPdfPage?.(file, opts.pageIndex);
      } else if (!isPdf && Number.isSafeInteger(opts?.chapterIndex) && opts.chapterIndex >= 0) {
        try { await window.Reader.goto(opts.chapterIndex, opts.anchor || null); } catch {}
      }
      window.Shortcuts?.invalidateContext?.();
      return { ok: true, tab: currentBook };
    }

    // 一次只读一本书：切新书前干净释放上一本
    await disposeCurrentBook();

    const name = String(file).split(/[\\/]/).pop() || '书籍';
    const title = name.replace(/\.(txt|epub|cbz|zip|pdf|md|markdown)$/i, '');
    const tab = {
      id: 'rs-book-' + (bookSeq++),
      path: file,
      name,
      title,
      isPdf,
      reader: !isPdf,
      readerInfo: null,
      readerIndex: 0,
      readerPage: null,
      readerWorkspace: null,
      readerGeneration: 0,
      error: null,
      paneEl: bookStageSlot,
      mounted: false,
    };
    currentBook = tab;
    viewMode = 'book';
    railMode = 'outline';
    syncUi();

    if (isPdf) {
      const existingPdf = window.Reader?.getPdfState?.(file);
      const targetPage = Number.isSafeInteger(opts?.pageIndex) && opts.pageIndex >= 0
        ? opts.pageIndex
        : (Number.isSafeInteger(existingPdf?.index) && existingPdf.index > 0 ? existingPdf.index : null);
      if (targetPage != null) window.Reader?.setPendingPdfPage?.(file, targetPage);
      const shell = window.PdfReader.mount({ path: file });
      bookStageSlot.replaceChildren(shell);
      tab.mounted = true;
      if (targetPage != null) window.Reader?.gotoPdfPage?.(file, targetPage);
    } else {
      bookStageSlot.innerHTML = '<div class="rs-loading">正在打开书籍…</div>';
      try {
        await window.Reader.load(tab);
        tab.title = tab.readerInfo?.title || tab.name;
      } catch (err) {
        tab.error = String(err?.message || err);
      }
      if (currentBook !== tab) return { ok: true };
      bookStageSlot.replaceChildren();
      window.Reader.mount(tab, bookStageSlot);
      tab.mounted = true;
      if (Number.isSafeInteger(opts?.chapterIndex) && opts.chapterIndex >= 0) {
        try { await window.Reader.goto(opts.chapterIndex, opts.anchor || null); } catch {}
      }
    }

    syncUi();
    window.Shortcuts?.invalidateContext?.();
    return { ok: true, tab };
  }

  async function closeBook() {
    await disposeCurrentBook();
    showShelf();
  }

  function enter({ showHome = false } = {}) {
    if (!ensureInit()) return;
    active = true;
    window.Bookshelf?.show?.();
    adoptBookshelfDom();
    refreshLibraries();
    rootEl.classList.remove('hidden');
    if (showHome || !currentBook) {
      viewMode = 'shelf';
      railMode = 'shelf';
    }
    syncUi();
  }

  function leave() {
    if (!initialized) return;
    window.Reader?.flush?.();
    active = false;
    rootEl.classList.add('hidden');
    restoreBookshelfDom();
    window.Bookshelf?.hide?.();
  }

  return {
    isActive,
    activeTab,
    currentBook: () => currentBook,
    enter,
    leave,
    openBook,
    closeBook,
    showShelf,
    showOutline,
    setRailMode,
    refreshOutline,
    refreshLibraries,
  };
})();
