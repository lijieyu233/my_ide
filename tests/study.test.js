// tests/study.test.js —— 学习工作台（视频/B站小窗停靠/课程目录产物管理/字幕大纲/三栏布局 + AiWorkbench + MCP）测试
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { JSDOM } = require('jsdom');
const { createProjectMcp, projectTreeToolName } = require('../src/main/antigravity/antigravity-project-mcp');
const { createService: createTabViewService } = require('../src/main/browser/browser-tab-views');
const { createService: createPopoutService } = require('../src/main/study/study-popout');

const readRenderer = (file) => fs.readFileSync(path.join(__dirname, '../renderer', file), 'utf8');
const readRoot = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
let passed = 0;

function createFixture(options = {}) {
  const dom = new JSDOM(readRenderer('index.html'), {
    url: 'https://study.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;
  const files = new Map();
  const binaryFiles = new Map();
  const openedFiles = [];
  const toasts = [];
  const aiCalls = [];
  const biliSeeks = [];
  const biliRates = [];
  const biliSubCalls = [];
  const biliDockCalls = [];
  const browserCalls = [];
  const shellCalls = [];
  const openProjectCalls = [];
  const openFolderCalls = [];
  const watchRootCalls = [];
  const fsChangedCbs = [];
  const studyFsChangedCbs = [];
  const onBiliDockKeyCbs = [];
  const popoutCalls = [];
  const onPopoutStateCbs = [];
  const onPopoutClosedCbs = [];
  let biliStateCalls = 0;
  let workbenchLayout = 'default';

  files.set('D:\\courses\\lecture1.srt', [
    '1',
    '00:00:10,000 --> 00:00:18,500',
    '为什么 RNN 会出现长距离遗忘？',
    '',
    '2',
    '00:05:35,000 --> 00:05:45,000',
    'Query 和 Key 做点积得到注意力分数。',
    '',
    '3',
    '00:09:15,000 --> 00:09:24,000',
    '除以根号 dk 防止 Softmax 梯度消失。',
  ].join('\n'));

  const normKey = (p) => String(p || '').replace(/\//g, '\\').toLowerCase();
  const fakePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2m8AAAAASUVORK5CYII=';

  if (w.HTMLMediaElement?.prototype) {
    w.HTMLMediaElement.prototype.play = function () {
      Object.defineProperty(this, 'paused', { value: false, configurable: true });
      this.dispatchEvent(new w.Event('play'));
      return Promise.resolve();
    };
    w.HTMLMediaElement.prototype.pause = function () {
      Object.defineProperty(this, 'paused', { value: true, configurable: true });
      this.dispatchEvent(new w.Event('pause'));
    };
    w.HTMLMediaElement.prototype.requestPictureInPicture = async function () {
      this._pipActive = true;
      return {};
    };
  }

  w.MI = { toast: (...args) => toasts.push(args) };
  w.App = {
    root: 'D:\\study_proj',
    tool: 'project',
    toolOpts: null,
    showTool(name, opts) {
      this.tool = name;
      this.toolOpts = opts || null;
    },
    backToEditor() {
      if (this.tool === 'browser') this.tool = null;
    },
    getTool() { return this.tool; },
    getPageContext() { return { id: 'project', projectContext: true }; },
    showAi() { this.aiOpen = true; },
    async openProject(p) {
      openProjectCalls.push(p);
      this.root = p;
      await w.StudyPanel?.onProjectChange?.(p);
      return true;
    },
    getWorkbenchLayout() { return workbenchLayout; },
    setWorkbenchLayout(next) {
      workbenchLayout = next || 'default';
      if (workbenchLayout === 'default') delete d.body.dataset.workbenchLayout;
      else d.body.dataset.workbenchLayout = workbenchLayout;
      try { w.localStorage.setItem('myide-workbench-layout:v1', workbenchLayout); } catch {}
      w.StudyPanel?.syncDockBounds?.();
      return workbenchLayout;
    },
  };
  w.BrowserPanel = {
    tabs: [{ id: 'tab-bing', url: 'https://www.bing.com' }],
    activeTabId: 'tab-bing',
    go(url) { browserCalls.push({ op: 'go', url }); },
    newTab(url) { browserCalls.push({ op: 'newTab', url }); },
    activateTab(id) { browserCalls.push({ op: 'activateTab', id }); },
  };
  w.Viewer = {
    activeTab: null,
    async openFile(p) {
      openedFiles.push(p);
      this.activeTab = { id: 'tab-1', path: p, name: p.split(/[\\/]/).pop() };
      if (w.App.tool === 'browser') w.App.backToEditor();
      return true;
    },
  };
  w.AiPanel = {
    askWithStudyContext(payload) {
      aiCalls.push(payload);
      return true;
    },
  };
  w.myIDE = {
    shell: {
      showInFolder: (p) => shellCalls.push(p),
    },
    fs: {
      openFolder: async (purpose) => {
        openFolderCalls.push(purpose);
        if (options.openFolderOverride) return options.openFolderOverride(purpose);
        return options.pickedFolder ?? 'D:\\MyStudyLib';
      },
      mkdir: async () => ({ ok: true }),
      readDir: async (dir) => {
        const prefix = normKey(dir).replace(/\\+$/, '') + '\\';
        const seen = new Set();
        const out = [];
        for (const map of [files, binaryFiles]) {
          for (const key of map.keys()) {
            if (key.startsWith(prefix)) {
              const name = key.slice(prefix.length);
              if (name && !name.includes('\\') && !seen.has(name)) {
                seen.add(name);
                out.push({ name, type: 'file', path: dir + '\\' + name, mtime: Date.now() });
              }
            }
          }
        }
        return out;
      },
      readFile: async (p) => {
        const hit = files.get(normKey(p)) ?? files.get(p);
        if (hit === undefined) return { error: 'ENOENT' };
        return { content: hit };
      },
      writeFile: async (p, content) => {
        files.set(normKey(p), String(content));
        return { ok: true };
      },
      writeBinary: async (p, b64) => {
        binaryFiles.set(normKey(p), b64);
        return { ok: true };
      },
      onChanged: (cb) => { if (typeof cb === 'function') fsChangedCbs.push(cb); },
    },
    study: {
      pickVideo: async () => 'D:\\courses\\lecture1.mp4',
      pickSubtitle: async () => 'D:\\courses\\lecture1.srt',
      biliState: async () => {
        biliStateCalls++;
        if (options.biliStateOverride) return options.biliStateOverride(biliStateCalls);
        return {
          ok: true,
          url: 'https://www.bilibili.com/video/BV1Test123456/?p=1',
          title: 'Transformer 原理精讲_哔哩哔哩_bilibili',
          currentTime: 340,
          duration: 720,
          paused: false,
          playbackRate: 1,
          hasVideo: true,
        };
      },
      biliSeek: async (sec, pause, rate) => {
        biliSeeks.push({ sec, pause, rate });
        return { ok: true, currentTime: sec, duration: 720, paused: !!pause, playbackRate: rate ?? 1 };
      },
      biliRate: async (rate) => {
        biliRates.push(rate);
        return { ok: true, playbackRate: rate, currentTime: 340, paused: false };
      },
      biliSubtitles: async (url, language) => {
        biliSubCalls.push({ url, language });
        if (options.biliSubOverride) return options.biliSubOverride(url, language);
        const lang = language || 'ai-zh';
        const cues = lang === 'en'
          ? [
              { from: 18, to: 26, text: 'RNN sequential processing causes long-range decay.' },
              { from: 335, to: 348, text: 'Scale dot product of Q and K by sqrt(dk).' },
            ]
          : [
              { from: 18, to: 26, text: 'RNN 串行处理导致长程衰减。' },
              { from: 335, to: 348, text: 'Q 和 K 点积后再除以根号 dk。' },
              { from: 558, to: 570, text: 'Softmax 权重对 Value 加权求和。' },
            ];
        return {
          ok: true,
          video: { url: url || 'https://www.bilibili.com/video/BV1Test123456/?p=1', title: 'Transformer 原理精讲', duration: 720 },
          language: lang,
          languages: [
            { id: 'ai-zh', name: '中文（自动）' },
            { id: 'en', name: 'English' },
          ],
          cues,
        };
      },
      biliCapture: async () => ({ ok: true, dataUrl: fakePng, width: 640, height: 360 }),
      biliDockMount: async (rect) => {
        biliDockCalls.push({ op: 'mount', rect });
        return { ok: true };
      },
      biliDockBounds: async (rect) => {
        biliDockCalls.push({ op: 'bounds', rect });
        return { ok: true };
      },
      biliDockRefresh: async () => {
        biliDockCalls.push({ op: 'refresh' });
        return { ok: true };
      },
      biliDockHide: async () => {
        biliDockCalls.push({ op: 'hide' });
        return { ok: true };
      },
      onBiliDockKey: (cb) => { if (typeof cb === 'function') onBiliDockKeyCbs.push(cb); },
      popoutOpen: async (payload) => {
        popoutCalls.push({ op: 'open', payload });
        if (options.popoutOpenOverride) return options.popoutOpenOverride(payload);
        return { ok: true, open: true, mode: payload?.mode || 'local', pinned: payload?.pinned ?? true };
      },
      popoutClose: async (opts) => {
        popoutCalls.push({ op: 'close', opts });
        return { ok: true };
      },
      popoutPin: async (pinned) => {
        popoutCalls.push({ op: 'pin', pinned });
        return { ok: true, pinned: !!pinned };
      },
      popoutSync: async (payload) => {
        popoutCalls.push({ op: 'sync', payload });
        return { ok: true };
      },
      onPopoutState: (cb) => {
        if (typeof cb === 'function') onPopoutStateCbs.push(cb);
        return () => {};
      },
      onPopoutClosed: (cb) => {
        if (typeof cb === 'function') onPopoutClosedCbs.push(cb);
        return () => {};
      },
      watchRoot: async (dir) => {
        watchRootCalls.push(dir);
        return { ok: true, watching: dir };
      },
      onFsChanged: (cb) => {
        if (typeof cb === 'function') studyFsChangedCbs.push(cb);
        return () => {};
      },
    },
    ai: {
      workbenchVerify: async () => ({ ok: true }),
    },
  };

  if (!w.crypto?.subtle) {
    Object.defineProperty(w, 'crypto', {
      value: {
        randomUUID: () => crypto.randomUUID(),
        subtle: {
          digest: async (_alg, data) => crypto.createHash('sha256').update(Buffer.from(data)).digest(),
        },
      },
    });
  }

  if (!options.freshLibrary) {
    w.localStorage.setItem('myide-study-library-mode:v1', options.libraryMode ?? 'project');
    if (options.libraryRoot) {
      w.localStorage.setItem('myide-study-library-root:v1', options.libraryRoot);
    }
  }

  for (const file of ['ai-workbench-tools.js', 'ai-workbench.js', 'study.js', 'ai-workbench-study.js']) {
    w.eval(readRenderer(file));
  }
  w.StudyPanel.init();

  const miniSlot = d.getElementById('study-bili-mini-slot');
  if (miniSlot) {
    miniSlot.getBoundingClientRect = () => ({ left: 46, top: 140, width: 310, height: 174, right: 356, bottom: 314 });
  }
  const contentEl = d.getElementById('content');
  if (contentEl) {
    contentEl.getBoundingClientRect = () => ({ left: 340, top: 38, width: 960, height: 800, right: 1300, bottom: 838 });
  }
  const centerStage = d.getElementById('study-center-stage');
  const getCenterStageHeight = () => {
    if (!centerStage) return 336;
    const h = Number.parseFloat(centerStage.style.height);
    return Number.isFinite(h) && h > 0 ? h : 336;
  };
  if (centerStage) {
    centerStage.getBoundingClientRect = () => {
      const h = getCenterStageHeight();
      return { left: 340, top: 38, width: 960, height: h, right: 1300, bottom: 38 + h };
    };
  }
  const centerSlot = d.getElementById('study-center-slot');
  if (centerSlot) {
    centerSlot.getBoundingClientRect = () => {
      const slotH = Math.max(0, getCenterStageHeight() - 28);
      return { left: 340, top: 66, width: 960, height: slotH, right: 1300, bottom: 66 + slotH };
    };
  }

  return {
    w, d, files, binaryFiles, openedFiles, toasts, aiCalls, biliSeeks, biliRates,
    biliSubCalls, biliDockCalls, popoutCalls, browserCalls, shellCalls, openProjectCalls, openFolderCalls, watchRootCalls,
    getBiliStateCalls: () => biliStateCalls,
    triggerFsChanged: (info) => fsChangedCbs.forEach((cb) => cb(info)),
    triggerStudyFsChanged: (info) => studyFsChangedCbs.forEach((cb) => cb(info)),
    triggerBiliDockKey: (key) => onBiliDockKeyCbs.forEach((cb) => cb(key)),
    triggerPopoutState: (st) => onPopoutStateCbs.forEach((cb) => cb(st)),
    triggerPopoutClosed: (info) => onPopoutClosedCbs.forEach((cb) => cb(info)),
    normKey, close: () => { w.StudyPanel.syncVisible(false); w.close(); },
  };
}

async function runTest(name, fn, options) {
  const f = createFixture(options);
  try {
    await fn(f);
    passed++;
    console.log('PASS ' + name);
  } finally {
    f.close();
  }
}

(async () => {
  await runTest('字幕解析器支持 SRT / WebVTT / B 站 JSON / 缓存 JSON / 行时间轴', async ({ w }) => {
    const parse = w.StudyPanel.parseSubtitleText;
    const srt = parse('1\n00:01:02,500 --> 00:01:06,000\n第一行\n第二行', 'srt');
    assert.equal(srt.length, 1);
    assert.equal(srt[0].from, 62.5);
    assert.equal(srt[0].text, '第一行 第二行');

    const vtt = parse('WEBVTT\n\n02:10.000 --> 02:15.500\nWebVTT 正文', 'vtt');
    assert.equal(vtt.length, 1);
    assert.equal(vtt[0].from, 130);

    const biliJson = parse(JSON.stringify({ body: [{ from: 12.2, to: 16.8, content: 'B站字幕内容' }] }), 'json');
    assert.equal(biliJson.length, 1);
    assert.equal(biliJson[0].text, 'B站字幕内容');

    const lines = parse('[18.5 → 24] 行式时间轴字幕', '');
    assert.equal(lines.length, 1);
    assert.equal(lines[0].from, 18.5);
  });

  await runTest('本地视频导入自动识别同名字幕、课程隔离落盘，点击时间戳回跳视频', async ({ w, d, files, normKey }) => {
    const res = await w.StudyPanel.importLocalVideo();
    assert.equal(res.ok, true);
    assert.equal(res.cues, 3, '自动识别同目录同名 .srt');
    assert.equal(res.courseDir, 'study/lecture1');
    assert(files.has(normKey('D:\\study_proj\\study\\lecture1\\transcript.json')), '字幕落盘到课程独立目录');
    assert(files.has(normKey('D:\\study_proj\\.study\\transcript.json')), '同时保留 .study/transcript.json 活动课程镜像');
    assert(files.has(normKey('D:\\study_proj\\.study\\source.json')), '保存学习源元数据到 .study/source.json');

    const link = d.createElement('a');
    link.href = '#study-seek=340';
    link.textContent = '05:40';
    d.body.appendChild(link);
    link.click();
    assert.equal(w.App.tool, 'study', '点击时间戳切到学习工作台');
    assert.equal(w.StudyPanel.getState().currentTime, 340, '精准跳播到 340 秒');
    assert.equal(w.StudyPanel.getState().activeCue.text, 'Query 和 Key 做点积得到注意力分数。');
  });

  await runTest('B 站联动同步进度、倍速同步、多语言切换、课程内相对截帧与主区/小窗切换', async ({ w, d, files, binaryFiles, aiCalls, biliSeeks, biliRates, biliSubCalls, browserCalls, normKey }) => {
    const syncRes = await w.StudyPanel.syncFromBilibili();
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.mode, 'bilibili');
    assert.equal(syncRes.title, 'Transformer 原理精讲');
    assert.equal(syncRes.courseDir, 'study/Transformer-原理精讲-123456');

    const subRes = await w.StudyPanel.fetchBilibiliSubtitles();
    assert.equal(subRes.ok, true);
    assert.equal(subRes.count, 3);

    const langSel = d.getElementById('study-bili-lang');
    assert(!langSel.classList.contains('hidden'), '有候选语言时展示语言选择器');
    assert.equal(langSel.options.length, 2);
    langSel.value = 'en';
    langSel.dispatchEvent(new w.Event('change', { bubbles: true }));
    await tick(10);
    assert.equal(biliSubCalls.at(-1).language, 'en');
    assert.equal(w.StudyPanel.getState().biliLanguage, 'en');
    assert.equal(w.StudyPanel.getState().totalCues, 2);

    d.getElementById('study-speed').click();
    await tick(5);
    assert.equal(biliRates.at(-1), 1.25, 'B 站倍速通过 biliRate 同步为 1.25x');
    assert.equal(w.StudyPanel.getState().speed, 1.25);

    await w.StudyPanel.seek(340, { pause: true });
    assert.equal(biliSeeks.at(-1).sec, 340);
    assert.equal(biliSeeks.at(-1).pause, true);

    const snap = await w.StudyPanel.insertFrameIntoNotes();
    assert.equal(snap.ok, true);
    assert.equal(snap.inserted, true);
    assert(snap.relPath.startsWith('study/Transformer-原理精讲-123456/frames/frame-05-40-'), '截帧落盘到课程 frames 子目录');
    assert(binaryFiles.has(normKey('D:\\study_proj\\' + snap.relPath.replace(/\//g, '\\'))), '二进制 PNG 已写入');
    const notes = files.get(normKey('D:\\study_proj\\study\\Transformer-原理精讲-123456\\notes.md'));
    assert(notes.includes('![关键帧 05:40](frames/frame-05-40-'), '同课程 notes.md 插入相对路径 frames/... 保持整夹可迁移');
    assert(notes.includes('[05:40](#study-seek=340)'), 'notes.md 包含可点击时间戳');

    assert.equal(d.getElementById('study-bili-thumb'), null, 'C2 减法移除占高度的最近截帧大卡片');
    assert(!d.getElementById('study-frame-count').classList.contains('hidden'), '截帧后显示角标计数');
    assert.equal(d.getElementById('study-frame-count').textContent, '1');
    assert.equal(d.getElementById('study-open-last-frame').disabled, false);

    d.getElementById('study-open-video-btn').click();
    d.getElementById('study-open-bili-browser').click();
    assert.equal(w.App.tool, 'browser');
    assert.equal(w.App.toolOpts?.preserveSidebar, true);
    assert.equal(browserCalls.at(-1).op, 'newTab');

    await w.StudyPanel.askAi('explain');
    assert.equal(aiCalls.length, 1);
    assert(aiCalls[0].imageDataUrl.startsWith('data:image/png;base64,'), '提问附带当前帧画面');
    assert(aiCalls[0].attachment.content.includes('Scale dot product of Q and K'), '提问附带当前语种字幕上下文');
  });

  await runTest('B 站左上角小窗停靠：打开文件自动切小窗、浮层打开自动隐藏、关闭后恢复', async ({ w, d, biliDockCalls }) => {
    w.StudyPanel.syncVisible(true);
    await w.StudyPanel.syncFromBilibili();
    await w.StudyPanel.openBilibiliUrl('https://www.bilibili.com/video/BV1Test123456');
    assert.equal(w.App.tool, 'browser', '打开链接进入主区大窗');

    // 打开生成的笔记文件 -> 自动退出 browser 主区，且左上角小窗自动挂载
    await w.StudyPanel.openOrCreateArtifact('notes');
    await tick(30);
    assert.notEqual(w.App.tool, 'browser', '打开文件后中间主区让位给编辑器');
    assert(biliDockCalls.some((c) => c.op === 'mount' && c.rect.width === 310), '自动调用 biliDockMount 停靠到左上角小窗');
    assert.equal(w.StudyPanel.getState().biliDockMounted, true);

    // 浮层弹出时隐藏小窗防止遮挡穿模
    biliDockCalls.length = 0;
    d.getElementById('study-settings-btn').click();
    await tick(30);
    assert(biliDockCalls.some((c) => c.op === 'hide'), '浮层打开时自动调用 biliDockHide');
    assert.equal(w.StudyPanel.getState().biliDockMounted, false);

    // 关闭浮层后恢复小窗挂载
    biliDockCalls.length = 0;
    d.getElementById('panel-study').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick(30);
    assert(biliDockCalls.some((c) => c.op === 'mount'), '浮层关闭后自动恢复小窗停靠');

    // 切换为仅听音频（hidden）后隐藏小窗
    biliDockCalls.length = 0;
    w.StudyPanel.setBiliDock('hidden');
    await tick(30);
    assert(biliDockCalls.some((c) => c.op === 'hide'), '切为隐藏画面时摘除小窗');
    assert.equal(w.StudyPanel.getState().biliDock, 'hidden');
  });

  await runTest('移除套娃输入框与旧产物大弹窗，保留 setStudyBaseDir API 兼容且设置弹层集成课程文件入口', async ({ w, d, openedFiles, shellCalls, normKey }) => {
    await w.StudyPanel.importLocalVideo();
    assert.equal(d.getElementById('study-base-dir-input'), null, '彻底移除自定义根目录输入框');
    assert.equal(d.getElementById('study-base-dir-apply'), null, '彻底移除根目录应用按钮');
    assert.equal(d.getElementById('study-assets-btn'), null, '彻底移除旧产物图标按钮');
    assert.equal(d.getElementById('study-assets-pop'), null, '彻底移除重复的课程目录与产物大弹窗');

    w.StudyPanel.setStudyBaseDir('docs/courses');
    assert.equal(w.StudyPanel.getState().studyBaseDir, 'docs/courses');
    assert.equal(w.StudyPanel.getState().courseDir, 'docs/courses/lecture1');
    assert.equal(w.StudyPanel.getState().notesRelPath, 'docs/courses/lecture1/notes.md');

    d.getElementById('study-settings-btn').click();
    await tick(20);
    const settingsPop = d.getElementById('study-settings-pop');
    assert(!settingsPop.classList.contains('hidden'), '点击设置齿轮打开统一设置弹层');
    assert.equal(d.getElementById('study-settings-course-dir').textContent, 'docs/courses/lecture1');

    d.getElementById('study-open-demo').click();
    await tick(20);
    assert(openedFiles.at(-1).endsWith('docs\\courses\\lecture1\\demo.html'), '设置弹层一键创建并打开 demo.html');

    d.getElementById('study-settings-btn').click();
    d.getElementById('study-course-reveal').click();
    assert.equal(normKey(shellCalls.at(-1)), normKey('D:\\study_proj\\docs\\courses\\lecture1'), '设置弹层支持打开当前课程文件夹');
  });

  await runTest('字幕/大纲双视图切换、章节大纲解析高亮、快速分段与写入笔记', async ({ w, d, files, aiCalls, normKey }) => {
    await w.StudyPanel.importLocalVideo();
    // 1. 快速时间分段
    const quickRes = await w.StudyPanel.generateQuickOutline();
    assert.equal(quickRes.ok, true);
    assert(quickRes.count >= 1);
    assert.equal(w.StudyPanel.getState().subView, 'outline');
    assert(files.has(normKey('D:\\study_proj\\study\\lecture1\\outline.json')), '快速分段缓存至课程 outline.json');

    // 2. 加载 AI 章节大纲并按播放时间高亮对应章节
    const aiOutline = {
      title: 'lecture1',
      generatedBy: 'ai',
      sections: [
        { from: 0, to: 180, title: '一、RNN 痛点与长距衰减', summary: '回顾循环神经网络串行瓶颈', keywords: ['RNN'] },
        { from: 180, to: 420, title: '二、Q·K 点积注意力打分', summary: '计算 Query 与 Key 相似度', keywords: ['Query', 'Key'] },
        { from: 420, to: 600, title: '三、缩放因子与 Softmax', summary: '除以 sqrt(dk) 稳定梯度', keywords: ['Softmax'] },
      ],
    };
    files.set(normKey('D:\\study_proj\\study\\lecture1\\outline.json'), JSON.stringify(aiOutline));
    await w.StudyPanel.onProjectChange();
    await tick(20);
    w.StudyPanel.setSubView('outline');
    await w.StudyPanel.seek(340);

    const cards = [...d.querySelectorAll('.study-outline-card')];
    assert.equal(cards.length, 3, '渲染 3 个章节大纲卡片');
    assert(cards[1].classList.contains('active'), '播放到 340s 时高亮第二节大纲卡片');

    await w.StudyPanel.insertOutlineIntoNotes();
    const notes = files.get(normKey('D:\\study_proj\\study\\lecture1\\notes.md'));
    assert(notes.includes('二、Q·K 点积注意力打分') && notes.includes('#study-seek=180'), '大纲可一键带时间戳写入课程笔记');

    await w.StudyPanel.askAi('outline');
    assert(aiCalls.at(-1).prompt.includes('study/lecture1/outline.json'), 'AI 总结大纲指令明确写入课程 outline.json');
  });

  await runTest('三栏位置自由切换收拢至设置弹层（预设布局、持久化与 CSS/Resize 契约）', async ({ w, d, biliDockCalls }) => {
    await w.StudyPanel.syncFromBilibili();
    d.getElementById('study-settings-btn').click();
    const pop = d.getElementById('study-settings-pop');
    assert(!pop.classList.contains('hidden'));

    pop.querySelector('[data-layout-id="ai-center"]').click();
    assert.equal(d.body.dataset.workbenchLayout, 'ai-center', '切换为 学习左·AI中·文件右');
    assert.equal(w.localStorage.getItem('myide-workbench-layout:v1'), 'ai-center');
    assert.equal(w.StudyPanel.getState().workbenchLayout, 'ai-center');

    pop.querySelector('[data-layout-id="files-left"]').click();
    assert.equal(d.body.dataset.workbenchLayout, 'files-left', '切换为 文件左·AI中·学习右');

    pop.querySelector('[data-layout-id="study-right"]').click();
    assert.equal(d.body.dataset.workbenchLayout, 'study-right', '切换为 AI左·文件中·学习右');

    pop.querySelector('[data-layout-id="default"]').click();
    assert.equal(d.body.dataset.workbenchLayout, undefined, '恢复默认布局清除 data-workbench-layout');
    assert.equal(biliDockCalls.length >= 0, true);

    const stylesCss = readRenderer('styles.css');
    const appJs = readRenderer('app.js');
    const aiPanelJs = readRenderer('ai-panel.js');
    for (const preset of ['ai-center', 'files-left', 'study-right']) {
      assert(stylesCss.includes(`body[data-workbench-layout="${preset}"]`), `styles.css 包含 ${preset} 三栏排序规则`);
    }
    assert(/setWorkbenchLayout/.test(appJs), 'app.js 导出 setWorkbenchLayout');
    assert(/workbenchLayout/.test(aiPanelJs), 'ai-panel.js 拖拽宽度适配三栏位置切换');
  });

  await runTest('模式切换正确启停 B 站轮询（setMode API 兼容 + 自动识别来源切模式）', async ({ w, d, getBiliStateCalls }) => {
    await w.StudyPanel.importLocalVideo();
    w.StudyPanel.syncVisible(true);
    assert.equal(w.StudyPanel.getState().biliPolling, false, '本地模式下不启动 B 站轮询');
    assert.equal(d.querySelectorAll('.study-seg-btn').length, 0, '顶栏已移除手动本地/B站分段切换');

    const beforeCalls = getBiliStateCalls();
    w.StudyPanel.setMode('bilibili');
    await tick(10);
    assert.equal(w.StudyPanel.getState().mode, 'bilibili');
    assert.equal(w.StudyPanel.getState().biliPolling, true, '切到 B 站模式立即启动 biliPollTimer');
    assert(getBiliStateCalls() > beforeCalls, '切换模式后立即触发一次 biliState 同步');

    w.StudyPanel.setMode('local');
    assert.equal(w.StudyPanel.getState().mode, 'local');
    assert.equal(w.StudyPanel.getState().biliPolling, false, '切回本地模式立即停止 biliPollTimer');
  });

  await runTest('时间戳速记框 Enter 静默写入课程 notes.md，不弹成功 Toast 也不抢夺页面焦点', async ({ w, d, files, openedFiles, toasts, normKey }) => {
    await w.StudyPanel.importLocalVideo();
    await w.StudyPanel.seek(185);
    w.App.showTool('browser');
    const quickInput = d.getElementById('study-quick-note');
    quickInput.value = '这里讲了自注意力的缩放因子';
    quickInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await tick(15);

    const notes = files.get(normKey('D:\\study_proj\\study\\lecture1\\notes.md'));
    assert(notes && notes.includes('- [03:05](#study-seek=185) 这里讲了自注意力的缩放因子'), '速记以标准时间戳格式写入课程 notes.md');
    assert.equal(quickInput.value, '', '写入后自动清空输入框');
    assert.equal(toasts.length, 0, '常规速记静默更新状态，不弹成功 Toast');
    assert.equal(openedFiles.length, 0, '速记不强制跳转编辑器抢走当前视频视角');
    assert(d.getElementById('study-status').textContent.includes('03:05'));
  });

  await runTest('播放快捷键（Space/←/→）不劫持输入框、本地音量/静音/PiP 控制正常', async ({ w, d }) => {
    await w.StudyPanel.importLocalVideo();
    const panel = d.getElementById('panel-study');
    const video = d.getElementById('study-video');

    panel.dispatchEvent(new w.KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
    await tick(5);
    assert.equal(w.StudyPanel.getState().paused, false, 'Space 启动播放');

    await w.StudyPanel.seek(20);
    panel.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    await tick(5);
    assert.equal(w.StudyPanel.getState().currentTime, 25, '→ 快进 5 秒');

    panel.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    await tick(5);
    assert.equal(w.StudyPanel.getState().currentTime, 20, '← 快退 5 秒');

    const quickInput = d.getElementById('study-quick-note');
    quickInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
    quickInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    await tick(5);
    assert.equal(w.StudyPanel.getState().paused, false, '输入框内 Space 不劫持播放状态');
    assert.equal(w.StudyPanel.getState().currentTime, 20, '输入框内 ArrowLeft 不劫持进度');

    d.getElementById('study-mute').click();
    assert.equal(w.StudyPanel.getState().muted, true);
    assert.equal(video.muted, true);
    const vol = d.getElementById('study-volume');
    vol.value = '0.45';
    vol.dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.equal(w.StudyPanel.getState().muted, false);
    assert.equal(w.StudyPanel.getState().volume, 0.45);
    assert.equal(video.volume, 0.45);

    d.getElementById('study-pip').click();
    await tick(5);
    assert.equal(video._pipActive, true, '触发本地视频画中画');
  });

  await runTest('字幕自动跟随、上滚暂停与「回到当前句」胶囊、XSS 安全关键词高亮及空态引导', async ({ w, d, files, normKey }) => {
    assert(d.querySelector('.study-sub-empty')?.textContent.includes('导入字幕'));
    assert(d.querySelector('.study-sub-empty')?.textContent.includes('Whisper'));
    w.StudyPanel.setMode('bilibili');
    assert(d.querySelector('.study-sub-empty')?.textContent.includes('提取 B 站字幕'));
    assert(d.querySelector('.study-sub-empty')?.textContent.includes('打开内置浏览器'));
    w.StudyPanel.setMode('local');

    files.set(normKey('D:\\courses\\xss.json'), JSON.stringify({
      cues: [
        { from: 5, to: 10, text: '<img src=x onerror=alert(1)> 第一句 Attention 注意力' },
        { from: 60, to: 70, text: '第二句 Softmax 归一化 attention 权重' },
      ],
    }));
    await w.StudyPanel.importSubtitleFile('D:\\courses\\xss.json');

    const searchInput = d.getElementById('study-sub-search');
    searchInput.value = 'attention';
    searchInput.dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.equal(d.getElementById('study-sub-cues-count').textContent, '2', '展示字幕总段数');
    const marks = [...d.querySelectorAll('.study-cue-txt mark.study-sub-hit')];
    assert.equal(marks.length, 2, '安全切分高亮两个匹配关键词');
    assert.equal(marks[0].textContent, 'Attention', '保留原文大小写');
    assert.equal(d.querySelectorAll('.study-cue-txt img').length, 0, '严禁将文本拼接成 HTML 导致 XSS');

    const clearBtn = d.getElementById('study-sub-clear');
    assert(!clearBtn.classList.contains('hidden'), '有关键词时显示清空按钮');
    clearBtn.click();
    assert.equal(searchInput.value, '');
    assert(clearBtn.classList.contains('hidden'));

    const subList = d.getElementById('study-sub-list');
    const pill = d.getElementById('study-follow-back');
    assert(pill.classList.contains('hidden'));

    subList.scrollTop = 180;
    subList.dispatchEvent(new w.Event('scroll'));
    subList.scrollTop = 40;
    subList.dispatchEvent(new w.Event('scroll'));
    assert.equal(w.StudyPanel.getState().autoFollow, false, '上滚暂停自动跟随');
    assert(!pill.classList.contains('hidden'), '浮现回到当前句胶囊');

    pill.click();
    assert.equal(w.StudyPanel.getState().autoFollow, true, '点击胶囊恢复自动跟随');
    assert(pill.classList.contains('hidden'), '恢复后隐藏胶囊');
  });

  await runTest('最近学习记录快速切换（恢复模式、地址、进度、课程目录与字幕）', async ({ w, d }) => {
    await w.StudyPanel.importLocalVideo('D:\\courses\\lecture1.mp4');
    await w.StudyPanel.seek(120);

    await w.StudyPanel.syncFromBilibili();
    await w.StudyPanel.fetchBilibiliSubtitles();
    await w.StudyPanel.seek(340);

    const recent = w.StudyPanel.getRecentStudies();
    assert.equal(recent.length, 2, '记录两条不同课程');
    assert.equal(recent[0].mode, 'bilibili');
    assert.equal(recent[1].mode, 'local');

    d.getElementById('study-course-btn').click();
    const pop = d.getElementById('study-course-pop');
    assert(!pop.classList.contains('hidden'));
    const items = [...d.querySelectorAll('.study-recent-item')];
    assert.equal(items.length, 2);
    items[1].click();
    await tick(10);

    const st = w.StudyPanel.getState();
    assert.equal(st.mode, 'local', '恢复本地视频模式');
    assert.equal(st.sourcePath, 'D:\\courses\\lecture1.mp4', '恢复视频路径');
    assert.equal(st.courseDir, 'study/lecture1', '恢复课程子目录');
    assert.equal(st.currentTime, 120, '恢复播放进度');
    assert.equal(st.totalCues, 3, '恢复对应字幕');
  });

  await runTest('browserTabViews.list() 与主进程小窗停靠 / 跨标签 B 站联动契约检查', async () => {
    const service = createTabViewService({
      getWindow: () => ({ contentView: { children: [], removeChildView() {} } }),
      createView: (id) => ({ id, webContents: { isDestroyed: () => false, getURL: () => id === 'bili' ? 'https://www.bilibili.com/video/BV1xx' : 'https://example.com', close() {} } }),
    });
    const v1 = service.activate('other');
    const v2 = service.activate('bili');
    assert.equal(service.list().length, 2, 'list() 返回池内全部存活视图');
    service.select('blank');
    assert.equal(service.active, null);
    assert(service.list().includes(v2) && service.list().includes(v1), 'active 为 null 时 list() 仍保留存活 B 站视图');

    const mainSrc = readRoot('main.js');
    const preloadSrc = readRoot('preload.js');
    const cssSrc = readRenderer('study.css');
    const studyJsSrc = readRenderer('study.js');
    const popoutCssSrc = readRenderer('study-popout.css');
    const popoutMainSrc = readRoot('src/main/study/study-popout.js');
    assert(/function findBiliWebContents\(/.test(mainSrc), 'main.js 存在 findBiliWebContents()');
    assert(/ipcMain\.handle\('study:bili-rate'/.test(mainSrc), 'main.js 注册 study:bili-rate');
    assert(/ipcMain\.handle\('study:bili-dock-mount'/.test(mainSrc), 'main.js 注册 study:bili-dock-mount');
    assert(/ipcMain\.handle\('study:bili-dock-bounds'/.test(mainSrc), 'main.js 注册 study:bili-dock-bounds');
    assert(/ipcMain\.handle\('study:bili-dock-refresh'/.test(mainSrc), 'main.js 注册 study:bili-dock-refresh');
    assert(/ipcMain\.handle\('study:bili-dock-hide'/.test(mainSrc), 'main.js 注册 study:bili-dock-hide');
    assert(/ipcMain\.handle\('study:popout-open'/.test(mainSrc), 'main.js 注册 study:popout-open');
    assert(/ipcMain\.handle\('study:popout-close'/.test(mainSrc), 'main.js 注册 study:popout-close');
    assert(/ipcMain\.handle\('study:popout-pin'/.test(mainSrc), 'main.js 注册 study:popout-pin');
    assert(/ipcMain\.handle\('study:popout-sync'/.test(mainSrc), 'main.js 注册 study:popout-sync');
    assert(/study:popout-state/.test(popoutMainSrc) && /study:popout-closed/.test(popoutMainSrc), 'study-popout.js 推送 study:popout-state 与 study:popout-closed');
    assert(/\.bpx-player-video-wrap/.test(mainSrc) && /\.bpx-player-video-area/.test(mainSrc) && /\.bpx-player-video-perch/.test(mainSrc) && /object-fit:\s*contain/.test(mainSrc), 'STUDY_BILI_MINI_CSS 加固视频容器与 object-fit: contain');
    assert(/setBackgroundThrottling\(false\)/.test(mainSrc) && /invalidate\(\)/.test(mainSrc) && /dispatchEvent\(new Event\('resize'\)\)/.test(mainSrc), 'main.js 停靠唤醒 --disable-gpu 画面合成');
    assert(/did-navigate/.test(mainSrc) && /did-navigate-in-page/.test(mainSrc), 'main.js 监听导航变化自动补注小窗 CSS');
    assert(/removeInsertedCSS/.test(mainSrc), 'main.js 支持小窗退出时还原页面 CSS');
    assert(/biliRate:/.test(preloadSrc) && /biliDockMount:/.test(preloadSrc) && /biliDockRefresh:/.test(preloadSrc) && /onBiliDockKey:/.test(preloadSrc) && /biliDockHide:/.test(preloadSrc), 'preload.js 暴露 biliRate 与小窗停靠/刷新/按键 API');
    assert(/popoutOpen:/.test(preloadSrc) && /popoutClose:/.test(preloadSrc) && /popoutPin:/.test(preloadSrc) && /popoutSync:/.test(preloadSrc) && /onPopoutState:/.test(preloadSrc) && /onPopoutClosed:/.test(preloadSrc), 'preload.js 暴露独立窗口 popout IPC API');
    assert(!/\.study-theater\b|\.study-theater-backdrop\b|\.study-theater-shell\b|backdrop-filter\s*:\s*blur/i.test(cssSrc), 'study.css 彻底移除 .study-theater 全屏模态暗幕与 backdrop-filter: blur');
    assert(!/study-theater|backdrop-filter/i.test(studyJsSrc), 'study.js 彻底移除 .study-theater 全屏模态剧场逻辑');
    assert(!/#fff\b|#000\b|#0a0c10\b/i.test(cssSrc), 'study.css 严禁硬编码主题颜色');
    assert(!/#fff\b|#000\b|#0a0c10\b/i.test(popoutCssSrc), 'study-popout.css 严禁硬编码主题颜色');
    assert(/tabular-nums/.test(cssSrc), 'study.css 数值计时启用 tabular-nums');
  });

  await runTest('parseOutlineJson 兼容 chapters/items 数组、start_time/end_time 及 mm:ss / hh:mm:ss 格式', async ({ w }) => {
    const parseOutline = w.StudyPanel.parseOutlineJson;
    const ch = parseOutline(JSON.stringify({
      chapters: [
        { start_time: '05:40', end_time: '09:15', title: '点积打分', description: '计算 Query 与 Key 相似度', tags: ['Attention'] },
        { start_time: '01:02:05', end_time: '01:05:00', heading: '多头投影' },
        { start_time: '', title: '无效空时间' },
      ],
    }));
    assert.equal(ch.sections.length, 2);
    assert.equal(ch.sections[0].from, 340);
    assert.equal(ch.sections[0].to, 555);
    assert.equal(ch.sections[0].summary, '计算 Query 与 Key 相似度');
    assert.deepEqual([...ch.sections[0].keywords], ['Attention']);
    assert.equal(ch.sections[1].from, 3725);
    assert.equal(ch.sections[1].to, 3900);
    assert.equal(ch.sections[1].title, '多头投影');

    const items = parseOutline(JSON.stringify({
      generatedBy: 'auto',
      items: [{ startTime: 30, endTime: 95, name: '开篇引入' }],
    }));
    assert.equal(items.source, 'auto');
    assert.equal(items.sections[0].from, 30);
    assert.equal(items.sections[0].to, 95);
    assert.equal(items.sections[0].title, '开篇引入');
  });

  await runTest('fs:changed 仅传 { root } 时防抖刷新当前课程大纲并保留进度/模式/搜索词，切换大纲 Tab 与刷新按钮生效', async ({ w, d, files, triggerFsChanged, normKey }) => {
    await w.StudyPanel.syncFromBilibili();
    await w.StudyPanel.fetchBilibiliSubtitles();
    await w.StudyPanel.seek(340);
    const searchInput = d.getElementById('study-sub-search');
    searchInput.value = 'Query';
    searchInput.dispatchEvent(new w.Event('input', { bubbles: true }));
    w.StudyPanel.setSubView('outline');
    assert.equal(w.StudyPanel.getState().outlineCount, 0);

    files.set(normKey('D:\\study_proj\\study\\Transformer-原理精讲-123456\\outline.json'), JSON.stringify({
      chapters: [
        { start_time: '00:00', end_time: '03:00', title: 'RNN 瓶颈' },
        { start_time: '03:00', end_time: '08:00', title: 'Query 与 Key 注意力' },
      ],
    }));

    // 非当前工程路径应忽略
    triggerFsChanged({ root: 'D:\\other_proj' });
    await tick(420);
    assert.equal(w.StudyPanel.getState().outlineCount, 0, '非当前工程 fs:changed 不误触发重载');

    // 当前工程仅携带 { root }，快速连发防抖后刷新，且保留当前进度/模式/搜索词
    triggerFsChanged({ root: 'D:\\study_proj' });
    triggerFsChanged({ root: 'D:\\study_proj' });
    await tick(420);

    const st = w.StudyPanel.getState();
    assert.equal(st.outlineCount, 2, '仅传 { root } 时防抖自动加载当前课程 outline.json');
    assert.equal(st.mode, 'bilibili', '保留当前模式');
    assert.equal(st.currentTime, 340, '保留当前播放进度');
    assert.equal(st.filter, 'Query', '保留当前搜索词');
    const cards = [...d.querySelectorAll('.study-outline-card')];
    assert.equal(cards.length, 1, '保留搜索词并高亮匹配的大纲卡片');
    assert(cards[0].textContent.includes('Query'));

    // 切换大纲 Tab 自动触发刷新 + 刷新大纲图标按钮手动刷新
    searchInput.value = '';
    searchInput.dispatchEvent(new w.Event('input', { bubbles: true }));
    w.StudyPanel.setSubView('cues');
    files.set(normKey('D:\\study_proj\\study\\Transformer-原理精讲-123456\\outline.json'), JSON.stringify({
      sections: [
        { from: 0, to: 180, title: '第一章' },
        { from: 180, to: 420, title: '第二章' },
        { from: 420, to: 600, title: '第三章' },
      ],
    }));
    d.querySelector('.study-sub-tab[data-sub-view="outline"]').click();
    await tick(30);
    assert.equal(w.StudyPanel.getState().outlineCount, 3, '切到大纲 Tab 自动加载最新 outline.json');

    files.set(normKey('D:\\study_proj\\study\\Transformer-原理精讲-123456\\outline.json'), JSON.stringify({
      sections: [{ from: 0, to: 600, title: '合并章节' }],
    }));
    const refreshBtn = d.getElementById('study-outline-refresh');
    assert(!refreshBtn.classList.contains('hidden'), '大纲视图下显示刷新大纲图标按钮');
    refreshBtn.click();
    await tick(20);
    assert.equal(w.StudyPanel.getState().outlineCount, 1, '点击刷新大纲按钮立即读取最新 outline.json');
  });

  await runTest('浮层不重叠不拆小窗（右侧 AI 面板/底栏不黑屏），重叠浮层让位，支持角标刷新画面', async ({ w, d, biliDockCalls }) => {
    w.StudyPanel.syncVisible(true);
    await w.StudyPanel.syncFromBilibili();
    await w.StudyPanel.openBilibiliUrl('https://www.bilibili.com/video/BV1Test123456');
    await w.StudyPanel.openOrCreateArtifact('notes');
    await tick(30);
    assert.equal(w.StudyPanel.getState().biliDockMounted, true);

    // 1. 右侧 AI 面板弹层 & 底部状态栏字体面板与小窗无几何重叠 -> 不应拆装小窗
    biliDockCalls.length = 0;
    const permPop = d.createElement('div');
    permPop.className = 'ai-perm-pop';
    permPop.getBoundingClientRect = () => ({ left: 900, top: 200, width: 260, height: 200, right: 1160, bottom: 400 });
    d.getElementById('ai-panel').appendChild(permPop);
    const sb = d.getElementById('statusbar');
    sb.classList.add('sb-fonts-open');
    sb.getBoundingClientRect = () => ({ left: 0, top: 860, width: 1200, height: 24, right: 1200, bottom: 884 });

    await w.StudyPanel.syncDock();
    assert.equal(biliDockCalls.some((c) => c.op === 'hide'), false, '不重叠浮层不触发 biliDockHide');
    assert.equal(w.StudyPanel.getState().biliDockMounted, true);

    // 2. 与小窗矩形发生重叠的浮层 -> 隐藏让位，关闭后自动恢复
    const ctxMenu = d.getElementById('ctx-menu');
    ctxMenu.classList.remove('hidden');
    ctxMenu.getBoundingClientRect = () => ({ left: 100, top: 180, width: 180, height: 140, right: 280, bottom: 320 });
    await w.StudyPanel.syncDock();
    assert(biliDockCalls.some((c) => c.op === 'hide'), '矩形重叠时隐藏小窗让位');
    assert.equal(w.StudyPanel.getState().biliDockMounted, false);

    biliDockCalls.length = 0;
    ctxMenu.classList.add('hidden');
    await w.StudyPanel.syncDock();
    assert(biliDockCalls.some((c) => c.op === 'mount'), '重叠浮层关闭后恢复小窗');
    assert.equal(w.StudyPanel.getState().biliDockMounted, true);

    // 3. 小窗角落刷新画面兜底按钮
    biliDockCalls.length = 0;
    d.getElementById('study-bili-refresh-btn').click();
    await tick(20);
    assert(biliDockCalls.some((c) => c.op === 'refresh'), '点击刷新画面触发 biliDockRefresh');
  });

  await runTest('移除全屏剧场暗幕，中栏大播放器分屏（非模态、可拖高度记忆、缩回不断播、Esc 仅焦点在视频区生效）', async ({ w, d, biliDockCalls, browserCalls, triggerBiliDockKey }) => {
    assert.equal(d.getElementById('study-theater'), null, 'DOM 中不再存在 #study-theater 全屏模态弹窗');
    assert.equal(d.querySelector('.study-theater-backdrop'), null, '不存在剧场暗幕遮罩');

    const contentEl = d.getElementById('content');
    const centerStage = d.getElementById('study-center-stage');
    const centerResizer = d.getElementById('study-center-resizer');
    const tabbar = d.getElementById('tabbar');
    assert(centerStage && centerResizer, '渲染中栏分屏槽与可拖拽分隔条');
    assert.equal(centerStage.parentElement, contentEl, '#study-center-stage 位于 #content 内部');
    assert.equal(centerResizer.parentElement, contentEl, '#study-center-resizer 位于 #content 内部');
    assert(centerStage.compareDocumentPosition(tabbar) & w.Node.DOCUMENT_POSITION_FOLLOWING, '#study-center-stage 位于 #tabbar 上方');
    assert(centerResizer.compareDocumentPosition(tabbar) & w.Node.DOCUMENT_POSITION_FOLLOWING, '#study-center-resizer 位于 #tabbar 上方');

    // 1. B 站模式：校验清晰小窗入口 -> 中栏分屏放大（复用 studyMiniView 不重载）-> 拖拽高度记忆 -> Esc 焦点判断
    w.StudyPanel.syncVisible(true);
    await w.StudyPanel.syncFromBilibili();
    await w.StudyPanel.openBilibiliUrl('https://www.bilibili.com/video/BV1Test123456');
    await w.StudyPanel.openOrCreateArtifact('notes');
    await tick(30);
    assert.equal(w.StudyPanel.getState().biliDockMounted, true);

    assert.equal(d.getElementById('study-bili-center-btn')?.getAttribute('aria-label'), '中栏分屏放大');
    assert.equal(d.getElementById('study-bili-popout-btn')?.getAttribute('aria-label'), '独立置顶窗口');
    assert.equal(d.getElementById('study-bili-refresh-btn')?.getAttribute('aria-label'), '刷新画面');
    assert.equal(d.getElementById('study-bili-dock-toggle')?.getAttribute('aria-label'), '收起画面');

    biliDockCalls.length = 0;
    browserCalls.length = 0;
    d.getElementById('study-bili-center-btn').click();
    await tick(20);

    assert.equal(w.StudyPanel.getState().centerStageMode, true, '进入中栏大播放器分屏模式');
    assert(!centerStage.classList.contains('hidden'), '展开中栏分屏区域');
    assert(!centerResizer.classList.contains('hidden'), '显示底部拖拽分隔条');
    assert.equal(centerStage.querySelectorAll('input[type="range"]').length, 0, '中栏分屏绝不重复绘制底部进度条');
    assert(d.getElementById('study-center-popout-btn') && d.getElementById('study-center-exit-btn'), '顶部控制条保留独立窗口与缩回小窗图标');
    assert.equal(browserCalls.length, 0, '不回跳 B 站原网页');
    assert.equal(biliDockCalls.some((c) => c.op === 'hide' || c.op === 'mount'), false, '复用同一个存活 studyMiniView，不拆不重载');
    const centerBounds = biliDockCalls.find((c) => c.op === 'bounds');
    assert(centerBounds && centerBounds.rect.width === 960 && centerBounds.rect.height === 308, '将 studyMiniView bounds 实时对齐到中栏分屏槽');

    // 拖拽分隔条调高并写入 localStorage（带 min/max clamp）
    biliDockCalls.length = 0;
    centerResizer.dispatchEvent(new w.MouseEvent('mousedown', { button: 0, clientY: 374, bubbles: true }));
    d.dispatchEvent(new w.MouseEvent('mousemove', { clientY: 498, bubbles: true }));
    assert.equal(centerStage.style.height, '460px', '拖拽实时更新中栏播放器高度');
    await tick(25);
    assert(biliDockCalls.some((c) => c.op === 'bounds'), '拖拽过程实时更新 B 站 bounds');

    // 超限拖拽限制到 max (75% * 800 = 600px) 与 min (180px)
    d.dispatchEvent(new w.MouseEvent('mousemove', { clientY: 90, bubbles: true }));
    assert.equal(centerStage.style.height, '180px', '限制最小高度 180px');
    d.dispatchEvent(new w.MouseEvent('mousemove', { clientY: 900, bubbles: true }));
    assert.equal(centerStage.style.height, '600px', '限制最大高度 75% (600px) 保障下方编辑器可用');
    d.dispatchEvent(new w.MouseEvent('mousemove', { clientY: 438, bubbles: true }));
    d.dispatchEvent(new w.MouseEvent('mouseup', { bubbles: true }));
    assert.equal(w.localStorage.getItem('myide-study-center-height:v1'), '400', '高度记忆到 localStorage');

    // 焦点在编辑器时不阻塞交互，按 Esc 也不应退出中栏分屏
    const viewerEl = d.getElementById('viewer');
    const editorInput = d.createElement('textarea');
    viewerEl.appendChild(editorInput);
    editorInput.focus();
    editorInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick(20);
    assert.equal(w.StudyPanel.getState().centerStageMode, true, '焦点在编辑器时按 Esc 不意外退出中栏分屏');

    // 焦点回到视频区时按 Esc 缩回左侧小窗
    biliDockCalls.length = 0;
    centerStage.focus();
    centerStage.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick(20);
    assert.equal(w.StudyPanel.getState().centerStageMode, false, '焦点在视频区按 Esc 缩回小窗');
    assert(centerStage.classList.contains('hidden'));
    const miniBounds = biliDockCalls.find((c) => c.op === 'bounds');
    assert(miniBounds && miniBounds.rect.width === 310 && miniBounds.rect.height === 174, '缩回后无缝还原到左侧小窗 bounds');

    // 双击小窗槽位再次进入中栏分屏（自动恢复记忆的 400px），WebContentsView escape 也可缩回
    d.getElementById('study-bili-mini-slot').dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
    await tick(20);
    assert.equal(w.StudyPanel.getState().centerStageMode, true, '双击 B 站小窗进入中栏分屏');
    assert.equal(centerStage.style.height, '400px', '再次展开自动恢复记忆高度');
    triggerBiliDockKey('escape');
    await tick(20);
    assert.equal(w.StudyPanel.getState().centerStageMode, false, 'WebContentsView 内按 Esc 也可缩回小窗');

    // 2. 本地视频模式：检查小窗 3 图标（无刷新）、F 进入中栏分屏移入同一个 <video> 不断播、折叠与缩回
    await w.StudyPanel.importLocalVideo('D:\\courses\\lecture1.mp4');
    assert.equal(d.getElementById('study-local-center-btn')?.getAttribute('aria-label'), '中栏分屏放大');
    assert.equal(d.getElementById('study-local-popout-btn')?.getAttribute('aria-label'), '独立置顶窗口');
    assert.equal(d.getElementById('study-local-dock-toggle')?.getAttribute('aria-label'), '收起画面');
    assert.equal(d.querySelectorAll('#study-video-corner button').length, 3, '本地视频小窗角落严格 3 按钮（不含刷新画面）');

    const videoEl = d.getElementById('study-video');
    await w.StudyPanel.togglePlayPause();
    assert.equal(videoEl.paused, false);

    const panel = d.getElementById('panel-study');
    panel.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'f', bubbles: true, cancelable: true }));
    await tick(10);
    assert.equal(w.StudyPanel.getState().centerStageMode, true, '快捷键 F 进入本地视频中栏分屏');
    assert(d.getElementById('study-center-slot').contains(videoEl), '同一个 <video> 节点移入中栏分屏槽');
    assert.equal(videoEl.controls, true, '中栏放大态启用本地 <video controls>');
    assert.equal(videoEl.paused, false, '移入中栏保持不断播');

    d.getElementById('study-center-slot').dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
    await tick(10);
    assert.equal(w.StudyPanel.getState().centerStageMode, false, '双击视频槽退出中栏分屏');
    assert(d.getElementById('study-video-wrap').contains(videoEl), '退出时 <video> 无缝还原回左侧小窗');
    assert.equal(videoEl.controls, false, '回小窗关闭原生 controls 保持紧凑');
    assert.equal(videoEl.paused, false, '缩回小窗保持不断播');

    // 本地视频支持收起画面且不断播音频
    d.getElementById('study-local-dock-toggle').click();
    assert.equal(w.StudyPanel.getState().localCollapsed, true);
    assert(d.getElementById('study-video-wrap').classList.contains('is-compact'));
    assert.equal(videoEl.paused, false, '收起本地画面不断播音频');
  });

  await runTest('独立无边框置顶窗口（渲染层双向同步/回写接力 + 主进程 BrowserWindow 与 B 站 WebContentsView 迁移契约）', async ({ w, d, popoutCalls, biliDockCalls, triggerPopoutState, triggerPopoutClosed }) => {
    // 1. 渲染层本地视频：弹出独立窗口 -> 子窗同步进度 -> 主窗跳播同步 -> 缩回接力续播
    await w.StudyPanel.importLocalVideo('D:\\courses\\lecture1.mp4');
    await w.StudyPanel.seek(88, { pause: false });
    await w.StudyPanel.setPlaybackRate(1.25);
    const videoEl = d.getElementById('study-video');
    assert.equal(videoEl.paused, false);

    d.getElementById('study-local-popout-btn').click();
    await tick(20);
    assert.equal(w.StudyPanel.getState().popoutMode, true, '进入独立窗口播放模式');
    assert.equal(videoEl.paused, true, '主窗本地视频自动暂停防双音');
    const openCall = popoutCalls.find((c) => c.op === 'open');
    assert(openCall && openCall.payload.mode === 'local', '调用 popoutOpen 打开本地视频独立窗');
    assert.equal(openCall.payload.currentTime, 88);
    assert.equal(openCall.payload.playbackRate, 1.25);
    assert.equal(openCall.payload.paused, false);
    assert.equal(openCall.payload.pinned, true);

    // 独立子窗播放推进状态回传主窗：字幕高亮 & 速记时间戳实时同步
    triggerPopoutState({ source: 'popout', currentTime: 340, duration: 720, paused: false, playbackRate: 1.5 });
    await tick(10);
    let st = w.StudyPanel.getState();
    assert.equal(st.currentTime, 340, '独立子窗进度实时同步回主窗');
    assert.equal(st.speed, 1.5, '独立子窗倍速实时同步回主窗');
    assert.equal(st.activeCue?.text, 'Query 和 Key 做点积得到注意力分数。', '主窗字幕同步高亮');

    // 主窗操作跳播/暂停反向同步至独立子窗
    popoutCalls.length = 0;
    await w.StudyPanel.seek(558);
    assert(popoutCalls.some((c) => c.op === 'sync' && c.payload.source === 'main' && c.payload.currentTime === 558), '主窗跳播反向同步给独立子窗');
    assert.equal(videoEl.paused, true, '独立窗口开启期间主窗跳播不唤醒主窗声音');

    // 子窗点击缩回或关闭：回写精确秒数与状态无缝接力续播
    triggerPopoutClosed({ reason: 'dock', mode: 'local', currentTime: 562, duration: 720, paused: false, playbackRate: 1.5, muted: false, volume: 0.75 });
    await tick(20);
    st = w.StudyPanel.getState();
    assert.equal(st.popoutMode, false, '退出独立窗口模式');
    assert.equal(st.currentTime, 562, '精准回写子窗播放秒数');
    assert.equal(videoEl.currentTime, 562, '主窗 <video> 接力续播到精确秒数');
    assert.equal(videoEl.paused, false, '子窗未暂停时缩回主窗自动接力播放');

    // 2. 渲染层 B 站视频：从中栏分屏切换到独立窗口 -> 缩回自动恢复左侧小窗
    w.StudyPanel.syncVisible(true);
    await w.StudyPanel.syncFromBilibili();
    await w.StudyPanel.openBilibiliUrl('https://www.bilibili.com/video/BV1Test123456');
    await w.StudyPanel.openOrCreateArtifact('notes');
    await tick(30);
    await w.StudyPanel.setCenterStageMode(true);
    popoutCalls.length = 0;
    biliDockCalls.length = 0;
    d.getElementById('study-center-popout-btn').click();
    await tick(20);
    assert.equal(w.StudyPanel.getState().centerStageMode, false, '切到独立窗口时自动收起中栏分屏');
    assert.equal(w.StudyPanel.getState().popoutMode, true, '进入 B 站独立窗口模式');
    assert.equal(popoutCalls.at(-1)?.payload?.mode, 'bilibili');

    biliDockCalls.length = 0;
    triggerPopoutClosed({ reason: 'dock', mode: 'bilibili' });
    await tick(30);
    assert.equal(w.StudyPanel.getState().popoutMode, false);
    assert(biliDockCalls.some((c) => c.op === 'mount'), 'B 站独立窗口关闭后自动恢复左侧小窗停靠');

    // 3. 主进程 study-popout.js 服务单测（无边框窗口、headless 不弹窗、B 站 View 跨窗零重载迁移、resize 贴合、isDestroyed 防护）
    const createdWins = [];
    const mainEvents = [];
    const removedFromMain = [];
    const addedToMain = [];
    const fakeBiliView = {
      boundsHistory: [],
      setBounds(r) { this.boundsHistory.push(r); },
      webContents: {
        destroyed: false,
        isDestroyed() { return this.destroyed; },
        getURL: () => 'https://www.bilibili.com/video/BV1Test123456',
        setBackgroundThrottling() {},
        once() {},
      },
    };
    const fakeMainWin = {
      destroyed: false,
      isDestroyed() { return this.destroyed; },
      contentView: {
        children: [fakeBiliView],
        removeChildView(v) {
          removedFromMain.push(v);
          this.children = this.children.filter((x) => x !== v);
        },
        addChildView(v) {
          addedToMain.push(v);
          if (!this.children.includes(v)) this.children.push(v);
        },
      },
      webContents: {
        isDestroyed: () => false,
        send(ch, data) { mainEvents.push({ ch, data }); },
      },
    };

    class FakeBrowserWindow {
      constructor(opts) {
        this.opts = opts;
        this.destroyed = false;
        this.alwaysOnTop = !!opts.alwaysOnTop;
        this.size = [opts.width, opts.height];
        this.handlers = new Map();
        this.sent = [];
        this.contentView = {
          children: [],
          addChildView: (v) => { if (!this.contentView.children.includes(v)) this.contentView.children.push(v); },
          removeChildView: (v) => { this.contentView.children = this.contentView.children.filter((x) => x !== v); },
        };
        this.webContents = {
          isDestroyed: () => this.destroyed,
          getZoomFactor: () => 1,
          setWindowOpenHandler() {},
          on: (ev, fn) => {
            if (!this.handlers.has('wc:' + ev)) this.handlers.set('wc:' + ev, []);
            this.handlers.get('wc:' + ev).push(fn);
          },
          send: (ch, data) => this.sent.push({ ch, data }),
        };
        createdWins.push(this);
      }
      on(ev, fn) {
        if (!this.handlers.has(ev)) this.handlers.set(ev, []);
        this.handlers.get(ev).push(fn);
      }
      once(ev, fn) { this.on(ev, fn); }
      emit(ev, ...args) { (this.handlers.get(ev) || []).forEach((fn) => fn(...args)); }
      isDestroyed() { return this.destroyed; }
      getContentSize() { return this.size; }
      setTitle(t) { this.title = t; }
      setAlwaysOnTop(flag) { this.alwaysOnTop = !!flag; }
      loadFile() { return Promise.resolve(); }
      close() {
        this.emit('close');
        this.destroyed = true;
        this.emit('closed');
      }
      destroy() {
        this.destroyed = true;
        this.emit('closed');
      }
    }

    let curMini = fakeBiliView;
    const returnedViews = [];
    const popSvc = createPopoutService({
      BrowserWindow: FakeBrowserWindow,
      preloadPath: 'preload.js',
      htmlPath: 'study-popout.html',
      headless: true,
      getMainWindow: () => fakeMainWin,
      getStudyMiniView: () => curMini,
      setStudyMiniView: (v) => { curMini = v; },
      findBiliView: () => fakeBiliView,
      isBiliWebContents: () => true,
      isSafeBiliNavUrl: () => true,
      ensureStudyMiniCss: async () => {},
      wakeStudyMiniView: () => {},
      onReturnBiliView: (v, meta) => {
        returnedViews.push({ v, meta });
        fakeMainWin.contentView.addChildView(v);
      },
    });

    const openPopRes = await popSvc.open({ mode: 'bilibili', title: 'B站测试课', biliUrl: 'https://www.bilibili.com/video/BV1Test123456', pinned: true });
    assert.equal(openPopRes.ok, true);
    assert.equal(createdWins.length, 1);
    const popWin = createdWins[0];
    assert.equal(popWin.opts.frame, false, '独立子窗无边框 frame: false');
    assert.equal(popWin.opts.resizable, true, '独立子窗允许四角缩放');
    assert.equal(popWin.opts.show, false, 'headless 测试环境不意外弹窗抢焦点');
    assert.equal(popWin.opts.skipTaskbar, true);
    assert(removedFromMain.includes(fakeBiliView), '从主窗 contentView 移出同一个 studyMiniView');
    assert(popWin.contentView.children.includes(fakeBiliView), '挂载同一个 studyMiniView 到独立子窗 contentView');

    popWin.size = [800, 500];
    popWin.emit('resize');
    const lastBounds = fakeBiliView.boundsHistory.at(-1);
    assert.deepEqual(lastBounds, { x: 0, y: 28, width: 800, height: 472 }, '子窗 resize 时实时贴合 28px 顶栏下方内容区');

    popSvc.pin(false);
    assert.equal(popWin.alwaysOnTop, false, 'setAlwaysOnTop(false) 取消置顶');
    assert(popWin.sent.some((m) => m.ch === 'study:popout-state' && m.data.pinned === false));
    assert(mainEvents.some((m) => m.ch === 'study:popout-state' && m.data.pinned === false));

    popSvc.close({ reason: 'dock' });
    assert.equal(popWin.contentView.children.length, 0, '关闭前从子窗 contentView 安全摘除 studyMiniView');
    assert.equal(returnedViews.length, 1, '关闭/缩回时自动将 studyMiniView 移回主窗口');
    assert(fakeMainWin.contentView.children.includes(fakeBiliView));
    assert(mainEvents.some((m) => m.ch === 'study:popout-closed' && m.data.reason === 'dock'), '向主窗发送 study:popout-closed 事件');

    // isDestroyed 防护：主窗销毁后再调用 dispose / close / pin 不崩溃
    fakeMainWin.destroyed = true;
    popSvc.dispose();
    assert.equal(popSvc.pin(true).ok, false);
  });

  await runTest('顶栏极简 3 元素结构、小窗头部去重与「+ 打开视频」自动识别 B 站/本地来源', async ({ w, d, browserCalls }) => {
    const headBtns = [...d.querySelectorAll('.study-head > button')];
    assert.equal(headBtns.length, 3, '顶栏严格仅保留 3 个入口元素');
    assert.deepEqual(
      headBtns.map((b) => b.id),
      ['study-course-btn', 'study-open-video-btn', 'study-settings-btn'],
      '顶栏 3 个入口依次为：当前课程名、+ 打开视频、设置'
    );
    assert.equal(d.getElementById('study-source-toggle'), null, '已移除链条图标');
    assert.equal(d.getElementById('study-recent-btn'), null, '已移除带红点的时钟图标');
    assert.equal(d.getElementById('study-assets-btn'), null, '已移除旧产物按钮');
    assert.equal(d.getElementById('study-layout-btn'), null, '已移除独立布局按钮');
    assert.equal(d.getElementById('study-source-drawer'), null, '已移除重复换源抽屉');
    assert.equal(d.getElementById('study-bili-title'), null, '小窗头部不再重复塞入长标题');

    // 点击「+ 打开视频」展开统一入口弹层并校验 4 个清晰按钮
    d.getElementById('study-open-video-btn').click();
    const openPop = d.getElementById('study-open-pop');
    assert(!openPop.classList.contains('hidden'), '展开统一「+ 打开视频」弹层');
    assert.equal(d.getElementById('study-open-local').textContent.trim(), '选择本地视频…');
    assert.equal(d.getElementById('study-open-bili-sync').textContent.trim(), '同步当前 B 站页');
    assert.equal(d.getElementById('study-open-sub').textContent.trim(), '导入字幕…');
    assert.equal(d.getElementById('study-open-bili-browser').textContent.trim(), '在内置浏览器打开 B 站');

    // 1. 输入纯 BV 号回车：自动切换为 bilibili 模式并打开
    const openInput = d.getElementById('study-open-input');
    openInput.value = 'BV1Test123456';
    openInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await tick(15);
    assert.equal(w.StudyPanel.getState().mode, 'bilibili', '粘贴 BV 号回车自动切至 bilibili 模式');
    assert.equal(w.StudyPanel.getState().biliUrl, 'https://www.bilibili.com/video/BV1Test123456');
    assert(openPop.classList.contains('hidden'), '提交打开后自动收起弹层');
    assert(browserCalls.some((c) => String(c.url || '').includes('BV1Test123456')));

    // 同步后检查顶栏展示课程长标题，小窗头部保持极简来源小标不重复长标题
    await w.StudyPanel.syncFromBilibili();
    assert.equal(d.getElementById('study-course-title').textContent, 'Transformer 原理精讲');
    const miniTag = d.getElementById('study-bili-source-tag').textContent;
    assert(miniTag.includes('B站') && !miniTag.includes('Transformer'), '小窗头部仅保留状态圆点与来源小标');

    // 2. 再打开弹层输入本地视频路径（含引号）回车：自动切回 local 模式并载入
    d.getElementById('study-open-video-btn').click();
    openInput.value = '"D:\\courses\\lecture1.mp4"';
    openInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await tick(15);
    assert.equal(w.StudyPanel.getState().mode, 'local', '输入本地视频路径回车自动切至 local 模式');
    assert.equal(w.StudyPanel.getState().sourcePath, 'D:\\courses\\lecture1.mp4');
    assert.equal(d.getElementById('study-course-title').textContent, 'lecture1');

    // 3. 播控栏更多按钮仍正常提供同步与准备动作菜单
    d.getElementById('study-more-btn').click();
    const morePop = d.getElementById('study-more-pop');
    assert(!morePop.classList.contains('hidden'), '点击播控栏更多按钮展开低频同步/准备动作');
    assert(morePop.contains(d.getElementById('study-bili-sync')));
    assert(morePop.contains(d.getElementById('study-bili-fetch-sub')));
  });

  await runTest('AiWorkbench study 模块（供 DSH / Codex / 标准助手）5 个工具全链路校验', async ({ w, openedFiles, files, normKey }) => {
    await w.StudyPanel.syncFromBilibili();
    await w.StudyPanel.fetchBilibiliSubtitles();
    const ctx = { rootId: 'D:\\study_proj' };
    const invoke = (name, args = {}) => w.AiWorkbench.dispatch('operate', {
      call: { id: crypto.randomUUID(), name, args },
      context: ctx,
    });

    const st = await invoke('study_state');
    assert.equal(st.ok, true);
    assert(st.snapshot, 'study_state 返回操作快照');
    assert.equal(st.totalCues, 3);

    const tr = await invoke('study_transcript', { from: 300, to: 400, limit: 10 });
    assert.equal(tr.ok, true);
    assert.equal(tr.transcript.cues.length, 1);
    assert.equal(tr.transcript.cues[0].from, 335);

    const cap = await invoke('study_capture_frame', { save: true });
    assert.equal(cap.ok, true);
    assert(cap.relPath.startsWith('study/Transformer-原理精讲-123456/frames/'));

    const seekRes = await invoke('study_seek', { seconds: 558, pause: true, snapshot: cap.snapshot });
    assert.equal(seekRes.ok, true);
    assert.equal(seekRes.currentTime, 558);

    const st2 = await invoke('study_state');
    const openRes = await invoke('study_open_artifact', { path: 'study/Transformer-原理精讲-123456/attention-arch.drawio', snapshot: st2.snapshot });
    assert.equal(openRes.ok, true);
    assert(openedFiles.at(-1).endsWith('attention-arch.drawio'));
    assert(files.get(normKey('D:\\study_proj\\study\\Transformer-原理精讲-123456\\attention-arch.drawio')).includes('<mxfile'), '不存在的 .drawio 自动写入有效模板');
  });

  await runTest('Antigravity CLI 本地 MCP 桥支持扩展 study_* 工具且保留原有权限与轮次隔离', async () => {
    const scope = {
      projectId: 'proj-study', workspaceRoot: 'D:\\study_proj', sessionId: 'sess-1',
      generation: 2, round: 1, requestId: 'req-1',
    };
    const mcp = createProjectMcp({
      projectTree: () => ({ ok: true, items: ['notes.md'] }),
      extraTools: [
        {
          definition: {
            name: 'study_state',
            description: 'Read study workbench state',
            inputSchema: { type: 'object', properties: {}, additionalProperties: false },
          },
          execute: () => ({ ok: true, currentTime: 340, title: 'Transformer 原理精讲' }),
        },
        {
          definition: {
            name: 'study_seek',
            description: 'Seek study video',
            inputSchema: { type: 'object', properties: { seconds: { type: 'number' } }, required: ['seconds'] },
          },
          execute: (args) => ({ ok: true, currentTime: args.seconds }),
        },
      ],
    });
    const post = (server, method, params = {}) => fetch(server.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: server.headers[0].value },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }).then((r) => r.json());

    try {
      const [server] = await mcp.servers(scope, 2);
      const list = await post(server, 'tools/list');
      assert.deepEqual(list.result.tools.map((t) => t.name), [projectTreeToolName, 'study_state', 'study_seek']);

      assert(mcp.activate(scope, 2));
      assert(mcp.matchesPermission(scope, 2, {
        kind: 'other',
        title: 'Run mcp_' + server.name + '_study_seek',
        toolCallId: 'tc-1',
        rawInput: { seconds: 120 },
      }));
      assert.equal(mcp.matchesPermission(scope, 2, {
        kind: 'other',
        title: 'Run mcp_' + server.name + '_study_seek',
        toolCallId: 'tc-2',
        rawInput: { seconds: 120, command: 'rm -rf /' },
      }), false, '拒绝带 command 注入字段的权限请求');

      assert(mcp.permit(scope, 2));
      assert(mcp.permit(scope, 2));
      const r1 = await post(server, 'tools/call', { name: 'study_state', arguments: {} });
      assert.equal(JSON.parse(r1.result.content[0].text).currentTime, 340);
      const r2 = await post(server, 'tools/call', { name: 'study_seek', arguments: { seconds: 558 } });
      assert.equal(JSON.parse(r2.result.content[0].text).currentTime, 558);

      mcp.deactivate(scope, 2);
      const r3 = await post(server, 'tools/call', { name: 'study_state', arguments: {} });
      assert.equal(r3.result.isError, true, '轮次结束后拒绝调用');
    } finally {
      await mcp.dispose();
    }
  });

  await runTest('YAML Frontmatter 保留既有字段无损读写、空区块清理与 CodeMirror 视图优先更新', async ({ w, files, normKey }) => {
    const raw = [
      '---',
      'title: "注意力机制: 综合笔记"',
      '# 用户注释保留',
      'tags:',
      '  - transformer',
      '  - study',
      'date: 2026-12-07',
      '---',
      '',
      '# 正文标题',
      '',
      '这里有原有正文内容，不应被改写。',
    ].join('\r\n');

    const res1 = w.StudyPanel.updateStudyFrontmatter(raw, {
      active: 'v1',
      videos: [
        {
          id: 'v1',
          title: 'Lecture 1: Attention',
          mode: 'local',
          path: 'D:\\courses\\lecture1.mp4',
          courseDir: 'study/lecture1',
          lastTime: 185,
        },
      ],
    });
    assert.equal(res1.changed, true);
    assert.equal(raw.slice(0, res1.change.from) + res1.change.insert + raw.slice(res1.change.to), res1.text, '增量 change 精确等价全文');
    assert(res1.text.includes('title: "注意力机制: 综合笔记"'), '保留含冒号双引号 title');
    assert(res1.text.includes('# 用户注释保留'), '保留 YAML 注释');
    assert(res1.text.includes('tags:\r\n  - transformer\r\n  - study'), '保留多行数组与 CRLF');
    assert(res1.text.includes('date: 2026-12-07'), '保留 date 字段');
    assert(res1.text.endsWith('\r\n\r\n# 正文标题\r\n\r\n这里有原有正文内容，不应被改写。'), '正文逐字无损');

    const parsed1 = w.StudyPanel.parseStudyFrontmatter(res1.text);
    assert.equal(parsed1.hasStudy, true);
    assert.equal(parsed1.active, 'v1');
    assert.equal(parsed1.videos.length, 1);
    assert.equal(parsed1.videos[0].path, 'D:\\courses\\lecture1.mp4', 'Windows 反斜杠路径无损还原');
    assert.equal(parsed1.videos[0].lastTime, 185);

    // 移除全部视频时只清理 study:，其余 Frontmatter 与正文完整保留
    const resCleared = w.StudyPanel.updateStudyFrontmatter(res1.text, null);
    assert.equal(resCleared.text, raw, '移除 study: 后完全还原原始文本');

    // 无 Frontmatter 文件移除后不留空 --- 壳
    const plain = '# 纯净笔记\n\n正文内容';
    const plainAdded = w.StudyPanel.updateStudyFrontmatter(plain, {
      active: 'v1',
      videos: [{ id: 'v1', title: 'B站课', mode: 'bilibili', url: 'https://www.bilibili.com/video/BV1Test123456', courseDir: 'study/b1', lastTime: 12 }],
    });
    assert(plainAdded.text.startsWith('---\nstudy:\n'));
    const plainRemoved = w.StudyPanel.updateStudyFrontmatter(plainAdded.text, null);
    assert.equal(plainRemoved.text, plain, '无其它字段时移除全部视频同时清理 Frontmatter 围栏');

    // CodeMirror 编辑器已打开时，优先通过 cm.view.dispatch 无损更新，不直接写盘制造冲突
    const notePath = 'D:\\study_proj\\notes\\cm-note.md';
    let cmDoc = '---\ntitle: CM 内存版\ntags: [draft]\n---\n\n# 内存草稿\n';
    files.set(normKey(notePath), 'DISK_STALE_VERSION');
    const dispatches = [];
    w.Viewer.activeTab = { id: 'tab-cm', path: notePath, name: 'cm-note.md', content: cmDoc };
    w.Viewer.cm = {
      view: {
        state: {
          doc: {
            get length() { return cmDoc.length; },
            toString: () => cmDoc,
          },
          sliceDoc: (a, b) => cmDoc.slice(a, b),
        },
        dispatch({ changes }) {
          dispatches.push(changes);
          const list = Array.isArray(changes) ? changes : [changes];
          for (const ch of [...list].sort((a, b) => b.from - a.from)) {
            cmDoc = cmDoc.slice(0, ch.from) + ch.insert + cmDoc.slice(ch.to);
          }
        },
      },
    };

    await w.StudyPanel.importLocalVideo('D:\\courses\\lecture1.mp4');
    await w.StudyPanel.seek(95);
    await w.StudyPanel.addQuickNote('优先走 CM 增量更新');
    assert(dispatches.length > 0, '通过 CM view.dispatch 写入而非直写磁盘');
    assert.equal(files.get(normKey(notePath)), 'DISK_STALE_VERSION', '不绕过 CM 覆盖磁盘版本');
    assert(cmDoc.includes('title: CM 内存版') && cmDoc.includes('tags: [draft]'), 'CM 内存原有 Frontmatter 保留');
    assert(cmDoc.includes('- [01:35](#study-seek=95) 优先走 CM 增量更新'), 'CM 内存正文追加速记');
  });

  await runTest('单视频自动记忆与同 url/path 去重更新、插入即自动绑定到当前笔记', async ({ w, files, normKey }) => {
    const notePath = 'D:\\study_proj\\custom-note.md';
    files.set(normKey(notePath), '---\ntitle: 自定义笔记\n---\n\n## 记录\n');
    await w.StudyPanel.openOrCreateArtifact('custom-note.md');
    await w.StudyPanel.onActiveFileChange({ path: notePath, name: 'custom-note.md', content: files.get(normKey(notePath)) });

    await w.StudyPanel.syncFromBilibili();
    await w.StudyPanel.fetchBilibiliSubtitles();
    await w.StudyPanel.seek(340);
    await w.StudyPanel.addQuickNote('第一条速记');

    let text = files.get(normKey(notePath));
    let fm = w.StudyPanel.parseStudyFrontmatter(text);
    assert.equal(fm.videos.length, 1);
    assert.equal(fm.videos[0].id, 'v1');
    assert.equal(fm.videos[0].lastTime, 340);
    assert(text.includes('- [05:40](#study-seek=340) 第一条速记'), '单视频保持简洁时间戳 [05:40](#study-seek=340)');

    // 同一 BV 号带不同跟踪参数，插入字幕摘录应去重并更新 lastTime
    await w.StudyPanel.openBilibiliUrl('https://www.bilibili.com/video/BV1Test123456/?spm_id_from=333.999');
    await w.StudyPanel.seek(560);
    await w.StudyPanel.insertQuoteIntoNotes({ from: 558, to: 570, text: 'Softmax 权重对 Value 加权求和。' });

    text = files.get(normKey(notePath));
    fm = w.StudyPanel.parseStudyFrontmatter(text);
    assert.equal(fm.videos.length, 1, '同 BV 视频自动去重，不重复生成 v2');
    assert.equal(fm.videos[0].lastTime, 560, '自动更新最新 lastTime');
    assert(text.includes('- [09:18](#study-seek=558) Softmax 权重对 Value 加权求和。'));
  });

  await runTest('打开文件自动恢复视频、同路径去重、异步并发保护、普通笔记不打断及非 md 回溯 source.json', async ({ w, d, files, biliSeeks, biliDockCalls, normKey }) => {
    const bgOpens = [];
    w.myIDE.study.biliOpenBackground = async (url, tabId, seekSec) => {
      bgOpens.push({ url, tabId, seekSec });
      return { ok: true, loading: true, url };
    };
    const prevBiliState = w.myIDE.study.biliState;
    const liveTabUrl = 'https://www.bilibili.com/video/BV1LiveAlready1';
    w.BrowserPanel.tabs = [
      { id: 'tab-bing', url: 'https://www.bing.com' },
      { id: 'tab-live', url: liveTabUrl },
    ];
    w.myIDE.study.biliState = async (targetUrl) => {
      if (targetUrl && targetUrl.includes('BV1LiveAlready1')) {
        return { ok: true, url: liveTabUrl, title: '已开 B 站课', currentTime: 20, duration: 600, paused: false, playbackRate: 1, hasVideo: true };
      }
      if (targetUrl && targetUrl.includes('BV1NotOpenedYet2')) {
        return { ok: false, errorCode: 'BILI_NOT_OPEN', error: '未打开' };
      }
      return prevBiliState(targetUrl);
    };

    // 准备两门课程的缓存
    files.set(normKey('D:\\study_proj\\study\\c1\\transcript.json'), JSON.stringify({ cues: [{ from: 100, to: 300, text: '本地课程一字幕' }] }));
    files.set(normKey('D:\\study_proj\\study\\c1\\outline.json'), JSON.stringify({ sections: [{ from: 0, to: 300, title: '本地课第一章' }] }));
    files.set(normKey('D:\\study_proj\\study\\c2\\transcript.json'), JSON.stringify({ cues: [{ from: 210, to: 320, text: 'B站课程二字幕' }] }));
    files.set(normKey('D:\\study_proj\\study\\c3\\source.json'), JSON.stringify({
      mode: 'local', sourcePath: 'D:\\courses\\lecture3.mp4', title: '课程三图谱课', currentTime: 77, courseDir: 'study/c3',
    }));
    files.set(normKey('D:\\study_proj\\study\\c3\\transcript.json'), JSON.stringify({ cues: [{ from: 70, to: 80, text: '课程三字幕' }] }));
    files.set(normKey('D:\\study_proj\\study\\c3\\diagram.drawio'), '<mxfile/>');

    const noteLocal = 'D:\\study_proj\\study\\c1\\notes.md';
    const noteLocalText = w.StudyPanel.updateStudyFrontmatter('# 课程一\n', {
      active: 'v1',
      videos: [{ id: 'v1', title: '课程一视频', mode: 'local', path: 'D:\\courses\\lecture1.mp4', courseDir: 'study/c1', lastTime: 105 }],
    }).text;
    files.set(normKey(noteLocal), noteLocalText);

    // 1. 切换含 study: 的本地视频笔记：自动恢复并停在 lastTime，不自动出声
    await w.StudyPanel.onActiveFileChange({ path: noteLocal, name: 'notes.md', content: noteLocalText });
    let st = w.StudyPanel.getState();
    assert.equal(st.mode, 'local');
    assert.equal(st.sourcePath, 'D:\\courses\\lecture1.mp4');
    assert.equal(st.courseDir, 'study/c1');
    assert.equal(st.currentTime, 105);
    assert.equal(st.paused, true, '本地视频载入停在 lastTime 不自动出声');
    assert.equal(st.totalCues, 1);
    assert.equal(st.outlineCount, 1);

    // 2. 同路径 + 同 study: 去重（编辑正文不重载视频）
    await w.StudyPanel.seek(142);
    await w.StudyPanel.onActiveFileChange({ path: noteLocal, name: 'notes.md', content: noteLocalText + '\n新敲的一行笔记' });
    assert.equal(w.StudyPanel.getState().currentTime, 142, '同路径正文编辑不重置视频进度');

    // 3. 切到普通无 study: 绑定的 .md 文件：不得清空或打断当前视频
    const plainPath = 'D:\\study_proj\\README.md';
    files.set(normKey(plainPath), '# 普通说明文档\n\n没有绑定视频');
    await w.StudyPanel.onActiveFileChange({ path: plainPath, name: 'README.md', content: '# 普通说明文档\n\n没有绑定视频' });
    st = w.StudyPanel.getState();
    assert.equal(st.sourcePath, 'D:\\courses\\lecture1.mp4', '切到普通 md 不清空当前视频');
    assert.equal(st.currentTime, 142, '切到普通 md 不打断当前进度');
    assert.equal(st.totalCues, 1, '切到普通 md 不清空当前字幕');

    // 4. 异步并发防覆盖：快速从 noteA 切到 noteB，慢回包不覆盖 noteB
    const origRead = w.myIDE.fs.readFile;
    w.myIDE.fs.readFile = async (p, enc) => {
      if (normKey(p).includes('slow-a.md')) {
        await tick(45);
      }
      return origRead(p, enc);
    };
    const slowA = 'D:\\study_proj\\slow-a.md';
    const fastB = 'D:\\study_proj\\fast-b.md';
    files.set(normKey(slowA), w.StudyPanel.updateStudyFrontmatter('# A\n', {
      active: 'v1',
      videos: [{ id: 'v1', title: '慢加载A', mode: 'local', path: 'D:\\courses\\slow.mp4', courseDir: 'study/slow', lastTime: 10 }],
    }).text);
    files.set(normKey(fastB), w.StudyPanel.updateStudyFrontmatter('# B\n', {
      active: 'v1',
      videos: [{ id: 'v1', title: '快加载B', mode: 'bilibili', url: liveTabUrl, courseDir: 'study/c2', lastTime: 215 }],
    }).text);

    w.StudyPanel.syncVisible(true);
    const pSlow = w.StudyPanel.onActiveFileChange({ path: slowA, name: 'slow-a.md' });
    const pFast = w.StudyPanel.onActiveFileChange({ path: fastB, name: 'fast-b.md' });
    await Promise.all([pSlow, pFast]);
    await tick(20);
    w.myIDE.fs.readFile = origRead;

    st = w.StudyPanel.getState();
    assert.equal(st.mode, 'bilibili', '并发切换最终保持在 fast-b');
    assert.equal(st.boundNotePath, 'fast-b.md');
    assert.equal(st.title, '快加载B');
    assert.equal(st.currentTime, 215);
    assert(biliSeeks.some((s) => s.sec === 215), '已有对应 BV 存活标签直接定位到 lastTime');
    assert(biliDockCalls.some((c) => c.op === 'mount'), '已有 B 站标签自动接管小窗');

    // 5. 尚未打开的 B 站视频自动后台标签定位到对应 BV 与 lastTime
    const noteNewBili = 'D:\\study_proj\\new-bili.md';
    const newBiliContent = w.StudyPanel.updateStudyFrontmatter('# 新 B 站课\n', {
      active: 'v1',
      videos: [{ id: 'v1', title: '后台加载课', mode: 'bilibili', url: 'https://www.bilibili.com/video/BV1NotOpenedYet2', courseDir: 'study/c2', lastTime: 88 }],
    }).text;
    await w.StudyPanel.onActiveFileChange({ path: noteNewBili, name: 'new-bili.md', content: newBiliContent });
    assert(bgOpens.some((b) => b.url.includes('BV1NotOpenedYet2') && b.seekSec === 88), '未打开的 B 站视频后台定位到 BV 与 lastTime');
    assert.notEqual(w.App.tool, 'browser', '后台加载不抢占当前编辑主区');

    // 6. 非 .md 文件（.drawio）自动回溯同目录 source.json
    await w.StudyPanel.onActiveFileChange({ path: 'D:\\study_proj\\study\\c3\\diagram.drawio', name: 'diagram.drawio' });
    st = w.StudyPanel.getState();
    assert.equal(st.mode, 'local');
    assert.equal(st.sourcePath, 'D:\\courses\\lecture3.mp4');
    assert.equal(st.currentTime, 77);
    assert.equal(st.totalCues, 1);
  });

  await runTest('多视频综合学习：追加 v1/v2/v3、顶部胶囊与弹层切换/移除、≥2视频自动带 vN@ 时间戳', async ({ w, d, files, biliSeeks, normKey }) => {
    const multiNote = 'D:\\study_proj\\multi-review.md';
    files.set(normKey(multiNote), '---\ntitle: 多视频对比复习\n---\n\n## 总结\n');
    w.Viewer.activeTab = { id: 'tab-multi', path: multiNote, name: 'multi-review.md' };
    await w.StudyPanel.onActiveFileChange({ path: multiNote, name: 'multi-review.md', content: files.get(normKey(multiNote)) });

    // 先导入本地视频作为 v1
    await w.StudyPanel.importLocalVideo('D:\\courses\\lecture1.mp4');
    await w.StudyPanel.seek(65);
    await w.StudyPanel.bindCurrentVideoToNote();

    const courseBtn = d.getElementById('study-course-btn');
    const courseBadge = d.getElementById('study-course-badge');
    assert(courseBadge.classList.contains('hidden'), '单视频时不展示多视频 1/2 角标');
    assert(!courseBtn.classList.contains('is-multi'), '单视频时不标记多视频高亮');
    assert.equal(d.getElementById('study-course-title').textContent, 'lecture1');

    // 再切到 B 站视频，打开「当前课程名 ▾」下拉弹层，通过「+ 关联当前视频到本笔记」追加为 v2
    await w.StudyPanel.syncFromBilibili();
    await w.StudyPanel.fetchBilibiliSubtitles();
    await w.StudyPanel.seek(257);
    courseBtn.click();
    const coursePop = d.getElementById('study-course-pop');
    assert(!coursePop.classList.contains('hidden'), '打开当前课程下拉弹层');
    assert(coursePop.textContent.includes('本笔记关联视频') && coursePop.textContent.includes('最近学习课程'), '弹层清晰分成关联视频与最近课程两组');
    const bindBtn = d.getElementById('study-note-bind-current');
    assert(bindBtn.textContent.includes('+ 关联当前视频到本笔记'));
    bindBtn.click();
    await tick(15);

    assert(courseBtn.classList.contains('is-multi'), '关联 ≥2 个视频后顶栏课程按钮高亮');
    assert(!courseBadge.classList.contains('hidden'), '关联 ≥2 个视频后显示角标');
    assert.equal(courseBadge.textContent, '2/2');

    // 验证弹层列出 V1 和 V2
    const popItems = [...d.querySelectorAll('#study-note-videos-list .study-note-video-item')];
    assert.equal(popItems.length, 2, '弹层展示 2 个已关联视频');
    assert(popItems[1].classList.contains('active'));

    // ≥2 个视频时，插入速记与大纲自动带 vN@ 前缀
    const qRes = await w.StudyPanel.addQuickNote('B 站实现细节对比');
    assert.equal(qRes.line, '- [V2 04:17](#study-seek=v2@257) B 站实现细节对比');
    const contentAfterNote = files.get(normKey(multiNote));
    assert(contentAfterNote.includes('- [V2 04:17](#study-seek=v2@257) B 站实现细节对比'));

    // 点击弹层中的 V1 秒切回本地视频，再移除 V1 退回单视频简洁格式
    popItems[0].click();
    await tick(20);
    let st = w.StudyPanel.getState();
    assert.equal(st.mode, 'local');
    assert.equal(st.boundActiveVideoId, 'v1');
    assert.equal(st.currentTime, 65);

    // 再切回 V2 并追加第三个视频 V3，然后从弹层删除 V3
    await w.StudyPanel.importLocalVideo('D:\\courses\\lecture3.mp4');
    await w.StudyPanel.bindCurrentVideoToNote();
    assert.equal(w.StudyPanel.getState().boundVideos.length, 3);
    assert.equal(w.StudyPanel.getState().boundActiveVideoId, 'v3');

    await w.StudyPanel.unbindVideoFromNote('v3');
    st = w.StudyPanel.getState();
    assert.equal(st.boundVideos.length, 2);
    assert.equal(st.boundActiveVideoId, 'v1');
    assert(biliSeeks.length >= 1);
  });

  await runTest('跨视频时间戳解析与跳播（#study-seek=v2@257 与 study://seek/v2@257 及向下兼容）', async ({ w, d, files, biliSeeks, normKey }) => {
    assert.deepEqual({ ...w.StudyPanel.parseSeekTarget('#study-seek=257') }, { videoId: '', seconds: 257 });
    assert.deepEqual({ ...w.StudyPanel.parseSeekTarget('study://seek/257.5') }, { videoId: '', seconds: 257.5 });
    assert.deepEqual({ ...w.StudyPanel.parseSeekTarget('#study-seek=v2@257') }, { videoId: 'v2', seconds: 257 });
    assert.deepEqual({ ...w.StudyPanel.parseSeekTarget('study://seek/V3@42') }, { videoId: 'v3', seconds: 42 });

    const notePath = 'D:\\study_proj\\cross-seek.md';
    const noteText = w.StudyPanel.updateStudyFrontmatter('# 跨视频笔记\n', {
      active: 'v1',
      videos: [
        { id: 'v1', title: '本地基础篇', mode: 'local', path: 'D:\\courses\\lecture1.mp4', courseDir: 'study/c1', lastTime: 15 },
        { id: 'v2', title: 'B站进阶篇', mode: 'bilibili', url: 'https://www.bilibili.com/video/BV1Test123456', courseDir: 'study/c2', lastTime: 40 },
      ],
    }).text;
    files.set(normKey(notePath), noteText);
    files.set(normKey('D:\\study_proj\\study\\c2\\transcript.json'), JSON.stringify({
      cues: [{ from: 250, to: 265, text: '跨视频跳播到的 B 站字幕句' }],
    }));

    await w.StudyPanel.onActiveFileChange({ path: notePath, name: 'cross-seek.md', content: noteText });
    assert.equal(w.StudyPanel.getState().mode, 'local');

    // 点击 #study-seek=v2@257 链接：自动切到 v2（B站）并跳播到 257 秒
    const a2 = d.createElement('a');
    a2.href = '#study-seek=v2@257';
    a2.textContent = 'V2 04:17';
    d.body.appendChild(a2);
    a2.click();
    await tick(25);

    let st = w.StudyPanel.getState();
    assert.equal(st.mode, 'bilibili', '点击 v2@257 自动切换到 v2 B站模式');
    assert.equal(st.boundActiveVideoId, 'v2');
    assert.equal(st.currentTime, 257);
    assert.equal(biliSeeks.at(-1).sec, 257, '精准触发 biliSeek(257)');
    assert.equal(st.activeCue?.text, '跨视频跳播到的 B 站字幕句');

    // 再点击 study://seek/v1@185 跳回本地 v1 并到 185 秒
    const a1 = d.createElement('a');
    a1.href = 'study://seek/v1@185';
    a1.textContent = 'V1 03:05';
    d.body.appendChild(a1);
    a1.click();
    await tick(25);

    st = w.StudyPanel.getState();
    assert.equal(st.mode, 'local', '点击 study://seek/v1@185 自动切回本地 v1');
    assert.equal(st.boundActiveVideoId, 'v1');
    assert.equal(st.currentTime, 185);
  });

  await runTest('多视频 AI 上下文、AiWorkbench 状态与集成契约检查', async ({ w, files, aiCalls, normKey }) => {
    const notePath = 'D:\\study_proj\\notes\\ai-multi.md';
    const noteText = w.StudyPanel.updateStudyFrontmatter('# 多视频 AI 总结\n', {
      active: 'v2',
      videos: [
        { id: 'v1', title: '视频一：基础', mode: 'local', path: 'D:\\courses\\lecture1.mp4', courseDir: 'study/v1', lastTime: 120 },
        { id: 'v2', title: '视频二：进阶', mode: 'bilibili', url: 'https://www.bilibili.com/video/BV1Test123456', courseDir: 'study/v2', lastTime: 257 },
      ],
    }).text;
    files.set(normKey(notePath), noteText);
    files.set(normKey('D:\\study_proj\\study\\v2\\transcript.json'), JSON.stringify({
      cues: [{ from: 250, to: 265, text: '多视频 AI 问答字幕' }],
    }));

    await w.StudyPanel.onActiveFileChange({ path: notePath, name: 'ai-multi.md', content: noteText });
    await w.StudyPanel.askAi('summary');
    assert.equal(aiCalls.length, 1);
    assert(aiCalls[0].prompt.includes('v1@') && aiCalls[0].prompt.includes('#study-seek=v2@'), '多视频 AI 提示词明确指示使用 [V1 mm:ss](#study-seek=v1@秒数) 格式');
    assert(aiCalls[0].prompt.includes('notes/ai-multi.md'), '总结目标指向当前绑定笔记');
    const payload = JSON.parse(aiCalls[0].attachment.content);
    assert.equal(payload.boundNotePath, 'notes/ai-multi.md');
    assert.equal(payload.activeVideoId, 'v2');
    assert.equal(payload.boundVideos.length, 2);

    // AiWorkbench study_state 自动带上 boundNotePath 与 boundVideos
    const wbRes = await w.AiWorkbench.dispatch('operate', {
      context: { rootId: 'D:\\study_proj' },
      call: { id: crypto.randomUUID(), name: 'study_state', args: {} },
    });
    assert.equal(wbRes.boundNotePath, 'notes/ai-multi.md');
    assert.equal(wbRes.boundVideos.length, 2);

    // 静态集成契约：app.js / viewer.js / browser.js / main.js / preload.js / study.css
    const appJs = readRenderer('app.js');
    const viewerJs = readRenderer('viewer.js');
    const browserJs = readRenderer('browser.js');
    const mainJs = readRoot('main.js');
    const preloadJs = readRoot('preload.js');
    const cssSrc = readRenderer('study.css');
    assert(/window\.StudyPanel\?\.onActiveFileChange\?\.\(tab\)/.test(appJs), 'app.js refreshOutline 接入 StudyPanel.onActiveFileChange');
    assert(/study-seek=\|study:\\\/\\\/seek\\\/\)\(\[a-z0-9_-\]\+@\)\?/.test(viewerJs), 'viewer.js openMdLink 支持跨视频时间戳');
    assert(/replaceTabContent/.test(viewerJs), 'viewer.js 暴露 replaceTabContent');
    assert(/ensureBackgroundTab/.test(browserJs), 'browser.js 暴露 ensureBackgroundTab');
    assert(/study:bili-open-background/.test(mainJs) && /biliOpenBackground:/.test(preloadJs), 'main.js / preload.js 支持 B 站后台标签定位');
    assert(/study:watch-root/.test(mainJs) && /study:fs-changed/.test(mainJs) && /purpose === 'study'/.test(mainJs), 'main.js 注册 study:watch-root、study:fs-changed 与 openFolder study 分支');
    assert(/watchRoot:/.test(preloadJs) && /onFsChanged:/.test(preloadJs), 'preload.js 暴露 study.watchRoot 与 study.onFsChanged');
    assert(!/#fff\b|#000\b|#0a0c10\b/i.test(cssSrc), 'study.css 新增样式仍严禁硬编码主题颜色');
  });

  await runTest('未设独立学习库时显示顶部引导且绝不污染 App.root，选择文件夹后永久记忆并消失', async ({ w, d, files, binaryFiles, openFolderCalls, watchRootCalls, normKey }) => {
    const initState = w.StudyPanel.getState();
    assert.equal(initState.libraryMode, 'library', '默认启用独立学习库模式');
    assert.equal(initState.libraryRoot, '', '初始未设置独立学习库路径');
    assert.equal(initState.effectiveStudyRoot, '', '未设置学习库时 effectiveStudyRoot 返回空串');
    assert.equal(initState.needsLibrarySetup, true);

    const guide = d.getElementById('study-library-guide');
    assert(!guide.classList.contains('hidden'), '未设学习库时在顶部展示轻引导');
    assert(guide.textContent.includes('先选一个专属学习文件夹'));
    assert(d.getElementById('study-status-course').textContent.includes('学习库 · 未选择'));

    // 未设学习库时即便导入视频/速记/截帧/打开笔记，绝不静默写入顶层代码项目 App.root
    await w.StudyPanel.importLocalVideo();
    await w.StudyPanel.addQuickNote('未选库时不写入代码库');
    await w.StudyPanel.captureFrame({ save: true });
    const openRes = await w.StudyPanel.openOrCreateArtifact('notes');
    assert.equal(openRes.ok, false);
    assert.equal(
      [...files.keys(), ...binaryFiles.keys()].some((k) => k.startsWith(normKey('D:\\study_proj\\'))),
      false,
      '未设学习库时绝不向 App.root 写入任何文件污染 Git'
    );

    // 点击主按钮「选择文件夹」完成引导并持久化
    d.getElementById('study-guide-pick').click();
    await tick(25);
    assert.deepEqual(openFolderCalls, ['study'], '调用 window.myIDE.fs.openFolder("study")');
    assert(guide.classList.contains('hidden'), '选定学习文件夹后引导条立即消失');
    assert.equal(w.localStorage.getItem('myide-study-library-mode:v1'), 'library');
    assert.equal(w.localStorage.getItem('myide-study-library-root:v1'), 'D:\\MyStudyLib');
    assert.equal(watchRootCalls.at(-1), 'D:\\MyStudyLib', '自动挂载独立学习库目录监听');
    assert(d.getElementById('study-status-course').textContent.includes('学习库 · MyStudyLib'));
    assert(files.has(normKey('D:\\MyStudyLib\\.study\\source.json')), '学习元数据写入独立学习库');
    assert.equal(
      [...files.keys(), ...binaryFiles.keys()].some((k) => k.startsWith(normKey('D:\\study_proj\\'))),
      false,
      '选定学习库后仍不污染 App.root'
    );
  }, { freshLibrary: true, pickedFolder: 'D:\\MyStudyLib' });

  await runTest('独立学习库下 onProjectChange 不打断学习现场，普通代码文件不干扰且兼容 study: Frontmatter', async ({ w, files, normKey }) => {
    await w.StudyPanel.setLibraryRoot('D:\\MyStudyLib');
    await w.StudyPanel.importLocalVideo('D:\\courses\\lecture1.mp4');
    await w.StudyPanel.seek(185);

    // 切换顶层代码项目（包含清空到无项目）：library 模式下完全不干扰当前学习现场
    w.App.root = 'D:\\another_code_repo';
    await w.StudyPanel.onProjectChange();
    w.App.root = '';
    await w.StudyPanel.onProjectChange();

    let st = w.StudyPanel.getState();
    assert.equal(st.sourcePath, 'D:\\courses\\lecture1.mp4', '切换代码项目不清空当前视频');
    assert.equal(st.currentTime, 185, '切换代码项目不重置播放进度');
    assert.equal(st.totalCues, 3, '切换代码项目不清空字幕');
    assert.equal(st.effectiveStudyRoot, 'D:\\MyStudyLib');

    // 打开普通代码文件不打断当前学习库
    await w.StudyPanel.onActiveFileChange({ path: 'D:\\another_code_repo\\src\\index.js', name: 'index.js', content: 'console.log(1);' });
    st = w.StudyPanel.getState();
    assert.equal(st.sourcePath, 'D:\\courses\\lecture1.mp4');
    assert.equal(st.currentTime, 185);

    // 打开带 study: Frontmatter 的 .md 正常恢复，再切回普通代码文件不打断
    const notePath = 'D:\\another_code_repo\\docs\\video-note.md';
    const noteContent = w.StudyPanel.updateStudyFrontmatter('# 笔记\n', {
      active: 'v1',
      videos: [{ id: 'v1', title: 'B站关联课', mode: 'bilibili', url: 'https://www.bilibili.com/video/BV1Test123456', courseDir: 'study/bili1', lastTime: 220 }],
    }).text;
    files.set(normKey(notePath), noteContent);
    await w.StudyPanel.onActiveFileChange({ path: notePath, name: 'video-note.md', content: noteContent });
    st = w.StudyPanel.getState();
    assert.equal(st.mode, 'bilibili');
    assert.equal(st.currentTime, 220);

    await w.StudyPanel.onActiveFileChange({ path: 'D:\\another_code_repo\\README.md', name: 'README.md', content: '# README' });
    assert.equal(w.StudyPanel.getState().mode, 'bilibili', '切到普通 md 不打断恢复的学习源');
    assert.equal(w.StudyPanel.getState().effectiveStudyRoot, 'D:\\MyStudyLib');
  }, { freshLibrary: true });

  await runTest('独立学习库去套娃：课程直接平铺 <libraryRoot>/<课程slug>/，askAi 与落盘无 study/ 套娃', async ({ w, d, files, binaryFiles, openedFiles, aiCalls, normKey }) => {
    await w.StudyPanel.setLibraryRoot('D:\\MyStudyLib');
    w.App.root = 'D:\\code_repo';
    const codeReadme = 'D:\\code_repo\\README.md';
    files.set(normKey(codeReadme), '# 代码仓库 README\n');
    w.Viewer.activeTab = { id: 'tab-code', path: codeReadme, name: 'README.md', content: '# 代码仓库 README\n' };

    await w.StudyPanel.syncFromBilibili();
    await w.StudyPanel.fetchBilibiliSubtitles();
    await w.StudyPanel.seek(340);

    assert.equal(w.StudyPanel.getState().studyBaseDir, '', '独立学习库模式下 studyBaseDir 默认为空，不套 study/ 目录');
    assert.equal(w.StudyPanel.getState().courseDir, 'Transformer-原理精讲-123456', '独立学习库课程直接平铺在根目录');

    // 速记不得写入代码仓库 README.md，必须写入 <libraryRoot>/<课程slug>/notes.md
    const qRes = await w.StudyPanel.addQuickNote('独立学习库速记内容');
    assert.equal(qRes.ok, true);
    assert.equal(files.get(normKey(codeReadme)), '# 代码仓库 README\n', '速记不污染代码仓库的 README.md');
    const libNotesAbs = 'D:\\MyStudyLib\\Transformer-原理精讲-123456\\notes.md';
    assert(files.get(normKey(libNotesAbs)).includes('独立学习库速记内容'), '速记直接写入 <libraryRoot>/<课程slug>/notes.md 无套娃');
    assert.equal(files.has(normKey('D:\\MyStudyLib\\study\\Transformer-原理精讲-123456\\notes.md')), false, '绝不在独立学习库下生成多余 study/ 目录');

    // 截帧、大纲、Viewer.openFile 打开均直接以 <libraryRoot>/<课程slug>/ 为目录
    const cap = await w.StudyPanel.insertFrameIntoNotes();
    assert.equal(cap.ok, true);
    assert(cap.absPath.startsWith('D:\\MyStudyLib\\Transformer-原理精讲-123456\\frames\\'));
    assert(binaryFiles.has(normKey(cap.absPath)), '截帧 PNG 写入无套娃目录');

    await w.StudyPanel.generateQuickOutline();
    const libOutlineAbs = 'D:\\MyStudyLib\\Transformer-原理精讲-123456\\outline.json';
    assert(files.has(normKey(libOutlineAbs)), '大纲直接写入 <libraryRoot>/<课程slug>/outline.json');

    await w.StudyPanel.openOrCreateArtifact('notes');
    assert.equal(normKey(openedFiles.at(-1)), normKey(libNotesAbs), 'Viewer.openFile 打开无套娃学习库笔记');
    await w.StudyPanel.openOrCreateArtifact('drawio');
    const libDiagramAbs = 'D:\\MyStudyLib\\Transformer-原理精讲-123456\\diagram.drawio';
    assert.equal(normKey(openedFiles.at(-1)), normKey(libDiagramAbs), 'Viewer.openFile 打开无套娃学习库图表');

    // askAi 携带 studyRoot 与绝对路径上下文及提示词
    await w.StudyPanel.askAi('outline');
    const outlineCall = aiCalls.at(-1);
    const outlinePayload = JSON.parse(outlineCall.attachment.content);
    assert.equal(outlinePayload.studyRoot, 'D:\\MyStudyLib');
    assert.equal(normKey(outlinePayload.notesAbsPath), normKey(libNotesAbs));
    assert.equal(normKey(outlinePayload.outlineAbsPath), normKey(libOutlineAbs));
    assert.equal(normKey(outlinePayload.transcriptAbsPath), normKey('D:\\MyStudyLib\\Transformer-原理精讲-123456\\transcript.json'));
    assert.equal(normKey(outlinePayload.diagramAbsPath), normKey(libDiagramAbs));
    assert(outlineCall.prompt.includes(libOutlineAbs), 'askAi 提示词包含独立学习库绝对路径');
  }, { freshLibrary: true });

  await runTest('设置弹层统一管理学习文件夹、study:fs-changed 刷新大纲与切回跟随项目才落入 study/', async ({ w, d, files, shellCalls, openProjectCalls, watchRootCalls, triggerFsChanged, triggerStudyFsChanged, normKey }) => {
    await w.StudyPanel.setLibraryRoot('D:\\MyStudyLib');
    await w.StudyPanel.importLocalVideo();
    assert.equal(w.StudyPanel.getState().courseDir, 'lecture1', '独立学习库本地视频目录直接平铺为 lecture1');

    const statusBtn = d.getElementById('study-status-course');
    const settingsPop = d.getElementById('study-settings-pop');
    assert(statusBtn.textContent.includes('学习库 · MyStudyLib'));
    statusBtn.click();
    assert(!settingsPop.classList.contains('hidden'), '点击底栏学习库入口弹出设置弹层');
    assert(settingsPop.classList.contains('study-popover-bottom'), '从底栏触发时就近靠底展开');
    assert.equal(d.getElementById('study-lib-full-path').textContent, 'D:\\MyStudyLib');

    const followSwitch = d.getElementById('study-lib-follow-project');
    assert.equal(followSwitch.getAttribute('aria-checked'), 'false', '独立学习库模式下跟随项目开关为关闭');

    d.getElementById('study-lib-reveal').click();
    assert.equal(shellCalls.at(-1), 'D:\\MyStudyLib', '支持在系统文件夹打开学习库');

    d.getElementById('study-lib-open-tree').click();
    assert.equal(openProjectCalls.at(-1), 'D:\\MyStudyLib', '支持在左侧工程树打开此学习库');
    assert(settingsPop.classList.contains('hidden'), '执行跳转后自动关闭弹层');

    // study:fs-changed 触发独立学习库无套娃目录大纲刷新，非当前根的 fs:changed 忽略
    w.StudyPanel.setSubView('outline');
    assert.equal(w.StudyPanel.getState().outlineCount, 0);
    files.set(normKey('D:\\MyStudyLib\\lecture1\\outline.json'), JSON.stringify({
      generatedBy: 'ai',
      sections: [
        { from: 0, to: 180, title: '第一节：背景动机' },
        { from: 180, to: 420, title: '第二节：核心机制' },
      ],
    }));
    triggerFsChanged({ root: 'D:\\other_code_proj' });
    await tick(400);
    assert.equal(w.StudyPanel.getState().outlineCount, 0, '非当前学习库目录变动不误触发');

    triggerStudyFsChanged({ root: 'D:\\MyStudyLib', path: 'lecture1/outline.json' });
    await tick(420);
    assert.equal(w.StudyPanel.getState().outlineCount, 2, 'study:fs-changed 防抖刷新独立学习库大纲');

    // 通过设置弹层开关切回「改为跟随当前代码项目（写入项目 study/）」
    w.App.root = 'D:\\proj_follow';
    d.getElementById('study-settings-btn').click();
    assert(!settingsPop.classList.contains('study-popover-bottom'), '从顶栏齿轮触发时靠顶展开');
    followSwitch.click();
    await tick(20);
    assert.equal(w.StudyPanel.getState().libraryMode, 'project');
    assert.equal(followSwitch.getAttribute('aria-checked'), 'true', '切换后跟随项目开关高亮激活');
    assert.equal(w.StudyPanel.getState().studyBaseDir, 'study', '跟随代码项目模式恢复默认 study/ 目录');
    assert.equal(w.StudyPanel.getState().effectiveStudyRoot, 'D:\\proj_follow');
    assert.equal(watchRootCalls.at(-1), '', '切回跟随当前项目时关闭独立学习库 watcher');
    assert(statusBtn.textContent.includes('当前项目 · proj_follow'));

    await w.StudyPanel.importLocalVideo('D:\\courses\\lecture1.mp4');
    assert.equal(w.StudyPanel.getState().courseDir, 'study/lecture1', '仅在跟随项目模式下课程才落入 study/<slug>');
  }, { freshLibrary: true });

  await runTest('旧版 library 缓存遗留 studyBaseDir:study 自动去套娃 + 底行附画面图标开关状态切换', async ({ w, d, files, aiCalls, normKey }) => {
    // 1. 模拟旧版独立学习库缓存中残留 studyBaseDir: "study"，加载时自动清理去套娃
    files.set(normKey('D:\\LegacyLib\\.study\\source.json'), JSON.stringify({
      mode: 'local',
      sourcePath: 'D:\\courses\\lecture1.mp4',
      title: 'lecture1',
      studyBaseDir: 'study',
      courseDir: 'study/lecture1',
    }));
    await w.StudyPanel.setLibraryRoot('D:\\LegacyLib');
    assert.equal(w.StudyPanel.getState().studyBaseDir, '', '旧版遗留 study 套娃默认值自动清理');
    assert.equal(w.StudyPanel.getState().courseDir, 'lecture1', '去套娃后直接落到 lecture1');

    // 2. 底行「附画面」图标开关按钮：无文字 checkbox，支持 aria-pressed / .active 切换与控制 AI 附截图
    await w.StudyPanel.syncFromBilibili();
    await w.StudyPanel.fetchBilibiliSubtitles();
    const withFrameBtn = d.getElementById('study-with-frame');
    assert.equal(withFrameBtn.tagName, 'BUTTON', '附画面已改为紧凑图标开关按钮');
    assert.equal(d.querySelectorAll('.study-action-strip input[type="checkbox"]').length, 0, '底行不再渲染占空间的文字复选框');
    assert.equal(withFrameBtn.getAttribute('aria-pressed'), 'true', '默认开启附画面');
    assert(withFrameBtn.classList.contains('active'), '开启时带 active 高亮');
    assert(withFrameBtn.title.includes('附带当前画面'));

    // 关闭附画面开关后，提问不再附带截图
    withFrameBtn.click();
    assert.equal(withFrameBtn.getAttribute('aria-pressed'), 'false');
    assert(!withFrameBtn.classList.contains('active'));
    assert.equal(w.StudyPanel.getState().withFrame, false);
    await w.StudyPanel.askAi('explain');
    assert.equal(aiCalls.at(-1).imageDataUrl, '', '关闭附画面后 askAi 不再附带画面截图');

    // 再点开启，askAi 重新附带画面截图
    withFrameBtn.click();
    assert.equal(withFrameBtn.getAttribute('aria-pressed'), 'true');
    assert(withFrameBtn.classList.contains('active'));
    await w.StudyPanel.askAi('explain');
    assert(aiCalls.at(-1).imageDataUrl.startsWith('data:image/png;base64,'), '重新开启附画面后恢复附带画面截图');
  }, { freshLibrary: true });

  console.log('学习工作台 ' + passed + ' 通过 / 0 失败');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
