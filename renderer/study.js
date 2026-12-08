// study.js —— 视频学习工作台（B站小窗/中栏大播放器分屏/独立置顶副屏 + 课程目录产物管理 + 字幕/大纲双视图 + 三栏布局）
const StudyPanel = (() => {
  const LS_KEY = 'myide-study-state:v1';
  const RECENT_LS_KEY = 'myide-study-recent:v1';
  const AUDIO_LS_KEY = 'myide-study-audio:v1';
  const ROOT_LS_KEY = 'myide-study-root:v1';
  const LIBRARY_MODE_LS_KEY = 'myide-study-library-mode:v1';
  const LIBRARY_ROOT_LS_KEY = 'myide-study-library-root:v1';
  const DOCK_LS_KEY = 'myide-study-bili-dock:v1';
  const CENTER_HEIGHT_LS_KEY = 'myide-study-center-height:v1';
  const POPOUT_PIN_LS_KEY = 'myide-study-popout-pin:v1';
  const DEFAULT_STUDY_BASE = 'study';
  const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
  const MAX_RECENT = 10;

  const STARTER_DRAWIO = `<mxfile host="MyIDE"><diagram id="study-arch" name="知识结构图"><mxGraphModel dx="1000" dy="620" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="827" pageHeight="1169"><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="n1" value="核心主题" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;" vertex="1" parent="1"><mxGeometry x="280" y="60" width="180" height="50" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>`;
  const STARTER_DEMO_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>课程原理交互演示</title>
<style>
  body { margin: 0; padding: 24px; font: 14px/1.6 system-ui, sans-serif; background: #181a1f; color: #e4e7ec; }
  .card { max-width: 720px; margin: 0 auto; padding: 20px; border-radius: 10px; background: #21242b; border: 1px solid #303540; }
</style>
</head>
<body>
  <div class="card">
    <h2>课程原理交互演示</h2>
    <p>可让右侧 AI 基于当前视频字幕与画面补充交互式演示内容。</p>
  </div>
</body>
</html>`;

  const WORKBENCH_LAYOUT_META = [
    { id: 'default', label: '学习左 · 文件中 · AI 右' },
    { id: 'ai-center', label: '学习左 · AI 中 · 文件右' },
    { id: 'files-left', label: '文件左 · AI 中 · 学习右' },
    { id: 'study-right', label: 'AI 左 · 文件中 · 学习右' },
  ];

  const ALWAYS_BLOCKING_SELECTORS = [
    '#modal-mask:not(.hidden)',
    'dialog[open]',
    '.resize-drag-overlay',
    '.img-lightbox',
    '.svg-fullscreen',
    '.md-table-fullscreen',
  ];

  const PANEL_POPOVER_SELECTORS = [
    '#study-course-pop:not(.hidden)',
    '#study-open-pop:not(.hidden)',
    '#study-settings-pop:not(.hidden)',
    '#study-more-pop:not(.hidden)',
  ];

  const LOCAL_OVERLAY_SELECTORS = [
    '#ctx-menu:not(.hidden)',
    '#ctx-submenu:not(.hidden)',
    '#bw-dd:not(.hidden)',
    '#bw-proxy-settings:not([hidden])',
    '#theme-menu:not([hidden])',
    '#toolbar-more-pop:not([hidden])',
    '.git-float-menu',
    '.diagram-context-menu',
    '.ai-reading-pop:not([hidden]):not(.hidden)',
    '.ai-perm-pop:not([hidden]):not(.hidden)',
    '#statusbar.sb-fonts-open',
  ];

  const IC = (d) => `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${d}</svg>`;
  const SVG = {
    history: IC('<circle cx="8" cy="8" r="5.5"/><path d="M8 4.8v3.4l2.2 1.3"/>'),
    subtitle: IC('<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M4.5 9.8h4M10 9.8h1.5M4.5 7.2h2.2M8.2 7.2h3.3"/>'),
    video: IC('<rect x="2" y="3.2" width="12" height="9.6" rx="1.5"/><path d="M6.6 5.9l3.8 2.1-3.8 2.1z"/>'),
    folder: IC('<path d="M2 4.2h4l1.2 1.4h6.8v6.2a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/>'),
    link: IC('<path d="M6.5 9.5a3.2 3.2 0 0 0 4.5 0l1.8-1.8a3.2 3.2 0 0 0-4.5-4.5L7.2 4.3"/><path d="M9.5 6.5a3.2 3.2 0 0 0-4.5 0L3.2 8.3a3.2 3.2 0 0 0 4.5 4.5l1.1-1.1"/>'),
    layout: IC('<rect x="2" y="2.8" width="12" height="10.4" rx="1.3"/><path d="M5.6 3v10M10.4 3v10"/>'),
    browser: IC('<circle cx="8" cy="8" r="5.6"/><path d="M2.6 8h10.8M8 2.4c1.6 1.6 1.6 9.6 0 11.2M8 2.4c-1.6 1.6-1.6 9.6 0 11.2"/>'),
    pipDock: IC('<rect x="2" y="3" width="12" height="10" rx="1.4"/><rect x="3.5" y="4.5" width="4.8" height="3.4" rx=".6"/>'),
    dockHide: IC('<rect x="2" y="3" width="12" height="10" rx="1.4"/><path d="M5.5 8h5"/>'),
    expand: IC('<path d="M5.5 2.8H2.8v2.7M10.5 2.8h2.7v2.7M2.8 10.5v2.7h2.7M13.2 10.5v2.7h-2.7"/>'),
    shrink: IC('<path d="M2.8 5.5h2.7V2.8M13.2 5.5h-2.7V2.8M5.5 13.2v-2.7H2.8M10.5 13.2v-2.7h2.7"/>'),
    popout: IC('<path d="M9 2.5h4.5V7M13.3 2.7 7.6 8.4"/><path d="M12.5 9.2v3.1a1.2 1.2 0 0 1-1.2 1.2H3.7a1.2 1.2 0 0 1-1.2-1.2V4.7a1.2 1.2 0 0 1 1.2-1.2h3.1"/>'),
    more: IC('<circle cx="3.5" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1" fill="currentColor" stroke="none"/>'),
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
    assets: IC('<rect x="2.4" y="2.6" width="11.2" height="10.8" rx="1.4"/><path d="M2.4 6.2h11.2M6.2 9.4h3.6"/>'),
    search: IC('<circle cx="7" cy="7" r="4.3"/><path d="M10.3 10.3l3.3 3.3"/>'),
    clear: IC('<path d="M4.6 4.6l6.8 6.8M11.4 4.6l-6.8 6.8"/>'),
    follow: IC('<path d="M8 3v7.6M4.8 7.6 8 10.8l3.2-3.2M3.6 13.2h8.8"/>'),
    enter: IC('<path d="M12.2 4.2v4.4a1.2 1.2 0 0 1-1.2 1.2H4.2"/><path d="M6.4 7.4 4 9.8l2.4 2.4"/>'),
    plus: IC('<path d="M8 3.2v9.6M3.2 8h9.6"/>'),
    chevronDown: IC('<path d="M4.2 6.2 8 10l3.8-3.8"/>'),
    gear: IC('<circle cx="8" cy="8" r="2.2"/><path d="M8 2.2v1.4M8 12.4v1.4M2.2 8h1.4M12.4 8h1.4M3.9 3.9l1 1M11.1 11.1l1 1M12.1 3.9l-1 1M4.9 11.1l-1 1"/>'),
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
    biliDock: 'mini', // 'mini' | 'hidden'
    subView: 'cues', // 'cues' | 'outline'
    outline: [], // [{ from, to, title, summary, keywords }]
    outlineSource: '', // '' | 'auto' | 'ai'
    withFrame: true,
    libraryMode: 'library', // 'library' | 'project'
    libraryRoot: '',
    // 独立学习库直接平铺在用户选定目录下，仅跟随代码项目时才默认落到 study/ 下防止污染仓库根
    studyBaseDir: '',
    courseDir: 'default',
    notesRelPath: 'default/notes.md',
    diagramRelPath: 'default/diagram.drawio',
    demoRelPath: 'default/demo.html',
    outlineRelPath: 'default/outline.json',
    framesDirRelPath: 'default/frames',
    transcriptRelPath: 'default/transcript.json',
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
  let lastSubError = null;
  let biliConnState = 'idle'; // 'idle' | 'linked' | 'paused' | 'no-video' | 'error'

  let biliDockMounted = false;
  let centerStageMode = false;
  let popoutMode = false;
  let popoutPinned = true;
  let localCollapsed = false;
  let centerHeightPx = 0;
  let dockSyncRaf = null;
  let dockSyncInFlight = false;
  let dockSyncDirty = false;
  let lastDockRectKey = '';
  let dockObserversAttached = false;
  let fsChangeTimer = null;

  let autoFollow = true;
  let lastActiveCueIdx = -1;
  let lastActiveOutlineIdx = -1;
  let lastScrollTop = 0;
  let programmaticScrollUntil = 0;
  let programmaticTargetTop = null;
  let programmaticDir = 0;

  let recentStudies = [];
  let courseAssetFiles = [];
  let activePopover = ''; // '' | 'course' | 'open' | 'settings' | 'more'
  let settingsPopAnchor = 'top'; // 'top' | 'bottom'
  let recentSelectedIdx = -1;
  let lastWatchedStudyRoot = '';

  let boundNoteAbsPath = '';
  let boundNoteVideos = [];
  let boundNoteActiveId = '';
  let lastBoundVideos = [];
  let activeFileLoadSeq = 0;
  let lastHandledFileKey = '';
  let lastHandledStudySig = '';

  let rootEl = null;
  let videoEl = null;
  let courseBtn = null;
  let courseTitleEl = null;
  let courseBadgeEl = null;
  let coursePopEl = null;
  let openVideoBtn = null;
  let openPopEl = null;
  let openInputEl = null;
  let settingsBtn = null;
  let settingsPopEl = null;
  let settingsCourseDirEl = null;
  let courseRevealBtn = null;
  let openDemoBtn = null;
  let noteVideosNoteEl = null;
  let noteVideosListEl = null;
  let noteBindCurrentBtn = null;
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
  let subCuesCountEl = null;
  let subOutlineCountEl = null;
  let subSearchEl = null;
  let subClearEl = null;
  let outlineRefreshBtn = null;
  let followPillEl = null;
  let statusEl = null;
  let statusCourseEl = null;
  let statusCourseLblEl = null;
  let libraryGuideEl = null;
  let libraryGuidePickBtn = null;
  let libraryGuideUseProjBtn = null;
  let libraryFullPathEl = null;
  let libraryFollowSwitchBtn = null;
  let libraryPickBtn = null;
  let libraryPickLblEl = null;
  let libraryRevealBtn = null;
  let libraryOpenTreeBtn = null;
  let biliMiniSlotEl = null;
  let biliMiniHintEl = null;
  let biliConnDotEl = null;
  let biliSourceTagEl = null;
  let biliDockToggleBtn = null;
  let biliCenterBtn = null;
  let biliPopoutBtn = null;
  let biliRefreshBtn = null;
  let biliLangSelectEl = null;
  let emptyVideoEl = null;
  let videoWrapEl = null;
  let videoCornerEl = null;
  let localStatusEl = null;
  let localCenterBtn = null;
  let localPopoutBtn = null;
  let localDockToggleBtn = null;
  let biliCardEl = null;
  let withFrameBtn = null;
  let quickNoteTsEl = null;
  let quickNoteInputEl = null;
  let frameCountEl = null;
  let openLastFrameBtn = null;
  let recentListEl = null;
  let moreBtn = null;
  let morePopEl = null;
  let moreBiliSecEl = null;
  let moreLocalSecEl = null;
  let moreFetchSubBtn = null;
  let moreDockBtn = null;
  let centerStageEl = null;
  let centerTitleEl = null;
  let centerPopoutBtn = null;
  let centerExitBtn = null;
  let centerSlotEl = null;
  let centerResizerEl = null;
  const listeners = new Set();

  function projectRoot() {
    return window.App?.root || '';
  }

  function normalizeRootDir(p) {
    const raw = String(p || '').trim();
    if (!raw) return '';
    if (/^[a-zA-Z]:[\\/]?$/.test(raw)) return raw.slice(0, 2) + '\\';
    if (raw === '/' || raw === '\\') return raw;
    return raw.replace(/[\\/]+$/, '');
  }

  function dirBaseName(p) {
    const clean = normalizeRootDir(p);
    if (!clean) return '';
    if (/^[a-zA-Z]:\\$/.test(clean) || clean === '/' || clean === '\\') return clean;
    return clean.split(/[\\/]/).pop() || clean;
  }

  function isPathInsideDir(targetPath, dirPath) {
    const t = normPath(targetPath).replace(/\\+$/, '');
    const d = normPath(dirPath).replace(/\\+$/, '');
    if (!t || !d) return false;
    if (t === d) return true;
    const prefix = d.endsWith('\\') ? d : d + '\\';
    return t.startsWith(prefix);
  }

  function effectiveStudyRoot() {
    return state.libraryMode === 'project'
      ? normalizeRootDir(projectRoot())
      : normalizeRootDir(state.libraryRoot);
  }

  function normPath(p) {
    return String(p || '').replace(/\//g, '\\').toLowerCase();
  }

  function isAbsPath(p) {
    return /^(?:[a-zA-Z]:[\\/]|\\\\|\/)/.test(String(p || '').trim());
  }

  function resolveStudyPath(p) {
    const raw = String(p || '').trim();
    if (!raw) return '';
    if (isAbsPath(raw)) return raw;
    const root = effectiveStudyRoot();
    return root ? joinPath(root, raw) : raw;
  }

  function dirOfPath(p) {
    const clean = String(p || '').replace(/[\\/]+$/, '');
    const idx = Math.max(clean.lastIndexOf('\\'), clean.lastIndexOf('/'));
    return idx >= 0 ? clean.slice(0, idx) : '';
  }

  function relativePathBetweenDirs(fromDirAbs, toFileAbs) {
    const fromParts = String(fromDirAbs || '').replace(/\\/g, '/').replace(/\/+$/, '').split('/').filter(Boolean);
    const toParts = String(toFileAbs || '').replace(/\\/g, '/').split('/').filter(Boolean);
    if (!fromParts.length || !toParts.length) return toRelPath(toFileAbs);
    if (fromParts[0].toLowerCase() !== toParts[0].toLowerCase()) return toRelPath(toFileAbs);
    let i = 0;
    while (i < fromParts.length && i < toParts.length && fromParts[i].toLowerCase() === toParts[i].toLowerCase()) i++;
    const up = new Array(fromParts.length - i).fill('..');
    return [...up, ...toParts.slice(i)].join('/');
  }

  function joinPath(base, rel) {
    const cleanBase = String(base || '').replace(/[\\/]+$/, '');
    const cleanRel = String(rel || '').replace(/^[\\/]+/, '').replace(/\//g, '\\');
    return cleanBase ? `${cleanBase}\\${cleanRel}` : cleanRel;
  }

  function toRelPath(absPath) {
    const root = effectiveStudyRoot();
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
      const m = /^\/video\/(BV[0-9A-Za-z]{8,14})(?:\/|$)/i.exec(u.pathname);
      if (!m) return '';
      const p = Number(u.searchParams.get('p') || 1);
      return `${m[1]}?p=${Number.isFinite(p) && p > 0 ? p : 1}`;
    } catch {
      return '';
    }
  }

  function normalizeRelDir(rawDir) {
    const parts = String(rawDir || '')
      .replace(/\\/g, '/')
      .split('/')
      .map((s) => s.trim())
      .filter((s) => s && s !== '.' && s !== '..');
    return parts.join('/');
  }

  function sanitizeCourseSlug(raw) {
    const cleaned = String(raw || '')
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '');
    return cleaned.slice(0, 36) || 'course';
  }

  function defaultStudyBase(mode = state.libraryMode) {
    return mode === 'project' ? DEFAULT_STUDY_BASE : '';
  }

  function resolveStoredStudyBase(rawValue, mode = state.libraryMode) {
    const normalized = normalizeRelDir(rawValue);
    if (mode === 'project') {
      return normalized || (rawValue === '' ? '' : DEFAULT_STUDY_BASE);
    }
    // 独立学习库下默认不套娃 study/；旧版缓存中自动生成的 'study' 一律视为未自定义并清理
    return normalized && normalized !== DEFAULT_STUDY_BASE ? normalized : '';
  }

  function computeCourseDir() {
    const base = normalizeRelDir(state.studyBaseDir);
    let folder = 'default';
    if (state.mode === 'bilibili' && state.biliUrl) {
      const key = biliVideoKey(state.biliUrl);
      const bvMatch = /^(BV[0-9A-Za-z]{8,14})\?p=(\d+)/i.exec(key);
      const slug = sanitizeCourseSlug(state.title || bvMatch?.[1] || 'bilibili');
      if (bvMatch) {
        const tail = bvMatch[1].slice(-6);
        const pSuffix = Number(bvMatch[2]) > 1 ? `-p${bvMatch[2]}` : '';
        folder = `${slug}-${tail}${pSuffix}`;
      } else {
        folder = slug;
      }
    } else if (state.mode === 'local' && state.sourcePath) {
      const stem = state.sourcePath.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
      folder = sanitizeCourseSlug(state.title || stem || 'local');
    }
    return base ? `${base}/${folder}` : folder;
  }

  function setCourseDirPaths(rawDir) {
    const dir = normalizeRelDir(rawDir) || (normalizeRelDir(state.studyBaseDir) ? `${normalizeRelDir(state.studyBaseDir)}/default` : 'default');
    state.courseDir = dir;
    state.notesRelPath = `${dir}/notes.md`;
    state.diagramRelPath = `${dir}/diagram.drawio`;
    state.demoRelPath = `${dir}/demo.html`;
    state.outlineRelPath = `${dir}/outline.json`;
    state.framesDirRelPath = `${dir}/frames`;
    state.transcriptRelPath = `${dir}/transcript.json`;
  }

  function syncCoursePaths() {
    setCourseDirPaths(computeCourseDir());
  }

  function videoMatchKey(v) {
    if (!v) return '';
    const mode = v.mode === 'bilibili' ? 'bilibili' : 'local';
    if (mode === 'bilibili') {
      const raw = String(v.url || v.biliUrl || '').trim();
      if (!raw) return '';
      return 'bili:' + (biliVideoKey(raw) || raw).toLowerCase();
    }
    const rawPath = String(v.path || v.sourcePath || '').trim();
    if (!rawPath) return '';
    return 'local:' + normPath(resolveStudyPath(rawPath));
  }

  function hasCurrentVideo() {
    return state.mode === 'bilibili' ? !!String(state.biliUrl || '').trim() : !!String(state.sourcePath || '').trim();
  }

  function buildCurrentVideoDescriptor() {
    if (!hasCurrentVideo()) return null;
    const isBili = state.mode === 'bilibili';
    const fallbackTitle = isBili
      ? (biliVideoKey(state.biliUrl) || state.biliUrl)
      : (state.sourcePath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || '本地视频');
    return {
      title: state.title || fallbackTitle,
      mode: isBili ? 'bilibili' : 'local',
      ...(isBili ? { url: normalizeBiliInput(state.biliUrl) } : { path: state.sourcePath }),
      courseDir: state.courseDir || computeCourseDir(),
      lastTime: Math.max(0, Math.round(state.currentTime || 0)),
    };
  }

  function parseSeekTarget(raw) {
    if (typeof raw === 'number') {
      return Number.isFinite(raw) && raw >= 0 ? { videoId: '', seconds: raw } : null;
    }
    if (raw && typeof raw === 'object') {
      const sec = Number(raw.seconds);
      if (!Number.isFinite(sec) || sec < 0) return null;
      return { videoId: String(raw.videoId || '').trim().toLowerCase(), seconds: sec };
    }
    const str = String(raw || '').trim();
    if (!str) return null;
    const m = /^(?:(?:#study-seek=|study:\/\/seek\/))?(?:([a-z0-9_-]+)@)?(\d+(?:\.\d+)?)$/i.exec(str);
    if (!m) return null;
    const sec = Number(m[2]);
    if (!Number.isFinite(sec) || sec < 0) return null;
    return { videoId: m[1] ? m[1].toLowerCase() : '', seconds: sec };
  }

  function formatSeekLink(seconds, customTimeText = '', boundInfo = null) {
    const sec = Math.max(0, Math.floor(Number(seconds) || 0));
    const timeText = customTimeText || formatTime(sec);
    const videos = Array.isArray(boundInfo?.videos) ? boundInfo.videos : boundNoteVideos;
    const activeId = String(boundInfo?.activeId || boundNoteActiveId || '').trim();
    if (videos.length >= 2 && activeId) {
      return `[${activeId.toUpperCase()} ${timeText}](#study-seek=${activeId.toLowerCase()}@${sec})`;
    }
    return `[${timeText}](#study-seek=${sec})`;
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

  function parseOutlineTime(raw) {
    if (raw === null || raw === undefined) return NaN;
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
    const s = String(raw).trim();
    if (!s) return NaN;
    if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
    if (/^\d{1,3}:\d{1,2}(?::\d{1,2})?(?:[.,]\d+)?$/.test(s)) {
      return parseTimestampToken(s);
    }
    return NaN;
  }

  function parseOutlineJson(rawText) {
    const text = String(rawText || '').replace(/^\uFEFF/, '').trim();
    if (!text) return { sections: [], source: '' };
    try {
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.sections)
          ? parsed.sections
          : Array.isArray(parsed?.outline)
            ? parsed.outline
            : Array.isArray(parsed?.chapters)
              ? parsed.chapters
              : Array.isArray(parsed?.items)
                ? parsed.items
                : [];
      const sections = list
        .map((item, i) => {
          const rawFrom = item?.from ?? item?.start ?? item?.start_time ?? item?.startTime ?? 0;
          const from = parseOutlineTime(rawFrom);
          const rawTo = item?.to ?? item?.end ?? item?.end_time ?? item?.endTime;
          const parsedTo = rawTo === undefined || rawTo === null || rawTo === '' ? from : parseOutlineTime(rawTo);
          const to = Number.isFinite(parsedTo) ? parsedTo : from;
          const title = String(item?.title ?? item?.heading ?? item?.name ?? '').trim() || `第 ${i + 1} 节`;
          const summary = String(item?.summary ?? item?.desc ?? item?.description ?? '').replace(/\s+/g, ' ').trim();
          const kwSource = Array.isArray(item?.keywords) ? item.keywords : (Array.isArray(item?.tags) ? item.tags : []);
          const keywords = kwSource.map((k) => String(k || '').trim()).filter(Boolean).slice(0, 5);
          if (!Number.isFinite(from) || from < 0) return null;
          return {
            from: Math.round(from * 100) / 100,
            to: Math.round(Math.max(from, to) * 100) / 100,
            title,
            summary,
            keywords,
          };
        })
        .filter(Boolean)
        .sort((a, b) => a.from - b.from);
      const source = parsed?.generatedBy === 'auto' ? 'auto' : (sections.length ? 'ai' : '');
      return { sections, source };
    } catch {
      return { sections: [], source: '' };
    }
  }

  function buildQuickOutlineFromCues(cues = state.cues) {
    if (!Array.isArray(cues) || !cues.length) return [];
    const total = cues.length;
    const startSec = cues[0].from;
    const endSec = Math.max(startSec, cues.at(-1)?.to || cues.at(-1)?.from || startSec);
    const totalSpan = Math.max(1, endSec - startSec);
    const targetSections = total <= 4 ? 1 : Math.min(8, Math.max(3, Math.round(total / 12) || Math.round(totalSpan / 180) || 4));
    const chunkSize = Math.max(1, Math.ceil(total / targetSections));
    const sections = [];
    for (let i = 0; i < total; i += chunkSize) {
      const slice = cues.slice(i, i + chunkSize);
      if (!slice.length) continue;
      const from = slice[0].from;
      const to = Math.max(from, slice.at(-1).to || slice.at(-1).from);
      const firstText = slice[0].text.replace(/[。！？!?,，；;]+$/, '');
      const title = firstText.length > 26 ? firstText.slice(0, 26) + '…' : firstText;
      const summary = slice.slice(0, 3).map((c) => c.text).join(' ').slice(0, 96);
      sections.push({
        from,
        to,
        title: `${sections.length + 1}. ${title}`,
        summary,
        keywords: [],
      });
    }
    return sections;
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

  function findActiveOutlineIndex(sec) {
    if (!state.outline.length) return -1;
    let best = 0;
    for (let i = 0; i < state.outline.length; i++) {
      if (state.outline[i].from <= sec + 0.5) best = i;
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

  function loadLibraryPrefs() {
    try {
      const mode = localStorage.getItem(LIBRARY_MODE_LS_KEY);
      state.libraryMode = mode === 'project' ? 'project' : 'library';
    } catch {
      state.libraryMode = 'library';
    }
    try {
      const dir = localStorage.getItem(LIBRARY_ROOT_LS_KEY);
      state.libraryRoot = dir ? normalizeRootDir(dir) : '';
    } catch {
      state.libraryRoot = '';
    }
  }

  function saveLibraryPrefs() {
    try { localStorage.setItem(LIBRARY_MODE_LS_KEY, state.libraryMode); } catch {}
    try { localStorage.setItem(LIBRARY_ROOT_LS_KEY, state.libraryRoot || ''); } catch {}
  }

  function syncLibraryWatch() {
    const target = state.libraryMode === 'library' ? normalizeRootDir(state.libraryRoot) : '';
    if (normPath(target) === normPath(lastWatchedStudyRoot)) return;
    lastWatchedStudyRoot = target;
    try { void window.myIDE?.study?.watchRoot?.(target); } catch {}
  }

  function loadAudioPrefs() {
    try {
      const raw = localStorage.getItem(AUDIO_LS_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (Number.isFinite(saved.volume)) state.volume = Math.max(0, Math.min(1, Number(saved.volume)));
        if (typeof saved.muted === 'boolean') state.muted = saved.muted;
      }
    } catch {}
    try {
      const dock = localStorage.getItem(DOCK_LS_KEY);
      if (dock === 'mini' || dock === 'hidden') state.biliDock = dock;
    } catch {}
    try {
      const pinRaw = localStorage.getItem(POPOUT_PIN_LS_KEY);
      if (pinRaw === '0' || pinRaw === 'false') popoutPinned = false;
      else if (pinRaw === '1' || pinRaw === 'true') popoutPinned = true;
    } catch {}
    try {
      const hRaw = parseFloat(localStorage.getItem(CENTER_HEIGHT_LS_KEY) || '');
      if (Number.isFinite(hRaw) && hRaw >= 120) centerHeightPx = Math.round(hRaw);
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
      const key = LS_KEY + ':' + (effectiveStudyRoot() || 'global');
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
        studyBaseDir: state.studyBaseDir,
        courseDir: state.courseDir,
        notesRelPath: state.notesRelPath,
        diagramRelPath: state.diagramRelPath,
        demoRelPath: state.demoRelPath,
        outlineRelPath: state.outlineRelPath,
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
    const key = RECENT_LS_KEY + ':' + (effectiveStudyRoot() || 'global');
    const serialized = (items) => JSON.stringify(items.slice(0, MAX_RECENT));
    try {
      localStorage.setItem(key, serialized(recentStudies));
    } catch {
      try {
        const compact = recentStudies.map((it) => ({ ...it, cues: [] }));
        localStorage.setItem(key, serialized(compact));
      } catch {}
    }
  }

  async function persistRecentFile() {
    const root = effectiveStudyRoot();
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
      courseDir: state.courseDir || existing?.courseDir || '',
      updatedAt: touchTime || !existing?.updatedAt ? new Date().toISOString() : existing.updatedAt,
    };
    if (idx >= 0) recentStudies[idx] = entry;
    else recentStudies.unshift(entry);
    recentStudies = sortRecentDesc(recentStudies).slice(0, MAX_RECENT);
    saveRecentLocal();
    if (touchTime) void persistRecentFile();
    syncRecentBadge();
  }

  async function persistStudyCache() {
    saveLocalMeta();
    const root = effectiveStudyRoot();
    if (!root || !window.myIDE?.fs?.writeFile) return;
    const metaJson = JSON.stringify({
      mode: state.mode,
      sourcePath: state.sourcePath,
      biliUrl: state.biliUrl,
      title: state.title,
      currentTime: Math.round(state.currentTime),
      duration: Math.round(state.duration),
      speed: state.speed,
      biliLanguage: state.biliLanguage,
      biliLanguages: state.biliLanguages,
      studyBaseDir: state.studyBaseDir,
      courseDir: state.courseDir,
      notesRelPath: state.notesRelPath,
      diagramRelPath: state.diagramRelPath,
      demoRelPath: state.demoRelPath,
      outlineRelPath: state.outlineRelPath,
      lastFrameRelPath: state.lastFrameRelPath,
      lastFrameTime: state.lastFrameTime,
      frameCount: state.frameCount,
      updatedAt: new Date().toISOString(),
    }, null, 2);

    try {
      const studyDir = joinPath(root, '.study');
      await window.myIDE.fs.mkdir?.(studyDir);
      await window.myIDE.fs.writeFile(joinPath(studyDir, 'source.json'), metaJson, 'utf8');

      const courseAbsDir = joinPath(root, state.courseDir);
      await window.myIDE.fs.mkdir?.(courseAbsDir);
      await window.myIDE.fs.writeFile(joinPath(courseAbsDir, 'source.json'), metaJson, 'utf8');

      if (state.cues.length) {
        const transcriptJson = JSON.stringify({
          title: state.title,
          source: state.subtitleSource || state.biliUrl || state.sourcePath,
          cues: state.cues,
        }, null, 2);
        await window.myIDE.fs.writeFile(joinPath(studyDir, 'transcript.json'), transcriptJson, 'utf8');
        await window.myIDE.fs.writeFile(joinPath(root, state.transcriptRelPath), transcriptJson, 'utf8');
      }
      await persistRecentFile();
    } catch {}
  }

  async function persistOutlineFile(sections = state.outline, source = state.outlineSource) {
    const root = effectiveStudyRoot();
    if (!root || !window.myIDE?.fs?.writeFile || !sections.length) return;
    try {
      await window.myIDE.fs.mkdir?.(joinPath(root, state.courseDir));
      const payload = JSON.stringify({
        title: state.title,
        generatedBy: source || 'auto',
        updatedAt: new Date().toISOString(),
        sections,
      }, null, 2);
      await window.myIDE.fs.writeFile(joinPath(root, state.outlineRelPath), payload, 'utf8');
    } catch {}
  }

  function outlineSignature(sections = state.outline, source = state.outlineSource) {
    if (!Array.isArray(sections) || !sections.length) return '';
    return JSON.stringify(sections.map((s) => [s.from, s.to, s.title, s.summary, s.keywords])) + '|' + (source || '');
  }

  function cuesSignature(cues = state.cues) {
    if (!Array.isArray(cues) || !cues.length) return '0';
    return `${cues.length}|${cues[0]?.from ?? ''}:${cues[0]?.text ?? ''}|${cues.at(-1)?.to ?? ''}:${cues.at(-1)?.text ?? ''}`;
  }

  async function readCourseOutlineCandidate(root, seqAtStart = projectLoadSeq, { courseOnly = false } = {}) {
    if (!root || !window.myIDE?.fs?.readFile) return { sections: [], source: '', found: false };
    const candidates = courseOnly ? [state.outlineRelPath] : [state.outlineRelPath, '.study/outline.json'];
    for (const rel of candidates) {
      try {
        const res = await window.myIDE.fs.readFile(joinPath(root, rel), 'utf8');
        if (seqAtStart !== projectLoadSeq) return { stale: true };
        if (res && typeof res.content === 'string') {
          const parsed = parseOutlineJson(res.content);
          if (parsed.sections.length) {
            return { sections: parsed.sections, source: parsed.source, found: true };
          }
        }
      } catch {}
    }
    return { sections: [], source: '', found: false };
  }

  async function loadCourseOutline({ seqAtStart = projectLoadSeq, courseOnly = false } = {}) {
    const root = effectiveStudyRoot();
    if (!root || !window.myIDE?.fs?.readFile) return false;
    const candidate = await readCourseOutlineCandidate(root, seqAtStart, { courseOnly });
    if (candidate.stale) return false;
    state.outline = candidate.sections;
    state.outlineSource = candidate.source;
    return candidate.found;
  }

  async function refreshOutlineNow({ silent = false } = {}) {
    const root = effectiveStudyRoot();
    if (!root) {
      const msg = state.libraryMode === 'library' ? '请先选择学习文件夹' : '请先打开一个项目目录';
      if (!silent) setStatus(msg);
      return { ok: false, error: msg };
    }
    const prevSig = outlineSignature();
    const seqAtStart = projectLoadSeq;
    const courseDirAtStart = state.courseDir;
    const candidate = await readCourseOutlineCandidate(root, seqAtStart);
    if (candidate.stale || effectiveStudyRoot() !== root || state.courseDir !== courseDirAtStart) {
      return { ok: false, stale: true };
    }
    const nextSig = outlineSignature(candidate.sections, candidate.source);
    const changed = nextSig !== prevSig;
    state.outline = candidate.sections;
    state.outlineSource = candidate.source;
    if (changed) {
      const prevTop = subListEl?.scrollTop || 0;
      syncUi();
      renderTranscript();
      if (subListEl && prevTop > 0) subListEl.scrollTop = prevTop;
      highlightActiveCue({ forceScroll: false });
      notify();
    } else if (!silent) {
      syncUi();
    }
    if (!silent) {
      setStatus(state.outline.length ? `已刷新大纲（${state.outline.length} 章）` : '暂未找到 outline.json');
    }
    return { ok: true, changed, count: state.outline.length };
  }

  async function reloadCurrentCourseOnFsChange() {
    const rootAtStart = effectiveStudyRoot();
    if (!rootAtStart || !window.myIDE?.fs?.readFile) return;
    const seqAtStart = projectLoadSeq;
    const courseDirAtStart = state.courseDir;

    const prevOutlineSig = outlineSignature();
    const prevCuesSig = cuesSignature();
    const prevAssetsSig = courseAssetFiles.map((f) => f.name).join('|');

    const outlineCandidate = await readCourseOutlineCandidate(rootAtStart, seqAtStart);
    if (outlineCandidate.stale || effectiveStudyRoot() !== rootAtStart || state.courseDir !== courseDirAtStart) return;

    let nextCues = null;
    let nextSubSource = state.subtitleSource;
    for (const trRel of [state.transcriptRelPath, '.study/transcript.json']) {
      try {
        const trRes = await window.myIDE.fs.readFile(joinPath(rootAtStart, trRel), 'utf8');
        if (seqAtStart !== projectLoadSeq || effectiveStudyRoot() !== rootAtStart || state.courseDir !== courseDirAtStart) return;
        if (trRes && typeof trRes.content === 'string') {
          const parsedCues = parseSubtitleText(trRes.content, 'json');
          if (parsedCues.length) {
            nextCues = parsedCues;
            if (!state.subtitleSource || /(?:^|[\\/])transcript\.json$/i.test(state.subtitleSource)) {
              nextSubSource = trRel;
            }
            break;
          }
        }
      } catch {}
    }

    await refreshCourseAssets(seqAtStart);
    if (seqAtStart !== projectLoadSeq || effectiveStudyRoot() !== rootAtStart || state.courseDir !== courseDirAtStart) return;

    let changed = false;
    const nextOutlineSig = outlineSignature(outlineCandidate.sections, outlineCandidate.source);
    if (nextOutlineSig !== prevOutlineSig) {
      state.outline = outlineCandidate.sections;
      state.outlineSource = outlineCandidate.source;
      changed = true;
    }

    if (nextCues && cuesSignature(nextCues) !== prevCuesSig) {
      const canReplaceCues = !state.cues.length || !state.subtitleSource || /(?:^|[\\/])transcript\.json$/i.test(state.subtitleSource);
      if (canReplaceCues) {
        state.cues = nextCues;
        state.subtitleSource = nextSubSource;
        if (!state.duration && nextCues.at(-1)?.to) state.duration = nextCues.at(-1).to;
        changed = true;
      }
    }

    const nextAssetsSig = courseAssetFiles.map((f) => f.name).join('|');
    if (nextAssetsSig !== prevAssetsSig && activePopover === 'settings') {
      renderPopovers();
    }

    if (changed) {
      const prevTop = subListEl?.scrollTop || 0;
      syncUi();
      renderTranscript();
      if (subListEl && prevTop > 0) subListEl.scrollTop = prevTop;
      highlightActiveCue({ forceScroll: false });
      notify();
    }
  }

  function scheduleFsReload(info) {
    const root = effectiveStudyRoot();
    if (!root) return;
    const cleanRoot = normPath(root).replace(/\\+$/, '');
    if (info?.root) {
      const infoRoot = normPath(info.root).replace(/\\+$/, '');
      if (infoRoot !== cleanRoot) return;
    } else {
      const rawPath = String(info?.path || info?.filename || '');
      if (!rawPath) return;
      if (/^[a-zA-Z]:[\\/]|^\\\\|^\//.test(rawPath)) {
        const np = normPath(rawPath);
        if (!np.startsWith(cleanRoot + '\\') && np !== cleanRoot) return;
      }
    }
    clearTimeout(fsChangeTimer);
    fsChangeTimer = setTimeout(() => {
      fsChangeTimer = null;
      void reloadCurrentCourseOnFsChange();
    }, 350);
  }

  async function refreshCourseAssets(seqAtStart = projectLoadSeq) {
    const root = effectiveStudyRoot();
    if (!root || !window.myIDE?.fs?.readDir) {
      courseAssetFiles = [];
      return;
    }
    try {
      const items = await window.myIDE.fs.readDir(joinPath(root, state.courseDir));
      if (seqAtStart !== projectLoadSeq) return;
      if (Array.isArray(items)) {
        courseAssetFiles = items
          .filter((it) => it && it.type === 'file' && /\.(md|drawio|html|htm|json|srt|vtt)$/i.test(it.name || ''))
          .sort((a, b) => String(a.name).localeCompare(String(b.name)));
      } else {
        courseAssetFiles = [];
      }
    } catch {
      courseAssetFiles = [];
    }
  }

  async function refreshFrameStats(root, seqAtStart) {
    if (!root || !window.myIDE?.fs?.readDir) return;
    for (const dirRel of [state.framesDirRelPath, '.study/frames']) {
      try {
        const items = await window.myIDE.fs.readDir(joinPath(root, dirRel));
        if (seqAtStart !== projectLoadSeq) return;
        if (!Array.isArray(items) || !items.length) continue;
        const imgs = items
          .filter((it) => it && it.type === 'file' && /\.(png|jpg|jpeg|webp)$/i.test(it.name || ''))
          .sort((a, b) => (Number(b.mtime || 0) - Number(a.mtime || 0)) || String(b.name).localeCompare(String(a.name)));
        if (imgs.length) {
          state.frameCount = imgs.length;
          if (!state.lastFrameRelPath) {
            state.lastFrameRelPath = `${dirRel}/${imgs[0].name}`;
          }
          return;
        }
      } catch {}
    }
  }

  /* ---------- Markdown YAML Frontmatter 单/多视频无损读写 & 笔记绑定 ---------- */
  function isMarkdownFilePath(p) {
    return /\.(md|markdown)$/i.test(String(p || '').trim());
  }

  function splitMarkdownFrontmatter(rawText) {
    const src = String(rawText == null ? '' : rawText);
    const bom = src.startsWith('\uFEFF') ? '\uFEFF' : '';
    const content = bom ? src.slice(1) : src;
    const eol = content.includes('\r\n') ? '\r\n' : '\n';
    const openMatch = /^---[ \t]*(?:\r?\n|$)/.exec(content);
    if (!openMatch) {
      return { bom, eol, hasFrontmatter: false, fmLines: [], body: content, fmEndOffset: bom.length, hasCloseNewline: false };
    }
    const afterOpen = openMatch[0].length;
    const lines = content.slice(afterOpen).split(/\r?\n/);
    let closeLineIdx = -1;
    let offset = afterOpen;
    let closeEndOffset = afterOpen;
    let hasCloseNewline = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^---[ \t]*$/.test(line)) {
        closeLineIdx = i;
        const afterClose = offset + line.length;
        const nl = /^\r?\n/.exec(content.slice(afterClose));
        hasCloseNewline = !!nl;
        closeEndOffset = afterClose + (nl ? nl[0].length : 0);
        break;
      }
      offset += line.length;
      const nl = /^\r?\n/.exec(content.slice(offset));
      if (nl) offset += nl[0].length;
    }
    if (closeLineIdx < 0) {
      return { bom, eol, hasFrontmatter: false, fmLines: [], body: content, fmEndOffset: bom.length, hasCloseNewline: false };
    }
    return {
      bom,
      eol,
      hasFrontmatter: true,
      fmLines: lines.slice(0, closeLineIdx),
      body: content.slice(closeEndOffset),
      fmEndOffset: bom.length + closeEndOffset,
      hasCloseNewline,
    };
  }

  function stripYamlComment(raw) {
    const s = String(raw || '');
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === "'" && !inDouble) {
        if (inSingle && s[i + 1] === "'") { i++; continue; }
        inSingle = !inSingle;
      } else if (ch === '"' && !inSingle) {
        if (ch === '"' && s[i - 1] !== '\\') inDouble = !inDouble;
      } else if (ch === '#' && !inSingle && !inDouble) {
        if (i === 0 || /\s/.test(s[i - 1])) return s.slice(0, i);
      }
    }
    return s;
  }

  function parseYamlScalar(raw) {
    const cleaned = stripYamlComment(raw).trim();
    if (!cleaned) return '';
    if (cleaned === 'null' || cleaned === '~') return '';
    if (cleaned.startsWith("'") && cleaned.endsWith("'") && cleaned.length >= 2) {
      return cleaned.slice(1, -1).replace(/''/g, "'");
    }
    if (cleaned.startsWith('"') && cleaned.endsWith('"') && cleaned.length >= 2) {
      try { return String(JSON.parse(cleaned)); } catch {}
      return cleaned.slice(1, -1).replace(/\\(["\\])/g, '$1').replace(/\\n/g, '\n').replace(/\\t/g, '\t');
    }
    return cleaned;
  }

  function parseInlineYamlMap(raw) {
    const inner = String(raw || '').trim().replace(/^\{/, '').replace(/\}$/, '').trim();
    const out = {};
    if (!inner) return out;
    const parts = [];
    let cur = '';
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (ch === "'" && !inDouble) {
        if (inSingle && inner[i + 1] === "'") { cur += "''"; i++; continue; }
        inSingle = !inSingle;
      } else if (ch === '"' && !inSingle && inner[i - 1] !== '\\') {
        inDouble = !inDouble;
      } else if (ch === ',' && !inSingle && !inDouble) {
        parts.push(cur);
        cur = '';
        continue;
      }
      cur += ch;
    }
    if (cur.trim()) parts.push(cur);
    for (const part of parts) {
      const idx = part.indexOf(':');
      if (idx > 0) {
        const k = part.slice(0, idx).trim();
        const v = parseYamlScalar(part.slice(idx + 1));
        if (k) out[k] = v;
      }
    }
    return out;
  }

  function locateStudyYamlBlock(fmLines) {
    let startIdx = -1;
    for (let i = 0; i < fmLines.length; i++) {
      if (/^study\s*:/.test(fmLines[i])) {
        startIdx = i;
        break;
      }
    }
    if (startIdx < 0) return { startIdx: -1, endIdx: -1 };
    let endIdx = fmLines.length;
    for (let i = startIdx + 1; i < fmLines.length; i++) {
      const line = fmLines[i];
      if (/^[^\s#-][^:]*:/.test(line)) {
        endIdx = i;
        break;
      }
    }
    // 保留紧邻下一个顶层键之前的空行，避免修改 study 时破坏原有段落间距
    while (endIdx > startIdx + 1 && !String(fmLines[endIdx - 1]).trim() && endIdx < fmLines.length) {
      endIdx--;
    }
    return { startIdx, endIdx };
  }

  function nextVideoId(videos) {
    let maxNum = 0;
    for (const v of videos) {
      const m = /^v(\d+)$/i.exec(String(v?.id || '').trim());
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    return `v${maxNum + 1}`;
  }

  function normalizeBoundVideos(rawList, rawActive = '') {
    const normalized = [];
    const usedIds = new Set();
    for (const item of Array.isArray(rawList) ? rawList : []) {
      if (!item || typeof item !== 'object') continue;
      const rawUrl = String(item.url || item.biliUrl || '').trim();
      const rawPath = String(item.path || item.sourcePath || '').trim();
      const mode = item.mode === 'bilibili' || (!item.mode && rawUrl && !rawPath) ? 'bilibili' : 'local';
      const url = mode === 'bilibili' && rawUrl ? normalizeBiliInput(rawUrl) : '';
      const path = mode === 'local' ? rawPath : '';
      if (mode === 'bilibili' && !url) continue;
      if (mode === 'local' && !path) continue;
      let id = String(item.id || '').trim().toLowerCase();
      if (!id || usedIds.has(id)) id = nextVideoId(normalized);
      usedIds.add(id);
      const fallbackTitle = mode === 'bilibili'
        ? (biliVideoKey(url) || url)
        : (path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || '本地视频');
      const entry = {
        id,
        title: String(item.title || '').trim() || fallbackTitle,
        mode,
        ...(mode === 'bilibili' ? { url } : { path }),
        courseDir: normalizeRelDir(item.courseDir || ''),
        lastTime: Math.max(0, Math.round(Number(item.lastTime ?? item.currentTime ?? 0) || 0)),
      };
      normalized.push(entry);
    }
    const reqActive = String(rawActive || '').trim().toLowerCase();
    const matched = normalized.find((v) => v.id === reqActive);
    const active = matched ? matched.id : (normalized[0]?.id || '');
    return { active, videos: normalized };
  }

  function parseStudyYaml(rawText) {
    const split = splitMarkdownFrontmatter(rawText);
    if (!split.hasFrontmatter) {
      return { hasStudy: false, active: '', videos: [], studySig: '' };
    }
    const { startIdx, endIdx } = locateStudyYamlBlock(split.fmLines);
    if (startIdx < 0) {
      return { hasStudy: false, active: '', videos: [], studySig: '' };
    }
    const blockLines = split.fmLines.slice(startIdx, endIdx);
    let active = '';
    const rawVideos = [];
    let inVideos = false;
    let videosKeyIndent = -1;
    let curItem = null;

    const flushItem = () => {
      if (curItem && Object.keys(curItem).length) rawVideos.push(curItem);
      curItem = null;
    };

    for (let i = 1; i < blockLines.length; i++) {
      const lineNoComment = stripYamlComment(blockLines[i]);
      if (!lineNoComment.trim()) continue;
      const indent = lineNoComment.match(/^\s*/)[0].length;
      const trimmed = lineNoComment.trim();

      if (inVideos && indent <= videosKeyIndent && !trimmed.startsWith('-')) {
        flushItem();
        inVideos = false;
      }

      if (!inVideos) {
        const kv = /^([A-Za-z0-9_-]+)\s*:(.*)$/.exec(trimmed);
        if (!kv) continue;
        const key = kv[1];
        const rest = kv[2].trim();
        if (key === 'active') {
          active = parseYamlScalar(rest);
        } else if (key === 'videos') {
          if (rest === '[]') {
            inVideos = false;
          } else {
            inVideos = true;
            videosKeyIndent = indent;
          }
        }
        continue;
      }

      if (/^-(?:\s|$)/.test(trimmed)) {
        flushItem();
        const afterDash = trimmed.slice(1).trim();
        if (afterDash.startsWith('{') && afterDash.endsWith('}')) {
          curItem = parseInlineYamlMap(afterDash);
        } else {
          curItem = {};
          if (afterDash) {
            const kv = /^([A-Za-z0-9_-]+)\s*:(.*)$/.exec(afterDash);
            if (kv) curItem[kv[1]] = parseYamlScalar(kv[2]);
          }
        }
        continue;
      }

      if (curItem) {
        const kv = /^([A-Za-z0-9_-]+)\s*:(.*)$/.exec(trimmed);
        if (kv) curItem[kv[1]] = parseYamlScalar(kv[2]);
      }
    }
    flushItem();

    const norm = normalizeBoundVideos(rawVideos, active);
    const studySig = norm.videos.length ? JSON.stringify(norm) : '';
    return {
      hasStudy: true,
      active: norm.active,
      videos: norm.videos,
      studySig,
    };
  }

  function serializeYamlScalar(val) {
    if (typeof val === 'number') {
      return String(Number.isFinite(val) ? Math.max(0, Math.round(val)) : 0);
    }
    const s = String(val ?? '');
    if (s === '') return "''";
    if (/[\r\n\u0000-\u001f]/.test(s)) return JSON.stringify(s);
    const needsQuote = /^\s|\s$/.test(s)
      || /:\s|#|\s#|\\|"/.test(s)
      || /^[-?:,{}\[\]&*#|>'"%@`]/.test(s)
      || /^(?:true|false|yes|no|on|off|null|~|[+-]?\d+(?:\.\d+)?)$/i.test(s);
    if (needsQuote) return `'${s.replace(/'/g, "''")}'`;
    return s;
  }

  function buildStudyYamlLines(studyData) {
    const norm = normalizeBoundVideos(studyData?.videos || [], studyData?.active || '');
    if (!norm.videos.length) return [];
    const lines = [
      'study:',
      `  active: ${serializeYamlScalar(norm.active)}`,
      '  videos:',
    ];
    for (const v of norm.videos) {
      lines.push(`    - id: ${serializeYamlScalar(v.id)}`);
      lines.push(`      title: ${serializeYamlScalar(v.title)}`);
      lines.push(`      mode: ${serializeYamlScalar(v.mode)}`);
      if (v.mode === 'bilibili') lines.push(`      url: ${serializeYamlScalar(v.url)}`);
      else lines.push(`      path: ${serializeYamlScalar(v.path)}`);
      if (v.courseDir) lines.push(`      courseDir: ${serializeYamlScalar(v.courseDir)}`);
      lines.push(`      lastTime: ${serializeYamlScalar(v.lastTime)}`);
    }
    return lines;
  }

  function updateMarkdownStudyFrontmatter(rawText, studyData) {
    const src = String(rawText == null ? '' : rawText);
    const split = splitMarkdownFrontmatter(src);
    const { bom, eol, hasFrontmatter, fmLines, body, fmEndOffset, hasCloseNewline } = split;
    const studyLines = buildStudyYamlLines(studyData);

    if (!hasFrontmatter) {
      if (!studyLines.length) {
        return { text: src, change: { from: 0, to: 0, insert: '' }, changed: false };
      }
      const sepAfter = body && !/^\r?\n/.test(body) ? eol : (body ? '' : eol);
      const insert = `---${eol}${studyLines.join(eol)}${eol}---${eol}${sepAfter}`;
      const change = { from: bom.length, to: bom.length, insert };
      return {
        text: src.slice(0, change.from) + change.insert + src.slice(change.to),
        change,
        changed: true,
      };
    }

    const { startIdx, endIdx } = locateStudyYamlBlock(fmLines);
    let nextFmLines;
    if (!studyLines.length) {
      if (startIdx < 0) {
        return { text: src, change: { from: 0, to: 0, insert: '' }, changed: false };
      }
      nextFmLines = [...fmLines.slice(0, startIdx), ...fmLines.slice(endIdx)];
      while (nextFmLines.length && !String(nextFmLines[nextFmLines.length - 1]).trim()) {
        nextFmLines.pop();
      }
      if (!nextFmLines.some((l) => String(l).trim())) {
        let removeTo = fmEndOffset;
        if (src.slice(fmEndOffset).startsWith(eol)) removeTo += eol.length;
        else if (src.slice(fmEndOffset).startsWith('\n')) removeTo += 1;
        const change = { from: bom.length, to: removeTo, insert: '' };
        return {
          text: src.slice(0, change.from) + src.slice(change.to),
          change,
          changed: true,
        };
      }
    } else if (startIdx >= 0) {
      nextFmLines = [...fmLines.slice(0, startIdx), ...studyLines, ...fmLines.slice(endIdx)];
    } else {
      const baseFm = [...fmLines];
      while (baseFm.length && !String(baseFm[baseFm.length - 1]).trim()) baseFm.pop();
      nextFmLines = [...baseFm, ...studyLines];
    }

    if (nextFmLines.join(eol) === fmLines.join(eol)) {
      return { text: src, change: { from: 0, to: 0, insert: '' }, changed: false };
    }
    const closeNl = hasCloseNewline || body ? eol : '';
    const insert = `---${eol}${nextFmLines.length ? nextFmLines.join(eol) + eol : ''}---${closeNl}`;
    const change = { from: bom.length, to: fmEndOffset, insert };
    return {
      text: src.slice(0, change.from) + change.insert + src.slice(change.to),
      change,
      changed: true,
    };
  }

  function findOpenViewerTab(absPath) {
    const key = normPath(absPath);
    if (!key) return null;
    if (Array.isArray(window.Viewer?.openTabs)) {
      const found = window.Viewer.openTabs.find((t) => normPath(t?.path) === key);
      if (found) return found;
    }
    if (normPath(window.Viewer?.activeTab?.path) === key) return window.Viewer.activeTab;
    return null;
  }

  function findCmForPath(absPath, openTab = null) {
    const tab = openTab || findOpenViewerTab(absPath);
    if (tab && window.Viewer?.editorFor) {
      const api = window.Viewer.editorFor(tab);
      if (api?.view) return api;
    }
    if (normPath(window.Viewer?.activeTab?.path) === normPath(absPath) && window.Viewer?.cm?.view) {
      return window.Viewer.cm;
    }
    return null;
  }

  async function readMarkdownTextForNote(absPath) {
    const openTab = findOpenViewerTab(absPath);
    const cm = findCmForPath(absPath, openTab);
    if (cm?.view) return { ok: true, content: cm.view.state.doc.toString(), fromEditor: true };
    if (openTab?.ta?.isConnected) return { ok: true, content: openTab.ta.value, fromEditor: true };
    if (openTab && typeof openTab.content === 'string') return { ok: true, content: openTab.content, fromEditor: true };
    if (!window.myIDE?.fs?.readFile) return { ok: false, content: '' };
    try {
      const res = await window.myIDE.fs.readFile(absPath, 'utf8');
      if (res && typeof res.content === 'string') return { ok: true, content: res.content, fromEditor: false };
    } catch {}
    return { ok: false, content: '' };
  }

  async function applyMarkdownEdit(absPath, { fmChange = null, appendText = '', nextText = '' } = {}) {
    const openTab = findOpenViewerTab(absPath);
    const cm = findCmForPath(absPath, openTab);
    if (cm?.view) {
      const docLen = cm.view.state.doc.length;
      const edits = [];
      if (fmChange && (fmChange.from !== fmChange.to || fmChange.insert)) {
        if (appendText && fmChange.to === docLen) {
          edits.push({ from: fmChange.from, to: fmChange.to, insert: fmChange.insert + appendText });
        } else {
          edits.push(fmChange);
          if (appendText) edits.push({ from: docLen, to: docLen, insert: appendText });
        }
      } else if (appendText) {
        edits.push({ from: docLen, to: docLen, insert: appendText });
      }
      if (edits.length) cm.view.dispatch({ changes: edits });
      return true;
    }
    if (window.Viewer?.replaceTabContent?.(absPath, nextText, fmChange && !appendText ? { changes: fmChange } : undefined)) {
      return true;
    }
    if (!window.myIDE?.fs?.writeFile) return false;
    await window.myIDE.fs.writeFile(absPath, nextText, 'utf8');
    if (openTab && typeof openTab.content === 'string') openTab.content = nextText;
    return true;
  }

  async function findCourseSourceJsonForFile(absPath) {
    const root = effectiveStudyRoot();
    if (!absPath || !window.myIDE?.fs?.readFile) return null;
    const cleanRoot = root ? normPath(root).replace(/\\+$/, '') : '';
    const studyMetaRoot = root ? normPath(joinPath(root, '.study')).replace(/\\+$/, '') : '';
    const fileDir = dirOfPath(absPath);
    if (!fileDir) return null;
    const candidates = [fileDir];
    const dirName = fileDir.split(/[\\/]/).pop()?.toLowerCase() || '';
    if (dirName === 'frames' || dirName === 'assets') {
      const parent = dirOfPath(fileDir);
      if (parent) candidates.push(parent);
    }
    for (const dir of candidates) {
      const nDir = normPath(dir).replace(/\\+$/, '');
      if (cleanRoot && nDir === cleanRoot) continue;
      if (studyMetaRoot && nDir === studyMetaRoot) continue;
      try {
        const res = await window.myIDE.fs.readFile(joinPath(dir, 'source.json'), 'utf8');
        if (!res || typeof res.content !== 'string') continue;
        const s = JSON.parse(res.content);
        const mode = s.mode === 'bilibili' ? 'bilibili' : 'local';
        const url = mode === 'bilibili' && s.biliUrl ? normalizeBiliInput(s.biliUrl) : '';
        const path = mode === 'local' ? String(s.sourcePath || '').trim() : '';
        if ((mode === 'bilibili' && !url) || (mode === 'local' && !path)) continue;
        const fallbackDir = root ? normalizeRelDir(toRelPath(dir)) : '';
        const courseDir = normalizeRelDir(s.courseDir || fallbackDir);
        return {
          id: 'v1',
          title: String(s.title || '').trim() || (mode === 'bilibili' ? (biliVideoKey(url) || url) : path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || '本地视频'),
          mode,
          ...(mode === 'bilibili' ? { url } : { path }),
          courseDir,
          lastTime: Math.max(0, Math.round(Number(s.currentTime) || 0)),
        };
      } catch {}
    }
    return null;
  }

  function applyBoundNoteState(noteAbsPath, videos, activeId) {
    boundNoteAbsPath = noteAbsPath || '';
    boundNoteVideos = Array.isArray(videos) ? videos.map((v) => ({ ...v })) : [];
    boundNoteActiveId = activeId || (boundNoteVideos[0]?.id || '');
    if (boundNoteVideos.length) {
      lastBoundVideos = boundNoteVideos.map((v) => ({ ...v }));
    }
  }

  function syncActiveBoundVideoProgress(noteAbsPath = boundNoteAbsPath) {
    if (!noteAbsPath || !boundNoteVideos.length) return;
    const curDesc = buildCurrentVideoDescriptor();
    const curKey = videoMatchKey(curDesc);
    if (!curKey) return;
    const matched = boundNoteVideos.find((v) => videoMatchKey(v) === curKey);
    if (matched) {
      matched.lastTime = Math.max(0, Math.round(state.currentTime || 0));
      if (state.title) matched.title = state.title;
      if (state.courseDir) matched.courseDir = state.courseDir;
      boundNoteActiveId = matched.id;
    }
  }

  async function restoreVideoDescriptor(video, { seekTo = undefined, pause = true } = {}) {
    if (!video) return { ok: false, error: '无效的视频描述' };
    const revAtStart = ++stateRevision;
    const seq = ++projectLoadSeq;
    const root = effectiveStudyRoot();

    const nextMode = video.mode === 'bilibili' ? 'bilibili' : 'local';
    if (centerStageMode && state.mode === 'local' && nextMode === 'bilibili' && videoEl) {
      videoEl.controls = false;
      if (videoWrapEl && videoEl.parentElement !== videoWrapEl) {
        videoWrapEl.insertBefore(videoEl, emptyVideoEl || null);
      }
    }

    state.mode = nextMode;
    state.sourcePath = nextMode === 'local' ? resolveStudyPath(video.path || '') : '';
    state.biliUrl = nextMode === 'bilibili' ? normalizeBiliInput(video.url || '') : '';
    state.title = video.title || '';
    const hasExplicitSeek = seekTo !== undefined && seekTo !== null && Number.isFinite(Number(seekTo));
    const targetTime = Math.max(0, hasExplicitSeek ? Number(seekTo) : (Number(video.lastTime) || 0));
    state.currentTime = targetTime;
    state.duration = 0;
    state.paused = !!pause;
    state.cues = [];
    state.outline = [];
    state.outlineSource = '';
    state.subtitleSource = '';
    state.biliLanguage = '';
    state.biliLanguages = [];
    state.lastFrameRelPath = '';
    state.lastFrameTime = '';
    state.lastFrameDataUrl = '';
    state.frameCount = 0;
    lastSubError = null;
    autoFollow = true;
    lastActiveCueIdx = -1;
    lastActiveOutlineIdx = -1;

    if (video.courseDir) setCourseDirPaths(video.courseDir);
    else syncCoursePaths();

    if (root && window.myIDE?.fs?.readFile) {
      try {
        const srcRes = await window.myIDE.fs.readFile(joinPath(root, `${state.courseDir}/source.json`), 'utf8');
        if (seq !== projectLoadSeq || revAtStart !== stateRevision) return { ok: false, stale: true };
        if (srcRes && typeof srcRes.content === 'string') {
          const s = JSON.parse(srcRes.content);
          if (!state.title && s.title) state.title = s.title;
          if (Number.isFinite(s.duration) && s.duration > 0) state.duration = s.duration;
          if (Number.isFinite(s.speed) && s.speed > 0) state.speed = s.speed;
          if (s.biliLanguage) state.biliLanguage = s.biliLanguage;
          if (Array.isArray(s.biliLanguages)) state.biliLanguages = normalizeLanguages(s.biliLanguages);
          if (s.lastFrameRelPath) state.lastFrameRelPath = s.lastFrameRelPath;
          if (s.lastFrameTime) state.lastFrameTime = s.lastFrameTime;
          if (Number.isFinite(s.frameCount)) state.frameCount = s.frameCount;
          if (!hasExplicitSeek && video.lastTime === undefined && Number.isFinite(s.currentTime)) {
            state.currentTime = Math.max(0, s.currentTime);
          }
        }
      } catch {}

      try {
        const trRes = await window.myIDE.fs.readFile(joinPath(root, state.transcriptRelPath), 'utf8');
        if (seq !== projectLoadSeq || revAtStart !== stateRevision) return { ok: false, stale: true };
        if (trRes && typeof trRes.content === 'string') {
          const cues = parseSubtitleText(trRes.content, 'json');
          if (cues.length) {
            state.cues = cues;
            state.subtitleSource = state.transcriptRelPath;
          }
        }
      } catch {}

      await loadCourseOutline({ seqAtStart: seq, courseOnly: true });
      if (seq !== projectLoadSeq || revAtStart !== stateRevision) return { ok: false, stale: true };

      await refreshFrameStats(root, seq);
      if (seq !== projectLoadSeq || revAtStart !== stateRevision) return { ok: false, stale: true };

      await refreshCourseAssets(seq);
      if (seq !== projectLoadSeq || revAtStart !== stateRevision) return { ok: false, stale: true };
    }

    const recentId = buildRecentId(state.mode, state.sourcePath, state.biliUrl);
    const cachedRecent = recentStudies.find((r) => r.id === recentId);
    if (cachedRecent) {
      if (!state.cues.length && Array.isArray(cachedRecent.cues) && cachedRecent.cues.length) {
        state.cues = cachedRecent.cues.map((c) => ({ ...c }));
        state.subtitleSource = cachedRecent.subtitleSource || state.subtitleSource;
      }
      if (!state.duration && Number.isFinite(cachedRecent.duration) && cachedRecent.duration > 0) {
        state.duration = cachedRecent.duration;
      }
      if (!state.biliLanguage && cachedRecent.biliLanguage) state.biliLanguage = cachedRecent.biliLanguage;
      if (!state.biliLanguages.length && Array.isArray(cachedRecent.biliLanguages)) {
        state.biliLanguages = normalizeLanguages(cachedRecent.biliLanguages);
      }
    }

    if (state.mode === 'local' && !state.cues.length && state.sourcePath && window.myIDE?.fs?.readFile) {
      const stem = state.sourcePath.replace(/\.[^.]+$/, '');
      for (const ext of ['srt', 'vtt', 'json']) {
        try {
          const r = await window.myIDE.fs.readFile(`${stem}.${ext}`, 'utf8');
          if (seq !== projectLoadSeq || revAtStart !== stateRevision) return { ok: false, stale: true };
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

    if (!state.duration && state.cues.length && state.cues.at(-1)?.to) {
      state.duration = state.cues.at(-1).to;
    }

    if (state.mode === 'local' && videoEl) {
      if (state.sourcePath) {
        localCollapsed = false;
        if (centerStageMode && centerSlotEl && videoEl.parentElement !== centerSlotEl) {
          centerSlotEl.appendChild(videoEl);
          videoEl.controls = true;
        } else if (!centerStageMode && videoWrapEl && videoEl.parentElement !== videoWrapEl) {
          videoEl.controls = false;
          videoWrapEl.insertBefore(videoEl, emptyVideoEl || null);
        }
        videoEl.pause?.();
        videoEl.src = toFileUrl(state.sourcePath);
        videoEl.classList.add('ready');
        videoEl.playbackRate = state.speed;
        applyAudioToVideo();
        try { videoEl.currentTime = state.currentTime; } catch {}
        if (!popoutMode && pause === false) Promise.resolve(videoEl.play?.()).catch(() => {});
      }
    } else if (videoEl) {
      videoEl.pause?.();
      videoEl.removeAttribute?.('src');
      videoEl.classList.remove('ready');
    }

    if (state.mode === 'bilibili' && state.biliUrl) {
      const targetKey = biliVideoKey(state.biliUrl);
      const tabs = Array.isArray(window.BrowserPanel?.tabs) ? window.BrowserPanel.tabs : [];
      const matchedTab = targetKey
        ? tabs.find((t) => biliVideoKey(t.url) === targetKey)
        : tabs.find((t) => t.url === state.biliUrl);

      let live = null;
      if (window.myIDE?.study?.biliState) {
        live = await window.myIDE.study.biliState(state.biliUrl).catch(() => null);
        if (seq !== projectLoadSeq || revAtStart !== stateRevision) return { ok: false, stale: true };
      }

      const liveKey = live?.ok ? biliVideoKey(live.url) : '';
      if (live?.ok && (!targetKey || liveKey === targetKey)) {
        if (matchedTab && matchedTab.id !== window.BrowserPanel?.activeTabId) {
          window.BrowserPanel?.activateTab?.(matchedTab.id);
        }
        biliConnState = live.paused ? 'paused' : 'linked';
        if (Number.isFinite(live.duration) && live.duration > 0) state.duration = live.duration;
        if (window.myIDE?.study?.biliSeek && (state.currentTime > 0 || hasExplicitSeek)) {
          const seekPause = typeof pause === 'boolean' ? pause : undefined;
          await window.myIDE.study.biliSeek(state.currentTime, seekPause, undefined, state.biliUrl).catch(() => {});
          if (seq !== projectLoadSeq || revAtStart !== stateRevision) return { ok: false, stale: true };
        }
      } else {
        biliConnState = 'idle';
        let tabId = matchedTab?.id;
        if (window.BrowserPanel?.ensureBackgroundTab) {
          const ensured = window.BrowserPanel.ensureBackgroundTab(state.biliUrl, { activate: true, markMounted: true });
          if (ensured?.id) tabId = ensured.id;
        } else if (matchedTab) {
          window.BrowserPanel?.activateTab?.(matchedTab.id);
        } else if (window.BrowserPanel?.newTab) {
          const created = window.BrowserPanel.newTab(state.biliUrl, '', null, null, { focusPage: false });
          if (created?.id) tabId = created.id;
        }
        if (window.myIDE?.study?.biliOpenBackground) {
          await window.myIDE.study.biliOpenBackground(state.biliUrl, tabId, state.currentTime).catch(() => {});
          if (seq !== projectLoadSeq || revAtStart !== stateRevision) return { ok: false, stale: true };
        }
      }
    } else {
      biliConnState = 'idle';
    }

    recordCurrentStudy({ touchTime: false });
    syncUi();
    renderTranscript();
    highlightActiveCue({ forceScroll: true });
    renderPopovers();
    syncBiliPolling({ skipImmediate: true });
    if (popoutMode) void setPopoutMode(true);
    else scheduleDockSync();
    await persistStudyCache();
    notify();
    return { ok: true, ...getState() };
  }

  async function syncVideoIntoNote(noteAbsPath, { video = buildCurrentVideoDescriptor(), setActive = true, appendText = '', updateProgress = true } = {}) {
    if (!noteAbsPath) return { ok: false, error: '未指定笔记文件' };
    const read = await readMarkdownTextForNote(noteAbsPath);
    if (!read.ok) return { ok: false, error: '无法读取笔记文件' };
    const parsed = parseStudyYaml(read.content);
    const videos = parsed.videos.map((v) => ({ ...v }));
    let active = parsed.active || (videos[0]?.id || '');

    if (video) {
      const key = videoMatchKey(video);
      const existing = key ? videos.find((v) => videoMatchKey(v) === key) : null;
      if (existing) {
        if (video.title) existing.title = video.title;
        if (video.courseDir) existing.courseDir = video.courseDir;
        if (updateProgress && Number.isFinite(video.lastTime)) existing.lastTime = Math.max(0, Math.round(video.lastTime));
        if (setActive) active = existing.id;
      } else {
        const newId = nextVideoId(videos);
        videos.push({
          id: newId,
          title: video.title,
          mode: video.mode,
          ...(video.mode === 'bilibili' ? { url: video.url } : { path: video.path }),
          courseDir: video.courseDir || '',
          lastTime: Math.max(0, Math.round(Number(video.lastTime) || 0)),
        });
        if (setActive || !active) active = newId;
      }
    }

    const nextStudy = { active, videos };
    const fmRes = updateMarkdownStudyFrontmatter(read.content, nextStudy);
    let nextText = fmRes.text;
    let suffix = '';
    if (appendText) {
      const sep = !nextText || nextText.endsWith('\n\n') ? '' : (nextText.endsWith('\n') ? '\n' : '\n\n');
      suffix = sep + appendText + '\n';
      nextText = nextText + suffix;
    }

    if (fmRes.changed || suffix) {
      await applyMarkdownEdit(noteAbsPath, {
        fmChange: fmRes.changed ? fmRes.change : null,
        appendText: suffix,
        nextText,
      });
    }

    const updated = parseStudyYaml(nextText);
    if (!boundNoteAbsPath || normPath(boundNoteAbsPath) === normPath(noteAbsPath)) {
      applyBoundNoteState(noteAbsPath, updated.videos, updated.active);
      lastHandledFileKey = normPath(noteAbsPath);
      lastHandledStudySig = updated.studySig;
    }
    syncUi();
    renderPopovers();
    notify();
    return { ok: true, activeId: updated.active, videos: updated.videos, notePath: noteAbsPath };
  }

  async function bindCurrentVideoToNote(noteAbsPathOverride = '') {
    const desc = buildCurrentVideoDescriptor();
    if (!desc) {
      setStatus('请先打开本地视频或同步 B 站视频');
      return { ok: false, error: '当前没有可关联的视频' };
    }
    let targetAbs = String(noteAbsPathOverride || '').trim();
    if (!targetAbs) {
      if (boundNoteAbsPath) targetAbs = boundNoteAbsPath;
      else if (isMarkdownFilePath(window.Viewer?.activeTab?.path)) targetAbs = window.Viewer.activeTab.path;
      else targetAbs = await ensureNotesFile({ openInEditor: true });
    }
    if (!targetAbs) return { ok: false, error: '请先打开一篇 Markdown 笔记' };

    const res = await syncVideoIntoNote(targetAbs, { video: desc, setActive: true, updateProgress: true });
    if (res.ok) {
      setStatus(`已关联到本笔记 (${String(res.activeId || 'v1').toUpperCase()})`);
    }
    return res;
  }

  async function unbindVideoFromNote(videoId, noteAbsPathOverride = '') {
    const targetId = String(videoId || '').trim().toLowerCase();
    const targetAbs = String(noteAbsPathOverride || boundNoteAbsPath || (isMarkdownFilePath(window.Viewer?.activeTab?.path) ? window.Viewer.activeTab.path : '')).trim();
    if (!targetId || !targetAbs) return { ok: false, error: '未找到要移除的视频关联' };

    const read = await readMarkdownTextForNote(targetAbs);
    if (!read.ok) return { ok: false, error: '无法读取笔记文件' };
    const parsed = parseStudyYaml(read.content);
    const remaining = parsed.videos.filter((v) => v.id.toLowerCase() !== targetId);
    if (remaining.length === parsed.videos.length) {
      return { ok: false, error: `笔记中不存在 ${targetId}` };
    }
    const nextActive = parsed.active.toLowerCase() === targetId ? (remaining[0]?.id || '') : parsed.active;
    const fmRes = updateMarkdownStudyFrontmatter(read.content, remaining.length ? { active: nextActive, videos: remaining } : null);
    if (fmRes.changed) {
      await applyMarkdownEdit(targetAbs, { fmChange: fmRes.change, nextText: fmRes.text });
    }
    const updated = parseStudyYaml(fmRes.text);
    if (normPath(boundNoteAbsPath) === normPath(targetAbs) || !boundNoteAbsPath) {
      applyBoundNoteState(targetAbs, updated.videos, updated.active);
      lastHandledFileKey = normPath(targetAbs);
      lastHandledStudySig = updated.studySig;
    }
    syncUi();
    renderPopovers();
    setStatus(remaining.length ? `已移除 ${targetId.toUpperCase()} 关联` : '已移除本笔记全部视频关联');
    notify();
    return { ok: true, activeId: updated.active, videos: updated.videos };
  }

  async function switchBoundVideo(videoId, { seekTo = undefined, pause = true, skipFrontmatterSave = false } = {}) {
    const targetId = String(videoId || '').trim().toLowerCase();
    const pool = boundNoteVideos.length ? boundNoteVideos : lastBoundVideos;
    const target = pool.find((v) => v.id.toLowerCase() === targetId);
    if (!target) {
      setStatus(`未找到视频源 ${targetId.toUpperCase()}`);
      return { ok: false, error: `未找到视频源 ${targetId}` };
    }

    syncActiveBoundVideoProgress();
    boundNoteActiveId = target.id;

    if (!skipFrontmatterSave && boundNoteAbsPath && boundNoteVideos.some((v) => v.id === target.id)) {
      const read = await readMarkdownTextForNote(boundNoteAbsPath);
      if (read.ok) {
        const fmRes = updateMarkdownStudyFrontmatter(read.content, { active: target.id, videos: boundNoteVideos });
        if (fmRes.changed) {
          await applyMarkdownEdit(boundNoteAbsPath, { fmChange: fmRes.change, nextText: fmRes.text });
          lastHandledStudySig = parseStudyYaml(fmRes.text).studySig;
        }
      }
    }

    const res = await restoreVideoDescriptor(target, { seekTo, pause });
    if (res.ok) {
      setStatus(`已切换至 ${target.id.toUpperCase()} · ${target.title}`);
    }
    return res;
  }

  async function onActiveFileChange(tab) {
    if (!tab || !tab.path || /^remote:\/\//i.test(tab.path) || tab.reader || tab.mode === 'error') {
      return { ok: false, skipped: true };
    }
    const isMd = isMarkdownFilePath(tab.path);
    if (isMd && tab.content === null && tab.mode === null) {
      return { ok: false, loading: true };
    }

    const fileSeq = ++activeFileLoadSeq;
    const fileKey = normPath(tab.path);

    if (isMd) {
      let mdText = typeof tab.content === 'string' ? tab.content : null;
      if (mdText === null && window.myIDE?.fs?.readFile) {
        try {
          const r = await window.myIDE.fs.readFile(tab.path, 'utf8');
          if (fileSeq !== activeFileLoadSeq) return { ok: false, stale: true };
          if (r && typeof r.content === 'string') mdText = r.content;
        } catch {}
      }
      if (mdText === null) mdText = '';

      const parsed = parseStudyYaml(mdText);
      if (parsed.videos.length) {
        const samePathAndSig = fileKey === lastHandledFileKey && parsed.studySig === lastHandledStudySig;
        if (samePathAndSig) return { ok: true, deduped: true };

        const pathChanged = fileKey !== lastHandledFileKey;
        const prevActiveTarget = boundNoteVideos.find((v) => v.id === boundNoteActiveId) || null;
        lastHandledFileKey = fileKey;
        lastHandledStudySig = parsed.studySig;
        applyBoundNoteState(tab.path, parsed.videos, parsed.active);

        const target = parsed.videos.find((v) => v.id === parsed.active) || parsed.videos[0];
        const curKey = videoMatchKey(buildCurrentVideoDescriptor());
        const targetKey = videoMatchKey(target);
        const targetChanged = pathChanged
          ? (targetKey !== curKey)
          : (targetKey !== curKey && targetKey !== videoMatchKey(prevActiveTarget));

        if (targetChanged) {
          return restoreVideoDescriptor(target, { pause: true });
        }
        syncUi();
        renderPopovers();
        notify();
        return { ok: true, bound: true, restored: false };
      }

      // 若 Markdown 本身无 study: Frontmatter，回溯同目录 source.json（兼容阶段 1 课程笔记）
      const fromCourse = parsed.hasStudy ? null : await findCourseSourceJsonForFile(tab.path);
      if (fileSeq !== activeFileLoadSeq) return { ok: false, stale: true };
      if (fromCourse) {
        const srcSig = 'source:' + JSON.stringify(fromCourse);
        if (fileKey === lastHandledFileKey && srcSig === lastHandledStudySig) {
          return { ok: true, deduped: true };
        }
        lastHandledFileKey = fileKey;
        lastHandledStudySig = srcSig;
        applyBoundNoteState(tab.path, [fromCourse], fromCourse.id);
        const curKey = videoMatchKey(buildCurrentVideoDescriptor());
        if (videoMatchKey(fromCourse) !== curKey) {
          return restoreVideoDescriptor(fromCourse, { pause: true });
        }
        syncUi();
        renderPopovers();
        notify();
        return { ok: true, bound: true, fromSourceJson: true };
      }

      // 普通无 study: 绑定的 .md 文件：严禁清空或打断当前正在学的视频
      if (fileKey === lastHandledFileKey && lastHandledStudySig === '') {
        return { ok: true, deduped: true };
      }
      lastHandledFileKey = fileKey;
      lastHandledStudySig = '';
      applyBoundNoteState(tab.path, [], '');
      syncUi();
      renderPopovers();
      notify();
      return { ok: true, unbound: true };
    }

    // 非 .md 文件（如 .drawio / .html）：若位于课程目录则回溯同目录 source.json
    const fromCourse = await findCourseSourceJsonForFile(tab.path);
    if (fileSeq !== activeFileLoadSeq) return { ok: false, stale: true };
    if (fromCourse) {
      const srcSig = 'source:' + JSON.stringify(fromCourse);
      if (fileKey === lastHandledFileKey && srcSig === lastHandledStudySig) {
        return { ok: true, deduped: true };
      }
      lastHandledFileKey = fileKey;
      lastHandledStudySig = srcSig;
      applyBoundNoteState('', [fromCourse], fromCourse.id);
      const curKey = videoMatchKey(buildCurrentVideoDescriptor());
      if (videoMatchKey(fromCourse) !== curKey) {
        return restoreVideoDescriptor(fromCourse, { pause: true });
      }
      syncUi();
      renderPopovers();
      notify();
      return { ok: true, fromSourceJson: true };
    }

    if (fileKey === lastHandledFileKey && lastHandledStudySig === '') {
      return { ok: true, deduped: true };
    }
    lastHandledFileKey = fileKey;
    lastHandledStudySig = '';
    applyBoundNoteState('', [], '');
    syncUi();
    renderPopovers();
    notify();
    return { ok: true, unbound: true };
  }
  let lastLoadedStudyRoot = '';
  let lastDockTargetKey = '';

  async function loadStudyRootFiles() {
    clearTimeout(fsChangeTimer);
    fsChangeTimer = null;
    const seq = ++projectLoadSeq;
    const revAtStart = stateRevision;
    const root = effectiveStudyRoot();
    const rootChanged = normPath(root) !== normPath(lastLoadedStudyRoot);
    const hadPrevRoot = !!lastLoadedStudyRoot;
    if (rootChanged) {
      lastLoadedStudyRoot = root || '';
      activeFileLoadSeq++;
      lastHandledFileKey = '';
      lastHandledStudySig = '';
      applyBoundNoteState('', [], '');
      lastBoundVideos = [];
      if (hadPrevRoot) {
        if (centerStageMode) void setCenterStageMode(false);
        if (popoutMode) void setPopoutMode(false, { reason: 'close', skipDockRestore: true });
        localCollapsed = false;
        state.mode = 'local';
        state.sourcePath = '';
        state.biliUrl = '';
        state.title = '';
        state.currentTime = 0;
        state.duration = 0;
        state.paused = true;
      }
    }

    syncLibraryWatch();

    state.cues = [];
    state.outline = [];
    state.outlineSource = '';
    state.subtitleSource = '';
    state.biliLanguage = '';
    state.biliLanguages = [];
    state.lastFrameRelPath = '';
    state.lastFrameTime = '';
    state.lastFrameDataUrl = '';
    state.frameCount = 0;
    state.filter = '';
    state.studyBaseDir = defaultStudyBase();
    lastSubError = null;
    biliConnState = 'idle';
    autoFollow = true;
    lastActiveCueIdx = -1;
    lastActiveOutlineIdx = -1;
    activePopover = '';
    recentStudies = [];
    courseAssetFiles = [];

    try {
      const savedBase = localStorage.getItem(ROOT_LS_KEY + ':' + (root || 'global'));
      if (savedBase !== null) state.studyBaseDir = resolveStoredStudyBase(savedBase);
    } catch {}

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
        if (typeof saved.studyBaseDir === 'string') {
          state.studyBaseDir = resolveStoredStudyBase(saved.studyBaseDir);
        }
        if (saved.subtitleSource) state.subtitleSource = saved.subtitleSource;
        if (saved.biliLanguage) state.biliLanguage = saved.biliLanguage;
        if (Array.isArray(saved.biliLanguages)) state.biliLanguages = normalizeLanguages(saved.biliLanguages);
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

    syncCoursePaths();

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
          if (typeof s.studyBaseDir === 'string') {
            state.studyBaseDir = resolveStoredStudyBase(s.studyBaseDir);
          }
          if (s.biliLanguage) state.biliLanguage = s.biliLanguage;
          if (Array.isArray(s.biliLanguages)) state.biliLanguages = normalizeLanguages(s.biliLanguages);
          if (s.lastFrameRelPath) state.lastFrameRelPath = s.lastFrameRelPath;
          if (s.lastFrameTime) state.lastFrameTime = s.lastFrameTime;
          if (Number.isFinite(s.frameCount)) state.frameCount = Math.max(state.frameCount, s.frameCount);
          syncCoursePaths();
        }
      } catch {}

      for (const trRel of [state.transcriptRelPath, '.study/transcript.json']) {
        try {
          const trRes = await window.myIDE.fs.readFile(joinPath(root, trRel), 'utf8');
          if (seq !== projectLoadSeq || revAtStart !== stateRevision) return;
          if (trRes && typeof trRes.content === 'string') {
            const cues = parseSubtitleText(trRes.content, 'json');
            if (cues.length) {
              state.cues = cues;
              state.subtitleSource = trRel;
              break;
            }
          }
        } catch {}
      }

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

      await loadCourseOutline({ seqAtStart: seq });
      if (seq !== projectLoadSeq || revAtStart !== stateRevision) return;

      await refreshFrameStats(root, seq);
      if (seq !== projectLoadSeq || revAtStart !== stateRevision) return;

      await refreshCourseAssets(seq);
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
    scheduleDockSync();
    notify();
  }

  async function setLibraryRoot(nextDir) {
    const clean = normalizeRootDir(nextDir);
    if (!clean) return { ok: false, error: '请选择有效的学习文件夹' };
    const prevEffective = effectiveStudyRoot();
    const hadInMemoryVideo = !prevEffective && (hasCurrentVideo() || state.cues.length > 0);
    const keepSettingsOpen = activePopover === 'settings';
    state.libraryMode = 'library';
    state.libraryRoot = clean;
    saveLibraryPrefs();

    if (hadInMemoryVideo) {
      let hasSavedCourse = false;
      if (window.myIDE?.fs?.readFile) {
        try {
          const existing = await window.myIDE.fs.readFile(joinPath(clean, '.study/source.json'), 'utf8');
          hasSavedCourse = !!(existing && typeof existing.content === 'string');
        } catch {}
      }
      if (!hasSavedCourse) {
        lastLoadedStudyRoot = clean;
        state.studyBaseDir = defaultStudyBase('library');
        try {
          const savedBase = localStorage.getItem(ROOT_LS_KEY + ':' + clean);
          if (savedBase !== null) state.studyBaseDir = resolveStoredStudyBase(savedBase, 'library');
        } catch {}
        syncLibraryWatch();
        syncCoursePaths();
        await persistStudyCache();
        await loadCourseOutline({ seqAtStart: projectLoadSeq });
        await refreshFrameStats(clean, projectLoadSeq);
        await refreshCourseAssets(projectLoadSeq);
        if (keepSettingsOpen) activePopover = 'settings';
        syncUi();
        renderTranscript();
        renderPopovers();
        setStatus(`已设定学习库：${dirBaseName(clean)}`);
        notify();
        return { ok: true, libraryMode: state.libraryMode, libraryRoot: state.libraryRoot };
      }
    }

    await loadStudyRootFiles();
    if (keepSettingsOpen) activePopover = 'settings';
    renderPopovers();
    setStatus(`已设定学习库：${dirBaseName(clean)}`);
    return { ok: true, libraryMode: state.libraryMode, libraryRoot: state.libraryRoot };
  }

  async function setLibraryMode(nextMode) {
    const normalized = nextMode === 'project' ? 'project' : 'library';
    if (normalized === state.libraryMode) {
      renderPopovers();
      return { ok: true, libraryMode: state.libraryMode, libraryRoot: state.libraryRoot };
    }
    const prevEffective = effectiveStudyRoot();
    const hadInMemoryVideo = !prevEffective && (hasCurrentVideo() || state.cues.length > 0);
    const keepSettingsOpen = activePopover === 'settings';
    state.libraryMode = normalized;
    saveLibraryPrefs();

    const nextRoot = effectiveStudyRoot();
    if (hadInMemoryVideo && nextRoot) {
      let hasSavedCourse = false;
      if (window.myIDE?.fs?.readFile) {
        try {
          const existing = await window.myIDE.fs.readFile(joinPath(nextRoot, '.study/source.json'), 'utf8');
          hasSavedCourse = !!(existing && typeof existing.content === 'string');
        } catch {}
      }
      if (!hasSavedCourse) {
        lastLoadedStudyRoot = nextRoot;
        state.studyBaseDir = defaultStudyBase(normalized);
        try {
          const savedBase = localStorage.getItem(ROOT_LS_KEY + ':' + nextRoot);
          if (savedBase !== null) state.studyBaseDir = resolveStoredStudyBase(savedBase, normalized);
        } catch {}
        syncLibraryWatch();
        syncCoursePaths();
        await persistStudyCache();
        await loadCourseOutline({ seqAtStart: projectLoadSeq });
        await refreshFrameStats(nextRoot, projectLoadSeq);
        await refreshCourseAssets(projectLoadSeq);
        if (keepSettingsOpen) activePopover = 'settings';
        syncUi();
        renderTranscript();
        renderPopovers();
        setStatus(normalized === 'project' ? '已切换为跟随当前项目' : `已切换至学习库：${dirBaseName(nextRoot)}`);
        notify();
        return { ok: true, libraryMode: state.libraryMode, libraryRoot: state.libraryRoot };
      }
    }

    await loadStudyRootFiles();
    if (keepSettingsOpen) activePopover = 'settings';
    renderPopovers();
    setStatus(normalized === 'project'
      ? '已切换为跟随当前项目'
      : (state.libraryRoot ? `已切换至学习库：${dirBaseName(state.libraryRoot)}` : '请选择独立学习文件夹'));
    return { ok: true, libraryMode: state.libraryMode, libraryRoot: state.libraryRoot };
  }

  async function chooseLibraryFolder() {
    if (!window.myIDE?.fs?.openFolder) {
      MI.toast('当前环境不支持选择文件夹', 'err');
      return { ok: false, error: '不支持选择文件夹' };
    }
    const picked = await window.myIDE.fs.openFolder('study');
    if (!picked) return { ok: false, cancelled: true };
    return setLibraryRoot(picked);
  }

  function onProjectChange() {
    if (state.libraryMode === 'library') {
      syncUi();
      renderPopovers();
      return Promise.resolve({ ok: true, skipped: true, libraryMode: 'library' });
    }
    return loadStudyRootFiles();
  }

  /* ---------- 左上角 B 站小窗停靠（Mini-Dock）、中栏分屏与独立置顶副屏 ---------- */
  function isBrowserMainActive() {
    return window.App?.getTool?.() === 'browser';
  }

  function isCenterAreaAvailable() {
    if (typeof document === 'undefined') return false;
    if (document.body.classList.contains('editor-collapsed')) return false;
    const tool = window.App?.getTool?.();
    if (['browser', 'db', 'remote', 'clipboard', 'launch', 'quick-launch', 'bookshelf'].includes(tool)) {
      return false;
    }
    if (document.querySelector('#browser-panel:not(.hidden), #db-panel:not(.hidden), #remote-main:not(.hidden), #clipboard-main:not(.hidden), #launch-main:not(.hidden), #tasks-dag-panel:not(.hidden)')) {
      return false;
    }
    return true;
  }

  function activeDockSlotEl() {
    return centerStageMode ? centerSlotEl : biliMiniSlotEl;
  }

  function collectThemeVars() {
    if (typeof document === 'undefined' || typeof getComputedStyle !== 'function' || !document.body) return {};
    const keys = ['--bg-title', '--bg-panel', '--bg-hover', '--text', '--text-bright', '--text-dim', '--accent', '--on-accent', '--red', '--border-pane'];
    const out = {};
    try {
      const cs = getComputedStyle(document.body);
      for (const k of keys) {
        const val = cs.getPropertyValue(k)?.trim?.();
        if (val) out[k] = val;
      }
    } catch {}
    return out;
  }

  function applyCenterHeight(pxOrNull, { persist = false } = {}) {
    const contentEl = typeof document !== 'undefined' ? document.getElementById('content') : null;
    const contentH = contentEl?.getBoundingClientRect?.()?.height || 0;
    const fallbackH = typeof window !== 'undefined' ? (window.innerHeight || 720) : 720;
    const refH = contentH > 0 ? contentH : fallbackH;
    const minH = 180;
    const maxH = Math.max(minH, Math.round(refH * 0.75));
    if (pxOrNull === null || pxOrNull === '' || pxOrNull === undefined) {
      centerHeightPx = 0;
      if (centerStageEl) centerStageEl.style.height = '';
      if (persist) {
        try { localStorage.removeItem(CENTER_HEIGHT_LS_KEY); } catch {}
      }
      return 0;
    }
    const raw = Number(pxOrNull);
    if (!Number.isFinite(raw)) return centerHeightPx;
    const clamped = Math.round(Math.max(minH, Math.min(maxH, raw)));
    centerHeightPx = clamped;
    if (centerStageEl) centerStageEl.style.height = `${clamped}px`;
    if (persist) {
      try { localStorage.setItem(CENTER_HEIGHT_LS_KEY, String(clamped)); } catch {}
    }
    return clamped;
  }

  function isFocusInVideoArea(target = typeof document !== 'undefined' ? document.activeElement : null) {
    if (!target || typeof target !== 'object') return false;
    if (centerStageEl && centerStageEl.contains(target)) return true;
    if (videoEl && (target === videoEl || videoEl.contains?.(target))) return true;
    if (videoWrapEl && videoWrapEl.contains(target)) return true;
    if (biliMiniSlotEl && biliMiniSlotEl.contains(target)) return true;
    if (biliCardEl && biliCardEl.contains(target)) return true;
    return false;
  }

  function rectsOverlap(a, b) {
    if (!a || !b) return false;
    if (!Number.isFinite(a.width) || !Number.isFinite(a.height) || !Number.isFinite(b.width) || !Number.isFinite(b.height)) {
      return false;
    }
    if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false;
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }

  function hasBlockingOverlay({ targetSlot = activeDockSlotEl(), ignorePanelPopovers = false, ignoreSidebarCollapsed = false } = {}) {
    if (typeof document === 'undefined') return true;
    if (document.body.classList.contains('col-resizing')) return true;
    if (!ignoreSidebarCollapsed && document.body.classList.contains('sidebar-collapsed')) return true;
    for (const sel of ALWAYS_BLOCKING_SELECTORS) {
      try { if (document.querySelector(sel)) return true; } catch {}
    }
    const slotRect = targetSlot?.getBoundingClientRect?.();
    if (!ignorePanelPopovers) {
      let hasPanelPop = false;
      for (const sel of PANEL_POPOVER_SELECTORS) {
        try {
          const el = document.querySelector(sel);
          if (!el) continue;
          hasPanelPop = true;
          const r = el.getBoundingClientRect?.();
          if (r && r.width > 0 && r.height > 0 && slotRect && slotRect.width > 0 && slotRect.height > 0) {
            if (rectsOverlap(r, slotRect)) return true;
          } else if (!centerStageMode) {
            return true;
          }
        } catch {}
      }
      if (!hasPanelPop && activePopover && !centerStageMode) return true;
    }
    for (const sel of LOCAL_OVERLAY_SELECTORS) {
      try {
        const nodes = document.querySelectorAll(sel);
        for (const el of nodes) {
          const r = el.getBoundingClientRect?.();
          if (rectsOverlap(r, slotRect)) return true;
        }
      } catch {}
    }
    return false;
  }

  function shouldMountMiniDock() {
    if (popoutMode) return false;
    if (state.mode !== 'bilibili') return false;
    const hasBiliTarget = !!(state.biliUrl || biliConnState === 'linked' || biliConnState === 'paused' || biliConnState === 'no-video');
    if (!hasBiliTarget) return false;
    if (centerStageMode) {
      if (!isCenterAreaAvailable()) return false;
      if (hasBlockingOverlay({ targetSlot: centerSlotEl, ignorePanelPopovers: true, ignoreSidebarCollapsed: true })) return false;
      return !!(centerStageEl && !centerStageEl.classList.contains('hidden') && centerSlotEl && centerStageEl.isConnected);
    }
    if (!visible) return false;
    if (state.biliDock !== 'mini') return false;
    if (isBrowserMainActive() || hasBlockingOverlay({ targetSlot: biliMiniSlotEl })) return false;
    return !!(rootEl && rootEl.isConnected && biliMiniSlotEl && !biliMiniSlotEl.classList.contains('hidden'));
  }

  async function hideDockNow() {
    lastDockRectKey = '';
    lastDockTargetKey = '';
    if (!biliDockMounted) return;
    biliDockMounted = false;
    try { await window.myIDE?.study?.biliDockHide?.(); } catch {}
  }

  async function syncDockNow() {
    if (dockSyncInFlight) {
      dockSyncDirty = true;
      return;
    }
    dockSyncInFlight = true;
    try {
      if (biliMiniSlotEl) {
        const showSlot = visible && state.mode === 'bilibili' && state.biliDock === 'mini' && !isBrowserMainActive() && !centerStageMode && !popoutMode;
        biliMiniSlotEl.classList.toggle('hidden', !showSlot);
      }
      if (!shouldMountMiniDock()) {
        await hideDockNow();
        return;
      }
      const slotEl = activeDockSlotEl();
      const r = slotEl?.getBoundingClientRect?.();
      const rect = r ? { x: r.left, y: r.top, width: r.width, height: r.height } : null;
      if (!rect || !Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width < 40 || rect.height < 30) {
        await hideDockNow();
        return;
      }
      const prefix = centerStageMode ? 'center:' : 'mini:';
      const targetKey = biliVideoKey(state.biliUrl) || state.biliUrl || '';
      const rectKey = `${prefix}${targetKey}|${Math.round(rect.x)},${Math.round(rect.y)},${Math.round(rect.width)},${Math.round(rect.height)}`;
      if (!biliDockMounted || targetKey !== lastDockTargetKey) {
        const res = await window.myIDE?.study?.biliDockMount?.(rect, state.biliUrl || undefined);
        if (res?.ok) {
          biliDockMounted = true;
          lastDockTargetKey = targetKey;
          lastDockRectKey = rectKey;
          if (biliMiniHintEl) biliMiniHintEl.classList.add('hidden');
        } else if (biliMiniHintEl) {
          biliMiniHintEl.classList.remove('hidden');
        }
      } else if (rectKey !== lastDockRectKey) {
        lastDockRectKey = rectKey;
        const res = await window.myIDE?.study?.biliDockBounds?.(rect);
        if (res && !res.ok) biliDockMounted = false;
      }
    } finally {
      dockSyncInFlight = false;
      if (dockSyncDirty) {
        dockSyncDirty = false;
        scheduleDockSync();
      }
    }
  }

  function scheduleDockSync() {
    if (dockSyncRaf) cancelAnimationFrame(dockSyncRaf);
    dockSyncRaf = requestAnimationFrame(() => {
      dockSyncRaf = null;
      void syncDockNow();
    });
  }

  function syncDockBounds() {
    if (!biliDockMounted && !shouldMountMiniDock()) return;
    scheduleDockSync();
  }

  async function refreshMiniDockView() {
    if (state.mode !== 'bilibili') return { ok: false, error: '当前非 B 站模式' };
    await syncFromBilibili({ silent: true });
    if (biliDockMounted && window.myIDE?.study?.biliDockRefresh) {
      const res = await window.myIDE.study.biliDockRefresh().catch(() => null);
      if (res?.ok) {
        setStatus('已刷新 B 站画面');
        return res;
      }
    }
    lastDockRectKey = '';
    await syncDockNow();
    setStatus(biliDockMounted ? '已刷新 B 站画面' : '未检测到 B 站视频画面');
    return { ok: biliDockMounted };
  }

  async function setCenterStageMode(enabled) {
    const next = !!enabled;
    if (next === centerStageMode) return { ok: true, centerStageMode };
    if (next) {
      const hasLocal = state.mode === 'local' && !!state.sourcePath;
      const hasBili = state.mode === 'bilibili' && !!(state.biliUrl || biliConnState === 'linked' || biliConnState === 'paused' || biliConnState === 'no-video');
      if (!hasLocal && !hasBili) {
        setStatus('请先打开本地视频或同步 B 站视频');
        return { ok: false, error: '当前没有可放大的视频' };
      }
      if (activePopover) closePopover();
      if (popoutMode) {
        await setPopoutMode(false, { reason: 'center', skipDockRestore: true });
      }
      if (state.mode === 'bilibili' && isBrowserMainActive()) {
        if (window.App?.backToEditor) window.App.backToEditor();
      }
      if (state.mode === 'bilibili' && state.biliDock === 'hidden') {
        state.biliDock = 'mini';
        try { localStorage.setItem(DOCK_LS_KEY, 'mini'); } catch {}
      }
      if (state.mode === 'local' && localCollapsed) {
        localCollapsed = false;
      }
      ensureCenterStageDom();
      if (centerHeightPx > 0) applyCenterHeight(centerHeightPx, { persist: false });
    }

    const wasLocalPlaying = state.mode === 'local' && videoEl && !videoEl.paused && !!state.sourcePath;
    centerStageMode = next;
    if (centerStageEl) centerStageEl.classList.toggle('hidden', !centerStageMode);
    if (centerResizerEl) centerResizerEl.classList.toggle('hidden', !centerStageMode);
    if (typeof document !== 'undefined') document.body.classList.toggle('study-center-open', centerStageMode);

    if (state.mode === 'local' && videoEl) {
      if (centerStageMode && centerSlotEl && videoEl.parentElement !== centerSlotEl) {
        centerSlotEl.appendChild(videoEl);
        videoEl.controls = true;
      } else if (!centerStageMode && videoWrapEl && videoEl.parentElement !== videoWrapEl) {
        videoEl.controls = false;
        videoWrapEl.insertBefore(videoEl, emptyVideoEl || null);
      }
      if (wasLocalPlaying) {
        Promise.resolve(videoEl.play?.()).catch(() => {});
      }
    }

    syncUi();
    if (state.mode === 'bilibili') {
      await syncDockNow();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => { void syncDockNow(); });
      }
    }
    if (centerStageMode && centerStageEl && typeof centerStageEl.focus === 'function') {
      try { centerStageEl.focus({ preventScroll: true }); } catch {}
    }
    syncBiliPolling({ skipImmediate: true });
    setStatus(centerStageMode ? '已进入中栏分屏播放（Esc 缩回小窗）' : '已缩回左侧小窗');
    notify();
    return { ok: true, centerStageMode };
  }

  function toggleCenterStageMode() {
    return setCenterStageMode(!centerStageMode);
  }

  async function setPopoutMode(enabled, { reason = 'close', skipDockRestore = false } = {}) {
    const next = !!enabled;
    if (next) {
      const hasLocal = state.mode === 'local' && !!state.sourcePath;
      const hasBili = state.mode === 'bilibili' && !!(state.biliUrl || biliConnState === 'linked' || biliConnState === 'paused' || biliConnState === 'no-video');
      if (!hasLocal && !hasBili) {
        setStatus('请先打开本地视频或同步 B 站视频');
        return { ok: false, error: '当前没有可弹出的视频' };
      }
      if (!window.myIDE?.study?.popoutOpen) {
        setStatus('当前环境不支持独立窗口');
        return { ok: false, error: '独立窗口接口不可用' };
      }
      if (activePopover) closePopover();
      if (state.mode === 'bilibili' && isBrowserMainActive()) {
        if (window.App?.backToEditor) window.App.backToEditor();
      }

      const initialLocalPaused = state.mode === 'local'
        ? (videoEl ? !!videoEl.paused : !!state.paused)
        : !!state.paused;

      if (centerStageMode) {
        centerStageMode = false;
        if (centerStageEl) centerStageEl.classList.add('hidden');
        if (centerResizerEl) centerResizerEl.classList.add('hidden');
        if (typeof document !== 'undefined') document.body.classList.remove('study-center-open');
        if (state.mode === 'local' && videoEl && videoWrapEl && videoEl.parentElement !== videoWrapEl) {
          videoEl.controls = false;
          videoWrapEl.insertBefore(videoEl, emptyVideoEl || null);
        }
      }

      if (state.mode === 'local' && videoEl && !videoEl.paused) {
        try { videoEl.pause(); } catch {}
      }
      if (state.mode === 'local' && localCollapsed) {
        localCollapsed = false;
      }

      const payload = {
        mode: state.mode,
        title: state.title || (state.mode === 'bilibili' ? (biliVideoKey(state.biliUrl) || 'B 站视频') : '本地视频'),
        fileUrl: state.mode === 'local' ? toFileUrl(state.sourcePath) : '',
        sourcePath: state.mode === 'local' ? state.sourcePath : '',
        biliUrl: state.mode === 'bilibili' ? state.biliUrl : '',
        currentTime: state.currentTime || 0,
        duration: state.duration || 0,
        playbackRate: state.speed || 1,
        paused: initialLocalPaused,
        muted: !!state.muted,
        volume: state.volume,
        pinned: !!popoutPinned,
        themeVars: collectThemeVars(),
      };

      const res = await window.myIDE.study.popoutOpen(payload).catch((e) => ({ ok: false, error: e?.message || '打开独立窗口失败' }));
      if (!res?.ok) {
        if (state.mode === 'local' && !initialLocalPaused && videoEl) {
          Promise.resolve(videoEl.play?.()).catch(() => {});
        }
        setStatus(res?.error || '打开独立窗口失败');
        syncUi();
        scheduleDockSync();
        return res || { ok: false, error: '打开独立窗口失败' };
      }

      popoutMode = true;
      if (typeof res.pinned === 'boolean') popoutPinned = res.pinned;
      biliDockMounted = false;
      lastDockRectKey = '';
      lastDockTargetKey = '';
      state.paused = initialLocalPaused;
      syncUi();
      syncBiliPolling({ skipImmediate: true });
      setStatus('已在独立置顶窗口播放');
      notify();
      return { ok: true, popoutMode: true, pinned: popoutPinned };
    }

    if (!popoutMode) return { ok: true, popoutMode: false };
    popoutMode = false;
    biliDockMounted = false;
    lastDockRectKey = '';
    lastDockTargetKey = '';
    if (window.myIDE?.study?.popoutClose) {
      await window.myIDE.study.popoutClose({ reason }).catch(() => {});
    }
    if (!skipDockRestore && state.mode === 'bilibili') {
      state.biliDock = 'mini';
      try { localStorage.setItem(DOCK_LS_KEY, 'mini'); } catch {}
    }
    syncUi();
    if (!skipDockRestore && state.mode === 'bilibili') {
      if (shouldMountMiniDock()) await syncDockNow();
      else await window.myIDE?.study?.biliDockHide?.().catch(() => {});
    }
    syncBiliPolling({ skipImmediate: true });
    if (reason !== 'center') setStatus('已缩回主窗口');
    notify();
    return { ok: true, popoutMode: false };
  }

  function togglePopoutMode() {
    return setPopoutMode(!popoutMode, { reason: 'dock' });
  }

  async function setPopoutPinned(pinned) {
    const next = typeof pinned === 'boolean' ? pinned : !popoutPinned;
    popoutPinned = next;
    try { localStorage.setItem(POPOUT_PIN_LS_KEY, next ? '1' : '0'); } catch {}
    if (popoutMode && window.myIDE?.study?.popoutPin) {
      const res = await window.myIDE.study.popoutPin(next).catch(() => null);
      if (res && typeof res.pinned === 'boolean') popoutPinned = res.pinned;
    }
    syncUi();
    notify();
    return { ok: true, pinned: popoutPinned };
  }

  function handlePopoutState(st = {}) {
    if (!st || typeof st !== 'object') return;
    if (typeof st.pinned === 'boolean') {
      popoutPinned = st.pinned;
      try { localStorage.setItem(POPOUT_PIN_LS_KEY, popoutPinned ? '1' : '0'); } catch {}
      if (st.source === 'pin') {
        syncUi();
        notify();
        return;
      }
    }
    if (!popoutMode || st.source !== 'popout' || state.mode !== 'local') return;
    let changed = false;
    if (Number.isFinite(Number(st.currentTime))) {
      state.currentTime = Math.max(0, Number(st.currentTime));
      changed = true;
    }
    if (Number.isFinite(Number(st.duration)) && Number(st.duration) > 0) {
      state.duration = Number(st.duration);
    }
    if (typeof st.paused === 'boolean') {
      state.paused = st.paused;
      changed = true;
    }
    if (Number.isFinite(Number(st.playbackRate)) && Number(st.playbackRate) > 0) {
      state.speed = Number(st.playbackRate);
    }
    if (typeof st.muted === 'boolean') {
      state.muted = st.muted;
    }
    if (Number.isFinite(Number(st.volume))) {
      state.volume = Math.max(0, Math.min(1, Number(st.volume)));
    }
    if (changed) {
      syncUi();
      notify();
    }
  }

  function handlePopoutClosed(info = {}) {
    const wasPopout = popoutMode;
    popoutMode = false;
    biliDockMounted = false;
    lastDockRectKey = '';
    lastDockTargetKey = '';

    if ((info.mode === 'local' || state.mode === 'local') && state.mode === 'local') {
      if (Number.isFinite(Number(info.currentTime))) state.currentTime = Math.max(0, Number(info.currentTime));
      if (Number.isFinite(Number(info.duration)) && Number(info.duration) > 0) state.duration = Number(info.duration);
      if (Number.isFinite(Number(info.playbackRate)) && Number(info.playbackRate) > 0) state.speed = Number(info.playbackRate);
      if (typeof info.muted === 'boolean') state.muted = info.muted;
      if (Number.isFinite(Number(info.volume))) state.volume = Math.max(0, Math.min(1, Number(info.volume)));
      if (typeof info.paused === 'boolean') state.paused = info.paused;
      if (videoEl && state.sourcePath) {
        try {
          videoEl.playbackRate = state.speed;
          applyAudioToVideo();
          videoEl.currentTime = state.currentTime;
        } catch {}
        if (info.reason !== 'dispose' && info.reason !== 'center' && info.paused === false) {
          Promise.resolve(videoEl.play?.()).catch(() => {});
        }
      }
      saveAudioPrefs();
      saveLocalMeta();
    }

    if (info.reason !== 'center' && info.reason !== 'browser') {
      if (state.mode === 'bilibili') {
        state.biliDock = 'mini';
        try { localStorage.setItem(DOCK_LS_KEY, 'mini'); } catch {}
      }
      if (info.reason === 'dock' && !visible && window.App?.showTool) {
        window.App.showTool('study');
      }
    }

    syncUi();
    highlightActiveCue({ forceScroll: false });
    if (state.mode === 'bilibili' && info.reason !== 'center' && info.reason !== 'browser') {
      if (shouldMountMiniDock()) void syncDockNow();
      else void window.myIDE?.study?.biliDockHide?.().catch(() => {});
    }
    syncBiliPolling({ skipImmediate: true });
    if (wasPopout && info.reason !== 'center') {
      setStatus('已缩回左侧小窗');
    }
    notify();
  }

  function setLocalCollapsed(collapsed) {
    localCollapsed = !!collapsed;
    if (localCollapsed && centerStageMode) {
      void setCenterStageMode(false);
    }
    syncUi();
    notify();
    return { ok: true, localCollapsed };
  }

  function setBiliDock(mode) {
    const next = mode === 'hidden' ? 'hidden' : 'mini';
    state.biliDock = next;
    try { localStorage.setItem(DOCK_LS_KEY, next); } catch {}
    if (next === 'hidden' && centerStageMode && state.mode === 'bilibili') {
      void setCenterStageMode(false);
    }
    syncUi();
    renderPopovers();
    scheduleDockSync();
    notify();
    return { ok: true, biliDock: state.biliDock };
  }

  function attachDockObservers() {
    if (dockObserversAttached || typeof document === 'undefined') return;
    dockObserversAttached = true;
    if (typeof ResizeObserver === 'function' && biliMiniSlotEl) {
      const ro = new ResizeObserver(() => syncDockBounds());
      ro.observe(biliMiniSlotEl);
      if (centerSlotEl) ro.observe(centerSlotEl);
      if (rootEl) ro.observe(rootEl);
    }
    if (typeof MutationObserver === 'function') {
      const mo = new MutationObserver(() => {
        if ((visible || centerStageMode) && state.mode === 'bilibili') scheduleDockSync();
      });
      mo.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-workbench-layout'] });
      for (const id of ['modal-mask', 'ctx-menu', 'ctx-submenu', 'toolbar-more-pop', 'theme-menu', 'statusbar', 'browser-panel', 'db-panel', 'remote-main', 'clipboard-main', 'launch-main', 'tasks-dag-panel']) {
        const el = document.getElementById(id);
        if (el) mo.observe(el, { attributes: true, attributeFilter: ['class', 'hidden', 'open'] });
      }
      const aiPanelEl = document.getElementById('ai-panel');
      if (aiPanelEl) {
        mo.observe(aiPanelEl, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
      }
    }
    window.addEventListener('resize', () => {
      if (centerHeightPx > 0 && centerStageMode) applyCenterHeight(centerHeightPx, { persist: false });
      syncDockBounds();
    });
    window.myIDE?.win?.onZoom?.(() => {
      setTimeout(syncDockBounds, 30);
      setTimeout(syncDockBounds, 180);
    });
  }

  /* ---------- 字幕 / 大纲滚动跟随 ---------- */
  function syncFollowPill() {
    if (!followPillEl) return;
    const show = state.subView === 'cues' && !autoFollow && state.cues.length > 0 && !String(state.filter || '').trim();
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
    if (!subListEl) return;
    if (state.subView === 'outline') {
      const activeOutIdx = findActiveOutlineIndex(state.currentTime);
      let activeCard = null;
      subListEl.querySelectorAll('.study-outline-card').forEach((el) => {
        const isAct = Number(el.dataset.idx) === activeOutIdx;
        el.classList.toggle('active', isAct);
        if (isAct) activeCard = el;
      });
      if ((activeOutIdx !== lastActiveOutlineIdx || forceScroll) && activeCard) {
        scrollToActiveCue(activeCard, { smooth: true });
      }
      lastActiveOutlineIdx = activeOutIdx;
      syncFollowPill();
      return;
    }

    if (!state.cues.length) {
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

  /* ---------- 浮层（课程与关联视频 / 打开视频 / 设置 / 播控更多） ---------- */
  function openPopover(kind, { anchor = 'top' } = {}) {
    if (kind === 'settings') {
      const nextAnchor = anchor === 'bottom' ? 'bottom' : 'top';
      if (activePopover === 'settings' && settingsPopAnchor === nextAnchor) {
        closePopover();
        return;
      }
      settingsPopAnchor = nextAnchor;
      activePopover = 'settings';
      void refreshCourseAssets().then(() => { if (activePopover === 'settings') renderPopovers(); });
      renderPopovers();
      scheduleDockSync();
      return;
    }
    activePopover = activePopover === kind ? '' : kind;
    if (activePopover === 'course') {
      recentSelectedIdx = recentStudies.length ? 0 : -1;
    }
    renderPopovers();
    scheduleDockSync();
    if (activePopover === 'open') {
      try { openInputEl?.focus?.(); openInputEl?.select?.(); } catch {}
    }
  }

  function closePopover() {
    if (!activePopover) return;
    activePopover = '';
    renderPopovers();
    scheduleDockSync();
  }

  function syncRecentBadge() {
    if (courseBtn) syncCourseHeaderUi();
  }

  function renderPopovers() {
    if (coursePopEl) coursePopEl.classList.toggle('hidden', activePopover !== 'course');
    if (openPopEl) openPopEl.classList.toggle('hidden', activePopover !== 'open');
    if (settingsPopEl) {
      const showSettings = activePopover === 'settings';
      settingsPopEl.classList.toggle('hidden', !showSettings);
      settingsPopEl.classList.toggle('study-popover-bottom', showSettings && settingsPopAnchor === 'bottom');
    }
    if (morePopEl) morePopEl.classList.toggle('hidden', activePopover !== 'more');

    if (courseBtn) courseBtn.setAttribute('aria-expanded', String(activePopover === 'course'));
    if (openVideoBtn) openVideoBtn.setAttribute('aria-expanded', String(activePopover === 'open'));
    if (settingsBtn) settingsBtn.setAttribute('aria-expanded', String(activePopover === 'settings'));
    if (moreBtn) moreBtn.setAttribute('aria-expanded', String(activePopover === 'more'));
    if (statusCourseEl) statusCourseEl.setAttribute('aria-expanded', String(activePopover === 'settings'));

    if (activePopover === 'settings' && settingsPopEl) {
      const proj = projectRoot();
      const activeRoot = effectiveStudyRoot();
      const isProject = state.libraryMode === 'project';
      if (libraryFullPathEl) {
        libraryFullPathEl.textContent = activeRoot
          || (isProject ? '当前未打开顶层代码项目' : '尚未选择学习文件夹');
        libraryFullPathEl.title = activeRoot
          ? `${activeRoot}\n当前课程：${state.courseDir}`
          : '请点击「更换文件夹」或打开代码项目';
      }
      if (libraryPickLblEl) {
        libraryPickLblEl.textContent = '更换文件夹';
      }
      if (libraryRevealBtn) {
        libraryRevealBtn.disabled = !activeRoot;
        libraryRevealBtn.title = activeRoot ? `在系统文件夹打开：${activeRoot}` : '当前没有可打开的目录';
      }
      if (libraryOpenTreeBtn) {
        const treeTarget = state.libraryRoot || '';
        libraryOpenTreeBtn.disabled = !treeTarget;
        libraryOpenTreeBtn.title = treeTarget
          ? `在左侧工程树打开此学习库：${treeTarget}`
          : '请先选择独立学习文件夹';
      }
      if (libraryFollowSwitchBtn) {
        libraryFollowSwitchBtn.classList.toggle('is-on', isProject);
        libraryFollowSwitchBtn.setAttribute('aria-checked', String(isProject));
        libraryFollowSwitchBtn.title = proj
          ? `当前代码项目：${dirBaseName(proj)}（开启后写入项目 study/ 目录）`
          : '开启后跟随当前代码项目（写入项目 study/ 目录）';
      }
      if (settingsCourseDirEl) {
        settingsCourseDirEl.textContent = state.courseDir || 'default';
        settingsCourseDirEl.title = activeRoot ? joinPath(activeRoot, state.courseDir) : state.courseDir;
      }
      if (courseRevealBtn) {
        courseRevealBtn.disabled = !activeRoot;
        courseRevealBtn.title = activeRoot ? `打开当前课程文件夹：${joinPath(activeRoot, state.courseDir)}` : '请先选定学习文件夹';
      }
      if (openDemoBtn) {
        const hasDemo = courseAssetFiles.some((f) => String(f.name || '').toLowerCase() === 'demo.html');
        openDemoBtn.title = activeRoot
          ? `${hasDemo ? '打开' : '新建'} ${state.demoRelPath}`
          : '请先选定学习文件夹';
      }
      const curLayout = window.App?.getWorkbenchLayout?.() || document.body.dataset.workbenchLayout || 'default';
      settingsPopEl.querySelectorAll('[data-layout-id]').forEach((btn) => {
        const act = btn.dataset.layoutId === curLayout;
        btn.classList.toggle('active', act);
        btn.setAttribute('aria-pressed', String(act));
      });
    }

    if (activePopover === 'course') {
      if (noteVideosNoteEl) {
        noteVideosNoteEl.textContent = boundNoteAbsPath ? boundNoteAbsPath.split(/[\\/]/).pop() : '未打开笔记';
        noteVideosNoteEl.title = boundNoteAbsPath ? toRelPath(boundNoteAbsPath) : '';
      }
      if (noteVideosListEl) {
        noteVideosListEl.replaceChildren();
        if (!boundNoteVideos.length) {
          const empty = document.createElement('div');
          empty.className = 'study-recent-empty';
          empty.textContent = boundNoteAbsPath
            ? '当前笔记尚未关联视频，可点击下方按钮关联'
            : '打开一篇 Markdown 笔记后即可关联多视频';
          noteVideosListEl.appendChild(empty);
        } else {
          const curKey = videoMatchKey(buildCurrentVideoDescriptor());
          boundNoteVideos.forEach((v) => {
            const isAct = v.id === boundNoteActiveId && (!curKey || videoMatchKey(v) === curKey);
            const row = document.createElement('div');
            row.className = 'study-note-video-item' + (isAct ? ' active' : '');
            row.dataset.videoId = v.id;
            row.setAttribute('role', 'button');
            row.tabIndex = 0;

            const idBadge = document.createElement('span');
            idBadge.className = 'study-note-vid-id';
            idBadge.textContent = v.id.toUpperCase();

            const modeBadge = document.createElement('span');
            modeBadge.className = 'study-note-vid-mode';
            modeBadge.dataset.mode = v.mode;
            modeBadge.textContent = v.mode === 'bilibili' ? 'B站' : '本地';

            const main = document.createElement('div');
            main.className = 'study-note-vid-main';
            const title = document.createElement('div');
            title.className = 'study-note-vid-title';
            title.textContent = v.title || v.url || v.path || '未命名视频';
            const meta = document.createElement('div');
            meta.className = 'study-note-vid-meta';
            meta.textContent = `${formatTime(v.lastTime || 0)}${v.courseDir ? ` · ${v.courseDir}` : ''}`;
            main.append(title, meta);

            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'study-note-vid-del';
            del.title = `移除 ${v.id.toUpperCase()} 关联`;
            del.setAttribute('aria-label', `移除 ${v.id.toUpperCase()} 关联`);
            del.innerHTML = SVG.clear;
            del.onclick = (e) => {
              e.stopPropagation();
              void unbindVideoFromNote(v.id);
            };

            row.append(idBadge, modeBadge, main, del);
            row.onclick = () => {
              closePopover();
              void switchBoundVideo(v.id);
            };
            row.onkeydown = (e) => {
              if (e.key === 'Enter' && !e.isComposing) {
                e.preventDefault();
                closePopover();
                void switchBoundVideo(v.id);
              }
            };
            noteVideosListEl.appendChild(row);
          });
        }
      }
      if (noteBindCurrentBtn) {
        const curDesc = buildCurrentVideoDescriptor();
        const curKey = videoMatchKey(curDesc);
        const already = curKey ? boundNoteVideos.find((v) => videoMatchKey(v) === curKey) : null;
        noteBindCurrentBtn.disabled = !curDesc;
        noteBindCurrentBtn.title = !curDesc
          ? '请先加载本地视频或同步 B 站视频'
          : (already ? `更新 ${already.id.toUpperCase()} 在本笔记中的进度` : '将当前视频追加关联到本笔记');
        const lbl = noteBindCurrentBtn.querySelector('span');
        if (lbl) {
          lbl.textContent = already
            ? `同步 ${already.id.toUpperCase()} 当前进度`
            : '+ 关联当前视频到本笔记';
        }
      }

      if (recentListEl) {
        recentListEl.replaceChildren();
        if (!recentStudies.length) {
          const empty = document.createElement('div');
          empty.className = 'study-recent-empty';
          empty.textContent = '暂无最近学习课程';
          recentListEl.appendChild(empty);
        } else {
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
            title.textContent = item.title || item.biliUrl || item.sourcePath || '未命名课程';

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
      }
    }

    if (activePopover === 'more') {
      if (moreBiliSecEl) moreBiliSecEl.classList.toggle('hidden', state.mode !== 'bilibili');
      if (moreLocalSecEl) moreLocalSecEl.classList.toggle('hidden', state.mode !== 'local');
    }
  }

  function removeRecentStudy(id) {
    recentStudies = recentStudies.filter((it) => it.id !== id);
    saveRecentLocal();
    void persistRecentFile();
    syncRecentBadge();
    if (recentSelectedIdx >= recentStudies.length) recentSelectedIdx = recentStudies.length - 1;
    renderPopovers();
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
    state.outline = [];
    state.outlineSource = '';
    state.lastFrameRelPath = '';
    state.lastFrameTime = '';
    state.lastFrameDataUrl = '';
    state.frameCount = 0;
    lastSubError = null;
    autoFollow = true;
    lastActiveCueIdx = -1;
    lastActiveOutlineIdx = -1;
    activePopover = '';
    localCollapsed = false;
    if (centerStageMode && state.mode !== (entry.mode === 'bilibili' ? 'bilibili' : 'local') && videoEl) {
      videoEl.controls = false;
      if (videoWrapEl && videoEl.parentElement !== videoWrapEl) {
        videoWrapEl.insertBefore(videoEl, emptyVideoEl || null);
      }
    }
    syncCoursePaths();

    if (videoEl) {
      if (state.mode === 'local' && state.sourcePath) {
        if (centerStageMode && centerSlotEl && videoEl.parentElement !== centerSlotEl) {
          centerSlotEl.appendChild(videoEl);
          videoEl.controls = true;
        } else if (!centerStageMode && videoWrapEl && videoEl.parentElement !== videoWrapEl) {
          videoEl.controls = false;
          videoWrapEl.insertBefore(videoEl, emptyVideoEl || null);
        }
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

    await loadCourseOutline({ courseOnly: true });
    await refreshFrameStats(effectiveStudyRoot(), projectLoadSeq);
    await refreshCourseAssets();

    if (state.mode === 'bilibili' && state.biliUrl && window.myIDE?.study?.biliState) {
      const live = await window.myIDE.study.biliState(state.biliUrl).catch(() => null);
      if (live?.ok && biliVideoKey(live.url) && biliVideoKey(live.url) === biliVideoKey(state.biliUrl)) {
        biliConnState = live.paused ? 'paused' : 'linked';
        if (state.currentTime > 0 && window.myIDE?.study?.biliSeek) {
          await window.myIDE.study.biliSeek(state.currentTime, undefined, undefined, state.biliUrl).catch(() => {});
        }
      } else {
        biliConnState = 'idle';
      }
    }

    renderPopovers();
    syncUi();
    renderTranscript();
    highlightActiveCue({ forceScroll: true });
    await persistStudyCache();
    syncBiliPolling();
    if (popoutMode) void setPopoutMode(true);
    else scheduleDockSync();
    setStatus(`已恢复：${state.title || '学习记录'}`);
    notify();
    return { ok: true, ...getState() };
  }

  // 仅作 JS API 兼容兜底；UI 已移除套娃根目录配置
  function setStudyBaseDir(nextDir) {
    const cleaned = normalizeRelDir(nextDir);
    state.studyBaseDir = cleaned;
    try {
      localStorage.setItem(ROOT_LS_KEY + ':' + (effectiveStudyRoot() || 'global'), cleaned);
    } catch {}
    syncCoursePaths();
    saveLocalMeta();
    void persistStudyCache();
    void loadCourseOutline().then(() => { syncUi(); renderTranscript(); });
    void refreshCourseAssets().then(() => renderPopovers());
    setStatus(`课程目录已更新：${state.courseDir}`);
    notify();
    return { ok: true, studyBaseDir: state.studyBaseDir, courseDir: state.courseDir };
  }

  function detectVideoInputKind(raw) {
    let val = String(raw || '').trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).trim();
    }
    if (!val) return { kind: 'empty', value: '' };
    if (/^file:\/\//i.test(val)) {
      let p = decodeURIComponent(val.replace(/^file:\/+/i, ''));
      if (/^\/[a-zA-Z]:\//.test(p)) p = p.slice(1);
      if (/^[a-zA-Z]:\//.test(p)) p = p.replace(/\//g, '\\');
      else if (!p.startsWith('/')) p = '/' + p;
      return { kind: /\.(srt|vtt|json)$/i.test(p) ? 'subtitle' : 'local', value: p };
    }
    if (/^BV[0-9A-Za-z]{8,14}(?:[/?#]|$)/i.test(val)
      || /^av\d+(?:[/?#]|$)/i.test(val)
      || /^https?:\/\//i.test(val)
      || /^(?:www\.|m\.)?(?:bilibili\.com|b23\.tv)\b/i.test(val)) {
      const normalized = /^av\d+/i.test(val) ? `https://www.bilibili.com/video/${val}` : normalizeBiliInput(val);
      return { kind: 'bilibili', value: normalized };
    }
    if (/^(?:[a-zA-Z]:[\\/]|\\\\|\/|\.\.?[\\/])/.test(val)
      || /\.(mp4|webm|mkv|mov|m4v|avi|flv|ts|ogg)$/i.test(val)) {
      return { kind: 'local', value: val };
    }
    if (/\.(srt|vtt|json)$/i.test(val)) {
      return { kind: 'subtitle', value: val };
    }
    if (/[\\/]/.test(val)) {
      return { kind: 'local', value: val };
    }
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]|$)/i.test(val)) {
      return { kind: 'bilibili', value: normalizeBiliInput(val) };
    }
    return { kind: 'local', value: val };
  }

  async function openVideoInput(rawInput) {
    const detected = detectVideoInputKind(rawInput);
    if (detected.kind === 'empty') {
      setStatus('请输入 B 站链接 / BV 号，或本地视频路径');
      return { ok: false, error: '请输入视频链接或本地路径' };
    }
    closePopover();
    if (openInputEl) openInputEl.value = '';
    if (detected.kind === 'bilibili') {
      setMode('bilibili');
      const res = await openBilibiliUrl(detected.value);
      return { ...res, detectedKind: 'bilibili', mode: state.mode };
    }
    if (detected.kind === 'subtitle') {
      const res = await importSubtitleFile(resolveStudyPath(detected.value));
      return { ...res, detectedKind: 'subtitle', mode: state.mode };
    }
    const res = await importLocalVideo(resolveStudyPath(detected.value));
    return { ...res, detectedKind: 'local', mode: state.mode };
  }

  function syncCourseHeaderUi() {
    if (!courseBtn) return;
    const cnt = boundNoteVideos.length;
    const isMulti = cnt >= 2;
    const activeBound = boundNoteVideos.find((v) => v.id === boundNoteActiveId) || boundNoteVideos[0];
    const fallbackName = state.mode === 'bilibili'
      ? (biliVideoKey(state.biliUrl) || state.biliUrl || '')
      : (state.sourcePath ? state.sourcePath.split(/[\\/]/).pop().replace(/\.[^.]+$/, '') : '');
    const displayTitle = state.title || fallbackName || activeBound?.title || '未打开课程';
    if (courseTitleEl) courseTitleEl.textContent = displayTitle;
    if (courseBadgeEl) {
      if (isMulti) {
        const activeIdx = Math.max(0, boundNoteVideos.findIndex((v) => v.id === boundNoteActiveId));
        courseBadgeEl.textContent = `${activeIdx + 1}/${cnt}`;
        courseBadgeEl.classList.remove('hidden');
      } else {
        courseBadgeEl.classList.add('hidden');
      }
    }
    courseBtn.classList.toggle('is-multi', isMulti);
    const sourceTag = hasCurrentVideo() ? (state.mode === 'bilibili' ? 'B站' : '本地') : '';
    courseBtn.title = isMulti
      ? `${displayTitle}（本笔记关联 ${cnt} 个视频，点击切换或查看最近课程）`
      : (sourceTag ? `${displayTitle}（${sourceTag} · 点击切换课程或管理笔记视频）` : '查看本笔记关联视频与最近学习课程');
  }

  function syncUi() {
    if (!rootEl || typeof document === 'undefined' || !rootEl.isConnected) return;

    const needsLibrarySetup = state.libraryMode === 'library' && !state.libraryRoot;
    if (libraryGuideEl) libraryGuideEl.classList.toggle('hidden', !needsLibrarySetup);
    if (libraryGuideUseProjBtn) {
      libraryGuideUseProjBtn.title = projectRoot()
        ? `暂将学习文件保存在当前项目（${dirBaseName(projectRoot())}）`
        : '切换为跟随当前项目模式';
    }

    syncCourseHeaderUi();
    if (openVideoBtn) {
      openVideoBtn.classList.toggle('accent', !hasCurrentVideo());
    }

    rootEl.querySelectorAll('.study-sub-tab').forEach((b) => {
      const act = b.dataset.subView === state.subView;
      b.classList.toggle('active', act);
      b.setAttribute('aria-pressed', String(act));
    });
    if (subCuesCountEl) subCuesCountEl.textContent = String(state.cues.length || 0);
    if (subOutlineCountEl) subOutlineCountEl.textContent = String(state.outline.length || 0);
    if (outlineRefreshBtn) outlineRefreshBtn.classList.toggle('hidden', state.subView !== 'outline');

    const localCompact = state.mode === 'local' && !!state.sourcePath && (localCollapsed || centerStageMode || popoutMode);
    if (videoWrapEl) {
      videoWrapEl.classList.toggle('hidden', state.mode !== 'local');
      videoWrapEl.classList.toggle('is-compact', localCompact);
    }
    if (localStatusEl) {
      localStatusEl.classList.toggle('hidden', !localCompact);
      if (localCompact) {
        if (popoutMode) localStatusEl.textContent = '本地 · 独立窗口';
        else if (centerStageMode) localStatusEl.textContent = '本地 · 中栏分屏';
        else localStatusEl.textContent = '本地 · 已收起画面';
      }
    }
    if (biliCardEl) biliCardEl.classList.toggle('hidden', state.mode !== 'bilibili');
    if (emptyVideoEl) emptyVideoEl.classList.toggle('hidden', !!state.sourcePath);
    if (videoCornerEl) videoCornerEl.classList.toggle('hidden', !state.sourcePath);
    if (localCtrlsEl) localCtrlsEl.classList.toggle('hidden', state.mode !== 'local');

    const browserActive = isBrowserMainActive();
    if (biliMiniSlotEl) {
      const showSlot = state.mode === 'bilibili' && state.biliDock === 'mini' && !browserActive && !centerStageMode && !popoutMode;
      biliMiniSlotEl.classList.toggle('hidden', !showSlot);
    }
    if (biliMiniHintEl) {
      biliMiniHintEl.classList.toggle('hidden', biliDockMounted && !popoutMode);
    }

    if (biliConnDotEl) {
      const dotState = lastSubError || biliConnState === 'error'
        ? 'error'
        : (state.biliUrl ? biliConnState : 'idle');
      biliConnDotEl.dataset.state = dotState;
      biliConnDotEl.title = lastSubError?.message || (state.biliUrl ? `进度 ${formatTime(state.currentTime)} / ${formatTime(state.duration)}` : '尚未连接 B 站视频');
    }
    if (biliSourceTagEl) {
      let tagText = 'B站 · 小窗';
      if (popoutMode) tagText = 'B站 · 独立窗口';
      else if (centerStageMode) tagText = 'B站 · 中栏分屏';
      else if (state.biliDock === 'hidden') tagText = 'B站 · 已收起画面';
      else if (!state.biliUrl) tagText = 'B站 · 待连接';
      else if (lastSubError || biliConnState === 'error') tagText = 'B站 · 连接异常';
      else if (biliConnState === 'no-video') tagText = 'B站 · 待打开视频页';
      else if (biliConnState === 'paused') tagText = 'B站 · 已暂停';
      biliSourceTagEl.textContent = tagText;
      biliSourceTagEl.title = state.title ? `${state.title}\n${state.biliUrl || ''}` : 'B站小窗状态';
    }

    if (moreFetchSubBtn) {
      moreFetchSubBtn.disabled = subFetching;
      moreFetchSubBtn.classList.toggle('is-loading', subFetching);
      moreFetchSubBtn.setAttribute('aria-busy', String(subFetching));
      const lbl = moreFetchSubBtn.querySelector('.study-btn-lbl');
      if (lbl) lbl.textContent = subFetching ? '提取字幕中…' : '提取 B 站字幕';
    }

    if (biliDockToggleBtn) {
      const miniOn = state.biliDock === 'mini';
      biliDockToggleBtn.classList.toggle('active', miniOn && !browserActive && !popoutMode);
      biliDockToggleBtn.innerHTML = miniOn ? SVG.dockHide : SVG.pipDock;
      biliDockToggleBtn.title = miniOn ? '收起画面（仅保留进度与字幕）' : '显示小窗画面';
      biliDockToggleBtn.setAttribute('aria-label', miniOn ? '收起画面' : '显示小窗画面');
    }
    if (moreDockBtn) {
      const miniOn = state.biliDock === 'mini';
      const lbl = moreDockBtn.querySelector('.study-btn-lbl');
      if (lbl) lbl.textContent = miniOn ? '收起小窗画面' : '恢复小窗画面';
    }

    if (biliCenterBtn) {
      biliCenterBtn.classList.toggle('active', centerStageMode);
      biliCenterBtn.innerHTML = centerStageMode ? SVG.shrink : SVG.expand;
      biliCenterBtn.title = centerStageMode ? '缩回小窗 (Esc)' : '中栏分屏放大 (F)';
      biliCenterBtn.setAttribute('aria-label', centerStageMode ? '缩回小窗' : '中栏分屏放大');
    }
    if (biliPopoutBtn) {
      biliPopoutBtn.classList.toggle('active', popoutMode);
      biliPopoutBtn.title = popoutMode ? '缩回主窗' : '独立置顶窗口';
      biliPopoutBtn.setAttribute('aria-label', biliPopoutBtn.title);
    }
    if (localCenterBtn) {
      localCenterBtn.classList.toggle('active', centerStageMode);
      localCenterBtn.innerHTML = centerStageMode ? SVG.shrink : SVG.expand;
      localCenterBtn.title = centerStageMode ? '缩回小窗 (Esc)' : '中栏分屏放大 (F)';
      localCenterBtn.setAttribute('aria-label', centerStageMode ? '缩回小窗' : '中栏分屏放大');
    }
    if (localPopoutBtn) {
      localPopoutBtn.classList.toggle('active', popoutMode);
      localPopoutBtn.title = popoutMode ? '缩回主窗' : '独立置顶窗口';
      localPopoutBtn.setAttribute('aria-label', localPopoutBtn.title);
    }
    if (localDockToggleBtn) {
      localDockToggleBtn.classList.toggle('active', localCollapsed);
      localDockToggleBtn.innerHTML = localCollapsed ? SVG.pipDock : SVG.dockHide;
      localDockToggleBtn.title = localCollapsed ? '展开画面' : '收起画面';
      localDockToggleBtn.setAttribute('aria-label', localDockToggleBtn.title);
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

    const dur = Math.max(1, Math.round(state.duration || (state.cues.at(-1)?.to || 0) || 1));
    const curVal = Math.min(dur, Math.round(state.currentTime || 0));
    const timeLabel = `${formatTime(state.currentTime)} / ${formatTime(state.duration)}`;
    const speedLabel = formatSpeed(state.speed);

    if (timelineEl) {
      timelineEl.max = String(dur);
      timelineEl.value = String(curVal);
    }
    if (timeEl) timeEl.textContent = timeLabel;
    if (playBtn) {
      playBtn.innerHTML = state.paused ? SVG.play : SVG.pause;
      playBtn.setAttribute('aria-label', state.paused ? '播放' : '暂停');
      playBtn.title = state.paused ? '播放 (Space)' : '暂停 (Space)';
    }
    if (speedBtn) speedBtn.textContent = speedLabel;
    if (muteBtn) {
      const isMuted = state.muted || state.volume <= 0;
      muteBtn.innerHTML = isMuted ? SVG.volOff : SVG.volOn;
      muteBtn.classList.toggle('active', isMuted);
      muteBtn.title = isMuted ? '取消静音 (M)' : '静音 (M)';
    }
    if (volumeSliderEl && document.activeElement !== volumeSliderEl) {
      volumeSliderEl.value = String(state.muted ? 0 : state.volume);
    }
    if (withFrameBtn) {
      const on = !!state.withFrame;
      withFrameBtn.classList.toggle('active', on);
      withFrameBtn.setAttribute('aria-pressed', String(on));
      withFrameBtn.title = on
        ? '提问时自动附带当前画面（已开启，点击关闭）'
        : '提问时自动附带当前画面（已关闭，点击开启）';
    }
    if (quickNoteTsEl) quickNoteTsEl.textContent = formatTime(state.currentTime);
    if (frameCountEl) {
      const cnt = Number(state.frameCount) || 0;
      frameCountEl.textContent = String(cnt);
      frameCountEl.classList.toggle('hidden', cnt <= 0);
    }
    if (openLastFrameBtn) {
      openLastFrameBtn.disabled = !state.lastFrameRelPath;
      openLastFrameBtn.title = state.lastFrameRelPath
        ? `打开最近截帧（${state.frameCount || 1} 帧 · ${state.lastFrameRelPath}）`
        : '尚无截帧记录';
    }
    if (subClearEl) subClearEl.classList.toggle('hidden', !String(state.filter || '').length);
    if (subSearchEl && document.activeElement !== subSearchEl) {
      subSearchEl.value = state.filter || '';
      subSearchEl.placeholder = state.subView === 'outline' ? '搜索大纲…' : '搜索字幕…';
    }
    if (statusCourseEl) {
      const proj = projectRoot();
      const activeRoot = effectiveStudyRoot();
      const label = state.libraryMode === 'library'
        ? `学习库 · ${state.libraryRoot ? dirBaseName(state.libraryRoot) : '未选择'}`
        : `当前项目 · ${proj ? dirBaseName(proj) : '未打开'}`;
      if (statusCourseLblEl) statusCourseLblEl.textContent = label;
      else statusCourseEl.textContent = label;
      statusCourseEl.classList.toggle('is-unset', state.libraryMode === 'library' && !state.libraryRoot);
      statusCourseEl.title = activeRoot
        ? `${state.libraryMode === 'library' ? '独立学习库' : '跟随当前项目'}：${activeRoot}\n当前课程目录：${state.courseDir}\n点击切换或管理学习库`
        : '尚未设置学习目录，点击选择独立学习文件夹或切换模式';
    }

    if (centerTitleEl) {
      centerTitleEl.textContent = state.title || (state.mode === 'bilibili' ? (state.biliUrl || 'B 站视频') : '本地视频');
    }
    if (centerPopoutBtn) {
      centerPopoutBtn.classList.toggle('active', popoutMode);
    }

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

    if (state.subView === 'outline') {
      if (state.outline.length > 0 && kw) {
        title.textContent = '未搜索到匹配的章节大纲';
        desc.textContent = `关键词「${kw}」暂无匹配章节`;
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'study-mini-btn';
        clearBtn.textContent = '清空搜索';
        clearBtn.onclick = () => clearSubtitleSearch();
        acts.appendChild(clearBtn);
      } else if (state.cues.length > 0) {
        title.textContent = '尚未生成课程章节大纲';
        desc.textContent = `可一键交给 AI 提炼完整章节大纲并存入 ${state.outlineRelPath}`;
        const aiOutBtn = document.createElement('button');
        aiOutBtn.type = 'button';
        aiOutBtn.className = 'study-mini-btn accent';
        aiOutBtn.textContent = 'AI 总结章节大纲';
        aiOutBtn.onclick = () => { void askAi('outline'); };

        const quickBtn = document.createElement('button');
        quickBtn.type = 'button';
        quickBtn.className = 'study-mini-btn';
        quickBtn.textContent = '快速时间分段';
        quickBtn.onclick = () => { void generateQuickOutline(); };
        acts.append(aiOutBtn, quickBtn);
      } else {
        title.textContent = '暂无字幕可供总结';
        desc.textContent = '请先获取或导入字幕，再生成章节大纲';
        const backBtn = document.createElement('button');
        backBtn.type = 'button';
        backBtn.className = 'study-mini-btn';
        backBtn.textContent = '去获取字幕';
        backBtn.onclick = () => setSubView('cues');
        acts.appendChild(backBtn);
      }
      empty.append(title, desc, acts);
      return empty;
    }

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

  function renderOutlineList(rawFilter, kw) {
    if (!state.outline.length) {
      subListEl.appendChild(renderSubtitleEmptyState(rawFilter));
      return;
    }

    const bar = document.createElement('div');
    bar.className = 'study-outline-bar';
    const badge = document.createElement('span');
    badge.className = 'study-outline-badge';
    badge.textContent = state.outlineSource === 'ai' ? 'AI 章节大纲' : '自动时间分段';

    const acts = document.createElement('div');
    acts.className = 'study-outline-acts';
    const regenBtn = document.createElement('button');
    regenBtn.type = 'button';
    regenBtn.className = 'study-mini-btn';
    regenBtn.textContent = 'AI 提炼';
    regenBtn.title = '让 AI 总结生成精细章节大纲';
    regenBtn.onclick = () => { void askAi('outline'); };

    const toNoteBtn = document.createElement('button');
    toNoteBtn.type = 'button';
    toNoteBtn.className = 'study-mini-btn';
    toNoteBtn.textContent = '写入笔记';
    toNoteBtn.title = `将大纲写入 ${state.notesRelPath}`;
    toNoteBtn.onclick = () => { void insertOutlineIntoNotes(); };

    acts.append(regenBtn, toNoteBtn);
    bar.append(badge, acts);
    subListEl.appendChild(bar);

    const activeIdx = findActiveOutlineIndex(state.currentTime);
    let shown = 0;
    for (let i = 0; i < state.outline.length; i++) {
      const sec = state.outline[i];
      const hay = `${sec.title} ${sec.summary} ${(sec.keywords || []).join(' ')}`.toLowerCase();
      if (kw && !hay.includes(kw)) continue;
      shown++;

      const card = document.createElement('div');
      card.className = 'study-outline-card' + (i === activeIdx ? ' active' : '');
      card.dataset.idx = String(i);
      card.dataset.from = String(sec.from);

      const head = document.createElement('div');
      head.className = 'study-outline-card-head';
      const range = document.createElement('span');
      range.className = 'study-outline-range';
      range.textContent = `${formatTime(sec.from)}–${formatTime(sec.to)}`;
      const titleEl = document.createElement('span');
      titleEl.className = 'study-outline-title';
      appendHighlightedText(titleEl, sec.title, rawFilter);
      head.append(range, titleEl);

      card.appendChild(head);
      if (sec.summary) {
        const sumEl = document.createElement('div');
        sumEl.className = 'study-outline-sum';
        appendHighlightedText(sumEl, sec.summary, rawFilter);
        card.appendChild(sumEl);
      }

      const foot = document.createElement('div');
      foot.className = 'study-outline-foot';
      const kwsEl = document.createElement('div');
      kwsEl.className = 'study-outline-kws';
      for (const k of (sec.keywords || []).slice(0, 4)) {
        const chip = document.createElement('span');
        chip.className = 'study-outline-kw';
        chip.textContent = k;
        kwsEl.appendChild(chip);
      }

      const cardActs = document.createElement('span');
      cardActs.className = 'study-cue-acts';
      cardActs.style.opacity = '1';
      const jumpSubBtn = document.createElement('button');
      jumpSubBtn.type = 'button';
      jumpSubBtn.className = 'study-cue-act';
      jumpSubBtn.textContent = '看字幕';
      jumpSubBtn.onclick = (e) => {
        e.stopPropagation();
        setSubView('cues');
        void seek(sec.from);
      };
      const quoteBtn = document.createElement('button');
      quoteBtn.type = 'button';
      quoteBtn.className = 'study-cue-act';
      quoteBtn.textContent = '插笔记';
      quoteBtn.onclick = (e) => {
        e.stopPropagation();
        const secFloor = Math.floor(sec.from);
        const label = formatTime(secFloor);
        void writeNoteWithVideoSync(
          (boundInfo) => `### ${formatSeekLink(secFloor, label, boundInfo)} ${sec.title}\n\n${sec.summary || ''}`.trim(),
          { openInEditor: false }
        ).then((res) => { if (res?.ok) setStatus(`已写入章节 ${label}`); });
      };
      cardActs.append(jumpSubBtn, quoteBtn);
      foot.append(kwsEl, cardActs);
      card.appendChild(foot);

      card.onclick = () => {
        void seek(sec.from);
      };
      subListEl.appendChild(card);
    }

    if (!shown) {
      subListEl.replaceChildren(renderSubtitleEmptyState(rawFilter));
    }
  }

  function renderTranscript() {
    if (!subListEl || typeof document === 'undefined' || !subListEl.isConnected) return;
    subListEl.replaceChildren();
    const rawFilter = String(state.filter || '').trim();
    const kw = rawFilter.toLowerCase();

    if (state.subView === 'outline') {
      renderOutlineList(rawFilter, kw);
      syncFollowPill();
      return;
    }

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
    syncFollowPill();
  }

  function setSubView(nextView) {
    state.subView = nextView === 'outline' ? 'outline' : 'cues';
    syncUi();
    renderTranscript();
    highlightActiveCue({ forceScroll: true });
    notify();
    if (state.subView === 'outline' && effectiveStudyRoot()) {
      void refreshOutlineNow({ silent: true });
    }
    return { ok: true, subView: state.subView };
  }

  async function generateQuickOutline() {
    if (!state.cues.length) return { ok: false, error: '当前尚无字幕' };
    const sections = buildQuickOutlineFromCues(state.cues);
    state.outline = sections;
    state.outlineSource = 'auto';
    state.subView = 'outline';
    await persistOutlineFile(sections, 'auto');
    syncUi();
    renderTranscript();
    highlightActiveCue({ forceScroll: true });
    setStatus(`已按字幕生成 ${sections.length} 个章节分段`);
    notify();
    return { ok: true, count: sections.length, sections };
  }

  async function insertOutlineIntoNotes() {
    if (!state.outline.length) {
      if (state.cues.length) await generateQuickOutline();
      if (!state.outline.length) return { ok: false, error: '当前没有可写入的大纲' };
    }
    const res = await writeNoteWithVideoSync((boundInfo) => {
      const lines = ['## 课程章节大纲', ''];
      for (const sec of state.outline) {
        const fromSec = Math.floor(sec.from);
        const label = formatTime(fromSec);
        const link = formatSeekLink(fromSec, `${label}–${formatTime(sec.to)}`, boundInfo);
        lines.push(`- ${link} **${sec.title}**${sec.summary ? `：${sec.summary}` : ''}`);
      }
      return lines.join('\n');
    }, { openInEditor: false });
    if (res.ok) {
      setStatus(`已将章节大纲写入 ${toRelPath(res.notePath) || state.notesRelPath}`);
    }
    return { ok: !!res.ok };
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
      if (centerStageMode) void setCenterStageMode(false);
      if (popoutMode) void setPopoutMode(false, { reason: 'close', skipDockRestore: true });
      stateRevision++;
      if (normalized === 'bilibili' && videoEl && !videoEl.paused) {
        try { videoEl.pause(); } catch {}
        state.paused = true;
      }
      state.mode = normalized;
      lastSubError = null;
      syncCoursePaths();
    }
    syncUi();
    renderTranscript();
    saveLocalMeta();
    syncBiliPolling();
    scheduleDockSync();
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
    localCollapsed = false;
    state.mode = 'local';
    state.sourcePath = target;
    state.title = target.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
    state.currentTime = 0;
    state.duration = 0;
    state.paused = true;
    state.cues = [];
    state.outline = [];
    state.outlineSource = '';
    state.subtitleSource = '';
    state.lastFrameRelPath = '';
    state.lastFrameTime = '';
    state.lastFrameDataUrl = '';
    state.frameCount = 0;
    lastSubError = null;
    autoFollow = true;
    lastActiveCueIdx = -1;
    lastActiveOutlineIdx = -1;
    syncCoursePaths();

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

    await loadCourseOutline({ courseOnly: true });
    await refreshFrameStats(effectiveStudyRoot(), projectLoadSeq);
    await refreshCourseAssets();
    recordCurrentStudy({ touchTime: true });
    syncUi();
    renderTranscript();
    syncBiliPolling();
    scheduleDockSync();
    await persistStudyCache();
    if (popoutMode) void setPopoutMode(true);
    setStatus(`已载入本地视频：${state.title}`);
    notify();
    return { ok: true, sourcePath: state.sourcePath, title: state.title, cues: state.cues.length, courseDir: state.courseDir };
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
    const res = await window.myIDE.study.biliState(state.biliUrl || undefined);
    if (silent && (state.mode !== 'bilibili' || stateRevision !== revAtStart)) {
      return { ok: false, stale: true };
    }
    if (!res?.ok) {
      biliConnState = res?.errorCode === 'BILI_NOT_OPEN' ? 'no-video' : 'error';
      if (!silent) setStatus(res?.error || '未检测到打开的 B 站视频页');
      syncUi();
      scheduleDockSync();
      return res || { ok: false, error: '未检测到 B 站视频' };
    }

    const oldKey = biliVideoKey(state.biliUrl);
    const newKey = biliVideoKey(res.url);
    const switchedVideo = !!(oldKey && newKey && oldKey !== newKey);
    if (switchedVideo) {
      recordCurrentStudy({ touchTime: false });
      state.cues = [];
      state.outline = [];
      state.outlineSource = '';
      state.subtitleSource = '';
      state.biliLanguage = '';
      state.biliLanguages = [];
      state.lastFrameRelPath = '';
      state.lastFrameTime = '';
      state.lastFrameDataUrl = '';
      state.frameCount = 0;
      lastSubError = null;
      lastActiveCueIdx = -1;
      lastActiveOutlineIdx = -1;
    }

    if (state.mode !== 'bilibili' && videoEl && !videoEl.paused) {
      try { videoEl.pause(); } catch {}
      state.paused = true;
    }
    state.mode = 'bilibili';
    if (res.url) {
      state.biliUrl = res.url;
    }
    if (res.title) state.title = res.title.replace(/_哔哩哔哩_bilibili$/i, '').trim();
    if (res.hasVideo !== false) {
      if (Number.isFinite(res.currentTime)) state.currentTime = res.currentTime;
      if (Number.isFinite(res.duration) && res.duration > 0) state.duration = res.duration;
      if (typeof res.paused === 'boolean') state.paused = res.paused;
      if (Number.isFinite(res.playbackRate) && res.playbackRate > 0) {
        state.speed = Math.round(res.playbackRate * 100) / 100;
      }
    }
    biliConnState = res.hasVideo === false ? 'no-video' : (state.paused ? 'paused' : 'linked');
    syncCoursePaths();

    if (switchedVideo) {
      await loadCourseOutline({ courseOnly: true });
      await refreshFrameStats(effectiveStudyRoot(), projectLoadSeq);
      await refreshCourseAssets();
    }

    recordCurrentStudy({ touchTime: !silent || switchedVideo });
    if (switchedVideo) renderTranscript();
    syncUi();
    saveLocalMeta();
    if (popoutMode && switchedVideo && state.title) {
      try { void window.myIDE?.study?.popoutSync?.({ source: 'main', title: state.title, biliUrl: state.biliUrl }); } catch {}
    }
    scheduleDockSync();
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
      syncCoursePaths();

      await loadCourseOutline();
      recordCurrentStudy({ touchTime: true });
      renderTranscript();
      highlightActiveCue({ forceScroll: true });
      await persistStudyCache();
      syncBiliPolling();
      scheduleDockSync();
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
    if (centerStageMode) void setCenterStageMode(false);
    if (popoutMode) void setPopoutMode(false, { reason: 'browser', skipDockRestore: true });
    if (videoEl && !videoEl.paused) {
      try { videoEl.pause(); } catch {}
      state.paused = true;
    }
    state.mode = 'bilibili';
    if (explicit || !state.biliUrl) state.biliUrl = fullUrl;
    lastSubError = null;
    syncCoursePaths();
    void hideDockNow();
    saveLocalMeta();
    if (window.App?.showTool) {
      window.App.showTool('browser', { preserveSidebar: true });
    }
    syncUi();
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
    setStatus('已在内置浏览器主区打开');
    return { ok: true, url: fullUrl };
  }

  function dockBackToCorner() {
    state.biliDock = 'mini';
    try { localStorage.setItem(DOCK_LS_KEY, 'mini'); } catch {}
    if (isBrowserMainActive()) {
      if (window.App?.backToEditor) window.App.backToEditor();
      else window.App?.showTool?.('study');
    }
    syncUi();
    scheduleDockSync();
    setStatus('B 站视频已停靠至左上角小窗');
    notify();
    return { ok: true };
  }

  async function openBilibiliUrl(rawUrl) {
    const u = String(rawUrl || state.biliUrl || '').trim();
    if (!u) return { ok: false, error: '请输入 B 站视频地址' };
    const fullUrl = normalizeBiliInput(u);
    state.biliUrl = fullUrl;
    syncCoursePaths();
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
        if (popoutMode) {
          if (!videoEl.paused) videoEl.pause();
          void window.myIDE?.study?.popoutSync?.({
            source: 'main',
            currentTime: state.currentTime,
            ...(typeof pause === 'boolean' ? { paused: pause } : {}),
          });
        } else {
          if (pause === true) videoEl.pause();
          else if (pause === false) void videoEl.play?.();
        }
      } catch {}
    } else if (state.mode === 'bilibili' && window.myIDE?.study?.biliSeek) {
      await window.myIDE.study.biliSeek(state.currentTime, typeof pause === 'boolean' ? pause : undefined, undefined, state.biliUrl || undefined);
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
      if (popoutMode) {
        try { void window.myIDE?.study?.popoutSync?.({ source: 'main', playbackRate: rate }); } catch {}
      }
    } else if (state.mode === 'bilibili') {
      let res = null;
      if (window.myIDE?.study?.biliRate) {
        res = await window.myIDE.study.biliRate(rate, state.biliUrl || undefined);
      } else if (window.myIDE?.study?.biliSeek) {
        res = await window.myIDE.study.biliSeek(state.currentTime, undefined, rate, state.biliUrl || undefined);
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
      if (popoutMode) {
        state.paused = !state.paused;
        if (!videoEl.paused) {
          try { videoEl.pause(); } catch {}
        }
        try { void window.myIDE?.study?.popoutSync?.({ source: 'main', paused: state.paused, currentTime: state.currentTime }); } catch {}
      } else if (videoEl.paused) {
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
    if (popoutMode && state.mode === 'local') {
      try { void window.myIDE?.study?.popoutSync?.({ source: 'main', muted: state.muted, volume: state.volume }); } catch {}
    }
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
    if (popoutMode && state.mode === 'local') {
      try { void window.myIDE?.study?.popoutSync?.({ source: 'main', muted: state.muted, volume: state.volume }); } catch {}
    }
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

  async function seekFromLink(target) {
    const parsed = parseSeekTarget(target);
    if (!parsed) return { ok: false, error: '无效的时间戳链接' };
    if (window.App?.showTool && window.App.getTool?.() !== 'study') {
      window.App.showTool('study');
    }
    if (parsed.videoId) {
      const pool = boundNoteVideos.length ? boundNoteVideos : lastBoundVideos;
      const targetVideo = pool.find((v) => v.id.toLowerCase() === parsed.videoId);
      if (!targetVideo) {
        setStatus(`未找到对应视频源 ${parsed.videoId.toUpperCase()}`);
        return { ok: false, error: `未找到视频源 ${parsed.videoId}` };
      }
      const curKey = videoMatchKey(buildCurrentVideoDescriptor());
      const targetKey = videoMatchKey(targetVideo);
      if (boundNoteActiveId.toLowerCase() !== targetVideo.id.toLowerCase() || curKey !== targetKey) {
        const switched = await switchBoundVideo(targetVideo.id, { seekTo: parsed.seconds, pause: undefined });
        if (switched?.ok) {
          setStatus(`已切换至 ${targetVideo.id.toUpperCase()} 并跳播至 ${formatTime(parsed.seconds)}`);
        }
        return switched;
      }
    }
    return seek(parsed.seconds);
  }

  async function captureFrame({ save = true } = {}) {
    const sec = Math.floor(state.currentTime || 0);
    const label = formatTime(sec);
    const safeLabel = label.replace(/:/g, '-');
    let dataUrl = '';

    if (state.mode === 'local' && videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      if (popoutMode && Math.abs((videoEl.currentTime || 0) - state.currentTime) > 0.25) {
        try { videoEl.currentTime = state.currentTime; } catch {}
      }
      const c = document.createElement('canvas');
      const w = Math.min(960, videoEl.videoWidth);
      const h = Math.round(w * videoEl.videoHeight / videoEl.videoWidth);
      c.width = w;
      c.height = h;
      c.getContext('2d').drawImage(videoEl, 0, 0, w, h);
      dataUrl = c.toDataURL('image/png');
    } else if (state.mode === 'bilibili' && window.myIDE?.study?.biliCapture) {
      const cap = await window.myIDE.study.biliCapture(state.biliUrl || undefined);
      if (cap?.ok && cap.dataUrl) dataUrl = cap.dataUrl;
    }

    if (!dataUrl) {
      return { ok: false, error: '当前未检测到可截取的视频画面（请先加载本地视频或打开 B 站视频页）' };
    }

    let relPath = '';
    let absPath = '';
    const root = effectiveStudyRoot();
    if (save && root && window.myIDE?.fs?.writeBinary) {
      try {
        const framesDir = joinPath(root, state.framesDirRelPath);
        await window.myIDE.fs.mkdir?.(framesDir);
        const fileName = `frame-${safeLabel}-${Date.now().toString(36).slice(-4)}.png`;
        relPath = `${state.framesDirRelPath}/${fileName}`;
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

  function resolveInsertTargetNotePath() {
    const root = effectiveStudyRoot();
    const activeTab = window.Viewer?.activeTab;
    if (activeTab && isMarkdownFilePath(activeTab.path) && !/^remote:\/\//i.test(activeTab.path || '') && !activeTab.reader) {
      const isBoundTab = !!(boundNoteAbsPath && boundNoteVideos.length && normPath(activeTab.path) === normPath(boundNoteAbsPath));
      const inStudyRoot = !!(root && isPathInsideDir(activeTab.path, root));
      if (isBoundTab || inStudyRoot) {
        return activeTab.path;
      }
    }
    if (!root) return '';
    const targetRel = state.notesRelPath || `${state.courseDir}/notes.md`;
    return joinPath(root, targetRel);
  }

  async function ensureNotesFile({ openInEditor = true, targetAbsOverride = '', forInsert = false } = {}) {
    const root = effectiveStudyRoot();
    const activeTab = window.Viewer?.activeTab;
    const hasBoundActive = !!(forInsert && activeTab && boundNoteAbsPath && boundNoteVideos.length
      && normPath(activeTab.path) === normPath(boundNoteAbsPath));
    if (!root && !targetAbsOverride && !hasBoundActive) {
      const msg = state.libraryMode === 'library'
        ? '请先选择学习文件夹（不干扰当前代码项目）'
        : '请先打开一个项目目录作为学习工作区';
      MI.toast(msg, 'err');
      setStatus(msg);
      return '';
    }
    const targetRel = state.notesRelPath || `${state.courseDir}/notes.md`;
    let targetAbs = targetAbsOverride || (forInsert ? resolveInsertTargetNotePath() : joinPath(root, targetRel));
    if (!targetAbsOverride && !forInsert && activeTab && isMarkdownFilePath(activeTab.path) && !/^remote:\/\//i.test(activeTab.path || '')) {
      const activeRel = toRelPath(activeTab.path);
      const curKey = videoMatchKey(buildCurrentVideoDescriptor());
      if (activeRel.toLowerCase().startsWith(state.courseDir.toLowerCase() + '/')
        || (boundNoteAbsPath && normPath(boundNoteAbsPath) === normPath(activeTab.path) && boundNoteVideos.some((v) => videoMatchKey(v) === curKey))) {
        targetAbs = activeTab.path;
      }
    }
    if (window.myIDE?.fs?.readFile && window.myIDE?.fs?.writeFile) {
      let exists = !!findOpenViewerTab(targetAbs);
      if (!exists) {
        try {
          const r = await window.myIDE.fs.readFile(targetAbs, 'utf8');
          exists = !!(r && typeof r.content === 'string');
        } catch {}
      }
      if (!exists) {
        const targetDir = dirOfPath(targetAbs) || joinPath(root, state.courseDir);
        await window.myIDE.fs.mkdir?.(targetDir);
        const title = state.title || '视频学习笔记';
        let header = `# ${title}\n\n> 来源：${state.biliUrl || state.sourcePath || '学习工作台'}（点击蓝色时间戳可直接跳播视频）\n\n## 核心笔记\n\n`;
        const desc = buildCurrentVideoDescriptor();
        if (desc) {
          const fmRes = updateMarkdownStudyFrontmatter(header, { active: 'v1', videos: [{ id: 'v1', ...desc }] });
          header = fmRes.text;
        }
        await window.myIDE.fs.writeFile(targetAbs, header, 'utf8');
      }
    }
    if (openInEditor && window.Viewer?.openFile) {
      await window.Viewer.openFile(targetAbs);
      syncUi();
      scheduleDockSync();
    }
    return targetAbs;
  }

  async function writeNoteWithVideoSync(buildSnippet, { openInEditor = true, targetAbsOverride = '' } = {}) {
    const targetAbs = await ensureNotesFile({ openInEditor, targetAbsOverride, forInsert: !targetAbsOverride });
    if (!targetAbs) return { ok: false };
    const read = await readMarkdownTextForNote(targetAbs);
    if (!read.ok) return { ok: false };

    const desc = buildCurrentVideoDescriptor();
    const parsed = parseStudyYaml(read.content);
    const videos = parsed.videos.map((v) => ({ ...v }));
    let active = parsed.active || (videos[0]?.id || '');

    if (desc) {
      const key = videoMatchKey(desc);
      const existing = key ? videos.find((v) => videoMatchKey(v) === key) : null;
      if (existing) {
        if (desc.title) existing.title = desc.title;
        if (desc.courseDir) existing.courseDir = desc.courseDir;
        existing.lastTime = Math.max(0, Math.round(desc.lastTime || 0));
        active = existing.id;
      } else {
        const newId = nextVideoId(videos);
        videos.push({
          id: newId,
          title: desc.title,
          mode: desc.mode,
          ...(desc.mode === 'bilibili' ? { url: desc.url } : { path: desc.path }),
          courseDir: desc.courseDir || '',
          lastTime: Math.max(0, Math.round(desc.lastTime || 0)),
        });
        active = newId;
      }
    }

    const boundInfo = { activeId: active, videos, notePath: targetAbs };
    const snippet = typeof buildSnippet === 'function' ? String(buildSnippet(boundInfo) || '') : String(buildSnippet || '');
    const fmRes = desc
      ? updateMarkdownStudyFrontmatter(read.content, { active, videos })
      : { text: read.content, change: { from: 0, to: 0, insert: '' }, changed: false };

    let nextText = fmRes.text;
    let suffix = '';
    if (snippet) {
      const eol = nextText.includes('\r\n') ? '\r\n' : '\n';
      const normalizedSnippet = eol === '\r\n' ? snippet.replace(/\r?\n/g, '\r\n') : snippet;
      const sep = !nextText || nextText.endsWith('\n\n') || nextText.endsWith('\r\n\r\n')
        ? ''
        : (nextText.endsWith('\n') ? eol : eol + eol);
      suffix = sep + normalizedSnippet + eol;
      nextText = nextText + suffix;
    }

    if (fmRes.changed || suffix) {
      const written = await applyMarkdownEdit(targetAbs, {
        fmChange: fmRes.changed ? fmRes.change : null,
        appendText: suffix,
        nextText,
      });
      if (!written) return { ok: false };
    }

    const updated = parseStudyYaml(nextText);
    const activeTabPath = window.Viewer?.activeTab?.path;
    if (!activeTabPath || normPath(activeTabPath) === normPath(targetAbs) || normPath(boundNoteAbsPath) === normPath(targetAbs)) {
      applyBoundNoteState(targetAbs, updated.videos, updated.active);
      lastHandledFileKey = normPath(targetAbs);
      lastHandledStudySig = updated.studySig;
    }
    syncUi();
    renderPopovers();
    if (openInEditor && window.Viewer?.openFile && normPath(window.Viewer?.activeTab?.path) !== normPath(targetAbs)) {
      await window.Viewer.openFile(targetAbs);
      syncUi();
      scheduleDockSync();
    }
    return { ok: true, notePath: targetAbs, activeId: updated.active, videos: updated.videos, boundInfo };
  }

  async function appendMarkdownSnippet(snippet, { openInEditor = true } = {}) {
    const res = await writeNoteWithVideoSync(snippet, { openInEditor });
    return !!res?.ok;
  }

  async function addQuickNote(rawText, { inputEl = quickNoteInputEl } = {}) {
    const text = String(rawText ?? inputEl?.value ?? '').trim();
    if (!text) return { ok: false, error: '请输入速记内容' };
    const sec = Math.max(0, Math.floor(state.currentTime || 0));
    const label = formatTime(sec);
    let writtenLine = '';
    const res = await writeNoteWithVideoSync((boundInfo) => {
      writtenLine = `- ${formatSeekLink(sec, label, boundInfo)} ${text}`;
      return writtenLine;
    }, { openInEditor: false });
    if (!res.ok) return { ok: false, error: '写入笔记失败' };
    if (inputEl) inputEl.value = '';
    if (quickNoteInputEl && inputEl !== quickNoteInputEl) quickNoteInputEl.value = '';
    recordCurrentStudy({ touchTime: true });
    setStatus(`已速记 ${label} → ${toRelPath(res.notePath) || state.notesRelPath}`);
    notify();
    return { ok: true, seconds: sec, timeLabel: label, line: writtenLine, notePath: toRelPath(res.notePath) };
  }

  async function insertFrameIntoNotes() {
    const cap = await captureFrame({ save: true });
    if (!cap.ok) {
      MI.toast(cap.error, 'err');
      return cap;
    }
    const cue = state.cues[findActiveCueIndex(cap.seconds)];
    const cueLine = cue ? `> ${cue.text}\n` : '';
    const res = await writeNoteWithVideoSync((boundInfo) => {
      const noteDir = dirOfPath(boundInfo.notePath);
      const imgRef = (noteDir && cap.absPath)
        ? relativePathBetweenDirs(noteDir, cap.absPath)
        : (cap.relPath.startsWith(state.courseDir + '/') ? cap.relPath.slice(state.courseDir.length + 1) : cap.relPath);
      const mdImg = imgRef ? `![关键帧 ${cap.timeLabel}](${imgRef})\n` : '';
      return `### ${formatSeekLink(cap.seconds, cap.timeLabel, boundInfo)} 关键帧记录\n\n${mdImg}${cueLine}`;
    }, { openInEditor: window.App?.getTool?.() !== 'browser' });
    if (res.ok) {
      recordCurrentStudy({ touchTime: true });
      setStatus(`已将 ${cap.timeLabel} 截帧插入笔记`);
    }
    return { ...cap, inserted: !!res.ok };
  }

  async function insertQuoteIntoNotes(cue) {
    if (!cue) return false;
    const sec = Math.floor(cue.from);
    const label = formatTime(sec);
    const res = await writeNoteWithVideoSync(
      (boundInfo) => `- ${formatSeekLink(sec, label, boundInfo)} ${cue.text}`,
      { openInEditor: window.App?.getTool?.() !== 'browser' }
    );
    if (res.ok) {
      recordCurrentStudy({ touchTime: true });
      setStatus(`已插入 ${label} 字幕摘录`);
    }
    return !!res.ok;
  }

  async function openOrCreateArtifact(relPathOrKind) {
    const root = effectiveStudyRoot();
    if (!root) {
      const msg = state.libraryMode === 'library' ? '请先选择学习文件夹' : '请先打开项目目录';
      MI.toast(msg, 'err');
      return { ok: false, error: msg };
    }
    if (relPathOrKind === 'notes') {
      const abs = await ensureNotesFile({ openInEditor: true });
      return { ok: !!abs, path: toRelPath(abs), absPath: abs };
    }
    let rel = '';
    let abs = '';
    if (relPathOrKind === 'drawio') {
      rel = state.diagramRelPath;
    } else if (relPathOrKind === 'demo') {
      rel = state.demoRelPath;
    } else {
      const raw = String(relPathOrKind || '').trim();
      if (isAbsPath(raw)) {
        if (!isPathInsideDir(raw, root)) {
          return { ok: false, error: '路径必须位于当前学习库目录内' };
        }
        abs = raw;
        rel = normalizeRelDir(toRelPath(raw));
      } else {
        rel = raw.replace(/\\/g, '/').replace(/^\/+/, '');
      }
    }
    if (!rel || rel.split('/').includes('..')) {
      return { ok: false, error: '路径必须位于当前学习库目录内' };
    }
    if (!abs) abs = joinPath(root, rel);
    const dirRel = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    if (dirRel && window.myIDE?.fs?.mkdir) {
      await window.myIDE.fs.mkdir(joinPath(root, dirRel));
    }
    if (/\.(drawio|html|htm)$/i.test(rel) && window.myIDE?.fs?.readFile && window.myIDE?.fs?.writeFile) {
      let exists = false;
      try {
        const r = await window.myIDE.fs.readFile(abs, 'utf8');
        exists = !!(r && typeof r.content === 'string');
      } catch {}
      if (!exists) {
        const tpl = /\.drawio$/i.test(rel) ? STARTER_DRAWIO : STARTER_DEMO_HTML;
        await window.myIDE.fs.writeFile(abs, tpl, 'utf8');
      }
    }
    if (window.Viewer?.openFile) {
      await window.Viewer.openFile(abs);
      syncUi();
      if (state.mode === 'bilibili' && state.biliDock === 'mini') {
        scheduleDockSync();
      }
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
    if (state.withFrame && kind !== 'whisper' && kind !== 'outline') {
      const cap = await captureFrame({ save: false });
      if (cap?.ok && cap.dataUrl) imageDataUrl = cap.dataUrl;
    }

    const windowText = buildContextWindow(sec, 45);
    const studyRoot = effectiveStudyRoot();
    const boundNotePath = boundNoteAbsPath ? toRelPath(boundNoteAbsPath) : '';
    const notesPath = boundNotePath || state.notesRelPath;
    const drawioPath = state.diagramRelPath;
    const demoPath = state.demoRelPath;
    const outlinePath = state.outlineRelPath;
    const transcriptPath = state.transcriptRelPath;
    const notesAbsPath = boundNoteAbsPath || (studyRoot ? joinPath(studyRoot, state.notesRelPath) : '');
    const diagramAbsPath = studyRoot ? joinPath(studyRoot, drawioPath) : '';
    const demoAbsPath = studyRoot ? joinPath(studyRoot, demoPath) : '';
    const outlineAbsPath = studyRoot ? joinPath(studyRoot, outlinePath) : '';
    const transcriptAbsPath = studyRoot ? joinPath(studyRoot, transcriptPath) : '';
    const transcriptCacheAbsPath = studyRoot ? joinPath(studyRoot, '.study/transcript.json') : '';
    const fmtTarget = (rel, abs) => (abs && normPath(abs) !== normPath(rel) ? `\`${abs}\`（相对路径 \`${rel}\`）` : `\`${rel}\``);
    const sourceLabel = state.biliUrl || state.sourcePath || '当前视频';
    const isMultiBound = boundNoteVideos.length >= 2;
    const activeVidId = (boundNoteActiveId || boundNoteVideos[0]?.id || 'v1').toLowerCase();
    const seekHint = isMultiBound
      ? `\`[V1 mm:ss](#study-seek=v1@秒数)\`（请用对应视频编号前缀如 \`v1@\`、\`v2@\` 引用不同视频，当前活动视频请用 \`[${activeVidId.toUpperCase()} mm:ss](#study-seek=${activeVidId}@秒数)\`）`
      : '`[mm:ss](#study-seek=秒数)`';
    const curSeekAnchor = formatSeekLink(sec, label);

    const prompts = {
      explain: `请结合我当前学习视频「${state.title || sourceLabel}」在 ${curSeekAnchor} 附近的字幕${imageDataUrl ? '与附带的当前画面截图' : ''}，用通俗易懂的方式帮我讲透这一段的核心概念，并在引用视频位置时使用可点击时间戳格式 ${seekHint}。${studyRoot ? `（当前学习库根目录：\`${studyRoot}\`）` : ''}`,
      summary: `请总结当前学习视频「${state.title || sourceLabel}」的完整知识脉络，直接整理写入本课程笔记 ${fmtTarget(notesPath, notesAbsPath)}（包含分节要点、关键对比表与可点击时间戳 ${seekHint}）；如果字幕较长，可读取 ${fmtTarget(transcriptPath, transcriptAbsPath)} 或调用 \`study_transcript\` 工具分段查看。`,
      outline: `请基于当前学习视频「${state.title || sourceLabel}」的完整字幕（可调用 \`study_transcript\` 或读取 ${fmtTarget(transcriptPath, transcriptAbsPath)}），提炼 4–10 个带精确起止秒数的课程章节大纲，按标准 JSON 格式 \`{ "title": "${state.title || ''}", "generatedBy": "ai", "sections": [{ "from": 0, "to": 120, "title": "章节标题", "summary": "一句话要点", "keywords": ["关键词"] }] }\` 写入 ${fmtTarget(outlinePath, outlineAbsPath)}（写完后学习工作台会自动刷新大纲视图）。`,
      drawio: `请基于当前视频「${state.title || sourceLabel}」的核心原理与步骤，生成一个清晰、可编辑的标准 draw.io XML 图表文件并写入 ${fmtTarget(drawioPath, diagramAbsPath)}，写完后调用 \`study_open_artifact\`（或在回复中告知路径）以便我直接在画板中查看与二次编辑。`,
      html: `请围绕当前视频「${state.title || sourceLabel}」在 ${label} 讲解的核心原理，生成一个 100% 离线、单文件交互式原理演示页并保存为 ${fmtTarget(demoPath, demoAbsPath)}，写完后在编辑器预览打开。`,
      quiz: `基于当前视频「${state.title || sourceLabel}」在 ${label} 之前已经讲过的内容，出 1 道费曼追问自测题考考我（先只出题不给答案，等我回答后再点评并标注对应时间戳 ${seekHint}）。`,
      whisper: `请帮我把本地视频 \`${state.sourcePath || sourceLabel}\` 使用本机可用的语音转写工具（如 faster-whisper / whisper）提取带时间戳字幕，并按 \`{ "title": "${state.title || ''}", "cues": [{ "from": 0, "to": 5, "text": "..." }] }\` 格式写入 ${fmtTarget(transcriptPath, transcriptAbsPath)}（以及 ${fmtTarget('.study/transcript.json', transcriptCacheAbsPath)}），写完后我的学习工作台会自动加载同步字幕流。`,
    };

    const prompt = customPrompt || prompts[kind] || prompts.explain;
    const contextPayload = {
      libraryMode: state.libraryMode,
      studyRoot,
      studyMode: state.mode,
      title: state.title,
      source: sourceLabel,
      courseDir: state.courseDir,
      currentTime: sec,
      currentTimeLabel: label,
      duration: Math.round(state.duration || 0),
      notesPath,
      notesAbsPath,
      boundNotePath,
      boundNoteAbsPath: boundNoteAbsPath || '',
      activeVideoId: boundNoteActiveId || '',
      boundVideos: boundNoteVideos.map((v) => ({
        id: v.id,
        title: v.title,
        mode: v.mode,
        ...(v.mode === 'bilibili' ? { url: v.url } : { path: v.path }),
        courseDir: v.courseDir || '',
        lastTime: Math.round(v.lastTime || 0),
        active: v.id === boundNoteActiveId,
      })),
      diagramPath: drawioPath,
      diagramAbsPath,
      demoPath,
      demoAbsPath,
      outlinePath,
      outlineAbsPath,
      transcriptCachePath: transcriptPath,
      transcriptAbsPath,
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
      { label: '总结章节大纲到 outline.json', act: () => askAi('outline') },
      { label: `一键总结写入 ${state.notesRelPath}`, act: () => askAi('summary') },
      { label: `生成可编辑 ${state.diagramRelPath}`, act: () => askAi('drawio') },
      { label: `生成交互演示 ${state.demoRelPath}`, act: () => askAi('html') },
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

  function ensureCenterStageDom() {
    if (typeof document === 'undefined') return;
    const contentEl = document.getElementById('content');
    if (!contentEl) return;
    const tabbarEl = document.getElementById('tabbar');

    centerStageEl = document.getElementById('study-center-stage');
    if (!centerStageEl) {
      centerStageEl = document.createElement('section');
      centerStageEl.id = 'study-center-stage';
      centerStageEl.className = 'study-center-stage hidden';
      centerStageEl.setAttribute('aria-label', '中栏视频播放器');
      centerStageEl.tabIndex = -1;
      centerStageEl.innerHTML = `
        <div class="study-center-bar" id="study-center-bar">
          <span class="study-center-title" id="study-center-title">视频播放</span>
          <div class="study-center-acts">
            <button type="button" class="study-ic-btn" id="study-center-popout-btn" title="独立置顶窗口" aria-label="独立窗口">${SVG.popout}</button>
            <button type="button" class="study-ic-btn" id="study-center-exit-btn" title="缩回小窗 (Esc)" aria-label="缩回小窗">${SVG.shrink}</button>
          </div>
        </div>
        <div class="study-center-slot" id="study-center-slot" tabindex="-1"></div>
      `;
      if (tabbarEl && tabbarEl.parentElement === contentEl) {
        contentEl.insertBefore(centerStageEl, tabbarEl);
      } else {
        contentEl.prepend(centerStageEl);
      }
    }

    centerResizerEl = document.getElementById('study-center-resizer');
    if (!centerResizerEl) {
      centerResizerEl = document.createElement('div');
      centerResizerEl.id = 'study-center-resizer';
      centerResizerEl.className = 'study-center-resizer hidden';
      centerResizerEl.title = '拖动调整播放器高度（双击恢复默认）';
      if (tabbarEl && tabbarEl.parentElement === contentEl) {
        contentEl.insertBefore(centerResizerEl, tabbarEl);
      } else {
        centerStageEl.after(centerResizerEl);
      }
    }

    centerTitleEl = centerStageEl.querySelector('#study-center-title');
    centerPopoutBtn = centerStageEl.querySelector('#study-center-popout-btn');
    centerExitBtn = centerStageEl.querySelector('#study-center-exit-btn');
    centerSlotEl = centerStageEl.querySelector('#study-center-slot');

    if (centerHeightPx > 0) {
      applyCenterHeight(centerHeightPx, { persist: false });
    }

    if (centerStageEl.dataset.studyBound !== '1') {
      centerStageEl.dataset.studyBound = '1';
      centerPopoutBtn.onclick = () => { void setPopoutMode(true); };
      centerExitBtn.onclick = () => { void setCenterStageMode(false); };
      centerSlotEl.addEventListener('dblclick', (e) => {
        if (!e.target?.closest?.('button')) void setCenterStageMode(false);
      });
      centerStageEl.addEventListener('keydown', (e) => {
        if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          void setCenterStageMode(false);
          return;
        }
        if (isTextEditingTarget(e.target)) return;
        if (e.key === 'f' || e.key === 'F') {
          e.preventDefault();
          e.stopPropagation();
          void setCenterStageMode(false);
        } else if (e.key === ' ' || e.code === 'Space') {
          e.preventDefault();
          e.stopPropagation();
          void togglePlayPause();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          void seekRelative(-5);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          void seekRelative(5);
        } else if ((e.key === 'm' || e.key === 'M') && state.mode === 'local') {
          e.preventDefault();
          e.stopPropagation();
          toggleMute();
        }
      });

      centerResizerEl.addEventListener('dblclick', () => {
        applyCenterHeight(null, { persist: true });
        syncDockBounds();
      });
      centerResizerEl.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || !centerStageEl) return;
        e.preventDefault();
        document.body.classList.add('study-center-resizing');
        const overlay = document.createElement('div');
        overlay.className = 'study-center-drag-overlay';
        overlay.style.cssText = 'position:fixed;inset:0;z-index:99999;cursor:ns-resize;';
        document.body.appendChild(overlay);

        const applyDragY = (clientY) => {
          const stageRect = centerStageEl.getBoundingClientRect();
          const rawH = clientY - (stageRect?.top || 0);
          applyCenterHeight(rawH, { persist: false });
          syncDockBounds();
        };

        const onMove = (ev) => applyDragY(ev.clientY);
        const finish = () => {
          overlay.remove();
          document.body.classList.remove('study-center-resizing');
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', finish);
          window.removeEventListener('blur', finish);
          const curH = parseFloat(centerStageEl.style.height);
          if (Number.isFinite(curH) && curH > 0) {
            applyCenterHeight(curH, { persist: true });
          }
          syncDockBounds();
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', finish);
        window.addEventListener('blur', finish);
      });
    }
  }

  function renderPanelDom() {
    rootEl = document.getElementById('panel-study');
    if (!rootEl || rootEl.dataset.studyMounted === '1') return;
    rootEl.dataset.studyMounted = '1';
    rootEl.tabIndex = -1;
    rootEl.innerHTML = `
      <div class="study-head">
        <button type="button" class="study-course-btn" id="study-course-btn" title="切换课程或管理本笔记关联视频" aria-label="当前课程" aria-expanded="false" aria-haspopup="dialog">
          <span class="study-course-title" id="study-course-title">未打开课程</span>
          <span class="study-course-badge hidden" id="study-course-badge">1/2</span>
          ${SVG.chevronDown}
        </button>
        <button type="button" class="study-mini-btn study-open-btn" id="study-open-video-btn" title="打开本地视频、B 站链接或导入字幕" aria-expanded="false" aria-haspopup="dialog">
          ${SVG.plus}<span>打开视频</span>
        </button>
        <button type="button" class="study-ic-btn" id="study-settings-btn" title="设置（学习文件夹、课程文件、三栏布局）" aria-label="设置" aria-expanded="false" aria-haspopup="dialog">
          ${SVG.gear}
        </button>
      </div>

      <div class="study-library-guide hidden" id="study-library-guide" role="region" aria-label="选择独立学习文件夹引导">
        <span class="study-library-guide-txt">先选一个专属学习文件夹（不干扰代码项目）</span>
        <div class="study-library-guide-acts">
          <button type="button" class="study-mini-btn accent" id="study-guide-pick">${SVG.folder}<span>选择文件夹</span></button>
          <button type="button" class="study-mini-btn" id="study-guide-use-project">暂用当前项目</button>
        </div>
      </div>

      <div class="study-popover hidden" id="study-course-pop" role="dialog" aria-label="本笔记关联视频与最近学习课程">
        <div class="study-pop-head">
          <span>本笔记关联视频</span>
          <span class="study-pop-note-name" id="study-note-videos-note"></span>
        </div>
        <div class="study-pop-body">
          <div class="study-note-video-list" id="study-note-videos-list"></div>
          <div class="study-pop-row study-note-video-foot">
            <button type="button" class="study-mini-btn accent" id="study-note-bind-current">
              <span>+ 关联当前视频到本笔记</span>
            </button>
          </div>
          <div class="study-pop-sec-head">
            <span>最近学习课程</span>
            <span class="study-pop-hint">↑↓ · Enter · Esc</span>
          </div>
          <div class="study-recent-list" id="study-recent-list" role="listbox" aria-label="最近学习课程"></div>
        </div>
      </div>

      <div class="study-popover hidden" id="study-open-pop" role="dialog" aria-label="打开视频">
        <div class="study-pop-head">
          <span>打开视频</span>
          <span class="study-pop-hint">自动识别 B 站 / 本地路径</span>
        </div>
        <div class="study-pop-body">
          <div class="study-pop-row">
            <input type="text" class="study-url-input" id="study-open-input" spellcheck="false" autocomplete="off" placeholder="粘贴 B 站链接 / BV 号，或本地视频路径…" aria-label="B 站链接、BV 号或本地视频路径">
            <button type="button" class="study-mini-btn accent" id="study-open-go" title="打开 (Enter)">打开</button>
          </div>
          <div class="study-more-grid">
            <button type="button" class="study-mini-btn" id="study-open-local">${SVG.folder}<span>选择本地视频…</span></button>
            <button type="button" class="study-mini-btn" id="study-open-bili-sync">${SVG.sync}<span>同步当前 B 站页</span></button>
            <button type="button" class="study-mini-btn" id="study-open-sub">${SVG.subtitle}<span>导入字幕…</span></button>
            <button type="button" class="study-mini-btn" id="study-open-bili-browser">${SVG.browser}<span>在内置浏览器打开 B 站</span></button>
          </div>
        </div>
      </div>

      <div class="study-popover hidden" id="study-settings-pop" role="dialog" aria-label="设置">
        <div class="study-pop-head">
          <span>设置</span>
          <span>Esc 关闭</span>
        </div>
        <div class="study-pop-body">
          <div class="study-pop-section-title">学习文件夹</div>
          <div class="study-pop-path" id="study-lib-full-path">尚未选择学习文件夹</div>
          <div class="study-settings-acts">
            <button type="button" class="study-mini-btn accent" id="study-lib-pick" title="选择或更换独立学习文件夹">${SVG.folder}<span id="study-lib-pick-lbl">更换文件夹</span></button>
            <button type="button" class="study-mini-btn" id="study-lib-reveal" title="在系统文件夹中打开">${SVG.assets}<span>打开文件夹</span></button>
            <button type="button" class="study-mini-btn" id="study-lib-open-tree" title="在左侧工程树打开此学习库">${SVG.layout}<span>在左侧工程树打开</span></button>
          </div>
          <button type="button" class="study-switch-row" id="study-lib-follow-project" role="switch" aria-checked="false">
            <span class="study-switch-lbl">改为跟随当前代码项目（写入项目 <code>study/</code>）</span>
            <span class="study-switch-track" aria-hidden="true"><span class="study-switch-thumb"></span></span>
          </button>

          <div class="study-pop-sec-head">
            <span class="study-pop-section-title">课程文件</span>
            <span class="study-pop-course-tag" id="study-settings-course-dir"></span>
          </div>
          <div class="study-more-grid">
            <button type="button" class="study-mini-btn" id="study-course-reveal" title="在系统文件夹中打开当前课程目录">${SVG.folder}<span>打开当前课程文件夹</span></button>
            <button type="button" class="study-mini-btn" id="study-open-demo" title="打开或新建课程交互演示 demo.html">${SVG.spark}<span>打开/新建 demo.html</span></button>
          </div>

          <div class="study-pop-section-title">三栏布局</div>
          <div class="study-layout-grid">
            ${WORKBENCH_LAYOUT_META.map((item) => `<button type="button" class="study-layout-opt" data-layout-id="${item.id}" aria-pressed="false"><span>${item.label}</span></button>`).join('')}
          </div>
        </div>
      </div>

      <div class="study-popover hidden" id="study-more-pop" role="dialog" aria-label="更多操作与同步">
        <div class="study-pop-head">
          <span>同步与准备动作</span>
          <span>Esc 关闭</span>
        </div>
        <div class="study-pop-body">
          <div class="study-more-sec" id="study-more-bili-sec">
            <div class="study-more-grid">
              <button type="button" class="study-mini-btn" id="study-bili-sync" title="从内置浏览器同步播放进度">${SVG.sync}<span>同步当前页</span></button>
              <button type="button" class="study-mini-btn accent" id="study-bili-fetch-sub" title="提取当前视频 CC / AI 字幕">${SVG.subtitle}<span class="study-btn-lbl">提取 B 站字幕</span></button>
              <button type="button" class="study-mini-btn" id="study-bili-open-browser-menu" title="在中间主区打开 B 站原网页">${SVG.browser}<span>打开原网页</span></button>
              <button type="button" class="study-mini-btn" id="study-more-dock" title="切换小窗画面显示">${SVG.pipDock}<span class="study-btn-lbl">收起小窗画面</span></button>
            </div>
            <div class="study-pop-row">
              <select class="study-select hidden" id="study-bili-lang" aria-label="切换字幕语言" title="切换 B 站字幕语言"></select>
            </div>
          </div>
          <div class="study-more-sec hidden" id="study-more-local-sec">
            <div class="study-more-grid">
              <button type="button" class="study-mini-btn" id="study-more-local-video" title="打开本地视频">${SVG.folder}<span>打开本地视频</span></button>
              <button type="button" class="study-mini-btn" id="study-more-local-sub" title="导入本地字幕">${SVG.subtitle}<span>导入字幕</span></button>
              <button type="button" class="study-mini-btn" id="study-more-whisper" title="让 AI 调用 Whisper 转写">${SVG.spark}<span>AI 转写字幕</span></button>
            </div>
          </div>
          <div class="study-pop-section-title">章节大纲</div>
          <div class="study-more-grid">
            <button type="button" class="study-mini-btn" id="study-more-outline-ai">${SVG.spark}<span>AI 总结大纲</span></button>
            <button type="button" class="study-mini-btn" id="study-more-outline-quick">${SVG.assets}<span>快速分段</span></button>
          </div>
        </div>
      </div>

      <div class="study-stage">
        <div class="study-media-card">
          <div class="study-video-wrap" id="study-video-wrap">
            <video id="study-video" playsinline></video>
            <span class="study-local-status hidden" id="study-local-status">本地 · 小窗</span>
            <div class="study-video-corner hidden" id="study-video-corner">
              <button type="button" class="study-corner-btn" id="study-local-center-btn" title="中栏分屏放大 (F)" aria-label="中栏分屏放大">${SVG.expand}</button>
              <button type="button" class="study-corner-btn" id="study-local-popout-btn" title="独立置顶窗口" aria-label="独立置顶窗口">${SVG.popout}</button>
              <button type="button" class="study-corner-btn" id="study-local-dock-toggle" title="收起画面" aria-label="收起画面">${SVG.dockHide}</button>
            </div>
            <div class="study-video-empty" id="study-video-empty">
              ${SVG.video}
              <div>拖入视频或字幕文件到此处</div>
              <button type="button" class="study-mini-btn accent" id="study-empty-import">${SVG.folder}<span>选择本地视频</span></button>
            </div>
          </div>

          <div class="study-bili-card hidden" id="study-bili-card">
            <div class="study-bili-stage">
              <div class="study-bili-corner-bar">
                <span class="study-conn-dot" id="study-bili-dot" data-state="idle" aria-hidden="true"></span>
                <span class="study-bili-source-tag" id="study-bili-source-tag">B站 · 小窗</span>
                <div class="study-bili-corner-acts">
                  <button type="button" class="study-ic-btn" id="study-bili-center-btn" title="中栏分屏放大 (F)" aria-label="中栏分屏放大">${SVG.expand}</button>
                  <button type="button" class="study-ic-btn" id="study-bili-popout-btn" title="独立置顶窗口" aria-label="独立置顶窗口">${SVG.popout}</button>
                  <button type="button" class="study-ic-btn" id="study-bili-refresh-btn" title="刷新画面" aria-label="刷新画面">${SVG.sync}</button>
                  <button type="button" class="study-ic-btn" id="study-bili-dock-toggle" title="收起画面" aria-label="收起画面">${SVG.dockHide}</button>
                </div>
              </div>
              <div class="study-bili-mini-slot hidden" id="study-bili-mini-slot">
                <div class="study-bili-mini-hint" id="study-bili-mini-hint">
                  ${SVG.pipDock}
                  <span>B 站视频可停靠在此小窗，双击或按 F 中栏放大</span>
                </div>
              </div>
            </div>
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
                <button type="button" class="study-speed-btn" id="study-speed" title="切换倍速">1.0x</button>
                <span class="study-local-ctrls" id="study-local-ctrls">
                  <button type="button" class="study-ic-btn" id="study-mute" title="静音 (M)" aria-label="静音">${SVG.volOn}</button>
                  <input type="range" class="study-vol-slider" id="study-volume" min="0" max="1" step="0.05" value="1" aria-label="音量" title="音量">
                  <button type="button" class="study-ic-btn" id="study-pip" title="画中画 (P)" aria-label="画中画">${SVG.pip}</button>
                </span>
                <button type="button" class="study-ic-btn" id="study-snap" title="截帧插入课程笔记" aria-label="截帧">${SVG.camera}</button>
                <button type="button" class="study-ic-btn" id="study-more-btn" title="同步 / 提取字幕 / 语言 / 更多" aria-label="更多同步与准备动作" aria-expanded="false">${SVG.more}</button>
              </div>
            </div>
          </div>
        </div>

        <div class="study-quick-note">
          <span class="study-note-ts" id="study-note-ts" title="当前时间戳">00:00</span>
          <input type="text" class="study-quick-input" id="study-quick-note" spellcheck="false" autocomplete="off" placeholder="记一句想法，Enter 写入当前笔记…" aria-label="时间戳速记">
          <button type="button" class="study-ic-btn" id="study-quick-submit" title="写入速记 (Enter)" aria-label="写入速记">${SVG.enter}</button>
        </div>

        <div class="study-action-strip">
          <div class="study-ai-group">
            <button type="button" class="study-mini-btn accent" id="study-ask-seg" title="携带当前前后 45s 字幕与画面发给右侧 AI">${SVG.spark}<span>问这一段</span></button>
            <button type="button" class="study-mini-btn" id="study-ai-more" title="章节大纲 / 总结 / .drawio / 交互演示 / 费曼出题">AI 产出 ▾</button>
            <button type="button" class="study-ic-btn study-frame-toggle active" id="study-with-frame" aria-pressed="true" aria-label="提问附带当前画面" title="提问时自动附带当前画面（已开启，点击关闭）">${SVG.camera}</button>
          </div>
          <div class="study-assets-group">
            <button type="button" class="study-mini-btn" id="study-open-notes" title="打开或新建课程笔记">${SVG.note}<span>笔记</span></button>
            <button type="button" class="study-mini-btn" id="study-open-drawio" title="打开或新建知识图谱">${SVG.diagram}<span>图表</span></button>
            <button type="button" class="study-ic-btn" id="study-open-last-frame" title="尚无截帧记录" aria-label="打开最近截帧" disabled>${SVG.frame}<span class="study-ic-badge hidden" id="study-frame-count">0</span></button>
          </div>
        </div>
      </div>

      <div class="study-sub-section" id="study-sub-section">
        <div class="study-sub-head">
          <div class="study-seg" role="tablist" aria-label="字幕与章节大纲">
            <button type="button" class="study-sub-tab active" data-sub-view="cues" role="tab" aria-pressed="true">字幕 <span class="study-sub-tab-cnt" id="study-sub-cues-count">0</span></button>
            <button type="button" class="study-sub-tab" data-sub-view="outline" role="tab" aria-pressed="false">大纲 <span class="study-sub-tab-cnt" id="study-sub-outline-count">0</span></button>
          </div>
          <span class="study-sub-search-wrap">
            ${SVG.search}
            <input type="text" class="study-sub-search" id="study-sub-search" placeholder="搜索字幕…" aria-label="搜索字幕或大纲" spellcheck="false" autocomplete="off">
            <button type="button" class="study-sub-clear hidden" id="study-sub-clear" title="清空搜索 (Esc)" aria-label="清空搜索">${SVG.clear}</button>
          </span>
          <button type="button" class="study-ic-btn hidden" id="study-outline-refresh" title="刷新大纲（重新读取 outline.json）" aria-label="刷新大纲">${SVG.sync}</button>
        </div>
        <div class="study-sub-list" id="study-sub-list"></div>
        <button type="button" class="study-follow-pill hidden" id="study-follow-back" title="滚动回当前播放字幕句并恢复自动跟随">
          ${SVG.follow}<span>回到当前句</span>
        </button>
      </div>

      <div class="study-status-bar">
        <span id="study-status">就绪</span>
        <button type="button" class="study-status-meta study-status-lib-btn" id="study-status-course" aria-expanded="false" aria-haspopup="dialog">
          ${SVG.folder}<span class="study-status-lib-lbl" id="study-status-course-lbl"></span>
        </button>
      </div>
    `;

    ensureCenterStageDom();

    videoEl = rootEl.querySelector('#study-video');
    courseBtn = rootEl.querySelector('#study-course-btn');
    courseTitleEl = rootEl.querySelector('#study-course-title');
    courseBadgeEl = rootEl.querySelector('#study-course-badge');
    coursePopEl = rootEl.querySelector('#study-course-pop');
    openVideoBtn = rootEl.querySelector('#study-open-video-btn');
    openPopEl = rootEl.querySelector('#study-open-pop');
    openInputEl = rootEl.querySelector('#study-open-input');
    settingsBtn = rootEl.querySelector('#study-settings-btn');
    settingsPopEl = rootEl.querySelector('#study-settings-pop');
    settingsCourseDirEl = rootEl.querySelector('#study-settings-course-dir');
    courseRevealBtn = rootEl.querySelector('#study-course-reveal');
    openDemoBtn = rootEl.querySelector('#study-open-demo');
    noteVideosNoteEl = rootEl.querySelector('#study-note-videos-note');
    noteVideosListEl = rootEl.querySelector('#study-note-videos-list');
    noteBindCurrentBtn = rootEl.querySelector('#study-note-bind-current');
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
    subCuesCountEl = rootEl.querySelector('#study-sub-cues-count');
    subOutlineCountEl = rootEl.querySelector('#study-sub-outline-count');
    subSearchEl = rootEl.querySelector('#study-sub-search');
    subClearEl = rootEl.querySelector('#study-sub-clear');
    outlineRefreshBtn = rootEl.querySelector('#study-outline-refresh');
    followPillEl = rootEl.querySelector('#study-follow-back');
    statusEl = rootEl.querySelector('#study-status');
    statusCourseEl = rootEl.querySelector('#study-status-course');
    statusCourseLblEl = rootEl.querySelector('#study-status-course-lbl');
    libraryGuideEl = rootEl.querySelector('#study-library-guide');
    libraryGuidePickBtn = rootEl.querySelector('#study-guide-pick');
    libraryGuideUseProjBtn = rootEl.querySelector('#study-guide-use-project');
    libraryFullPathEl = rootEl.querySelector('#study-lib-full-path');
    libraryFollowSwitchBtn = rootEl.querySelector('#study-lib-follow-project');
    libraryPickBtn = rootEl.querySelector('#study-lib-pick');
    libraryPickLblEl = rootEl.querySelector('#study-lib-pick-lbl');
    libraryRevealBtn = rootEl.querySelector('#study-lib-reveal');
    libraryOpenTreeBtn = rootEl.querySelector('#study-lib-open-tree');
    biliMiniSlotEl = rootEl.querySelector('#study-bili-mini-slot');
    biliMiniHintEl = rootEl.querySelector('#study-bili-mini-hint');
    biliConnDotEl = rootEl.querySelector('#study-bili-dot');
    biliSourceTagEl = rootEl.querySelector('#study-bili-source-tag');
    biliDockToggleBtn = rootEl.querySelector('#study-bili-dock-toggle');
    biliCenterBtn = rootEl.querySelector('#study-bili-center-btn');
    biliPopoutBtn = rootEl.querySelector('#study-bili-popout-btn');
    biliRefreshBtn = rootEl.querySelector('#study-bili-refresh-btn');
    biliLangSelectEl = rootEl.querySelector('#study-bili-lang');
    emptyVideoEl = rootEl.querySelector('#study-video-empty');
    videoWrapEl = rootEl.querySelector('#study-video-wrap');
    videoCornerEl = rootEl.querySelector('#study-video-corner');
    localStatusEl = rootEl.querySelector('#study-local-status');
    localCenterBtn = rootEl.querySelector('#study-local-center-btn');
    localPopoutBtn = rootEl.querySelector('#study-local-popout-btn');
    localDockToggleBtn = rootEl.querySelector('#study-local-dock-toggle');
    biliCardEl = rootEl.querySelector('#study-bili-card');
    withFrameBtn = rootEl.querySelector('#study-with-frame');
    quickNoteTsEl = rootEl.querySelector('#study-note-ts');
    quickNoteInputEl = rootEl.querySelector('#study-quick-note');
    frameCountEl = rootEl.querySelector('#study-frame-count');
    openLastFrameBtn = rootEl.querySelector('#study-open-last-frame');
    recentListEl = rootEl.querySelector('#study-recent-list');
    moreBtn = rootEl.querySelector('#study-more-btn');
    morePopEl = rootEl.querySelector('#study-more-pop');
    moreBiliSecEl = rootEl.querySelector('#study-more-bili-sec');
    moreLocalSecEl = rootEl.querySelector('#study-more-local-sec');
    moreFetchSubBtn = rootEl.querySelector('#study-bili-fetch-sub');
    moreDockBtn = rootEl.querySelector('#study-more-dock');

    rootEl.querySelectorAll('.study-sub-tab').forEach((btn) => {
      btn.onclick = () => setSubView(btn.dataset.subView);
    });

    rootEl.querySelector('#study-empty-import').onclick = () => { void importLocalVideo(); };
    rootEl.querySelector('#study-open-notes').onclick = () => { void openOrCreateArtifact('notes'); };
    rootEl.querySelector('#study-open-drawio').onclick = () => { void openOrCreateArtifact('drawio'); };
    openLastFrameBtn.onclick = () => {
      if (state.lastFrameRelPath) void openOrCreateArtifact(state.lastFrameRelPath);
    };

    courseBtn.onclick = (e) => { e.stopPropagation(); openPopover('course'); };
    openVideoBtn.onclick = (e) => { e.stopPropagation(); openPopover('open'); };
    settingsBtn.onclick = (e) => { e.stopPropagation(); openPopover('settings', { anchor: 'top' }); };
    moreBtn.onclick = (e) => { e.stopPropagation(); openPopover('more'); };
    noteBindCurrentBtn.onclick = () => { void bindCurrentVideoToNote(); };

    const submitOpenInput = () => { void openVideoInput(openInputEl?.value || ''); };
    rootEl.querySelector('#study-open-go').onclick = submitOpenInput;
    openInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        submitOpenInput();
      }
    });
    rootEl.querySelector('#study-open-local').onclick = () => { closePopover(); void importLocalVideo(); };
    rootEl.querySelector('#study-open-bili-sync').onclick = () => { closePopover(); void syncFromBilibili(); };
    rootEl.querySelector('#study-open-sub').onclick = () => { closePopover(); void importSubtitleFile(); };
    rootEl.querySelector('#study-open-bili-browser').onclick = () => { closePopover(); openBuiltinBrowser(); };

    if (libraryGuidePickBtn) libraryGuidePickBtn.onclick = () => { void chooseLibraryFolder(); };
    if (libraryGuideUseProjBtn) libraryGuideUseProjBtn.onclick = () => { void setLibraryMode('project'); };
    if (statusCourseEl) {
      statusCourseEl.onclick = (e) => { e.stopPropagation(); openPopover('settings', { anchor: 'bottom' }); };
    }
    if (libraryPickBtn) libraryPickBtn.onclick = () => { void chooseLibraryFolder(); };
    if (libraryRevealBtn) {
      libraryRevealBtn.onclick = () => {
        const root = effectiveStudyRoot();
        if (root) window.myIDE?.shell?.showInFolder?.(root);
      };
    }
    if (libraryOpenTreeBtn) {
      libraryOpenTreeBtn.onclick = () => {
        const target = state.libraryRoot;
        if (!target) return;
        closePopover();
        void window.App?.openProject?.(target);
      };
    }
    if (libraryFollowSwitchBtn) {
      libraryFollowSwitchBtn.onclick = () => {
        void setLibraryMode(state.libraryMode === 'project' ? 'library' : 'project');
      };
    }
    if (courseRevealBtn) {
      courseRevealBtn.onclick = () => {
        const root = effectiveStudyRoot();
        if (root) window.myIDE?.shell?.showInFolder?.(joinPath(root, state.courseDir));
      };
    }
    if (openDemoBtn) {
      openDemoBtn.onclick = () => {
        closePopover();
        void openOrCreateArtifact('demo');
      };
    }

    settingsPopEl.querySelectorAll('[data-layout-id]').forEach((btn) => {
      btn.onclick = () => {
        window.App?.setWorkbenchLayout?.(btn.dataset.layoutId);
        renderPopovers();
        scheduleDockSync();
      };
    });

    rootEl.querySelector('#study-bili-sync').onclick = () => { closePopover(); void syncFromBilibili(); };
    moreFetchSubBtn.onclick = () => { closePopover(); void fetchBilibiliSubtitles(); };
    rootEl.querySelector('#study-bili-open-browser-menu').onclick = () => {
      closePopover();
      if (isBrowserMainActive()) dockBackToCorner();
      else openBuiltinBrowser();
    };
    moreDockBtn.onclick = () => {
      closePopover();
      setBiliDock(state.biliDock === 'mini' ? 'hidden' : 'mini');
    };
    rootEl.querySelector('#study-more-local-video').onclick = () => { closePopover(); void importLocalVideo(); };
    rootEl.querySelector('#study-more-local-sub').onclick = () => { closePopover(); void importSubtitleFile(); };
    rootEl.querySelector('#study-more-whisper').onclick = () => { closePopover(); void askAi('whisper'); };
    rootEl.querySelector('#study-more-outline-ai').onclick = () => { closePopover(); void askAi('outline'); };
    rootEl.querySelector('#study-more-outline-quick').onclick = () => { closePopover(); void generateQuickOutline(); };

    biliDockToggleBtn.onclick = () => {
      if (popoutMode) { void setPopoutMode(false, { reason: 'dock' }); return; }
      setBiliDock(state.biliDock === 'mini' ? 'hidden' : 'mini');
    };
    biliCenterBtn.onclick = () => { void toggleCenterStageMode(); };
    biliPopoutBtn.onclick = () => { void togglePopoutMode(); };
    localCenterBtn.onclick = () => { void toggleCenterStageMode(); };
    localPopoutBtn.onclick = () => { void togglePopoutMode(); };
    localDockToggleBtn.onclick = () => {
      if (popoutMode) { void setPopoutMode(false, { reason: 'dock' }); return; }
      setLocalCollapsed(!localCollapsed);
    };
    biliRefreshBtn.onclick = () => { void refreshMiniDockView(); };
    biliLangSelectEl.onchange = () => {
      const lang = biliLangSelectEl.value;
      if (lang) void fetchBilibiliSubtitles(state.biliUrl, lang);
    };
    outlineRefreshBtn.onclick = () => { void refreshOutlineNow({ silent: false }); };

    videoWrapEl.addEventListener('dblclick', (e) => {
      if (!e.target?.closest?.('button') && state.sourcePath) void toggleCenterStageMode();
    });
    biliMiniSlotEl.addEventListener('dblclick', (e) => {
      if (!e.target?.closest?.('button')) void toggleCenterStageMode();
    });

    rootEl.querySelector('#study-snap').onclick = () => { void insertFrameIntoNotes(); };
    rootEl.querySelector('#study-ask-seg').onclick = () => { void askAi('explain'); };
    rootEl.querySelector('#study-ai-more').onclick = (e) => {
      e.stopPropagation();
      openMoreAiMenu(e.currentTarget);
    };
    withFrameBtn.onclick = () => {
      state.withFrame = !state.withFrame;
      syncUi();
      saveLocalMeta();
      notify();
    };

    rootEl.querySelector('#study-back-5').onclick = () => { void seekRelative(-5); };
    rootEl.querySelector('#study-fwd-5').onclick = () => { void seekRelative(5); };
    playBtn.onclick = () => { void togglePlayPause(); };
    speedBtn.onclick = () => {
      const idx = (SPEEDS.indexOf(state.speed) + 1) % SPEEDS.length;
      void setPlaybackRate(SPEEDS[idx]);
    };
    muteBtn.onclick = () => { toggleMute(); };
    volumeSliderEl.addEventListener('input', () => setVolume(volumeSliderEl.value));
    pipBtn.onclick = () => { void togglePip(); };

    timelineEl.addEventListener('input', () => {
      void seek(Number(timelineEl.value) || 0);
    });

    quickNoteInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing && !e.shiftKey) {
        e.preventDefault();
        void addQuickNote(quickNoteInputEl.value, { inputEl: quickNoteInputEl });
      }
    });
    rootEl.querySelector('#study-quick-submit').onclick = () => {
      void addQuickNote(quickNoteInputEl.value, { inputEl: quickNoteInputEl });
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

    const clearProgrammatic = () => {
      programmaticScrollUntil = 0;
      programmaticTargetTop = null;
    };
    subListEl.addEventListener('wheel', (e) => {
      clearProgrammatic();
      if (state.subView === 'cues' && e.deltaY < 0 && state.cues.length && autoFollow) pauseAutoFollow();
    }, { passive: true });
    subListEl.addEventListener('touchstart', clearProgrammatic, { passive: true });
    subListEl.addEventListener('pointerdown', clearProgrammatic, { passive: true });
    subListEl.addEventListener('scroll', () => {
      const curTop = subListEl.scrollTop || 0;
      const prevTop = lastScrollTop;
      lastScrollTop = curTop;
      if (subSectionEl) subSectionEl.classList.toggle('is-scrolled', curTop > 4);
      if (state.subView !== 'cues' || !state.cues.length) return;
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

    rootEl.addEventListener('keydown', (e) => {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (activePopover) {
        if (e.key === 'Escape') {
          e.preventDefault();
          closePopover();
          return;
        }
        if (activePopover === 'course' && recentStudies.length) {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            recentSelectedIdx = (recentSelectedIdx + 1) % recentStudies.length;
            renderPopovers();
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            recentSelectedIdx = (recentSelectedIdx - 1 + recentStudies.length) % recentStudies.length;
            renderPopovers();
            return;
          }
          if (e.key === 'Enter' && recentSelectedIdx >= 0 && recentStudies[recentSelectedIdx]) {
            e.preventDefault();
            void restoreRecentStudy(recentStudies[recentSelectedIdx].id);
            return;
          }
        }
      }
      if (centerStageMode && e.key === 'Escape' && isFocusInVideoArea(e.target)) {
        e.preventDefault();
        e.stopPropagation();
        void setCenterStageMode(false);
        return;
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
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        void toggleCenterStageMode();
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

    attachDockObservers();
  }

  function syncBiliPolling({ skipImmediate = false } = {}) {
    clearInterval(biliPollTimer);
    biliPollTimer = null;
    if ((visible || centerStageMode || popoutMode) && state.mode === 'bilibili') {
      if (!skipImmediate) void syncFromBilibili({ silent: true });
      biliPollTimer = setInterval(() => {
        if ((visible || centerStageMode || popoutMode) && state.mode === 'bilibili') {
          void syncFromBilibili({ silent: true });
        }
      }, 1500);
    }
  }

  function syncVisible(isVisible) {
    visible = !!isVisible;
    if (!visible) {
      if (activePopover) closePopover();
      if (!centerStageMode && !popoutMode) {
        void hideDockNow();
      }
    } else {
      syncUi();
      scheduleDockSync();
    }
    syncBiliPolling();
  }

  function getState() {
    const activeIdx = findActiveCueIndex(state.currentTime);
    const activeCue = activeIdx >= 0 ? state.cues[activeIdx] : null;
    const studyRoot = effectiveStudyRoot();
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
      biliDock: state.biliDock,
      biliDockMounted,
      centerStageMode,
      centerHeightPx,
      popoutMode,
      popoutPinned,
      localCollapsed,
      withFrame: !!state.withFrame,
      activePopover,
      subView: state.subView,
      outlineCount: state.outline.length,
      outlineSource: state.outlineSource,
      autoFollow,
      biliPolling: !!biliPollTimer,
      filter: state.filter,
      activeCue: activeCue ? { from: activeCue.from, to: activeCue.to, time: formatTime(activeCue.from), text: activeCue.text } : null,
      libraryMode: state.libraryMode,
      libraryRoot: state.libraryRoot,
      studyRoot,
      effectiveStudyRoot: studyRoot,
      needsLibrarySetup: state.libraryMode === 'library' && !state.libraryRoot,
      studyBaseDir: state.studyBaseDir,
      courseDir: state.courseDir,
      notesRelPath: state.notesRelPath,
      notesAbsPath: boundNoteAbsPath || (studyRoot ? joinPath(studyRoot, state.notesRelPath) : ''),
      diagramRelPath: state.diagramRelPath,
      diagramAbsPath: studyRoot ? joinPath(studyRoot, state.diagramRelPath) : '',
      demoRelPath: state.demoRelPath,
      demoAbsPath: studyRoot ? joinPath(studyRoot, state.demoRelPath) : '',
      outlineRelPath: state.outlineRelPath,
      outlineAbsPath: studyRoot ? joinPath(studyRoot, state.outlineRelPath) : '',
      framesDirRelPath: state.framesDirRelPath,
      transcriptCachePath: '.study/transcript.json',
      transcriptRelPath: state.transcriptRelPath,
      transcriptAbsPath: studyRoot ? joinPath(studyRoot, state.transcriptRelPath) : '',
      lastFrameRelPath: state.lastFrameRelPath,
      frameCount: state.frameCount,
      boundNotePath: boundNoteAbsPath ? toRelPath(boundNoteAbsPath) : '',
      boundActiveVideoId: boundNoteActiveId || '',
      boundVideos: boundNoteVideos.map((v) => ({ ...v })),
      workbenchLayout: window.App?.getWorkbenchLayout?.() || document.body.dataset.workbenchLayout || 'default',
      projectRoot: projectRoot(),
    };
  }

  function init() {
    if (initialized) return;
    initialized = true;
    loadAudioPrefs();
    loadLibraryPrefs();
    renderPanelDom();
    syncCoursePaths();
    syncUi();
    renderTranscript();
    void loadStudyRootFiles();

    document.addEventListener('click', (e) => {
      if (activePopover) {
        const insidePop = coursePopEl?.contains(e.target) || openPopEl?.contains(e.target) || settingsPopEl?.contains(e.target) || morePopEl?.contains(e.target);
        const insideTrigger = courseBtn?.contains(e.target) || openVideoBtn?.contains(e.target) || settingsBtn?.contains(e.target) || moreBtn?.contains(e.target) || statusCourseEl?.contains(e.target);
        if (!insidePop && !insideTrigger) closePopover();
      }
      const a = e.target?.closest?.('a[href]');
      if (!a) return;
      const href = a.getAttribute('href') || '';
      if (!/^(?:#study-seek=|study:\/\/seek\/)/i.test(href.trim())) return;
      const parsed = parseSeekTarget(href);
      if (!parsed) return;
      e.preventDefault();
      e.stopPropagation();
      void seekFromLink(parsed);
    }, true);

    document.addEventListener('keydown', (e) => {
      if (!centerStageMode || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key !== 'Escape') return;
      const modalOpen = !!(window.Modal?.stack?.length || document.querySelector('#modal-mask:not(.hidden), #ctx-menu:not(.hidden), dialog[open]'));
      if (modalOpen) return;
      const activeTarget = typeof document !== 'undefined' ? document.activeElement : null;
      if (!isFocusInVideoArea(e.target) && !isFocusInVideoArea(activeTarget)) return;
      e.preventDefault();
      e.stopPropagation();
      void setCenterStageMode(false);
    }, true);

    try {
      window.myIDE?.fs?.onChanged?.((info) => {
        scheduleFsReload(info);
      });
    } catch {}

    try {
      window.myIDE?.study?.onFsChanged?.((info) => {
        scheduleFsReload(info);
      });
    } catch {}

    try {
      window.myIDE?.study?.onBiliDockKey?.((key) => {
        if (key === 'escape' && centerStageMode) void setCenterStageMode(false);
      });
    } catch {}

    try {
      window.myIDE?.study?.onPopoutState?.(handlePopoutState);
      window.myIDE?.study?.onPopoutClosed?.(handlePopoutClosed);
    } catch {}

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('unload', () => {
        clearInterval(biliPollTimer);
        biliPollTimer = null;
        clearTimeout(fsChangeTimer);
        fsChangeTimer = null;
      });
    }
  }

  return {
    init,
    syncVisible,
    syncDock: syncDockNow,
    syncDockBounds,
    refreshMiniDockView,
    refreshOutline: () => refreshOutlineNow({ silent: false }),
    setMode,
    setBiliDock,
    setLocalCollapsed,
    setCenterStageMode,
    toggleCenterStageMode,
    setPopoutMode,
    togglePopoutMode,
    setPopoutPinned,
    setSubView,
    setStudyBaseDir,
    effectiveStudyRoot,
    setLibraryMode,
    setLibraryRoot,
    chooseLibraryFolder,
    onProjectChange,
    onActiveFileChange,
    parseStudyFrontmatter: parseStudyYaml,
    updateStudyFrontmatter: updateMarkdownStudyFrontmatter,
    bindCurrentVideoToNote,
    unbindVideoFromNote,
    switchBoundVideo,
    parseSeekTarget,
    formatSeekLink,
    importLocalVideo,
    importSubtitleFile,
    parseSubtitleText,
    parseOutlineJson,
    buildQuickOutlineFromCues,
    generateQuickOutline,
    insertOutlineIntoNotes,
    syncFromBilibili,
    fetchBilibiliSubtitles,
    openBilibiliUrl,
    openVideoInput,
    openBuiltinBrowser,
    dockBackToCorner,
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
