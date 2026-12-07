// pet.js —— 桌面玩宠 A+B+C 系统（多状态图片/GIF 角色包 / 独立气泡 / 自由拖拽贴边 / IDE 状态联动 / 番茄钟）
const Pet = (() => {
  const LS = {
    role: 'myide-pet',
    on: 'myide-pet-on',
    pos: 'myide-pet-pos',
    size: 'myide-pet-size',
    opacity: 'myide-pet-opacity',
    motion: 'myide-pet-motion',
    linkAi: 'myide-pet-link-ai',
    linkErr: 'myide-pet-link-err',
    linkGit: 'myide-pet-link-git',
    autoSleep: 'myide-pet-auto-sleep',
    customImg: 'myide-pet-custom-img',
    customPack: 'myide-pet-custom-pack',
  };

  function lsGet(key, fallback = '') {
    try {
      const v = localStorage.getItem(key);
      return v == null ? fallback : v;
    } catch {
      return fallback;
    }
  }
  function lsSet(key, val) {
    try { localStorage.setItem(key, String(val)); } catch {}
  }
  function lsDel(key) {
    try { localStorage.removeItem(key); } catch {}
  }

  // ---------- 1. 7 槽位定义与文件名自动归槽 ----------
  const SLOT_DEFS = [
    { key: 'idle', label: '待机 idle', desc: '必填 · 默认常驻', required: true },
    { key: 'happy', label: '开心 happy', desc: '点击 / 摸头 / 完成', required: false },
    { key: 'think', label: '思考 think', desc: 'AI 思考 / 生成中', required: false },
    { key: 'approval', label: '审批 approval', desc: '等待人工确认', required: false },
    { key: 'error', label: '报错 error', desc: '系统出错 / 委屈', required: false },
    { key: 'sleep', label: '打盹 sleep', desc: '空闲自动休眠', required: false },
    { key: 'blink', label: '眨眼 blink', desc: '可选 · 待机自然眨眼', required: false },
  ];
  const VALID_SLOT_KEYS = new Set(SLOT_DEFS.map((s) => s.key));
  const PREVIEW_MOODS = ['idle', 'happy', 'think', 'approval', 'error', 'sleep'];

  function matchSlotFromName(filename) {
    const n = String(filename || '').toLowerCase();
    if (/blink|眨眼/.test(n)) return 'blink';
    if (/happy|smile|joy|laugh|开心|笑|摸/.test(n)) return 'happy';
    if (/think|work|busy|思|想/.test(n)) return 'think';
    if (/wait|alert|approv|warn|等|审|提醒/.test(n)) return 'approval';
    if (/err|fail|sad|cry|panic|错|哭|慌/.test(n)) return 'error';
    if (/sleep|zzz|nap|睡|困/.test(n)) return 'sleep';
    if (/idle|default|normal|待机|默认/.test(n)) return 'idle';
    return null;
  }

  // ---------- 2. 极简 Calm UI 线性幽灵（仅保留 1 套分层 SVG）----------
  const S = 'stroke="#4a2c24" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"';

  function faceExprLayers({ eyeY = 64, mouthY = 78, blushY = 73 } = {}) {
    return `
      <g opacity="0.82">
        <ellipse cx="38" cy="${blushY}" rx="7.5" ry="4.2" fill="#ff9eb5"/>
        <ellipse cx="90" cy="${blushY}" rx="7.5" ry="4.2" fill="#ff9eb5"/>
      </g>
      <g class="expr expr-idle">
        <g class="eye-open">
          <ellipse cx="47" cy="${eyeY}" rx="5.8" ry="7" fill="#3c4b5c"/>
          <ellipse cx="81" cy="${eyeY}" rx="5.8" ry="7" fill="#3c4b5c"/>
          <circle cx="45" cy="${eyeY - 2.4}" r="2.2" fill="#fff"/>
          <circle cx="79" cy="${eyeY - 2.4}" r="2.2" fill="#fff"/>
        </g>
        <path d="M58 ${mouthY} Q64 ${mouthY + 5} 70 ${mouthY}" fill="none" stroke="#3c4b5c" stroke-width="2.6" stroke-linecap="round"/>
      </g>
      <g class="expr expr-happy">
        <path d="M40 ${eyeY + 1} Q47 ${eyeY - 7} 54 ${eyeY + 1}" fill="none" stroke="#3c4b5c" stroke-width="3.2" stroke-linecap="round"/>
        <path d="M74 ${eyeY + 1} Q81 ${eyeY - 7} 88 ${eyeY + 1}" fill="none" stroke="#3c4b5c" stroke-width="3.2" stroke-linecap="round"/>
        <path d="M57 ${mouthY - 1} Q64 ${mouthY + 9} 71 ${mouthY - 1} Z" fill="#e96a78" stroke="#3c4b5c" stroke-width="2.4" stroke-linejoin="round"/>
      </g>
      <g class="expr expr-think">
        <ellipse cx="47" cy="${eyeY + 1}" rx="5.5" ry="5" fill="#3c4b5c"/>
        <ellipse cx="81" cy="${eyeY + 1}" rx="5.5" ry="5" fill="#3c4b5c"/>
        <path d="M39 ${eyeY - 5} L55 ${eyeY - 4}" stroke="#3c4b5c" stroke-width="2.8" stroke-linecap="round"/>
        <path d="M73 ${eyeY - 4} L89 ${eyeY - 5}" stroke="#3c4b5c" stroke-width="2.8" stroke-linecap="round"/>
        <circle cx="49" cy="${eyeY - 1}" r="1.8" fill="#fff"/>
        <circle cx="83" cy="${eyeY - 1}" r="1.8" fill="#fff"/>
        <path d="M60 ${mouthY + 2} Q64 ${mouthY} 68 ${mouthY + 2}" fill="none" stroke="#3c4b5c" stroke-width="2.4" stroke-linecap="round"/>
      </g>
      <g class="expr expr-approval">
        <ellipse cx="47" cy="${eyeY - 1}" rx="6.4" ry="7.8" fill="#3c4b5c"/>
        <ellipse cx="81" cy="${eyeY - 1}" rx="6.4" ry="7.8" fill="#3c4b5c"/>
        <circle cx="44.8" cy="${eyeY - 3.6}" r="2.5" fill="#fff"/>
        <circle cx="78.8" cy="${eyeY - 3.6}" r="2.5" fill="#fff"/>
        <ellipse cx="64" cy="${mouthY + 2}" rx="4.2" ry="4.8" fill="#e96a78" stroke="#3c4b5c" stroke-width="2.4"/>
      </g>
      <g class="expr expr-error">
        <path d="M41 ${eyeY - 5} L52 ${eyeY} L41 ${eyeY + 5}" fill="none" stroke="#3c4b5c" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M87 ${eyeY - 5} L76 ${eyeY} L87 ${eyeY + 5}" fill="none" stroke="#3c4b5c" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M56 ${mouthY + 3} Q60 ${mouthY - 1} 64 ${mouthY + 3} Q68 ${mouthY + 7} 72 ${mouthY + 3}" fill="none" stroke="#3c4b5c" stroke-width="2.4" stroke-linecap="round"/>
      </g>
      <g class="expr expr-sleep">
        <path d="M40 ${eyeY + 1} Q47 ${eyeY + 5.5} 54 ${eyeY + 1}" fill="none" stroke="#3c4b5c" stroke-width="2.8" stroke-linecap="round"/>
        <path d="M74 ${eyeY + 1} Q81 ${eyeY + 5.5} 88 ${eyeY + 1}" fill="none" stroke="#3c4b5c" stroke-width="2.8" stroke-linecap="round"/>
        <circle cx="64" cy="${mouthY + 2}" r="2.4" fill="#e96a78" stroke="#3c4b5c" stroke-width="2"/>
      </g>
    `;
  }

  const GHOST_SVG = `
  <svg class="pet-svg" viewBox="0 0 128 128" aria-hidden="true">
    <path d="M25 60 C25 27 103 27 103 60" fill="none" stroke="#4a5d73" stroke-width="6.5" stroke-linecap="round"/>
    <path d="M28 66 C28 36 44 26 64 26 C84 26 100 36 100 66 L100 107 C94 114 86 104 80 110 C74 116 68 106 64 110 C60 106 54 116 48 110 C42 104 34 114 28 107 Z" fill="#e6f4ff" ${S}/>
    <path d="M39 48 C44 37 54 34 62 34" fill="none" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round"/>
    <rect x="19" y="53" width="12" height="24" rx="6" fill="#6ea8fe" ${S}/>
    <rect x="97" y="53" width="12" height="24" rx="6" fill="#6ea8fe" ${S}/>
    ${faceExprLayers({ eyeY: 64, mouthY: 78, blushY: 73 })}
    <path d="M52 93 L58 97 L52 101 M62 101 L71 101" fill="none" stroke="#4a5d73" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;

  function makePackStates(dir) {
    return {
      idle: `${dir}/idle.webp`,
      happy: `${dir}/happy.webp`,
      think: `${dir}/think.webp`,
      approval: `${dir}/approval.webp`,
      error: `${dir}/error.webp`,
      sleep: `${dir}/sleep.webp`,
    };
  }

  // ---------- 3. 4 套内置角色包（3 套 AI 精绘贴纸 + 1 套极简 SVG）----------
  const ROLES = [
    {
      key: 'kasumi',
      name: '星音',
      tag: 'Pico 吉他少女',
      kind: 'pack',
      states: makePackStates('assets/pets/star-guitar'),
      lines: {
        idle: ['キラドキ！今天的代码也很闪亮呢~', 'GO GO!! 写完这一段记得 Ctrl+S！', '旋律和逻辑都在节奏上哦♪', '累了就看看星光，我陪你一起 debug~'],
        petted: ['哇呀！摸头会更有灵感的♪', '嘿嘿~ 继续加油 GO GO!!', '收到满分能量补充！(★＞▽＜)'],
        think: ['正在认真推演中…稍等哦♪', '让我想想这段该怎么写更漂亮…'],
        approval: ['等一下！这里需要你点批准才会继续哦！', '有个高权限操作在等你确认~'],
        aiDone: ['キラドキ！AI 任务顺利完成了~', '搞定收工！快来看看结果吧♪'],
        error: ['呜哇！好像报错了，别慌我们一起看！', '哔啵—出了点小状况，我陪你排查！'],
        git: ['提交成功！代码库又闪亮了一点★', 'Git 提交稳稳落地，GO GO!!'],
        sleep: ['呼…在琴边小憩一下下…Zzz'],
        pomoDone: ['叮咚~ 番茄钟到啦！起来喝口水活动一下肩膀吧♪'],
      },
    },
    {
      key: 'cat',
      name: '奶油星喵',
      tag: 'Pico 萌宠',
      kind: 'pack',
      states: makePackStates('assets/pets/pico-cat'),
      lines: {
        idle: ['喵~ 注意坐姿，别把键盘压弯啦', '喵呜！记得常按 Ctrl+S 存小鱼干', '今天也是零 bug 的好天气喵~', '呼噜呼噜…监控一切正常喵'],
        petted: ['呼噜呼噜呼噜…好舒服喵♡', '再摸两下就帮你抓 bug 喵！', '蹭蹭手心~ 今天也超棒喵'],
        think: ['戴上眼镜认真听 AI 思考中喵…', '喵…正在推敲这段逻辑…'],
        approval: ['喵！举起小黄旗提醒你，快看审批卡！', '有重要确认卡住了，点一下批准吧喵！'],
        aiDone: ['喵哈！叼着鲷鱼烧和成果回来啦~', '顺利交卷啦，快表扬我喵！'],
        error: ['喵呜？！炸毛了喵…快一起看看报错信息', '这只红字虫子从哪钻出来的喵！'],
        git: ['踩着肉垫完成一次漂亮提交喵！', 'Git 记录稳稳落盘啦~'],
        sleep: ['蜷成一团毛球打盹中…Zzz'],
        pomoDone: ['喵呜！番茄钟响了，该站起来伸个大懒腰啦！'],
      },
    },
    {
      key: 'abigail',
      name: '阿比盖尔',
      tag: '饥荒幽灵妹妹',
      kind: 'pack',
      states: makePackStates('assets/pets/abigail'),
      lines: {
        idle: ['……（静静绕着你飘浮）', '……（头上的红花微微晃动）', '……（飘过一阵空灵轻响）', '……（停在屏幕一角静静守望）'],
        petted: ['……（灵体微光柔和了一瞬）', '……（轻巧地绕着光标飘了半圈）', '……（安静地贴近了一点点）'],
        think: ['……（微微歪头，注视着运行中的任务）', '……（悄无声息地飘向迷雾前方）'],
        approval: ['！（灵体泛起红光，正警戒着等待确认）', '！（挡在前方，示意先核对这项操作）'],
        aiDone: ['……（微光轻闪，任务已经落定）', '……（安静地飘回身旁）'],
        error: ['……（灵体微微颤抖，检测到异常）', '……（护在身旁，提示查看报错）'],
        git: ['……（红花轻颤，提交已妥善留存）', '……（微光一闪，改动已入库）'],
        sleep: ['……（闭上眼睛，安静沉入休眠）'],
        pomoDone: ['……（轻轻碰了碰屏幕边缘，提醒歇息片刻）'],
      },
    },
    {
      key: 'ghost',
      name: '灵格',
      tag: '极简代码幽灵',
      kind: 'svg',
      svg: GHOST_SVG,
      states: {},
      lines: {
        idle: ['>_ 系统静默守护中。', 'Keep it simple, keep it calm.', '需要我时随时点我，平时隐身不打扰。'],
        petted: ['>_ 收到一次愉悦信号 +1', '轻触反馈已记录 ✨'],
        think: ['>_ 正在推理上下文…', '流式生成中…'],
        approval: ['[!] 挂起：等待用户批准权限。', '需要你介入确认才能继续。'],
        aiDone: ['[OK] 异步任务已完成。', '>_ 本轮生成结束。'],
        error: ['[ERR] 捕获到异常提示，请查看下方通知。'],
        git: ['[GIT] 提交已记录。', '>_ 变更已安全提交。'],
        sleep: ['>_ idle timeout · 进入低功耗休眠', 'Zzz…'],
        pomoDone: ['[TIMER] 本轮专注已结束，建议短暂离屏休息。'],
      },
    },
  ];

  const CUSTOM_LINES = {
    idle: ['自定义形象待机中~ 点我说话！', '配置更多状态图，情绪切换更丰富！'],
    petted: ['摸头成功！(★＞▽＜)', '收到能量补充~'],
    think: ['正在专注思考中…'],
    approval: ['有操作等待你的审批确认！'],
    aiDone: ['任务顺利完成了！'],
    error: ['哎呀，遇到了错误提示…'],
    git: ['提交成功！'],
    sleep: ['休息一下…Zzz'],
    pomoDone: ['番茄钟时间到啦，起来活动一下吧！'],
  };

  // ---------- 4. 状态与持久化 ----------
  const DEFAULT_SLEEP_MS = 180000;
  let sleepDelayMs = DEFAULT_SLEEP_MS;
  const SIZE_MIN = 36;
  const SIZE_MAX = 160;
  const SIZE_DEFAULT = 60;
  const SIZE_STEP = 8;
  const SIZE_PRESETS = [
    { size: 48, label: '小' },
    { size: 60, label: '中' },
    { size: 76, label: '大' },
    { size: 108, label: '超大' },
  ];
  const VALID_MOTIONS = ['off', 'event', 'breathe'];

  function clampSize(val) {
    const n = Math.round(Number(val));
    if (!Number.isFinite(n)) return SIZE_DEFAULT;
    return Math.min(SIZE_MAX, Math.max(SIZE_MIN, n));
  }

  function sanitizePackStates(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const [k, v] of Object.entries(raw)) {
      if ((VALID_SLOT_KEYS.has(k) || k === 'petted') && typeof v === 'string' && v.trim()) {
        out[k] = v.trim();
      }
    }
    return out;
  }

  function loadCustomPack() {
    try {
      const raw = lsGet(LS.customPack, '');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return {
            name: String(parsed.name || '').trim() || '自定义角色包',
            autoRemoveBg: parsed.autoRemoveBg !== false,
            states: sanitizePackStates(parsed.states),
          };
        }
      }
    } catch {}
    const legacyImg = lsGet(LS.customImg, '').trim();
    if (legacyImg) {
      return {
        name: '自定义形象',
        autoRemoveBg: true,
        states: { idle: legacyImg },
      };
    }
    return { name: '自定义角色包', autoRemoveBg: true, states: {} };
  }

  function loadStoredPos() {
    try {
      const raw = lsGet(LS.pos, '');
      if (!raw) return { manualPos: null, peek: null };
      const parsed = JSON.parse(raw);
      if (parsed && Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
        const peek = parsed.peek === 'left' || parsed.peek === 'right' ? parsed.peek : null;
        return { manualPos: { x: parsed.x, y: parsed.y }, peek };
      }
    } catch {}
    return { manualPos: null, peek: null };
  }

  function loadState() {
    const customPack = loadCustomPack();
    const firstCustomImg = customPack.states.idle || Object.values(customPack.states)[0] || '';
    const hasCustom = Object.keys(customPack.states).length > 0;
    const rawRole = lsGet(LS.role, 'kasumi');
    let role = 'kasumi';
    if (rawRole === 'custom' && hasCustom) role = 'custom';
    else if (ROLES.some((r) => r.key === rawRole)) role = rawRole;

    const rawSize = lsGet(LS.size, '');
    const size = rawSize !== '' ? clampSize(rawSize) : SIZE_DEFAULT;

    const opNum = parseInt(lsGet(LS.opacity, '100'), 10);
    const opacity = Number.isFinite(opNum) ? Math.min(100, Math.max(40, opNum)) : 100;

    const rawMotion = lsGet(LS.motion, 'event');
    const motion = VALID_MOTIONS.includes(rawMotion) ? rawMotion : 'event';

    const { manualPos, peek } = loadStoredPos();

    return {
      enabled: lsGet(LS.on, '1') !== '0',
      role,
      size,
      opacity,
      motion,
      linkAi: lsGet(LS.linkAi, '1') !== '0',
      linkErr: lsGet(LS.linkErr, '1') !== '0',
      linkGit: lsGet(LS.linkGit, '1') !== '0',
      autoSleep: lsGet(LS.autoSleep, '1') !== '0',
      customPack,
      customImg: firstCustomImg,
      mood: 'idle',
      manualPos,
      peek,
      pomoSec: 0,
      pomoTimer: null,
    };
  }

  let state = loadState();
  let petEl = null;
  let bodyEl = null;
  let visualEl = null;
  let badgeEl = null;
  let pomoPill = null;
  let sizePill = null;
  let sizePillTimer = null;
  let bubbleEl = null;

  let hooked = false;
  let observersBound = false;
  let dragInfo = null;
  let suppressNextClick = false;
  let suppressResetTimer = null;
  let bubbleTimer = null;
  let moodRevertTimer = null;
  let jumpTimer = null;
  let sleepIdleTimer = null;
  let blinkTimer = null;
  let blinkClearTimer = null;
  let isBlinking = false;
  let clickCount = 0;
  let clickTimer = null;
  let aiActiveMood = null; // null | 'think' | 'approval'
  let aiApprovalSpoken = false;
  let lastErrorBubbleAt = 0;
  let lastActivityAt = 0;
  const preloadedSrcs = new Set();

  const stateListeners = new Set();
  const notifyStateListeners = () => {
    const snap = getState();
    for (const cb of stateListeners) {
      try { cb(snap); } catch {}
    }
  };

  const hasCustomPack = () => Object.keys(state.customPack?.states || {}).length > 0;
  const getRole = (key = state.role) => {
    if (key === 'custom' && hasCustomPack()) {
      return {
        key: 'custom',
        name: state.customPack.name || '自定义角色包',
        tag: '自定义包',
        kind: 'pack',
        states: state.customPack.states,
        lines: CUSTOM_LINES,
      };
    }
    return ROLES.find((r) => r.key === key) || ROLES[0];
  };
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const prefersReducedMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const isFullscreen = () => document.body.classList.contains('browser-fullscreen') || document.body.classList.contains('editor-fullscreen');

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function toLocalImageSrc(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (/^(data:|blob:|file:|https?:)/i.test(s)) return s;
    if (!/^[A-Za-z]:[\\/]|^\\\\|^\//.test(s)) return s;
    if (/^\\\\[^\\]/.test(s)) {
      const parts = s.replace(/^\\+/, '').split(/[\\/]+/).map(encodeURIComponent);
      return 'file://' + parts.join('/');
    }
    const norm = s.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = norm.split('/').map((seg, i) => (i === 0 && /^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg)));
    return 'file:///' + parts.join('/');
  }

  function saveCustomPack() {
    const clean = {
      name: String(state.customPack?.name || '').trim() || '自定义角色包',
      autoRemoveBg: state.customPack?.autoRemoveBg !== false,
      states: sanitizePackStates(state.customPack?.states),
    };
    state.customPack = clean;
    state.customImg = clean.states.idle || Object.values(clean.states)[0] || '';
    if (Object.keys(clean.states).length > 0) {
      lsSet(LS.customPack, JSON.stringify(clean));
      if (state.customImg) lsSet(LS.customImg, state.customImg);
    } else {
      lsDel(LS.customPack);
      lsDel(LS.customImg);
    }
  }

  function savePos() {
    if (!state.manualPos) {
      lsDel(LS.pos);
    } else {
      lsSet(LS.pos, JSON.stringify({
        x: Math.round(state.manualPos.x),
        y: Math.round(state.manualPos.y),
        peek: state.peek || null,
      }));
    }
  }

  // ---------- 5. 多状态角色包解析、预加载与 Canvas 洪泛去白底 ----------
  function resolveVisualForMood(roleKey = state.role, mood = state.mood, blinking = isBlinking) {
    const role = getRole(roleKey);
    if (role.kind === 'svg') {
      return { type: 'svg', svg: role.svg, rawSrc: '', src: '' };
    }
    const st = role.states || {};
    let rawSrc = '';
    if (mood === 'idle' && blinking && st.blink) rawSrc = st.blink;
    else if (mood === 'petted') rawSrc = st.petted || st.happy || '';
    else rawSrc = st[mood] || '';

    if (!rawSrc) rawSrc = st.idle || Object.values(st).find(Boolean) || '';
    if (!rawSrc) return { type: 'svg', svg: GHOST_SVG, rawSrc: '', src: '' };
    return { type: 'pack', rawSrc, src: toLocalImageSrc(rawSrc) };
  }

  function preloadPackImages(roleKey = state.role) {
    if (typeof window.Image !== 'function') return;
    const role = getRole(roleKey);
    if (role.kind !== 'pack') return;
    for (const raw of Object.values(role.states || {})) {
      const src = toLocalImageSrc(raw);
      if (!src || preloadedSrcs.has(src)) continue;
      preloadedSrcs.add(src);
      try {
        const im = new window.Image();
        im.src = src;
      } catch {}
    }
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      if (typeof FileReader !== 'function') {
        reject(Error('FileReader 不可用'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || Error('文件读取失败'));
      reader.readAsDataURL(file);
    });
  }

  function processStaticImageDataUrl(srcUrl, autoRemoveBg) {
    return new Promise((resolve) => {
      if (typeof document === 'undefined' || typeof window.Image !== 'function') {
        resolve(srcUrl);
        return;
      }
      const img = new window.Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const nw = img.naturalWidth || img.width || 0;
          const nh = img.naturalHeight || img.height || 0;
          if (!nw || !nh) { resolve(srcUrl); return; }
          const maxDim = 256;
          const scale = Math.min(1, maxDim / Math.max(nw, nh));
          const w = Math.max(1, Math.round(nw * scale));
          const h = Math.max(1, Math.round(nh * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext && canvas.getContext('2d');
          if (!ctx) { resolve(srcUrl); return; }
          ctx.drawImage(img, 0, 0, w, h);

          if (autoRemoveBg) {
            const imgData = ctx.getImageData(0, 0, w, h);
            const d = imgData.data;
            const visited = new Uint8Array(w * h);
            const isBgLike = (idx) => {
              const r = d[idx], g = d[idx + 1], b = d[idx + 2], a = d[idx + 3];
              if (a < 20) return true;
              const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
              return r >= 234 && g >= 234 && b >= 234 && (mx - mn) <= 22;
            };
            const q = new Int32Array(w * h);
            let head = 0, tail = 0;
            const push = (x, y) => {
              const p = y * w + x;
              if (visited[p] || !isBgLike(p * 4)) return;
              visited[p] = 1;
              q[tail++] = p;
            };
            for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
            for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
            while (head < tail) {
              const p = q[head++];
              const cx = p % w, cy = (p / w) | 0;
              d[p * 4 + 3] = 0;
              if (cx > 0) push(cx - 1, cy);
              if (cx < w - 1) push(cx + 1, cy);
              if (cy > 0) push(cx, cy - 1);
              if (cy < h - 1) push(cx, cy + 1);
            }
            for (let y = 1; y < h - 1; y++) {
              for (let x = 1; x < w - 1; x++) {
                const p = y * w + x;
                if (visited[p]) continue;
                if (visited[p - 1] || visited[p + 1] || visited[p - w] || visited[p + w]) {
                  const i = p * 4;
                  const r = d[i], g = d[i + 1], b = d[i + 2];
                  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
                  const sat = Math.max(r, g, b) - Math.min(r, g, b);
                  if (lum > 180 && sat < 45) {
                    const na = Math.max(0, Math.min(1, (255 - lum) / 75));
                    d[i + 3] = Math.round(d[i + 3] * na);
                  }
                }
              }
            }
            ctx.putImageData(imgData, 0, 0);
          }

          let out = '';
          try { out = canvas.toDataURL('image/webp', 0.92); } catch {}
          if (!out || !out.startsWith('data:image/webp')) {
            try { out = canvas.toDataURL('image/png'); } catch {}
          }
          resolve(out || srcUrl);
        } catch {
          resolve(srcUrl);
        }
      };
      img.onerror = () => resolve(srcUrl);
      img.src = srcUrl;
    });
  }

  async function removeWhiteBackground(fileOrSrc, autoRemoveBg = true) {
    const isFile = typeof window.File === 'function' && fileOrSrc instanceof window.File;
    if (isFile) {
      const hint = `${fileOrSrc.type || ''} ${fileOrSrc.name || ''}`;
      const dataUrl = await readFileAsDataUrl(fileOrSrc);
      if (/gif|svg/i.test(hint)) return dataUrl;
      return processStaticImageDataUrl(dataUrl, autoRemoveBg);
    }
    const raw = String(fileOrSrc || '').trim();
    if (!raw) return '';
    if (/\.gif(\?|#|$)|\.svg(\?|#|$)|^data:image\/(gif|svg)/i.test(raw)) return raw;
    if (!autoRemoveBg) return raw;
    return processStaticImageDataUrl(toLocalImageSrc(raw), true);
  }

  // ---------- 6. DOM 创建与渲染 ----------
  function ensure() {
    if (petEl && petEl.isConnected && bubbleEl && bubbleEl.isConnected) return petEl;

    if (!bubbleEl || !bubbleEl.isConnected) {
      bubbleEl = document.getElementById('pet-bubble');
      if (!bubbleEl) {
        bubbleEl = document.createElement('div');
        bubbleEl.id = 'pet-bubble';
        bubbleEl.setAttribute('role', 'status');
        bubbleEl.setAttribute('aria-live', 'polite');
        bubbleEl.title = '点击关闭气泡';
        document.body.appendChild(bubbleEl);
      }
      bubbleEl.onclick = () => hideBubble();
    }

    if (!petEl || !petEl.isConnected) {
      petEl = document.getElementById('pet');
      if (!petEl) {
        petEl = document.createElement('div');
        petEl.id = 'pet';
        petEl.setAttribute('role', 'button');
        petEl.setAttribute('tabindex', '0');
        petEl.setAttribute('aria-label', '桌面玩宠');
        petEl.title = '点击互动 · 连点 3 次摸头 · 拖拽挪位 · Ctrl+滚轮缩放 · 右键菜单';
        petEl.innerHTML = '<div id="pet-body"><div id="pet-visual"></div><div id="pet-badge"></div></div><div id="pet-pomo-pill">25:00</div><div id="pet-size-pill" aria-hidden="true"></div>';
        document.body.appendChild(petEl);
      }
      bodyEl = petEl.querySelector('#pet-body');
      visualEl = petEl.querySelector('#pet-visual');
      badgeEl = petEl.querySelector('#pet-badge');
      pomoPill = petEl.querySelector('#pet-pomo-pill');
      sizePill = petEl.querySelector('#pet-size-pill');
      if (!sizePill && petEl) {
        sizePill = document.createElement('div');
        sizePill.id = 'pet-size-pill';
        sizePill.setAttribute('aria-hidden', 'true');
        petEl.appendChild(sizePill);
      }
      bindPetEvents();
    }

    petEl.dataset.mood = state.mood;
    petEl.dataset.motion = state.motion;
    petEl.classList.toggle('motion-allowed', state.motion !== 'off');
    petEl.classList.toggle('hidden-pet', !state.enabled);

    preloadPackImages(state.role);
    renderVisual();
    renderBadge();
    renderPomoPill();
    applyPosition();
    bindObservers();
    scheduleBlink();
    resetSleepTimer();
    return petEl;
  }

  function renderVisual() {
    if (!visualEl) return;
    const res = resolveVisualForMood(state.role, state.mood, isBlinking);
    if (res.type === 'svg') {
      visualEl.innerHTML = res.svg;
      return;
    }

    const role = getRole();
    const cls = state.role === 'custom' ? 'pet-pack-img pet-custom-img' : 'pet-pack-img';
    let img = visualEl.querySelector('img.pet-pack-img');
    if (!img) {
      img = document.createElement('img');
      visualEl.replaceChildren(img);
    }
    img.className = cls;
    img.alt = role.name || '桌面玩宠';
    img.draggable = false;
    img.onerror = () => {
      if (!visualEl || !visualEl.contains(img)) return;
      const idleSrc = role.states?.idle ? toLocalImageSrc(role.states.idle) : '';
      if (idleSrc && img.getAttribute('src') !== idleSrc) {
        img.src = idleSrc;
        return;
      }
      visualEl.innerHTML = GHOST_SVG;
    };
    if (img.getAttribute('src') !== res.src) {
      img.src = res.src;
    }
  }

  function renderBadge() {
    if (!badgeEl) return;
    const m = state.mood;
    if (m === 'think') badgeEl.innerHTML = '<span class="pet-fx fx-think">···</span>';
    else if (m === 'approval') badgeEl.innerHTML = '<span class="pet-fx fx-approval">!</span>';
    else if (m === 'error') badgeEl.innerHTML = '<span class="pet-fx fx-error">!</span>';
    else if (m === 'sleep') badgeEl.innerHTML = '<span class="pet-fx fx-sleep">Zzz</span>';
    else if (m === 'petted') badgeEl.innerHTML = '<span class="pet-fx fx-heart">♥</span>';
    else if (m === 'happy') badgeEl.innerHTML = '<span class="pet-fx fx-star">★</span>';
    else badgeEl.innerHTML = '';
  }

  // ---------- 7. 定位、AI 面板避让、贴边与独立气泡 ----------
  function clampPos(x, y, peek = null) {
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const maxY = Math.max(42, vh - state.size - 28);
    const cy = Math.min(maxY, Math.max(42, Number.isFinite(y) ? y : 42));
    if (peek === 'left') return { x: 0, y: cy };
    if (peek === 'right') return { x: Math.max(0, vw - state.size), y: cy };
    const maxX = Math.max(6, vw - state.size - 6);
    const cx = Math.min(maxX, Math.max(6, Number.isFinite(x) ? x : 6));
    return { x: cx, y: cy };
  }

  function defaultAutoPos() {
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const sbH = 22;
    const bottomGap = 12;
    const y = Math.max(42, vh - sbH - state.size - bottomGap);

    const aiEl = document.getElementById('ai-panel');
    const aiVisible = !!(aiEl && !aiEl.classList.contains('hidden') && !document.body.classList.contains('rsb-collapsed'));
    let x;
    if (aiVisible) {
      const rect = aiEl.getBoundingClientRect ? aiEl.getBoundingClientRect() : null;
      if (rect && rect.width > 0) {
        x = Math.max(12, rect.left - state.size - 14);
      } else {
        const w = parseFloat(aiEl.style?.width) || parseFloat(lsGet('myide-ai-width:v2', '')) || window.App?.LAYOUT?.ai?.def || 380;
        x = Math.max(12, vw - w - 14 - state.size);
      }
    } else {
      x = Math.max(12, vw - 16 - state.size);
    }
    return { x: Math.round(x), y: Math.round(y) };
  }

  function getPetBounds() {
    if (!petEl) return { left: 0, top: 0, right: state.size, bottom: state.size, width: state.size, height: state.size };
    const r = petEl.getBoundingClientRect ? petEl.getBoundingClientRect() : null;
    if (r && r.width > 0 && r.height > 0) return r;
    const left = parseFloat(petEl.style.left) || 0;
    const top = parseFloat(petEl.style.top) || 0;
    return { left, top, right: left + state.size, bottom: top + state.size, width: state.size, height: state.size };
  }

  function applyPosition() {
    if (!petEl) return;
    const pos = state.manualPos
      ? clampPos(state.manualPos.x, state.manualPos.y, state.peek)
      : defaultAutoPos();
    if (state.manualPos) state.manualPos = pos;

    petEl.style.left = Math.round(pos.x) + 'px';
    petEl.style.top = Math.round(pos.y) + 'px';
    petEl.style.right = 'auto';
    petEl.style.bottom = 'auto';
    petEl.style.width = state.size + 'px';
    petEl.style.height = state.size + 'px';
    petEl.style.setProperty('--pet-size', state.size + 'px');
    petEl.style.opacity = String(state.opacity / 100);

    petEl.classList.toggle('peek-left', state.peek === 'left');
    petEl.classList.toggle('peek-right', state.peek === 'right');

    if (bubbleEl && bubbleEl.classList.contains('show')) positionBubble();
  }

  function positionBubble() {
    if (!bubbleEl || !petEl) return;
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const r = getPetBounds();
    const bw = bubbleEl.offsetWidth || Math.min(240, Math.max(96, (bubbleEl.textContent || '').length * 12 + 24));
    const bh = bubbleEl.offsetHeight || 38;
    const margin = 10;

    let top = r.top - bh - margin;
    let placeY = 'top';
    if (top < 42) {
      top = r.bottom + margin;
      placeY = 'bottom';
    }
    top = Math.max(42, Math.min(vh - bh - 28, top));

    let left = r.left + r.width / 2 - bw / 2;
    let placeX = 'center';
    if (state.peek === 'left' || r.left < 16 || left < 10) {
      left = state.peek === 'left' ? Math.max(10, r.right + 8) : Math.max(10, r.left);
      placeX = 'right';
    } else if (state.peek === 'right' || r.right > vw - 16 || left + bw > vw - 10) {
      left = state.peek === 'right' ? Math.max(10, r.left - bw - 8) : Math.min(vw - bw - 10, r.right - bw);
      placeX = 'left';
    }
    left = Math.max(10, Math.min(vw - bw - 10, left));

    bubbleEl.dataset.placeY = placeY;
    bubbleEl.dataset.placeX = placeX;
    bubbleEl.style.left = Math.round(left) + 'px';
    bubbleEl.style.top = Math.round(top) + 'px';
  }

  function hideBubble() {
    clearTimeout(bubbleTimer);
    bubbleTimer = null;
    if (bubbleEl) bubbleEl.classList.remove('show');
  }

  function speakBubble(text, tone = 'normal', duration = 3200) {
    if (!state.enabled || !text || isFullscreen()) return;
    ensure();
    bubbleEl.className = '';
    if (tone === 'approval') bubbleEl.classList.add('tone-approval');
    else if (tone === 'error') bubbleEl.classList.add('tone-error');
    else if (tone === 'ok') bubbleEl.classList.add('tone-ok');
    const name = getRole().name;
    bubbleEl.innerHTML = `<span class="pet-bubble-tag">[${escapeHtml(name)}]</span>${escapeHtml(text)}`;
    bubbleEl.classList.add('show');
    positionBubble();
    clearTimeout(bubbleTimer);
    if (duration > 0) {
      bubbleTimer = setTimeout(() => {
        if (bubbleEl) bubbleEl.classList.remove('show');
      }, duration);
    }
  }

  // ---------- 8. 情绪、动画、眨眼与休眠 ----------
  function triggerJump() {
    if (!state.enabled || state.motion === 'off' || prefersReducedMotion()) return;
    ensure();
    petEl.classList.remove('jumping', 'speaking');
    void petEl.offsetWidth;
    petEl.classList.add('jumping', 'speaking');
    clearTimeout(jumpTimer);
    jumpTimer = setTimeout(() => {
      if (petEl) petEl.classList.remove('jumping', 'speaking');
    }, 580);
  }

  function setMood(mood, { bubbleText = '', tone = 'normal', revertAfter = 0, jump = false, bubbleDuration } = {}) {
    state.mood = mood;
    isBlinking = false;
    if (petEl) petEl.dataset.mood = mood;
    renderVisual();
    renderBadge();
    if (mood === 'error' && petEl) petEl.classList.remove('jumping', 'speaking');
    if (jump) triggerJump();
    if (bubbleText) {
      const dur = bubbleDuration != null ? bubbleDuration : (mood === 'approval' ? 6000 : 3200);
      speakBubble(bubbleText, tone, dur);
    }
    clearTimeout(moodRevertTimer);
    moodRevertTimer = null;
    if (revertAfter > 0) {
      moodRevertTimer = setTimeout(() => {
        if (state.mood === mood) {
          setMood(aiActiveMood || 'idle');
        }
      }, revertAfter);
    }
    resetSleepTimer();
    notifyStateListeners();
  }

  function scheduleBlink() {
    clearTimeout(blinkTimer);
    blinkTimer = setTimeout(() => {
      if (state.enabled && state.mood === 'idle' && state.motion !== 'off'
        && !prefersReducedMotion() && !document.body.classList.contains('win-blurred') && !isFullscreen() && petEl) {
        const role = getRole();
        if (role.kind === 'svg') {
          petEl.classList.add('blinking');
          clearTimeout(blinkClearTimer);
          blinkClearTimer = setTimeout(() => { petEl?.classList.remove('blinking'); }, 140);
        } else if (role.states?.blink) {
          isBlinking = true;
          renderVisual();
          clearTimeout(blinkClearTimer);
          blinkClearTimer = setTimeout(() => {
            isBlinking = false;
            renderVisual();
          }, 130);
        }
      }
      scheduleBlink();
    }, 3600 + Math.random() * 2800);
  }

  function resetSleepTimer() {
    clearTimeout(sleepIdleTimer);
    sleepIdleTimer = null;
    if (!state.autoSleep || !state.enabled || aiActiveMood) return;
    sleepIdleTimer = setTimeout(() => {
      if (state.enabled && state.autoSleep && state.mood === 'idle' && !aiActiveMood && !state.pomoTimer) {
        setMood('sleep', { bubbleText: pick(getRole().lines.sleep) });
      }
    }, sleepDelayMs);
  }

  // ---------- 9. 极简番茄钟 ----------
  function formatSec(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = String(Math.floor(s / 60)).padStart(2, '0');
    const r = String(s % 60).padStart(2, '0');
    return `${m}:${r}`;
  }

  function renderPomoPill() {
    if (!pomoPill) return;
    if (state.pomoTimer && state.pomoSec > 0) {
      pomoPill.textContent = formatSec(state.pomoSec);
      pomoPill.classList.add('show');
    } else {
      pomoPill.classList.remove('show');
    }
  }

  function startPomodoro(seconds = 25 * 60) {
    const total = Math.max(1, Math.round(Number(seconds) || 25 * 60));
    if (!state.enabled) setPetOn(true);
    ensure();
    stopPomodoro(false);
    state.pomoSec = total;
    state.pomoTimer = setInterval(() => {
      state.pomoSec--;
      if (state.pomoSec <= 0) {
        stopPomodoro(false);
        setMood('happy', {
          bubbleText: pick(getRole().lines.pomoDone),
          tone: 'ok',
          revertAfter: 4800,
          jump: true,
          bubbleDuration: 5200,
        });
      } else {
        renderPomoPill();
      }
    }, 1000);
    renderPomoPill();
    speakBubble(total <= 60 ? `已开启 ${total} 秒专注计时~` : `已开启 ${Math.round(total / 60)} 分钟专注番茄钟，加油！`, 'ok', 2800);
    triggerJump();
    notifyStateListeners();
  }

  function stopPomodoro(notify = true) {
    if (state.pomoTimer) {
      clearInterval(state.pomoTimer);
      state.pomoTimer = null;
    }
    state.pomoSec = 0;
    renderPomoPill();
    if (notify && state.enabled) speakBubble('已停止当前番茄钟。', 'normal', 2200);
    notifyStateListeners();
  }

  function togglePomodoro() {
    if (state.pomoTimer) {
      stopPomodoro(true);
      return false;
    }
    startPomodoro(25 * 60);
    return true;
  }

  // ---------- 10. 交互：拖拽 / 贴边 / 单击 / 三连点摸头 / 审批跳转 / 右键菜单 ----------
  function focusApprovalOrAiPanel() {
    try { window.App?.showAi?.(); } catch {}
    const aiPanel = document.getElementById('ai-panel');
    if (aiPanel) {
      const target = aiPanel.querySelector('.ai-dsh-permission, .ai-dsh-question, .ai-codex-question-docked, #ai-runstate');
      if (target) {
        try { target.scrollIntoView?.({ block: 'nearest' }); } catch {}
        const actionBtn = target.querySelector('button:not(:disabled)');
        if (actionBtn) try { actionBtn.focus?.({ preventScroll: true }); } catch {}
      } else {
        try { document.getElementById('ai-input')?.focus?.({ preventScroll: true }); } catch {}
      }
    }
    speakBubble('已为你定位到 AI 审批 / 对话面板！', 'ok', 2400);
    triggerJump();
  }

  function handleTap() {
    resetSleepTimer();
    if (state.peek) {
      const wasLeft = state.peek === 'left';
      state.peek = null;
      const curY = state.manualPos ? state.manualPos.y : getPetBounds().top;
      state.manualPos = clampPos(wasLeft ? 16 : (window.innerWidth || 1024) - state.size - 16, curY);
      savePos();
      applyPosition();
      speakBubble('我回来啦！', 'normal', 2200);
      triggerJump();
      notifyStateListeners();
      return;
    }

    if (state.mood === 'approval') {
      focusApprovalOrAiPanel();
      return;
    }

    if (state.mood === 'petted') {
      setMood('petted', { bubbleText: pick(getRole().lines.petted), tone: 'ok', revertAfter: 2600 });
      return;
    }

    clickCount++;
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => { clickCount = 0; }, 650);

    if (clickCount >= 3) {
      clickCount = 0;
      setMood('petted', { bubbleText: pick(getRole().lines.petted), tone: 'ok', revertAfter: 2600 });
    } else if (aiActiveMood === 'think') {
      triggerJump();
      speakBubble(pick(getRole().lines.think), 'normal', 2400);
    } else {
      setMood('happy', { bubbleText: pick(getRole().lines.idle), revertAfter: 1800, jump: true });
    }
  }

  function closeCtxMenu() {
    const menu = document.getElementById('ctx-menu');
    if (menu && menu.classList.contains('pet-ctx-menu')) {
      menu.classList.add('hidden');
      menu.classList.remove('pet-ctx-menu');
    }
  }

  function openCtxMenu(x, y) {
    hideBubble();
    const menu = window.App?.resetCtxMenu?.('pet-ctx-menu') || document.getElementById('ctx-menu');
    if (!menu) return;
    if (!window.App?.resetCtxMenu) {
      menu.className = 'pet-ctx-menu';
      menu.replaceChildren();
    }
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', '桌面玩宠菜单');

    const addItem = (label, { sub = '', danger = false, onClick }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ctx-item pet-ctx-row' + (danger ? ' danger' : '');
      btn.setAttribute('role', 'menuitem');
      const left = document.createElement('span');
      left.textContent = label;
      btn.appendChild(left);
      if (sub) {
        const right = document.createElement('span');
        right.className = 'pet-ctx-sub';
        right.textContent = sub;
        btn.appendChild(right);
      }
      btn.onclick = (ev) => {
        ev.stopPropagation();
        closeCtxMenu();
        onClick();
      };
      menu.appendChild(btn);
    };

    const addSep = () => {
      const s = document.createElement('div');
      s.className = 'ctx-sep';
      menu.appendChild(s);
    };

    for (const r of ROLES) {
      addItem((state.role === r.key ? '● ' : '　 ') + r.name, {
        sub: r.tag.replace(/^Pico\s+/, ''),
        onClick: () => setPet(r.key),
      });
    }
    if (hasCustomPack()) {
      const cnt = Object.keys(state.customPack.states).length;
      addItem((state.role === 'custom' ? '● ' : '　 ') + state.customPack.name, {
        sub: `自配 ${cnt} 态`,
        onClick: () => setPet('custom'),
      });
    }

    addSep();

    // 快捷尺寸调节条（实时缩放，不关闭菜单）
    const sizeBox = document.createElement('div');
    sizeBox.className = 'pet-ctx-size-box';
    sizeBox.setAttribute('role', 'group');
    sizeBox.setAttribute('aria-label', '桌面玩宠尺寸');
    sizeBox.addEventListener('click', (ev) => ev.stopPropagation());
    sizeBox.addEventListener('pointerdown', (ev) => ev.stopPropagation());

    const sizeHead = document.createElement('div');
    sizeHead.className = 'pet-ctx-size-head';
    const sizeLabel = document.createElement('span');
    sizeLabel.className = 'pet-ctx-size-label';
    sizeLabel.textContent = '大小';
    const stepper = document.createElement('div');
    stepper.className = 'pet-ctx-size-stepper';

    const decBtn = document.createElement('button');
    decBtn.type = 'button';
    decBtn.className = 'pet-ctx-size-btn';
    decBtn.dataset.petSizeStep = String(-SIZE_STEP);
    decBtn.setAttribute('aria-label', '缩小桌面玩宠');
    decBtn.title = '缩小';
    decBtn.textContent = '−';

    const sizeReadout = document.createElement('span');
    sizeReadout.className = 'pet-ctx-size-val';

    const incBtn = document.createElement('button');
    incBtn.type = 'button';
    incBtn.className = 'pet-ctx-size-btn';
    incBtn.dataset.petSizeStep = String(SIZE_STEP);
    incBtn.setAttribute('aria-label', '放大桌面玩宠');
    incBtn.title = '放大';
    incBtn.textContent = '+';

    stepper.append(decBtn, sizeReadout, incBtn);
    sizeHead.append(sizeLabel, stepper);

    const sizeRange = document.createElement('input');
    sizeRange.type = 'range';
    sizeRange.className = 'pet-ctx-size-range';
    sizeRange.min = String(SIZE_MIN);
    sizeRange.max = String(SIZE_MAX);
    sizeRange.step = '2';
    sizeRange.setAttribute('aria-label', '拖动调整桌面玩宠大小');

    const presetRow = document.createElement('div');
    presetRow.className = 'pet-ctx-size-presets';
    const presetBtns = SIZE_PRESETS.map((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pet-ctx-size-chip';
      b.dataset.petSizePreset = String(p.size);
      b.textContent = p.label;
      b.title = `${p.label}（${p.size}px）`;
      b.onclick = (ev) => {
        ev.stopPropagation();
        setSize(p.size);
        syncCtxSize();
      };
      presetRow.appendChild(b);
      return b;
    });

    const syncCtxSize = () => {
      sizeReadout.textContent = `${state.size}px`;
      sizeRange.value = String(state.size);
      decBtn.disabled = state.size <= SIZE_MIN;
      incBtn.disabled = state.size >= SIZE_MAX;
      for (const b of presetBtns) {
        const active = Number(b.dataset.petSizePreset) === state.size;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', String(active));
      }
    };

    decBtn.onclick = (ev) => {
      ev.stopPropagation();
      adjustSize(-SIZE_STEP);
      syncCtxSize();
    };
    incBtn.onclick = (ev) => {
      ev.stopPropagation();
      adjustSize(SIZE_STEP);
      syncCtxSize();
    };
    sizeRange.addEventListener('input', (ev) => {
      ev.stopPropagation();
      setSize(Number(sizeRange.value));
      syncCtxSize();
    });

    syncCtxSize();
    sizeBox.append(sizeHead, sizeRange, presetRow);
    menu.appendChild(sizeBox);

    addSep();
    addItem('🎨 自配多状态角色包…', {
      onClick: () => openPackEditor(),
    });
    if (state.pomoTimer) {
      addItem('⏹ 停止番茄钟', { sub: formatSec(state.pomoSec), onClick: () => stopPomodoro(true) });
    } else {
      addItem('🍅 开启 25 分钟番茄钟', { onClick: () => startPomodoro(25 * 60) });
    }

    addItem(state.peek ? '👀 取消贴边隐藏' : '🙈 贴边躲起来', {
      onClick: () => togglePeek(),
    });
    addItem('↩ 恢复默认位置', {
      onClick: () => resetPosition(),
    });
    addItem('⚙ 桌面玩宠设置…', {
      onClick: () => openSettings(),
    });

    addSep();
    addItem('✕ 隐藏桌面玩宠', {
      danger: true,
      onClick: () => setPetOn(false),
    });

    menu.classList.remove('hidden');
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const mw = menu.offsetWidth || 208;
    const mh = menu.offsetHeight || 280;
    const cx = Number.isFinite(x) ? x : getPetBounds().left;
    const cy = Number.isFinite(y) ? y : getPetBounds().top;
    menu.style.left = Math.max(8, Math.min(cx - mw, vw - mw - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(cy - mh - 6, vh - mh - 8)) + 'px';
  }

  function bindPetEvents() {
    if (!petEl || petEl.__petBound) return;
    petEl.__petBound = true;

    petEl.addEventListener('pointerdown', (e) => {
      if (e.button != null && e.button !== 0) return;
      closeCtxMenu();
      clearTimeout(suppressResetTimer);
      suppressNextClick = false;
      const b = getPetBounds();
      dragInfo = {
        id: e.pointerId ?? 'mouse',
        startX: e.clientX || 0,
        startY: e.clientY || 0,
        origX: b.left,
        origY: b.top,
        moved: false,
      };
      try { petEl.setPointerCapture?.(e.pointerId); } catch {}
    });

    petEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (suppressNextClick) {
        suppressNextClick = false;
        return;
      }
      handleTap();
    });

    petEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleTap();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        adjustSize(SIZE_STEP, { showHud: true });
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        adjustSize(-SIZE_STEP, { showHud: true });
      } else if (e.key === '0') {
        e.preventDefault();
        resetSize({ showHud: true });
      }
    });

    petEl.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      const delta = (e.deltaY || 0) < 0 ? SIZE_STEP : -SIZE_STEP;
      adjustSize(delta, { showHud: true });
    }, { passive: false });

    petEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openCtxMenu(e.clientX, e.clientY);
    });
  }

  function bindObservers() {
    if (observersBound) return;
    observersBound = true;

    document.addEventListener('pointermove', (e) => {
      if (!dragInfo) return;
      const pid = e.pointerId ?? 'mouse';
      if (pid !== dragInfo.id) return;
      const dx = (e.clientX || 0) - dragInfo.startX;
      const dy = (e.clientY || 0) - dragInfo.startY;
      if (!dragInfo.moved && Math.hypot(dx, dy) > 5) {
        dragInfo.moved = true;
        suppressNextClick = true;
        state.peek = null;
        petEl?.classList.add('dragging');
        hideBubble();
      }
      if (dragInfo.moved) {
        state.manualPos = clampPos(dragInfo.origX + dx, dragInfo.origY + dy);
        applyPosition();
      }
    });

    const finishDrag = (e, cancelled = false) => {
      if (!dragInfo) return;
      const pid = e.pointerId ?? 'mouse';
      if (pid !== dragInfo.id) return;
      const wasMoved = dragInfo.moved;
      dragInfo = null;
      petEl?.classList.remove('dragging');
      try { petEl?.releasePointerCapture?.(e.pointerId); } catch {}

      if (cancelled) {
        clearTimeout(suppressResetTimer);
        suppressResetTimer = setTimeout(() => { suppressNextClick = false; }, 60);
        return;
      }

      if (wasMoved && state.manualPos) {
        const vw = window.innerWidth || 1024;
        if (state.manualPos.x <= 12) {
          state.manualPos.x = 0;
          state.peek = 'left';
        } else if (state.manualPos.x >= vw - state.size - 12) {
          state.manualPos.x = Math.max(0, vw - state.size);
          state.peek = 'right';
        }
        savePos();
        applyPosition();
        notifyStateListeners();
        clearTimeout(suppressResetTimer);
        suppressResetTimer = setTimeout(() => { suppressNextClick = false; }, 0);
        return;
      }

      suppressNextClick = true;
      clearTimeout(suppressResetTimer);
      suppressResetTimer = setTimeout(() => { suppressNextClick = false; }, 0);
      handleTap();
    };

    document.addEventListener('pointerup', (e) => finishDrag(e, false));
    document.addEventListener('pointercancel', (e) => finishDrag(e, true));

    document.addEventListener('click', (e) => {
      const menu = document.getElementById('ctx-menu');
      if (menu && menu.classList.contains('pet-ctx-menu') && !menu.contains(e.target)) {
        closeCtxMenu();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeCtxMenu();
      const now = Date.now();
      if (now - lastActivityAt > 4000) {
        lastActivityAt = now;
        if (state.mood === 'idle') resetSleepTimer();
      }
    }, { passive: true });
    document.addEventListener('pointerdown', () => {
      const now = Date.now();
      if (now - lastActivityAt > 4000) {
        lastActivityAt = now;
        if (state.mood === 'idle') resetSleepTimer();
      }
    }, { passive: true });

    window.addEventListener('resize', () => {
      if ((window.innerWidth || 0) < 120 || (window.innerHeight || 0) < 120) return;
      if (state.manualPos) {
        state.manualPos = clampPos(state.manualPos.x, state.manualPos.y, state.peek);
        savePos();
      }
      applyPosition();
    });

    window.addEventListener('blur', () => {
      document.body.classList.add('win-blurred');
      closeCtxMenu();
    });
    window.addEventListener('focus', () => {
      document.body.classList.remove('win-blurred');
    });

    if (typeof MutationObserver === 'function') {
      const mo = new MutationObserver(() => {
        if (isFullscreen()) hideBubble();
        applyPosition();
      });
      mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
      const aiPanel = document.getElementById('ai-panel');
      if (aiPanel) {
        mo.observe(aiPanel, { attributes: true, attributeFilter: ['class', 'style'] });
      }
    }
  }

  // ---------- 11. 公开控制、自定义多状态角色包管理与设置同步 ----------
  function setPet(key, { silent = false } = {}) {
    let nextRole = 'kasumi';
    if (key === 'custom' && hasCustomPack()) nextRole = 'custom';
    else if (ROLES.some((r) => r.key === key)) nextRole = key;

    state.role = nextRole;
    lsSet(LS.role, nextRole);
    ensure();
    preloadPackImages(nextRole);
    renderVisual();
    if (!silent && state.enabled) {
      setMood('happy', { bubbleText: pick(getRole().lines.idle), revertAfter: 2000, jump: true });
    } else {
      notifyStateListeners();
    }
    return nextRole;
  }

  function nextRole() {
    const keys = ROLES.map((r) => r.key);
    if (hasCustomPack()) keys.push('custom');
    const idx = keys.indexOf(state.role);
    const next = keys[(idx + 1) % keys.length];
    if (!state.enabled) setPetOn(true);
    return setPet(next);
  }

  function setPetOn(on) {
    state.enabled = !!on;
    lsSet(LS.on, state.enabled ? '1' : '0');
    if (state.enabled) {
      ensure();
      petEl.classList.remove('hidden-pet');
      applyPosition();
      triggerJump();
    } else {
      if (petEl) petEl.classList.add('hidden-pet');
      hideBubble();
      closeCtxMenu();
      stopPomodoro(false);
    }
    const cb = document.getElementById('pet-enable');
    if (cb && cb.checked !== state.enabled) cb.checked = state.enabled;
    notifyStateListeners();
    return state.enabled;
  }

  function toggleOn() {
    return setPetOn(!state.enabled);
  }

  function isOn() {
    return state.enabled;
  }

  function resetPosition() {
    state.manualPos = null;
    state.peek = null;
    savePos();
    if (!state.enabled) setPetOn(true);
    ensure();
    applyPosition();
    triggerJump();
    notifyStateListeners();
  }

  function togglePeek() {
    if (!state.enabled) setPetOn(true);
    ensure();
    if (state.peek) {
      const wasLeft = state.peek === 'left';
      state.peek = null;
      const curY = state.manualPos ? state.manualPos.y : getPetBounds().top;
      state.manualPos = clampPos(wasLeft ? 16 : (window.innerWidth || 1024) - state.size - 16, curY);
      savePos();
      applyPosition();
      speakBubble('我回来啦！', 'normal', 2000);
      triggerJump();
    } else {
      const b = getPetBounds();
      const vw = window.innerWidth || 1024;
      const goLeft = b.left < vw / 2;
      state.manualPos = clampPos(goLeft ? 0 : vw - state.size, b.top, goLeft ? 'left' : 'right');
      state.peek = goLeft ? 'left' : 'right';
      hideBubble();
      savePos();
      applyPosition();
    }
    notifyStateListeners();
    return state.peek;
  }

  function flashSizePill(sz) {
    if (!sizePill) return;
    sizePill.textContent = `${sz}px`;
    sizePill.classList.add('show');
    clearTimeout(sizePillTimer);
    sizePillTimer = setTimeout(() => {
      sizePill?.classList.remove('show');
    }, 950);
  }

  function applySizeChange(nextSize) {
    const clamped = clampSize(nextSize);
    const oldSize = state.size;
    state.size = clamped;
    lsSet(LS.size, clamped);
    if (state.manualPos && clamped !== oldSize) {
      const vw = window.innerWidth || 1024;
      const diff = clamped - oldSize;
      if (state.peek === 'left') {
        state.manualPos = clampPos(0, state.manualPos.y - diff / 2, 'left');
      } else if (state.peek === 'right') {
        state.manualPos = clampPos(vw - clamped, state.manualPos.y - diff / 2, 'right');
      } else {
        state.manualPos = clampPos(state.manualPos.x - diff / 2, state.manualPos.y - diff);
      }
      savePos();
    }
    return clamped;
  }

  function setSize(nextSize, { showHud = false } = {}) {
    if (state.enabled) ensure();
    const clamped = applySizeChange(nextSize);
    applyPosition();
    if (showHud) flashSizePill(clamped);
    notifyStateListeners();
    return clamped;
  }

  function adjustSize(delta, opts = {}) {
    const step = Number.isFinite(Number(delta)) ? Number(delta) : 0;
    return setSize(state.size + step, opts);
  }

  function resetSize(opts = {}) {
    return setSize(SIZE_DEFAULT, opts);
  }

  function updateSettings(patch = {}) {
    if (patch.size != null) {
      applySizeChange(patch.size);
    }
    if (patch.opacity != null) {
      const op = Math.min(100, Math.max(40, Math.round(Number(patch.opacity) || 100)));
      state.opacity = op;
      lsSet(LS.opacity, op);
    }
    if (patch.motion != null && VALID_MOTIONS.includes(patch.motion)) {
      state.motion = patch.motion;
      lsSet(LS.motion, state.motion);
      if (petEl) {
        petEl.dataset.motion = state.motion;
        petEl.classList.toggle('motion-allowed', state.motion !== 'off');
      }
    }
    if (patch.linkAi != null) {
      state.linkAi = !!patch.linkAi;
      lsSet(LS.linkAi, state.linkAi ? '1' : '0');
      if (!state.linkAi && (state.mood === 'think' || state.mood === 'approval')) {
        aiActiveMood = null;
        setMood('idle');
      }
    }
    if (patch.linkErr != null) {
      state.linkErr = !!patch.linkErr;
      lsSet(LS.linkErr, state.linkErr ? '1' : '0');
      if (!state.linkErr && state.mood === 'error') setMood(aiActiveMood || 'idle');
    }
    if (patch.linkGit != null) {
      state.linkGit = !!patch.linkGit;
      lsSet(LS.linkGit, state.linkGit ? '1' : '0');
    }
    if (patch.autoSleep != null) {
      state.autoSleep = !!patch.autoSleep;
      lsSet(LS.autoSleep, state.autoSleep ? '1' : '0');
      if (!state.autoSleep && state.mood === 'sleep') setMood(aiActiveMood || 'idle');
      else resetSleepTimer();
    }
    if (patch.customImg !== undefined) {
      const val = String(patch.customImg || '').trim();
      if (val) {
        state.customPack.states.idle = val;
      } else {
        delete state.customPack.states.idle;
      }
      saveCustomPack();
    }
    applyPosition();
    renderVisual();
    notifyStateListeners();
    return getState();
  }

  function setCustomPackMeta({ name, autoRemoveBg } = {}) {
    if (name !== undefined) {
      state.customPack.name = String(name || '').trim() || '自定义角色包';
    }
    if (autoRemoveBg !== undefined) {
      state.customPack.autoRemoveBg = !!autoRemoveBg;
    }
    saveCustomPack();
    notifyStateListeners();
    return getState().customPack;
  }

  async function setCustomPackSlot(slotKey, source, opts = {}) {
    if (!VALID_SLOT_KEYS.has(slotKey) && slotKey !== 'petted') return null;
    if (!source) {
      clearCustomPackSlot(slotKey);
      return '';
    }
    const isFile = typeof window.File === 'function' && source instanceof window.File;
    const autoBg = opts.autoRemoveBg !== undefined ? !!opts.autoRemoveBg : state.customPack.autoRemoveBg !== false;

    let finalSrc = '';
    if (!isFile && typeof source === 'string') {
      const raw = source.trim();
      if (!raw) return '';
      if (opts.processBg && autoBg) {
        finalSrc = await removeWhiteBackground(raw, true);
      } else {
        finalSrc = raw;
      }
      state.customPack.states[slotKey] = finalSrc;
      saveCustomPack();
      if (opts.apply) setPet('custom');
      else {
        preloadPackImages('custom');
        renderVisual();
        notifyStateListeners();
      }
      return finalSrc;
    }

    finalSrc = await removeWhiteBackground(source, autoBg);
    if (!finalSrc) return '';
    state.customPack.states[slotKey] = finalSrc;
    saveCustomPack();
    if (opts.apply) setPet('custom');
    else {
      preloadPackImages('custom');
      renderVisual();
      notifyStateListeners();
    }
    return finalSrc;
  }

  function clearCustomPackSlot(slotKey) {
    if (!state.customPack?.states || !state.customPack.states[slotKey]) return;
    delete state.customPack.states[slotKey];
    saveCustomPack();
    if (state.role === 'custom' && !hasCustomPack()) {
      setPet('kasumi', { silent: true });
    } else {
      renderVisual();
      notifyStateListeners();
    }
  }

  function clearCustomPack() {
    state.customPack = {
      name: state.customPack?.name || '自定义角色包',
      autoRemoveBg: state.customPack?.autoRemoveBg !== false,
      states: {},
    };
    saveCustomPack();
    if (state.role === 'custom') setPet('kasumi', { silent: true });
    else notifyStateListeners();
  }

  async function importCustomFiles(files, { targetSlot = null, apply = true } = {}) {
    const list = Array.from(files || []).filter((item) => {
      if (typeof item === 'string') return !!item.trim();
      const hint = `${item?.type || ''} ${item?.name || ''}`;
      return /image|\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(hint);
    });
    if (!list.length) return { count: 0, assigned: [] };

    const autoBg = state.customPack.autoRemoveBg !== false;
    const assigned = [];
    const fallbackOrder = ['idle', 'happy', 'think', 'approval', 'error', 'sleep', 'blink'];

    for (const item of list) {
      const name = typeof item === 'string' ? item : item.name;
      let slot = targetSlot && (VALID_SLOT_KEYS.has(targetSlot) || targetSlot === 'petted')
        ? targetSlot
        : matchSlotFromName(name);
      if (!slot) {
        slot = fallbackOrder.find((k) => !state.customPack.states[k]) || 'idle';
      }
      const processed = await removeWhiteBackground(item, autoBg);
      if (processed) {
        state.customPack.states[slot] = processed;
        assigned.push({ slot, name });
      }
    }

    if (assigned.length > 0) {
      saveCustomPack();
      if (apply) setPet('custom');
      else {
        preloadPackImages('custom');
        renderVisual();
        notifyStateListeners();
      }
    }
    return { count: assigned.length, assigned };
  }

  async function pickCustomImage(slotKey = 'idle', { apply = true } = {}) {
    const pickFn = window.myIDE?.fs?.pickImage;
    if (typeof pickFn !== 'function') return null;
    let p = null;
    try { p = await pickFn(); } catch { return null; }
    if (!p) return null;
    const target = VALID_SLOT_KEYS.has(slotKey) ? slotKey : 'idle';
    await setCustomPackSlot(target, String(p), { apply, processBg: state.customPack.autoRemoveBg !== false });
    return String(p);
  }

  function clearCustomImage() {
    clearCustomPack();
  }

  function openSettings() {
    if (!window.Settings?.open) return;
    window.Settings.open('font');
    const fold = document.getElementById('set-pet-fold');
    if (fold) {
      fold.open = true;
      try { fold.scrollIntoView?.({ block: 'nearest' }); } catch {}
    }
  }

  function openPackEditor() {
    openSettings();
    const packFold = document.getElementById('set-pet-pack-fold');
    if (packFold) {
      packFold.open = true;
      try { packFold.scrollIntoView?.({ block: 'nearest' }); } catch {}
    }
  }

  // ---------- 12. IDE 工作流状态联动（AI / 报错 / Git）----------
  function onAiState({ state: aiState, label = '', silent = false } = {}) {
    if (!state.enabled || !state.linkAi) return;
    ensure();
    if (aiState === 'approval') {
      if (state.mood !== 'approval') {
        aiApprovalSpoken = false;
      }
      aiActiveMood = 'approval';
      if (!silent && !aiApprovalSpoken) {
        aiApprovalSpoken = true;
        setMood('approval', {
          bubbleText: label && /等待权限审批/.test(label) ? pick(getRole().lines.approval) : (label || pick(getRole().lines.approval)),
          tone: 'approval',
          jump: true,
        });
      } else if (state.mood !== 'approval') {
        setMood('approval');
      }
      return;
    }

    aiApprovalSpoken = false;
    if (aiState === 'think') {
      aiActiveMood = 'think';
      if (state.mood !== 'think') {
        setMood('think');
      } else {
        resetSleepTimer();
      }
      return;
    }

    aiActiveMood = null;
    if (aiState === 'done') {
      setMood('happy', { bubbleText: pick(getRole().lines.aiDone), tone: 'ok', revertAfter: 3400, jump: true });
    } else if (aiState === 'error') {
      if (state.linkErr) {
        setMood('error', { bubbleText: pick(getRole().lines.error), tone: 'error', revertAfter: 3600 });
      } else {
        setMood('idle');
      }
    } else if (aiState === 'idle') {
      if (state.mood === 'think' || state.mood === 'approval') {
        setMood('idle');
      }
    }
  }

  function onGitCommit() {
    if (!state.enabled || !state.linkGit) return;
    ensure();
    setMood('happy', { bubbleText: pick(getRole().lines.git), tone: 'ok', revertAfter: 3200, jump: true });
  }

  function onToast(_msg, type) {
    if (!state.enabled) return;
    if (type === 'err') {
      if (!state.linkErr) return;
      ensure();
      const now = Date.now();
      const shouldSpeak = state.mood !== 'error' && now - lastErrorBubbleAt > 3500;
      if (shouldSpeak) lastErrorBubbleAt = now;
      setMood('error', {
        bubbleText: shouldSpeak ? pick(getRole().lines.error) : '',
        tone: 'error',
        revertAfter: 3400,
      });
      return;
    }
    triggerJump();
  }

  function speak() {
    if (!state.enabled) return;
    triggerJump();
  }

  function hook() {
    if (hooked) return;
    if (typeof MI === 'undefined' || !MI.toast) return;
    hooked = true;
    if (state.enabled) ensure();
    const orig = MI.toast;
    MI.toast = function (msg, type, ...rest) {
      const r = orig.call(MI, msg, type, ...rest);
      if (r) {
        try { onToast(msg, type); } catch {}
      }
      return r;
    };
  }

  function getState() {
    const role = getRole();
    const visual = resolveVisualForMood(state.role, state.mood, isBlinking);
    const customStates = { ...state.customPack.states };
    return {
      enabled: state.enabled,
      role: state.role,
      roleName: role.name,
      roleKind: role.kind,
      size: state.size,
      opacity: state.opacity,
      motion: state.motion,
      linkAi: state.linkAi,
      linkErr: state.linkErr,
      linkGit: state.linkGit,
      autoSleep: state.autoSleep,
      customImg: state.customImg,
      customPack: {
        name: state.customPack.name,
        autoRemoveBg: state.customPack.autoRemoveBg,
        states: customStates,
        count: Object.keys(customStates).length,
      },
      currentVisualSrc: visual.src || '',
      mood: state.mood,
      manualPos: state.manualPos ? { ...state.manualPos } : null,
      peek: state.peek,
      pomoActive: !!state.pomoTimer,
      pomoSec: state.pomoSec,
    };
  }

  function onStateChange(cb) {
    if (typeof cb !== 'function') return () => {};
    stateListeners.add(cb);
    return () => stateListeners.delete(cb);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hook);
  else hook();

  return {
    ROLES,
    PETS: ROLES,
    SLOT_DEFS,
    PREVIEW_MOODS,
    SIZE_MIN,
    SIZE_MAX,
    SIZE_DEFAULT,
    SIZE_STEP,
    SIZE_PRESETS,
    matchSlotFromName,
    resolveVisualForMood,
    removeWhiteBackground,
    speak,
    hook,
    setPet,
    selectRole: setPet,
    nextRole,
    setPetOn,
    toggleOn,
    isOn,
    setSize,
    adjustSize,
    resetSize,
    resetPosition,
    togglePeek,
    syncLayout: applyPosition,
    getSettings: getState,
    getState,
    updateSettings,
    setCustomPackMeta,
    setCustomPackSlot,
    clearCustomPackSlot,
    clearCustomPack,
    importCustomFiles,
    pickCustomImage,
    clearCustomImage,
    openSettings,
    openPackEditor,
    startPomodoro,
    stopPomodoro,
    togglePomodoro,
    getPomodoroState: () => ({ active: !!state.pomoTimer, seconds: state.pomoSec }),
    onAiState,
    onGitCommit,
    onStateChange,
    setMood,
    speakBubble,
    hideBubble,
    toLocalImageSrc,
    _setSleepDelay: (ms) => { sleepDelayMs = Math.max(10, Number(ms) || DEFAULT_SLEEP_MS); resetSleepTimer(); },
  };
})();
window.Pet = Pet;
