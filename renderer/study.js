// study.js —— 视频学习工作台（本地视频 + B 站联动 + 同步字幕流 + 截帧插笔记 + DSH/Antigravity 双向桥）
const StudyPanel = (() => {
  const LS_KEY = 'myide-study-state:v1';
  const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
  const STARTER_DRAWIO = `<mxfile host="MyIDE"><diagram id="study-arch" name="知识结构图"><mxGraphModel dx="1000" dy="620" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="827" pageHeight="1169"><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="n1" value="核心主题" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;" vertex="1" parent="1"><mxGeometry x="280" y="60" width="180" height="50" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>`;

  const state = {
    mode: 'local', // 'local' | 'bilibili'
    sourcePath: '',
    biliUrl: '',
    title: '',
    currentTime: 0,
    duration: 0,
    paused: true,
    speed: 1,
    cues: [], // [{ from, to, text }]
    subtitleSource: '',
    withFrame: true,
    notesRelPath: 'notes.md',
    diagramRelPath: 'study-diagram.drawio',
    filter: '',
    lastFrameRelPath: '',
  };

  let initialized = false;
  let visible = false;
  let biliPollTimer = null;
  let rootEl = null;
  let videoEl = null;
  let timelineEl = null;
  let timeEl = null;
  let playBtn = null;
  let speedBtn = null;
  let subListEl = null;
  let subMetaEl = null;
  let statusEl = null;
  let urlInputEl = null;
  let biliTitleEl = null;
  let biliMetaEl = null;
  let emptyVideoEl = null;
  let videoWrapEl = null;
  let biliCardEl = null;
  let withFrameCb = null;
  let listeners = new Set();

  function projectRoot() {
    return window.App?.root || '';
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
    if (/^(?:file:|blob:|https?:)/i.test(raw)) return raw;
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

    // 1. JSON（B 站字幕 { body: [...] } 或标准缓存 { cues: [...] } 或数组）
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

    // 2. SRT / WebVTT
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

    // 3. MyIDE browser-subtitles 行格式：[12.5 → 18.2] 字幕正文 或 [00:12] 正文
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

  function saveLocalMeta() {
    try {
      const key = LS_KEY + ':' + (projectRoot() || 'global');
      localStorage.setItem(key, JSON.stringify({
        mode: state.mode,
        sourcePath: state.sourcePath,
        biliUrl: state.biliUrl,
        title: state.title,
        currentTime: Math.round(state.currentTime),
        notesRelPath: state.notesRelPath,
        diagramRelPath: state.diagramRelPath,
        withFrame: state.withFrame,
      }));
    } catch {}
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
          notesRelPath: state.notesRelPath,
          diagramRelPath: state.diagramRelPath,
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
    } catch {}
  }

  async function loadProjectStudyFiles() {
    const root = projectRoot();
    state.cues = [];
    state.subtitleSource = '';
    try {
      const raw = localStorage.getItem(LS_KEY + ':' + (root || 'global'));
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved.mode === 'local' || saved.mode === 'bilibili') state.mode = saved.mode;
        state.sourcePath = saved.sourcePath || '';
        state.biliUrl = saved.biliUrl || '';
        state.title = saved.title || '';
        state.currentTime = Number(saved.currentTime) || 0;
        if (saved.notesRelPath) state.notesRelPath = saved.notesRelPath;
        if (saved.diagramRelPath) state.diagramRelPath = saved.diagramRelPath;
        if (typeof saved.withFrame === 'boolean') state.withFrame = saved.withFrame;
      }
    } catch {}

    if (root && window.myIDE?.fs?.readFile) {
      try {
        const srcRes = await window.myIDE.fs.readFile(joinPath(root, '.study/source.json'), 'utf8');
        if (srcRes && typeof srcRes.content === 'string') {
          const s = JSON.parse(srcRes.content);
          if (s.mode === 'local' || s.mode === 'bilibili') state.mode = s.mode;
          if (s.sourcePath) state.sourcePath = s.sourcePath;
          if (s.biliUrl) state.biliUrl = s.biliUrl;
          if (s.title) state.title = s.title;
          if (Number.isFinite(s.currentTime)) state.currentTime = s.currentTime;
          if (Number.isFinite(s.duration)) state.duration = s.duration;
        }
      } catch {}
      try {
        const trRes = await window.myIDE.fs.readFile(joinPath(root, '.study/transcript.json'), 'utf8');
        if (trRes && typeof trRes.content === 'string') {
          const cues = parseSubtitleText(trRes.content, 'json');
          if (cues.length) {
            state.cues = cues;
            state.subtitleSource = '.study/transcript.json';
          }
        }
      } catch {}
    }

    if (state.mode === 'local' && state.sourcePath && videoEl) {
      videoEl.src = toFileUrl(state.sourcePath);
      videoEl.classList.add('ready');
    }
    syncUi();
    renderTranscript();
    notify();
  }

  function syncUi() {
    if (!rootEl || typeof document === 'undefined' || !rootEl.isConnected) return;
    rootEl.querySelectorAll('.study-seg-btn').forEach((b) => {
      const act = b.dataset.studyMode === state.mode;
      b.classList.toggle('active', act);
      b.setAttribute('aria-pressed', String(act));
    });
    if (videoWrapEl) videoWrapEl.classList.toggle('hidden', state.mode !== 'local');
    if (biliCardEl) biliCardEl.classList.toggle('hidden', state.mode !== 'bilibili');
    if (emptyVideoEl) emptyVideoEl.classList.toggle('hidden', !!state.sourcePath);
    if (urlInputEl && document.activeElement !== urlInputEl) {
      urlInputEl.value = state.mode === 'bilibili' ? state.biliUrl : state.sourcePath;
      urlInputEl.placeholder = state.mode === 'bilibili'
        ? '粘贴 B 站 BV 链接，回车在内置浏览器打开…'
        : '选择或拖入本地 MP4 / WebM 视频…';
    }
    if (biliTitleEl) biliTitleEl.textContent = state.title || '尚未同步 B 站视频';
    if (biliMetaEl) {
      biliMetaEl.textContent = state.biliUrl
        ? `当前进度 ${formatTime(state.currentTime)} / ${formatTime(state.duration)}`
        : '先在内置浏览器打开 B 站课程页，再点「同步当前页」';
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
      playBtn.textContent = state.paused ? '播放' : '暂停';
    }
    if (speedBtn) {
      speedBtn.textContent = state.speed.toFixed(state.speed % 1 === 0 ? 1 : 2) + 'x';
    }
    if (withFrameCb) withFrameCb.checked = !!state.withFrame;
    highlightActiveCue();
  }

  function highlightActiveCue() {
    if (!subListEl || !state.cues.length) return;
    const activeIdx = findActiveCueIndex(state.currentTime);
    subListEl.querySelectorAll('.study-cue').forEach((el) => {
      const isAct = Number(el.dataset.idx) === activeIdx;
      el.classList.toggle('active', isAct);
    });
  }

  function renderTranscript() {
    if (!subListEl || typeof document === 'undefined' || !subListEl.isConnected) return;
    subListEl.replaceChildren();
    const kw = String(state.filter || '').trim().toLowerCase();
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
      txt.textContent = cue.text;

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
      row.onclick = () => { void seek(cue.from); };
      subListEl.appendChild(row);
    }

    if (!shown) {
      const empty = document.createElement('div');
      empty.className = 'study-sub-empty';
      empty.textContent = state.cues.length
        ? '未搜索到匹配的字幕片段'
        : '暂无字幕：B 站视频可点「提取字幕」，本地视频可导入 .srt/.vtt，或让 AI 调本地 Whisper 转写到 .study/transcript.json';
      subListEl.appendChild(empty);
    }

    if (subMetaEl) {
      subMetaEl.textContent = state.cues.length
        ? `${shown}/${state.cues.length} 段`
        : '无字幕';
    }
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
    state.mode = 'local';
    state.sourcePath = target;
    state.title = target.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
    state.currentTime = 0;
    state.paused = true;
    if (videoEl) {
      videoEl.src = toFileUrl(target);
      videoEl.classList.add('ready');
    }

    // 自动探测同目录同名字幕（.srt / .vtt / .json）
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

    syncUi();
    renderTranscript();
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
    state.cues = cues;
    state.subtitleSource = target;
    if (!state.duration && cues.at(-1)?.to) state.duration = cues.at(-1).to;
    syncUi();
    renderTranscript();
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
    const res = await window.myIDE.study.biliState();
    if (!res?.ok) {
      if (!silent) setStatus(res?.error || '未检测到打开的 B 站视频页');
      return res || { ok: false, error: '未检测到 B 站视频' };
    }
    state.mode = 'bilibili';
    if (res.url) state.biliUrl = res.url;
    if (res.title) state.title = res.title.replace(/_哔哩哔哩_bilibili$/i, '').trim();
    if (Number.isFinite(res.currentTime)) state.currentTime = res.currentTime;
    if (Number.isFinite(res.duration) && res.duration > 0) state.duration = res.duration;
    if (typeof res.paused === 'boolean') state.paused = res.paused;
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
    const targetUrl = String(urlOverride || state.biliUrl || '').trim();
    setStatus('正在提取 B 站字幕…');
    const res = await window.myIDE.study.biliSubtitles(targetUrl || undefined, language || undefined);
    if (!res?.ok) {
      const msg = res?.error || '提取 B 站字幕失败（请确认内置浏览器已登录且视频含 CC/AI 字幕）';
      setStatus(msg);
      MI.toast(msg, 'err');
      return { ok: false, error: msg, errorCode: res?.errorCode };
    }
    const cues = Array.isArray(res.cues) && res.cues.length
      ? res.cues
      : parseSubtitleText(res.text || '', '');
    if (!cues.length) {
      setStatus('未获取到有效字幕条目');
      return { ok: false, error: '未获取到有效字幕条目' };
    }
    state.mode = 'bilibili';
    if (res.video?.url) state.biliUrl = res.video.url;
    if (res.video?.title) state.title = res.video.title;
    if (Number.isFinite(res.video?.duration) && res.video.duration > 0) state.duration = res.video.duration;
    state.cues = cues;
    state.subtitleSource = res.video?.url || targetUrl || 'bilibili';
    syncUi();
    renderTranscript();
    await persistStudyCache();
    setStatus(`已提取 B 站字幕（${cues.length} 段）并缓存至 .study/transcript.json`);
    notify();
    return { ok: true, count: cues.length, language: res.language, video: res.video };
  }

  async function openBilibiliUrl(rawUrl) {
    const u = String(rawUrl || state.biliUrl || '').trim();
    if (!u) return { ok: false, error: '请输入 B 站视频地址' };
    const fullUrl = /^https?:\/\//i.test(u)
      ? u
      : /^BV[0-9A-Za-z]{10}/.test(u)
        ? `https://www.bilibili.com/video/${u}`
        : `https://${u}`;
    state.mode = 'bilibili';
    state.biliUrl = fullUrl;
    syncUi();
    saveLocalMeta();
    if (window.BrowserPanel?.openUrl) {
      window.App?.showTool?.('browser');
      window.BrowserPanel.openUrl(fullUrl);
    } else if (window.App?.showTool) {
      window.App.showTool('browser');
    }
    setStatus('已在内置浏览器打开，加载后点「同步当前页」或「提取字幕」');
    return { ok: true, url: fullUrl };
  }

  async function seek(seconds, { pause } = {}) {
    const target = Math.max(0, Number(seconds) || 0);
    state.currentTime = state.duration > 0 ? Math.min(state.duration, target) : target;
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
    const activeRow = subListEl?.querySelector('.study-cue.active');
    if (activeRow) {
      try { activeRow.scrollIntoView({ block: 'nearest' }); } catch {}
    }
    saveLocalMeta();
    notify();
    return { ok: true, currentTime: state.currentTime, timeLabel: formatTime(state.currentTime) };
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
      } catch (e) {
        return { ok: false, error: '保存截帧失败：' + (e?.message || e) };
      }
    }
    notify();
    return { ok: true, seconds: sec, timeLabel: label, relPath, absPath, dataUrl };
  }

  async function ensureNotesFile() {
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
    if (window.Viewer?.openFile) await window.Viewer.openFile(targetAbs);
    return targetAbs;
  }

  async function appendMarkdownSnippet(snippet) {
    const targetAbs = await ensureNotesFile();
    if (!targetAbs || !window.myIDE?.fs?.readFile || !window.myIDE?.fs?.writeFile) return false;
    const cm = window.Viewer?.cm;
    if (cm?.view && window.Viewer?.activeTab?.path === targetAbs) {
      const docLen = cm.view.state.doc.length;
      const prefix = docLen > 0 && !cm.view.state.sliceDoc(Math.max(0, docLen - 2), docLen).endsWith('\n\n') ? '\n\n' : '';
      cm.view.dispatch({ changes: { from: docLen, insert: prefix + snippet + '\n' } });
      return true;
    }
    const cur = await window.myIDE.fs.readFile(targetAbs, 'utf8');
    const base = typeof cur?.content === 'string' ? cur.content : '';
    const next = base + (base.endsWith('\n\n') || !base ? '' : '\n\n') + snippet + '\n';
    await window.myIDE.fs.writeFile(targetAbs, next, 'utf8');
    if (window.Viewer?.openFile) await window.Viewer.openFile(targetAbs);
    return true;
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
    const ok = await appendMarkdownSnippet(snippet);
    if (ok) setStatus(`已将 ${cap.timeLabel} 截帧插入笔记`);
    return { ...cap, inserted: ok };
  }

  async function insertQuoteIntoNotes(cue) {
    if (!cue) return false;
    const sec = Math.floor(cue.from);
    const label = formatTime(sec);
    const ok = await appendMarkdownSnippet(`- [${label}](#study-seek=${sec}) ${cue.text}`);
    if (ok) setStatus(`已插入 ${label} 字幕摘录`);
    return ok;
  }

  async function openOrCreateArtifact(relPathOrKind) {
    const root = projectRoot();
    if (!root) {
      MI.toast('请先打开项目目录', 'err');
      return { ok: false, error: '请先打开项目目录' };
    }
    if (relPathOrKind === 'notes') {
      const abs = await ensureNotesFile();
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

  function renderPanelDom() {
    rootEl = document.getElementById('panel-study');
    if (!rootEl || rootEl.dataset.studyMounted === '1') return;
    rootEl.dataset.studyMounted = '1';
    rootEl.innerHTML = `
      <div class="study-head">
        <span class="study-head-title">学习工作台</span>
        <span class="study-head-acts">
          <button type="button" class="study-mini-btn" id="study-btn-import" title="导入本地 MP4 / WebM 视频">导入视频</button>
          <button type="button" class="study-mini-btn" id="study-btn-sub" title="导入 .srt / .vtt / JSON 字幕">字幕</button>
        </span>
      </div>
      <div class="study-mode-bar">
        <div class="study-seg" role="group" aria-label="视频来源">
          <button type="button" class="study-seg-btn active" data-study-mode="local" aria-pressed="true">本地视频</button>
          <button type="button" class="study-seg-btn" data-study-mode="bilibili" aria-pressed="false">B 站联动</button>
        </div>
        <div class="study-artifact-btns">
          <button type="button" class="study-mini-btn" id="study-open-notes" title="打开或新建 notes.md">笔记</button>
          <button type="button" class="study-mini-btn" id="study-open-drawio" title="打开或新建 .drawio 图表">图表</button>
        </div>
      </div>
      <div class="study-source-box">
        <div class="study-url-row">
          <input type="text" class="study-url-input" id="study-url-input" spellcheck="false" autocomplete="off" placeholder="选择或拖入本地 MP4 / WebM 视频…">
          <button type="button" class="study-mini-btn" id="study-url-go">打开</button>
        </div>
        <div class="study-video-wrap" id="study-video-wrap">
          <video id="study-video" playsinline></video>
          <div class="study-video-empty" id="study-video-empty">
            <div>拖入 MP4 / WebM 视频或点击「导入视频」</div>
            <div style="opacity:.75">中栏直接记 notes.md / 画 .drawio · 右栏 DSH / 反重力随时追问</div>
          </div>
        </div>
        <div class="study-bili-card hidden" id="study-bili-card">
          <div class="study-bili-title" id="study-bili-title">尚未同步 B 站视频</div>
          <div class="study-bili-meta" id="study-bili-meta">先在内置浏览器打开 B 站课程页，再点「同步当前页」</div>
          <div class="study-bili-btns">
            <button type="button" class="study-mini-btn" id="study-bili-sync">同步当前页</button>
            <button type="button" class="study-mini-btn accent" id="study-bili-fetch-sub">提取 B 站字幕</button>
          </div>
        </div>
        <div class="study-player-bar">
          <input type="range" class="study-timeline" id="study-timeline" min="0" max="100" step="1" value="0" aria-label="视频进度">
          <div class="study-ctrl-row">
            <div class="study-ctrl-left">
              <button type="button" class="study-mini-btn" id="study-play">播放</button>
              <button type="button" class="study-mini-btn" id="study-speed" title="切换播放倍速">1.0x</button>
              <span class="study-time" id="study-time">00:00 / 00:00</span>
            </div>
            <div class="study-ctrl-right">
              <button type="button" class="study-mini-btn" id="study-snap" title="截取当前画面并写入 notes.md">截帧</button>
            </div>
          </div>
        </div>
      </div>
      <div class="study-ai-bar">
        <div class="study-ai-row">
          <button type="button" class="study-mini-btn accent" id="study-ask-seg" title="携带当前前后 45s 字幕与画面发给右侧 AI">问这一段</button>
          <button type="button" class="study-mini-btn" id="study-ai-more" title="总结 / 生成 .drawio / 交互演示 / 费曼出题 / Whisper 转写">AI 产出 ▾</button>
          <label class="study-ai-opt" title="提问时自动截取当前视频帧发给 AI">
            <input type="checkbox" id="study-with-frame" checked>
            附画面
          </label>
        </div>
      </div>
      <div class="study-sub-head">
        <span class="study-sub-meta" id="study-sub-meta">无字幕</span>
        <input type="search" class="study-sub-search" id="study-sub-search" placeholder="搜索字幕…" aria-label="搜索字幕">
      </div>
      <div class="study-sub-list" id="study-sub-list"></div>
      <div class="study-status-bar">
        <span id="study-status">就绪</span>
      </div>
    `;

    videoEl = rootEl.querySelector('#study-video');
    timelineEl = rootEl.querySelector('#study-timeline');
    timeEl = rootEl.querySelector('#study-time');
    playBtn = rootEl.querySelector('#study-play');
    speedBtn = rootEl.querySelector('#study-speed');
    subListEl = rootEl.querySelector('#study-sub-list');
    subMetaEl = rootEl.querySelector('#study-sub-meta');
    statusEl = rootEl.querySelector('#study-status');
    urlInputEl = rootEl.querySelector('#study-url-input');
    biliTitleEl = rootEl.querySelector('#study-bili-title');
    biliMetaEl = rootEl.querySelector('#study-bili-meta');
    emptyVideoEl = rootEl.querySelector('#study-video-empty');
    videoWrapEl = rootEl.querySelector('#study-video-wrap');
    biliCardEl = rootEl.querySelector('#study-bili-card');
    withFrameCb = rootEl.querySelector('#study-with-frame');

    rootEl.querySelectorAll('.study-seg-btn').forEach((btn) => {
      btn.onclick = () => {
        state.mode = btn.dataset.studyMode === 'bilibili' ? 'bilibili' : 'local';
        syncUi();
        saveLocalMeta();
        if (state.mode === 'bilibili') void syncFromBilibili({ silent: true });
      };
    });

    rootEl.querySelector('#study-btn-import').onclick = () => { void importLocalVideo(); };
    rootEl.querySelector('#study-btn-sub').onclick = () => { void importSubtitleFile(); };
    rootEl.querySelector('#study-open-notes').onclick = () => { void openOrCreateArtifact('notes'); };
    rootEl.querySelector('#study-open-drawio').onclick = () => { void openOrCreateArtifact('drawio'); };
    rootEl.querySelector('#study-bili-sync').onclick = () => { void syncFromBilibili(); };
    rootEl.querySelector('#study-bili-fetch-sub').onclick = () => { void fetchBilibiliSubtitles(); };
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
      if (state.mode === 'bilibili' || /^https?:\/\/|bilibili\.com|^BV[0-9A-Za-z]{10}/i.test(val)) {
        void openBilibiliUrl(val);
      } else {
        void importLocalVideo(val);
      }
    };
    rootEl.querySelector('#study-url-go').onclick = goSource;
    urlInputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') goSource(); });

    playBtn.onclick = () => {
      if (state.mode === 'local' && videoEl && state.sourcePath) {
        if (videoEl.paused) void videoEl.play?.();
        else videoEl.pause();
      } else if (state.mode === 'bilibili') {
        void seek(state.currentTime, { pause: !state.paused });
      }
    };

    speedBtn.onclick = () => {
      const idx = (SPEEDS.indexOf(state.speed) + 1) % SPEEDS.length;
      state.speed = SPEEDS[idx];
      if (videoEl) videoEl.playbackRate = state.speed;
      syncUi();
    };

    timelineEl.addEventListener('input', () => {
      void seek(Number(timelineEl.value) || 0);
    });

    rootEl.querySelector('#study-sub-search').addEventListener('input', (e) => {
      state.filter = e.target.value || '';
      renderTranscript();
    });

    videoEl.addEventListener('loadedmetadata', () => {
      state.duration = Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
      if (state.currentTime > 0 && state.currentTime < state.duration) {
        try { videoEl.currentTime = state.currentTime; } catch {}
      }
      syncUi();
    });
    videoEl.addEventListener('timeupdate', () => {
      state.currentTime = videoEl.currentTime || 0;
      syncUi();
    });
    videoEl.addEventListener('play', () => { state.paused = false; syncUi(); });
    videoEl.addEventListener('pause', () => { state.paused = true; syncUi(); saveLocalMeta(); });

    // 支持直接拖入本地视频或字幕文件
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

  function syncVisible(isVisible) {
    visible = !!isVisible;
    clearInterval(biliPollTimer);
    biliPollTimer = null;
    if (visible && state.mode === 'bilibili') {
      void syncFromBilibili({ silent: true });
      biliPollTimer = setInterval(() => {
        if (visible && state.mode === 'bilibili') void syncFromBilibili({ silent: true });
      }, 1500);
    }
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
      totalCues: state.cues.length,
      subtitleSource: state.subtitleSource,
      activeCue: activeCue ? { from: activeCue.from, to: activeCue.to, time: formatTime(activeCue.from), text: activeCue.text } : null,
      notesRelPath: state.notesRelPath,
      diagramRelPath: state.diagramRelPath,
      transcriptCachePath: '.study/transcript.json',
      lastFrameRelPath: state.lastFrameRelPath,
      projectRoot: projectRoot(),
    };
  }

  function init() {
    if (initialized) return;
    initialized = true;
    renderPanelDom();
    void loadProjectStudyFiles();

    // 全局拦截 #study-seek=<秒> / study://seek/<秒> 时间戳点击（Markdown 预览 & AI 回复共用）
    document.addEventListener('click', (e) => {
      const a = e.target?.closest?.('a[href]');
      if (!a) return;
      const href = a.getAttribute('href') || '';
      const m = /^(?:#study-seek=|study:\/\/seek\/)(\d+(?:\.\d+)?)/i.exec(href);
      if (!m) return;
      e.preventDefault();
      e.stopPropagation();
      void seekFromLink(Number(m[1]));
    }, true);

    // 监听外部 Agent（DSH / Antigravity CLI）写入 .study/transcript.json 后自动刷新字幕流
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
    onProjectChange: () => { void loadProjectStudyFiles(); },
    importLocalVideo,
    importSubtitleFile,
    parseSubtitleText,
    syncFromBilibili,
    fetchBilibiliSubtitles,
    openBilibiliUrl,
    seek,
    seekFromLink,
    captureFrame,
    insertFrameIntoNotes,
    insertQuoteIntoNotes,
    openOrCreateArtifact,
    getTranscriptSlice,
    askAi,
    getState,
    formatTime,
    onChange: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
  };
})();
window.StudyPanel = StudyPanel;
