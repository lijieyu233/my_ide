// 书架空间：独立书库与多库切换、杂项过滤、真实封面懒加载、网格/列表双视图、书单/置顶/状态筛选、笔记角标与批量管理。
// 遵循 docs/UI设计规范.md：极简克制（Calm UI）、明度分层无重框、常规成功静默、移出轻撤销、键盘优先。
window.Bookshelf = (() => {
  const VIEW_KEY = 'myide-bookshelf-view';
  const COVER_TONES = ['teal', 'indigo', 'sage', 'terra', 'plum', 'amber'];
  const icons = {
    book: '<path d="M8 3.5C5.8 2.1 3.5 2 1.5 2.8v10C3.6 12 5.8 12.2 8 13.5c2.2-1.3 4.4-1.5 6.5-.7v-10C12.5 2 10.2 2.1 8 3.5zM8 3.5v10"/>',
    refresh: '<path d="M13 6a5 5 0 1 0 .1 4M13 2v4H9"/>',
    plus: '<path d="M8 3v10M3 8h10"/>',
    back: '<path d="M13 8H3m4-4L3 8l4 4"/>',
    search: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5l3 3"/>',
    clear: '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>',
    remove: '<path d="M3 4.5h10M6 4.5V2.7h4v1.8M4.5 4.5l.6 9h5.8l.6-9M6.8 7v4M9.2 7v4"/>',
    folder: '<path d="M2 5V3.5h4l1.5 1.5H14v7.5H2z"/>',
    sliders: '<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/><circle cx="5.5" cy="4.5" r="1.4"/><circle cx="10.5" cy="8" r="1.4"/><circle cx="6.5" cy="11.5" r="1.4"/>',
    grid: '<rect x="2.2" y="2.2" width="4.8" height="4.8" rx="1"/><rect x="9" y="2.2" width="4.8" height="4.8" rx="1"/><rect x="2.2" y="9" width="4.8" height="4.8" rx="1"/><rect x="9" y="9" width="4.8" height="4.8" rx="1"/>',
    list: '<path d="M2.5 4.2h11M2.5 8h11M2.5 11.8h11"/>',
    pin: '<path d="M5.5 2.5h5l-.8 4.2 2 1.8v1H4.3v-1l2-1.8zM8 9.5v4.3"/>',
    more: '<circle cx="3.5" cy="8" r="1"/><circle cx="8" cy="8" r="1"/><circle cx="12.5" cy="8" r="1"/>',
    check: '<path d="M3 8.2l3.2 3.2L13 4.5"/>',
    import: '<path d="M8 2.5v7.5m-3-3L8 10l3-3M2.8 11.5v1.8h10.4v-1.8"/>',
    restore: '<path d="M3 8a5 5 0 1 0 1.4-3.5L3 6V2.5M3 6h3.5"/>',
  };
  const svg = name => '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">' + (icons[name] || '') + '</svg>';

  let host, query = '', filter = 'all', statusFilter = 'all', activeShelf = '', sort = 'recent';
  let viewMode = 'grid';
  try {
    const savedView = localStorage.getItem(VIEW_KEY);
    if (savedView === 'list' || savedView === 'grid') viewMode = savedView;
  } catch {}
  let adding = false, scanningRoot = null, removed = null, origin = null, search = null;
  let batchMode = false, settingsOpen = false, menuEl = null, feedbackTimer = null;
  let coverObserver = null;
  const selectedIds = new Set();
  const opening = new Set();
  const inert = new Map();

  const visible = () => !!host && !host.classList.contains('hidden');
  const inBookshelfSpace = () => window.App?.getSpaceMode?.() === 'bookshelf';
  const text = (tag, value, cls) => {
    const el = document.createElement(tag);
    el.textContent = value;
    if (cls) el.className = cls;
    return el;
  };
  function button(label, action, icon, cls = '') {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'shelf-button ' + cls;
    if (icon) el.innerHTML = svg(icon);
    if (label) el.append(text('span', label));
    el.onclick = e => {
      if (!el.isConnected || el.disabled) return;
      Promise.resolve().then(() => action(e)).catch(error => feedback(error.message, true));
    };
    return el;
  }

  function hashTone(book) {
    if (book.format === 'EPUB') return 'plum';
    if (book.format === 'CBZ') return 'amber';
    if (book.format === 'PDF') return 'terra';
    if (book.format === 'MD') return 'indigo';
    let h = 0;
    const s = String(book.title || book.id || '');
    for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return COVER_TONES[Math.abs(h) % COVER_TONES.length];
  }

  function coverMonogram(title) {
    const clean = String(title || '').replace(/^[\s《【([「]+/, '').trim();
    if (!clean) return '书';
    const first = [...clean][0];
    return /[A-Za-z0-9]/.test(first) ? clean.slice(0, 2).toUpperCase() : first;
  }

  function formatSize(bytes) {
    if (!bytes || bytes <= 0) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes < 10240 ? 1 : 0) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function folderHint(book) {
    const rel = String(book.relativePath || '');
    const slash = rel.lastIndexOf('/');
    return slash > 0 ? rel.slice(0, slash) : '';
  }

  function progressRatio(book) {
    if (book.completed) return 1;
    if (!book.updated || !book.total) return 0;
    return Math.min(1, Math.max(0, (book.index + 1) / book.total));
  }

  function position(book) {
    if (book.kind === 'pdf') return book.completed ? '已读完' : (book.updated ? '已阅读' : '尚未阅读');
    if (book.completed) return '已读完';
    const unit = book.kind === 'comic' ? '页' : '章';
    return book.total ? '第 ' + (book.index + 1) + ' / ' + book.total + ' ' + unit : '第 ' + (book.index + 1) + ' ' + unit;
  }

  function timeLabel(value) {
    if (!value) return '未读';
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? '未读'
      : new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(date);
  }

  function progress(book) {
    const line = document.createElement('progress');
    line.max = book.total || 1;
    line.value = book.completed ? (book.total || 1) : (book.updated && book.total ? Math.min(book.index + 1, book.total) : 0);
    line.setAttribute('aria-label', book.updated || book.completed ? position(book) : '尚未阅读');
    return line;
  }

  // 克制反馈：常规成功静默处理；仅错误、可撤销移出或明确加载态短暂浮现，不常驻底部占空间。
  function clearFeedback() {
    clearTimeout(feedbackTimer);
    feedbackTimer = null;
    const box = host?.querySelector('.shelf-feedback');
    if (box) {
      box.replaceChildren();
      box.classList.remove('is-visible', 'error');
    }
  }

  function feedback(message, error = false, undo = false, { autoHideMs = 0 } = {}) {
    if (!host) return;
    if (error) {
      clearFeedback();
      MI.toast(message, 'err');
      return;
    }
    const box = host.querySelector('.shelf-feedback');
    if (!box) return;
    clearTimeout(feedbackTimer);
    box.replaceChildren();
    if (!message && !undo) {
      box.classList.remove('is-visible', 'error');
      return;
    }
    if (message) box.append(text('span', message));
    if (undo) {
      box.append(button('撤销', () => {
        if (!removed) return;
        if (Array.isArray(removed)) Reader.setBatchListed(removed, true);
        else Reader.setListed(removed, true);
        removed = null;
        clearFeedback();
      }, null, 'shelf-sm shelf-primary'));
    }
    const dismiss = button('', clearFeedback, 'clear', 'shelf-icon-btn shelf-feedback-close');
    dismiss.setAttribute('aria-label', '关闭提示');
    box.append(dismiss);
    box.classList.add('is-visible');
    const delay = autoHideMs || (undo ? 6500 : 0);
    if (delay > 0) feedbackTimer = setTimeout(clearFeedback, delay);
  }

  function closeContextMenu() {
    if (menuEl) { menuEl.remove(); menuEl = null; }
  }

  async function pickLibraryFolder() {
    if (window.App?.openBookshelfFolder && inBookshelfSpace()) {
      settingsOpen = false;
      renderSettingsPopover();
      await App.openBookshelfFolder();
      return;
    }
    const folder = await myIDE.fs?.openFolder?.();
    if (!folder) return;
    settingsOpen = false;
    if (window.App?.openBookshelfLibrary && inBookshelfSpace()) {
      await App.openBookshelfLibrary(folder);
      return;
    }
    Reader.setLibraryRoot(folder);
    await add();
  }

  async function useProjectLibrary() {
    const devRoot = App.root || window.App?.getLastDevRoot?.() || '';
    settingsOpen = false;
    if (inBookshelfSpace() && devRoot && window.App?.openBookshelfLibrary) {
      await App.openBookshelfLibrary(devRoot);
      return;
    }
    Reader.setLibraryRoot('');
    if (App.root) await add();
    else refresh();
  }

  async function importBooks(files = null) {
    const info = Reader.workspaceInfo();
    if (!info.root) {
      const folder = await myIDE.fs?.openFolder?.();
      if (!folder) return;
      if (window.App?.openBookshelfLibrary && inBookshelfSpace()) {
        await App.openBookshelfLibrary(folder);
      } else {
        Reader.setLibraryRoot(folder);
      }
    }
    const list = Array.isArray(files) && files.length ? files : [null];
    let okCount = 0;
    for (const file of list) {
      const res = await Reader.importBook(file);
      if (res?.cancelled) continue;
      if (res?.ok) okCount++;
    }
    if (okCount) {
      await add();
    }
  }

  async function add() {
    const info = Reader.workspaceInfo();
    const targetRoot = info.root;
    if (!targetRoot) {
      await pickLibraryFolder();
      return;
    }
    if (adding && scanningRoot === targetRoot) return;
    scanningRoot = targetRoot;
    adding = true;
    syncAdd();
    try {
      await Reader.retrySave();
      await Reader.ensureWorkspace(targetRoot, true, Reader.getScanOptions());
      if (Reader.workspaceInfo().root !== targetRoot) return;
      refresh();
      const latest = Reader.workspaceInfo();
      if (latest.warnings.length) {
        feedback('部分目录无法读取：' + latest.warnings.join('；'), true);
      } else if (latest.truncated) {
        feedback('书籍较多，已达单次扫描上限，可拆分为多个书库目录', false, false, { autoHideMs: 5000 });
      }
    } catch (error) {
      if (Reader.workspaceInfo().root === targetRoot) feedback(error.message, true);
    } finally {
      if (scanningRoot === targetRoot) {
        adding = false;
        scanningRoot = null;
        syncAdd();
      }
    }
  }

  function syncAdd() {
    if (!host) return;
    const hasRoot = !!Reader.workspaceInfo().root;
    for (const b of host.querySelectorAll('[data-shelf-add]')) {
      b.disabled = adding;
      b.classList.toggle('is-spinning', adding);
      const icon = b.querySelector('svg');
      if (icon) icon.innerHTML = icons[hasRoot ? 'refresh' : 'folder'];
      const label = b.querySelector('span');
      if (label) label.textContent = adding ? '扫描中…' : hasRoot ? '刷新' : '选择书库';
    }
  }

  async function openBook(id) {
    const book = Reader.library(true).find(b => b.id === id);
    if (!book) throw Error('书籍已移出书架，请刷新后重试');
    if (opening.has(id)) return { ok: false, error: '书籍正在打开' };
    opening.add(id);
    refresh();
    const root = Reader.workspaceInfo().root;
    try {
      const result = await Reader.open(book.path);
      if (result?.ok === false && Reader.workspaceInfo().root === root && Viewer.activeTab?.path === book.path && App.getTool() == null) {
        App.showTool('bookshelf');
        feedback('无法打开「' + book.title + '」：' + (result.error || '请检查文件是否仍在原位置') + '，书架记录已保留。', true);
      }
      return result;
    } finally {
      opening.delete(id);
      refresh();
    }
  }

  function removeBook(id) {
    const book = Reader.library(true).find(b => b.id === id);
    if (!book) throw Error('书籍已移出书架');
    if (opening.has(id)) throw Error('请等待这本书打开后再移出');
    removed = id;
    Reader.setListed(id, false);
    selectedIds.delete(id);
    feedback('已移出「' + book.title + '」，原文件与进度保留', false, true);
    return { ok: true, removed: id };
  }

  function restoreBook(id) {
    const book = Reader.library(true).find(b => b.id === id);
    if (!book) throw Error('找不到该书籍记录');
    Reader.setListed(id, true);
    selectedIds.delete(id);
    clearFeedback();
    return { ok: true, restored: id };
  }

  function togglePin(book) {
    Reader.updateBookMeta(book.id, { pinned: !book.pinned });
  }

  function toggleCompleted(book) {
    Reader.updateBookMeta(book.id, { completed: !book.completed });
  }

  async function promptCreateShelf(assignBookIds = null) {
    const name = window.Modal?.prompt
      ? await Modal.prompt('新建书单', '输入书单名称（如：在追、技术精读、漫画）', '')
      : window.prompt('输入书单名称：');
    const clean = String(name || '').trim();
    if (!clean) return;
    Reader.createShelf(clean);
    if (Array.isArray(assignBookIds) && assignBookIds.length) {
      Reader.setBatchShelf(assignBookIds, clean, true);
    } else {
      activeShelf = clean;
    }
    refresh();
  }

  function ensureCoverObserver() {
    if (coverObserver || typeof IntersectionObserver === 'undefined') return coverObserver;
    coverObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const el = entry.target;
        coverObserver.unobserve(el);
        const bookId = el.dataset.coverBook;
        if (!bookId || el.dataset.coverLoaded) continue;
        el.dataset.coverLoaded = '1';
        Reader.getBookCover(bookId).then(url => {
          if (!url || !el.isConnected) return;
          applyCoverImage(el, url, el.dataset.coverTitle || '');
        }).catch(() => {});
      }
    }, { root: host?.querySelector('.shelf-body'), rootMargin: '240px' });
    return coverObserver;
  }

  function applyCoverImage(coverEl, url, altText) {
    if (!url || coverEl.querySelector('img.shelf-cover-img')) return;
    const img = document.createElement('img');
    img.className = 'shelf-cover-img';
    img.alt = altText;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.onload = () => coverEl.classList.add('has-art');
    img.onerror = () => img.remove();
    img.src = url;
    coverEl.prepend(img);
  }

  function cover(book, size = 'card') {
    const el = document.createElement('div');
    el.className = 'shelf-cover' + (size === 'large' ? ' large' : size === 'mini' ? ' mini' : '');
    el.dataset.format = book.format;
    el.dataset.tone = hashTone(book);
    el.append(text('span', book.format, 'shelf-format'));
    if (book.pinned && size === 'card') {
      const pinBadge = document.createElement('span');
      pinBadge.className = 'shelf-pin-badge';
      pinBadge.title = '已置顶';
      pinBadge.innerHTML = svg('pin');
      el.append(pinBadge);
    }
    const mono = text('span', coverMonogram(book.title), 'shelf-cover-mono');
    mono.setAttribute('aria-hidden', 'true');
    el.append(mono);
    const sub = folderHint(book);
    if (sub && size === 'card') {
      const dir = text('span', sub.split('/').pop(), 'shelf-cover-dir');
      dir.title = sub;
      el.append(dir);
    }
    if (book.coverUrl) {
      applyCoverImage(el, book.coverUrl, book.title);
    } else if (book.kind === 'epub' || book.kind === 'comic') {
      el.dataset.coverBook = book.id;
      el.dataset.coverTitle = book.title;
      const obs = ensureCoverObserver();
      if (obs) obs.observe(el);
    }
    return el;
  }

  function openBookMenu(book, anchorEl, x = null, y = null) {
    closeContextMenu();
    const menu = document.createElement('div');
    menu.className = 'reader-context-menu shelf-ctx-menu';
    menu.setAttribute('role', 'menu');
    const addItem = (label, fn, cls = '') => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'ctx-item ' + cls;
      item.textContent = label;
      item.onclick = () => {
        closeContextMenu();
        Promise.resolve().then(fn).catch(err => feedback(err.message, true));
      };
      menu.append(item);
    };
    const isHidden = book.inShelf === false;
    addItem(book.updated ? '继续阅读' : '开始阅读', () => openBook(book.id));
    if (!isHidden) {
      addItem(book.pinned ? '取消置顶' : '置顶到书架前排', () => togglePin(book));
      addItem(book.completed ? '取消「已读完」标记' : '标记为已读完', () => toggleCompleted(book));
      const shelves = Reader.shelvesList();
      if (shelves.length) {
        const sep = document.createElement('div');
        sep.className = 'shelf-menu-sep';
        menu.append(sep);
        for (const s of shelves) {
          const inS = (book.shelves || []).includes(s);
          addItem((inS ? '✓ 移出书单：' : '+ 加入书单：') + s, () => {
            const next = inS ? book.shelves.filter(item => item !== s) : [...(book.shelves || []), s];
            Reader.updateBookMeta(book.id, { shelves: next });
          });
        }
      }
      addItem('+ 新建书单并加入…', () => promptCreateShelf([book.id]));
    }
    if (window.myIDE?.shell?.showInFolder) {
      const sep = document.createElement('div');
      sep.className = 'shelf-menu-sep';
      menu.append(sep);
      addItem('在文件夹中显示', () => myIDE.shell.showInFolder(book.path));
    }
    addItem(isHidden ? '恢复到书架' : '移出书架（保留原文件）', () => isHidden ? restoreBook(book.id) : removeBook(book.id), isHidden ? '' : 'danger');
    document.body.append(menu);
    const rect = anchorEl?.getBoundingClientRect?.();
    const px = x != null ? x : (rect ? rect.right - menu.offsetWidth : 100);
    const py = y != null ? y : (rect ? rect.bottom + 4 : 100);
    menu.style.left = Math.max(8, Math.min(window.innerWidth - menu.offsetWidth - 8, px)) + 'px';
    menu.style.top = Math.max(8, Math.min(window.innerHeight - menu.offsetHeight - 8, py)) + 'px';
    menuEl = menu;
  }

  function renderSettingsPopover() {
    const pop = host?.querySelector('.shelf-settings-pop');
    const cfgBtn = host?.querySelector('[data-shelf-settings]');
    if (cfgBtn) cfgBtn.setAttribute('aria-expanded', String(settingsOpen));
    if (!pop) return;
    pop.hidden = !settingsOpen;
    if (!settingsOpen) return;
    const info = Reader.workspaceInfo();
    const opts = Reader.getScanOptions();
    pop.replaceChildren();

    const head = document.createElement('div');
    head.className = 'shelf-pop-head';
    head.append(text('strong', '书库与扫描过滤'));
    const closeBtn = button('', () => { settingsOpen = false; renderSettingsPopover(); }, 'clear', 'shelf-icon-btn');
    closeBtn.setAttribute('aria-label', '关闭设置');
    head.append(closeBtn);
    pop.append(head);

    // 独立书库 / 跟随项目
    const libSec = document.createElement('div');
    libSec.className = 'shelf-pop-sec';
    libSec.append(text('div', info.root ? (info.followingProject ? '当前书库（跟随项目）' : '当前独立书库') : '尚未指定书库', 'shelf-pop-label'));
    const libPath = text('div', info.root || '未指定目录', 'shelf-pop-path');
    libPath.title = info.root || '';
    const libBtns = document.createElement('div');
    libBtns.className = 'shelf-pop-row';
    libBtns.append(button(inBookshelfSpace() ? '添加 / 切换书库…' : '指定独立书库…', pickLibraryFolder, 'folder', 'shelf-primary shelf-sm'));
    if (!info.followingProject && !inBookshelfSpace()) libBtns.append(button('切回跟随项目', useProjectLibrary, null, 'shelf-sm'));
    libSec.append(libPath, libBtns);
    pop.append(libSec);

    // 格式与杂项过滤
    const filtSec = document.createElement('div');
    filtSec.className = 'shelf-pop-sec';
    const makeCheck = (label, checked, onChange) => {
      const row = document.createElement('label');
      row.className = 'shelf-pop-check';
      const inp = document.createElement('input');
      inp.type = 'checkbox';
      inp.checked = !!checked;
      inp.onchange = () => { onChange(inp.checked); void add(); };
      row.append(inp, text('span', label));
      return row;
    };
    filtSec.append(
      makeCheck('自动过滤代码/临时 TXT（如 *.vue.txt、temp.txt）', opts.filterNoiseTxt, v => Reader.setScanOptions({ filterNoiseTxt: v })),
      makeCheck('包含 PDF 文档', opts.includePdf, v => Reader.setScanOptions({ includePdf: v })),
      makeCheck('包含 Markdown 长文档（沉浸阅读）', opts.includeMd, v => Reader.setScanOptions({ includeMd: v }))
    );

    const minRow = document.createElement('label');
    minRow.className = 'shelf-pop-field';
    minRow.append(text('span', '忽略过小的 TXT'));
    const minSel = document.createElement('select');
    for (const [val, lbl] of [[0, '不限'], [2048, '2 KB'], [10240, '10 KB'], [51200, '50 KB']]) {
      const o = document.createElement('option');
      o.value = String(val);
      o.textContent = lbl;
      if (Number(opts.minTxtBytes || 0) === val) o.selected = true;
      minSel.append(o);
    }
    minSel.onchange = () => { Reader.setScanOptions({ minTxtBytes: Number(minSel.value) || 0 }); void add(); };
    minRow.append(minSel);
    filtSec.append(minRow);

    const ignRow = document.createElement('label');
    ignRow.className = 'shelf-pop-field';
    ignRow.append(text('span', '忽略子目录'));
    const ignInput = document.createElement('input');
    ignInput.type = 'text';
    ignInput.value = String(opts.ignoreDirs || '');
    ignInput.placeholder = 'temp, tmp, archive';
    ignInput.onchange = () => { Reader.setScanOptions({ ignoreDirs: ignInput.value }); void add(); };
    ignRow.append(ignInput);
    filtSec.append(ignRow);
    pop.append(filtSec);

    if (info.directory) {
      const meta = text('div', '索引位置：' + info.directory, 'shelf-pop-meta');
      meta.title = info.directory;
      pop.append(meta);
    }
  }

  function renderContinue(books) {
    const area = host.querySelector('.shelf-continue');
    area.replaceChildren();
    const recent = books.filter(b => b.updated > 0 && !b.completed).slice(0, 3);
    const list = recent.length ? recent : books.filter(b => b.updated > 0).slice(0, 3);
    area.hidden = !list.length || !!query || filter !== 'all' || statusFilter !== 'all' || !!activeShelf || batchMode;
    if (area.hidden) return;
    const head = document.createElement('div');
    head.className = 'shelf-section-head';
    head.append(text('span', '最近在读', 'shelf-eyebrow'));
    const rail = document.createElement('div');
    rail.className = 'shelf-continue-rail';
    for (const book of list) {
      const item = document.createElement('div');
      item.className = 'shelf-continue-item';
      item.onclick = e => {
        if (e.target.closest('button')) return;
        if (!opening.has(book.id)) void openBook(book.id).catch(err => feedback(err.message, true));
      };
      const body = document.createElement('div');
      body.className = 'shelf-continue-body';
      const titleEl = text('h2', book.title);
      titleEl.title = book.title;
      const pct = Math.round(progressRatio(book) * 100);
      const subRow = document.createElement('div');
      subRow.className = 'shelf-continue-sub';
      subRow.append(text('p', position(book) + (book.chapterTitle ? ' · ' + book.chapterTitle : ''), 'shelf-position'));
      if (book.completed || (book.total && book.updated)) {
        subRow.append(text('span', pct + '%', 'shelf-pct'));
      }
      body.append(titleEl, subRow, progress(book));
      const foot = document.createElement('div');
      foot.className = 'shelf-continue-foot';
      foot.append(text('span', timeLabel(book.updated), 'shelf-time'));
      const resume = button(opening.has(book.id) ? '打开中…' : '继续阅读', () => openBook(book.id), 'book', 'shelf-soft-accent shelf-sm');
      resume.disabled = opening.has(book.id);
      resume.dataset.shelfResume = book.id;
      foot.append(resume);
      body.append(foot);
      item.append(cover(book, 'large'), body);
      rail.append(item);
    }
    area.append(head, rail);
  }

  function renderShelvesBar(shelves) {
    const bar = host.querySelector('.shelf-custom-shelves');
    if (!bar) return;
    bar.replaceChildren();
    for (const s of shelves) {
      const chip = button(s, () => {
        activeShelf = activeShelf === s ? '' : s;
        refresh();
      }, null, 'shelf-chip');
      chip.setAttribute('aria-pressed', String(activeShelf === s));
      chip.title = '左键筛选书单，右键删除书单';
      chip.oncontextmenu = e => {
        e.preventDefault();
        closeContextMenu();
        const menu = document.createElement('div');
        menu.className = 'reader-context-menu shelf-ctx-menu';
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'ctx-item danger';
        del.textContent = `删除书单「${s}」（不删书籍）`;
        del.onclick = () => {
          closeContextMenu();
          if (activeShelf === s) activeShelf = '';
          Reader.deleteShelf(s);
          refresh();
        };
        menu.append(del);
        document.body.append(menu);
        menu.style.left = Math.max(8, Math.min(window.innerWidth - menu.offsetWidth - 8, e.clientX)) + 'px';
        menu.style.top = Math.max(8, Math.min(window.innerHeight - menu.offsetHeight - 8, e.clientY)) + 'px';
        menuEl = menu;
      };
      bar.append(chip);
    }
    const addShelfBtn = button('书单', () => promptCreateShelf(), 'plus', 'shelf-chip shelf-chip-add');
    addShelfBtn.title = '新建自定义书单';
    bar.append(addShelfBtn);
  }

  function renderBatchBar(shownBooks) {
    const bar = host.querySelector('.shelf-batch-bar');
    if (!bar) return;
    bar.hidden = !batchMode;
    if (!batchMode) return;
    bar.replaceChildren();
    const isHiddenView = statusFilter === 'hidden';
    bar.append(text('span', `已选 ${selectedIds.size} 本`, 'shelf-batch-count'));
    bar.append(button(selectedIds.size === shownBooks.length && shownBooks.length ? '取消全选' : '全选当前', () => {
      if (selectedIds.size === shownBooks.length && shownBooks.length) selectedIds.clear();
      else for (const b of shownBooks) selectedIds.add(b.id);
      refresh();
    }, null, 'shelf-sm shelf-ghost'));
    if (!isHiddenView) {
      bar.append(button('加入书单…', () => {
        if (!selectedIds.size) { feedback('请先勾选书籍', true); return; }
        const shelves = Reader.shelvesList();
        if (!shelves.length) return promptCreateShelf([...selectedIds]);
        const target = host.querySelector('.shelf-batch-bar');
        closeContextMenu();
        const menu = document.createElement('div');
        menu.className = 'reader-context-menu shelf-ctx-menu';
        for (const s of shelves) {
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'ctx-item';
          item.textContent = '加入书单：' + s;
          item.onclick = () => {
            closeContextMenu();
            Reader.setBatchShelf([...selectedIds], s, true);
            refresh();
          };
          menu.append(item);
        }
        const createItem = document.createElement('button');
        createItem.type = 'button';
        createItem.className = 'ctx-item';
        createItem.textContent = '+ 新建书单并加入…';
        createItem.onclick = () => { closeContextMenu(); void promptCreateShelf([...selectedIds]); };
        menu.append(createItem);
        document.body.append(menu);
        const r = target.getBoundingClientRect();
        menu.style.left = Math.max(8, r.left + 120) + 'px';
        menu.style.top = Math.min(window.innerHeight - menu.offsetHeight - 8, r.bottom + 4) + 'px';
        menuEl = menu;
      }, null, 'shelf-sm shelf-ghost'));
    }
    const actBtn = button(isHiddenView ? '批量恢复' : '批量移出', () => {
      if (!selectedIds.size) { feedback('请先勾选书籍', true); return; }
      const ids = [...selectedIds];
      const n = Reader.setBatchListed(ids, isHiddenView);
      selectedIds.clear();
      if (!isHiddenView) {
        removed = ids;
        feedback(`已移出 ${n} 本书，原文件与进度保留`, false, true);
      } else {
        clearFeedback();
      }
      refresh();
    }, isHiddenView ? 'restore' : 'remove', 'shelf-sm ' + (isHiddenView ? 'shelf-primary' : 'shelf-danger'));
    bar.append(actBtn);
    bar.append(button('完成', () => { batchMode = false; selectedIds.clear(); refresh(); }, null, 'shelf-sm shelf-ghost shelf-batch-done'));
  }

  function bookBadges(book) {
    const wrap = document.createElement('div');
    wrap.className = 'shelf-badges';
    if (book.completed) wrap.append(text('span', '已读完', 'shelf-badge shelf-badge-done'));
    if (book.noteCount > 0) wrap.append(text('span', `笔记 ${book.noteCount}`, 'shelf-badge shelf-badge-note'));
    else if (book.bookmarkCount > 0) wrap.append(text('span', `书签 ${book.bookmarkCount}`, 'shelf-badge'));
    for (const s of (book.shelves || []).slice(0, 2)) {
      wrap.append(text('span', s, 'shelf-badge shelf-badge-tag'));
    }
    return wrap;
  }

  function matchesType(book) {
    if (filter === 'all') return true;
    if (filter === 'comic') return book.kind === 'comic';
    if (filter === 'pdf') return book.kind === 'pdf';
    if (filter === 'doc') return book.kind === 'markdown';
    return book.kind === 'text' || book.kind === 'epub';
  }

  function matchesStatus(book) {
    if (statusFilter === 'hidden') return book.inShelf === false && book.present !== false;
    if (book.inShelf === false || book.present === false) return false;
    if (statusFilter === 'reading') return book.updated > 0 && !book.completed;
    if (statusFilter === 'unread') return !book.updated && !book.completed;
    if (statusFilter === 'completed') return book.completed === true;
    if (statusFilter === 'pinned') return book.pinned === true;
    return true;
  }

  function refresh() {
    if (!visible()) return;
    closeContextMenu();
    if (coverObserver) { coverObserver.disconnect(); coverObserver = null; }
    const info = Reader.workspaceInfo();
    const isSpace = inBookshelfSpace();

    // 独立书架空间内顶栏已有「返回开发」，页内隐藏重复按钮（减法测试）
    const backBtn = host.querySelector('[data-shelf-back]');
    if (backBtn) backBtn.hidden = isSpace;

    const modeEl = host.querySelector('.shelf-mode-pill');
    if (modeEl) {
      const modeTag = info.root ? (info.followingProject ? '跟随项目' : '独立书库') : '未选书库';
      modeEl.textContent = modeTag;
      modeEl.className = 'shelf-mode-pill' + (info.root && !info.followingProject ? ' is-dedicated' : '');
      modeEl.title = info.root ? '当前书库：' + info.root : '尚未选择书库目录';
    }

    const allWithRemoved = Reader.library(true);
    const activeBooks = allWithRemoved.filter(b => b.inShelf !== false && b.present !== false);
    const hiddenCount = allWithRemoved.filter(b => b.inShelf === false && b.present !== false).length;
    const shelves = Reader.shelvesList();
    if (activeShelf && !shelves.includes(activeShelf)) activeShelf = '';

    renderContinue(activeBooks);
    renderShelvesBar(shelves);
    renderSettingsPopover();

    const statusSel = host.querySelector('[data-shelf-status]');
    if (statusSel) {
      const hiddenOpt = statusSel.querySelector('option[value="hidden"]');
      if (hiddenOpt) hiddenOpt.textContent = hiddenCount ? `已移出 (${hiddenCount})` : '已移出';
      statusSel.value = statusFilter;
    }
    const clearSearchBtn = host.querySelector('.shelf-search-clear');
    if (clearSearchBtn) clearSearchBtn.hidden = !query;

    const needle = query.trim().toLocaleLowerCase();
    const selected = allWithRemoved.filter(b => {
      if (!matchesStatus(b)) return false;
      if (statusFilter !== 'hidden' && !matchesType(b)) return false;
      if (activeShelf && !(b.shelves || []).includes(activeShelf)) return false;
      if (needle) {
        const hay = (b.title + ' ' + (b.relativePath || b.path) + ' ' + (b.shelves || []).join(' ')).toLocaleLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });

    selected.sort((a, b) => {
      const pinDiff = Number(b.pinned) - Number(a.pinned);
      if (pinDiff) return pinDiff;
      if (sort === 'title') return a.title.localeCompare(b.title, 'zh-CN', { numeric: true });
      if (sort === 'added') return (b.addedAt || 0) - (a.addedAt || 0) || a.title.localeCompare(b.title, 'zh-CN');
      if (sort === 'progress') return progressRatio(b) - progressRatio(a) || (b.updated || 0) - (a.updated || 0);
      return (b.updated || 0) - (a.updated || 0) || (b.addedAt || 0) - (a.addedAt || 0) || a.id.localeCompare(b.id);
    });

    const filteredInfo = info.filteredCount ? ` · 已过滤 ${info.filteredCount} 个杂项` : '';
    const countEl = host.querySelector('.shelf-count');
    countEl.textContent = activeBooks.length + ' 本' + filteredInfo;
    if (info.root) countEl.title = info.root;

    const resultsEl = host.querySelector('.shelf-results');
    const isFiltering = !!(needle || filter !== 'all' || statusFilter !== 'all' || activeShelf);
    resultsEl.textContent = statusFilter === 'hidden'
      ? `已移出 · ${selected.length} 本`
      : isFiltering
        ? `匹配 ${selected.length} 本` + (activeShelf ? ` · ${activeShelf}` : '')
        : '全部书籍';
    resultsEl.hidden = !selected.length && !isFiltering;

    for (const b of host.querySelectorAll('[data-shelf-filter]')) {
      b.setAttribute('aria-pressed', String(b.dataset.shelfFilter === filter));
    }
    for (const b of host.querySelectorAll('[data-shelf-view]')) {
      b.setAttribute('aria-pressed', String(b.dataset.shelfView === viewMode));
    }
    const batchBtn = host.querySelector('[data-shelf-batch]');
    if (batchBtn) batchBtn.setAttribute('aria-pressed', String(batchMode));
    renderBatchBar(selected);

    const grid = host.querySelector('.shelf-grid');
    grid.className = 'shelf-grid' + (viewMode === 'list' ? ' is-list' : '');
    grid.replaceChildren();

    if (!selected.length) {
      const empty = document.createElement('div');
      empty.className = 'shelf-empty';
      const mark = document.createElement('span');
      mark.className = 'shelf-empty-icon';
      mark.innerHTML = svg('book');
      const isHidden = statusFilter === 'hidden';
      empty.append(
        mark,
        text('h2', isHidden ? '没有已移出的书籍' : activeBooks.length ? '没有找到匹配的书籍' : info.root ? '当前书库还没有书籍' : '选择一个书库目录开始阅读'),
        text('p', isHidden
          ? '从书架移出的书籍会出现在这里，可随时恢复。'
          : activeBooks.length
            ? '试试清除搜索词或调整格式、状态与书单筛选。'
            : info.root
              ? '支持将 TXT、EPUB、CBZ、PDF、MD 放入书库，或直接拖入窗口导入。'
              : '独立书库与代码项目完全隔离，可在顶栏自由添加和切换多个书库目录。')
      );
      const btns = document.createElement('div');
      btns.className = 'shelf-empty-acts';
      if (!activeBooks.length && !isHidden) {
        const primary = button(info.root ? '导入书籍' : '选择书库目录', info.root ? () => importBooks() : pickLibraryFolder, info.root ? 'import' : 'folder', 'shelf-primary');
        if (!info.root) primary.dataset.shelfAdd = '';
        btns.append(primary);
        if (info.root) {
          const refBtn = button('重新扫描', add, 'refresh', 'shelf-ghost');
          refBtn.dataset.shelfAdd = '';
          btns.append(refBtn);
        } else {
          const fallbackRoot = App.root || window.App?.getLastDevRoot?.();
          if (fallbackRoot) {
            btns.append(button('使用当前项目目录', useProjectLibrary, null, 'shelf-ghost'));
          }
        }
      } else if (isFiltering && !isHidden) {
        btns.append(button('清除筛选条件', () => {
          query = '';
          if (search) search.value = '';
          filter = 'all';
          statusFilter = 'all';
          activeShelf = '';
          refresh();
        }, null, 'shelf-ghost'));
      }
      if (btns.childElementCount) empty.append(btns);
      grid.append(empty);
      syncAdd();
      return;
    }

    for (const book of selected) {
      const isHidden = book.inShelf === false;
      const isPicked = selectedIds.has(book.id);
      if (viewMode === 'list') {
        const row = document.createElement('article');
        row.className = 'shelf-list-row' + (isPicked ? ' is-selected' : '') + (book.pinned ? ' is-pinned' : '');
        row.dataset.book = book.id;
        row.oncontextmenu = e => { e.preventDefault(); openBookMenu(book, row, e.clientX, e.clientY); };

        if (batchMode) {
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.className = 'shelf-check';
          cb.checked = isPicked;
          cb.setAttribute('aria-label', '选择 ' + book.title);
          cb.onchange = () => { if (cb.checked) selectedIds.add(book.id); else selectedIds.delete(book.id); refresh(); };
          row.append(cb);
        }

        const openBtn = button('', () => {
          if (batchMode) {
            if (selectedIds.has(book.id)) selectedIds.delete(book.id); else selectedIds.add(book.id);
            refresh();
            return;
          }
          return openBook(book.id);
        }, null, 'shelf-list-open');
        openBtn.disabled = opening.has(book.id);
        openBtn.title = book.title + '\n' + (book.relativePath || book.path);
        openBtn.append(cover(book, 'mini'));

        const mainCol = document.createElement('div');
        mainCol.className = 'shelf-list-main';
        const titleRow = document.createElement('div');
        titleRow.className = 'shelf-list-title-row';
        if (book.pinned) {
          const pIc = document.createElement('span');
          pIc.className = 'shelf-pin-inline';
          pIc.innerHTML = svg('pin');
          titleRow.append(pIc);
        }
        titleRow.append(text('h3', book.title), text('span', book.format, 'shelf-fmt-pill'));
        const dir = folderHint(book);
        const sizeStr = formatSize(book.fileSize);
        const metaParts = [dir, sizeStr, book.updated ? position(book) : '尚未阅读'].filter(Boolean);
        mainCol.append(titleRow, text('p', metaParts.join(' · '), 'shelf-position'));
        const badges = bookBadges(book);
        if (badges.childElementCount) mainCol.append(badges);
        openBtn.append(mainCol);

        const progCol = document.createElement('div');
        progCol.className = 'shelf-list-prog';
        const pct = Math.round(progressRatio(book) * 100);
        progCol.append(progress(book), text('span', book.updated || book.completed ? pct + '%' : '未读', 'shelf-pct'));
        openBtn.append(progCol, text('span', book.updated ? timeLabel(book.updated) : timeLabel(book.addedAt), 'shelf-time'));
        row.append(openBtn);

        const rowActs = document.createElement('div');
        rowActs.className = 'shelf-list-acts';
        if (isHidden) {
          rowActs.append(button('恢复', () => restoreBook(book.id), 'restore', 'shelf-sm shelf-primary'));
        } else {
          const pinBtn = button('', () => togglePin(book), 'pin', 'shelf-icon-btn' + (book.pinned ? ' is-active' : ''));
          pinBtn.title = book.pinned ? '取消置顶' : '置顶';
          pinBtn.setAttribute('aria-label', book.pinned ? '取消置顶' : '置顶');
          const moreBtn = button('', e => { e.stopPropagation(); openBookMenu(book, moreBtn); }, 'more', 'shelf-icon-btn');
          moreBtn.title = '更多操作';
          moreBtn.setAttribute('aria-label', '更多操作');
          rowActs.append(pinBtn, moreBtn);
        }
        row.append(rowActs);
        grid.append(row);
        continue;
      }

      // Grid card view
      const card = document.createElement('article');
      card.className = 'shelf-card' + (isPicked ? ' is-selected' : '') + (book.pinned ? ' is-pinned' : '');
      card.dataset.book = book.id;
      card.oncontextmenu = e => { e.preventDefault(); openBookMenu(book, card, e.clientX, e.clientY); };

      if (batchMode) {
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'shelf-check shelf-card-check';
        cb.checked = isPicked;
        cb.setAttribute('aria-label', '选择 ' + book.title);
        cb.onchange = () => { if (cb.checked) selectedIds.add(book.id); else selectedIds.delete(book.id); refresh(); };
        card.append(cb);
      }

      const read = button('', () => {
        if (batchMode) {
          if (selectedIds.has(book.id)) selectedIds.delete(book.id); else selectedIds.add(book.id);
          refresh();
          return;
        }
        return openBook(book.id);
      }, null, 'shelf-open');
      read.append(cover(book, 'card'));
      read.disabled = opening.has(book.id);
      read.setAttribute('aria-label', (book.updated ? '继续阅读：' : '开始阅读：') + book.title);
      read.title = book.title + '\n' + (book.relativePath || book.path);
      const title = text('h3', book.title);
      title.title = book.title;
      read.append(title, text('p', book.updated || book.completed ? position(book) : '尚未阅读', 'shelf-position'), progress(book));
      const badges = bookBadges(book);
      if (badges.childElementCount) read.append(badges);
      card.append(read);

      const foot = document.createElement('div');
      foot.className = 'shelf-card-foot';
      foot.append(text('span', book.updated ? timeLabel(book.updated) : timeLabel(book.addedAt), 'shelf-time'));
      const footActs = document.createElement('div');
      footActs.className = 'shelf-card-acts';
      if (isHidden) {
        const restBtn = button('恢复', () => restoreBook(book.id), 'restore', 'shelf-sm shelf-primary');
        footActs.append(restBtn);
      } else {
        const moreBtn = button('', e => { e.stopPropagation(); openBookMenu(book, moreBtn); }, 'more', 'shelf-remove');
        moreBtn.title = '更多操作（置顶、书单、定位）';
        moreBtn.setAttribute('aria-label', '更多操作：' + book.title);
        const remove = button('', () => removeBook(book.id), 'remove', 'shelf-remove shelf-remove-danger');
        remove.title = '移出书架（保留原文件）';
        remove.setAttribute('aria-label', '移出书架：' + book.title);
        remove.disabled = opening.has(book.id);
        footActs.append(moreBtn, remove);
      }
      foot.append(footActs);
      card.append(foot);
      grid.append(card);
    }
    syncAdd();
  }

  function init() {
    if (host) return;
    host = document.createElement('section');
    host.id = 'bookshelf-main';
    host.className = 'hidden';
    host.setAttribute('aria-label', '书架');
    host.innerHTML =
      '<div class="shelf-shell">' +
        '<header class="shelf-header">' +
          '<div class="shelf-heading"><h1>书架</h1><span class="shelf-mode-pill"></span><span class="shelf-count"></span></div>' +
          '<div class="shelf-actions"></div>' +
          '<div class="shelf-settings-pop" hidden></div>' +
        '</header>' +
        '<div class="shelf-body">' +
          '<section class="shelf-continue" aria-label="继续阅读"></section>' +
          '<div class="shelf-controls">' +
            '<div class="shelf-toolbar">' +
              '<div class="shelf-filters" role="group" aria-label="书籍分类"></div>' +
              '<label class="shelf-search"></label>' +
              '<div class="shelf-toolbar-right">' +
                '<select class="shelf-select" data-shelf-status aria-label="阅读状态">' +
                  '<option value="all">全部状态</option>' +
                  '<option value="reading">在读</option>' +
                  '<option value="unread">未读</option>' +
                  '<option value="completed">已读完</option>' +
                  '<option value="pinned">已置顶</option>' +
                  '<option value="hidden">已移出</option>' +
                '</select>' +
                '<select class="shelf-select" data-shelf-sort aria-label="书架排序">' +
                  '<option value="recent">最近阅读</option>' +
                  '<option value="added">最近添加</option>' +
                  '<option value="progress">阅读进度</option>' +
                  '<option value="title">按书名</option>' +
                '</select>' +
                '<div class="shelf-view-switch" role="group" aria-label="视图模式"></div>' +
              '</div>' +
            '</div>' +
            '<div class="shelf-custom-shelves" aria-label="自定义书单"></div>' +
          '</div>' +
          '<div class="shelf-batch-bar" hidden></div>' +
          '<p class="shelf-results"></p>' +
          '<div class="shelf-grid"></div>' +
        '</div>' +
      '</div>' +
      '<div class="shelf-feedback" role="status" aria-live="polite"></div>';

    const actions = host.querySelector('.shelf-actions');
    const backBtn = button('返回工作区', () => { App.backToEditor(); if (origin?.isConnected) origin.focus(); }, 'back', 'shelf-ghost');
    backBtn.dataset.shelfBack = '';
    actions.append(backBtn);
    actions.append(button('导入书籍', () => importBooks(), 'import', 'shelf-ghost'));
    const cfgBtn = button('', e => {
      e.stopPropagation();
      settingsOpen = !settingsOpen;
      renderSettingsPopover();
    }, 'sliders', 'shelf-icon-btn');
    cfgBtn.dataset.shelfSettings = '';
    cfgBtn.title = '书库与扫描过滤设置';
    cfgBtn.setAttribute('aria-label', '书库与扫描过滤设置');
    cfgBtn.setAttribute('aria-expanded', 'false');
    actions.append(cfgBtn);
    const addButton = button('刷新', add, 'refresh', 'shelf-soft-accent');
    addButton.dataset.shelfAdd = '';
    addButton.title = '重新扫描当前书库 (Ctrl+R)';
    actions.append(addButton);

    for (const [id, label] of [['all', '全部'], ['novel', '小说'], ['comic', '漫画'], ['pdf', 'PDF'], ['doc', '文档']]) {
      const b = button(label, () => { filter = id; if (statusFilter === 'hidden') statusFilter = 'all'; refresh(); }, null, 'shelf-seg-btn');
      b.dataset.shelfFilter = id;
      host.querySelector('.shelf-filters').append(b);
    }

    const searchBox = host.querySelector('.shelf-search');
    searchBox.innerHTML = svg('search');
    search = document.createElement('input');
    search.type = 'search';
    search.placeholder = '搜索书名、目录或书单 (/)';
    search.setAttribute('aria-label', '搜索书架');
    const clearBtn = button('', () => { search.value = query = ''; refresh(); search.focus(); }, 'clear', 'shelf-search-clear');
    clearBtn.setAttribute('aria-label', '清除搜索');
    clearBtn.hidden = true;
    searchBox.append(search, clearBtn);
    search.oninput = () => { query = search.value; refresh(); };
    search.onkeydown = e => {
      if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); search.value = query = ''; refresh(); }
    };

    host.querySelector('[data-shelf-status]').onchange = e => { statusFilter = e.target.value; selectedIds.clear(); refresh(); };
    host.querySelector('[data-shelf-sort]').onchange = e => { sort = e.target.value; refresh(); };

    const viewSwitch = host.querySelector('.shelf-view-switch');
    for (const [mode, ic, title] of [['grid', 'grid', '封面网格视图'], ['list', 'list', '紧凑列表视图']]) {
      const b = button('', () => {
        viewMode = mode;
        try { localStorage.setItem(VIEW_KEY, mode); } catch {}
        refresh();
      }, ic, 'shelf-icon-btn');
      b.dataset.shelfView = mode;
      b.title = title;
      b.setAttribute('aria-label', title);
      viewSwitch.append(b);
    }
    const batchBtn = button('批量', () => {
      batchMode = !batchMode;
      selectedIds.clear();
      refresh();
    }, 'check', 'shelf-sm shelf-ghost');
    batchBtn.dataset.shelfBatch = '';
    batchBtn.title = '批量管理（移出、恢复、加入书单）';
    viewSwitch.append(batchBtn);

    // 键盘优先：/ 快速聚焦搜索，Esc 逐层收起菜单/设置/批量态
    host.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229) return;
      const inInput = e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName);
      if (e.key === '/' && !inInput && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        search?.focus();
        search?.select?.();
        return;
      }
      if (e.key === 'Escape') {
        if (menuEl) { e.preventDefault(); closeContextMenu(); return; }
        if (settingsOpen) { e.preventDefault(); settingsOpen = false; renderSettingsPopover(); host.querySelector('[data-shelf-settings]')?.focus(); return; }
        if (batchMode) { e.preventDefault(); batchMode = false; selectedIds.clear(); refresh(); return; }
      }
    });

    // 拖入本地书籍直接导入
    host.addEventListener('dragover', e => {
      if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); host.classList.add('is-drop'); }
    });
    host.addEventListener('dragleave', e => {
      if (!host.contains(e.relatedTarget)) host.classList.remove('is-drop');
    });
    host.addEventListener('drop', e => {
      host.classList.remove('is-drop');
      const files = [...(e.dataTransfer?.files || [])]
        .map(f => window.myIDE?.getPathForFile?.(f) || f.path || '')
        .filter(p => /\.(txt|epub|cbz|pdf|md|markdown)$/i.test(p));
      if (!files.length) return;
      e.preventDefault();
      void importBooks(files).catch(err => feedback(err.message, true));
    });

    document.addEventListener('pointerdown', e => {
      if (menuEl && !menuEl.contains(e.target)) closeContextMenu();
      const pop = host?.querySelector('.shelf-settings-pop');
      if (settingsOpen && pop && !pop.contains(e.target) && !e.target.closest('[data-shelf-settings]')) {
        settingsOpen = false;
        renderSettingsPopover();
      }
    }, true);

    document.getElementById('content').append(host);
  }

  function show() {
    Reader.flush();
    init();
    origin = document.activeElement;
    for (const id of ['editor-panes', 'viewer', 'tabbar', 'empty-state']) {
      const el = document.getElementById(id);
      if (el) { inert.set(el, el.inert); el.inert = true; }
    }
    host.classList.remove('hidden');
    refresh();
    if (Reader.workspaceInfo().root) add().catch(error => feedback(error.message, true));
  }

  function hide() {
    closeContextMenu();
    clearFeedback();
    settingsOpen = false;
    if (coverObserver) { coverObserver.disconnect(); coverObserver = null; }
    host?.classList.add('hidden');
    for (const [el, value] of inert) el.inert = value;
    inert.clear();
  }

  async function onLibraryChanged() {
    removed = null;
    selectedIds.clear();
    activeShelf = '';
    clearFeedback();
    if (!visible()) return;
    refresh();
    if (Reader.workspaceInfo().root) await add();
  }

  function projectChanged() {
    // 若已绑定独立书库或处于独立书架空间，切换代码项目不影响书架内容
    if (Reader.getCustomLibraryRoot() || inBookshelfSpace()) return;
    removed = null;
    selectedIds.clear();
    refresh();
    if (visible() && Reader.workspaceInfo().root) add();
  }

  return {
    show, hide, refresh, projectChanged, onLibraryChanged, rescan: add,
    openBook, removeBook, restoreBook, importBooks,
    get visible() { return visible(); },
  };
})();
