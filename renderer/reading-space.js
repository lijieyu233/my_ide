// reading-space.js —— 小幻阅读风格极简独立阅读空间（无多余竖条、无多页签、一次只读一本书）
// 书架态：左侧书库卡片+分类导航 | 右侧清爽书架网格
// 阅读态：左侧 [收起/搜索/固定] + 书封信息卡 + 可折叠目录/笔记/书签（底部3图标切换） | 右侧沉浸阅读画布
window.ReadingSpace = (() => {
  const RAIL_WIDTH_KEY = 'myide-reading-rail-width:v1';
  const RAIL_COLLAPSED_KEY = 'myide-reading-rail-collapsed:v1';
  const normalize = (p) => String(p || '').replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();

  let rootEl = null;
  let initialized = false;
  let active = false;
  let viewMode = 'shelf'; // 'shelf' | 'book'
  let bookTab = 'toc'; // 'toc' | 'notes' | 'bookmarks'
  let railCollapsed = false;
  let railPinned = true;
  let railWidth = 252;
  try {
    const sw = Number(localStorage.getItem(RAIL_WIDTH_KEY));
    if (Number.isFinite(sw) && sw >= 200 && sw <= 420) railWidth = sw;
    if (localStorage.getItem(RAIL_COLLAPSED_KEY) === '1') railCollapsed = true;
  } catch {}

  let currentBook = null;
  let bookSeq = 1;
  const collapsedTocNodes = new Set();

  let railEl = null;
  let resizerEl = null;
  let shelfRailWrap = null;
  let bookRailWrap = null;
  let railShelfSlot = null;
  let bookMetaEl = null;
  let bookPanelBodyEl = null;
  let libSelectEl = null;
  let libTriggerEl = null;
  let libLabelEl = null;
  let libMenuEl = null;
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
          // 1. 书架模式侧栏（小幻图2风格）
          '<div class="rs-rail-shelf-wrap">' +
            '<div class="rs-lib-card">' +
              '<span class="rs-lib-icon" aria-hidden="true"><svg class="ic" viewBox="0 0 16 16"><path d="M8 3.5C5.8 2.1 3.5 2 1.5 2.8v10C3.6 12 5.8 12.2 8 13.5c2.2-1.3 4.4-1.5 6.5-.7v-10C12.5 2 10.2 2.1 8 3.5zM8 3.5v10"/></svg></span>' +
              '<button type="button" class="rs-lib-trigger" data-rs-lib-trigger aria-haspopup="menu" aria-expanded="false">' +
                '<span class="rs-lib-label" data-rs-lib-label>书库</span>' +
                '<svg class="ic rs-lib-caret" viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 6.5 3.5 3.5 3.5-3.5"/></svg>' +
              '</button>' +
              '<select class="rs-lib-select" data-rs-lib-select aria-label="切换书库" hidden></select>' +
              '<button type="button" class="rs-icon-btn" data-rs-lib-add title="添加本地书库目录" aria-label="添加书库"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg></button>' +
              '<button type="button" class="rs-icon-btn" data-rs-rail-collapse title="收起侧栏" aria-label="收起侧栏"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M6 2.5v11"/></svg></button>' +
              '<div class="rs-lib-menu" data-rs-lib-menu role="menu" aria-label="切换书库" hidden></div>' +
            '</div>' +
            '<div class="rs-rail-shelf"></div>' +
          '</div>' +
          // 2. 阅读模式侧栏（小幻图1风格：顶3图标 + 书封信息卡 + 目录/笔记/书签 + 底3图标切换）
          '<div class="rs-rail-book-wrap" hidden>' +
            '<div class="rs-book-rail-head">' +
              '<button type="button" class="rs-icon-btn" data-rs-book-collapse title="收起侧栏" aria-label="收起侧栏"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M6 2.5v11"/></svg></button>' +
              '<span class="rs-spacer"></span>' +
              '<button type="button" class="rs-icon-btn" data-rs-book-search title="全书搜索 (Ctrl+F)" aria-label="全书搜索"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.4"/><path d="M10.5 10.5l3 3"/></svg></button>' +
              '<button type="button" class="rs-icon-btn active" data-rs-book-pin title="固定侧栏" aria-label="固定侧栏" aria-pressed="true"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 2.5h5l-.8 4.2 2.3 2v1.3H4V8.7l2.3-2zM8 10v4"/></svg></button>' +
            '</div>' +
            '<div class="rs-book-meta"></div>' +
            '<div class="rs-book-panel-body"></div>' +
            '<div class="rs-book-rail-foot" role="tablist" aria-label="书籍导航">' +
              '<button type="button" class="rs-foot-tab active" data-rs-btab="toc" role="tab" title="目录" aria-label="目录"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.8 4.2h10.4M2.8 8h10.4M2.8 11.8h6.4"/></svg></button>' +
              '<button type="button" class="rs-foot-tab" data-rs-btab="notes" role="tab" title="笔记与摘录" aria-label="笔记与摘录"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="2.2" width="10" height="11.6" rx="1.4"/><path d="M5.5 5.6h5M5.5 8.2h5M5.5 10.8h3"/></svg></button>' +
              '<button type="button" class="rs-foot-tab" data-rs-btab="bookmarks" role="tab" title="书签" aria-label="书签"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 2.4h7.6v11.2L8 10.6l-3.8 3z"/></svg></button>' +
            '</div>' +
          '</div>' +
        '</aside>' +
        '<div class="rs-resizer" role="separator" aria-orientation="vertical" title="拖动调整侧栏宽度"></div>' +
        '<div class="rs-stage">' +
          '<button type="button" class="rs-floating-expand" data-rs-expand hidden title="展开侧栏" aria-label="展开侧栏"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M6 2.5v11"/></svg></button>' +
          '<div class="rs-pane-shelf"></div>' +
          '<div class="rs-pane-book" hidden></div>' +
        '</div>' +
      '</div>';

    railEl = rootEl.querySelector('.rs-rail');
    resizerEl = rootEl.querySelector('.rs-resizer');
    shelfRailWrap = rootEl.querySelector('.rs-rail-shelf-wrap');
    bookRailWrap = rootEl.querySelector('.rs-rail-book-wrap');
    railShelfSlot = rootEl.querySelector('.rs-rail-shelf');
    bookMetaEl = rootEl.querySelector('.rs-book-meta');
    bookPanelBodyEl = rootEl.querySelector('.rs-book-panel-body');
    libSelectEl = rootEl.querySelector('[data-rs-lib-select]');
    libTriggerEl = rootEl.querySelector('[data-rs-lib-trigger]');
    libLabelEl = rootEl.querySelector('[data-rs-lib-label]');
    libMenuEl = rootEl.querySelector('[data-rs-lib-menu]');
    shelfStageSlot = rootEl.querySelector('.rs-pane-shelf');
    bookStageSlot = rootEl.querySelector('.rs-pane-book');

    const closeLibMenu = () => {
      if (libMenuEl) libMenuEl.hidden = true;
      if (libTriggerEl) libTriggerEl.setAttribute('aria-expanded', 'false');
    };
    libTriggerEl.onclick = (e) => {
      e.stopPropagation();
      const willOpen = libMenuEl.hidden;
      if (willOpen) refreshLibraries();
      libMenuEl.hidden = !willOpen;
      libTriggerEl.setAttribute('aria-expanded', String(willOpen));
    };
    document.addEventListener('pointerdown', (e) => {
      if (libMenuEl && !libMenuEl.hidden && !rootEl.querySelector('.rs-lib-card')?.contains(e.target)) closeLibMenu();
    }, true);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && libMenuEl && !libMenuEl.hidden) closeLibMenu();
    }, true);
    window.addEventListener('blur', () => {
      if (libMenuEl && !libMenuEl.hidden) closeLibMenu();
    });

    libSelectEl.onchange = () => {
      if (libSelectEl.value) void window.App?.openBookshelfLibrary?.(libSelectEl.value);
    };
    rootEl.querySelector('[data-rs-lib-add]').onclick = () => { void window.App?.openBookshelfFolder?.(); };
    rootEl.querySelector('[data-rs-rail-collapse]').onclick = () => setRailCollapsed(true);
    rootEl.querySelector('[data-rs-book-collapse]').onclick = () => setRailCollapsed(true);
    rootEl.querySelector('[data-rs-expand]').onclick = () => setRailCollapsed(false);

    const pinBtn = rootEl.querySelector('[data-rs-book-pin]');
    pinBtn.onclick = () => {
      railPinned = !railPinned;
      pinBtn.classList.toggle('active', railPinned);
      pinBtn.setAttribute('aria-pressed', String(railPinned));
    };

    rootEl.querySelector('[data-rs-book-search]').onclick = () => {
      if (!currentBook) return;
      const target = bookStageSlot.querySelector('.pdf-reader-shell, .reader-view');
      if (target) {
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
      }
    };

    rootEl.querySelectorAll('[data-rs-btab]').forEach((btn) => {
      btn.onclick = () => {
        bookTab = btn.dataset.rsBtab;
        syncBookRailTabs();
        void renderBookRailContent();
      };
    });

    resizerEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || railCollapsed) return;
      e.preventDefault();
      resizerEl.classList.add('dragging');
      const startX = e.clientX;
      const startW = railWidth;
      const onMove = (ev) => {
        railWidth = Math.max(200, Math.min(420, Math.round(startW + (ev.clientX - startX))));
        railEl.style.width = railWidth + 'px';
      };
      const onUp = () => {
        resizerEl.classList.remove('dragging');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        try { localStorage.setItem(RAIL_WIDTH_KEY, String(railWidth)); } catch {}
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });

    railShelfSlot.addEventListener('click', (e) => {
      if (e.target.closest('button') && viewMode !== 'shelf') showShelf();
    });

    syncUi();
    return true;
  }

  function setRailCollapsed(next) {
    railCollapsed = !!next;
    try { localStorage.setItem(RAIL_COLLAPSED_KEY, railCollapsed ? '1' : '0'); } catch {}
    syncUi();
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
    if (libMenuEl) libMenuEl.replaceChildren();
    const activeNorm = normalize(activeRoot);
    let currentLabel = '未选择书库';
    if (!list.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '未选择书库';
      libSelectEl.appendChild(opt);
    } else {
      for (const p of list) {
        const name = p.split(/[\\/]/).filter(Boolean).pop() || p;
        const isCur = activeNorm ? normalize(p) === activeNorm : p === list[0];
        if (isCur) currentLabel = name;
        const opt = document.createElement('option');
        opt.value = p;
        opt.textContent = name;
        opt.title = p;
        libSelectEl.appendChild(opt);
        if (libMenuEl) {
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'rs-lib-menu-item' + (isCur ? ' active' : '');
          item.setAttribute('role', 'menuitemradio');
          item.setAttribute('aria-checked', String(isCur));
          item.title = p;
          const lbl = document.createElement('span');
          lbl.className = 'rs-lib-menu-name';
          lbl.textContent = name;
          const chk = document.createElement('span');
          chk.className = 'rs-lib-menu-chk';
          chk.textContent = isCur ? '✓' : '';
          item.append(lbl, chk);
          item.onclick = () => {
            libMenuEl.hidden = true;
            libTriggerEl?.setAttribute('aria-expanded', 'false');
            libSelectEl.value = p;
            if (libLabelEl) libLabelEl.textContent = name;
            void window.App?.openBookshelfLibrary?.(p);
          };
          libMenuEl.appendChild(item);
        }
      }
      if (activeRoot) libSelectEl.value = list.find((p) => normalize(p) === activeNorm) || list[0];
    }
    if (libLabelEl) {
      libLabelEl.textContent = currentLabel;
      libLabelEl.title = activeRoot || currentLabel;
    }
    if (libMenuEl) {
      const sep = document.createElement('div');
      sep.className = 'rs-lib-menu-sep';
      const addItem = document.createElement('button');
      addItem.type = 'button';
      addItem.className = 'rs-lib-menu-item rs-lib-menu-add';
      addItem.textContent = '+ 添加本地书库目录…';
      addItem.onclick = () => {
        libMenuEl.hidden = true;
        libTriggerEl?.setAttribute('aria-expanded', 'false');
        void window.App?.openBookshelfFolder?.();
      };
      libMenuEl.append(sep, addItem);
    }
  }

  function renderBookMeta() {
    if (!bookMetaEl) return;
    bookMetaEl.replaceChildren();
    if (!currentBook) return;
    const libRec = (window.Reader?.library?.(true) || []).find((b) => normalize(b.path) === normalize(currentBook.path));
    const title = currentBook.readerInfo?.title || libRec?.title || currentBook.title || currentBook.name;
    const author = currentBook.readerInfo?.author || libRec?.author || (currentBook.isPdf ? 'PDF 文档' : '');
    const coverUrl = libRec?.coverUrl || window.ReaderPlus?.getCachedPdfCover?.(currentBook.path) || '';

    const coverBox = document.createElement('div');
    coverBox.className = 'rs-meta-cover';
    const applyMetaCover = (url) => {
      if (!url || !coverBox.isConnected) return;
      const img = document.createElement('img');
      img.src = url;
      img.alt = title;
      coverBox.replaceChildren(img);
    };
    if (coverUrl) {
      applyMetaCover(coverUrl);
    } else {
      coverBox.textContent = [...String(title || '书')][0] || '书';
      const asyncCover = currentBook.isPdf
        ? window.ReaderPlus?.getPdfCoverThumb?.(currentBook.path)
        : (libRec?.id ? window.Reader?.getBookCover?.(libRec.id) : null);
      if (asyncCover?.then) asyncCover.then(applyMetaCover).catch(() => {});
    }
    const info = document.createElement('div');
    info.className = 'rs-meta-info';
    const tEl = document.createElement('div');
    tEl.className = 'rs-meta-title';
    tEl.textContent = title;
    tEl.title = title;
    const aEl = document.createElement('div');
    aEl.className = 'rs-meta-author';
    aEl.textContent = author || (currentBook.isPdf ? 'PDF' : '电子书');
    info.append(tEl, aEl);
    bookMetaEl.append(coverBox, info);
  }

  function renderCollapsibleTree(nodesList, currentIdx, onJump, unitPrefix = '', keyPrefix = '') {
    const wrap = document.createElement('div');
    wrap.className = 'rs-toc-tree';
    const build = (items, depth, pathKey) => {
      const frag = document.createDocumentFragment();
      items.forEach((item, i) => {
        const nodeKey = `${pathKey}/${i}`;
        const children = item.children || item.items || [];
        const hasKids = children.length > 0;
        const idx = Number.isSafeInteger(item.index) ? item.index : (Number.isSafeInteger(item.pageIndex) ? item.pageIndex : null);
        const isCurrent = idx != null && idx === currentIdx;
        const isCollapsed = collapsedTocNodes.has(nodeKey);

        const row = document.createElement('div');
        row.className = 'rs-toc-row' + (isCurrent ? ' active' : '');
        row.style.paddingLeft = (8 + depth * 14) + 'px';

        if (hasKids) {
          const caret = document.createElement('button');
          caret.type = 'button';
          caret.className = 'rs-toc-caret' + (isCollapsed ? ' is-collapsed' : '');
          caret.textContent = isCollapsed ? '▸' : '▾';
          caret.onclick = (e) => {
            e.stopPropagation();
            if (collapsedTocNodes.has(nodeKey)) collapsedTocNodes.delete(nodeKey);
            else collapsedTocNodes.add(nodeKey);
            void renderBookRailContent();
          };
          row.append(caret);
        } else {
          const sp = document.createElement('span');
          sp.className = 'rs-toc-spacer';
          row.append(sp);
        }

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rs-toc-btn';
        const lbl = document.createElement('span');
        lbl.className = 'rs-toc-label';
        lbl.textContent = item.title;
        lbl.title = item.title;
        btn.append(lbl);
        if (idx != null) {
          const num = document.createElement('span');
          num.className = 'rs-toc-num';
          num.textContent = unitPrefix + (idx + 1);
          btn.append(num);
          btn.onclick = () => {
            onJump(idx);
            if (!railPinned) setRailCollapsed(true);
          };
        } else {
          btn.disabled = true;
        }
        row.append(btn);
        frag.append(row);

        if (hasKids && !isCollapsed) {
          frag.append(build(children, depth + 1, nodeKey));
        }
      });
      return frag;
    };
    wrap.append(build(nodesList, 0, keyPrefix));
    return wrap;
  }

  function syncBookRailTabs() {
    if (!initialized) return;
    rootEl.querySelectorAll('[data-rs-btab]').forEach((b) => {
      const on = b.dataset.rsBtab === bookTab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
  }

  async function renderBookRailContent() {
    if (!bookPanelBodyEl) return;
    bookPanelBodyEl.replaceChildren();
    if (!currentBook) {
      bookPanelBodyEl.innerHTML = '<div class="rs-outline-empty">打开书籍后此处显示目录、笔记与书签</div>';
      return;
    }
    renderBookMeta();

    if (bookTab === 'toc') {
      if (currentBook.isPdf) {
        const st = window.Reader?.getPdfState?.(currentBook.path) || { index: 0, total: 0 };
        const toc = window.Reader?.getPdfOutline?.(currentBook.path) || [];
        if (toc.length) {
          bookPanelBodyEl.append(renderCollapsibleTree(toc, st.index, (idx) => window.Reader?.gotoPdfPage?.(currentBook.path, idx), '', currentBook.path));
        } else {
          const total = st.total || 0;
          const hint = document.createElement('div');
          hint.className = 'rs-toc-current-pill';
          hint.textContent = total ? `当前位置 · 第 ${st.index + 1} / ${total} 页` : `当前位置 · 第 ${st.index + 1} 页`;
          bookPanelBodyEl.append(hint);
          if (total > 0) {
            const step = total > 200 ? Math.ceil(total / 40) : total > 60 ? 5 : 1;
            const list = [];
            for (let i = 0; i < total; i += step) list.push({ title: `第 ${i + 1} 页`, index: i, children: [] });
            bookPanelBodyEl.append(renderCollapsibleTree(list, st.index, (idx) => window.Reader?.gotoPdfPage?.(currentBook.path, idx), 'P', currentBook.path + ':pg'));
          }
        }
      } else {
        const info = currentBook.readerInfo;
        if (!info) {
          bookPanelBodyEl.innerHTML = '<div class="rs-outline-empty">正在读取目录…</div>';
          return;
        }
        const curIdx = currentBook.readerIndex || 0;
        const tree = Array.isArray(info.tocTree) && info.tocTree.length
          ? info.tocTree
          : (info.chapters || []).map((c, i) => ({ title: c.title, index: i, children: [] }));
        bookPanelBodyEl.append(renderCollapsibleTree(tree, curIdx, (idx) => { void window.Reader?.goto?.(idx); }, '', currentBook.path));
      }
      return;
    }

    if (bookTab === 'bookmarks') {
      const head = document.createElement('div');
      head.className = 'rs-sub-actions';
      const addBm = document.createElement('button');
      addBm.type = 'button';
      addBm.className = 'rs-sub-btn';
      addBm.textContent = '+ 添加当前位置书签';
      addBm.onclick = () => {
        try {
          if (currentBook.isPdf) {
            const st = window.Reader?.getPdfState?.(currentBook.path);
            window.Reader?.addPdfBookmark?.(currentBook.path, st?.index || 0);
          } else {
            window.Reader?.bookmark?.();
          }
          void renderBookRailContent();
        } catch (err) { window.MI?.toast?.(err.message, 'err'); }
      };
      head.append(addBm);
      bookPanelBodyEl.append(head);

      const marks = currentBook.isPdf
        ? (window.Reader?.getPdfState?.(currentBook.path)?.bookmarks || [])
        : (window.Reader?.state?.()?.bookmarks || []);
      if (!marks.length) {
        const empty = document.createElement('div');
        empty.className = 'rs-outline-empty';
        empty.textContent = '暂无书签';
        bookPanelBodyEl.append(empty);
        return;
      }
      for (const bm of marks) {
        const row = document.createElement('div');
        row.className = 'rs-bm-row';
        const go = document.createElement('button');
        go.type = 'button';
        go.className = 'rs-toc-btn';
        go.textContent = bm.title || `第 ${(bm.index || 0) + 1} 节`;
        go.onclick = () => {
          if (currentBook.isPdf) window.Reader?.gotoPdfPage?.(currentBook.path, bm.index);
          else void window.Reader?.goto?.(bm.index, bm.anchor || null);
        };
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'rs-icon-btn';
        del.textContent = '×';
        del.title = '删除书签';
        del.onclick = () => {
          if (currentBook.isPdf) window.Reader?.removePdfBookmark?.(currentBook.path, bm.id);
          else window.Reader?.bookmark?.(true, bm.id);
          void renderBookRailContent();
        };
        row.append(go, del);
        bookPanelBodyEl.append(row);
      }
      return;
    }

    if (bookTab === 'notes') {
      const ctx = window.Reader?.notesContext?.(currentBook);
      const head = document.createElement('div');
      head.className = 'rs-sub-actions';
      const expBtn = document.createElement('button');
      expBtn.type = 'button';
      expBtn.className = 'rs-sub-btn';
      expBtn.textContent = '导出 Obsidian MD';
      head.append(expBtn);
      bookPanelBodyEl.append(head);

      if (!ctx || !window.myIDE?.reader?.notesRead) {
        const empty = document.createElement('div');
        empty.className = 'rs-outline-empty';
        empty.textContent = '将书籍放入书库后可在此管理本书所有高亮与笔记';
        bookPanelBodyEl.append(empty);
        return;
      }
      const res = await window.myIDE.reader.notesRead(ctx.root, ctx.book);
      if (!bookPanelBodyEl.isConnected || bookTab !== 'notes') return;
      const list = res?.ok && Array.isArray(res.notes) ? res.notes : [];
      expBtn.onclick = () => {
        void window.ReaderPlus?.exportNotesMarkdown?.({ title: currentBook.title || currentBook.name, format: currentBook.isPdf ? 'PDF' : 'EPUB' }, list);
      };
      if (!list.length) {
        const empty = document.createElement('div');
        empty.className = 'rs-outline-empty';
        empty.textContent = '划选正文高亮或写下笔记后，会同步展示在这里';
        bookPanelBodyEl.append(empty);
        return;
      }
      for (const n of list) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'rs-note-card';
        const loc = document.createElement('div');
        loc.className = 'rs-note-loc';
        loc.textContent = n.source?.chapterTitle || `第 ${(n.source?.index || 0) + 1} 节`;
        card.append(loc);
        if (n.quote) {
          const q = document.createElement('div');
          q.className = 'rs-note-quote';
          q.textContent = n.quote.slice(0, 120);
          card.append(q);
        }
        if (n.body) {
          const b = document.createElement('div');
          b.className = 'rs-note-body';
          b.textContent = n.body.slice(0, 160);
          card.append(b);
        }
        card.onclick = () => {
          if (currentBook.isPdf) window.Reader?.gotoPdfPage?.(currentBook.path, n.source?.index || 0);
          else void window.Reader?.goto?.(n.source?.index || 0, n.source?.anchor || null);
        };
        bookPanelBodyEl.append(card);
      }
    }
  }

  function refreshOutline() {
    if (!initialized || viewMode !== 'book') return;
    void renderBookRailContent();
  }

  function syncUi() {
    if (!initialized) return;
    const isBook = viewMode === 'book';
    shelfStageSlot.hidden = isBook;
    bookStageSlot.hidden = !isBook;
    shelfRailWrap.hidden = isBook;
    bookRailWrap.hidden = !isBook;

    railEl.style.width = railWidth + 'px';
    railEl.hidden = railCollapsed;
    resizerEl.hidden = railCollapsed;
    rootEl.classList.toggle('is-rail-collapsed', railCollapsed);
    rootEl.classList.toggle('is-book-mode', isBook);
    const expBtn = rootEl.querySelector('[data-rs-expand]');
    if (expBtn) expBtn.hidden = !railCollapsed;

    if (!isBook) window.Bookshelf?.syncSidebarVisible?.(true);
    else { syncBookRailTabs(); void renderBookRailContent(); }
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
    railCollapsed = false;
    syncUi();
    window.Bookshelf?.refresh?.();
    window.Shortcuts?.invalidateContext?.();
  }

  function showOutline(tabName = 'toc') {
    if (!ensureInit()) return;
    bookTab = ['toc', 'notes', 'bookmarks'].includes(tabName) ? tabName : 'toc';
    setRailCollapsed(false);
  }

  async function openBook(file, opts = {}) {
    if (!ensureInit()) return { ok: false, error: '阅读空间未就绪' };
    const nf = normalize(file);
    const isPdf = /\.pdf$/i.test(file);

    if (currentBook && normalize(currentBook.path) === nf && currentBook.mounted) {
      viewMode = 'book';
      bookTab = 'toc';
      syncUi();
      if (isPdf && Number.isSafeInteger(opts?.pageIndex) && opts.pageIndex >= 0) {
        window.Reader?.gotoPdfPage?.(file, opts.pageIndex);
      } else if (!isPdf && Number.isSafeInteger(opts?.chapterIndex) && opts.chapterIndex >= 0) {
        try { await window.Reader.goto(opts.chapterIndex, opts.anchor || null); } catch {}
      }
      window.Shortcuts?.invalidateContext?.();
      return { ok: true, tab: currentBook };
    }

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
    bookTab = 'toc';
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
    if (showHome || !currentBook) viewMode = 'shelf';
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
    toggleRail: () => setRailCollapsed(!railCollapsed),
    refreshOutline,
    refreshLibraries,
  };
})();
