// study.js —— 视频学习工作台（本地视频 + B 站跨标签联动 + 速记 + 同步字幕流 + C2 极简界面）
const StudyPanel = (() => {
  const LS_KEY = 'myide-study-state:v1';
  const RECENT_LS_KEY = 'myide-study-recent:v1';
  const AUDIO_LS_KEY = 'myide-study-audio:v1';
  const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
  const MAX_RECENT = 10;
  const STARTER_DRAWIO = `<mxfile host="MyIDE"><diagram id="study-arch" name="知识结构图"><mxGraphModel dx="1000" dy="620" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="827" pageHeight="1169"><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="n1" value="核心主题" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;" vertex="1" parent="1"><mxGeometry x="280" y="60" width="180" height="50" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>`;

  const IC = (d) => `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${d}</svg>`;
  const SVG = {
    history: IC('<circle cx="8" cy="8" r="5.5"/><path d="M8 4.8v3.4l2.2 1.3"/>'),
    subtitle: IC('<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M4.5 9.8h4M10 9.8h1.5M4.5 7.2h2.2M8.2 7.2h3.3"/>'),
    video: IC('<rect x="2" y="3.2" width="12" height="9.6" rx="1.5"/><path d="M6.6 5.9l3.8 2.1-3.8 2.1z"/>'),
    folder: IC('<path d="M2 4.2h4l1.2 1.4h6.8v6.2a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/>'),
    browser: IC('<circle cx="8" cy="8" r="5.6"/><path d="M2.6 8h10.8M8 2.4c1.6 1.6 1.6 9.6 0 11.2M8 2.4c-1.6 1.6-1.6 9.6 0 11.2"/>'),
    sync: IC('<path d="M13 8a5 5 0 0 1-8.5 3.5M3 8a5 5 0 0 1 8.5-3.5"/><path d="M11.6 2.6v2.2H9.4M4.4 13.4v-2.2h2.2"/>'),
    back5: IC('<path d="M9.6 4.2 5.6 8l4 3.8"/>'),
    fwd5: IC('<path d="M6.4 4.2 10.4 8l-4 3.8"/>'),
    play: IC('<path d="M5.2 3.8l7 4.2-7 4.2z"/>'),
    pause: IC('<path d="M5.4 3.8v8.4M10.6 3.8v8.4"/>'),
    volOn: IC('<path d="M2.8 6.4h2.4l3-2.4v8l-3-2.4H2.8z"/><path d="M10.6 5.6a3.4 3.4 0 0 1 0 4.8M12.3 4a5.6 5.6 0 0 1 0 8"/>'),
    volOff: IC('<path d="M2.8 6.4h2.4l3-2.4v8l-3-2.4H2.8z"/><path d="M10.6 6l3.2 4M13.8 6l-3.2 4"/>'),
    pip: IC('<rect x="2" y="3" width="12" height="10" rx="1.4"/><rect x="7.4" y="7.2" width="5" height="3.8" rx=".7"/>'),
    camera: IC('<path d="M2.4 5.2h2.2l1-1.6h4.8l1 1.6h2.2v7.2a1 1 0 0 1-1 1H3.4a1 1 0 0 1-1-1z"/><circle cx="8" cy="8.6" r="2.1"/>'),
    spark: IC('<path d="M8 2.2l1.2 3.4L12.6 6.8 9.2 8 8 11.4 6.8 8 3.4 6.8l3.4-1.2z"/><path d="M12.4 10.8l.5 1.4 1.4.5-1.4.5-.5 1.4-.5-1.4-1.4-.5 1.4-.5z"/>'),
    note: IC('<path d="M3.5 2.5h6.6l2.4 2.4v8.6H3.5z"/><path d="M5.5 7.4h5M5.5 10h3.6"/>'),
    diagram: IC('<rect x="2.4" y="2.6" width="4.4" height="3.2" rx=".8"/><rect x="9.2" y="10.2" width="4.4" height="3.2" rx=".8"/><path d="M6.8 4.2h2.2v7.6h.2"/>'),
    frame: IC('<rect x="2.2" y="3" width="11.6" height="10" rx="1.3"/><circle cx="5.6" cy="6.2" r="1"/><path d="M2.6 11.6l3.4-3.2 2.4 2.2 2.1-1.8 3 2.8"/>'),
    search: IC('<circle cx="7" cy="7" r="4.3"/><path d="M10.3 10.3l3.3 3.3"/>'),
    clear: IC('<path d="M4.6 4.6l6.8 6.8M11.4 4.6l-6.8 6.8"/>'),
    follow: IC('<path d="M8 3v7.6M4.8 7.6 8 10.8l3.2-3.2M3.6 13.2h8.8"/>'),
    enter: IC('<path d="M12.2 4.2v4.4a1.2 1.2 0 0 1-1.2 1.2H4.2"/><path d="M6.4 7.4 4 9.8l2.4 2.4"/>'),
  };

  const state = {
    mode: 'local', // 'local' | 'bilibili'
    sourcePath: '',
    biliUrl: '',
    title: '',
    currentTime: 0,
    duration: 0,
    paused: true,
    speed: 1,
    muted: false,
    volume: 1,
    cues: [], // [{ from, to, text }]
    subtitleSource: '',
    biliLanguage: '',
    biliLanguages: [], // [{ id, name }]
    withFrame: true,
    notesRelPath: 'notes.md',
    diagramRelPath: 'study-diagram.drawio',
    filter: '',
    lastFrameRelPath: '',
    lastFrameTime: '',
    lastFrameDataUrl: '',
    frameCount: 0,
  };

  let initialized = false;
  let visible = false;
  let biliPollTimer = null;
  let stateRevision = 0;
  let projectLoadSeq = 0;
  let subFetching = false;
  let lastSubError = null; // { message, errorCode }
  let biliConnState = 'idle'; // 'idle' | 'linked' | 'paused' | 'no-video' | 'error'

  let autoFollow = true;
  let lastActiveCueIdx = -1;
  let lastScrollTop = 0;
  let programmaticScrollUntil = 0;
  let programmaticTargetTop = null;
  let programmaticDir = 0;

  let recentStudies = [];
  let recentMenuOpen = false;
  let recentSelectedIdx = -1;

  let rootEl = null;
  let videoEl = null;
  let localBarEl = null;
  let localNameEl = null;
  let timelineEl = null;
  let timeEl = null;
  let playBtn = null;
  let speedBtn = null;
  let localCtrlsEl = null;
  let muteBtn = null;
  let volumeSliderEl = null;
  let pipBtn = null;
  let subSectionEl = null;
  let subListEl = null;
  let subMetaEl = null;
  let subSearchEl = null;
  let subClearEl = null;
  let followPillEl = null;
  let statusEl = null;
  let urlInputEl = null;
  let biliConnDotEl = null;
  let biliTitleEl = null;
  let biliMetaEl = null;
  let biliSyncBtn = null;
  let biliFetchSubBtn = null;
  let biliOpenBrowserBtn = null;
  let biliLangSelectEl = null;
  let biliThumbBtn = null;
  let biliThumbImg = null;
  let biliThumbLabel = null;
  let biliThumbSub = null;
  let emptyVideoEl = null;
  let videoWrapEl = null;
  let biliCardEl = null;
  let withFrameCb = null;
  let quickNoteTsEl = null;
  let quickNoteInputEl = null;
  let frameCountEl = null;
  let openLastFrameBtn = null;
  let recentBtn = null;
  let recentDotEl = null;
  let recentPopEl = null;
  let recentListEl = null;
  const listeners = new Set();

  function projectRoot() {
    return window.App?.root || '';
  }

  function normPath(p) {
    return String(p || '').replace(/\//g, '\\').toLowerCase();
  }

  function joinPath(base, rel) {
    const cleanBase = String(base || '').replace(/[\\/]+$/, '');
    const cleanRel = String(rel || '').replace(/^[\\/]+/, '').replace(/\//g, '\\');
    return cleanBase ? `${cleanBase}\\${cleanRel}` : cleanRel;
  }

  function toRelPath(absPath) {
    const root = projectRoot();
    if (!root || !absPath) return absPath || '';
    const nRoot = root.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    const nAbs = String(absPath).replace(/\\/g, '/');
    if (nAbs.toLowerCase().startsWith(nRoot + '/')) {
      return nAbs.slice(nRoot.length + 1);
    }
    return absPath;
  }

  function toFileUrl(absPath) {
    const raw = String(absPath || '').trim();
    if (!raw) return '';
    if (/^(?:file:|blob:|https?:|data:)/i.test(raw)) return raw;
    const normalized = raw.replace(/\\/g, '/');
    const prefix = /^[a-zA-Z]:\//.test(normalized) ? 'file:///' : 'file://';
    return prefix + normalized.split('/').map((seg, i) => (i === 0 && /^[a-zA-Z]:$/.test(seg) ? seg : encodeURIComponent(seg))).join('/');
  }

  function formatTime(sec) {
    const total = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mm = String(m).padStart(2, '0');
    const ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function formatSpeed(val) {
    const n = Number(val) || 1;
    return n.toFixed(n % 1 === 0 ? 1 : 2) + 'x';
  }

  function normalizeBiliInput(raw) {
    const u = String(raw || '').trim();
    if (!u) return '';
    if (/^https?:\/\//i.test(u)) return u;
    if (/^BV[0-9A-Za-z]{10}/i.test(u)) return `https://www.bilibili.com/video/${u}`;
    return `https://${u}`;
  }

  function biliVideoKey(rawUrl) {
    try {
      const u = new URL(normalizeBiliInput(rawUrl));
      const m = /^\/video\/(BV[0-9A-Za-z]{10})(?:\/|$)/i.exec(u.pathname);
      if (!m) return '';
      const p = Number(u.searchParams.get('p') || 1);
      return `${m[1]}?p=${Number.isFinite(p) && p > 0 ? p : 1}`;
    } catch {
      return '';
    }
  }

  function normalizeLanguages(list) {
    if (!Array.isArray(list)) return [];
    return list
      .map((item) => {
        const id = String(item?.id ?? item?.lan ?? '').trim();
        if (!id) return null;
        const name = String(item?.name ?? item?.lan_doc ?? id).trim();
        return { id, name };
      })
      .filter(Boolean);
  }

  function parseTimestampToken(raw) {
    const cleaned = String(raw || '').trim().replace(',', '.');
    const parts = cleaned.split(':').map(Number);
    if (parts.some((n) => !Number.isFinite(n))) return NaN;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 1) return parts[0];
    return NaN;
  }

  function parseSubtitleText(rawText, ext = '') {
    const text = String(rawText || '').replace(/^\uFEFF/, '').trim();
    if (!text) return [];
    const lowerExt = String(ext || '').toLowerCase();

    if (lowerExt === 'json' || text.startsWith('{') || text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.cues)
            ? parsed.cues
            : Array.isArray(parsed?.body)
              ? parsed.body
              : [];
        const cues = list
          .map((item) => {
            const from = Number(item?.from ?? item?.start ?? 0);
            const to = Number(item?.to ?? item?.end ?? from);
            const content = String(item?.text ?? item?.content ?? '').replace(/\s+/g, ' ').trim();
            if (!content || !Number.isFinite(from) || from < 0) return null;
            return { from: Math.round(from * 100) / 100, to: Math.round(Math.max(from, Number.isFinite(to) ? to : from) * 100) / 100, text: content };
          })
          .filter(Boolean);
        if (cues.length) return cues;
      } catch {}
    }

    const blocks = text.replace(/\r\n/g, '\n').split(/\n{2,}/);
    const srtCues = [];
    for (const block of blocks) {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      if (!lines.length || /^WEBVTT/i.test(lines[0])) continue;
      const timeIdx = lines.findIndex((l) => l.includes('-->'));
      if (timeIdx < 0) continue;
      const [startRaw, endRaw] = lines[timeIdx].split('-->').map((s) => s.trim().split(/\s+/)[0]);
      const from = parseTimestampToken(startRaw);
      const to = parseTimestampToken(endRaw);
      const body = lines.slice(timeIdx + 1).join(' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      if (Number.isFinite(from) && body) {
        srtCues.push({ from: Math.round(from * 100) / 100, to: Math.round((Number.isFinite(to) ? Math.max(from, to) : from) * 100) / 100, text: body });
      }
    }
    if (srtCues.length) return srtCues;

    const lineCues = [];
    for (const line of text.split(/\r?\n/)) {
      const mRange = /^\[([0-9:.]+)\s*(?:→|->|-)\s*([0-9:.]+)\]\s*(.+)$/.exec(line.trim());
      if (mRange) {
        const from = parseTimestampToken(mRange[1]);
        const to = parseTimestampToken(mRange[2]);
        if (Number.isFinite(from)) {
          lineCues.push({ from, to: Number.isFinite(to) ? Math.max(from, to) : from, text: mRange[3].trim() });
        }
        continue;
      }
      const mSingle = /^\[([0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?)\]\s*(.+)$/.exec(line.trim());
      if (mSingle) {
        const from = parseTimestampToken(mSingle[1]);
        if (Number.isFinite(from)) {
          lineCues.push({ from, to: from + 4, text: mSingle[2].trim() });
        }
      }
    }
    return lineCues;
  }

  function findActiveCueIndex(sec) {
    if (!state.cues.length) return -1;
    let best = 0;
    for (let i = 0; i < state.cues.length; i++) {
      if (state.cues[i].from <= sec + 0.35) best = i;
      else break;
    }
    return best;
  }

  function setStatus(msg) {
    if (statusEl) statusEl.textContent = msg || '就绪';
  }

  function notify() {
    const snap = getState();
    for (const cb of listeners) {
      try { cb(snap); } catch {}
    }
  }

  function loadAudioPrefs() {
    try {
      const raw = localStorage.getItem(AUDIO_LS_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (Number.isFinite(saved.volume)) state.volume = Math.max(0, Math.min(1, Number(saved.volume)));
      if (typeof saved.muted === 'boolean') state.muted = saved.muted;
    } catch {}
  }

  function saveAudioPrefs() {
    try {
      localStorage.setItem(AUDIO_LS_KEY, JSON.stringify({
        volume: state.volume,
        muted: state.muted,
      }));
    } catch {}
  }

  function applyAudioToVideo() {
    if (!videoEl) return;
    try {
      videoEl.volume = state.volume;
      videoEl.muted = !!state.muted;
    } catch {}
  }

  function saveLocalMeta() {
    try {
      const key = LS_KEY + ':' + (projectRoot() || 'global');
      localStorage.setItem(key, JSON.stringify({
        mode: state.mode,
        sourcePath: state.sourcePath,
        biliUrl: state.biliUrl,
        title: state.title,
        currentTime: Math.round(state.currentTime),
        duration: Math.round(state.duration),
        speed: state.speed,
        subtitleSource: state.subtitleSource,
        biliLanguage: state.biliLanguage,
        biliLanguages: state.biliLanguages,
        notesRelPath: state.notesRelPath,
        diagramRelPath: state.diagramRelPath,
        withFrame: state.withFrame,
        lastFrameRelPath: state.lastFrameRelPath,
        lastFrameTime: state.lastFrameTime,
        frameCount: state.frameCount,
      }));
    } catch {}
  }

  function buildRecentId(mode, sourcePath, biliUrl) {
    if (mode === 'bilibili') {
      const key = biliVideoKey(biliUrl);
      return 'bili:' + (key || String(biliUrl || '').trim());
    }
    return 'local:' + normPath(sourcePath);
  }

  function sortRecentDesc(list) {
    return [...list].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  }

  function saveRecentLocal() {
    const key = RECENT_LS_KEY + ':' + (projectRoot() || 'global');
    const serialized = (items) => JSON.stringify(items.slice(0, MAX_RECENT));
    try {
      localStorage.setItem(key, serialized(recentStudies));
    } catch {
      try {
        // 本地存储配额受限时剥离大段字幕正文字段，正文仍可从 .study/recent.json 恢复
        const compact = recentStudies.map((it) => ({ ...it, cues: it.cues?.slice(0, 0) || [] }));
        localStorage.setItem(key, serialized(compact));
      } catch {}
    }
  }

  async function persistRecentFile() {
    const root = projectRoot();
    if (!root || !window.myIDE?.fs?.writeFile) return;
    try {
      const studyDir = joinPath(root, '.study');
      await window.myIDE.fs.mkdir?.(studyDir);
      await window.myIDE.fs.writeFile(
        joinPath(studyDir, 'recent.json'),
        JSON.stringify(recentStudies.slice(0, MAX_RECENT), null, 2),
        'utf8'
      );
    } catch {}
  }

  function recordCurrentStudy({ touchTime = false } = {}) {
    const hasTarget = state.mode === 'bilibili' ? !!state.biliUrl : !!state.sourcePath;
    if (!hasTarget) return;
    const id = buildRecentId(state.mode, state.sourcePath, state.biliUrl);
    if (!id || id.endsWith(':')) return;
    const idx = recentStudies.findIndex((item) => item.id === id);
    const existing = idx >= 0 ? recentStudies[idx] : null;
    const fallbackTitle = state.mode === 'bilibili'
      ? (biliVideoKey(state.biliUrl) || state.biliUrl)
      : (state.sourcePath.split(/[\\/]/).pop() || '本地视频');
    const entry = {
      id,
      mode: state.mode,
      sourcePath: state.sourcePath || '',
      biliUrl: state.biliUrl || '',
      title: state.title || existing?.title || fallbackTitle,
      currentTime: Math.round(state.currentTime || 0),
      duration: Math.round(state.duration || existing?.duration || 0),
      subtitleSource: state.subtitleSource || existing?.subtitleSource || '',
      cues: state.cues.length ? state.cues.map((c) => ({ ...c })) : (existing?.cues || []),
      biliLanguage: state.biliLanguage || existing?.biliLanguage || '',
      biliLanguages: state.biliLanguages.length ? state.biliLanguages.map((l) => ({ ...l })) : (existing?.biliLanguages || []),
      updatedAt: touchTime || !existing?.updatedAt ? new Date().toISOString() : existing.updatedAt,
    };
    if (idx >= 0) recentStudies[idx] = entry;
    else recentStudies.unshift(entry);
    // 严格按真实 updatedAt 降序：仅显式切换/导入/笔记才刷新时间戳，轮询更新不导致列表跳动
    recentStudies = sortRecentDesc(recentStudies).slice(0, MAX_RECENT);
    saveRecentLocal();
    if (touchTime) void persistRecentFile();
    syncRecentBadge();
  }

  async function persistStudyCache() {
    saveLocalMeta();
    const root = projectRoot();
    if (!root || !window.myIDE?.fs?.writeFile) return;
    try {
      const studyDir = joinPath(root, '.study');
      await window.myIDE.fs.mkdir?.(studyDir);
      await window.myIDE.fs.writeFile(
        joinPath(studyDir, 'source.json'),
        JSON.stringify({
          mode: state.mode,
          sourcePath: state.sourcePath,
          biliUrl: state.biliUrl,
          title: state.title,
          currentTime: Math.round(state.currentTime),
          duration: Math.round(state.duration),
          speed: state.speed,
          biliLanguage: state.biliLanguage,
          biliLanguages: state.biliLanguages,
          notesRelPath: state.notesRelPath,
          diagramRelPath: state.diagramRelPath,
          lastFrameRelPath: state.lastFrameRelPath,
          lastFrameTime: state.lastFrameTime,
          frameCount: state.frameCount,
          updatedAt: new Date().toISOString(),
        }, null, 2),
        'utf8'
      );
      if (state.cues.length) {
        await window.myIDE.fs.writeFile(
          joinPath(studyDir, 'transcript.json'),
          JSON.stringify({
            title: state.title,
            source: state.subtitleSource || state.biliUrl || state.sourcePath,
            cues: state.cues,
          }, null, 2),
          'utf8'
        );
      }
      await persistRecentFile();
    } catch {}
  }

  async function refreshFrameStats(root, seqAtStart) {
    if (!root || !window.myIDE?.fs?.readDir) return;
    try {
      const items = await window.myIDE.fs.readDir(joinPath(root, '.study/frames'));
      if (seqAtStart !== projectLoadSeq) return;
      if (!Array.isArray(items)) return;
      const imgs = items
        .filter((it) => it && it.type === 'file' && /\.(png|jpg|jpeg|webp)$/i.test(it.name || ''))
        .sort((a, b) => (Number(b.mtime || 0) - Number(a.mtime || 0)) || String(b.name).localeCompare(String(a.name)));
      state.frameCount = imgs.length;
      if (imgs.length && !state.lastFrameRelPath) {
        state.lastFrameRelPath = `.study/frames/${imgs[0].name}`;
      }
    } catch {}
  }

  async function loadProjectStudyFiles() {
    const seq = ++projectLoadSeq;
    const revAtStart = stateRevision;
    const root = projectRoot();

    state.cues = [];
    state.subtitleSource = '';
    state.biliLanguage = '';
    state.biliLanguages = [];
    state.lastFrameRelPath = '';
    state.lastFrameTime = '';
    state.lastFrameDataUrl = '';
    state.frameCount = 0;
    state.filter = '';
    lastSubError = null;
    biliConnState = 'idle';
    autoFollow = true;
    lastActiveCueIdx = -1;
    recentMenuOpen = false;
    recentStudies = [];

    try {
      const raw = localStorage.getItem(LS_KEY + ':' + (root || 'global'));
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved.mode === 'local' || saved.mode === 'bilibili') state.mode = saved.mode;
        state.sourcePath = saved.sourcePath || '';
        state.biliUrl = saved.biliUrl || '';
        state.title = saved.title || '';
        state.currentTime = Number(saved.currentTime) || 0;
        state.duration = Number(saved.duration) || 0;
        if (Number.isFinite(saved.speed) && saved.speed > 0) state.speed = saved.speed;
        if (saved.subtitleSource) state.subtitleSource = saved.subtitleSource;
        if (saved.biliLanguage) state.biliLanguage = saved.biliLanguage;
        if (Array.isArray(saved.biliLanguages)) state.biliLanguages = normalizeLanguages(saved.biliLanguages);
        if (saved.notesRelPath) state.notesRelPath = saved.notesRelPath;
        if (saved.diagramRelPath) state.diagramRelPath = saved.diagramRelPath;
        if (typeof saved.withFrame === 'boolean') state.withFrame = saved.withFrame;
        if (saved.lastFrameRelPath) state.lastFrameRelPath = saved.lastFrameRelPath;
        if (saved.lastFrameTime) state.lastFrameTime = saved.lastFrameTime;
        if (Number.isFinite(saved.frameCount)) state.frameCount = saved.frameCount;
      }
    } catch {}

    try {
      const recentRaw = localStorage.getItem(RECENT_LS_KEY + ':' + (root || 'global'));
      if (recentRaw) {
        const parsed = JSON.parse(recentRaw);
        if (Array.isArray(parsed)) recentStudies = sortRecentDesc(parsed).slice(0, MAX_RECENT);
      }
    } catch {}

    if (root && window.myIDE?.fs?.readFile) {
      try {
        const srcRes = await window.myIDE.fs.readFile(joinPath(root, '.study/source.json'), 'utf8');
        if (seq !== projectLoadSeq || revAtStart !== stateRevision) return;
        if (srcRes && typeof srcRes.content === 'string') {
          const s = JSON.parse(srcRes.content);
          if (s.mode === 'local' || s.mode === 'bilibili') state.mode = s.mode;
          if (s.sourcePath !== undefined) state.sourcePath = s.sourcePath || '';
          if (s.biliUrl !== undefined) state.biliUrl = s.biliUrl || '';
          if (s.title !== undefined) state.title = s.title || '';
          if (Number.isFinite(s.currentTime)) state.currentTime = s.currentTime;
          if (Number.isFinite(s.duration)) state.duration = s.duration;
          if (Number.isFinite(s.speed) && s.speed > 0) state.speed = s.speed;
          if (s.biliLanguage) state.biliLanguage = s.biliLanguage;
          if (Array.isArray(s.biliLanguages)) state.biliLanguages = normalizeLanguages(s.biliLanguages);
          if (s.lastFrameRelPath) state.lastFrameRelPath = s.lastFrameRelPath;
          if (s.lastFrameTime) state.lastFrameTime = s.lastFrameTime;
          if (Number.isFinite(s.frameCount)) state.frameCount = Math.max(state.frameCount, s.frameCount);
        }
      } catch {}

      try {
        const trRes = await window.myIDE.fs.readFile(joinPath(root, '.study/transcript.json'), 'utf8');
        if (seq !== projectLoadSeq || revAtStart !== stateRevision) return;
        if (trRes && typeof trRes.content === 'string') {
          const cues = parseSubtitleText(trRes.content, 'json');
          if (cues.length) {
            state.cues = cues;
            state.subtitleSource = '.study/transcript.json';
          }
        }
      } catch {}

      try {
        const recRes = await window.myIDE.fs.readFile(joinPath(root, '.study/recent.json'), 'utf8');
        if (seq !== projectLoadSeq || revAtStart !== stateRevision) return;
        if (recRes && typeof recRes.content === 'string') {
          const parsed = JSON.parse(recRes.content);
          if (Array.isArray(parsed) && parsed.length) {
            recentStudies = sortRecentDesc(parsed).slice(0, MAX_RECENT);
            saveRecentLocal();
          }
        }
      } catch {}

      await refreshFrameStats(root, seq);
      if (seq !== projectLoadSeq || revAtStart !== stateRevision) return;
    }

    if (videoEl) {
      if (state.mode === 'local' && state.sourcePath) {
        videoEl.src = toFileUrl(state.sourcePath);
        videoEl.classList.add('ready');
        videoEl.playbackRate = state.speed;
        applyAudioToVideo();
      } else {
        videoEl.pause?.();
        videoEl.removeAttribute?.('src');
        videoEl.classList.remove('ready');
      }
    }

    recordCurrentStudy({ touchTime: false });
    syncUi();
    renderTranscript();
    highlightActiveCue({ forceScroll: true });
    syncBiliPolling();
    notify();
  }

  function syncFollowPill() {
    if (!followPillEl) return;
    const show = !autoFollow && state.cues.length > 0 && !String(state.filter || '').trim();
    followPillEl.classList.toggle('hidden', !show);
  }

  function pauseAutoFollow() {
    if (!autoFollow) return;
    autoFollow = false;
    syncFollowPill();
  }

  function scrollToActiveCue(activeRow, { smooth = true } = {}) {
    if (!subListEl || !activeRow) return;
    const clientH = subListEl.clientHeight || 0;
    const scrollH = subListEl.scrollHeight || 0;
    if (clientH > 0 && scrollH > clientH) {
      const targetTop = Math.max(
        0,
        Math.min(scrollH - clientH, activeRow.offsetTop - (clientH - activeRow.offsetHeight) / 2)
      );
      if (Math.abs((subListEl.scrollTop || 0) - targetTop) > 4) {
        programmaticScrollUntil = Date.now() + (smooth ? 450 : 80);
        programmaticTargetTop = targetTop;
        programmaticDir = targetTop >= (subListEl.scrollTop || 0) ? 1 : -1;
        if (typeof subListEl.scrollTo === 'function') {
          try {
            subListEl.scrollTo({ top: targetTop, behavior: smooth ? 'smooth' : 'auto' });
            return;
          } catch {}
        }
      }
    }
    try {
      activeRow.scrollIntoView?.({ block: 'nearest', behavior: smooth ? 'smooth' : 'auto' });
    } catch {}
  }

  function resumeAutoFollow() {
    autoFollow = true;
    syncFollowPill();
    highlightActiveCue({ forceScroll: true });
    notify();
  }

  function highlightActiveCue({ forceScroll = false } = {}) {
    if (!subListEl || !state.cues.length) {
      lastActiveCueIdx = -1;
      syncFollowPill();
      return;
    }
    const activeIdx = findActiveCueIndex(state.currentTime);
    let activeRow = null;
    subListEl.querySelectorAll('.study-cue').forEach((el) => {
      const isAct = Number(el.dataset.idx) === activeIdx;
      el.classList.toggle('active', isAct);
      if (isAct) activeRow = el;
    });
    const changed = activeIdx !== lastActiveCueIdx;
    lastActiveCueIdx = activeIdx;
    if ((changed || forceScroll) && autoFollow && activeRow) {
      scrollToActiveCue(activeRow, { smooth: true });
    }
    syncFollowPill();
  }

  function syncRecentBadge() {
    if (recentDotEl) recentDotEl.classList.toggle('hidden', recentStudies.length === 0);
    if (recentBtn) {
      recentBtn.title = recentStudies.length
        ? `最近学习记录 (${recentStudies.length})`
        : '最近学习记录（暂无）';
    }
  }

  function renderRecentPopover() {
    if (!recentPopEl || !recentListEl) return;
    recentPopEl.classList.toggle('hidden', !recentMenuOpen);
    if (recentBtn) recentBtn.setAttribute('aria-expanded', String(recentMenuOpen));
    if (!recentMenuOpen) return;

    recentListEl.replaceChildren();
    if (!recentStudies.length) {
      const empty = document.createElement('div');
      empty.className = 'study-recent-empty';
      empty.textContent = '暂无最近学习记录';
      recentListEl.appendChild(empty);
      return;
    }

    const currentId = buildRecentId(state.mode, state.sourcePath, state.biliUrl);
    recentStudies.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'study-recent-item'
        + (item.id === currentId ? ' current' : '')
        + (idx === recentSelectedIdx ? ' selected' : '');
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(item.id === currentId));
      row.dataset.recentId = item.id;

      const badge = document.createElement('span');
      badge.className = 'study-recent-badge';
      badge.dataset.mode = item.mode;
      badge.textContent = item.mode === 'bilibili' ? 'B站' : '本地';

      const main = document.createElement('div');
      main.className = 'study-recent-main';
      const title = document.createElement('div');
      title.className = 'study-recent-title';
      title.textContent = item.title || item.biliUrl || item.sourcePath || '未命名视频';

      const meta = document.createElement('div');
      meta.className = 'study-recent-meta';
      const cueCnt = Array.isArray(item.cues) ? item.cues.length : 0;
      const durText = item.duration > 0 ? ` / ${formatTime(item.duration)}` : '';
      meta.textContent = `${formatTime(item.currentTime || 0)}${durText} · ${cueCnt ? `${cueCnt} 段字幕` : '无字幕'}`;
      main.append(title, meta);

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'study-recent-del';
      del.title = '移除记录';
      del.setAttribute('aria-label', '移除记录');
      del.innerHTML = SVG.clear;
      del.onclick = (e) => {
        e.stopPropagation();
        removeRecentStudy(item.id);
      };

      row.append(badge, main, del);
      row.onclick = () => { void restoreRecentStudy(item.id); };
      recentListEl.appendChild(row);
    });
  }

  function toggleRecentPopover(forceState) {
    recentMenuOpen = typeof forceState === 'boolean' ? forceState : !recentMenuOpen;
    recentSelectedIdx = recentMenuOpen && recentStudies.length ? 0 : -1;
    renderRecentPopover();
  }

  function removeRecentStudy(id) {
    recentStudies = recentStudies.filter((it) => it.id !== id);
    saveRecentLocal();
    void persistRecentFile();
    syncRecentBadge();
    if (recentSelectedIdx >= recentStudies.length) recentSelectedIdx = recentStudies.length - 1;
    renderRecentPopover();
  }

  async function restoreRecentStudy(idOrIndex) {
    const entry = typeof idOrIndex === 'number'
      ? recentStudies[idOrIndex]
      : recentStudies.find((it) => it.id === idOrIndex);
    if (!entry) return { ok: false, error: '未找到学习记录' };

    recordCurrentStudy({ touchTime: false });
    stateRevision++;

    state.mode = entry.mode === 'bilibili' ? 'bilibili' : 'local';
    state.sourcePath = entry.sourcePath || '';
    state.biliUrl = entry.biliUrl || '';
    state.title = entry.title || '';
    state.currentTime = Number(entry.currentTime) || 0;
    state.duration = Number(entry.duration) || 0;
    state.cues = Array.isArray(entry.cues) ? entry.cues.map((c) => ({ ...c })) : [];
    state.subtitleSource = entry.subtitleSource || '';
    state.biliLanguage = entry.biliLanguage || '';
    state.biliLanguages = Array.isArray(entry.biliLanguages) ? normalizeLanguages(entry.biliLanguages) : [];
    state.paused = true;
    lastSubError = null;
    autoFollow = true;
    lastActiveCueIdx = -1;
    recentMenuOpen = false;

    if (videoEl) {
      if (state.mode === 'local' && state.sourcePath) {
        videoEl.pause?.();
        videoEl.src = toFileUrl(state.sourcePath);
        videoEl.classList.add('ready');
        videoEl.playbackRate = state.speed;
        applyAudioToVideo();
        try { videoEl.currentTime = state.currentTime; } catch {}
      } else {
        videoEl.pause?.();
        videoEl.removeAttribute?.('src');
        videoEl.classList.remove('ready');
      }
    }

    // 若本地记录未缓存字幕文本但记录了外部字幕文件，尝试自动读回
    if (!state.cues.length && state.subtitleSource && window.myIDE?.fs?.readFile) {
      try {
        const res = await window.myIDE.fs.readFile(state.subtitleSource, 'utf8');
        if (res && typeof res.content === 'string') {
          const ext = state.subtitleSource.split('.').pop() || '';
          const cues = parseSubtitleText(res.content, ext);
          if (cues.length) state.cues = cues;
        }
      } catch {}
    }

    if (state.mode === 'bilibili' && state.biliUrl && window.myIDE?.study?.biliState) {
      const live = await window.myIDE.study.biliState().catch(() => null);
      if (live?.ok && biliVideoKey(live.url) && biliVideoKey(live.url) === biliVideoKey(state.biliUrl)) {
        biliConnState = live.paused ? 'paused' : 'linked';
        if (state.currentTime > 0 && window.myIDE?.study?.biliSeek) {
          await window.myIDE.study.biliSeek(state.currentTime).catch(() => {});
        }
      } else {
        biliConnState = 'idle';
      }
    }

    renderRecentPopover();
    syncUi();
    renderTranscript();
    highlightActiveCue({ forceScroll: true });
    await persistStudyCache();
    syncBiliPolling();
    setStatus(`已恢复：${state.title || '学习记录'}`);
    notify();
    return { ok: true, ...getState() };
  }

  function syncUi() {
    if (!rootEl || typeof document === 'undefined' || !rootEl.isConnected) return;

    rootEl.querySelectorAll('.study-seg-btn').forEach((b) => {
      const act = b.dataset.studyMode === state.mode;
      b.classList.toggle('active', act);
      b.setAttribute('aria-pressed', String(act));
    });

    if (localBarEl) localBarEl.classList.toggle('hidden', state.mode !== 'local' || !state.sourcePath);
    if (localNameEl) {
      localNameEl.textContent = state.title || state.sourcePath.split(/[\\/]/).pop() || '未加载视频';
      localNameEl.title = state.sourcePath || '';
    }
    if (videoWrapEl) videoWrapEl.classList.toggle('hidden', state.mode !== 'local');
    if (biliCardEl) biliCardEl.classList.toggle('hidden', state.mode !== 'bilibili');
    if (emptyVideoEl) emptyVideoEl.classList.toggle('hidden', !!state.sourcePath);
    if (localCtrlsEl) localCtrlsEl.classList.toggle('hidden', state.mode !== 'local');

    if (urlInputEl && document.activeElement !== urlInputEl) {
      urlInputEl.value = state.biliUrl || '';
    }

    if (biliConnDotEl) {
      const dotState = state.biliUrl ? biliConnState : (biliConnState === 'error' ? 'error' : 'idle');
      biliConnDotEl.dataset.state = dotState;
    }
    if (biliTitleEl) biliTitleEl.textContent = state.title || '尚未同步 B 站视频';
    if (biliMetaEl) {
      biliMetaEl.classList.toggle('is-error', !!lastSubError || biliConnState === 'error');
      if (lastSubError) {
        biliMetaEl.textContent = lastSubError.message;
      } else if (biliConnState === 'no-video') {
        biliMetaEl.textContent = '已连接 B 站，请在浏览器中进入具体视频页';
      } else if (state.biliUrl) {
        biliMetaEl.textContent = `进度 ${formatTime(state.currentTime)} / ${formatTime(state.duration)}`;
      } else {
        biliMetaEl.textContent = '先在内置浏览器打开 B 站视频页，或直接粘贴 BV 链接';
      }
    }

    if (biliFetchSubBtn) {
      biliFetchSubBtn.disabled = subFetching;
      biliFetchSubBtn.classList.toggle('is-loading', subFetching);
      biliFetchSubBtn.setAttribute('aria-busy', String(subFetching));
      const lbl = biliFetchSubBtn.querySelector('.study-btn-lbl');
      if (lbl) lbl.textContent = subFetching ? '提取中…' : '提取字幕';
    }

    if (biliOpenBrowserBtn) {
      const needLogin = lastSubError?.errorCode === 'SUBTITLE_LOGIN_REQUIRED' || lastSubError?.errorCode === 'BROWSER_NOT_OPEN';
      const lbl = biliOpenBrowserBtn.querySelector('.study-btn-lbl');
      if (lbl) lbl.textContent = needLogin ? '登录 B 站' : '内置浏览器';
      biliOpenBrowserBtn.classList.toggle('accent', !!needLogin);
    }

    if (biliLangSelectEl) {
      const hasLangs = state.mode === 'bilibili' && state.biliLanguages.length > 0;
      biliLangSelectEl.classList.toggle('hidden', !hasLangs);
      if (hasLangs) {
        const curSig = state.biliLanguages.map((l) => `${l.id}:${l.name}`).join('|');
        if (biliLangSelectEl.dataset.sig !== curSig) {
          biliLangSelectEl.dataset.sig = curSig;
          biliLangSelectEl.replaceChildren();
          for (const lang of state.biliLanguages) {
            const opt = document.createElement('option');
            opt.value = lang.id;
            opt.textContent = lang.name || lang.id;
            biliLangSelectEl.appendChild(opt);
          }
        }
        if (state.biliLanguage) biliLangSelectEl.value = state.biliLanguage;
      }
    }

    if (biliThumbBtn) {
      const thumbSrc = state.lastFrameDataUrl || (state.lastFrameRelPath && projectRoot() ? toFileUrl(joinPath(projectRoot(), state.lastFrameRelPath)) : '');
      const showThumb = state.mode === 'bilibili' && !!thumbSrc;
      biliThumbBtn.classList.toggle('hidden', !showThumb);
      if (showThumb) {
        if (biliThumbImg && biliThumbImg.getAttribute('src') !== thumbSrc) biliThumbImg.src = thumbSrc;
        if (biliThumbLabel) biliThumbLabel.textContent = `最近截帧 ${state.lastFrameTime || ''}`.trim();
        if (biliThumbSub) biliThumbSub.textContent = state.lastFrameRelPath || '点击查看关键帧';
      }
    }

    if (timelineEl) {
      const dur = Math.max(1, Math.round(state.duration || (state.cues.at(-1)?.to || 0) || 1));
      timelineEl.max = String(dur);
      timelineEl.value = String(Math.min(dur, Math.round(state.currentTime || 0)));
    }
    if (timeEl) {
      timeEl.textContent = `${formatTime(state.currentTime)} / ${formatTime(state.duration)}`;
    }
    if (playBtn) {
      playBtn.innerHTML = state.paused ? SVG.play : SVG.pause;
      playBtn.setAttribute('aria-label', state.paused ? '播放' : '暂停');
      playBtn.title = state.paused ? '播放 (Space)' : '暂停 (Space)';
    }
    if (speedBtn) {
      speedBtn.textContent = formatSpeed(state.speed);
    }
    if (muteBtn) {
      const isMuted = state.muted || state.volume <= 0;
      muteBtn.innerHTML = isMuted ? SVG.volOff : SVG.volOn;
      muteBtn.classList.toggle('active', isMuted);
      muteBtn.title = isMuted ? '取消静音 (M)' : '静音 (M)';
    }
    if (volumeSliderEl && document.activeElement !== volumeSliderEl) {
      volumeSliderEl.value = String(state.muted ? 0 : state.volume);
    }
    if (withFrameCb) withFrameCb.checked = !!state.withFrame;
    if (quickNoteTsEl) quickNoteTsEl.textContent = formatTime(state.currentTime);
    if (frameCountEl) frameCountEl.textContent = `${state.frameCount || 0} 帧`;
    if (openLastFrameBtn) {
      openLastFrameBtn.disabled = !state.lastFrameRelPath;
      openLastFrameBtn.title = state.lastFrameRelPath
        ? `打开最近截帧（${state.lastFrameRelPath}）`
        : '尚无截帧记录';
    }
    if (subClearEl) subClearEl.classList.toggle('hidden', !String(state.filter || '').length);
    if (subSearchEl && document.activeElement !== subSearchEl) subSearchEl.value = state.filter || '';

    syncRecentBadge();
    highlightActiveCue();
  }

  function appendHighlightedText(container, text, keyword) {
    const str = String(text || '');
    const kw = String(keyword || '').trim();
    if (!kw) {
      container.textContent = str;
      return 0;
    }
    const lower = str.toLowerCase();
    const needle = kw.toLowerCase();
    let pos = 0;
    let hits = 0;
    while (pos < str.length) {
      const idx = lower.indexOf(needle, pos);
      if (idx < 0) {
        container.appendChild(document.createTextNode(str.slice(pos)));
        break;
      }
      if (idx > pos) {
        container.appendChild(document.createTextNode(str.slice(pos, idx)));
      }
      const mark = document.createElement('mark');
      mark.className = 'study-sub-hit';
      mark.textContent = str.slice(idx, idx + kw.length);
      container.appendChild(mark);
      hits++;
      pos = idx + kw.length;
    }
    return hits;
  }

  function renderSubtitleEmptyState(kw) {
    const empty = document.createElement('div');
    empty.className = 'study-sub-empty';

    const iconWrap = document.createElement('span');
    iconWrap.innerHTML = SVG.subtitle;
    if (iconWrap.firstChild) empty.appendChild(iconWrap.firstChild);

    const title = document.createElement('div');
    title.className = 'study-sub-empty-title';
    const desc = document.createElement('div');
    desc.className = 'study-sub-empty-desc';
    const acts = document.createElement('div');
    acts.className = 'study-sub-empty-acts';

    if (state.cues.length > 0 && kw) {
      title.textContent = '未搜索到匹配的字幕片段';
      desc.textContent = `关键词「${kw}」暂无匹配项`;
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'study-mini-btn';
      clearBtn.textContent = '清空搜索';
      clearBtn.onclick = () => clearSubtitleSearch();
      acts.appendChild(clearBtn);
    } else if (state.mode === 'bilibili') {
      title.textContent = lastSubError ? '未能获取 B 站字幕' : '尚无 B 站字幕';
      desc.textContent = lastSubError?.message || '可一键提取当前 B 站视频字幕，或先打开内置浏览器登录观看';
      if (lastSubError) desc.classList.add('is-error');

      const fetchBtn = document.createElement('button');
      fetchBtn.type = 'button';
      fetchBtn.className = 'study-mini-btn accent';
      fetchBtn.textContent = subFetching ? '提取中…' : '提取 B 站字幕';
      fetchBtn.disabled = subFetching;
      fetchBtn.onclick = () => { void fetchBilibiliSubtitles(); };

      const browserBtn = document.createElement('button');
      browserBtn.type = 'button';
      browserBtn.className = 'study-mini-btn';
      browserBtn.textContent = '打开内置浏览器';
      browserBtn.onclick = () => { openBuiltinBrowser(); };

      acts.append(fetchBtn, browserBtn);
    } else {
      title.textContent = '尚无同步字幕';
      desc.textContent = '支持导入 .srt / .vtt / JSON 字幕，或交给 AI 调用本地 Whisper 转写';

      const importBtn = document.createElement('button');
      importBtn.type = 'button';
      importBtn.className = 'study-mini-btn accent';
      importBtn.textContent = '导入字幕';
      importBtn.onclick = () => { void importSubtitleFile(); };

      const whisperBtn = document.createElement('button');
      whisperBtn.type = 'button';
      whisperBtn.className = 'study-mini-btn';
      whisperBtn.textContent = 'AI 调 Whisper 转写';
      whisperBtn.onclick = () => { void askAi('whisper'); };

      acts.append(importBtn, whisperBtn);
    }

    empty.append(title, desc, acts);
    return empty;
  }

  function renderTranscript() {
    if (!subListEl || typeof document === 'undefined' || !subListEl.isConnected) return;
    subListEl.replaceChildren();
    const rawFilter = String(state.filter || '').trim();
    const kw = rawFilter.toLowerCase();
    const activeIdx = findActiveCueIndex(state.currentTime);
    let shown = 0;

    for (let i = 0; i < state.cues.length; i++) {
      const cue = state.cues[i];
      if (kw && !cue.text.toLowerCase().includes(kw)) continue;
      shown++;
      const row = document.createElement('div');
      row.className = 'study-cue' + (i === activeIdx ? ' active' : '');
      row.dataset.idx = String(i);
      row.dataset.from = String(cue.from);

      const ts = document.createElement('span');
      ts.className = 'study-cue-ts';
      ts.textContent = formatTime(cue.from);

      const txt = document.createElement('span');
      txt.className = 'study-cue-txt';
      appendHighlightedText(txt, cue.text, rawFilter);

      const acts = document.createElement('span');
      acts.className = 'study-cue-acts';
      const quoteBtn = document.createElement('button');
      quoteBtn.type = 'button';
      quoteBtn.className = 'study-cue-act';
      quoteBtn.textContent = '插笔记';
      quoteBtn.onclick = (e) => {
        e.stopPropagation();
        void insertQuoteIntoNotes(cue);
      };
      const askBtn = document.createElement('button');
      askBtn.type = 'button';
      askBtn.className = 'study-cue-act';
      askBtn.textContent = '问AI';
      askBtn.onclick = (e) => {
        e.stopPropagation();
        void seek(cue.from);
        void askAi('explain', { cue });
      };
      acts.append(quoteBtn, askBtn);

      row.append(ts, txt, acts);
      row.onclick = () => {
        autoFollow = true;
        void seek(cue.from);
      };
      subListEl.appendChild(row);
    }

    if (!shown) {
      subListEl.appendChild(renderSubtitleEmptyState(rawFilter));
    }

    if (subMetaEl) {
      if (!state.cues.length) subMetaEl.textContent = '暂无字幕';
      else if (rawFilter) subMetaEl.textContent = `匹配 ${shown}/${state.cues.length} 段`;
      else subMetaEl.textContent = `${state.cues.length} 段`;
    }
    syncFollowPill();
  }

  function clearSubtitleSearch() {
    state.filter = '';
    if (subSearchEl) {
      subSearchEl.value = '';
      subSearchEl.focus();
    }
    if (subClearEl) subClearEl.classList.add('hidden');
    renderTranscript();
    highlightActiveCue({ forceScroll: autoFollow });
  }

  function setMode(nextMode) {
    const normalized = nextMode === 'bilibili' ? 'bilibili' : 'local';
    if (state.mode !== normalized) {
      stateRevision++;
      if (normalized === 'bilibili' && videoEl && !videoEl.paused) {
        try { videoEl.pause(); } catch {}
        state.paused = true;
      }
      state.mode = normalized;
      lastSubError = null;
    }
    syncUi();
    renderTranscript();
    saveLocalMeta();
    syncBiliPolling();
    notify();
    return { ok: true, mode: state.mode };
  }

  async function importLocalVideo(filePath) {
    let target = String(filePath || '').trim();
    if (!target) {
      if (!window.myIDE?.study?.pickVideo) {
        MI.toast('当前环境不支持选择本地视频', 'err');
        return { ok: false, error: '不支持选择本地视频' };
      }
      target = await window.myIDE.study.pickVideo();
      if (!target) return { ok: false, cancelled: true };
    }
    stateRevision++;
    state.mode = 'local';
    state.sourcePath = target;
    state.title = target.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
    state.currentTime = 0;
    state.duration = 0;
    state.paused = true;
    state.cues = [];
    state.subtitleSource = '';
    lastSubError = null;
    autoFollow = true;
    lastActiveCueIdx = -1;

    if (videoEl) {
      videoEl.src = toFileUrl(target);
      videoEl.classList.add('ready');
      videoEl.playbackRate = state.speed;
      applyAudioToVideo();
    }

    if (window.myIDE?.fs?.readFile) {
      const stem = target.replace(/\.[^.]+$/, '');
      for (const ext of ['srt', 'vtt', 'json']) {
        try {
          const r = await window.myIDE.fs.readFile(`${stem}.${ext}`, 'utf8');
          if (r && typeof r.content === 'string') {
            const cues = parseSubtitleText(r.content, ext);
            if (cues.length) {
              state.cues = cues;
              state.subtitleSource = `${stem}.${ext}`;
              break;
            }
          }
        } catch {}
      }
    }

    recordCurrentStudy({ touchTime: true });
    syncUi();
    renderTranscript();
    syncBiliPolling();
    await persistStudyCache();
    setStatus(`已载入本地视频：${state.title}`);
    notify();
    return { ok: true, sourcePath: state.sourcePath, title: state.title, cues: state.cues.length };
  }

  async function importSubtitleFile(filePath) {
    let target = String(filePath || '').trim();
    if (!target) {
      if (!window.myIDE?.study?.pickSubtitle) {
        MI.toast('当前环境不支持选择字幕文件', 'err');
        return { ok: false, error: '不支持选择字幕文件' };
      }
      target = await window.myIDE.study.pickSubtitle();
      if (!target) return { ok: false, cancelled: true };
    }
    if (!window.myIDE?.fs?.readFile) return { ok: false, error: '文件读取接口不可用' };
    const res = await window.myIDE.fs.readFile(target, 'utf8');
    if (!res || res.error || typeof res.content !== 'string') {
      MI.toast('读取字幕失败：' + (res?.error || '文件不可读'), 'err');
      return { ok: false, error: res?.error || '读取字幕失败' };
    }
    const ext = target.split('.').pop() || '';
    const cues = parseSubtitleText(res.content, ext);
    if (!cues.length) {
      MI.toast('未解析出有效时间戳字幕（支持 .srt / .vtt / JSON）', 'err');
      return { ok: false, error: '未解析出有效字幕' };
    }
    stateRevision++;
    state.cues = cues;
    state.subtitleSource = target;
    lastSubError = null;
    autoFollow = true;
    lastActiveCueIdx = -1;
    if (!state.duration && cues.at(-1)?.to) state.duration = cues.at(-1).to;
    recordCurrentStudy({ touchTime: true });
    syncUi();
    renderTranscript();
    highlightActiveCue({ forceScroll: true });
    await persistStudyCache();
    setStatus(`已载入 ${cues.length} 段字幕`);
    notify();
    return { ok: true, count: cues.length };
  }

  async function syncFromBilibili({ silent = false } = {}) {
    if (!window.myIDE?.study?.biliState) {
      if (!silent) MI.toast('B 站同步接口未就绪', 'err');
      return { ok: false, error: 'B 站同步接口未就绪' };
    }
    const revAtStart = stateRevision;
    const res = await window.myIDE.study.biliState();
    if (silent && (state.mode !== 'bilibili' || stateRevision !== revAtStart)) {
      return { ok: false, stale: true };
    }
    if (!res?.ok) {
      biliConnState = res?.errorCode === 'BILI_NOT_OPEN' ? 'no-video' : 'error';
      if (!silent) setStatus(res?.error || '未检测到打开的 B 站视频页');
      syncUi();
      return res || { ok: false, error: '未检测到 B 站视频' };
    }

    const oldKey = biliVideoKey(state.biliUrl);
    const newKey = biliVideoKey(res.url);
    const switchedVideo = !!(oldKey && newKey && oldKey !== newKey);
    if (switchedVideo) {
      recordCurrentStudy({ touchTime: false });
      state.cues = [];
      state.subtitleSource = '';
      state.biliLanguage = '';
      state.biliLanguages = [];
      lastSubError = null;
      lastActiveCueIdx = -1;
    }

    state.mode = 'bilibili';
    if (res.url) state.biliUrl = res.url;
    if (res.title) state.title = res.title.replace(/_哔哩哔哩_bilibili$/i, '').trim();
    if (Number.isFinite(res.currentTime)) state.currentTime = res.currentTime;
    if (Number.isFinite(res.duration) && res.duration > 0) state.duration = res.duration;
    if (typeof res.paused === 'boolean') state.paused = res.paused;
    if (Number.isFinite(res.playbackRate) && res.playbackRate > 0) {
      state.speed = Math.round(res.playbackRate * 100) / 100;
    }
    biliConnState = res.hasVideo === false ? 'no-video' : (state.paused ? 'paused' : 'linked');

    recordCurrentStudy({ touchTime: !silent || switchedVideo });
    if (switchedVideo) renderTranscript();
    syncUi();
    saveLocalMeta();
    if (!silent) setStatus(`已同步 B 站：${formatTime(state.currentTime)}`);
    notify();
    return { ok: true, ...getState() };
  }

  async function fetchBilibiliSubtitles(urlOverride = '', language = '') {
    if (!window.myIDE?.study?.biliSubtitles) {
      MI.toast('B 站字幕提取接口不可用', 'err');
      return { ok: false, error: 'B 站字幕提取接口不可用' };
    }
    if (subFetching) return { ok: false, busy: true };

    const rawUrl = String(urlOverride || state.biliUrl || '').trim();
    const targetUrl = rawUrl ? normalizeBiliInput(rawUrl) : '';
    subFetching = true;
    lastSubError = null;
    syncUi();
    setStatus('正在提取 B 站字幕…');

    try {
      const res = await window.myIDE.study.biliSubtitles(targetUrl || undefined, language || undefined);
      if (!res?.ok) {
        const msg = res?.error || '提取 B 站字幕失败（请确认内置浏览器已登录且视频含 CC/AI 字幕）';
        lastSubError = { message: msg, errorCode: res?.errorCode || '' };
        if (Array.isArray(res?.languages) && res.languages.length) {
          state.biliLanguages = normalizeLanguages(res.languages);
        }
        setStatus(msg);
        renderTranscript();
        MI.toast(msg, 'err');
        return { ok: false, error: msg, errorCode: res?.errorCode };
      }

      const cues = Array.isArray(res.cues) && res.cues.length
        ? res.cues
        : parseSubtitleText(res.text || '', '');
      if (!cues.length) {
        lastSubError = { message: '未获取到有效字幕条目', errorCode: 'SUBTITLE_EMPTY' };
        setStatus(lastSubError.message);
        renderTranscript();
        return { ok: false, error: lastSubError.message };
      }

      stateRevision++;
      state.mode = 'bilibili';
      if (res.video?.url) state.biliUrl = res.video.url;
      else if (targetUrl) state.biliUrl = targetUrl;
      if (res.video?.title) state.title = res.video.title;
      if (Number.isFinite(res.video?.duration) && res.video.duration > 0) state.duration = res.video.duration;
      state.cues = cues;
      state.subtitleSource = res.video?.url || targetUrl || 'bilibili';
      state.biliLanguages = normalizeLanguages(res.languages);
      state.biliLanguage = res.language || language || state.biliLanguages[0]?.id || '';
      lastSubError = null;
      autoFollow = true;
      lastActiveCueIdx = -1;

      recordCurrentStudy({ touchTime: true });
      renderTranscript();
      highlightActiveCue({ forceScroll: true });
      await persistStudyCache();
      syncBiliPolling();
      setStatus(`已提取 B 站字幕（${cues.length} 段）`);
      notify();
      return { ok: true, count: cues.length, language: state.biliLanguage, languages: state.biliLanguages, video: res.video };
    } finally {
      subFetching = false;
      syncUi();
    }
  }

  function openBuiltinBrowser(rawUrl = '') {
    const explicit = String(rawUrl || '').trim();
    const fullUrl = normalizeBiliInput(explicit || state.biliUrl) || 'https://www.bilibili.com';
    stateRevision++;
    state.mode = 'bilibili';
    if (explicit || !state.biliUrl) state.biliUrl = fullUrl;
    lastSubError = null;
    syncUi();
    saveLocalMeta();
    if (window.App?.showTool) {
      window.App.showTool('browser', { preserveSidebar: true });
    }
    const targetKey = biliVideoKey(fullUrl);
    if (window.BrowserPanel?.tabs && Array.isArray(window.BrowserPanel.tabs)) {
      const tabs = window.BrowserPanel.tabs;
      const active = tabs.find((t) => t.id === window.BrowserPanel.activeTabId);
      const matched = targetKey
        ? tabs.find((t) => biliVideoKey(t.url) === targetKey)
        : (!explicit ? tabs.find((t) => /bilibili\.com/i.test(t.url || '')) : null);
      if (!explicit && matched) {
        if (matched.id !== active?.id) window.BrowserPanel.activateTab?.(matched.id);
      } else if (active && active.url && !/bilibili\.com/i.test(active.url) && window.BrowserPanel.newTab) {
        window.BrowserPanel.newTab(fullUrl);
      } else if (window.BrowserPanel.go) {
        window.BrowserPanel.go(fullUrl);
      }
    } else if (window.BrowserPanel?.go) {
      window.BrowserPanel.go(fullUrl);
    } else if (window.BrowserPanel?.open) {
      window.BrowserPanel.open(fullUrl);
    } else if (window.BrowserPanel?.openUrl) {
      window.BrowserPanel.openUrl(fullUrl);
    }
    syncBiliPolling();
    setStatus('已在内置浏览器打开，加载视频后自动联动同步');
    return { ok: true, url: fullUrl };
  }

  async function openBilibiliUrl(rawUrl) {
    const u = String(rawUrl || state.biliUrl || '').trim();
    if (!u) return { ok: false, error: '请输入 B 站视频地址' };
    const fullUrl = normalizeBiliInput(u);
    state.biliUrl = fullUrl;
    recordCurrentStudy({ touchTime: true });
    return openBuiltinBrowser(fullUrl);
  }

  async function seek(seconds, { pause } = {}) {
    const target = Math.max(0, Number(seconds) || 0);
    state.currentTime = state.duration > 0 ? Math.min(state.duration, target) : target;
    if (typeof pause === 'boolean') state.paused = pause;

    if (state.mode === 'local' && videoEl && state.sourcePath) {
      try {
        videoEl.currentTime = state.currentTime;
        if (pause === true) videoEl.pause();
        else if (pause === false) void videoEl.play?.();
      } catch {}
    } else if (state.mode === 'bilibili' && window.myIDE?.study?.biliSeek) {
      await window.myIDE.study.biliSeek(state.currentTime, typeof pause === 'boolean' ? pause : undefined);
    }

    syncUi();
    if (autoFollow) highlightActiveCue({ forceScroll: true });
    recordCurrentStudy({ touchTime: false });
    saveLocalMeta();
    notify();
    return { ok: true, currentTime: state.currentTime, timeLabel: formatTime(state.currentTime) };
  }

  function seekRelative(deltaSec) {
    return seek(Math.max(0, (state.currentTime || 0) + (Number(deltaSec) || 0)));
  }

  async function setPlaybackRate(nextRate) {
    const rate = Math.max(0.25, Math.min(4, Math.round((Number(nextRate) || 1) * 100) / 100));
    state.speed = rate;
    if (state.mode === 'local' && videoEl) {
      videoEl.playbackRate = rate;
    } else if (state.mode === 'bilibili') {
      let res = null;
      if (window.myIDE?.study?.biliRate) {
        res = await window.myIDE.study.biliRate(rate);
      } else if (window.myIDE?.study?.biliSeek) {
        res = await window.myIDE.study.biliSeek(state.currentTime, undefined, rate);
      }
      if (res && !res.ok) {
        setStatus(res.error || '同步 B 站倍速失败');
        syncUi();
        return res;
      }
      if (res && Number.isFinite(res.playbackRate)) state.speed = res.playbackRate;
    }
    syncUi();
    saveLocalMeta();
    setStatus(`播放倍速：${formatSpeed(state.speed)}`);
    notify();
    return { ok: true, speed: state.speed };
  }

  function togglePlayPause() {
    if (state.mode === 'local' && videoEl && state.sourcePath) {
      if (videoEl.paused) {
        state.paused = false;
        void videoEl.play?.();
      } else {
        state.paused = true;
        videoEl.pause();
      }
      syncUi();
      notify();
      return Promise.resolve({ ok: true, paused: state.paused });
    }
    if (state.mode === 'bilibili') {
      return seek(state.currentTime, { pause: !state.paused });
    }
    return Promise.resolve({ ok: false, error: '当前没有可播放的视频' });
  }

  function toggleMute() {
    state.muted = !state.muted;
    applyAudioToVideo();
    saveAudioPrefs();
    syncUi();
    return { ok: true, muted: state.muted, volume: state.volume };
  }

  function setVolume(val) {
    const v = Math.max(0, Math.min(1, Number(val)));
    if (!Number.isFinite(v)) return { ok: false };
    state.volume = Math.round(v * 100) / 100;
    if (state.volume > 0 && state.muted) state.muted = false;
    else if (state.volume === 0) state.muted = true;
    applyAudioToVideo();
    saveAudioPrefs();
    syncUi();
    return { ok: true, volume: state.volume, muted: state.muted };
  }

  async function togglePip() {
    if (state.mode !== 'local' || !videoEl || !state.sourcePath) {
      setStatus('画中画仅支持本地视频模式');
      return { ok: false, error: '画中画仅支持本地视频模式' };
    }
    try {
      if (typeof document !== 'undefined' && document.pictureInPictureElement === videoEl) {
        await document.exitPictureInPicture?.();
        return { ok: true, active: false };
      }
      if (typeof videoEl.requestPictureInPicture === 'function') {
        await videoEl.requestPictureInPicture();
        return { ok: true, active: true };
      }
      setStatus('当前视频状态暂不支持画中画');
      return { ok: false, error: '不支持画中画' };
    } catch (e) {
      setStatus('进入画中画失败：' + (e?.message || '请先播放视频'));
      return { ok: false, error: e?.message || '画中画失败' };
    }
  }

  function seekFromLink(seconds) {
    if (window.App?.showTool && window.App.getTool?.() !== 'study') {
      window.App.showTool('study');
    }
    return seek(seconds);
  }

  async function captureFrame({ save = true } = {}) {
    const sec = Math.floor(state.currentTime || 0);
    const label = formatTime(sec);
    const safeLabel = label.replace(/:/g, '-');
    let dataUrl = '';

    if (state.mode === 'local' && videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      const c = document.createElement('canvas');
      const w = Math.min(960, videoEl.videoWidth);
      const h = Math.round(w * videoEl.videoHeight / videoEl.videoWidth);
      c.width = w;
      c.height = h;
      c.getContext('2d').drawImage(videoEl, 0, 0, w, h);
      dataUrl = c.toDataURL('image/png');
    } else if (state.mode === 'bilibili' && window.myIDE?.study?.biliCapture) {
      const cap = await window.myIDE.study.biliCapture();
      if (cap?.ok && cap.dataUrl) dataUrl = cap.dataUrl;
    }

    if (!dataUrl) {
      return { ok: false, error: '当前未检测到可截取的视频画面（请先加载本地视频或打开 B 站视频页）' };
    }

    let relPath = '';
    let absPath = '';
    const root = projectRoot();
    if (save && root && window.myIDE?.fs?.writeBinary) {
      try {
        const framesDir = joinPath(root, '.study/frames');
        await window.myIDE.fs.mkdir?.(framesDir);
        const fileName = `frame-${safeLabel}-${Date.now().toString(36).slice(-4)}.png`;
        relPath = `.study/frames/${fileName}`;
        absPath = joinPath(root, relPath);
        const b64 = dataUrl.replace(/^data:image\/\w+;base64,/, '');
        await window.myIDE.fs.writeBinary(absPath, b64);
        state.lastFrameRelPath = relPath;
        state.lastFrameTime = label;
        state.lastFrameDataUrl = dataUrl;
        state.frameCount = (Number(state.frameCount) || 0) + 1;
        await persistStudyCache();
      } catch (e) {
        return { ok: false, error: '保存截帧失败：' + (e?.message || e) };
      }
    }
    syncUi();
    notify();
    return { ok: true, seconds: sec, timeLabel: label, relPath, absPath, dataUrl };
  }

  async function ensureNotesFile({ openInEditor = true } = {}) {
    const root = projectRoot();
    if (!root) {
      MI.toast('请先打开一个项目目录作为学习工作区', 'err');
      return '';
    }
    const activeTab = window.Viewer?.activeTab;
    if (activeTab && /\.md$/i.test(activeTab.path || '') && !/^remote:\/\//i.test(activeTab.path || '')) {
      state.notesRelPath = toRelPath(activeTab.path);
      return activeTab.path;
    }
    const targetAbs = joinPath(root, state.notesRelPath || 'notes.md');
    if (window.myIDE?.fs?.readFile && window.myIDE?.fs?.writeFile) {
      let exists = false;
      try {
        const r = await window.myIDE.fs.readFile(targetAbs, 'utf8');
        exists = !!(r && typeof r.content === 'string');
      } catch {}
      if (!exists) {
        const title = state.title || '视频学习笔记';
        const header = `# ${title}\n\n> 来源：${state.biliUrl || state.sourcePath || '学习工作台'}（点击蓝色时间戳可直接跳播视频）\n\n## 核心笔记\n\n`;
        await window.myIDE.fs.writeFile(targetAbs, header, 'utf8');
      }
    }
    if (openInEditor && window.Viewer?.openFile) await window.Viewer.openFile(targetAbs);
    return targetAbs;
  }

  async function appendMarkdownSnippet(snippet, { openInEditor = true } = {}) {
    const targetAbs = await ensureNotesFile({ openInEditor });
    if (!targetAbs || !window.myIDE?.fs?.readFile || !window.myIDE?.fs?.writeFile) return false;
    const cm = window.Viewer?.cm;
    if (cm?.view && normPath(window.Viewer?.activeTab?.path) === normPath(targetAbs)) {
      const docLen = cm.view.state.doc.length;
      const prefix = docLen > 0 && !cm.view.state.sliceDoc(Math.max(0, docLen - 2), docLen).endsWith('\n\n') ? '\n\n' : '';
      cm.view.dispatch({ changes: { from: docLen, insert: prefix + snippet + '\n' } });
      return true;
    }
    const cur = await window.myIDE.fs.readFile(targetAbs, 'utf8');
    const base = typeof cur?.content === 'string' ? cur.content : '';
    const sep = !base || base.endsWith('\n\n') ? '' : (base.endsWith('\n') ? '\n' : '\n\n');
    const next = base + sep + snippet + '\n';
    await window.myIDE.fs.writeFile(targetAbs, next, 'utf8');
    if (openInEditor && window.Viewer?.openFile) await window.Viewer.openFile(targetAbs);
    return true;
  }

  async function addQuickNote(rawText) {
    const text = String(rawText ?? quickNoteInputEl?.value ?? '').trim();
    if (!text) return { ok: false, error: '请输入速记内容' };
    const sec = Math.max(0, Math.floor(state.currentTime || 0));
    const label = formatTime(sec);
    const line = `- [${label}](#study-seek=${sec}) ${text}`;
    const ok = await appendMarkdownSnippet(line, { openInEditor: false });
    if (!ok) return { ok: false, error: '写入笔记失败' };
    if (quickNoteInputEl) quickNoteInputEl.value = '';
    recordCurrentStudy({ touchTime: true });
    setStatus(`已速记 ${label} → ${state.notesRelPath || 'notes.md'}`);
    notify();
    return { ok: true, seconds: sec, timeLabel: label, line };
  }

  async function insertFrameIntoNotes() {
    const cap = await captureFrame({ save: true });
    if (!cap.ok) {
      MI.toast(cap.error, 'err');
      return cap;
    }
    const mdImg = cap.relPath ? `![关键帧 ${cap.timeLabel}](${cap.relPath})\n` : '';
    const cue = state.cues[findActiveCueIndex(cap.seconds)];
    const cueLine = cue ? `> ${cue.text}\n` : '';
    const snippet = `### [${cap.timeLabel}](#study-seek=${cap.seconds}) 关键帧记录\n\n${mdImg}${cueLine}`;
    const ok = await appendMarkdownSnippet(snippet, { openInEditor: window.App?.getTool?.() !== 'browser' });
    if (ok) {
      recordCurrentStudy({ touchTime: true });
      setStatus(`已将 ${cap.timeLabel} 截帧插入笔记`);
    }
    return { ...cap, inserted: ok };
  }

  async function insertQuoteIntoNotes(cue) {
    if (!cue) return false;
    const sec = Math.floor(cue.from);
    const label = formatTime(sec);
    const ok = await appendMarkdownSnippet(
      `- [${label}](#study-seek=${sec}) ${cue.text}`,
      { openInEditor: window.App?.getTool?.() !== 'browser' }
    );
    if (ok) {
      recordCurrentStudy({ touchTime: true });
      setStatus(`已插入 ${label} 字幕摘录`);
    }
    return ok;
  }

  async function openOrCreateArtifact(relPathOrKind) {
    const root = projectRoot();
    if (!root) {
      MI.toast('请先打开项目目录', 'err');
      return { ok: false, error: '请先打开项目目录' };
    }
    if (relPathOrKind === 'notes') {
      const abs = await ensureNotesFile({ openInEditor: true });
      return { ok: !!abs, path: toRelPath(abs) };
    }
    const rel = relPathOrKind === 'drawio'
      ? (state.diagramRelPath || 'study-diagram.drawio')
      : String(relPathOrKind || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel || rel.includes('..')) {
      return { ok: false, error: '路径必须位于当前项目目录内' };
    }
    const abs = joinPath(root, rel);
    if (/\.drawio$/i.test(rel) && window.myIDE?.fs?.readFile && window.myIDE?.fs?.writeFile) {
      let exists = false;
      try {
        const r = await window.myIDE.fs.readFile(abs, 'utf8');
        exists = !!(r && typeof r.content === 'string');
      } catch {}
      if (!exists) {
        await window.myIDE.fs.writeFile(abs, STARTER_DRAWIO, 'utf8');
      }
    }
    if (window.Viewer?.openFile) {
      await window.Viewer.openFile(abs);
      return { ok: true, path: rel, absPath: abs };
    }
    return { ok: false, error: '编辑器视图不可用' };
  }

  function getTranscriptSlice({ from, to, query = '', offset = 0, limit = 40 } = {}) {
    let list = state.cues;
    const f = from != null && Number.isFinite(Number(from)) ? Number(from) : null;
    const t = to != null && Number.isFinite(Number(to)) ? Number(to) : null;
    if (f !== null) list = list.filter((c) => c.to >= f);
    if (t !== null) list = list.filter((c) => c.from <= t);
    const kw = String(query || '').trim().toLowerCase();
    if (kw) list = list.filter((c) => c.text.toLowerCase().includes(kw));
    const start = Math.max(0, Math.floor(Number(offset) || 0));
    const count = Math.max(1, Math.min(120, Math.floor(Number(limit) || 40)));
    const items = list.slice(start, start + count).map((c) => ({
      from: c.from,
      to: c.to,
      time: formatTime(c.from),
      text: c.text,
    }));
    return {
      total: list.length,
      offset: start,
      nextOffset: Math.min(list.length, start + items.length),
      hasMore: start + items.length < list.length,
      cues: items,
    };
  }

  function buildContextWindow(centerSec, radius = 45) {
    const start = Math.max(0, centerSec - radius);
    const end = centerSec + radius;
    const slice = getTranscriptSlice({ from: start, to: end, limit: 60 });
    return slice.cues.map((c) => `[${c.time}] ${c.text}`).join('\n');
  }

  async function askAi(kind = 'explain', { cue = null, customPrompt = '' } = {}) {
    if (!window.AiPanel?.askWithStudyContext) {
      MI.toast('AI 面板未就绪', 'err');
      return { ok: false, error: 'AI 面板未就绪' };
    }
    const sec = Math.floor(cue ? cue.from : (state.currentTime || 0));
    const label = formatTime(sec);
    let imageDataUrl = '';
    if (state.withFrame && kind !== 'whisper') {
      const cap = await captureFrame({ save: false });
      if (cap?.ok && cap.dataUrl) imageDataUrl = cap.dataUrl;
    }

    const windowText = buildContextWindow(sec, 45);
    const notesPath = state.notesRelPath || 'notes.md';
    const drawioPath = state.diagramRelPath || 'study-diagram.drawio';
    const sourceLabel = state.biliUrl || state.sourcePath || '当前视频';

    const prompts = {
      explain: `请结合我当前学习视频「${state.title || sourceLabel}」在 [${label}](#study-seek=${sec}) 附近的字幕${imageDataUrl ? '与附带的当前画面截图' : ''}，用通俗易懂的方式帮我讲透这一段的核心概念，并在引用视频位置时使用可点击时间戳格式 \`[mm:ss](#study-seek=秒数)\`。`,
      summary: `请总结当前学习视频「${state.title || sourceLabel}」的完整知识脉络，直接整理写入项目中的 \`${notesPath}\`（包含分节要点、关键对比表与可点击时间戳 \`[mm:ss](#study-seek=秒数)\`）；如果字幕较长，可读取 \`.study/transcript.json\` 或调用 \`study_transcript\` 工具分段查看。`,
      drawio: `请基于当前视频「${state.title || sourceLabel}」的核心原理与步骤，生成一个清晰、可编辑的标准 draw.io XML 图表文件并写入 \`${drawioPath}\`，写完后调用 \`study_open_artifact\`（或在回复中告知路径）以便我直接在画板中查看与二次编辑。`,
      html: `请围绕当前视频「${state.title || sourceLabel}」在 ${label} 讲解的核心原理，生成一个 100% 离线、单文件交互式原理演示页并保存为 \`study-demo.html\`，写完后在编辑器预览打开。`,
      quiz: `基于当前视频「${state.title || sourceLabel}」在 ${label} 之前已经讲过的内容，出 1 道费曼追问自测题考考我（先只出题不给答案，等我回答后再点评并标注对应时间戳 \`[mm:ss](#study-seek=秒数)\`）。`,
      whisper: `请帮我把本地视频 \`${state.sourcePath || sourceLabel}\` 使用本机可用的语音转写工具（如 faster-whisper / whisper）提取带时间戳字幕，并按 \`{ "title": "${state.title || ''}", "cues": [{ "from": 0, "to": 5, "text": "..." }] }\` 格式写入项目的 \`.study/transcript.json\`，写完后我的学习工作台会自动加载同步字幕流。`,
    };

    const prompt = customPrompt || prompts[kind] || prompts.explain;
    const contextPayload = {
      studyMode: state.mode,
      title: state.title,
      source: sourceLabel,
      currentTime: sec,
      currentTimeLabel: label,
      duration: Math.round(state.duration || 0),
      notesPath,
      diagramPath: drawioPath,
      transcriptCachePath: '.study/transcript.json',
      totalCues: state.cues.length,
      nearbyTranscript: windowText || '（当前尚无字幕，可引导提取 B 站字幕或读取本地字幕文件）',
    };

    const sent = window.AiPanel.askWithStudyContext({
      prompt,
      imageDataUrl,
      attachment: {
        path: `.study/context-${label.replace(/:/g, '-')}.json`,
        content: JSON.stringify(contextPayload, null, 2),
      },
      autoSend: true,
    });
    if (sent) setStatus(`已携带 ${label} 上下文发送给 AI`);
    return { ok: !!sent };
  }

  function openMoreAiMenu(anchorBtn) {
    const menu = window.App?.resetCtxMenu?.() || document.getElementById('ctx-menu');
    if (!menu) return;
    if (!window.App?.resetCtxMenu) {
      menu.className = '';
      menu.replaceChildren();
    }
    menu.setAttribute('role', 'menu');
    const items = [
      { label: '一键总结写入 notes.md', act: () => askAi('summary') },
      { label: '生成可编辑 .drawio 架构图', act: () => askAi('drawio') },
      { label: '生成交互式 .html 原理演示', act: () => askAi('html') },
      { label: '出 1 道费曼自测题考考我', act: () => askAi('quiz') },
      { sep: true },
      { label: '让 AI 调本地 Whisper 转写字幕', act: () => askAi('whisper') },
    ];
    for (const it of items) {
      if (it.sep) {
        const s = document.createElement('div');
        s.className = 'ctx-sep';
        menu.appendChild(s);
        continue;
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ctx-item';
      b.setAttribute('role', 'menuitem');
      b.textContent = it.label;
      b.onclick = (e) => {
        e.stopPropagation();
        menu.classList.add('hidden');
        void it.act();
      };
      menu.appendChild(b);
    }
    menu.classList.remove('hidden');
    const r = anchorBtn.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - (menu.offsetWidth || 210) - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(r.bottom + 4, window.innerHeight - (menu.offsetHeight || 200) - 8)) + 'px';
  }

  function isTextEditingTarget(target) {
    if (!target) return false;
    if (target.isContentEditable) return true;
    const tag = target.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') {
      const t = (target.type || 'text').toLowerCase();
      return t !== 'range' && t !== 'checkbox' && t !== 'button';
    }
    return false;
  }

  function renderPanelDom() {
    rootEl = document.getElementById('panel-study');
    if (!rootEl || rootEl.dataset.studyMounted === '1') return;
    rootEl.dataset.studyMounted = '1';
    rootEl.tabIndex = -1;
    rootEl.innerHTML = `
      <div class="study-head">
        <div class="study-seg" role="group" aria-label="视频来源">
          <button type="button" class="study-seg-btn active" data-study-mode="local" aria-pressed="true">本地视频</button>
          <button type="button" class="study-seg-btn" data-study-mode="bilibili" aria-pressed="false">B 站联动</button>
        </div>
        <div class="study-head-acts">
          <button type="button" class="study-ic-btn" id="study-recent-btn" title="最近学习记录" aria-label="最近学习记录" aria-expanded="false">
            ${SVG.history}
            <span class="study-btn-dot hidden" id="study-recent-dot"></span>
          </button>
          <button type="button" class="study-ic-btn" id="study-btn-sub" title="导入字幕 (.srt / .vtt / JSON)" aria-label="导入字幕">
            ${SVG.subtitle}
          </button>
          <button type="button" class="study-ic-btn" id="study-btn-import" title="打开本地视频文件" aria-label="打开本地视频">
            ${SVG.folder}
          </button>
        </div>
      </div>

      <div class="study-recent-pop hidden" id="study-recent-pop" role="listbox" aria-label="最近学习记录">
        <div class="study-recent-head">
          <span>最近学习记录</span>
          <span>↑↓ 选择 · Enter 恢复 · Esc 关闭</span>
        </div>
        <div class="study-recent-list" id="study-recent-list"></div>
      </div>

      <div class="study-stage">
        <div class="study-media-card">
          <div class="study-local-bar hidden" id="study-local-bar">
            <span class="study-local-name" id="study-local-name"></span>
            <button type="button" class="study-ic-btn" id="study-local-switch" title="更换本地视频" aria-label="更换本地视频">${SVG.folder}</button>
          </div>
          <div class="study-video-wrap" id="study-video-wrap">
            <video id="study-video" playsinline></video>
            <div class="study-video-empty" id="study-video-empty">
              ${SVG.video}
              <div>拖入视频或字幕文件到此处</div>
              <button type="button" class="study-mini-btn accent" id="study-empty-import">${SVG.folder}<span>选择本地视频</span></button>
            </div>
          </div>

          <div class="study-bili-card hidden" id="study-bili-card">
            <div class="study-url-row">
              <input type="text" class="study-url-input" id="study-url-input" spellcheck="false" autocomplete="off" placeholder="粘贴 B 站 BV 号或链接，回车打开…">
              <button type="button" class="study-mini-btn" id="study-url-go" title="在内置浏览器打开 (Enter)">打开</button>
            </div>
            <div class="study-bili-head">
              <span class="study-conn-dot" id="study-bili-dot" data-state="idle" aria-hidden="true"></span>
              <span class="study-bili-title" id="study-bili-title">尚未同步 B 站视频</span>
            </div>
            <div class="study-bili-meta" id="study-bili-meta">先在内置浏览器打开 B 站视频页，或直接粘贴 BV 链接</div>
            <div class="study-bili-btns">
              <button type="button" class="study-mini-btn" id="study-bili-sync" title="从内置浏览器同步播放进度">${SVG.sync}<span>同步当前页</span></button>
              <button type="button" class="study-mini-btn accent" id="study-bili-fetch-sub" title="提取当前视频 CC / AI 字幕">${SVG.subtitle}<span class="study-btn-lbl">提取字幕</span></button>
              <button type="button" class="study-mini-btn" id="study-bili-open-browser" title="打开内置浏览器观看或登录 B 站">${SVG.browser}<span class="study-btn-lbl">内置浏览器</span></button>
              <select class="study-select hidden" id="study-bili-lang" aria-label="切换字幕语言" title="切换 B 站字幕语言"></select>
            </div>
            <button type="button" class="study-bili-thumb hidden" id="study-bili-thumb" title="点击在编辑区查看最近截帧">
              <img id="study-bili-thumb-img" alt="最近截帧预览">
              <span class="study-bili-thumb-info">
                <span class="study-bili-thumb-label" id="study-bili-thumb-label">最近截帧</span>
                <span class="study-bili-thumb-sub" id="study-bili-thumb-sub"></span>
              </span>
            </button>
          </div>

          <div class="study-player-bar">
            <input type="range" class="study-timeline" id="study-timeline" min="0" max="100" step="1" value="0" aria-label="视频进度">
            <div class="study-ctrl-row">
              <div class="study-ctrl-left">
                <button type="button" class="study-ic-btn" id="study-back-5" title="快退 5 秒 (←)" aria-label="快退 5 秒">${SVG.back5}</button>
                <button type="button" class="study-ic-btn" id="study-play" title="播放 (Space)" aria-label="播放">${SVG.play}</button>
                <button type="button" class="study-ic-btn" id="study-fwd-5" title="快进 5 秒 (→)" aria-label="快进 5 秒">${SVG.fwd5}</button>
                <span class="study-time" id="study-time">00:00 / 00:00</span>
              </div>
              <div class="study-ctrl-right">
                <button type="button" class="study-speed-btn" id="study-speed" title="切换播放倍速（本地与 B 站同步）">1.0x</button>
                <span class="study-local-ctrls" id="study-local-ctrls">
                  <button type="button" class="study-ic-btn" id="study-mute" title="静音 (M)" aria-label="静音">${SVG.volOn}</button>
                  <input type="range" class="study-vol-slider" id="study-volume" min="0" max="1" step="0.05" value="1" aria-label="音量" title="调节本地视频音量">
                  <button type="button" class="study-ic-btn" id="study-pip" title="画中画 (P)" aria-label="画中画">${SVG.pip}</button>
                </span>
                <button type="button" class="study-mini-btn" id="study-snap" title="截取当前画面并插入笔记">${SVG.camera}<span>截帧</span></button>
              </div>
            </div>
          </div>
        </div>

        <div class="study-quick-note">
          <span class="study-note-ts" id="study-note-ts" title="当前时间戳">00:00</span>
          <input type="text" class="study-quick-input" id="study-quick-note" spellcheck="false" autocomplete="off" placeholder="记录此刻想法，Enter 写入 notes.md…" aria-label="时间戳速记">
          <button type="button" class="study-ic-btn" id="study-quick-submit" title="写入速记 (Enter)" aria-label="写入速记">${SVG.enter}</button>
        </div>

        <div class="study-action-strip">
          <div class="study-ai-group">
            <button type="button" class="study-mini-btn accent" id="study-ask-seg" title="携带当前前后 45s 字幕与画面发给右侧 AI">${SVG.spark}<span>问这一段</span></button>
            <button type="button" class="study-mini-btn" id="study-ai-more" title="总结 / 生成 .drawio / 交互演示 / 费曼出题 / Whisper 转写">AI 产出 ▾</button>
            <label class="study-ai-opt" title="提问时自动截取当前视频帧发给 AI">
              <input type="checkbox" id="study-with-frame" checked>
              附画面
            </label>
          </div>
          <div class="study-assets-group">
            <button type="button" class="study-mini-btn" id="study-open-notes" title="打开或新建 notes.md">${SVG.note}<span>笔记</span></button>
            <button type="button" class="study-mini-btn" id="study-open-drawio" title="打开或新建 .drawio 图表">${SVG.diagram}<span>图表</span></button>
            <button type="button" class="study-mini-btn" id="study-open-last-frame" title="打开最近截帧" disabled>${SVG.frame}<span class="study-frame-count" id="study-frame-count">0 帧</span></button>
          </div>
        </div>
      </div>

      <div class="study-sub-section" id="study-sub-section">
        <div class="study-sub-head">
          <span class="study-sub-meta" id="study-sub-meta">暂无字幕</span>
          <span class="study-sub-search-wrap">
            ${SVG.search}
            <input type="text" class="study-sub-search" id="study-sub-search" placeholder="搜索字幕…" aria-label="搜索字幕" spellcheck="false" autocomplete="off">
            <button type="button" class="study-sub-clear hidden" id="study-sub-clear" title="清空搜索 (Esc)" aria-label="清空搜索">${SVG.clear}</button>
          </span>
        </div>
        <div class="study-sub-list" id="study-sub-list"></div>
        <button type="button" class="study-follow-pill hidden" id="study-follow-back" title="滚动回当前播放字幕句并恢复自动跟随">
          ${SVG.follow}<span>回到当前句</span>
        </button>
      </div>

      <div class="study-status-bar">
        <span id="study-status">就绪</span>
      </div>
    `;

    videoEl = rootEl.querySelector('#study-video');
    localBarEl = rootEl.querySelector('#study-local-bar');
    localNameEl = rootEl.querySelector('#study-local-name');
    timelineEl = rootEl.querySelector('#study-timeline');
    timeEl = rootEl.querySelector('#study-time');
    playBtn = rootEl.querySelector('#study-play');
    speedBtn = rootEl.querySelector('#study-speed');
    localCtrlsEl = rootEl.querySelector('#study-local-ctrls');
    muteBtn = rootEl.querySelector('#study-mute');
    volumeSliderEl = rootEl.querySelector('#study-volume');
    pipBtn = rootEl.querySelector('#study-pip');
    subSectionEl = rootEl.querySelector('#study-sub-section');
    subListEl = rootEl.querySelector('#study-sub-list');
    subMetaEl = rootEl.querySelector('#study-sub-meta');
    subSearchEl = rootEl.querySelector('#study-sub-search');
    subClearEl = rootEl.querySelector('#study-sub-clear');
    followPillEl = rootEl.querySelector('#study-follow-back');
    statusEl = rootEl.querySelector('#study-status');
    urlInputEl = rootEl.querySelector('#study-url-input');
    biliConnDotEl = rootEl.querySelector('#study-bili-dot');
    biliTitleEl = rootEl.querySelector('#study-bili-title');
    biliMetaEl = rootEl.querySelector('#study-bili-meta');
    biliSyncBtn = rootEl.querySelector('#study-bili-sync');
    biliFetchSubBtn = rootEl.querySelector('#study-bili-fetch-sub');
    biliOpenBrowserBtn = rootEl.querySelector('#study-bili-open-browser');
    biliLangSelectEl = rootEl.querySelector('#study-bili-lang');
    biliThumbBtn = rootEl.querySelector('#study-bili-thumb');
    biliThumbImg = rootEl.querySelector('#study-bili-thumb-img');
    biliThumbLabel = rootEl.querySelector('#study-bili-thumb-label');
    biliThumbSub = rootEl.querySelector('#study-bili-thumb-sub');
    emptyVideoEl = rootEl.querySelector('#study-video-empty');
    videoWrapEl = rootEl.querySelector('#study-video-wrap');
    biliCardEl = rootEl.querySelector('#study-bili-card');
    withFrameCb = rootEl.querySelector('#study-with-frame');
    quickNoteTsEl = rootEl.querySelector('#study-note-ts');
    quickNoteInputEl = rootEl.querySelector('#study-quick-note');
    frameCountEl = rootEl.querySelector('#study-frame-count');
    openLastFrameBtn = rootEl.querySelector('#study-open-last-frame');
    recentBtn = rootEl.querySelector('#study-recent-btn');
    recentDotEl = rootEl.querySelector('#study-recent-dot');
    recentPopEl = rootEl.querySelector('#study-recent-pop');
    recentListEl = rootEl.querySelector('#study-recent-list');

    rootEl.querySelectorAll('.study-seg-btn').forEach((btn) => {
      btn.onclick = () => {
        setMode(btn.dataset.studyMode);
      };
    });

    rootEl.querySelector('#study-btn-import').onclick = () => { void importLocalVideo(); };
    rootEl.querySelector('#study-empty-import').onclick = () => { void importLocalVideo(); };
    rootEl.querySelector('#study-local-switch').onclick = () => { void importLocalVideo(); };
    rootEl.querySelector('#study-btn-sub').onclick = () => { void importSubtitleFile(); };
    rootEl.querySelector('#study-open-notes').onclick = () => { void openOrCreateArtifact('notes'); };
    rootEl.querySelector('#study-open-drawio').onclick = () => { void openOrCreateArtifact('drawio'); };
    openLastFrameBtn.onclick = () => {
      if (state.lastFrameRelPath) void openOrCreateArtifact(state.lastFrameRelPath);
    };
    biliThumbBtn.onclick = () => {
      if (state.lastFrameRelPath) void openOrCreateArtifact(state.lastFrameRelPath);
    };

    recentBtn.onclick = (e) => {
      e.stopPropagation();
      toggleRecentPopover();
    };
    biliSyncBtn.onclick = () => { void syncFromBilibili(); };
    biliFetchSubBtn.onclick = () => { void fetchBilibiliSubtitles(); };
    biliOpenBrowserBtn.onclick = () => { openBuiltinBrowser(); };
    biliLangSelectEl.onchange = () => {
      const lang = biliLangSelectEl.value;
      if (lang) void fetchBilibiliSubtitles(state.biliUrl, lang);
    };

    rootEl.querySelector('#study-snap').onclick = () => { void insertFrameIntoNotes(); };
    rootEl.querySelector('#study-ask-seg').onclick = () => { void askAi('explain'); };
    rootEl.querySelector('#study-ai-more').onclick = (e) => {
      e.stopPropagation();
      openMoreAiMenu(e.currentTarget);
    };
    withFrameCb.onchange = () => {
      state.withFrame = !!withFrameCb.checked;
      saveLocalMeta();
    };

    const goSource = () => {
      const val = (urlInputEl.value || '').trim();
      if (!val) return;
      void openBilibiliUrl(val);
    };
    rootEl.querySelector('#study-url-go').onclick = goSource;
    urlInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) goSource();
    });

    rootEl.querySelector('#study-back-5').onclick = () => { void seekRelative(-5); };
    rootEl.querySelector('#study-fwd-5').onclick = () => { void seekRelative(5); };
    playBtn.onclick = () => { void togglePlayPause(); };
    speedBtn.onclick = () => {
      const idx = (SPEEDS.indexOf(state.speed) + 1) % SPEEDS.length;
      void setPlaybackRate(SPEEDS[idx]);
    };
    muteBtn.onclick = () => { toggleMute(); };
    volumeSliderEl.addEventListener('input', () => {
      setVolume(volumeSliderEl.value);
    });
    pipBtn.onclick = () => { void togglePip(); };

    timelineEl.addEventListener('input', () => {
      void seek(Number(timelineEl.value) || 0);
    });

    quickNoteInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing && !e.shiftKey) {
        e.preventDefault();
        void addQuickNote(quickNoteInputEl.value);
      }
    });
    rootEl.querySelector('#study-quick-submit').onclick = () => {
      void addQuickNote(quickNoteInputEl.value);
    };

    subSearchEl.addEventListener('input', (e) => {
      state.filter = e.target.value || '';
      if (subClearEl) subClearEl.classList.toggle('hidden', !state.filter);
      renderTranscript();
    });
    subSearchEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.filter) {
        e.stopPropagation();
        clearSubtitleSearch();
      }
    });
    subClearEl.onclick = () => { clearSubtitleSearch(); };
    followPillEl.onclick = () => { resumeAutoFollow(); };

    // 监测用户主动上滚/拖拽查看历史字幕，自动暂停强制滚底并浮现「回到当前句」
    const clearProgrammatic = () => {
      programmaticScrollUntil = 0;
      programmaticTargetTop = null;
    };
    subListEl.addEventListener('wheel', (e) => {
      clearProgrammatic();
      if (e.deltaY < 0 && state.cues.length && autoFollow) pauseAutoFollow();
    }, { passive: true });
    subListEl.addEventListener('touchstart', clearProgrammatic, { passive: true });
    subListEl.addEventListener('pointerdown', clearProgrammatic, { passive: true });
    subListEl.addEventListener('scroll', () => {
      const curTop = subListEl.scrollTop || 0;
      const prevTop = lastScrollTop;
      lastScrollTop = curTop;
      if (subSectionEl) subSectionEl.classList.toggle('is-scrolled', curTop > 4);
      if (!state.cues.length) return;
      if (Date.now() <= programmaticScrollUntil && programmaticTargetTop !== null) {
        const movingToward = programmaticDir >= 0
          ? curTop >= prevTop - 1 && curTop <= programmaticTargetTop + 2
          : curTop <= prevTop + 1 && curTop >= programmaticTargetTop - 2;
        if (movingToward) return;
      }
      const activeRow = subListEl.querySelector('.study-cue.active');
      const scrolledUp = curTop < prevTop - 2;
      const outOfView = activeRow && (subListEl.clientHeight || 0) > 0 && (
        activeRow.offsetTop < curTop - 4 ||
        activeRow.offsetTop + activeRow.offsetHeight > curTop + subListEl.clientHeight + 4
      );
      if (autoFollow && (scrolledUp || outOfView)) {
        pauseAutoFollow();
      }
    }, { passive: true });

    // 面板内键盘操控（不劫持文本输入框按键）
    rootEl.addEventListener('keydown', (e) => {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (recentMenuOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          toggleRecentPopover(false);
          return;
        }
        if (e.key === 'ArrowDown' && recentStudies.length) {
          e.preventDefault();
          recentSelectedIdx = (recentSelectedIdx + 1) % recentStudies.length;
          renderRecentPopover();
          return;
        }
        if (e.key === 'ArrowUp' && recentStudies.length) {
          e.preventDefault();
          recentSelectedIdx = (recentSelectedIdx - 1 + recentStudies.length) % recentStudies.length;
          renderRecentPopover();
          return;
        }
        if (e.key === 'Enter' && recentSelectedIdx >= 0 && recentStudies[recentSelectedIdx]) {
          e.preventDefault();
          void restoreRecentStudy(recentStudies[recentSelectedIdx].id);
          return;
        }
      }
      if (isTextEditingTarget(e.target)) return;
      if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        void togglePlayPause();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        void seekRelative(-5);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        void seekRelative(5);
      } else if ((e.key === 'm' || e.key === 'M') && state.mode === 'local') {
        e.preventDefault();
        toggleMute();
      } else if ((e.key === 'p' || e.key === 'P') && state.mode === 'local') {
        e.preventDefault();
        void togglePip();
      }
    });

    videoEl.addEventListener('loadedmetadata', () => {
      state.duration = Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
      videoEl.playbackRate = state.speed;
      applyAudioToVideo();
      if (state.currentTime > 0 && state.currentTime < state.duration) {
        try { videoEl.currentTime = state.currentTime; } catch {}
      }
      syncUi();
    });
    videoEl.addEventListener('timeupdate', () => {
      state.currentTime = videoEl.currentTime || 0;
      syncUi();
    });
    videoEl.addEventListener('play', () => {
      state.paused = false;
      syncUi();
    });
    videoEl.addEventListener('pause', () => {
      state.paused = true;
      syncUi();
      recordCurrentStudy({ touchTime: false });
      saveLocalMeta();
    });

    videoWrapEl.addEventListener('dragover', (e) => { e.preventDefault(); videoWrapEl.classList.add('dragover'); });
    videoWrapEl.addEventListener('dragleave', () => videoWrapEl.classList.remove('dragover'));
    videoWrapEl.addEventListener('drop', (e) => {
      e.preventDefault();
      videoWrapEl.classList.remove('dragover');
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      const abs = window.myIDE?.fs?.pathOfDroppedFile?.(file) || file.path || '';
      if (!abs) return;
      if (/\.(srt|vtt|json|txt)$/i.test(abs)) void importSubtitleFile(abs);
      else void importLocalVideo(abs);
    });
  }

  function syncBiliPolling() {
    clearInterval(biliPollTimer);
    biliPollTimer = null;
    if (visible && state.mode === 'bilibili') {
      void syncFromBilibili({ silent: true });
      biliPollTimer = setInterval(() => {
        if (visible && state.mode === 'bilibili') void syncFromBilibili({ silent: true });
      }, 1500);
    }
  }

  function syncVisible(isVisible) {
    visible = !!isVisible;
    if (!visible && recentMenuOpen) toggleRecentPopover(false);
    syncBiliPolling();
  }

  function getState() {
    const activeIdx = findActiveCueIndex(state.currentTime);
    const activeCue = activeIdx >= 0 ? state.cues[activeIdx] : null;
    return {
      mode: state.mode,
      title: state.title,
      sourcePath: state.sourcePath,
      biliUrl: state.biliUrl,
      currentTime: Math.round((state.currentTime || 0) * 100) / 100,
      currentTimeLabel: formatTime(state.currentTime),
      duration: Math.round((state.duration || 0) * 100) / 100,
      durationLabel: formatTime(state.duration),
      paused: state.paused,
      speed: state.speed,
      muted: state.muted,
      volume: state.volume,
      totalCues: state.cues.length,
      subtitleSource: state.subtitleSource,
      biliLanguage: state.biliLanguage,
      biliLanguages: state.biliLanguages,
      autoFollow,
      biliPolling: !!biliPollTimer,
      filter: state.filter,
      activeCue: activeCue ? { from: activeCue.from, to: activeCue.to, time: formatTime(activeCue.from), text: activeCue.text } : null,
      notesRelPath: state.notesRelPath,
      diagramRelPath: state.diagramRelPath,
      transcriptCachePath: '.study/transcript.json',
      lastFrameRelPath: state.lastFrameRelPath,
      frameCount: state.frameCount,
      projectRoot: projectRoot(),
    };
  }

  function init() {
    if (initialized) return;
    initialized = true;
    loadAudioPrefs();
    renderPanelDom();
    syncUi();
    renderTranscript();
    void loadProjectStudyFiles();

    document.addEventListener('click', (e) => {
      if (recentMenuOpen && recentPopEl && !recentPopEl.contains(e.target) && !recentBtn?.contains(e.target)) {
        toggleRecentPopover(false);
      }
      const a = e.target?.closest?.('a[href]');
      if (!a) return;
      const href = a.getAttribute('href') || '';
      const m = /^(?:#study-seek=|study:\/\/seek\/)(\d+(?:\.\d+)?)/i.exec(href);
      if (!m) return;
      e.preventDefault();
      e.stopPropagation();
      void seekFromLink(Number(m[1]));
    }, true);

    try {
      window.myIDE?.fs?.onChanged?.((info) => {
        const p = String(info?.path || info?.filename || '').replace(/\\/g, '/');
        if (/\.study\/transcript\.json$/i.test(p)) {
          void loadProjectStudyFiles();
        }
      });
    } catch {}
  }

  return {
    init,
    syncVisible,
    setMode,
    onProjectChange: () => { void loadProjectStudyFiles(); },
    importLocalVideo,
    importSubtitleFile,
    parseSubtitleText,
    syncFromBilibili,
    fetchBilibiliSubtitles,
    openBilibiliUrl,
    openBuiltinBrowser,
    seek,
    seekRelative,
    seekFromLink,
    setPlaybackRate,
    togglePlayPause,
    toggleMute,
    setVolume,
    togglePip,
    addQuickNote,
    resumeAutoFollow,
    captureFrame,
    insertFrameIntoNotes,
    insertQuoteIntoNotes,
    openOrCreateArtifact,
    getTranscriptSlice,
    getRecentStudies: () => recentStudies.map((r) => ({ ...r, cues: Array.isArray(r.cues) ? r.cues.map((c) => ({ ...c })) : [] })),
    restoreRecentStudy,
    removeRecentStudy,
    askAi,
    getState,
    formatTime,
    onChange: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
  };
})();
window.StudyPanel = StudyPanel;
