// dir-grid.js —— 文件夹网格浏览视图（挂载在 Viewer 的只读目录标签页 mode='dir'）
// 设计要点：
//   · 单行极简控制条（合并面包屑、筛选、搜索、含子目录、排序、密度），消除多行工具栏堆叠；
//   · 卡片真实内容预览提升辨识度：
//       - 文件夹：视口懒加载真实子项数 + 图片拼贴（含图目录）或前 4 项内容速览；
//       - Markdown / 文本 / 代码：视口懒加载正文前数行微缩文档页预览；
//       - 图片 / 视频 / 原生应用：视口懒加载真实缩略图、首帧时长与 Windows 原生图标。
const DirGrid = (() => {
  const PREFS_KEY = 'myide-dir-grid-prefs:v1';
  const IMG_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg']);
  const VIDEO_EXTS = new Set(['mp4', 'webm', 'ogv', 'm4v', 'mkv', 'mov', 'avi', 'wmv', 'flv']);
  const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus', 'wma']);
  const APP_EXTS = new Set(['exe', 'msi', 'lnk', 'url', 'appref-ms', 'apk', 'aab']);
  const NATIVE_ICON_EXTS = new Set(['exe', 'msi', 'lnk', 'ico', 'url', 'appref-ms']);
  const MD_EXTS = new Set(['md', 'markdown']);
  const TEXT_PREVIEW_EXTS = new Set([
    'md', 'markdown', 'txt', 'log', 'json', 'yaml', 'yml', 'toml', 'xml', 'ini', 'env', 'csv',
    'js', 'mjs', 'cjs', 'ts', 'jsx', 'tsx', 'vue', 'svelte', 'html', 'htm', 'css', 'scss', 'less',
    'py', 'java', 'kt', 'go', 'rs', 'c', 'cpp', 'h', 'sql', 'sh', 'bat', 'cmd', 'ps1',
  ]);
  const DOC_EXTS = new Set([
    ...TEXT_PREVIEW_EXTS, 'pdf', 'docx', 'doc', 'rtf', 'odt', 'xlsx', 'xls', 'pptx', 'ppt',
    'epub', 'cbz', 'cbr', 'db', 'sqlite', 'sqlite3',
  ]);

  const ICO_SEARCH = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="6.8" cy="6.8" r="4"/><path d="m10 10 3.5 3.5"/></svg>';
  const ICO_REFRESH = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 3.2v3.2H9.8"/></svg>';
  const ICO_FOLDER = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.8 4h4l1.2 1.6h7.2v6.9a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z"/></svg>';
  const ICO_PLAY = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path class="fill" d="M5 3.2v9.6L12.2 8z"/></svg>';
  const ICO_VIDEO = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="3.6" width="8.6" height="8.8" rx="1.4"/><path d="M10.8 7.1l3-1.7v5.2l-3-1.7"/></svg>';
  const ICO_UP = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 12.5V3.8M4.2 7.4L8 3.6l3.8 3.8"/></svg>';
  const ICO_CHEV_R = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5"/></svg>';

  const mounted = new Map();
  const videoThumbCache = new Map();
  const appIconCache = new Map();
  const dirPeekCache = new Map();   // key -> { total, dirs, files, images, sample }
  const textPeekCache = new Map();  // key -> { kind, title, lines, empty }

  const videoQueue = [];
  const videoQueuedKeys = new Set();
  let videoBusy = false;

  const appIconQueue = [];
  const appIconWaiters = new Map();
  let appIconActive = 0;

  const dirPeekQueue = [];
  const dirPeekWaiters = new Map();
  let dirPeekActive = 0;

  const textPeekQueue = [];
  const textPeekWaiters = new Map();
  let textPeekActive = 0;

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
  function badgeColorFor(item) {
    const ext = extOf(item.name);
    if (item.type === 'dir') return 'var(--accent)';
    if (ext === 'apk' || ext === 'aab') return '#7ec699';
    if (NATIVE_ICON_EXTS.has(ext)) return '#61afef';
    if (ext === 'docx' || ext === 'doc' || ext === 'rtf' || ext === 'odt') return '#5b9bd5';
    if (ext === 'pdf') return '#e06c75';
    if (ext === 'pptx' || ext === 'ppt') return '#d19a66';
    if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') return '#56b6c2';
    if (ext === 'db' || ext === 'sqlite' || ext === 'sqlite3' || ext === 'sql') return '#e5c07b';
    if (ext === 'zip' || ext === 'rar' || ext === '7z' || ext === 'tar' || ext === 'gz') return '#c678dd';
    if (ext === 'epub' || ext === 'cbz' || ext === 'cbr') return '#b392f0';
    if (AUDIO_EXTS.has(ext)) return '#c9a227';
    if (MD_EXTS.has(ext)) return '#7c9cf5';
    if (VIDEO_EXTS.has(ext)) return '#e08fb0';
    if (IMG_EXTS.has(ext)) return '#98c379';
    return 'var(--text-dim)';
  }

  // ---------- 1. 文件夹内容速览（子项列表 / 图片拼贴 + 真实计数） ----------
  function applyDirPeek(card, thumbEl, peek, isList) {
    if (!card || !card.isConnected || !thumbEl || !thumbEl.isConnected || !peek) return;
    const rightMeta = card.querySelector('.dg-meta-right');
    if (rightMeta) {
      if (peek.total === 0) rightMeta.textContent = '空文件夹';
      else if (peek.dirs > 0 && peek.files > 0) rightMeta.textContent = `${peek.dirs} 目录 · ${peek.files} 文件`;
      else rightMeta.textContent = `${peek.total} 项`;
    }
    if (isList) return;
    if (peek.total === 0) {
      thumbEl.classList.add('is-empty-dir');
      return;
    }
    if (peek.images.length >= 2) {
      const collage = document.createElement('div');
      collage.className = 'dg-collage count-' + Math.min(4, peek.images.length);
      for (const imgPath of peek.images.slice(0, 4)) {
        const img = document.createElement('img');
        img.src = toFileUrl(imgPath);
        img.loading = 'lazy';
        img.decoding = 'async';
        img.alt = '';
        img.draggable = false;
        collage.append(img);
      }
      const badge = document.createElement('span');
      badge.className = 'dg-dur';
      badge.textContent = peek.total + ' 项';
      thumbEl.replaceChildren(collage, badge);
      return;
    }
    const list = document.createElement('div');
    list.className = 'dg-dir-peek';
    for (const child of peek.sample.slice(0, 4)) {
      const row = document.createElement('div');
      row.className = 'dg-peek-row';
      const dot = document.createElement('span');
      dot.className = 'dg-peek-dot' + (child.type === 'dir' ? ' is-dir' : '');
      dot.style.background = badgeColorFor(child);
      const nm = document.createElement('span');
      nm.className = 'dg-peek-nm';
      nm.textContent = child.name;
      row.append(dot, nm);
      list.append(row);
    }
    if (peek.total > 4) {
      const more = document.createElement('div');
      more.className = 'dg-peek-more';
      more.textContent = `+${peek.total - 4} 项`;
      list.append(more);
    }
    thumbEl.replaceChildren(list);
  }

  function pumpDirPeekQueue() {
    while (dirPeekActive < 4 && dirPeekQueue.length) {
      const { cacheKey, path } = dirPeekQueue.shift();
      dirPeekActive++;
      Promise.resolve(window.myIDE?.fs?.readDir?.(path, false))
        .then((rows) => {
          const list = Array.isArray(rows) ? rows : [];
          let dirs = 0, files = 0;
          const images = [];
          const sorted = list.slice().sort((a, b) => {
            if (a.type === 'dir' && b.type !== 'dir') return -1;
            if (a.type !== 'dir' && b.type === 'dir') return 1;
            return a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
          });
          for (const it of sorted) {
            if (it.type === 'dir') dirs++;
            else {
              files++;
              if (images.length < 4 && IMG_EXTS.has(extOf(it.name))) images.push(it.path);
            }
          }
          return { total: list.length, dirs, files, images, sample: sorted.slice(0, 4) };
        })
        .catch(() => null)
        .then((peek) => {
          if (peek) {
            if (dirPeekCache.size >= 200) dirPeekCache.delete(dirPeekCache.keys().next().value);
            dirPeekCache.set(cacheKey, peek);
          }
          const targets = dirPeekWaiters.get(cacheKey);
          dirPeekWaiters.delete(cacheKey);
          if (peek && targets) {
            for (const { card, thumbEl, isList } of targets) {
              if (thumbEl.dataset.dirPeekKey === cacheKey) applyDirPeek(card, thumbEl, peek, isList);
            }
          }
        })
        .finally(() => {
          dirPeekActive--;
          pumpDirPeekQueue();
        });
    }
  }

  function enqueueDirPeek(item, card, thumbEl, isList) {
    if (typeof window.myIDE?.fs?.readDir !== 'function') return;
    const cacheKey = keyOf(item.path) + ':' + Math.trunc(item.mtime || 0);
    thumbEl.dataset.dirPeekKey = cacheKey;
    if (dirPeekCache.has(cacheKey)) {
      applyDirPeek(card, thumbEl, dirPeekCache.get(cacheKey), isList);
      return;
    }
    let waiters = dirPeekWaiters.get(cacheKey);
    if (!waiters) {
      waiters = [];
      dirPeekWaiters.set(cacheKey, waiters);
      dirPeekQueue.push({ cacheKey, path: item.path });
      pumpDirPeekQueue();
    }
    waiters.push({ card, thumbEl, isList });
  }

  // ---------- 2. 文本 / Markdown / 代码微缩文档页预览 ----------
  function parseTextPeek(content, ext) {
    let raw = String(content || '').replace(/^\uFEFF/, '');
    const isMd = MD_EXTS.has(ext);
    if (isMd && raw.startsWith('---')) {
      const end = raw.indexOf('\n---', 3);
      if (end > 0 && end < 1200) raw = raw.slice(end + 4);
    }
    const rawLines = raw.split(/\r?\n/).map(l => l.trimEnd());
    const clean = [];
    let title = '';
    for (const line of rawLines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (isMd && !title && /^#{1,3}\s+/.test(trimmed)) {
        title = trimmed.replace(/^#{1,6}\s+/, '').replace(/[*_`~]/g, '').slice(0, 64);
        continue;
      }
      const readable = isMd
        ? trimmed.replace(/^#{1,6}\s+/, '').replace(/^[-*+]\s+\[[ xX]\]\s+/, '☐ ').replace(/^[-*+]\s+/, '· ').replace(/!\[[^\]]*\]\([^)]*\)/g, '[图片]').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '')
        : line;
      if (readable.trim()) clean.push(readable.slice(0, 96));
      if (clean.length >= (title ? 5 : 6)) break;
    }
    if (!title && !clean.length) return { kind: isMd ? 'md' : 'code', title: '', lines: [], empty: true };
    return { kind: isMd ? 'md' : 'code', title, lines: clean, empty: false };
  }

  function applyTextPeek(thumbEl, peek, ext) {
    if (!thumbEl || !thumbEl.isConnected || !peek) return;
    if (peek.empty) {
      let tag = thumbEl.querySelector('.dg-dir-empty-tag');
      if (!tag) {
        tag = document.createElement('span');
        tag.className = 'dg-dir-empty-tag';
        tag.textContent = '空文档';
        thumbEl.append(tag);
      }
      return;
    }
    const sheet = document.createElement('div');
    sheet.className = 'dg-doc-sheet' + (peek.kind === 'code' ? ' is-code' : '');
    if (peek.title) {
      const h = document.createElement('div');
      h.className = 'dg-doc-h';
      h.textContent = peek.title;
      sheet.append(h);
    }
    for (const line of peek.lines) {
      const p = document.createElement('div');
      p.className = 'dg-doc-line';
      p.textContent = line;
      sheet.append(p);
    }
    const nodes = [sheet];
    if (ext) {
      const kind = document.createElement('span');
      kind.className = 'dg-kind';
      kind.textContent = ext.toUpperCase();
      nodes.push(kind);
    }
    thumbEl.replaceChildren(...nodes);
  }

  function pumpTextPeekQueue() {
    while (textPeekActive < 4 && textPeekQueue.length) {
      const { cacheKey, path, ext } = textPeekQueue.shift();
      textPeekActive++;
      Promise.resolve(window.myIDE?.fs?.readFile?.(path))
        .then((res) => {
          if (!res || res.error || res.binary || res.tooLarge || typeof res.content !== 'string') return null;
          return parseTextPeek(res.content.slice(0, 4096), ext);
        })
        .catch(() => null)
        .then((peek) => {
          if (peek) {
            if (textPeekCache.size >= 200) textPeekCache.delete(textPeekCache.keys().next().value);
            textPeekCache.set(cacheKey, peek);
          }
          const targets = textPeekWaiters.get(cacheKey);
          textPeekWaiters.delete(cacheKey);
          if (peek && targets) {
            for (const thumbEl of targets) {
              if (thumbEl.dataset.textPeekKey === cacheKey) applyTextPeek(thumbEl, peek, ext);
            }
          }
        })
        .finally(() => {
          textPeekActive--;
          pumpTextPeekQueue();
        });
    }
  }

  function enqueueTextPeek(item, thumbEl) {
    if (typeof window.myIDE?.fs?.readFile !== 'function') return;
    if (typeof item.size === 'number' && item.size > 512 * 1024) return;
    const ext = extOf(item.name);
    const cacheKey = keyOf(item.path) + ':' + (item.size || 0) + ':' + Math.trunc(item.mtime || 0);
    thumbEl.dataset.textPeekKey = cacheKey;
    if (textPeekCache.has(cacheKey)) {
      applyTextPeek(thumbEl, textPeekCache.get(cacheKey), ext);
      return;
    }
    let waiters = textPeekWaiters.get(cacheKey);
    if (!waiters) {
      waiters = [];
      textPeekWaiters.set(cacheKey, waiters);
      textPeekQueue.push({ cacheKey, path: item.path, ext });
      pumpTextPeekQueue();
    }
    waiters.push(thumbEl);
  }

  // ---------- 3. 视频抽帧 & 原生应用图标 ----------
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
    const wrap = thumbEl.querySelector('.dg-icon-wrap');
    if (!wrap) return;
    const img = document.createElement('img');
    img.className = 'dg-native-img';
    img.src = dataUrl;
    img.alt = '';
    img.draggable = false;
    wrap.replaceChildren(img);
    wrap.classList.add('has-native');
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

    // 1. 面包屑（仅在有多层或作为当前定位时展示，不重复叠加顶部文件条）
    const segs = buildBreadcrumbSegments(st.rootDir, st.currentDir);
    ctx.crumbEl.replaceChildren();
    if (segs.length > 1) {
      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'dg-up-btn';
      upBtn.title = '返回上级目录 (Backspace)';
      upBtn.setAttribute('aria-label', '返回上级目录');
      upBtn.innerHTML = ICO_UP;
      upBtn.onclick = () => navigateDir(tab, ctx, segs[segs.length - 2].path);
      ctx.crumbEl.append(upBtn);
    }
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
      btn.className = 'dg-crumb-btn' + (idx === segs.length - 1 ? ' cur' : '');
      btn.textContent = seg.label;
      btn.title = idx === segs.length - 1 ? seg.path + '（点击复制路径）' : seg.path;
      btn.onclick = () => {
        if (keyOf(seg.path) !== keyOf(st.currentDir)) navigateDir(tab, ctx, seg.path);
        else window.MI?.copyText?.(seg.path);
      };
      ctx.crumbEl.append(btn);
    });

    // 2. 类型筛选（至少有 2 种内容类别时才展示，避免单一类型目录占空间）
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
        enqueueDirPeek(item, card, thumb, isList);
      } else if (NATIVE_ICON_EXTS.has(ext)) {
        enqueueAppIcon(item, thumb);
      } else if (!isList && TEXT_PREVIEW_EXTS.has(ext)) {
        enqueueTextPeek(item, thumb);
      }
    };

    ctx.observer = hasIO ? new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const thumb = entry.target;
        ctx.observer.unobserve(thumb);
        if (thumb.__dgItem) hydrateThumb(thumb.__dgCard, thumb, thumb.__dgItem);
      }
    }, { root: ctx.scrollEl, rootMargin: '180px 0px' }) : null;

    ctx.gridEl.className = 'dg-grid ' + (st.density === 'list' ? 'mode-list' : 'size-' + st.density);
    ctx.gridEl.replaceChildren();

    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'dg-empty';
      empty.innerHTML = '<div class="dg-empty-ic">' + ICO_FOLDER + '</div>'
        + '<div class="dg-empty-title">' + (q || st.filter !== 'all' ? '没有匹配的文件' : '该文件夹暂无可显示项') + '</div>'
        + '<div class="dg-empty-sub">' + (q || st.filter !== 'all' ? '尝试清空筛选条件或开启「含子目录」' : '可从左侧目录树或系统拖入文件') + '</div>';
      ctx.gridEl.append(empty);
      renderFooter(tab, ctx);
      return;
    }

    const frag = document.createDocumentFragment();
    const toHydrate = [];
    list.forEach((item, index) => {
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
      thumb.__dgItem = item;
      thumb.__dgCard = card;

      if (cat === 'img') {
        const fb = document.createElement('div');
        fb.className = 'dg-thumb-fallback dg-icon-wrap';
        fb.style.setProperty('--dg-ic-color', '#98c379');
        fb.innerHTML = window.App?.ftIcon ? App.ftIcon(item.name) : '';
        thumb.append(fb);
        if (ext) {
          const kind = document.createElement('span');
          kind.className = 'dg-kind';
          kind.textContent = ext.toUpperCase();
          thumb.append(kind);
        }
        toHydrate.push([card, thumb, item]);
      } else if (cat === 'video') {
        const fb = document.createElement('div');
        fb.className = 'dg-thumb-fallback dg-icon-wrap';
        fb.style.setProperty('--dg-ic-color', '#e08fb0');
        fb.innerHTML = ICO_VIDEO;
        const play = document.createElement('span');
        play.className = 'dg-play';
        play.innerHTML = ICO_PLAY;
        const kind = document.createElement('span');
        kind.className = 'dg-kind';
        kind.textContent = (ext || 'VIDEO').toUpperCase();
        thumb.append(fb, kind, play);
        toHydrate.push([card, thumb, item]);
      } else if (item.type === 'dir') {
        const wrap = document.createElement('div');
        wrap.className = 'dg-icon-wrap';
        wrap.style.setProperty('--dg-ic-color', 'var(--accent)');
        wrap.innerHTML = ICO_FOLDER;
        thumb.append(wrap);
        toHydrate.push([card, thumb, item]);
      } else {
        const color = badgeColorFor(item);
        const wrap = document.createElement('div');
        wrap.className = 'dg-icon-wrap';
        wrap.style.setProperty('--dg-ic-color', color);
        wrap.innerHTML = window.App?.ftIcon ? App.ftIcon(item.name) : '';
        thumb.append(wrap);
        if (ext) {
          const kind = document.createElement('span');
          kind.className = 'dg-kind';
          kind.textContent = ext.toUpperCase();
          thumb.append(kind);
        }
        if (NATIVE_ICON_EXTS.has(ext) || (!isList && TEXT_PREVIEW_EXTS.has(ext))) {
          toHydrate.push([card, thumb, item]);
        }
      }

      const info = document.createElement('div');
      info.className = 'dg-info';
      const nameRow = document.createElement('div');
      nameRow.className = 'dg-name-row';
      if (item.type === 'dir') {
        const fi = document.createElement('span');
        fi.className = 'dg-dir-mini-ic';
        fi.innerHTML = ICO_FOLDER;
        nameRow.append(fi);
      }
      const nameEl = document.createElement('div');
      nameEl.className = 'dg-name';
      nameEl.textContent = item.name;
      nameEl.title = item.subDir ? item.subDir + '/' + item.name : item.name;
      nameRow.append(nameEl);

      const metaEl = document.createElement('div');
      metaEl.className = 'dg-meta';
      const leftSpan = document.createElement('span');
      leftSpan.className = 'dg-meta-left';
      leftSpan.textContent = item.subDir || formatTime(item.mtime);
      if (item.subDir) leftSpan.title = item.subDir;
      const rightSpan = document.createElement('span');
      rightSpan.className = 'dg-meta-right';
      rightSpan.textContent = item.type === 'dir' ? '' : formatSize(item.size);
      metaEl.append(leftSpan, rightSpan);
      info.append(nameRow, metaEl);
      card.append(thumb, info);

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
      frag.append(card);
    });
    ctx.gridEl.append(frag);
    for (const [card, thumb, item] of toHydrate) {
      if (ctx.observer) ctx.observer.observe(thumb);
      else hydrateThumb(card, thumb, item);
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

    // 单行紧凑工具条：左（面包屑 + 类型筛选）| 右（搜索 + 含子目录 + 排序 + 密度 + 刷新）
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
    refreshBtn.addEventListener('click', () => { dirPeekCache.clear(); textPeekCache.clear(); reloadDir(tab, ctx); });

    scrollEl.addEventListener('click', (ev) => {
      if (ev.target === scrollEl || ev.target === gridEl) {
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
    dirPeekCache.clear();
    textPeekCache.clear();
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
