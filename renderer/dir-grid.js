// dir-grid.js —— 文件夹网格浏览视图（挂载在 Viewer 的只读目录标签页 mode='dir'）
// 设计原则（参考 macOS Finder / Google Drive / Apple Files 成熟文件视图）：
//   1. 面包屑与文件顶条像素级对齐（去掉多余 ↑ 按钮），在目录与文件间来回跳转零位移；
//   2. 视觉极致克制、一眼可辨：
//      - 文件夹：紧凑横卡（经典双层文件夹图标 + 名称 + 轻量项数），与文件自然分区；
//      - 图片 / 视频：纯净 16:10 实图封面（视频仅右下角轻时长，无冗余后缀角标）；
//      - 文档 / 代码 / 应用：无重框通透排布 + 精致折角纸页彩色类型图标 / Windows 原生应用图标 + 清晰文件名。
const DirGrid = (() => {
  const PREFS_KEY = 'myide-dir-grid-prefs:v1';
  const IMG_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg']);
  const VIDEO_EXTS = new Set(['mp4', 'webm', 'ogv', 'm4v', 'mkv', 'mov', 'avi', 'wmv', 'flv']);
  const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus', 'wma']);
  const APP_EXTS = new Set(['exe', 'msi', 'lnk', 'url', 'appref-ms', 'apk', 'aab']);
  const NATIVE_ICON_EXTS = new Set(['exe', 'msi', 'lnk', 'ico', 'url', 'appref-ms']);
  const DOC_EXTS = new Set([
    'md', 'markdown', 'txt', 'log', 'pdf', 'docx', 'doc', 'rtf', 'odt', 'xlsx', 'xls', 'csv',
    'pptx', 'ppt', 'epub', 'cbz', 'cbr', 'json', 'yaml', 'yml', 'toml', 'xml', 'ini', 'env',
    'js', 'mjs', 'cjs', 'ts', 'jsx', 'tsx', 'vue', 'svelte', 'html', 'htm', 'css', 'scss', 'less',
    'py', 'java', 'kt', 'go', 'rs', 'c', 'cpp', 'h', 'sql', 'db', 'sqlite', 'sqlite3', 'sh', 'bat', 'cmd', 'ps1',
  ]);
  const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz']);
  const CODE_EXTS = new Set([
    'js', 'mjs', 'cjs', 'ts', 'jsx', 'tsx', 'vue', 'svelte', 'html', 'htm', 'css', 'scss', 'less',
    'py', 'java', 'kt', 'go', 'rs', 'c', 'cpp', 'h', 'sh', 'bat', 'cmd', 'ps1', 'json', 'yaml', 'yml', 'toml', 'xml',
  ]);

  const ICO_SEARCH = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="6.8" cy="6.8" r="4"/><path d="m10 10 3.5 3.5"/></svg>';
  const ICO_REFRESH = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 3.2v3.2H9.8"/></svg>';
  const ICO_PLAY = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path class="fill" d="M5 3.2v9.6L12.2 8z"/></svg>';
  const ICO_VIDEO = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="3.6" width="8.6" height="8.8" rx="1.4"/><path d="M10.8 7.1l3-1.7v5.2l-3-1.7"/></svg>';
  const ICO_CHEV_R = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5"/></svg>';
  // 经典双层实体感文件夹图标（参考 macOS Finder / Fluent，高辨识度且简洁）
  const ICO_FOLDER_TILE = '<svg class="dg-svg-folder" viewBox="0 0 28 24" aria-hidden="true">'
    + '<path class="dg-f-back" d="M2.5 5.2A2.2 2.2 0 0 1 4.7 3h5.4c.7 0 1.35.34 1.75.92l.95 1.38h10.5a2.2 2.2 0 0 1 2.2 2.2v1.6H2.5z"/>'
    + '<rect class="dg-f-front" x="2.5" y="6.8" width="23" height="14.2" rx="2.4"/>'
    + '</svg>';

  const mounted = new Map();
  const videoThumbCache = new Map();
  const appIconCache = new Map();
  const dirCountCache = new Map(); // key -> { total }

  const videoQueue = [];
  const videoQueuedKeys = new Set();
  let videoBusy = false;

  const appIconQueue = [];
  const appIconWaiters = new Map();
  let appIconActive = 0;

  const dirCountQueue = [];
  const dirCountWaiters = new Map();
  let dirCountActive = 0;

  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
      return {
        sort: ['name', 'mtime', 'size'].includes(p.sort) ? p.sort : 'name',
        density: ['sm', 'md', 'lg', 'list'].includes(p.density) ? p.density : 'md',
      };
    } catch { return { sort: 'name', density: 'md' }; }
  }
  function savePrefs(patch) {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(Object.assign(loadPrefs(), patch))); } catch {}
  }

  const norm = p => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const keyOf = p => window.DocumentPaths ? DocumentPaths.key(p) : norm(p).toLowerCase();
  const baseOf = p => {
    const clean = norm(p);
    const i = clean.lastIndexOf('/');
    return i >= 0 ? clean.slice(i + 1) : clean;
  };
  const extOf = name => {
    const s = String(name || '');
    const i = s.lastIndexOf('.');
    return i > 0 ? s.slice(i + 1).toLowerCase() : '';
  };
  function toFileUrl(p) {
    const clean = String(p || '').replace(/\\/g, '/');
    const encoded = clean.split('/').map((seg, idx) => (idx === 0 && /^[a-zA-Z]:$/.test(seg)) ? seg : encodeURIComponent(seg)).join('/');
    return encoded.startsWith('/') ? 'file://' + encoded : 'file:///' + encoded;
  }
  function formatSize(bytes) {
    if (typeof bytes !== 'number' || bytes < 0 || !Number.isFinite(bytes)) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes >= 100 * 1024 ? 0 : 1) + ' KB';
    if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(bytes >= 100 * 1024 * 1024 ? 0 : 1) + ' MB';
    return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  }
  function formatTime(ms) {
    if (typeof ms !== 'number' || ms <= 0) return '';
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '';
    const pad = n => String(n).padStart(2, '0');
    return pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function formatDuration(sec) {
    if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return '';
    const total = Math.round(sec);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = n => String(n).padStart(2, '0');
    return h > 0 ? h + ':' + pad(m) + ':' + pad(s) : pad(m) + ':' + pad(s);
  }
  function categoryOf(item) {
    if (item.type === 'dir') return 'dir';
    const ext = extOf(item.name);
    if (VIDEO_EXTS.has(ext)) return 'video';
    if (IMG_EXTS.has(ext)) return 'img';
    if (APP_EXTS.has(ext)) return 'app';
    if (AUDIO_EXTS.has(ext)) return 'audio';
    if (DOC_EXTS.has(ext)) return 'doc';
    return 'other';
  }

  // 每种文件类型的极简识别色与短标（参考 macOS Finder / Dropbox 折角文档图标）
  function fileSheetSpec(name) {
    const ext = extOf(name);
    if (ext === 'md' || ext === 'markdown') return { tag: 'MD', color: '#5c8df6', accent: 'md' };
    if (ext === 'docx' || ext === 'doc' || ext === 'rtf' || ext === 'odt') return { tag: 'DOC', color: '#4589e6', accent: 'doc' };
    if (ext === 'pdf') return { tag: 'PDF', color: '#e05b65', accent: 'pdf' };
    if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') return { tag: ext === 'csv' ? 'CSV' : 'XLS', color: '#39b07a', accent: 'xls' };
    if (ext === 'pptx' || ext === 'ppt') return { tag: 'PPT', color: '#e08544', accent: 'ppt' };
    if (ext === 'apk' || ext === 'aab') return { tag: 'APK', color: '#52bd82', accent: 'apk' };
    if (NATIVE_ICON_EXTS.has(ext)) return { tag: ext.toUpperCase().slice(0, 4), color: '#58a6ff', accent: 'app' };
    if (ARCHIVE_EXTS.has(ext)) return { tag: ext.toUpperCase().slice(0, 4), color: '#a872e0', accent: 'zip' };
    if (ext === 'db' || ext === 'sqlite' || ext === 'sqlite3' || ext === 'sql') return { tag: ext === 'sql' ? 'SQL' : 'DB', color: '#d8aa45', accent: 'db' };
    if (ext === 'epub' || ext === 'cbz' || ext === 'cbr') return { tag: 'BOOK', color: '#9c7ce8', accent: 'book' };
    if (AUDIO_EXTS.has(ext)) return { tag: ext.toUpperCase().slice(0, 4), color: '#d6a438', accent: 'audio' };
    if (CODE_EXTS.has(ext)) return { tag: ext.toUpperCase().slice(0, 4), color: '#4db6ac', accent: 'code' };
    if (ext === 'txt' || ext === 'log') return { tag: ext.toUpperCase(), color: '#8a94a6', accent: 'txt' };
    return { tag: (ext || 'FILE').toUpperCase().slice(0, 4), color: '#8a94a6', accent: 'other' };
  }

  function createFileSheetEl(name) {
    const spec = fileSheetSpec(name);
    const wrap = document.createElement('div');
    wrap.className = 'dg-file-sheet';
    wrap.style.setProperty('--dg-sheet-color', spec.color);
    wrap.innerHTML =
      '<svg class="dg-sheet-svg" viewBox="0 0 48 56" aria-hidden="true">'
      + '<path class="dg-sheet-body" d="M8 3h22l12 12v35a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4z"/>'
      + '<path class="dg-sheet-fold" d="M30 3v9a3 3 0 0 0 3 3h9z"/>'
      + '<rect class="dg-sheet-bar" x="11" y="21" width="16" height="2.4" rx="1.2"/>'
      + '<rect class="dg-sheet-bar dim" x="11" y="27" width="24" height="2.2" rx="1.1"/>'
      + '</svg>'
      + '<span class="dg-sheet-tag"></span>';
    wrap.querySelector('.dg-sheet-tag').textContent = spec.tag;
    return wrap;
  }

  // ---------- 1. 文件夹项数轻查询（仅统计子项数，不堆叠内容列表） ----------
  function applyDirCount(card, info) {
    if (!card || !card.isConnected || !info) return;
    const el = card.querySelector('.dg-meta-right');
    if (el) el.textContent = info.total === 0 ? '空' : info.total + ' 项';
    card.classList.toggle('is-empty-dir', info.total === 0);
  }

  function pumpDirCountQueue() {
    while (dirCountActive < 4 && dirCountQueue.length) {
      const { cacheKey, path } = dirCountQueue.shift();
      dirCountActive++;
      Promise.resolve(window.myIDE?.fs?.readDir?.(path, false))
        .then(rows => ({ total: Array.isArray(rows) ? rows.length : 0 }))
        .catch(() => null)
        .then((info) => {
          if (info) {
            if (dirCountCache.size >= 240) dirCountCache.delete(dirCountCache.keys().next().value);
            dirCountCache.set(cacheKey, info);
          }
          const targets = dirCountWaiters.get(cacheKey);
          dirCountWaiters.delete(cacheKey);
          if (info && targets) {
            for (const card of targets) {
              if (card.dataset.dirCountKey === cacheKey) applyDirCount(card, info);
            }
          }
        })
        .finally(() => {
          dirCountActive--;
          pumpDirCountQueue();
        });
    }
  }

  function enqueueDirCount(item, card) {
    if (typeof window.myIDE?.fs?.readDir !== 'function') return;
    const cacheKey = keyOf(item.path) + ':' + Math.trunc(item.mtime || 0);
    card.dataset.dirCountKey = cacheKey;
    if (dirCountCache.has(cacheKey)) {
      applyDirCount(card, dirCountCache.get(cacheKey));
      return;
    }
    let waiters = dirCountWaiters.get(cacheKey);
    if (!waiters) {
      waiters = [];
      dirCountWaiters.set(cacheKey, waiters);
      dirCountQueue.push({ cacheKey, path: item.path });
      pumpDirCountQueue();
    }
    waiters.push(card);
  }

  // ---------- 2. 视频抽帧 & Windows 原生应用图标 ----------
  let sharedVideo = null;
  let sharedCanvas = null;
  function captureVideoFrame(filePath) {
    return new Promise((resolve) => {
      if (typeof document === 'undefined') { resolve({ url: '', dur: '' }); return; }
      try {
        if (!sharedVideo) {
          sharedVideo = document.createElement('video');
          sharedVideo.muted = true;
          sharedVideo.playsInline = true;
          sharedVideo.preload = 'metadata';
        }
        if (!sharedCanvas) {
          sharedCanvas = document.createElement('canvas');
          sharedCanvas.width = 320;
          sharedCanvas.height = 200;
        }
        const v = sharedVideo;
        let finished = false;
        const done = (res) => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          v.onloadedmetadata = null; v.onseeked = null; v.onerror = null;
          try { v.pause(); v.removeAttribute('src'); v.load(); } catch {}
          resolve(res);
        };
        const timer = setTimeout(() => done({ url: '', dur: '' }), 4000);
        v.onerror = () => done({ url: '', dur: '' });
        v.onloadedmetadata = () => {
          const dur = formatDuration(v.duration);
          const seekTo = Number.isFinite(v.duration) && v.duration > 0.3 ? Math.min(1.0, v.duration * 0.15) : 0.05;
          v.onseeked = () => {
            try {
              const vw = v.videoWidth || 320, vh = v.videoHeight || 200;
              const cw = 320, ch = 200;
              const scale = Math.max(cw / vw, ch / vh);
              const dw = vw * scale, dh = vh * scale;
              const ctx = sharedCanvas.getContext('2d');
              ctx.fillStyle = '#0f1115';
              ctx.fillRect(0, 0, cw, ch);
              ctx.drawImage(v, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
              done({ url: sharedCanvas.toDataURL('image/jpeg', 0.78), dur });
            } catch { done({ url: '', dur }); }
          };
          try { v.currentTime = seekTo; } catch { done({ url: '', dur }); }
        };
        v.src = toFileUrl(filePath);
      } catch { resolve({ url: '', dur: '' }); }
    });
  }

  function applyVideoThumb(thumbEl, data) {
    if (!thumbEl || !thumbEl.isConnected) return;
    if (data.url) {
      const img = document.createElement('img');
      img.className = 'dg-thumb-img';
      img.src = data.url;
      img.alt = '';
      img.draggable = false;
      thumbEl.querySelector('.dg-thumb-fallback')?.remove();
      thumbEl.prepend(img);
    }
    if (data.dur) {
      let durEl = thumbEl.querySelector('.dg-dur');
      if (!durEl) { durEl = document.createElement('span'); durEl.className = 'dg-dur'; thumbEl.append(durEl); }
      durEl.textContent = data.dur;
    }
  }

  function pumpVideoQueue() {
    if (videoBusy || !videoQueue.length) return;
    const job = videoQueue.shift();
    videoQueuedKeys.delete(job.cacheKey);
    const alive = job.targets.filter(el => el.isConnected && el.dataset.thumbKey === job.cacheKey);
    if (!alive.length) { pumpVideoQueue(); return; }
    videoBusy = true;
    captureVideoFrame(job.path).then((res) => {
      if (videoThumbCache.size >= 200) videoThumbCache.delete(videoThumbCache.keys().next().value);
      videoThumbCache.set(job.cacheKey, res);
      for (const el of alive) applyVideoThumb(el, res);
    }).finally(() => {
      videoBusy = false;
      pumpVideoQueue();
    });
  }

  function enqueueVideoThumb(item, thumbEl) {
    const cacheKey = keyOf(item.path) + ':' + (item.size || 0) + ':' + Math.trunc(item.mtime || 0);
    thumbEl.dataset.thumbKey = cacheKey;
    if (videoThumbCache.has(cacheKey)) { applyVideoThumb(thumbEl, videoThumbCache.get(cacheKey)); return; }
    if (videoQueuedKeys.has(cacheKey)) {
      const existing = videoQueue.find(j => j.cacheKey === cacheKey);
      if (existing) existing.targets.push(thumbEl);
      return;
    }
    videoQueuedKeys.add(cacheKey);
    videoQueue.push({ cacheKey, path: item.path, targets: [thumbEl] });
    pumpVideoQueue();
  }

  function applyAppIcon(thumbEl, dataUrl) {
    if (!thumbEl || !thumbEl.isConnected || !dataUrl) return;
    const img = document.createElement('img');
    img.className = 'dg-native-img';
    img.src = dataUrl;
    img.alt = '';
    img.draggable = false;
    const wrap = thumbEl.querySelector('.dg-icon-wrap');
    if (wrap) {
      wrap.replaceChildren(img);
      wrap.classList.add('has-native');
    } else {
      thumbEl.replaceChildren(img);
    }
  }

  function pumpAppIconQueue() {
    while (appIconActive < 4 && appIconQueue.length) {
      const { cacheKey, path } = appIconQueue.shift();
      appIconActive++;
      Promise.resolve(window.myIDE?.fs?.fileIcon?.(path, 'normal'))
        .then(res => (res && res.ok && typeof res.data === 'string' ? res.data : ''))
        .catch(() => '')
        .then(data => {
          if (appIconCache.size >= 200) appIconCache.delete(appIconCache.keys().next().value);
          appIconCache.set(cacheKey, data);
          const targets = appIconWaiters.get(cacheKey);
          appIconWaiters.delete(cacheKey);
          if (data && targets) {
            for (const el of targets) {
              if (el.isConnected && el.dataset.iconKey === cacheKey) applyAppIcon(el, data);
            }
          }
        })
        .finally(() => {
          appIconActive--;
          pumpAppIconQueue();
        });
    }
  }

  function enqueueAppIcon(item, thumbEl) {
    if (typeof window.myIDE?.fs?.fileIcon !== 'function') return;
    const cacheKey = keyOf(item.path) + ':' + (item.size || 0) + ':' + Math.trunc(item.mtime || 0);
    thumbEl.dataset.iconKey = cacheKey;
    if (appIconCache.has(cacheKey)) {
      const cached = appIconCache.get(cacheKey);
      if (cached) applyAppIcon(thumbEl, cached);
      return;
    }
    let waiters = appIconWaiters.get(cacheKey);
    if (!waiters) {
      waiters = new Set();
      appIconWaiters.set(cacheKey, waiters);
      appIconQueue.push({ cacheKey, path: item.path });
      pumpAppIconQueue();
    }
    waiters.add(thumbEl);
  }

  // ---------- 目录读取（单层 + 有界递归平铺） ----------
  async function readEntries(dirPath, recursive) {
    const readDir = window.myIDE?.fs?.readDir;
    if (typeof readDir !== 'function') return [];
    if (!recursive) {
      const rows = await readDir(dirPath, false);
      return (Array.isArray(rows) ? rows : []).map(it => ({ ...it, subDir: '' }));
    }
    const out = [];
    const MAX_ITEMS = 1500;
    const MAX_DEPTH = 6;
    async function walk(dir, relPrefix, depth) {
      if (depth > MAX_DEPTH || out.length >= MAX_ITEMS) return;
      let rows;
      try { rows = await readDir(dir, false); } catch { return; }
      if (!Array.isArray(rows)) return;
      const dirs = [];
      for (const it of rows) {
        if (out.length >= MAX_ITEMS) break;
        if (it.type === 'dir') dirs.push(it);
        else out.push({ ...it, subDir: relPrefix });
      }
      for (const d of dirs) {
        if (out.length >= MAX_ITEMS) break;
        const nextRel = relPrefix ? relPrefix + '/' + d.name : d.name;
        await walk(d.path, nextRel, depth + 1);
      }
    }
    await walk(dirPath, '', 0);
    return out;
  }

  function ensureState(tab) {
    if (!tab.dirState) {
      const prefs = loadPrefs();
      tab.dirState = {
        rootDir: tab.path,
        currentDir: tab.path,
        filter: 'all',
        recursive: false,
        query: '',
        sort: prefs.sort,
        density: prefs.density,
        selected: new Set(),
        lastKey: '',
      };
    }
    return tab.dirState;
  }

  function buildBreadcrumbSegments(rootDir, currentDir) {
    const projectRoot = window.App?.root ? norm(App.root) : '';
    const normCur = norm(currentDir);
    const normOpened = norm(rootDir);
    let anchor = normOpened;
    if (projectRoot && (normCur.toLowerCase() === projectRoot.toLowerCase() || normCur.toLowerCase().startsWith(projectRoot.toLowerCase() + '/'))) {
      anchor = projectRoot;
    } else if (!normCur.toLowerCase().startsWith(normOpened.toLowerCase() + '/') && normCur.toLowerCase() !== normOpened.toLowerCase()) {
      anchor = normCur;
    }
    const segs = [{ label: baseOf(anchor) || anchor, path: anchor }];
    if (normCur.toLowerCase().startsWith(anchor.toLowerCase() + '/')) {
      const tail = normCur.slice(anchor.length + 1).split('/').filter(Boolean);
      let acc = anchor;
      for (const part of tail) {
        acc = acc + '/' + part;
        segs.push({ label: part, path: acc });
      }
    }
    return segs;
  }

  function openContextMenu(ev, tab, ctx, clickedItem) {
    const menu = document.getElementById('ctx-menu');
    if (!menu) return;
    ev.preventDefault();
    ev.stopPropagation();
    const st = ensureState(tab);
    const k = keyOf(clickedItem.path);
    if (!st.selected.has(k)) {
      st.selected.clear();
      st.selected.add(k);
      st.lastKey = k;
      syncSelectionUI(tab, ctx);
    }
    const byKey = new Map(ctx.visibleItems.map(it => [keyOf(it.path), it]));
    const targets = [...st.selected].map(sk => byKey.get(sk)).filter(Boolean);
    const n = targets.length || 1;
    const single = n === 1 ? (targets[0] || clickedItem) : null;

    menu.innerHTML = '';
    const addItem = (label, fn, danger = false) => {
      const row = document.createElement('div');
      row.className = 'ctx-item' + (danger ? ' danger' : '');
      row.textContent = label;
      row.onclick = () => { menu.classList.add('hidden'); fn(); };
      menu.append(row);
    };
    const addSep = () => {
      const s = document.createElement('div');
      s.className = 'ctx-sep';
      menu.append(s);
    };

    if (single) {
      if (single.type === 'dir') {
        addItem('进入文件夹', () => navigateDir(tab, ctx, single.path));
        addItem('在新标签页中网格打开', () => window.Viewer?.openDir?.(single.path, { newTab: true }));
      } else {
        addItem('打开文件', () => window.Viewer?.openFile?.(single.path, { intent: 'regular' }));
      }
      addSep();
    } else {
      const files = targets.filter(t => t.type === 'file');
      if (files.length) {
        addItem(`打开选中的 ${files.length} 个文件`, () => {
          for (const f of files) window.Viewer?.openFile?.(f.path, { intent: 'regular' });
        });
        addSep();
      }
    }

    addItem(n > 1 ? `复制 ${n} 个完整路径` : '复制完整路径', () => {
      window.MI?.copyText?.(targets.map(t => t.path).join('\n'));
    });
    if (single && typeof window.Tree?.renameItem === 'function') {
      addItem('重命名', () => { window.Tree.renameItem(single); });
    }
    if (single && window.myIDE?.shell?.showInFolder) {
      addItem('在资源管理器中显示', () => { window.myIDE.shell.showInFolder(single.path); });
    }
    if (typeof window.Tree?.trashItems === 'function') {
      addSep();
      addItem(n > 1 ? `将 ${n} 项移到回收站` : '移到系统回收站', async () => {
        await window.Tree.trashItems(targets.map(t => t.path));
        refreshVisible();
      }, true);
    }

    menu.classList.remove('hidden');
    const vw = window.innerWidth, vh = window.innerHeight;
    const rect = menu.getBoundingClientRect();
    menu.style.left = Math.max(6, Math.min(ev.clientX, vw - rect.width - 8)) + 'px';
    menu.style.top = Math.max(6, Math.min(ev.clientY, vh - rect.height - 8)) + 'px';
  }

  async function navigateDir(tab, ctx, nextDir) {
    const st = ensureState(tab);
    st.currentDir = nextDir;
    st.selected.clear();
    st.lastKey = '';
    tab.path = nextDir;
    tab.name = baseOf(nextDir) || nextDir;
    window.Viewer?.syncTabMeta?.(tab);
    await reloadDir(tab, ctx);
  }

  function applyHighlight(tab, ctx, targetPath) {
    if (!targetPath || !ctx || !ctx.root.isConnected) return false;
    const targetKey = keyOf(targetPath);
    const findMatch = (arr) => arr.find(it => keyOf(it.path) === targetKey)
      || arr.find(it => it.type === 'dir' && targetKey.startsWith(keyOf(it.path) + '/'));
    let match = findMatch(ctx.visibleItems || []);
    if (!match) {
      const st = ensureState(tab);
      if ((st.filter !== 'all' || st.query) && findMatch(ctx.items || [])) {
        st.filter = 'all';
        st.query = '';
        if (ctx.searchInput) ctx.searchInput.value = '';
        renderHeaderAndCards(tab, ctx);
        match = findMatch(ctx.visibleItems || []);
      }
    }
    if (!match) return false;
    const st = ensureState(tab);
    const mk = keyOf(match.path);
    st.selected.clear();
    st.selected.add(mk);
    st.lastKey = mk;
    syncSelectionUI(tab, ctx);
    const card = [...ctx.gridEl.querySelectorAll('.dg-card')].find(c => keyOf(c.dataset.path) === mk);
    card?.scrollIntoView?.({ block: 'nearest' });
    return true;
  }

  async function reloadDir(tab, ctx) {
    const st = ensureState(tab);
    const seq = ++ctx.loadSeq;
    ctx.loading = true;
    ctx.refreshBtn.classList.add('spinning');
    try {
      const rows = await readEntries(st.currentDir, st.recursive);
      if (seq !== ctx.loadSeq || !ctx.root.isConnected) return;
      ctx.items = rows;
      const alive = new Set(rows.map(it => keyOf(it.path)));
      for (const sk of [...st.selected]) if (!alive.has(sk)) st.selected.delete(sk);
      renderHeaderAndCards(tab, ctx);
      if (tab.pendingHighlight) {
        const hl = tab.pendingHighlight;
        tab.pendingHighlight = '';
        applyHighlight(tab, ctx, hl);
      }
    } finally {
      if (seq === ctx.loadSeq) {
        ctx.loading = false;
        ctx.refreshBtn.classList.remove('spinning');
      }
    }
  }

  function renderHeaderAndCards(tab, ctx) {
    const st = ensureState(tab);
    const all = ctx.items || [];

    // 1. 面包屑与文件顶条像素对齐（无多余 ↑ 按钮，点击任意上级直接回退）
    const segs = buildBreadcrumbSegments(st.rootDir, st.currentDir);
    ctx.crumbEl.replaceChildren();
    segs.forEach((seg, idx) => {
      if (idx > 0) {
        const sep = document.createElement('span');
        sep.className = 'dg-crumb-sep';
        sep.setAttribute('aria-hidden', 'true');
        sep.innerHTML = ICO_CHEV_R;
        ctx.crumbEl.append(sep);
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dg-crumb-btn' + (idx === 0 ? ' is-root' : '') + (idx === segs.length - 1 ? ' cur' : '');
      btn.textContent = seg.label;
      btn.title = idx === segs.length - 1 ? seg.path + '（点击复制路径）' : seg.path;
      btn.onclick = () => {
        if (keyOf(seg.path) !== keyOf(st.currentDir)) navigateDir(tab, ctx, seg.path);
        else window.MI?.copyText?.(seg.path);
      };
      ctx.crumbEl.append(btn);
    });

    // 2. 类型筛选（至少有 2 种内容类别时才展示）
    const counts = { all: all.length, dir: 0, video: 0, img: 0, app: 0, audio: 0, doc: 0 };
    for (const it of all) {
      const c = categoryOf(it);
      if (counts[c] != null) counts[c]++;
    }
    const defs = [
      ['all', '全部'], ['dir', '文件夹'], ['video', '视频'], ['img', '图片'],
      ['app', '应用'], ['audio', '音频'], ['doc', '文档'],
    ].filter(([k]) => k === 'all' || counts[k] > 0);
    if (!defs.some(([k]) => k === st.filter)) st.filter = 'all';

    ctx.filtersEl.replaceChildren();
    const showFilters = defs.length > 2;
    ctx.filtersEl.hidden = !showFilters;
    ctx.filterSep.hidden = !showFilters;
    if (showFilters) {
      for (const [k, label] of defs) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'dg-chip' + (st.filter === k ? ' active' : '');
        btn.dataset.filter = k;
        btn.append(document.createTextNode(label));
        const nEl = document.createElement('span');
        nEl.className = 'dg-chip-n';
        nEl.textContent = String(counts[k]);
        btn.append(nEl);
        btn.onclick = () => { st.filter = k; renderHeaderAndCards(tab, ctx); };
        ctx.filtersEl.append(btn);
      }
    }

    ctx.recBtn.classList.toggle('on', st.recursive);
    ctx.recBtn.setAttribute('aria-pressed', String(st.recursive));
    ctx.sortSel.value = st.sort;
    for (const b of ctx.densitySeg.querySelectorAll('button')) {
      b.classList.toggle('active', b.dataset.density === st.density);
    }

    renderCards(tab, ctx);
  }

  function bindCardInteractions(card, item, index, list, tab, ctx) {
    const st = ensureState(tab);
    const k = keyOf(item.path);
    card.addEventListener('click', (ev) => {
      if (ev.shiftKey && st.lastKey) {
        const lastIdx = list.findIndex(x => keyOf(x.path) === st.lastKey);
        if (lastIdx >= 0) {
          const lo = Math.min(lastIdx, index), hi = Math.max(lastIdx, index);
          if (!ev.ctrlKey && !ev.metaKey) st.selected.clear();
          for (let i = lo; i <= hi; i++) st.selected.add(keyOf(list[i].path));
        } else { st.selected.clear(); st.selected.add(k); }
      } else if (ev.ctrlKey || ev.metaKey) {
        if (st.selected.has(k)) st.selected.delete(k); else st.selected.add(k);
        st.lastKey = k;
      } else {
        st.selected.clear();
        st.selected.add(k);
        st.lastKey = k;
      }
      syncSelectionUI(tab, ctx);
    });
    card.addEventListener('dblclick', () => {
      if (item.type === 'dir') navigateDir(tab, ctx, item.path);
      else window.Viewer?.openFile?.(item.path, { intent: 'regular' });
    });
    card.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        if (item.type === 'dir') navigateDir(tab, ctx, item.path);
        else window.Viewer?.openFile?.(item.path, { intent: 'regular' });
      }
    });
    card.addEventListener('contextmenu', (ev) => openContextMenu(ev, tab, ctx, item));
  }

  function renderCards(tab, ctx) {
    const st = ensureState(tab);
    const q = st.query.trim().toLowerCase();
    const list = (ctx.items || []).filter((it) => {
      if (st.filter !== 'all' && categoryOf(it) !== st.filter) return false;
      if (q && !it.name.toLowerCase().includes(q) && !(it.subDir && it.subDir.toLowerCase().includes(q))) return false;
      return true;
    });
    list.sort((a, b) => {
      if (a.type === 'dir' && b.type !== 'dir') return -1;
      if (a.type !== 'dir' && b.type === 'dir') return 1;
      if (st.sort === 'size') return (b.size || 0) - (a.size || 0) || a.name.localeCompare(b.name, 'zh-CN');
      if (st.sort === 'mtime') return (b.mtime || 0) - (a.mtime || 0) || a.name.localeCompare(b.name, 'zh-CN');
      return a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
    });
    ctx.visibleItems = list;

    if (ctx.observer) ctx.observer.disconnect();
    const hasIO = typeof IntersectionObserver === 'function';
    const isList = st.density === 'list';

    const hydrateThumb = (card, thumb, item) => {
      const cat = categoryOf(item);
      const ext = extOf(item.name);
      if (cat === 'img') {
        const img = document.createElement('img');
        img.className = 'dg-thumb-img';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.alt = '';
        img.draggable = false;
        img.src = toFileUrl(item.path);
        img.onload = () => thumb.querySelector('.dg-thumb-fallback')?.remove();
        thumb.prepend(img);
      } else if (cat === 'video') {
        enqueueVideoThumb(item, thumb);
      } else if (item.type === 'dir') {
        enqueueDirCount(item, card);
      } else if (NATIVE_ICON_EXTS.has(ext)) {
        enqueueAppIcon(item, thumb);
      }
    };

    ctx.observer = hasIO ? new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const target = entry.target;
        ctx.observer.unobserve(target);
        if (target.__dgItem) hydrateThumb(target.__dgCard, target.__dgThumb || target, target.__dgItem);
      }
    }, { root: ctx.scrollEl, rootMargin: '180px 0px' }) : null;

    ctx.gridEl.className = 'dg-grid ' + (isList ? 'mode-list' : 'size-' + st.density);
    ctx.gridEl.replaceChildren();

    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'dg-empty';
      empty.innerHTML = '<div class="dg-empty-ic">' + ICO_FOLDER_TILE + '</div>'
        + '<div class="dg-empty-title">' + (q || st.filter !== 'all' ? '没有匹配的文件' : '该文件夹暂无可显示项') + '</div>'
        + '<div class="dg-empty-sub">' + (q || st.filter !== 'all' ? '尝试清空筛选条件或开启「含子目录」' : '可从左侧目录树或系统拖入文件') + '</div>';
      ctx.gridEl.append(empty);
      renderFooter(tab, ctx);
      return;
    }

    const toHydrate = [];
    const buildListRow = (item, index) => {
      const k = keyOf(item.path);
      const cat = categoryOf(item);
      const ext = extOf(item.name);
      const card = document.createElement('div');
      card.className = 'dg-card' + (item.type === 'dir' ? ' is-dir' : '') + (st.selected.has(k) ? ' selected' : '');
      card.dataset.path = item.path;
      card.dataset.type = item.type;
      card.tabIndex = 0;

      const thumb = document.createElement('div');
      thumb.className = 'dg-thumb dg-cat-' + cat;
      if (item.type === 'dir') {
        const wrap = document.createElement('div');
        wrap.className = 'dg-icon-wrap is-folder';
        wrap.innerHTML = ICO_FOLDER_TILE;
        thumb.append(wrap);
        toHydrate.push([card, thumb, item]);
      } else if (cat === 'img') {
        const fb = document.createElement('div');
        fb.className = 'dg-thumb-fallback dg-icon-wrap';
        fb.innerHTML = window.App?.ftIcon ? App.ftIcon(item.name) : '';
        thumb.append(fb);
        toHydrate.push([card, thumb, item]);
      } else {
        const wrap = document.createElement('div');
        wrap.className = 'dg-icon-wrap';
        wrap.innerHTML = window.App?.ftIcon ? App.ftIcon(item.name) : '';
        thumb.append(wrap);
        if (NATIVE_ICON_EXTS.has(ext) || cat === 'video') toHydrate.push([card, thumb, item]);
      }

      const info = document.createElement('div');
      info.className = 'dg-info';
      const nameEl = document.createElement('div');
      nameEl.className = 'dg-name';
      nameEl.textContent = item.name;
      nameEl.title = item.subDir ? item.subDir + '/' + item.name : item.name;
      const metaEl = document.createElement('div');
      metaEl.className = 'dg-meta';
      const leftSpan = document.createElement('span');
      leftSpan.className = 'dg-meta-left';
      leftSpan.textContent = item.subDir || formatTime(item.mtime);
      const rightSpan = document.createElement('span');
      rightSpan.className = 'dg-meta-right';
      rightSpan.textContent = item.type === 'dir' ? '' : formatSize(item.size);
      metaEl.append(leftSpan, rightSpan);
      info.append(nameEl, metaEl);
      card.append(thumb, info);
      bindCardInteractions(card, item, index, list, tab, ctx);
      return card;
    };

    if (isList) {
      const frag = document.createDocumentFragment();
      list.forEach((item, index) => frag.append(buildListRow(item, index)));
      ctx.gridEl.append(frag);
    } else {
      const dirEntries = [];
      const fileEntries = [];
      list.forEach((item, index) => {
        if (item.type === 'dir') dirEntries.push([item, index]);
        else fileEntries.push([item, index]);
      });
      const showSectionLabels = dirEntries.length > 0 && fileEntries.length > 0;
      const frag = document.createDocumentFragment();

      if (dirEntries.length) {
        if (showSectionLabels) {
          const lb = document.createElement('div');
          lb.className = 'dg-sec-label';
          lb.textContent = '文件夹';
          frag.append(lb);
        }
        const dirWrap = document.createElement('div');
        dirWrap.className = 'dg-folder-grid';
        for (const [item, index] of dirEntries) {
          const k = keyOf(item.path);
          const card = document.createElement('div');
          card.className = 'dg-card dg-folder-tile is-dir' + (st.selected.has(k) ? ' selected' : '');
          card.dataset.path = item.path;
          card.dataset.type = 'dir';
          card.tabIndex = 0;
          card.title = item.name + (item.mtime ? ' · ' + formatTime(item.mtime) : '');

          const ic = document.createElement('div');
          ic.className = 'dg-folder-ic';
          ic.innerHTML = ICO_FOLDER_TILE;

          const nameEl = document.createElement('div');
          nameEl.className = 'dg-name';
          nameEl.textContent = item.name;

          const countEl = document.createElement('span');
          countEl.className = 'dg-meta-right dg-folder-count';

          card.append(ic, nameEl, countEl);
          bindCardInteractions(card, item, index, list, tab, ctx);
          dirWrap.append(card);
          toHydrate.push([card, card, item]);
        }
        frag.append(dirWrap);
      }

      if (fileEntries.length) {
        if (showSectionLabels) {
          const lb = document.createElement('div');
          lb.className = 'dg-sec-label';
          lb.textContent = '文件';
          frag.append(lb);
        }
        const fileWrap = document.createElement('div');
        fileWrap.className = 'dg-file-grid';
        for (const [item, index] of fileEntries) {
          const k = keyOf(item.path);
          const cat = categoryOf(item);
          const ext = extOf(item.name);
          const isMedia = cat === 'img' || cat === 'video';
          const card = document.createElement('div');
          card.className = 'dg-card dg-file-tile' + (isMedia ? ' is-media' : ' is-icon') + (st.selected.has(k) ? ' selected' : '');
          card.dataset.path = item.path;
          card.dataset.type = 'file';
          card.tabIndex = 0;
          const tipParts = [item.subDir ? item.subDir + '/' + item.name : item.name];
          if (item.size >= 0) tipParts.push(formatSize(item.size));
          if (item.mtime) tipParts.push(formatTime(item.mtime));
          card.title = tipParts.filter(Boolean).join(' · ');

          const thumb = document.createElement('div');
          thumb.className = 'dg-thumb dg-cat-' + cat;
          if (cat === 'img') {
            const fb = document.createElement('div');
            fb.className = 'dg-thumb-fallback dg-icon-wrap';
            fb.innerHTML = window.App?.ftIcon ? App.ftIcon(item.name) : '';
            thumb.append(fb);
            toHydrate.push([card, thumb, item]);
          } else if (cat === 'video') {
            const fb = document.createElement('div');
            fb.className = 'dg-thumb-fallback dg-icon-wrap';
            fb.innerHTML = ICO_VIDEO;
            const play = document.createElement('span');
            play.className = 'dg-play';
            play.innerHTML = ICO_PLAY;
            thumb.append(fb, play);
            toHydrate.push([card, thumb, item]);
          } else if (NATIVE_ICON_EXTS.has(ext)) {
            const wrap = document.createElement('div');
            wrap.className = 'dg-icon-wrap is-native-slot';
            wrap.append(createFileSheetEl(item.name));
            thumb.append(wrap);
            toHydrate.push([card, thumb, item]);
          } else {
            thumb.append(createFileSheetEl(item.name));
          }

          const info = document.createElement('div');
          info.className = 'dg-info';
          const nameEl = document.createElement('div');
          nameEl.className = 'dg-name';
          nameEl.textContent = item.name;
          const subEl = document.createElement('div');
          subEl.className = 'dg-sub';
          subEl.textContent = item.subDir || formatSize(item.size);
          info.append(nameEl, subEl);
          card.append(thumb, info);
          bindCardInteractions(card, item, index, list, tab, ctx);
          fileWrap.append(card);
        }
        frag.append(fileWrap);
      }
      ctx.gridEl.append(frag);
    }

    for (const [card, target, item] of toHydrate) {
      target.__dgItem = item;
      target.__dgCard = card;
      target.__dgThumb = target;
      if (ctx.observer) ctx.observer.observe(target);
      else hydrateThumb(card, target, item);
    }
    renderFooter(tab, ctx);
  }

  function syncSelectionUI(tab, ctx) {
    const st = ensureState(tab);
    for (const card of ctx.gridEl.querySelectorAll('.dg-card')) {
      card.classList.toggle('selected', st.selected.has(keyOf(card.dataset.path)));
    }
    renderFooter(tab, ctx);
  }

  function renderFooter(tab, ctx) {
    const st = ensureState(tab);
    const total = (ctx.visibleItems || []).length;
    const count = st.selected.size;
    if (count > 0) {
      ctx.footStatus.textContent = `已选 ${count} 项 / 共 ${total} 项`;
      ctx.footActs.hidden = false;
      ctx.btnReveal.hidden = count !== 1;
    } else {
      ctx.footStatus.textContent = `共 ${total} 项${st.recursive ? '（含子目录）' : ''}`;
      ctx.footActs.hidden = true;
    }
  }

  function mount(tab, container) {
    release(tab);
    const st = ensureState(tab);
    const root = document.createElement('div');
    root.className = 'dir-grid-view';
    root.tabIndex = -1;

    const head = document.createElement('div');
    head.className = 'dg-head';

    const leftBar = document.createElement('div');
    leftBar.className = 'dg-head-left';
    const crumbEl = document.createElement('div');
    crumbEl.className = 'dg-crumb';
    const filterSep = document.createElement('span');
    filterSep.className = 'dg-ctrl-sep';
    const filtersEl = document.createElement('div');
    filtersEl.className = 'dg-filters';
    leftBar.append(crumbEl, filterSep, filtersEl);

    const rightBar = document.createElement('div');
    rightBar.className = 'dg-controls';

    const searchWrap = document.createElement('div');
    searchWrap.className = 'dg-search-wrap';
    searchWrap.innerHTML = ICO_SEARCH;
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'dg-search';
    searchInput.placeholder = '筛选…';
    searchInput.value = st.query;
    searchInput.setAttribute('aria-label', '筛选当前目录文件名');
    searchWrap.append(searchInput);

    const recBtn = document.createElement('button');
    recBtn.type = 'button';
    recBtn.className = 'dg-toggle';
    recBtn.textContent = '含子目录';
    recBtn.title = '平铺展示当前目录下所有子文件夹的文件';

    const sortSel = document.createElement('select');
    sortSel.className = 'dg-sort';
    sortSel.setAttribute('aria-label', '排序方式');
    sortSel.innerHTML = '<option value="name">名称</option><option value="mtime">时间</option><option value="size">大小</option>';

    const densitySeg = document.createElement('div');
    densitySeg.className = 'dg-seg';
    densitySeg.setAttribute('role', 'group');
    densitySeg.setAttribute('aria-label', '网格密度');
    for (const [d, lb, tip] of [['sm', '小', '紧凑网格'], ['md', '中', '适中网格'], ['lg', '大', '大图网格'], ['list', '列表', '列表视图']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.density = d;
      b.textContent = lb;
      b.title = tip;
      densitySeg.append(b);
    }

    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'dg-icon-btn';
    refreshBtn.title = '刷新目录';
    refreshBtn.setAttribute('aria-label', '刷新目录');
    refreshBtn.innerHTML = ICO_REFRESH;

    rightBar.append(searchWrap, recBtn, sortSel, densitySeg, refreshBtn);
    head.append(leftBar, rightBar);

    const scrollEl = document.createElement('div');
    scrollEl.className = 'dg-scroll';
    const gridEl = document.createElement('div');
    gridEl.className = 'dg-grid';
    scrollEl.append(gridEl);

    const foot = document.createElement('div');
    foot.className = 'dg-foot';
    const footStatus = document.createElement('span');
    footStatus.className = 'dg-foot-status';
    const footActs = document.createElement('div');
    footActs.className = 'dg-foot-acts';
    footActs.hidden = true;
    const mkFootBtn = (label, cls) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dg-foot-btn' + (cls ? ' ' + cls : '');
      b.textContent = label;
      return b;
    };
    const btnOpen = mkFootBtn('打开');
    const btnCopy = mkFootBtn('复制路径');
    const btnReveal = mkFootBtn('资源管理器中显示');
    const btnDel = mkFootBtn('移到回收站', 'danger');
    footActs.append(btnOpen, btnCopy, btnReveal, btnDel);
    foot.append(footStatus, footActs);

    root.append(head, scrollEl, foot);
    container.replaceChildren(root);

    const ctx = {
      root, container, crumbEl, filterSep, searchInput, filtersEl, recBtn, sortSel, densitySeg, refreshBtn,
      scrollEl, gridEl, footStatus, footActs, btnReveal,
      observer: null, loadSeq: 0, loading: false, items: [], visibleItems: [],
    };
    mounted.set(tab, ctx);

    const selectedTargets = () => {
      const byKey = new Map((ctx.visibleItems || []).map(it => [keyOf(it.path), it]));
      return [...st.selected].map(sk => byKey.get(sk)).filter(Boolean);
    };

    searchInput.addEventListener('input', () => { st.query = searchInput.value; renderCards(tab, ctx); });
    recBtn.addEventListener('click', () => { st.recursive = !st.recursive; st.selected.clear(); reloadDir(tab, ctx); });
    sortSel.addEventListener('change', () => { st.sort = sortSel.value; savePrefs({ sort: st.sort }); renderCards(tab, ctx); });
    densitySeg.addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-density]');
      if (!b) return;
      st.density = b.dataset.density;
      savePrefs({ density: st.density });
      renderHeaderAndCards(tab, ctx);
    });
    refreshBtn.addEventListener('click', () => { dirCountCache.clear(); reloadDir(tab, ctx); });

    scrollEl.addEventListener('click', (ev) => {
      if (ev.target === scrollEl || ev.target === gridEl || ev.target.classList?.contains('dg-folder-grid') || ev.target.classList?.contains('dg-file-grid')) {
        if (st.selected.size) { st.selected.clear(); syncSelectionUI(tab, ctx); }
      }
    });

    root.addEventListener('keydown', (ev) => {
      if (ev.target === searchInput) return;
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'a') {
        ev.preventDefault();
        for (const it of ctx.visibleItems) st.selected.add(keyOf(it.path));
        syncSelectionUI(tab, ctx);
      } else if (ev.key === 'Escape' && st.selected.size) {
        st.selected.clear();
        syncSelectionUI(tab, ctx);
      } else if (ev.key === 'Backspace') {
        const segs = buildBreadcrumbSegments(st.rootDir, st.currentDir);
        if (segs.length > 1) { ev.preventDefault(); navigateDir(tab, ctx, segs[segs.length - 2].path); }
      }
    });

    btnOpen.onclick = () => {
      const targets = selectedTargets();
      if (targets.length === 1 && targets[0].type === 'dir') { navigateDir(tab, ctx, targets[0].path); return; }
      for (const t of targets) if (t.type === 'file') window.Viewer?.openFile?.(t.path, { intent: 'regular' });
    };
    btnCopy.onclick = () => {
      const targets = selectedTargets();
      if (targets.length) window.MI?.copyText?.(targets.map(t => t.path).join('\n'));
    };
    btnReveal.onclick = () => {
      const targets = selectedTargets();
      if (targets.length === 1) window.myIDE?.shell?.showInFolder?.(targets[0].path);
    };
    btnDel.onclick = async () => {
      const targets = selectedTargets();
      if (targets.length && typeof window.Tree?.trashItems === 'function') {
        await window.Tree.trashItems(targets.map(t => t.path));
        refreshVisible();
      }
    };

    void reloadDir(tab, ctx);
  }

  function release(tab) {
    const ctx = mounted.get(tab);
    if (!ctx) return;
    ctx.loadSeq++;
    if (ctx.observer) ctx.observer.disconnect();
    mounted.delete(tab);
  }

  function refreshVisible() {
    dirCountCache.clear();
    for (const [tab, ctx] of [...mounted.entries()]) {
      if (!ctx.root.isConnected) { release(tab); continue; }
      void reloadDir(tab, ctx);
    }
  }

  function highlightPath(tab, targetPath) {
    const ctx = mounted.get(tab);
    if (!ctx || !targetPath) {
      if (tab && targetPath) tab.pendingHighlight = targetPath;
      return;
    }
    if (ctx.loading) { tab.pendingHighlight = targetPath; return; }
    applyHighlight(tab, ctx, targetPath);
  }

  function navigateTo(tab, nextDir, targetPath) {
    const ctx = mounted.get(tab);
    if (!ctx) {
      if (tab && targetPath) tab.pendingHighlight = targetPath;
      return;
    }
    if (targetPath) tab.pendingHighlight = targetPath;
    void navigateDir(tab, ctx, nextDir);
  }

  return { mount, release, refreshVisible, highlightPath, navigateTo, formatDuration, formatSize };
})();
window.DirGrid = DirGrid;
