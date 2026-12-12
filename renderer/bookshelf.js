// 书架空间：左侧专属导航（智能视图/书单拖拽/真实目录树/统计脚栏）、系列合集自动折叠、元数据与封面编辑、跨书笔记中心。
// 遵循 docs/UI设计规范.md：极简克制（Calm UI）、明度分层无重框、常规成功静默、移出轻撤销、键盘优先。
window.Bookshelf = (() => {
  const VIEW_KEY = 'myide-bookshelf-view';
  const SERIES_KEY = 'myide-bookshelf-series-collapse';
  const COVER_TONES = ['teal', 'indigo', 'sage', 'terra', 'plum', 'amber'];
  const TONE_LABELS = { teal: '青碧', indigo: '靛蓝', sage: '青苔', terra: '陶红', plum: '梅紫', amber: '琥珀' };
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
    stack: '<rect x="2.5" y="4.5" width="8.5" height="9" rx="1.2"/><path d="M5 2.5h7.5a1 1 0 0 1 1 1V12"/>',
    note: '<path d="M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z"/><path d="M5.5 6h5M5.5 8.5h5M5.5 11h3"/>',
    clock: '<circle cx="8" cy="8" r="5.5"/><path d="M8 4.8V8l2.2 1.4"/>',
    shelf: '<path d="M3 3h2.8v10H3zM6.6 3h2.8v10H6.6zM10.4 3.4l2.7-.6 1.2 9.8-2.7.5z"/>',
    chevronDown: '<path d="M4.5 6l3.5 3.5L11.5 6"/>',
    chevronRight: '<path d="M6 4.5L9.5 8 6 11.5"/>',
    exportMd: '<path d="M8 10V2.8M5 5.6L8 2.6l3 3M2.8 11.5v1.8h10.4v-1.8"/>',
    copy: '<rect x="5" y="5" width="8" height="8" rx="1.4"/><path d="M10 5V3H3v7h2"/>',
  };
  const svg = name => '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">' + (icons[name] || '') + '</svg>';

  let host, query = '', filter = 'all', smartView = 'all', activeShelf = '', activeDir = '', activeSeries = '', sort = 'recent';
  let viewMode = 'grid';
  let seriesCollapse = true;
  try {
    const savedView = localStorage.getItem(VIEW_KEY);
    if (savedView === 'list' || savedView === 'grid') viewMode = savedView;
    const savedSeries = localStorage.getItem(SERIES_KEY);
    if (savedSeries === '0') seriesCollapse = false;
  } catch {}
  let adding = false, scanningRoot = null, removed = null, origin = null, search = null;
  let batchMode = false, settingsOpen = false, menuEl = null, feedbackTimer = null;
  let coverObserver = null;
  let draggingBookIds = [];
  let notesState = { root: null, loading: false, error: '', items: [], query: '', bookId: 'all' };
  const collapsedDirs = new Set();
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

  // 纯函数：识别常见卷号/话数后缀并提取公共系列名
  function extractSeriesName(title) {
    let raw = String(title || '').trim();
    if (!raw) return null;
    const patterns = [
      /[\s._\-:：·]*第\s*[0-9０-９一二两三四五六七八九十百千万]+\s*[卷话回册集期篇部](?:\s*[上中下全])?$/,
      /[\s._\-:：·]*(?:vol\.?|volume|ch\.?|chapter|ep\.?|episode|part|book)\s*[0-9]+$/i,
      /[\s._\-:：·]+v[0-9]{1,4}(?:\.[0-9]+)?$/i,
      /[\s._\-:：·]*[（(\[【]\s*(?:第\s*)?[0-9０-９]+\s*(?:[卷话回册集])?\s*[）)\]】]$/,
      /[\s._\-:：·]+#\s*[0-9]{1,4}$/,
      /[\s._\-:：·]+(?:0\d{1,2}|\d{1,2})$/,
    ];
    let matched = false;
    for (let pass = 0; pass < 2; pass++) {
      let changed = false;
      for (const re of patterns) {
        if (re.test(raw)) {
          const next = raw.replace(re, '').replace(/[\s._\-:：·]+$/, '').trim();
          if (next && next.length >= 1) {
            raw = next;
            matched = true;
            changed = true;
            break;
          }
        }
      }
      if (!changed) break;
    }
    return matched && raw ? raw : null;
  }

  function hashTone(book) {
    if (book.customCoverTone && COVER_TONES.includes(book.customCoverTone)) return book.customCoverTone;
    if (book.format === 'EPUB') return 'plum';
    if (book.format === 'CBZ' || book.format === 'ZIP') return 'amber';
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
    if (book.kind === 'pdf') {
      if (book.completed) return '已读完';
      if (book.total) return '第 ' + (book.index + 1) + ' / ' + book.total + ' 页';
      return book.updated ? '第 ' + (book.index + 1) + ' 页' : '尚未阅读';
    }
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

  function feedback(message, error = false, undo = false, { autoHideMs = 0, copyText = '' } = {}) {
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
    if (!message && !undo && !copyText) {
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
    if (copyText) {
      box.append(button('复制 Markdown', async () => {
        if (window.myIDE?.clip?.copy) await window.myIDE.clip.copy(copyText);
        else if (window.MI?.copyText) await window.MI.copyText(copyText);
        clearFeedback();
      }, 'copy', 'shelf-sm shelf-primary'));
    }
    const dismiss = button('', clearFeedback, 'clear', 'shelf-icon-btn shelf-feedback-close');
    dismiss.setAttribute('aria-label', '关闭提示');
    box.append(dismiss);
    box.classList.add('is-visible');
    const delay = autoHideMs || (undo || copyText ? 6500 : 0);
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
      if (window.myIDE?.reader?.notesAll) {
        Reader.getAllNotes?.(true).then(res => {
          if (res?.ok && Reader.workspaceInfo().root === targetRoot) {
            notesState.root = targetRoot;
            notesState.items = res.items || [];
            renderSidebar();
          }
        }).catch(() => {});
      }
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

  async function openBook(id, opts = null) {
    const book = Reader.library(true).find(b => b.id === id);
    if (!book) throw Error('书籍已移出书架，请刷新后重试');
    if (opening.has(id)) return { ok: false, error: '书籍正在打开' };
    opening.add(id);
    refresh();
    const root = Reader.workspaceInfo().root;
    try {
      const result = await Reader.open(book.path, opts || undefined);
      const activeTab = window.ReadingSpace?.isActive?.() ? window.ReadingSpace.activeTab() : window.Viewer?.activeTab;
      if (result?.ok === false && Reader.workspaceInfo().root === root && activeTab?.path === book.path && App.getTool() == null) {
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
      smartView = 'all';
      activeShelf = clean;
      activeSeries = '';
    }
    refresh();
  }

  async function promptRenameShelf(oldName) {
    const next = window.Modal?.prompt
      ? await Modal.prompt('重命名书单', '输入新的书单名称', oldName)
      : window.prompt('重命名书单：', oldName);
    const clean = String(next || '').trim();
    if (!clean || clean === oldName) return;
    Reader.renameShelf(oldName, clean);
    if (activeShelf === oldName) activeShelf = clean;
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
        const coverKind = el.dataset.coverKind || '';
        const coverPath = el.dataset.coverPath || '';
        if (!bookId || el.dataset.coverLoaded) continue;
        el.dataset.coverLoaded = '1';
        const loadTask = coverKind === 'pdf'
          ? Reader.getBookCover(bookId).then(url => url || window.ReaderPlus?.getPdfCoverThumb?.(coverPath) || null)
          : Reader.getBookCover(bookId);
        loadTask.then(url => {
          if (!url || !el.isConnected) return;
          applyCoverImage(el, url, el.dataset.coverTitle || '');
        }).catch(() => {});
      }
    }, { root: host?.querySelector('.shelf-body'), rootMargin: '240px' });
    return coverObserver;
  }

  function applyCoverImage(coverEl, url, altText, bustCache = false) {
    if (!url) return;
    const oldImg = coverEl.querySelector('img.shelf-cover-img');
    if (oldImg) {
      if (!bustCache) return;
      oldImg.remove();
      coverEl.classList.remove('has-art');
    }
    const img = document.createElement('img');
    img.className = 'shelf-cover-img';
    img.alt = altText;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.onload = () => coverEl.classList.add('has-art');
    img.onerror = () => img.remove();
    img.src = bustCache ? url + (url.includes('?') ? '&' : '?') + 'v=' + Date.now() : url;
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
    const sub = book.author || folderHint(book);
    if (sub && size === 'card') {
      const dir = text('span', book.author ? book.author : sub.split('/').pop(), 'shelf-cover-dir');
      dir.title = sub;
      el.append(dir);
    }
    const cachedPdfCover = book.kind === 'pdf' ? window.ReaderPlus?.getCachedPdfCover?.(book.path) : null;
    if (book.coverUrl || cachedPdfCover) {
      applyCoverImage(el, book.coverUrl || cachedPdfCover, book.title);
    } else if (book.kind === 'epub' || book.kind === 'comic' || book.kind === 'pdf') {
      el.dataset.coverBook = book.id;
      el.dataset.coverTitle = book.title;
      el.dataset.coverKind = book.kind;
      el.dataset.coverPath = book.path || '';
      const obs = ensureCoverObserver();
      if (obs) obs.observe(el);
    }
    return el;
  }

  function openMetaModal(book) {
    const current = Reader.library(true).find(b => b.id === book.id) || book;
    const box = document.createElement('div');
    box.className = 'shelf-meta-modal';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', '编辑元数据与封面');

    const head = document.createElement('div');
    head.className = 'shelf-meta-head';
    head.append(text('strong', '编辑元数据与封面'));
    const closeBtn = button('', () => close(), 'clear', 'shelf-icon-btn');
    closeBtn.setAttribute('aria-label', '关闭');
    head.append(closeBtn);
    box.append(head);

    const body = document.createElement('div');
    body.className = 'shelf-meta-body';

    const coverSec = document.createElement('div');
    coverSec.className = 'shelf-meta-cover-row';
    let previewTone = current.customCoverTone || '';
    let previewUrl = current.coverUrl || null;
    const previewWrap = document.createElement('div');
    previewWrap.className = 'shelf-meta-preview';
    const renderPreview = () => {
      previewWrap.replaceChildren(cover({ ...current, customCoverTone: previewTone, coverUrl: previewUrl }, 'large'));
    };
    renderPreview();

    const coverCtrl = document.createElement('div');
    coverCtrl.className = 'shelf-meta-cover-ctrl';
    const coverBtns = document.createElement('div');
    coverBtns.className = 'shelf-meta-cover-btns';
    const pickCoverBtn = button('选择本地图片封面…', async () => {
      const picked = await window.myIDE?.fs?.pickImage?.();
      if (!picked) return;
      const res = await Reader.setBookCover(current.id, picked);
      previewUrl = res?.coverUrl || null;
      renderPreview();
      const covEl = previewWrap.querySelector('.shelf-cover');
      if (covEl && previewUrl) applyCoverImage(covEl, previewUrl, current.title, true);
    }, 'import', 'shelf-sm shelf-soft-accent');
    const clearCoverBtn = button('恢复默认封面', async () => {
      await Reader.setBookCover(current.id, null);
      previewUrl = null;
      renderPreview();
    }, null, 'shelf-sm shelf-ghost');
    coverBtns.append(pickCoverBtn, clearCoverBtn);

    const toneRow = document.createElement('div');
    toneRow.className = 'shelf-meta-tones';
    toneRow.append(text('span', '默认色调', 'shelf-meta-tone-lbl'));
    for (const tone of COVER_TONES) {
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = 'shelf-tone-swatch';
      sw.dataset.tone = tone;
      sw.title = TONE_LABELS[tone] || tone;
      sw.setAttribute('aria-label', '色调：' + (TONE_LABELS[tone] || tone));
      sw.setAttribute('aria-pressed', String(previewTone === tone));
      sw.onclick = () => {
        previewTone = previewTone === tone ? '' : tone;
        for (const b of toneRow.querySelectorAll('.shelf-tone-swatch')) {
          b.setAttribute('aria-pressed', String(b.dataset.tone === previewTone));
        }
        renderPreview();
      };
      toneRow.append(sw);
    }
    coverCtrl.append(coverBtns, toneRow);
    coverSec.append(previewWrap, coverCtrl);
    body.append(coverSec);

    const titleLbl = document.createElement('label');
    titleLbl.className = 'shelf-meta-field';
    titleLbl.append(text('span', '书名'));
    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.maxLength = 300;
    titleInput.value = current.title || '';
    titleInput.dataset.metaTitle = '';
    titleLbl.append(titleInput);

    const authorLbl = document.createElement('label');
    authorLbl.className = 'shelf-meta-field';
    authorLbl.append(text('span', '作者'));
    const authorInput = document.createElement('input');
    authorInput.type = 'text';
    authorInput.maxLength = 120;
    authorInput.placeholder = '作者姓名（可选）';
    authorInput.value = current.author || '';
    authorInput.dataset.metaAuthor = '';
    authorLbl.append(authorInput);

    const tagsLbl = document.createElement('label');
    tagsLbl.className = 'shelf-meta-field';
    tagsLbl.append(text('span', '标签'));
    const tagsInput = document.createElement('input');
    tagsInput.type = 'text';
    tagsInput.placeholder = '逗号分隔，最多 12 项（如：科幻, 精读）';
    tagsInput.value = (current.tags || []).join(', ');
    tagsInput.dataset.metaTags = '';
    tagsLbl.append(tagsInput);

    body.append(titleLbl, authorLbl, tagsLbl);
    box.append(body);

    const foot = document.createElement('div');
    foot.className = 'shelf-meta-foot';
    const cancelBtn = button('取消', () => close(), null, 'shelf-ghost m-cancel');
    const saveBtn = button('保存', () => {
      const nextTitle = titleInput.value.trim();
      if (!nextTitle) { feedback('书名不能为空', true); titleInput.focus(); return; }
      const tags = tagsInput.value.split(/[,，;\n]+/).map(s => s.trim().slice(0, 24)).filter(Boolean).slice(0, 12);
      Reader.updateBookMeta(current.id, {
        title: nextTitle,
        author: authorInput.value.trim().slice(0, 120),
        tags,
        customCoverTone: previewTone,
      });
      close();
      refresh();
    }, null, 'shelf-primary');
    saveBtn.dataset.metaSave = '';
    foot.append(cancelBtn, saveBtn);
    box.append(foot);

    function close() {
      if (window.Modal?.hide && window.Modal.stack?.includes(box)) window.Modal.hide();
      else box.remove();
    }

    box.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); saveBtn.click(); }
    });

    if (window.Modal?.show) {
      window.Modal.show(box);
    } else {
      document.body.append(box);
    }
    titleInput.focus();
    titleInput.select();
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
      addItem('✏️ 编辑元数据与封面…', () => openMetaModal(book));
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
    area.hidden = !list.length || !!query || filter !== 'all' || smartView !== 'all' || !!activeShelf || !!activeDir || !!activeSeries || batchMode;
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

  // 构建真实目录树（基于书籍 relativePath）
  function buildDirTree(books) {
    const rootNode = { name: '全部目录', path: '', count: books.length, children: new Map() };
    for (const book of books) {
      const dir = folderHint(book);
      if (!dir) continue;
      const parts = dir.split('/').filter(Boolean);
      let cur = rootNode;
      let acc = '';
      for (const part of parts) {
        acc = acc ? acc + '/' + part : part;
        if (!cur.children.has(part)) {
          cur.children.set(part, { name: part, path: acc, count: 0, children: new Map() });
        }
        cur = cur.children.get(part);
        cur.count++;
      }
    }
    return rootNode;
  }

  function renderSidebar() {
    const panel = document.getElementById('panel-bookshelf');
    if (!panel) return;
    const allWithRemoved = Reader.library(true);
    const activeBooks = allWithRemoved.filter(b => b.inShelf !== false && b.present !== false);
    const hiddenCount = allWithRemoved.filter(b => b.inShelf === false && b.present !== false).length;
    const readingCount = activeBooks.filter(b => b.updated > 0 && !b.completed).length;
    const pinnedCount = activeBooks.filter(b => b.pinned).length;
    const annotatedCount = activeBooks.filter(b => (b.noteCount || 0) > 0 || (b.bookmarkCount || 0) > 0).length;
    const completedCount = activeBooks.filter(b => b.completed).length;
    const totalNotes = activeBooks.reduce((n, b) => n + (Number(b.noteCount) || 0), 0);
    const shelves = Reader.shelvesList();

    panel.replaceChildren();

    const head = document.createElement('div');
    head.className = 'panel-title';
    head.append(text('span', '书架导航'));
    panel.append(head);

    const scroll = document.createElement('div');
    scroll.className = 'bs-side-scroll';

    // 1. 智能视图
    const viewSec = document.createElement('div');
    viewSec.className = 'bs-side-sec';
    viewSec.append(text('div', '智能视图', 'bs-side-sec-title'));
    const smartList = [
      ['all', 'book', '全部书籍', activeBooks.length],
      ['reading', 'clock', '继续阅读', readingCount],
      ['pinned', 'pin', '已置顶', pinnedCount],
      ['annotated', 'note', '有笔记 / 书签', annotatedCount],
      ['completed', 'check', '已读完', completedCount],
      ['notes', 'note', '全部笔记与摘录', totalNotes],
    ];
    if (hiddenCount > 0 || smartView === 'hidden') {
      smartList.push(['hidden', 'restore', '已移出', hiddenCount]);
    }
    for (const [id, ic, label, cnt] of smartList) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'bs-side-item' + (smartView === id && !activeShelf && !activeDir ? ' active' : '');
      row.dataset.bsSmart = id;
      row.innerHTML = svg(ic);
      row.append(text('span', label, 'bs-side-label'), text('span', String(cnt), 'bs-side-count'));
      row.onclick = () => {
        smartView = id;
        activeShelf = '';
        activeDir = '';
        activeSeries = '';
        selectedIds.clear();
        if (id === 'notes') {
          if (!visible()) App.showTool('bookshelf');
          void loadNotesCenter(true);
        } else {
          if (!visible() && inBookshelfSpace()) App.showTool('bookshelf');
        }
        refresh();
      };
      viewSec.append(row);
    }
    scroll.append(viewSec);

    // 2. 自定义书单（支持直接拖拽书籍卡片松手归类 + 右键重命名/删除）
    const shelfSec = document.createElement('div');
    shelfSec.className = 'bs-side-sec';
    const shelfHead = document.createElement('div');
    shelfHead.className = 'bs-side-sec-head';
    shelfHead.append(text('span', '自定义书单', 'bs-side-sec-title'));
    const addShelfBtn = button('', () => promptCreateShelf(), 'plus', 'shelf-icon-btn bs-side-add');
    addShelfBtn.dataset.bsAddShelf = '';
    addShelfBtn.title = '新建书单';
    addShelfBtn.setAttribute('aria-label', '新建书单');
    shelfHead.append(addShelfBtn);
    shelfSec.append(shelfHead);

    for (const s of shelves) {
      const cnt = activeBooks.filter(b => (b.shelves || []).includes(s)).length;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'bs-side-item' + (activeShelf === s && smartView !== 'notes' ? ' active' : '');
      row.dataset.shelfDrop = s;
      row.title = '点击筛选书单，拖入书籍归类，右键重命名/删除';
      row.innerHTML = svg('shelf');
      row.append(text('span', s, 'bs-side-label'), text('span', String(cnt), 'bs-side-count'));
      row.onclick = () => {
        if (smartView === 'notes' || smartView === 'hidden') smartView = 'all';
        activeShelf = activeShelf === s ? '' : s;
        activeSeries = '';
        if (!visible() && inBookshelfSpace()) App.showTool('bookshelf');
        refresh();
      };
      row.oncontextmenu = e => {
        e.preventDefault();
        closeContextMenu();
        const menu = document.createElement('div');
        menu.className = 'reader-context-menu shelf-ctx-menu';
        const ren = document.createElement('button');
        ren.type = 'button';
        ren.className = 'ctx-item';
        ren.textContent = '✏️ 重命名书单…';
        ren.onclick = () => { closeContextMenu(); void promptRenameShelf(s); };
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'ctx-item danger';
        del.textContent = `🗑 删除书单「${s}」（不删书籍）`;
        del.onclick = () => {
          closeContextMenu();
          if (activeShelf === s) activeShelf = '';
          Reader.deleteShelf(s);
          refresh();
        };
        menu.append(ren, del);
        document.body.append(menu);
        menu.style.left = Math.max(8, Math.min(window.innerWidth - menu.offsetWidth - 8, e.clientX)) + 'px';
        menu.style.top = Math.max(8, Math.min(window.innerHeight - menu.offsetHeight - 8, e.clientY)) + 'px';
        menuEl = menu;
      };
      row.addEventListener('dragover', e => {
        e.preventDefault();
        row.classList.add('is-drop-target');
      });
      row.addEventListener('dragleave', () => row.classList.remove('is-drop-target'));
      row.addEventListener('drop', e => {
        e.preventDefault();
        row.classList.remove('is-drop-target');
        let ids = draggingBookIds.slice();
        try {
          const raw = e.dataTransfer?.getData('application/x-myide-book');
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed) && parsed.length) ids = parsed;
          } else {
            const plain = e.dataTransfer?.getData('text/plain');
            if (plain && !ids.length) ids = [plain];
          }
        } catch {}
        draggingBookIds = [];
        if (!ids.length) return;
        Reader.setBatchShelf(ids, s, true);
        refresh();
      });
      shelfSec.append(row);
    }
    scroll.append(shelfSec);

    // 3. 真实文件夹目录树
    const dirSec = document.createElement('div');
    dirSec.className = 'bs-side-sec';
    dirSec.append(text('div', '目录树', 'bs-side-sec-title'));
    const dirTree = buildDirTree(activeBooks);

    const allDirRow = document.createElement('button');
    allDirRow.type = 'button';
    allDirRow.className = 'bs-side-item' + (!activeDir && smartView === 'all' && !activeShelf ? ' active' : '');
    allDirRow.dataset.bsDir = '';
    allDirRow.innerHTML = svg('folder');
    allDirRow.append(text('span', '全部目录', 'bs-side-label'), text('span', String(dirTree.count), 'bs-side-count'));
    allDirRow.onclick = () => {
      if (smartView === 'notes' || smartView === 'hidden') smartView = 'all';
      activeDir = '';
      activeSeries = '';
      if (!visible() && inBookshelfSpace()) App.showTool('bookshelf');
      refresh();
    };
    dirSec.append(allDirRow);

    const renderDirNodes = (nodeMap, depth) => {
      const sorted = [...nodeMap.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
      for (const node of sorted) {
        const hasChildren = node.children.size > 0;
        const isCollapsed = collapsedDirs.has(node.path);
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'bs-side-item bs-dir-item' + (activeDir === node.path && smartView !== 'notes' ? ' active' : '');
        row.dataset.bsDir = node.path;
        row.style.setProperty('--bs-depth', String(depth));
        if (hasChildren) {
          const arrow = document.createElement('span');
          arrow.className = 'bs-dir-arrow';
          arrow.innerHTML = svg(isCollapsed ? 'chevronRight' : 'chevronDown');
          arrow.onclick = e => {
            e.stopPropagation();
            if (collapsedDirs.has(node.path)) collapsedDirs.delete(node.path);
            else collapsedDirs.add(node.path);
            renderSidebar();
          };
          row.append(arrow);
        } else {
          const pad = document.createElement('span');
          pad.className = 'bs-dir-pad';
          row.append(pad);
        }
        const fIc = document.createElement('span');
        fIc.className = 'bs-dir-ic';
        fIc.innerHTML = svg('folder');
        row.append(fIc, text('span', node.name, 'bs-side-label'), text('span', String(node.count), 'bs-side-count'));
        row.onclick = () => {
          if (smartView === 'notes' || smartView === 'hidden') smartView = 'all';
          activeDir = activeDir === node.path ? '' : node.path;
          activeSeries = '';
          if (!visible() && inBookshelfSpace()) App.showTool('bookshelf');
          refresh();
        };
        dirSec.append(row);
        if (hasChildren && !isCollapsed) renderDirNodes(node.children, depth + 1);
      }
    };
    renderDirNodes(dirTree.children, 1);
    scroll.append(dirSec);
    panel.append(scroll);

    // 4. 底部紧凑统计脚栏
    const foot = document.createElement('div');
    foot.className = 'bs-side-foot';
    for (const [label, val] of [
      ['藏书', activeBooks.length],
      ['在读', readingCount],
      ['已读完', completedCount],
      ['笔记', totalNotes],
    ]) {
      const stat = document.createElement('div');
      stat.className = 'bs-side-stat';
      stat.append(text('strong', String(val)), text('span', label));
      foot.append(stat);
    }
    panel.append(foot);
  }

  function renderBatchBar(shownBooks) {
    const bar = host.querySelector('.shelf-batch-bar');
    if (!bar) return;
    bar.hidden = !batchMode || smartView === 'notes';
    if (bar.hidden) return;
    bar.replaceChildren();
    const isHiddenView = smartView === 'hidden';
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
    for (const t of (book.tags || []).slice(0, 2)) {
      wrap.append(text('span', '#' + t, 'shelf-badge shelf-badge-tag'));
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

  function matchesSmartView(book) {
    if (smartView === 'hidden') return book.inShelf === false && book.present !== false;
    if (book.inShelf === false || book.present === false) return false;
    if (smartView === 'reading') return book.updated > 0 && !book.completed;
    if (smartView === 'pinned') return book.pinned === true;
    if (smartView === 'annotated') return (book.noteCount || 0) > 0 || (book.bookmarkCount || 0) > 0;
    if (smartView === 'completed') return book.completed === true;
    return true;
  }

  function matchesDir(book) {
    if (!activeDir) return true;
    const dir = folderHint(book);
    return dir === activeDir || dir.startsWith(activeDir + '/');
  }

  function buildNotesMarkdown(items) {
    const list = Array.isArray(items) ? items : [];
    const lines = ['# 书库笔记', ''];
    const byBook = new Map();
    for (const item of list) {
      const key = item.bookTitle || item.bookId || '未知书籍';
      if (!byBook.has(key)) byBook.set(key, []);
      byBook.get(key).push(item);
    }
    for (const [bookTitle, notes] of byBook) {
      lines.push('## ' + bookTitle, '');
      for (const n of notes) {
        const locLabel = n.source?.chapterTitle || (n.source?.index != null ? '第 ' + (n.source.index + 1) + ' 章/页' : '');
        const titleLine = [n.title, locLabel].filter(Boolean).join(' · ');
        if (titleLine) lines.push('### ' + titleLine, '');
        if (n.quote) {
          for (const ql of String(n.quote).split(/\r?\n/)) lines.push('> ' + ql);
          lines.push('');
        }
        if (n.body) lines.push(String(n.body).trim(), '');
      }
    }
    return lines.join('\n').trim() + '\n';
  }

  async function loadNotesCenter(force = false) {
    const info = Reader.workspaceInfo();
    if (!info.root) {
      notesState = { ...notesState, root: null, loading: false, error: '', items: [] };
      renderNotesCenter();
      return;
    }
    if (!force && notesState.root === info.root && notesState.items.length) {
      renderNotesCenter();
      return;
    }
    notesState.loading = true;
    notesState.error = '';
    notesState.root = info.root;
    renderNotesCenter();
    try {
      const res = await Reader.getAllNotes(force);
      if (Reader.workspaceInfo().root !== info.root) return;
      if (!res?.ok) {
        notesState.error = res?.error || '笔记加载失败';
        notesState.items = [];
      } else {
        notesState.items = res.items || [];
      }
    } catch (e) {
      notesState.error = e.message || '笔记加载失败';
      notesState.items = [];
    } finally {
      notesState.loading = false;
      renderNotesCenter();
      renderSidebar();
    }
  }

  async function exportNotesMarkdown(filteredItems) {
    const md = buildNotesMarkdown(filteredItems);
    try {
      const savePath = await window.myIDE?.fs?.pickSave?.('导出书库笔记为 Markdown', '书库笔记.md', [{ name: 'Markdown', extensions: ['md'] }]);
      if (savePath && window.myIDE?.fs?.writeFile) {
        const res = await window.myIDE.fs.writeFile(savePath, md, 'utf8');
        if (res?.ok === false) throw Error(res.error || '写入文件失败');
        return;
      }
      if (!window.myIDE?.fs?.pickSave) {
        if (window.myIDE?.clip?.copy) await window.myIDE.clip.copy(md);
        else if (window.MI?.copyText) await window.MI.copyText(md);
        feedback('当前不可选路径保存，已复制 Markdown 到剪贴板', false, false, { autoHideMs: 4000 });
        return;
      }
      feedback('已取消保存，可直接复制 Markdown', false, false, { copyText: md });
    } catch (err) {
      feedback('导出失败：' + (err?.message || err), true);
    }
  }

  function renderNotesCenter() {
    const box = host?.querySelector('.shelf-notes-center');
    if (!box) return;
    const isNotes = smartView === 'notes';
    box.hidden = !isNotes;
    if (!isNotes) return;
    box.replaceChildren();

    const info = Reader.workspaceInfo();
    if (!info.root) {
      const empty = document.createElement('div');
      empty.className = 'shelf-empty';
      empty.append(text('h2', '请先选择书库目录'), text('p', '跨书笔记汇总会读取当前书库内所有书籍的摘录与批注。'));
      box.append(empty);
      return;
    }

    const bar = document.createElement('div');
    bar.className = 'shelf-notes-bar';

    const kwWrap = document.createElement('label');
    kwWrap.className = 'shelf-search';
    kwWrap.innerHTML = svg('search');
    const kwInput = document.createElement('input');
    kwInput.type = 'search';
    kwInput.placeholder = '筛选跨书笔记、摘录或书名…';
    kwInput.value = notesState.query;
    kwInput.dataset.notesFilter = '';
    kwInput.oninput = () => { notesState.query = kwInput.value; renderNotesList(); };
    kwWrap.append(kwInput);

    const bookSel = document.createElement('select');
    bookSel.className = 'shelf-select';
    bookSel.dataset.notesBook = '';
    bookSel.setAttribute('aria-label', '按书籍筛选');
    const allOpt = document.createElement('option');
    allOpt.value = 'all';
    allOpt.textContent = '全部书籍';
    bookSel.append(allOpt);
    const seenBooks = new Map();
    for (const item of notesState.items) {
      if (!seenBooks.has(item.bookId)) seenBooks.set(item.bookId, item.bookTitle || item.bookId);
    }
    for (const [bid, btitle] of seenBooks) {
      const opt = document.createElement('option');
      opt.value = bid;
      opt.textContent = btitle;
      if (notesState.bookId === bid) opt.selected = true;
      bookSel.append(opt);
    }
    if (!seenBooks.has(notesState.bookId)) notesState.bookId = 'all';
    bookSel.onchange = () => { notesState.bookId = bookSel.value; renderNotesList(); };

    const getFiltered = () => {
      const needle = notesState.query.trim().toLowerCase();
      return notesState.items.filter(n => {
        if (notesState.bookId !== 'all' && n.bookId !== notesState.bookId) return false;
        if (needle) {
          const hay = [n.bookTitle, n.title, n.quote, n.body, n.source?.chapterTitle].filter(Boolean).join(' ').toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      });
    };

    const exportBtn = button('导出 Markdown', () => exportNotesMarkdown(getFiltered()), 'exportMd', 'shelf-soft-accent');
    exportBtn.dataset.notesExport = '';
    exportBtn.disabled = !notesState.items.length;

    const copyBtn = button('复制', async () => {
      const md = buildNotesMarkdown(getFiltered());
      if (window.myIDE?.clip?.copy) await window.myIDE.clip.copy(md);
      else if (window.MI?.copyText) await window.MI.copyText(md);
    }, 'copy', 'shelf-ghost');
    copyBtn.dataset.notesCopy = '';
    copyBtn.disabled = !notesState.items.length;

    bar.append(kwWrap, bookSel, copyBtn, exportBtn);
    box.append(bar);

    const listEl = document.createElement('div');
    listEl.className = 'shelf-notes-list';
    box.append(listEl);

    function renderNotesList() {
      listEl.replaceChildren();
      if (notesState.loading) {
        listEl.append(text('p', '正在汇总全库笔记与摘录…', 'shelf-results'));
        return;
      }
      if (notesState.error) {
        const errBox = document.createElement('div');
        errBox.className = 'shelf-empty';
        errBox.append(text('h2', '笔记读取失败'), text('p', notesState.error), button('重试', () => loadNotesCenter(true), 'refresh', 'shelf-primary'));
        listEl.append(errBox);
        return;
      }
      const list = getFiltered();
      exportBtn.disabled = !list.length;
      copyBtn.disabled = !list.length;
      if (!list.length) {
        const empty = document.createElement('div');
        empty.className = 'shelf-empty';
        empty.append(
          text('h2', notesState.items.length ? '没有匹配的笔记' : '书库还没有笔记或摘录'),
          text('p', notesState.items.length ? '试试调整关键词或书籍筛选。' : '阅读书籍时选中正文保存摘录或添加批注，会统一汇总在这里。')
        );
        listEl.append(empty);
        return;
      }
      listEl.append(text('p', `共 ${list.length} 条记录`, 'shelf-results'));
      for (const item of list) {
        const card = document.createElement('article');
        card.className = 'shelf-note-card';
        card.dataset.noteId = item.id;

        const meta = document.createElement('div');
        meta.className = 'shelf-note-meta';
        meta.append(text('span', item.bookTitle || '未知书籍', 'shelf-note-book'));
        if (item.format) meta.append(text('span', item.format, 'shelf-fmt-pill'));
        const kindLabel = item.kind === 'excerpt' ? '摘录' : item.kind === 'summary' ? '总结' : '笔记';
        meta.append(text('span', kindLabel, 'shelf-badge shelf-badge-note'));
        if (item.source?.chapterTitle) meta.append(text('span', item.source.chapterTitle, 'shelf-note-chap'));
        meta.append(text('span', timeLabel(item.updated || item.created), 'shelf-time'));
        card.append(meta);

        if (item.title) card.append(text('h3', item.title, 'shelf-note-title'));
        if (item.quote) {
          const bq = document.createElement('blockquote');
          bq.className = 'shelf-note-quote';
          bq.textContent = item.quote;
          card.append(bq);
        }
        if (item.body) card.append(text('p', item.body, 'shelf-note-body'));

        if (item.bookPath) {
          const acts = document.createElement('div');
          acts.className = 'shelf-note-acts';
          const jump = button('回到原文', async () => {
            if (item.bookKind === 'pdf') {
              await Reader.open(item.bookPath, { pageIndex: item.source?.index || 0 });
              return;
            }
            const opened = await Reader.open(item.bookPath, { chapterIndex: item.source?.index, anchor: item.source?.anchor || null });
            const curTab = window.ReadingSpace?.isActive?.() ? window.ReadingSpace.activeTab() : window.Viewer?.activeTab;
            if (!window.ReadingSpace?.isActive?.() && opened?.ok !== false && curTab?.readerInfo && Number.isSafeInteger(item.source?.index)) {
              await Reader.goto(item.source.index, item.source.anchor || null);
            }
          }, 'back', 'shelf-sm shelf-soft-accent');
          jump.dataset.notesJump = item.id;
          acts.append(jump);
          card.append(acts);
        }
        listEl.append(card);
      }
    }

    renderNotesList();
  }

  function currentHeadingTitle() {
    if (smartView === 'notes') return '全部笔记与摘录';
    if (activeSeries) return activeSeries;
    if (activeShelf) return '书单 · ' + activeShelf;
    if (activeDir) return '目录 · ' + activeDir;
    const map = { all: '书架', reading: '继续阅读', pinned: '已置顶', annotated: '有笔记 / 书签', completed: '已读完', hidden: '已移出' };
    return map[smartView] || '书架';
  }

  function bindCardDrag(el, book) {
    if (book.inShelf === false) return;
    el.draggable = true;
    el.addEventListener('dragstart', e => {
      const ids = batchMode && selectedIds.has(book.id) && selectedIds.size > 1 ? [...selectedIds] : [book.id];
      draggingBookIds = ids;
      el.classList.add('is-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'copyMove';
        try {
          e.dataTransfer.setData('application/x-myide-book', JSON.stringify(ids));
          e.dataTransfer.setData('text/plain', book.id);
        } catch {}
      }
    });
    el.addEventListener('dragend', () => {
      el.classList.remove('is-dragging');
      draggingBookIds = [];
      document.querySelectorAll('#panel-bookshelf .is-drop-target').forEach(node => node.classList.remove('is-drop-target'));
    });
  }

  function renderBookItem(grid, book) {
    const isHidden = book.inShelf === false;
    const isPicked = selectedIds.has(book.id);
    if (viewMode === 'list') {
      const row = document.createElement('article');
      row.className = 'shelf-list-row' + (isPicked ? ' is-selected' : '') + (book.pinned ? ' is-pinned' : '');
      row.dataset.book = book.id;
      row.oncontextmenu = e => { e.preventDefault(); openBookMenu(book, row, e.clientX, e.clientY); };
      bindCardDrag(row, book);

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
      const metaParts = [book.author, dir, sizeStr, book.updated ? position(book) : '尚未阅读'].filter(Boolean);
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
      return;
    }

    const card = document.createElement('article');
    card.className = 'shelf-card' + (isPicked ? ' is-selected' : '') + (book.pinned ? ' is-pinned' : '');
    card.dataset.book = book.id;
    card.oncontextmenu = e => { e.preventDefault(); openBookMenu(book, card, e.clientX, e.clientY); };
    bindCardDrag(card, book);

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
    read.title = book.title + (book.author ? ' · ' + book.author : '') + '\n' + (book.relativePath || book.path);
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
      moreBtn.title = '更多操作（元数据、封面、置顶、书单）';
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

  function renderSeriesCard(grid, seriesName, volumes) {
    const sorted = volumes.slice().sort((a, b) => a.title.localeCompare(b.title, 'zh-CN', { numeric: true }));
    const lead = sorted.find(v => v.coverUrl) || sorted[0];
    const latestTs = Math.max(...sorted.map(v => v.updated || v.addedAt || 0));
    const doneCount = sorted.filter(v => v.completed).length;

    if (viewMode === 'list') {
      const row = document.createElement('article');
      row.className = 'shelf-list-row shelf-series-row';
      row.dataset.series = seriesName;
      const openBtn = button('', () => { activeSeries = seriesName; refresh(); }, null, 'shelf-list-open');
      openBtn.append(cover(lead, 'mini'));
      const mainCol = document.createElement('div');
      mainCol.className = 'shelf-list-main';
      const titleRow = document.createElement('div');
      titleRow.className = 'shelf-list-title-row';
      titleRow.append(text('h3', seriesName), text('span', `系列 · ${sorted.length} 卷`, 'shelf-series-pill'));
      mainCol.append(titleRow, text('p', doneCount ? `已读完 ${doneCount} / ${sorted.length} 卷` : `共 ${sorted.length} 卷 · 点击展开`, 'shelf-position'));
      openBtn.append(mainCol, text('span', timeLabel(latestTs), 'shelf-time'));
      row.append(openBtn);
      grid.append(row);
      return;
    }

    const card = document.createElement('article');
    card.className = 'shelf-card shelf-series-card';
    card.dataset.series = seriesName;
    const openBtn = button('', () => { activeSeries = seriesName; refresh(); }, null, 'shelf-open');
    const cov = cover(lead, 'card');
    cov.classList.add('shelf-series-cover');
    const badge = text('span', `系列 · ${sorted.length} 卷`, 'shelf-series-badge');
    cov.append(badge);
    openBtn.append(cov);
    openBtn.setAttribute('aria-label', `展开系列：${seriesName}（${sorted.length} 卷）`);
    const title = text('h3', seriesName);
    title.title = seriesName;
    openBtn.append(title, text('p', doneCount ? `已读完 ${doneCount} / ${sorted.length} 卷` : `共 ${sorted.length} 卷 · 点击展开`, 'shelf-position'));
    card.append(openBtn);
    const foot = document.createElement('div');
    foot.className = 'shelf-card-foot';
    foot.append(text('span', timeLabel(latestTs), 'shelf-time'));
    card.append(foot);
    grid.append(card);
  }

  function refresh() {
    renderSidebar();
    if (!visible()) return;
    closeContextMenu();
    if (coverObserver) { coverObserver.disconnect(); coverObserver = null; }
    const info = Reader.workspaceInfo();
    const isSpace = inBookshelfSpace();

    const backBtn = host.querySelector('[data-shelf-back]');
    if (backBtn) backBtn.hidden = isSpace;

    const headingTitle = host.querySelector('.shelf-heading h1');
    if (headingTitle) headingTitle.textContent = currentHeadingTitle();

    const modeEl = host.querySelector('.shelf-mode-pill');
    if (modeEl) {
      const modeTag = info.root ? (info.followingProject ? '跟随项目' : '独立书库') : '未选书库';
      modeEl.textContent = modeTag;
      modeEl.className = 'shelf-mode-pill' + (info.root && !info.followingProject ? ' is-dedicated' : '');
      modeEl.title = info.root ? '当前书库：' + info.root : '尚未选择书库目录';
    }

    const allWithRemoved = Reader.library(true);
    const activeBooks = allWithRemoved.filter(b => b.inShelf !== false && b.present !== false);
    const shelves = Reader.shelvesList();
    if (activeShelf && !shelves.includes(activeShelf)) activeShelf = '';

    const filteredInfo = info.filteredCount ? ` · 已过滤 ${info.filteredCount} 个杂项` : '';
    const countEl = host.querySelector('.shelf-count');
    countEl.textContent = activeBooks.length + ' 本' + filteredInfo;
    if (info.root) countEl.title = info.root;

    const controlsEl = host.querySelector('.shelf-controls');
    const continueEl = host.querySelector('.shelf-continue');
    const grid = host.querySelector('.shelf-grid');
    const seriesBar = host.querySelector('.shelf-series-bar');
    renderSettingsPopover();

    if (smartView === 'notes') {
      if (controlsEl) controlsEl.hidden = true;
      if (continueEl) continueEl.hidden = true;
      if (seriesBar) seriesBar.hidden = true;
      if (grid) grid.hidden = true;
      renderBatchBar([]);
      renderNotesCenter();
      syncAdd();
      return;
    }

    if (controlsEl) controlsEl.hidden = false;
    if (grid) grid.hidden = false;
    const notesBox = host.querySelector('.shelf-notes-center');
    if (notesBox) notesBox.hidden = true;

    renderContinue(activeBooks);

    const clearSearchBtn = host.querySelector('.shelf-search-clear');
    if (clearSearchBtn) clearSearchBtn.hidden = !query;

    const cachedNotesMap = Reader.getCachedNotesMap?.();
    const needle = query.trim().toLocaleLowerCase();
    const selected = allWithRemoved.filter(b => {
      if (!matchesSmartView(b)) return false;
      if (smartView !== 'hidden' && !matchesType(b)) return false;
      if (activeShelf && !(b.shelves || []).includes(activeShelf)) return false;
      if (!matchesDir(b)) return false;
      if (needle) {
        const noteText = cachedNotesMap?.get(b.id)?.map(n => [n.title, n.quote, n.body].filter(Boolean).join(' ')).join(' ') || '';
        const hay = [b.title, b.author, b.relativePath || b.path, ...(b.shelves || []), ...(b.tags || []), noteText].filter(Boolean).join(' ').toLocaleLowerCase();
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

    // 系列展开 / 折叠处理
    let displayBooks = selected;
    const seriesGroups = new Map();
    if (activeSeries) {
      displayBooks = selected.filter(b => extractSeriesName(b.title) === activeSeries)
        .sort((a, b) => a.title.localeCompare(b.title, 'zh-CN', { numeric: true }));
      if (!displayBooks.length) {
        activeSeries = '';
        displayBooks = selected;
      }
    } else if (seriesCollapse && !needle && smartView !== 'hidden') {
      for (const b of selected) {
        const sName = extractSeriesName(b.title);
        if (!sName) continue;
        if (!seriesGroups.has(sName)) seriesGroups.set(sName, []);
        seriesGroups.get(sName).push(b);
      }
    }

    if (seriesBar) {
      seriesBar.hidden = !activeSeries;
      if (activeSeries) {
        seriesBar.replaceChildren(
          button('← 收起系列', () => { activeSeries = ''; refresh(); }, null, 'shelf-sm shelf-ghost'),
          text('span', `${activeSeries} · 共 ${displayBooks.length} 卷`, 'shelf-series-bar-title')
        );
      }
    }

    const isFiltering = !!(needle || filter !== 'all' || smartView !== 'all' || activeShelf || activeDir || activeSeries);

    for (const b of host.querySelectorAll('[data-shelf-filter]')) {
      b.setAttribute('aria-pressed', String(b.dataset.shelfFilter === filter));
    }
    for (const b of host.querySelectorAll('[data-shelf-view]')) {
      b.setAttribute('aria-pressed', String(b.dataset.shelfView === viewMode));
    }
    const seriesBtn = host.querySelector('[data-shelf-series]');
    if (seriesBtn) seriesBtn.setAttribute('aria-pressed', String(seriesCollapse));
    const batchBtn = host.querySelector('[data-shelf-batch]');
    if (batchBtn) batchBtn.setAttribute('aria-pressed', String(batchMode));
    renderBatchBar(displayBooks);

    grid.className = 'shelf-grid' + (viewMode === 'list' ? ' is-list' : '');
    grid.replaceChildren();

    if (!displayBooks.length) {
      const empty = document.createElement('div');
      empty.className = 'shelf-empty';
      const mark = document.createElement('span');
      mark.className = 'shelf-empty-icon';
      mark.innerHTML = svg('book');
      const isHidden = smartView === 'hidden';
      empty.append(
        mark,
        text('h2', isHidden ? '没有已移出的书籍' : activeBooks.length ? '没有找到匹配的书籍' : info.root ? '当前书库还没有书籍' : '选择一个书库目录开始阅读'),
        text('p', isHidden
          ? '从书架移出的书籍会出现在这里，可随时恢复。'
          : activeBooks.length
            ? '试试清除搜索词或调整格式、视角与目录筛选。'
            : info.root
              ? '支持将 TXT、EPUB、CBZ、ZIP、PDF、MD 放入书库，或直接拖入窗口导入。'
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
          smartView = 'all';
          activeShelf = '';
          activeDir = '';
          activeSeries = '';
          refresh();
        }, null, 'shelf-ghost'));
      }
      if (btns.childElementCount) empty.append(btns);
      grid.append(empty);
      syncAdd();
      return;
    }

    const renderedSeries = new Set();
    for (const book of displayBooks) {
      if (!activeSeries && seriesCollapse && !needle && smartView !== 'hidden') {
        const sName = extractSeriesName(book.title);
        const vols = sName && seriesGroups.get(sName);
        if (vols && vols.length >= 2) {
          if (!renderedSeries.has(sName)) {
            renderedSeries.add(sName);
            renderSeriesCard(grid, sName, vols);
          }
          continue;
        }
      }
      renderBookItem(grid, book);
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
                '<select class="shelf-select" data-shelf-sort aria-label="书架排序">' +
                  '<option value="recent">最近阅读</option>' +
                  '<option value="added">最近添加</option>' +
                  '<option value="progress">阅读进度</option>' +
                  '<option value="title">按书名</option>' +
                '</select>' +
                '<div class="shelf-view-switch" role="group" aria-label="视图模式"></div>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div class="shelf-series-bar" hidden></div>' +
          '<div class="shelf-batch-bar" hidden></div>' +
          '<div class="shelf-grid"></div>' +
          '<div class="shelf-notes-center" hidden></div>' +
        '</div>' +
      '</div>' +
      '<div class="shelf-feedback" role="status" aria-live="polite"></div>';

    const actions = host.querySelector('.shelf-actions');
    const backBtn = button('返回工作区', () => {
      if (App.getSpaceMode?.() === 'bookshelf') App.leaveBookshelfSpace();
      else { App.backToEditor(); if (origin?.isConnected) origin.focus(); }
    }, 'back', 'shelf-ghost');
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
      const b = button(label, () => { filter = id; if (smartView === 'hidden') smartView = 'all'; refresh(); }, null, 'shelf-seg-btn');
      b.dataset.shelfFilter = id;
      host.querySelector('.shelf-filters').append(b);
    }

    const searchBox = host.querySelector('.shelf-search');
    searchBox.innerHTML = svg('search');
    search = document.createElement('input');
    search.type = 'search';
    search.placeholder = '搜索书名、作者、标签或笔记 (/)';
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
    const seriesBtn = button('系列折叠', () => {
      seriesCollapse = !seriesCollapse;
      activeSeries = '';
      try { localStorage.setItem(SERIES_KEY, seriesCollapse ? '1' : '0'); } catch {}
      refresh();
    }, 'stack', 'shelf-sm shelf-ghost');
    seriesBtn.dataset.shelfSeries = '';
    seriesBtn.title = '自动折叠同系列多卷书籍';
    viewSwitch.append(seriesBtn);

    const batchBtn = button('批量', () => {
      batchMode = !batchMode;
      selectedIds.clear();
      refresh();
    }, 'check', 'shelf-sm shelf-ghost');
    batchBtn.dataset.shelfBatch = '';
    batchBtn.title = '批量管理（移出、恢复、加入书单）';
    viewSwitch.append(batchBtn);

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
        .filter(p => /\.(txt|epub|cbz|zip|pdf|md|markdown)$/i.test(p));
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

  function syncSidebarVisible(isVisible) {
    if (isVisible) renderSidebar();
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
    activeDir = '';
    activeSeries = '';
    if (smartView === 'notes') notesState.items = [];
    clearFeedback();
    renderSidebar();
    if (!visible()) return;
    refresh();
    if (Reader.workspaceInfo().root) await add();
  }

  function projectChanged() {
    if (Reader.getCustomLibraryRoot() || inBookshelfSpace()) return;
    removed = null;
    selectedIds.clear();
    activeDir = '';
    activeSeries = '';
    refresh();
    if (visible() && Reader.workspaceInfo().root) add();
  }

  return {
    show, hide, refresh, projectChanged, onLibraryChanged, rescan: add,
    openBook, removeBook, restoreBook, importBooks, syncSidebarVisible,
    extractSeriesName, buildNotesMarkdown,
    get visible() { return visible(); },
  };
})();
