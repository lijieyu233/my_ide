// reading-space.js —— 独立阅读空间（合并原左侧栏与中间编辑区，彻底与开发编辑器解耦）
// 架构：顶部独立阅读标签条（书架 + 多本已开书籍） + 内置可折叠/可拖动左侧栏（书架导航 / 目录与书签） + 阅读主舞台
window.ReadingSpace = (() => {
  const RAIL_WIDTH_KEY = 'myide-reading-rail-width:v1';
  const RAIL_COLLAPSED_KEY = 'myide-reading-rail-collapsed:v1';
  const normalize = (p) => String(p || '').replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();

  let rootEl = null;
  let initialized = false;
  let active = false;
  let railMode = 'shelf'; // 'shelf' | 'outline'
  let railCollapsed = false;
  let railWidth = 252;
  try {
    const sw = Number(localStorage.getItem(RAIL_WIDTH_KEY));
    if (Number.isFinite(sw) && sw >= 180 && sw <= 440) railWidth = sw;
    if (localStorage.getItem(RAIL_COLLAPSED_KEY) === '1') railCollapsed = true;
  } catch {}

  let activeTabId = 'shelf'; // 'shelf' | tab.id
  let tabSeq = 1;
  const openTabs = []; // [{ id, path, name, kind, isPdf, reader, readerInfo, readerIndex, readerPage, readerWorkspace, readerGeneration, error, paneEl, mounted }]

  let tabsBarEl = null;
  let railEl = null;
  let resizerEl = null;
  let railShelfSlot = null;
  let railOutlineSlot = null;
  let railShelfBtn = null;
  let railOutlineBtn = null;
  let railToggleBtn = null;
  let libSelectEl = null;
  let stageEl = null;
  let shelfStageSlot = null;

  // 记录原始父节点以便在非阅读空间/单测需要时恢复
  let origPanelParent = null;
  let origPanelNext = null;
  let origHostParent = null;
  let origHostNext = null;

  function isActive() {
    return active && window.App?.getSpaceMode?.() === 'bookshelf';
  }

  function activeTab() {
    if (!active || activeTabId === 'shelf') return null;
    return openTabs.find((t) => t.id === activeTabId) || null;
  }

  function ensureInit() {
    if (initialized) return !!rootEl;
    rootEl = document.getElementById('reading-space');
    if (!rootEl) return false;
    initialized = true;

    rootEl.innerHTML =
      '<div class="rs-tabbar">' +
        '<button type="button" class="rs-icon-btn rs-rail-toggle" data-rs-rail-toggle title="展开 / 收起左侧阅读栏" aria-label="展开或收起左侧阅读栏">' +
          '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M6 2.5v11"/></svg>' +
        '</button>' +
        '<div class="rs-tabs" role="tablist" aria-label="阅读标签"></div>' +
        '<button type="button" class="rs-open-btn" data-rs-open-file title="打开本地书籍或 PDF">' +
          '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg><span>打开书籍</span>' +
        '</button>' +
      '</div>' +
      '<div class="rs-workspace">' +
        '<aside class="rs-rail" aria-label="阅读导航与目录">' +
          '<div class="rs-lib-bar">' +
            '<select class="rs-lib-select" data-rs-lib-select aria-label="切换书库"></select>' +
            '<button type="button" class="rs-icon-btn" data-rs-lib-add title="添加本地书库目录" aria-label="添加本地书库目录">' +
              '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>' +
            '</button>' +
          '</div>' +
          '<div class="rs-rail-tabs" role="tablist">' +
            '<button type="button" class="rs-rail-tab" data-rs-rail="shelf" role="tab">书架导航</button>' +
            '<button type="button" class="rs-rail-tab" data-rs-rail="outline" role="tab">目录 · 书签</button>' +
          '</div>' +
          '<div class="rs-rail-body">' +
            '<div class="rs-rail-shelf"></div>' +
            '<div class="rs-rail-outline" hidden></div>' +
          '</div>' +
        '</aside>' +
        '<div class="rs-resizer" role="separator" aria-orientation="vertical" title="拖动调整阅读侧栏宽度"></div>' +
        '<div class="rs-stage">' +
          '<div class="rs-pane-shelf"></div>' +
        '</div>' +
      '</div>';

    tabsBarEl = rootEl.querySelector('.rs-tabs');
    railEl = rootEl.querySelector('.rs-rail');
    resizerEl = rootEl.querySelector('.rs-resizer');
    railShelfSlot = rootEl.querySelector('.rs-rail-shelf');
    railOutlineSlot = rootEl.querySelector('.rs-rail-outline');
    railShelfBtn = rootEl.querySelector('[data-rs-rail="shelf"]');
    railOutlineBtn = rootEl.querySelector('[data-rs-rail="outline"]');
    railToggleBtn = rootEl.querySelector('[data-rs-rail-toggle]');
    libSelectEl = rootEl.querySelector('[data-rs-lib-select]');
    stageEl = rootEl.querySelector('.rs-stage');
    shelfStageSlot = rootEl.querySelector('.rs-pane-shelf');

    libSelectEl.onchange = () => {
      const val = libSelectEl.value;
      if (val === '__add__') {
        refreshLibraries();
        void window.App?.openBookshelfFolder?.();
      } else if (val) {
        void window.App?.openBookshelfLibrary?.(val);
      }
    };
    rootEl.querySelector('[data-rs-lib-add]').onclick = () => {
      void window.App?.openBookshelfFolder?.();
    };

    railToggleBtn.onclick = () => {
      railCollapsed = !railCollapsed;
      try { localStorage.setItem(RAIL_COLLAPSED_KEY, railCollapsed ? '1' : '0'); } catch {}
      syncRail();
    };
    railShelfBtn.onclick = () => setRailMode('shelf');
    railOutlineBtn.onclick = () => setRailMode('outline');
    rootEl.querySelector('[data-rs-open-file]').onclick = () => {
      void window.Reader?.open?.().catch((e) => window.MI?.toast?.(e.message, 'err'));
    };

    // 横向滚轮浏览阅读标签条
    tabsBarEl.addEventListener('wheel', (e) => {
      if (tabsBarEl.scrollWidth > tabsBarEl.clientWidth) {
        e.preventDefault();
        tabsBarEl.scrollLeft += Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      }
    }, { passive: false });

    // 拖动调整内置左侧栏宽度
    resizerEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || railCollapsed) return;
      e.preventDefault();
      const startX = e.clientX;
      const startW = railWidth;
      const onMove = (ev) => {
        railWidth = Math.max(180, Math.min(440, Math.round(startW + (ev.clientX - startX))));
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

    // 在书架导航里点击任何导航项时，自动切回书架主舞台以便查看筛选结果
    railShelfSlot.addEventListener('click', (e) => {
      if (e.target.closest('button') && activeTabId !== 'shelf') {
        showShelf();
      }
    });

    syncRail();
    renderTabs();
    wireStripTools();
    return true;
  }

  function wireStripTools() {
    const railAct = document.getElementById('rs-act-rail');
    const shelfAct = document.getElementById('rs-act-shelf');
    const outlineAct = document.getElementById('rs-act-outline');
    const notesAct = document.getElementById('rs-act-notes');
    const openAct = document.getElementById('rs-act-open');
    if (railAct) railAct.onclick = () => railToggleBtn?.click();
    if (shelfAct) shelfAct.onclick = () => {
      showShelf();
      document.querySelector('#panel-bookshelf [data-bs-smart="all"]')?.click();
    };
    if (outlineAct) outlineAct.onclick = () => {
      if (!railCollapsed && railMode === 'outline') {
        railCollapsed = true;
        try { localStorage.setItem(RAIL_COLLAPSED_KEY, '1'); } catch {}
        syncRail();
      } else {
        setRailMode('outline');
      }
    };
    if (notesAct) notesAct.onclick = () => {
      showShelf();
      document.querySelector('#panel-bookshelf [data-bs-smart="notes"]')?.click();
      syncStripTools('notes');
    };
    if (openAct) openAct.onclick = () => {
      void window.Reader?.open?.().catch((e) => window.MI?.toast?.(e.message, 'err'));
    };
    syncStripTools();
  }

  function syncStripTools(forced) {
    const railAct = document.getElementById('rs-act-rail');
    const shelfAct = document.getElementById('rs-act-shelf');
    const outlineAct = document.getElementById('rs-act-outline');
    const notesAct = document.getElementById('rs-act-notes');
    if (railAct) railAct.classList.toggle('active', !railCollapsed);
    const notesOn = forced === 'notes' || !!document.querySelector('#panel-bookshelf [data-bs-smart="notes"].active');
    if (shelfAct) shelfAct.classList.toggle('active', activeTabId === 'shelf' && !notesOn);
    if (outlineAct) outlineAct.classList.toggle('active', !railCollapsed && railMode === 'outline');
    if (notesAct) notesAct.classList.toggle('active', activeTabId === 'shelf' && notesOn);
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
      if (origPanelNext && origPanelNext.parentElement === origPanelParent) {
        origPanelParent.insertBefore(panel, origPanelNext);
      } else {
        origPanelParent.appendChild(panel);
      }
    }
    const host = document.getElementById('bookshelf-main');
    if (host && origHostParent && host.parentElement === shelfStageSlot) {
      if (origHostNext && origHostNext.parentElement === origHostParent) {
        origHostParent.insertBefore(host, origHostNext);
      } else {
        origHostParent.appendChild(host);
      }
    }
  }

  function syncRail() {
    if (!initialized) return;
    railEl.style.width = railWidth + 'px';
    railEl.hidden = railCollapsed;
    resizerEl.hidden = railCollapsed;
    railToggleBtn.setAttribute('aria-pressed', String(!railCollapsed));
    railShelfBtn.classList.toggle('active', railMode === 'shelf');
    railShelfBtn.setAttribute('aria-selected', String(railMode === 'shelf'));
    railOutlineBtn.classList.toggle('active', railMode === 'outline');
    railOutlineBtn.setAttribute('aria-selected', String(railMode === 'outline'));
    railShelfSlot.hidden = railMode !== 'shelf';
    railOutlineSlot.hidden = railMode !== 'outline';
    if (railMode === 'shelf') {
      window.Bookshelf?.syncSidebarVisible?.(true);
    } else {
      refreshOutline();
    }
    syncStripTools();
  }

  function setRailMode(mode) {
    railMode = mode === 'outline' ? 'outline' : 'shelf';
    if (railCollapsed) {
      railCollapsed = false;
      try { localStorage.setItem(RAIL_COLLAPSED_KEY, '0'); } catch {}
    }
    syncRail();
  }

  function refreshOutline() {
    if (!initialized || !railOutlineSlot) return;
    const tab = activeTab();
    if (!tab) {
      railOutlineSlot.innerHTML =
        '<div class="rs-outline-empty">打开任意电子书或 PDF 后，此处会显示本书的完整目录、大纲树与书签。</div>';
      return;
    }
    if (tab.isPdf) {
      window.Reader?.renderPdfOutline?.(railOutlineSlot, tab);
    } else {
      window.Reader?.renderOutline?.(railOutlineSlot, tab);
    }
  }

  function renderTabs() {
    if (!initialized || !tabsBarEl) return;
    tabsBarEl.replaceChildren();

    // 固定「书架」主页标签
    const shelfBtn = document.createElement('button');
    shelfBtn.type = 'button';
    shelfBtn.className = 'rs-tab rs-tab-home' + (activeTabId === 'shelf' ? ' active' : '');
    shelfBtn.setAttribute('role', 'tab');
    shelfBtn.setAttribute('aria-selected', String(activeTabId === 'shelf'));
    shelfBtn.dataset.rsTab = 'shelf';
    shelfBtn.innerHTML =
      '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5C5.8 2.1 3.5 2 1.5 2.8v10C3.6 12 5.8 12.2 8 13.5c2.2-1.3 4.4-1.5 6.5-.7v-10C12.5 2 10.2 2.1 8 3.5zM8 3.5v10"/></svg>' +
      '<span>书架</span>';
    shelfBtn.onclick = () => showShelf();
    tabsBarEl.appendChild(shelfBtn);

    for (const tab of openTabs) {
      const item = document.createElement('div');
      item.className = 'rs-tab' + (activeTabId === tab.id ? ' active' : '');
      item.setAttribute('role', 'tab');
      item.setAttribute('aria-selected', String(activeTabId === tab.id));
      item.dataset.rsTab = tab.id;
      item.title = tab.path;

      const badge = document.createElement('span');
      badge.className = 'rs-tab-fmt';
      badge.textContent = (tab.path.split('.').pop() || 'BOOK').toUpperCase();

      const lbl = document.createElement('span');
      lbl.className = 'rs-tab-title';
      lbl.textContent = tab.title || tab.name;

      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'rs-tab-close';
      close.title = '关闭书籍';
      close.setAttribute('aria-label', '关闭 ' + (tab.title || tab.name));
      close.textContent = '×';
      close.onclick = (e) => {
        e.stopPropagation();
        void closeBookTab(tab.id);
      };

      item.onclick = () => { void activateTab(tab.id); };
      item.addEventListener('auxclick', (e) => {
        if (e.button === 1) { e.preventDefault(); void closeBookTab(tab.id); }
      });
      item.append(badge, lbl, close);
      tabsBarEl.appendChild(item);
    }
  }

  function unmountActiveTextTab() {
    for (const t of openTabs) {
      if (!t.isPdf && t.mounted && t.paneEl) {
        const viewEl = t.paneEl.firstElementChild;
        if (viewEl?.previewDispose) {
          try { viewEl.previewDispose(); } catch {}
        }
        t.paneEl.replaceChildren();
        t.mounted = false;
      }
    }
  }

  function syncStageVisibility() {
    if (!initialized) return;
    shelfStageSlot.hidden = activeTabId !== 'shelf';
    for (const tab of openTabs) {
      if (tab.paneEl) tab.paneEl.hidden = tab.id !== activeTabId;
    }
  }

  function showShelf() {
    if (!ensureInit()) return;
    window.Reader?.flush?.();
    activeTabId = 'shelf';
    syncStageVisibility();
    renderTabs();
    railMode = 'shelf';
    syncRail();
    window.Bookshelf?.refresh?.();
    window.Shortcuts?.invalidateContext?.();
  }

  function showOutline() {
    setRailMode('outline');
  }

  async function activateTab(tabId) {
    if (!ensureInit()) return { ok: false };
    if (tabId === 'shelf') { showShelf(); return { ok: true }; }
    const tab = openTabs.find((t) => t.id === tabId);
    if (!tab) return { ok: false, error: '阅读标签不存在' };

    // 切离旧的 EPUB/TXT 标签前先保存并卸载（PDF 标签保持 DOM 缓存，切换零等待）
    if (!tab.isPdf) {
      window.Reader?.flush?.();
      unmountActiveTextTab();
    } else {
      window.Reader?.flush?.();
    }

    activeTabId = tab.id;
    syncStageVisibility();
    renderTabs();

    if (tab.isPdf) {
      if (!tab.mounted) {
        const shell = window.PdfReader.mount({ path: tab.path });
        tab.paneEl.replaceChildren(shell);
        tab.mounted = true;
      }
    } else {
      if (!tab.readerInfo) {
        tab.paneEl.innerHTML = '<div class="rs-loading">正在打开书籍…</div>';
        try {
          await window.Reader.load(tab);
          tab.title = tab.readerInfo?.title || tab.name;
          renderTabs();
        } catch (err) {
          tab.error = String(err?.message || err);
        }
      }
      if (activeTabId !== tab.id) return { ok: true };
      tab.paneEl.replaceChildren();
      window.Reader.mount(tab, tab.paneEl);
      tab.mounted = true;
    }

    railMode = 'outline';
    syncRail();
    window.Shortcuts?.invalidateContext?.();
    return { ok: true, tab };
  }

  async function openBook(file, opts = {}) {
    if (!ensureInit()) return { ok: false, error: '阅读空间未就绪' };
    const nf = normalize(file);
    const isPdf = /\.pdf$/i.test(file);

    // 若已打开同一本书，直接激活该阅读标签
    let tab = openTabs.find((t) => normalize(t.path) === nf);
    if (!tab) {
      const name = String(file).split(/[\\/]/).pop() || '书籍';
      const title = name.replace(/\.(txt|epub|cbz|zip|pdf|md|markdown)$/i, '');
      const paneEl = document.createElement('div');
      paneEl.className = 'rs-pane-book';
      paneEl.hidden = true;
      stageEl.appendChild(paneEl);
      tab = {
        id: 'rs-tab-' + (tabSeq++),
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
        paneEl,
        mounted: false,
      };
      openTabs.push(tab);
    }

    if (isPdf) {
      const existingPdf = window.Reader?.getPdfState?.(file);
      const targetPage = Number.isSafeInteger(opts?.pageIndex) && opts.pageIndex >= 0
        ? opts.pageIndex
        : (Number.isSafeInteger(existingPdf?.index) && existingPdf.index > 0 ? existingPdf.index : null);
      if (targetPage != null) window.Reader?.setPendingPdfPage?.(file, targetPage);
      const res = await activateTab(tab.id);
      if (targetPage != null) window.Reader?.gotoPdfPage?.(file, targetPage);
      return res;
    }

    const res = await activateTab(tab.id);
    if (res?.ok && Number.isSafeInteger(opts?.chapterIndex) && opts.chapterIndex >= 0) {
      try { await window.Reader.goto(opts.chapterIndex, opts.anchor || null); } catch {}
    }
    return res;
  }

  async function closeBookTab(tabId) {
    const idx = openTabs.findIndex((t) => t.id === tabId);
    if (idx < 0) return;
    const [tab] = openTabs.splice(idx, 1);
    try { await window.Reader?.sync?.(); } catch {}
    if (tab.paneEl) {
      const child = tab.paneEl.firstElementChild;
      if (child?.previewDispose) {
        try { child.previewDispose(); } catch {}
      }
      tab.paneEl.remove();
    }
    if (!tab.isPdf) {
      try { window.Reader?.release?.(tab); } catch {}
    }
    if (activeTabId === tabId) {
      const next = openTabs[idx] || openTabs[idx - 1];
      if (next) await activateTab(next.id);
      else showShelf();
    } else {
      renderTabs();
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
    if (activeRoot && !seen.has(normalize(activeRoot))) {
      list.unshift(activeRoot);
    }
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
        const base = p.split(/[\\/]/).filter(Boolean).pop() || p;
        opt.textContent = '书库 · ' + base;
        opt.title = p;
        libSelectEl.appendChild(opt);
      }
      if (activeRoot) libSelectEl.value = list.find((p) => normalize(p) === normalize(activeRoot)) || list[0];
    }
  }

  function enter({ showHome = false } = {}) {
    if (!ensureInit()) return;
    active = true;
    window.Bookshelf?.show?.();
    adoptBookshelfDom();
    refreshLibraries();
    rootEl.classList.remove('hidden');
    if (showHome || activeTabId === 'shelf' || !openTabs.some((t) => t.id === activeTabId)) {
      activeTabId = 'shelf';
      railMode = 'shelf';
      syncStageVisibility();
      syncRail();
      renderTabs();
    } else {
      syncStageVisibility();
      syncRail();
      renderTabs();
    }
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
    openTabs: () => openTabs.slice(),
    enter,
    leave,
    openBook,
    closeBookTab,
    activateTab,
    showShelf,
    showOutline,
    setRailMode,
    refreshOutline,
    refreshLibraries,
  };
})();
