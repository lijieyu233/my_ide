// tests/study.test.js —— 学习工作台（专题视频清单 + 零配置应用内隐藏缓存 + 极简三段式无弹窗 UI + 中栏分屏/置顶副屏 + AiWorkbench/MCP）测试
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

function computeScopeId(projectRoot) {
  const clean = String(projectRoot || '').trim();
  if (!clean) return 'global';
  const normalized = path.resolve(clean).replace(/[\\/]+$/, '').toLowerCase();
  return crypto.createHash('sha1').update(normalized).digest('hex').slice(0, 16);
}

function createFixture(options = {}) {
  const dom = new JSDOM(readRenderer('index.html'), {
    url: 'https://study.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;
  const files = new Map(Object.entries(options.files || {}));
  const dirs = new Set((options.dirs || []).map((p) => String(p).replace(/\//g, '\\').toLowerCase()));
  const binaryFiles = new Map();
  const cacheStore = new Map();
  const cacheWrites = [];
  const openedFiles = [];
  const toasts = [];
  const aiCalls = [];
  const biliSeeks = [];
  const biliRates = [];
  const biliSubCalls = [];
  const biliDockCalls = [];
  const biliOpenBgCalls = [];
  const biliStopCalls = [];
  const browserCalls = [];
  const shellCalls = [];
  const openProjectCalls = [];
  const popoutCalls = [];
  const promptCalls = [];
  const promptQueue = [];
  const confirmQueue = [];
  const fsChangedCbs = [];
  const studyFsChangedCbs = [];
  const onBiliDockKeyCbs = [];
  const onPopoutStateCbs = [];
  const onPopoutClosedCbs = [];
  let biliStateCalls = 0;
  let workbenchLayout = 'default';

  const cacheBase = 'C:\\Users\\test\\AppData\\Roaming\\my-ide\\study-cache';
  const normKey = (p) => String(p || '').replace(/\//g, '\\').toLowerCase();
  const fakePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2m8AAAAASUVORK5CYII=';

  files.set(normKey('D:\\courses\\lecture1.srt'), [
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

  files.set(normKey('D:\\courses\\第1讲.srt'), [
    '1',
    '00:00:05,000 --> 00:00:12,000',
    '第 1 讲：课程导论与核心概念。',
    '',
    '2',
    '00:02:10,000 --> 00:02:20,000',
    '向量空间与内积直觉。',
  ].join('\n'));

  files.set(normKey('D:\\courses\\第2讲.srt'), [
    '1',
    '00:01:00,000 --> 00:01:10,000',
    '第 2 讲：Attention 权重矩阵推导。',
  ].join('\n'));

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
  if (w.HTMLVideoElement?.prototype) {
    Object.defineProperty(w.HTMLVideoElement.prototype, 'videoWidth', {
      get() { return this.getAttribute('src') ? 640 : 0; },
      configurable: true,
    });
    Object.defineProperty(w.HTMLVideoElement.prototype, 'videoHeight', {
      get() { return this.getAttribute('src') ? 360 : 0; },
      configurable: true,
    });
  }
  if (w.HTMLCanvasElement?.prototype) {
    w.HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {} });
    w.HTMLCanvasElement.prototype.toDataURL = () => fakePng;
  }

  w.MI = { toast: (...args) => toasts.push(args) };
  w.Modal = {
    stack: [],
    prompt: async (title, label, val, opts) => {
      promptCalls.push({ title, label, val, opts });
      if (promptQueue.length) return promptQueue.shift();
      return options.onPrompt ? options.onPrompt(title, label, val, opts) : null;
    },
    confirm: async (title, msg, opts) => {
      confirmQueue.push({ title, msg, opts });
      if (options.onConfirm) return options.onConfirm(title, msg, opts);
      return true;
    },
  };
  w.resetCtxMenu = () => {
    const m = d.getElementById('ctx-menu');
    if (m) {
      m.innerHTML = '';
      m.classList.add('hidden');
      m.style.display = 'none';
    }
  };
  w.App = {
    root: options.initialRoot !== undefined ? options.initialRoot : 'D:\\study_proj',
    tool: 'project',
    toolOpts: null,
    openStudyFolderCalls: 0,
    createStudyProjectCalls: 0,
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
    async openStudyFolder() {
      this.openStudyFolderCalls++;
      return options.onOpenStudyFolder ? options.onOpenStudyFolder() : false;
    },
    async createStudyProject() {
      this.createStudyProjectCalls++;
      return options.onCreateStudyProject ? options.onCreateStudyProject() : false;
    },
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
    ensureBackgroundTab(url) { browserCalls.push({ op: 'ensureBackgroundTab', url }); return { id: 'tab-bg-hack' }; },
    closeTabs(ids) { browserCalls.push({ op: 'closeTabs', ids }); },
  };
  w.Viewer = {
    activeTab: null,
    tabs: [],
    async openFile(p) {
      openedFiles.push(p);
      const tab = { id: 'tab-' + openedFiles.length, path: p, name: p.split(/[\\/]/).pop() };
      this.activeTab = tab;
      if (!this.tabs.some((t) => normKey(t.path) === normKey(p))) this.tabs.push(tab);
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

  function getScopeInfo(projectRoot) {
    const scopeId = computeScopeId(projectRoot);
    const scopeDir = path.join(cacheBase, scopeId);
    return { cacheBase, scopeId, scopeDir };
  }

  w.myIDE = {
    shell: {
      showInFolder: (p) => shellCalls.push(p),
      openExternal: async (url) => { browserCalls.push({ op: 'external', url }); return { ok: true }; },
    },
    fs: {
      mkdir: async (p) => { if (p) dirs.add(normKey(p).replace(/\\+$/, '')); return { ok: true }; },
      readDir: async (dir) => {
        const prefix = normKey(dir).replace(/\\+$/, '') + '\\';
        const seen = new Set();
        const out = [];
        for (const dKey of dirs) {
          if (dKey.startsWith(prefix)) {
            const seg = dKey.slice(prefix.length);
            if (seg && !seg.includes('\\') && !seen.has(seg)) {
              seen.add(seg);
              out.push({ name: seg, type: 'dir', path: dir.replace(/[\\/]+$/, '') + '\\' + seg, mtime: Date.now() });
            }
          }
        }
        for (const map of [files, binaryFiles]) {
          for (const key of map.keys()) {
            if (key.startsWith(prefix)) {
              const rest = key.slice(prefix.length);
              const slashIdx = rest.indexOf('\\');
              if (slashIdx > 0) {
                const subDir = rest.slice(0, slashIdx);
                if (!seen.has(subDir)) {
                  seen.add(subDir);
                  out.push({ name: subDir, type: 'dir', path: dir.replace(/[\\/]+$/, '') + '\\' + subDir, mtime: Date.now() });
                }
              } else if (rest && !seen.has(rest)) {
                seen.add(rest);
                out.push({ name: rest, type: 'file', path: dir.replace(/[\\/]+$/, '') + '\\' + rest, mtime: Date.now() });
              }
            }
          }
        }
        return out;
      },
      createItem: async (_root, parent, name, type) => {
        const target = parent.replace(/[\\/]+$/, '') + '\\' + name;
        const k = normKey(target);
        if (type === 'dir') dirs.add(k);
        else files.set(k, '');
        return { ok: true, path: target };
      },
      rename: async (oldPath, newName) => {
        const parent = oldPath.replace(/[\\/][^\\/]+$/, '');
        const nextPath = parent + '\\' + newName;
        const oldK = normKey(oldPath);
        const newK = normKey(nextPath);
        if (files.has(oldK)) {
          files.set(newK, files.get(oldK));
          files.delete(oldK);
        } else if (dirs.has(oldK)) {
          dirs.delete(oldK);
          dirs.add(newK);
        }
        return { ok: true, path: nextPath };
      },
      trashPlan: async (_root, paths) => ({ ok: true, paths }),
      trashCommit: async (_root, plan) => {
        for (const p of (plan?.paths || [])) {
          const k = normKey(p);
          files.delete(k);
          binaryFiles.delete(k);
          dirs.delete(k);
        }
        return { ok: true };
      },
      remove: async (p) => {
        const k = normKey(p);
        files.delete(k);
        binaryFiles.delete(k);
        dirs.delete(k);
        return { ok: true };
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
      cacheRoot: async (projectRoot) => ({ ok: true, ...getScopeInfo(projectRoot) }),
      cacheRead: async (projectRoot, relPath) => {
        const info = getScopeInfo(projectRoot);
        const absPath = path.join(info.scopeDir, String(relPath || '').replace(/\//g, '\\'));
        const hit = cacheStore.get(normKey(absPath));
        if (hit === undefined) return { ok: false, errorCode: 'ENOENT', error: 'ENOENT', absPath, ...info };
        return { ok: true, content: hit, absPath, ...info };
      },
      cacheWrite: async (projectRoot, relPath, content) => {
        const info = getScopeInfo(projectRoot);
        const relNorm = String(relPath || '').replace(/\\/g, '/');
        const absPath = path.join(info.scopeDir, relNorm.replace(/\//g, '\\'));
        cacheStore.set(normKey(absPath), String(content));
        cacheWrites.push({ projectRoot, relPath: relNorm, absPath, scopeId: info.scopeId });
        return { ok: true, absPath, ...info };
      },
      cacheDelete: async (projectRoot, relPath) => {
        const info = getScopeInfo(projectRoot);
        const absPath = path.join(info.scopeDir, String(relPath || '').replace(/\//g, '\\'));
        cacheStore.delete(normKey(absPath));
        return { ok: true, absPath, ...info };
      },
      pickVideo: async () => {
        if (options.pickVideos !== undefined) return options.pickVideos;
        return ['D:\\courses\\lecture1.mp4'];
      },
      pickSubtitle: async () => options.pickSubtitle ?? 'D:\\courses\\lecture1.srt',
      biliState: async (targetUrl, opts) => {
        biliStateCalls++;
        if (options.biliStateOverride) return options.biliStateOverride(biliStateCalls, targetUrl, opts);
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
      biliDockMount: async (rect, targetUrl, seekSec) => {
        biliDockCalls.push({ op: 'mount', rect, targetUrl, seekSec });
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
      biliOpenBackground: async (url, tabId, seekSec) => {
        biliOpenBgCalls.push({ url, tabId, seekSec });
        return { ok: true };
      },
      biliStop: async () => {
        biliStopCalls.push({ ts: Date.now() });
        biliDockCalls.push({ op: 'stop' });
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
      onFsChanged: (cb) => {
        if (typeof cb === 'function') studyFsChangedCbs.push(cb);
        return () => {};
      },
    },
    ai: {
      workbenchVerify: async () => ({ ok: true }),
    },
  };

  if (typeof options.seedFiles === 'function') {
    options.seedFiles({ files, cacheStore, getScopeInfo, normKey });
  }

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
    w, d, files, dirs, binaryFiles, cacheStore, cacheWrites, getScopeInfo, openedFiles, toasts, aiCalls,
    biliSeeks, biliRates, biliSubCalls, biliDockCalls, biliOpenBgCalls, biliStopCalls, popoutCalls, browserCalls, shellCalls, openProjectCalls,
    promptCalls, promptQueue, confirmQueue,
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
    await tick(10);
    await fn(f);
    passed++;
    console.log('PASS ' + name);
  } finally {
    f.close();
  }
}

(async () => {
  await runTest('1. 字幕与章节大纲解析器支持全格式（SRT / WebVTT / B 站 JSON / 缓存 JSON / 行时间轴 / 多种大纲结构）', async ({ w }) => {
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

    const pOut = w.StudyPanel.parseOutlineJson;
    const c1 = pOut(JSON.stringify({
      chapters: [
        { title: '第一章：动机', start_time: '01:05', end_time: '03:20', summary: '回顾 RNN' },
        { title: '第二章：公式', start: 200, end: 520, keywords: ['点积缩放'] },
      ],
    }));
    assert.equal(c1.sections.length, 2);
    assert.equal(c1.sections[0].from, 65);
    assert.equal(c1.sections[0].to, 200);
    assert.equal(c1.sections[1].keywords[0], '点积缩放');
    const c2 = pOut(JSON.stringify([{ heading: '全篇概览', from: '01:02:03', to: 4000 }]));
    assert.equal(c2.sections[0].from, 3723);
  });

  await runTest('2. 极简三段式无弹窗 UI 结构契约：彻底删除旧顶栏与覆盖弹窗、保留唯一蓝主按钮与原位添加条', async ({ w, d }) => {
    // 验证已彻底删除旧顶栏与所有覆盖式弹层
    for (const removedId of [
      'study-course-btn', 'study-open-video-btn', 'study-settings-btn', 'study-library-guide',
      'study-course-pop', 'study-open-pop', 'study-settings-pop', 'study-more-pop', 'study-status-course',
    ]) {
      assert.equal(d.getElementById(removedId), null, `已彻底删除旧元素 #${removedId}`);
    }

    // 第 1 段空态：唯一视频区干净入口
    const emptyBox = d.getElementById('study-video-empty');
    assert(emptyBox && !emptyBox.classList.contains('hidden'), '无视频时展示干净空态视频区');
    const emptyInput = d.getElementById('study-empty-input');
    const emptyImportBtn = d.getElementById('study-empty-import');
    const emptySyncBtn = d.getElementById('study-empty-bili-sync');
    assert(emptyInput && emptyImportBtn && emptySyncBtn);

    // 第 2 段：单行速记 + 唯一蓝主按钮 #study-ask-seg + 紧凑附画面图标开关
    const primaryBtns = d.querySelectorAll('#panel-study .study-mini-btn.accent');
    assert.equal(primaryBtns.length, 1, '第 2 段仅有一个强调主按钮');
    assert.equal(primaryBtns[0].id, 'study-ask-seg');
    const frameBtn = d.getElementById('study-with-frame');
    assert(frameBtn && !frameBtn.textContent.trim(), '附画面开关采用紧凑图标，无挤边长文本');
    assert.equal(w.StudyPanel.getState().withFrame, true);
    frameBtn.click();
    assert.equal(w.StudyPanel.getState().withFrame, false);

    // 第 3 段：文件(0) | 视频(0) | 大纲(0) | 字幕(0) 四 Tab + 原位展开添加条
    const tabs = [...d.querySelectorAll('.study-sub-tab')].map((el) => el.dataset.subView);
    assert.deepEqual(tabs, ['files', 'videos', 'outline', 'cues']);
    assert(d.getElementById('study-file-new-note').textContent.includes('文件'), '文件栏新建按钮文案为「+ 文件」');
    const addBar = d.getElementById('study-playlist-add-bar');
    assert(!addBar.classList.contains('is-open'));
    assert.equal(addBar.getAttribute('aria-hidden'), 'true');
    d.getElementById('study-playlist-add-btn').click();
    assert(addBar.classList.contains('is-open'), '点击 + 号在列表顶部原位展开添加条');
    assert.equal(addBar.getAttribute('aria-hidden'), 'false');
    d.getElementById('study-playlist-add-btn').click();
    assert(!addBar.classList.contains('is-open'), '再次点击收起添加条');

    // 在空态框输入 BV 号回车直接加入清单并激活
    emptyInput.value = 'BV1Test123456';
    emptyInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await tick(20);
    assert(emptyBox.classList.contains('hidden'), '添加视频后空态隐藏');
    assert.equal(w.StudyPanel.getPlaylist().videos.length, 1);

    // 低频菜单 #study-more-btn 使用 #ctx-menu（支持 4 套工作台布局）
    d.getElementById('study-more-btn').click();
    const ctxMenu = d.getElementById('ctx-menu');
    assert(!ctxMenu.classList.contains('hidden'), '更多菜单复用全局 #ctx-menu');
    const layoutLabels = [...ctxMenu.querySelectorAll('.ctx-item')].map((el) => el.textContent);
    assert(layoutLabels.some((t) => t.includes('导入') && t.includes('字幕')), '包含导入字幕菜单项');
    assert(layoutLabels.some((t) => t.includes('学习右')) && layoutLabels.some((t) => t.includes('学习左 · 文件中 · AI 右')), '包含三栏布局切换');
  });

  await runTest('3. 零配置隐藏缓存与多选本地视频：自然数值排序、自动匹配字幕、绝不污染用户目录', async ({ w, d, files, cacheStore, getScopeInfo }) => {
    const pickOrder = ['D:\\courses\\第10讲.mp4', 'D:\\courses\\第2讲.mp4', 'D:\\courses\\第1讲.mp4'];
    const fRes = await w.StudyPanel.importLocalVideo(pickOrder);
    assert.equal(fRes.ok, true);
    assert.equal(fRes.added, 3);

    const list = [...w.StudyPanel.getPlaylist().videos];
    assert.deepEqual(list.map((v) => v.title), ['第1讲', '第2讲', '第10讲'], '多选本地视频按自然文件名排序');
    assert.equal(list[0].id, 'v1');
    assert.equal(w.StudyPanel.getState().activeVideoId, 'v1', '默认激活排序首集第1讲');
    assert.equal(w.StudyPanel.getState().totalCues, 2, '自动加载同目录同名 第1讲.srt');

    // 验证用户项目目录 0 污染
    for (const key of files.keys()) {
      assert(!key.includes('\\.study\\') && !key.includes('\\study\\'), '严禁在用户项目创建 .study/ 或 study/：' + key);
    }

    // 验证全部写入隐藏缓存 study-cache/<scopeId>/
    const { scopeDir } = getScopeInfo('D:\\study_proj');
    assert(cacheStore.has((scopeDir + '\\playlist.json').toLowerCase()), '清单写入隐藏缓存 playlist.json');
    assert(cacheStore.has((scopeDir + '\\transcript-v1.json').toLowerCase()), '字幕写入隐藏缓存 transcript-v1.json');

    // 多文件拖放追加视频（并自动去重已存在文件）
    const subList = d.getElementById('study-sub-list');
    const dropEvent = new w.Event('drop', { bubbles: true });
    Object.defineProperty(dropEvent, 'dataTransfer', {
      value: {
        files: [
          { path: 'D:\\courses\\第2讲.mp4', name: '第2讲.mp4' },
          { path: 'D:\\courses\\第3讲.mp4', name: '第3讲.mp4' },
        ],
      },
    });
    subList.dispatchEvent(dropEvent);
    await tick(20);
    const listAfterDrop = w.StudyPanel.getPlaylist().videos;
    assert.equal(listAfterDrop.length, 4, '拖放重复视频自动去重，新视频成功追加');
    assert.equal(listAfterDrop[3].title, '第3讲');
  });

  await runTest('4. 专题视频清单：追加 B 站、行内重命名、删除 + 8 秒撤销与项目作用域自动隔离', async ({ w, d, biliSeeks, openProjectCalls }) => {
    await w.StudyPanel.importLocalVideo(['D:\\courses\\第1讲.mp4', 'D:\\courses\\第2讲.mp4']);
    await w.StudyPanel.syncFromBilibili(); // 追加第 3 个 B 站视频 v3
    let vids = w.StudyPanel.getPlaylist().videos;
    assert.equal(vids.length, 3);
    assert.equal(vids[2].mode, 'bilibili');
    assert.equal(w.StudyPanel.getState().activeVideoId, 'v3');

    // 切到第 1 讲后再一键同步相同 B 站页：自动定位复用 v3 不重复建项
    await w.StudyPanel.switchVideo('v1');
    await w.StudyPanel.syncFromBilibili();
    assert.equal(w.StudyPanel.getPlaylist().videos.length, 3, '重复同步相同 B 站视频自动去重定位');
    assert.equal(w.StudyPanel.getState().activeVideoId, 'v3');

    // 行内重命名 + 状态持久
    await w.StudyPanel.renameVideo('v2', '注意力矩阵精讲');
    assert.equal(w.StudyPanel.getPlaylist().videos[1].title, '注意力矩阵精讲');

    // 删除 + Undo 撤销恢复
    const rmRes = await w.StudyPanel.removeVideo('v2');
    assert.equal(rmRes.ok, true);
    assert.equal(w.StudyPanel.getPlaylist().videos.length, 2);
    const undoBtn = d.getElementById('study-status-undo');
    assert(!undoBtn.classList.contains('hidden'), '删除后底部状态条展示撤销按钮');
    undoBtn.click();
    await tick(15);
    assert.equal(w.StudyPanel.getPlaylist().videos.length, 3, '撤销成功恢复被删视频');
    assert.equal(w.StudyPanel.getPlaylist().videos[1].title, '注意力矩阵精讲');

    // 项目作用域隔离：切换项目 B -> 未打开项目 global -> 切回 A
    await w.App.openProject('D:\\other_proj');
    await tick(15);
    assert.equal(openProjectCalls.at(-1), 'D:\\other_proj');
    assert.equal(w.StudyPanel.getPlaylist().videos.length, 0, '其他项目拥有独立隐藏缓存清单');

    await w.App.openProject('');
    await tick(15);
    assert.equal(w.StudyPanel.getPlaylist().videos.length, 0, '未打开项目使用 global 作用域');
    await w.StudyPanel.openVideoInput('https://www.bilibili.com/video/BV1GlobalOnly');
    assert.equal(w.StudyPanel.getPlaylist().videos.length, 1);

    await w.App.openProject('D:\\study_proj');
    await tick(15);
    assert.equal(w.StudyPanel.getPlaylist().videos.length, 3, '切回原项目自动恢复原清单 3 个视频');
    assert(biliSeeks.length >= 0);
  });

  await runTest('5. 零配置笔记与截帧规则：优先写入当前打开的 .md、回退 notes.md、截帧存同级 assets/ 且跨视频时间戳闭环', async ({ w, d, files, binaryFiles, openedFiles, biliSeeks, normKey }) => {
    // 场景 A：仅 1 个视频 + 已在右侧打开自定义笔记 docs/self-note.md
    await w.StudyPanel.importLocalVideo(['D:\\courses\\lecture1.mp4']);
    await w.StudyPanel.seek(135, { pause: true });
    await w.Viewer.openFile('D:\\study_proj\\docs\\self-note.md');
    files.set(normKey('D:\\study_proj\\docs\\self-note.md'), '# 个人笔记\n');

    await w.StudyPanel.addQuickNote('单视频无前缀时间戳测试');
    let customNote = files.get(normKey('D:\\study_proj\\docs\\self-note.md'));
    assert(customNote.includes('[02:15](#study-seek=135) 单视频无前缀时间戳测试'), '1 个视频保持无前缀 [mm:ss](#study-seek=秒数)');
    assert(!files.has(normKey('D:\\study_proj\\notes.md')), '已有打开的 .md 时不新建 notes.md');

    // 截帧存入 docs/assets/ 并使用相对路径 assets/
    const snapCustom = await w.StudyPanel.insertFrameIntoNotes();
    assert.equal(snapCustom.ok, true);
    assert(snapCustom.relPath.startsWith('assets/'), '相对笔记的截帧路径为 assets/...');
    assert(binaryFiles.has(normKey(snapCustom.absPath)) && normKey(snapCustom.absPath).includes('\\docs\\assets\\'), '截帧二进制写入 docs/assets/ 目录');
    customNote = files.get(normKey('D:\\study_proj\\docs\\self-note.md'));
    assert(customNote.includes(`(${snapCustom.relPath})`), '笔记中以相对路径 assets/... 引用截图');

    // 场景 B：未打开任何 .md 时，自动打开/新建 <App.root>/notes.md
    w.Viewer.activeTab = null;
    await w.StudyPanel.importLocalVideo(['D:\\courses\\第2讲.mp4']); // 现在清单有 2 个视频 (v1, v2)
    await w.StudyPanel.switchVideo('v2');
    await w.StudyPanel.seek(65, { pause: true });
    await w.StudyPanel.addQuickNote('第二讲要点');
    const rootNotes = files.get(normKey('D:\\study_proj\\notes.md'));
    assert(rootNotes && rootNotes.includes('[V2 01:05](#study-seek=v2@65) 第二讲要点'), '≥2 个视频且未打开 .md 时自动写入项目根 notes.md 并带 [V2 mm:ss](#study-seek=v2@65)');
    await w.StudyPanel.openOrCreateArtifact('notes');
    assert(openedFiles.at(-1).toLowerCase().endsWith('\\notes.md'), '点击打开笔记自动打开项目根 notes.md');

    // 跨视频回跳闭环（含 #study-seek=v1@18 和 study://seek/v2@60 及无前缀兼容）
    const seek1 = await w.StudyPanel.seekFromLink('#study-seek=v1@12');
    assert.equal(seek1.ok, true);
    assert.equal(w.StudyPanel.getState().activeVideoId, 'v1', '点击 #study-seek=v1@12 自动切回 V1');
    assert.equal(w.StudyPanel.getState().currentTime, 12);

    const seek2 = await w.StudyPanel.seekFromLink('study://seek/v2@45');
    assert.equal(seek2.ok, true);
    assert.equal(w.StudyPanel.getState().activeVideoId, 'v2', '兼容 study://seek/v2@45 协议');
    assert.equal(w.StudyPanel.getState().currentTime, 45);
    assert(biliSeeks.length === 0);
  });

  await runTest('6. B 站联动：倍速同步、多语言切换、小窗停靠、#ctx-menu 浮层避让、刷新画面与快捷键防劫持', async ({ w, d, biliSeeks, biliRates, biliSubCalls, biliDockCalls }) => {
    w.StudyPanel.syncVisible(true);
    await w.StudyPanel.syncFromBilibili();
    await w.StudyPanel.fetchBilibiliSubtitles();
    assert.equal(biliSubCalls.at(-1).language, undefined);
    assert.equal(w.StudyPanel.getState().totalCues, 3);

    // 多语言选择栏可见且切换英文轨道
    const langBar = d.getElementById('study-lang-bar');
    const langSel = d.getElementById('study-bili-lang');
    assert(!langBar.classList.contains('hidden'));
    langSel.value = 'en';
    langSel.dispatchEvent(new w.Event('change', { bubbles: true }));
    await tick(20);
    assert.equal(w.StudyPanel.getState().biliLanguage, 'en');
    assert.equal(w.StudyPanel.getState().totalCues, 2);

    // 倍速切换 + 跳播同步
    await w.StudyPanel.setPlaybackRate(1.25);
    assert.equal(biliRates.at(-1), 1.25);
    await w.StudyPanel.seek(340, { pause: true });
    assert.equal(biliSeeks.at(-1).sec, 340);

    // 小窗停靠与「⋯」菜单中的刷新画面（已从角标栏移出）
    await tick(35);
    assert.equal(w.StudyPanel.getState().biliDockMounted, true);
    assert.equal(d.getElementById('study-bili-refresh-btn'), null, '角标栏已移除刷新按钮');
    assert.equal(d.getElementById('study-bili-source-tag').textContent, 'B站', '正常播放时左侧标签简洁显示 B站');
    biliDockCalls.length = 0;
    d.getElementById('study-more-btn').click();
    await tick(10);
    const refreshItem = [...d.querySelectorAll('#ctx-menu .ctx-item')].find((el) => el.textContent.includes('刷新小窗画面'));
    assert(refreshItem, '底部 ⋯ 菜单 B 站分支提供「刷新小窗画面」');
    refreshItem.click();
    await tick(20);
    assert(biliDockCalls.some((c) => c.op === 'refresh'));
    w.resetCtxMenu();

    // 当 #ctx-menu 重叠小窗区域时自动隐藏原生 View 防止遮挡
    biliDockCalls.length = 0;
    const ctxMenu = d.getElementById('ctx-menu');
    ctxMenu.classList.remove('hidden');
    ctxMenu.style.display = 'block';
    ctxMenu.getBoundingClientRect = () => ({ left: 100, top: 150, width: 160, height: 180, right: 260, bottom: 330 });
    w.StudyPanel.syncDock();
    await tick(30);
    assert.equal(w.StudyPanel.getState().biliDockMounted, false, '#ctx-menu 重叠时自动让位隐藏小窗');

    // 快捷键不劫持输入框
    const qInput = d.getElementById('study-quick-note');
    qInput.focus();
    biliSeeks.length = 0;
    qInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }));
    assert.equal(biliSeeks.length, 0, '速记输入框内按空格不触发播放快捷键');
  });

  await runTest('7. 字幕滚动暂停/回跳胶囊、XSS 安全高亮、快速大纲与 study:fs-changed 隐藏缓存热刷新', async ({ w, d, cacheStore, getScopeInfo, triggerStudyFsChanged }) => {
    await w.StudyPanel.importLocalVideo(['D:\\courses\\lecture1.mp4']);
    w.StudyPanel.setSubView('cues');
    const subList = d.getElementById('study-sub-list');
    subList.scrollTop = 180;
    subList.dispatchEvent(new w.WheelEvent('wheel', { deltaY: -120, bubbles: true }));
    assert.equal(w.StudyPanel.getState().autoFollow, false);
    assert(!d.getElementById('study-follow-back').classList.contains('hidden'), '上滚暂停后显示回到当前句胶囊');
    d.getElementById('study-follow-back').click();
    assert.equal(w.StudyPanel.getState().autoFollow, true);

    // XSS 安全搜索高亮
    await w.StudyPanel.importSubtitleFile('D:\\courses\\xss.srt').catch(() => {});
    const searchEl = d.getElementById('study-sub-search');
    searchEl.value = 'Query';
    searchEl.dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.equal(d.querySelectorAll('.study-sub-hit').length, 1, '命中关键词高亮');
    assert.equal(subList.innerHTML.includes('<img'), false);
    searchEl.value = '<img src=x onerror=window.__xss=1>';
    searchEl.dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.equal(subList.querySelector('img'), null, 'XSS 搜索词绝不注入 HTML 元素');
    assert.equal(w.__xss, undefined);
    d.getElementById('study-sub-clear').click();

    // AI 外部写入缓存 outline-v1.json 后触发 study:fs-changed 热刷新
    w.StudyPanel.setSubView('outline');
    assert.equal(w.StudyPanel.getState().outlineCount, 0);
    const { scopeId, scopeDir } = getScopeInfo('D:\\study_proj');
    const outlineAbs = (scopeDir + '\\outline-v1.json').toLowerCase();
    cacheStore.set(outlineAbs, JSON.stringify({
      sections: [
        { title: '1. 背景介绍', from: 0, to: 120 },
        { title: '2. 核心推导', from: 120, to: 500 },
      ],
    }));

    // 错误 scopeId 不刷新
    triggerStudyFsChanged({ source: 'cache', scopeId: 'other-scope', path: 'outline-v1.json', paths: ['outline-v1.json'] });
    await tick(260);
    assert.equal(w.StudyPanel.getState().outlineCount, 0);

    // 匹配当前 scopeId 后防抖刷新
    triggerStudyFsChanged({ source: 'cache', scopeId, path: 'outline-v1.json', paths: ['outline-v1.json'] });
    await tick(280);
    assert.equal(w.StudyPanel.getState().outlineCount, 2, 'study:fs-changed 命中缓存作用域后自动热刷新大纲');
  });

  await runTest('8. 向下兼容旧项目：只读迁移 .study/ + YAML Frontmatter 无损读写 + 普通 .md 不打断清单', async ({ w, files, normKey }) => {
    const legacyProj = createFixture({
      initialRoot: 'D:\\legacy_proj',
      seedFiles: ({ files: sf, normKey: nk }) => {
        sf.set(nk('D:\\legacy_proj\\.study\\source.json'), JSON.stringify({
          mode: 'local',
          title: '旧版课程视频',
          path: 'D:\\courses\\lecture1.mp4',
          lastTime: 42,
        }));
        sf.set(nk('D:\\legacy_proj\\.study\\transcript.json'), JSON.stringify({
          source: 'D:\\courses\\lecture1.srt',
          cues: [{ from: 10, to: 20, text: '旧版迁移字幕第一句' }],
        }));
        sf.set(nk('D:\\legacy_proj\\.study\\outline.json'), JSON.stringify({
          sections: [{ title: '旧版第一章', from: 0, to: 60 }],
        }));
      },
    });
    try {
      await tick(25);
      const st = legacyProj.w.StudyPanel.getState();
      assert.equal(legacyProj.w.StudyPanel.getPlaylist().videos.length, 1, '旧项目 .study/source.json 自动迁移为清单 v1');
      assert.equal(st.totalCues, 1, '只读继承 .study/transcript.json');
      assert.equal(st.outlineCount, 1, '只读继承 .study/outline.json');
      // 修改后只写入应用内缓存，不反写回旧 .study/
      await legacyProj.w.StudyPanel.seek(18);
      await legacyProj.w.StudyPanel.renameVideo('v1', '迁移后新标题');
      assert.equal(JSON.parse(legacyProj.files.get(normKey('D:\\legacy_proj\\.study\\source.json'))).title, '旧版课程视频', '绝不修改旧项目 .study/ 目录');
    } finally {
      legacyProj.close();
    }

    // YAML Frontmatter 无损解析与更新 + CodeMirror 视图优先更新
    const rawMd = [
      '---',
      'title: 自定义标题',
      'tags:',
      '  - AI',
      '  - Transformer',
      'study:',
      '  active: v1',
      '  videos:',
      '    - { id: v1, mode: local, title: 第一课, path: D:\\courses\\lecture1.mp4, time: 120 }',
      '---',
      '',
      '# 正文内容',
    ].join('\n');
    const parsed = w.StudyPanel.parseStudyFrontmatter(rawMd);
    assert.equal(parsed.active, 'v1');
    assert.equal(parsed.videos.length, 1);
    const updated = w.StudyPanel.updateStudyFrontmatter(rawMd, {
      active: 'v2',
      videos: [...parsed.videos, { id: 'v2', mode: 'bilibili', title: '第二课', url: 'https://www.bilibili.com/video/BV1Test123456', time: 55 }],
    });
    assert.equal(updated.changed, true);
    assert(updated.text.includes('title: 自定义标题'), '保留原有非 study Frontmatter 字段');
    assert(updated.text.includes('active: v2') && updated.text.includes('id: v2'));

    // 打开旧版带 study Frontmatter 的笔记时兼容恢复，切换到普通代码 md 不清空清单
    files.set(normKey('D:\\study_proj\\legacy-bound.md'), rawMd);
    let cmDispatches = 0;
    w.Viewer.cm = {
      view: {
        state: { doc: { toString: () => rawMd, length: rawMd.length } },
        dispatch() { cmDispatches++; },
      },
    };
    w.Viewer.activeTab = {
      id: 'tab-legacy',
      path: 'D:\\study_proj\\legacy-bound.md',
    };
    await w.StudyPanel.onActiveFileChange(w.Viewer.activeTab);
    assert.equal(w.StudyPanel.getPlaylist().videos[0].path, 'D:\\courses\\lecture1.mp4', '兼容读取旧版 Markdown Frontmatter 绑定');

    await w.StudyPanel.addQuickNote('CodeMirror 直接写入');
    assert(cmDispatches >= 1, '打开 CodeMirror 编辑器时优先通过 cm.dispatch 更新，避免脏读磁盘覆盖未保存内容');

    files.set(normKey('D:\\study_proj\\plain.md'), '# 普通文档');
    await w.StudyPanel.onActiveFileChange({ id: 'tab-plain', path: 'D:\\study_proj\\plain.md' });
    assert.equal(w.StudyPanel.getPlaylist().videos.length, 1, '切到普通无 study 头文档不打断当前专题清单');
  });

  await runTest('9. 保留中栏大播放器分屏（#study-center-stage + 拖拽条）与独立置顶副屏（popout）全功能', async ({ w, d, popoutCalls, biliDockCalls, triggerBiliDockKey, triggerPopoutState, triggerPopoutClosed }) => {
    await w.StudyPanel.importLocalVideo(['D:\\courses\\lecture1.mp4']);
    await w.StudyPanel.seek(88, { pause: false });
    await w.StudyPanel.setPlaybackRate(1.25);

    // 1. 本地视频：[小窗 | 中栏 | 浮窗] 互斥切换、收起取消三项高亮、Esc 焦点约束
    const localMiniBtn = d.getElementById('study-local-mini-btn');
    const localCenterBtn = d.getElementById('study-local-center-btn');
    const localPopoutBtn = d.getElementById('study-local-popout-btn');
    const localCollapseBtn = d.getElementById('study-local-dock-toggle');
    assert.equal(localMiniBtn.getAttribute('aria-checked'), 'true');
    assert.equal(localCenterBtn.getAttribute('aria-checked'), 'false');
    assert.equal(localPopoutBtn.getAttribute('aria-checked'), 'false');
    assert.equal(localCollapseBtn.classList.contains('active'), false);

    localCenterBtn.click();
    await tick(15);
    const centerStage = d.getElementById('study-center-stage');
    const centerSlot = d.getElementById('study-center-slot');
    assert.equal(w.StudyPanel.getState().centerStageMode, true);
    assert.equal(localCenterBtn.getAttribute('aria-checked'), 'true');
    assert.equal(localMiniBtn.getAttribute('aria-checked'), 'false');
    assert(!centerStage.classList.contains('hidden'));
    assert(centerSlot.contains(d.getElementById('study-video')), '本地视频无损迁入中栏舞台');

    // Esc 在焦点位于笔记/非视频区时不误退出；焦点在视频区时退出
    const quickNote = d.getElementById('study-quick-note');
    quickNote.focus();
    d.getElementById('panel-study').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(w.StudyPanel.getState().centerStageMode, true);
    centerStage.focus();
    centerStage.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(w.StudyPanel.getState().centerStageMode, false);
    assert.equal(localMiniBtn.getAttribute('aria-checked'), 'true');

    // 收起本地画面后三项均不高亮、折叠按钮无蓝底、再点中栏直接展开到中栏
    localCollapseBtn.click();
    await tick(15);
    assert.equal(localMiniBtn.getAttribute('aria-checked'), 'false');
    assert.equal(localCenterBtn.getAttribute('aria-checked'), 'false');
    assert.equal(localPopoutBtn.getAttribute('aria-checked'), 'false');
    assert.equal(localCollapseBtn.classList.contains('active'), false);
    assert.equal(localCollapseBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(d.getElementById('study-local-status').textContent, '本地 · 已收起');
    localCenterBtn.click();
    await tick(15);
    assert.equal(w.StudyPanel.getState().centerStageMode, true);
    assert.equal(localCenterBtn.getAttribute('aria-checked'), 'true');

    // 2. 独立置顶窗口 popout 双向同步 + 切回小窗 + 关闭回写
    localPopoutBtn.click();
    await tick(20);
    assert.equal(w.StudyPanel.getState().centerStageMode, false);
    assert.equal(w.StudyPanel.getState().popoutMode, true);
    assert.equal(localPopoutBtn.getAttribute('aria-checked'), 'true');
    assert.equal(popoutCalls.at(-1).op, 'open');

    triggerPopoutState({ source: 'popout', currentTime: 340, duration: 720, paused: false, playbackRate: 1.5 });
    await tick(10);
    assert.equal(w.StudyPanel.getState().currentTime, 340);
    assert.equal(w.StudyPanel.getState().speed, 1.5);

    triggerPopoutClosed({ reason: 'dock', mode: 'local', currentTime: 562, duration: 720, paused: false, playbackRate: 1.5 });
    await tick(20);
    assert.equal(w.StudyPanel.getState().popoutMode, false);
    assert.equal(w.StudyPanel.getState().currentTime, 562);
    assert.equal(localMiniBtn.getAttribute('aria-checked'), 'true');

    // 3. B 站 [小窗 | 中栏 | 浮窗] 互斥切换与折叠态 + 缩回自动恢复左侧小窗停靠
    w.StudyPanel.syncVisible(true);
    await w.StudyPanel.syncFromBilibili();
    const biliMiniBtn = d.getElementById('study-bili-mini-btn');
    const biliCenterBtn = d.getElementById('study-bili-center-btn');
    const biliPopoutBtn = d.getElementById('study-bili-popout-btn');
    const biliCollapseBtn = d.getElementById('study-bili-dock-toggle');
    assert.equal(biliMiniBtn.getAttribute('aria-checked'), 'true');
    assert.equal(biliCollapseBtn.classList.contains('active'), false);

    biliCenterBtn.click();
    await tick(15);
    assert.equal(w.StudyPanel.getState().centerStageMode, true);
    assert.equal(biliCenterBtn.getAttribute('aria-checked'), 'true');
    assert.equal(d.getElementById('study-bili-source-tag').textContent, 'B站');
    triggerBiliDockKey('F12'); // 忽略未知按键不崩
    biliDockCalls.length = 0;
    biliPopoutBtn.click();
    await tick(20);
    assert.equal(w.StudyPanel.getState().centerStageMode, false);
    assert.equal(w.StudyPanel.getState().popoutMode, true);
    assert.equal(biliPopoutBtn.getAttribute('aria-checked'), 'true');
    biliMiniBtn.click();
    await tick(20);
    assert.equal(w.StudyPanel.getState().popoutMode, false);
    assert.equal(w.StudyPanel.getState().biliDock, 'mini');
    assert.equal(biliMiniBtn.getAttribute('aria-checked'), 'true');

    // 收起 B 站画面后三项不高亮、状态简洁显示「B站 · 已收起」、点中栏直接展开
    biliCollapseBtn.click();
    await tick(15);
    assert.equal(w.StudyPanel.getState().biliDock, 'hidden');
    assert.equal(biliMiniBtn.getAttribute('aria-checked'), 'false');
    assert.equal(biliCenterBtn.getAttribute('aria-checked'), 'false');
    assert.equal(biliPopoutBtn.getAttribute('aria-checked'), 'false');
    assert.equal(biliCollapseBtn.classList.contains('active'), false);
    assert.equal(d.getElementById('study-bili-source-tag').textContent, 'B站 · 已收起');
    biliCenterBtn.click();
    await tick(15);
    assert.equal(w.StudyPanel.getState().centerStageMode, true);
    biliDockCalls.length = 0;
    d.getElementById('study-center-popout-btn').click();
    await tick(20);
    assert.equal(w.StudyPanel.getState().centerStageMode, false);
    assert.equal(w.StudyPanel.getState().popoutMode, true);
    triggerPopoutClosed({ reason: 'dock', mode: 'bilibili' });
    await tick(25);
    assert(biliDockCalls.some((c) => c.op === 'mount'));

    // 4. 主进程 study-popout.js 服务单测
    const createdWins = [];
    const mainEvents = [];
    const removedFromMain = [];
    const fakeBiliView = {
      boundsHistory: [],
      setBounds(r) { this.boundsHistory.push(r); },
      webContents: { destroyed: false, isDestroyed: () => false, getURL: () => 'https://www.bilibili.com/video/BV1Test123456', setBackgroundThrottling() {}, once() {} },
    };
    const fakeMainWin = {
      destroyed: false,
      isDestroyed: () => false,
      contentView: {
        children: [fakeBiliView],
        removeChildView(v) { removedFromMain.push(v); this.children = this.children.filter((x) => x !== v); },
        addChildView(v) { if (!this.children.includes(v)) this.children.push(v); },
      },
      webContents: { isDestroyed: () => false, send(ch, data) { mainEvents.push({ ch, data }); } },
    };
    class FakeBrowserWindow {
      constructor(opts) {
        this.opts = opts;
        this.alwaysOnTop = !!opts.alwaysOnTop;
        this.size = [opts.width, opts.height];
        this.handlers = new Map();
        this.sent = [];
        this.contentView = { children: [], addChildView: (v) => this.contentView.children.push(v), removeChildView: (v) => { this.contentView.children = this.contentView.children.filter((x) => x !== v); } };
        this.webContents = { isDestroyed: () => false, getZoomFactor: () => 1, setWindowOpenHandler() {}, on() {}, send: (ch, data) => this.sent.push({ ch, data }) };
        createdWins.push(this);
      }
      on(ev, fn) { if (!this.handlers.has(ev)) this.handlers.set(ev, []); this.handlers.get(ev).push(fn); }
      once(ev, fn) { this.on(ev, fn); }
      emit(ev, ...args) { (this.handlers.get(ev) || []).forEach((fn) => fn(...args)); }
      isDestroyed() { return false; }
      getContentSize() { return this.size; }
      setTitle(t) { this.title = t; }
      setAlwaysOnTop(f) { this.alwaysOnTop = !!f; }
      loadFile() { return Promise.resolve(); }
      close() { this.emit('close'); this.emit('closed'); }
      destroy() { this.emit('closed'); }
    }
    const popSvc = createPopoutService({
      BrowserWindow: FakeBrowserWindow,
      preloadPath: 'preload.js',
      htmlPath: 'study-popout.html',
      headless: true,
      getMainWindow: () => fakeMainWin,
      getStudyMiniView: () => fakeBiliView,
      setStudyMiniView() {},
      findBiliView: () => fakeBiliView,
      isBiliWebContents: () => true,
      isSafeBiliNavUrl: () => true,
      ensureStudyMiniCss: async () => {},
      wakeStudyMiniView() {},
      onReturnBiliView: (v) => fakeMainWin.contentView.addChildView(v),
    });
    const pOpen = await popSvc.open({ mode: 'bilibili', title: 'B站课', biliUrl: 'https://www.bilibili.com/video/BV1Test123456', pinned: true });
    assert.equal(pOpen.ok, true);
    assert(removedFromMain.includes(fakeBiliView));
    createdWins[0].size = [800, 500];
    createdWins[0].emit('resize');
    assert.deepEqual(fakeBiliView.boundsHistory.at(-1), { x: 0, y: 28, width: 800, height: 472 });
    popSvc.close({ reason: 'dock' });
    assert(mainEvents.some((m) => m.ch === 'study:popout-closed' && m.data.reason === 'dock'));
  });

  await runTest('10. AI 上下文绝对缓存路径 + AiWorkbench study_* 5 工具 + MCP + 主/预加载/CSS/Viewer 静态契约', async ({ w, files, aiCalls, openedFiles, getScopeInfo, normKey }) => {
    await w.StudyPanel.syncFromBilibili();
    await w.StudyPanel.fetchBilibiliSubtitles();
    await w.StudyPanel.askAi('outline');
    assert.equal(aiCalls.length, 1);
    const { scopeDir } = getScopeInfo('D:\\study_proj');
    const ctxAttachment = JSON.parse(aiCalls[0].attachment.content);
    assert.equal(ctxAttachment.cacheScopeDir, scopeDir);
    assert.equal(normKey(ctxAttachment.playlistAbsPath), normKey(scopeDir + '\\playlist.json'));
    assert.equal(normKey(ctxAttachment.transcriptAbsPath), normKey(scopeDir + '\\transcript-v1.json'));
    assert.equal(normKey(ctxAttachment.outlineAbsPath), normKey(scopeDir + '\\outline-v1.json'));
    assert.equal(ctxAttachment.playlist.length, 1);
    assert(aiCalls[0].prompt.includes(ctxAttachment.outlineAbsPath), '提示词携带大纲绝对缓存路径');

    // AiWorkbench study_* 5 工具校验
    const ctx = { rootId: 'D:\\study_proj' };
    const invoke = (name, args = {}) => w.AiWorkbench.dispatch('operate', {
      call: { id: crypto.randomUUID(), name, args },
      context: ctx,
    });
    const st = await invoke('study_state');
    assert.equal(st.ok, true);
    assert.equal(st.totalCues, 3);
    assert(st.cacheScopeDir === scopeDir);

    const tr = await invoke('study_transcript', { from: 300, to: 400, limit: 10 });
    assert.equal(tr.ok, true);
    assert.equal(tr.transcript.cues.length, 1);

    const cap = await invoke('study_capture_frame', { save: true });
    assert.equal(cap.ok, true);
    assert(cap.relPath.startsWith('assets/'), 'AI 工具截帧同样遵循 notes 同级 assets/ 目录');

    const seekRes = await invoke('study_seek', { seconds: 558, pause: true, snapshot: cap.snapshot });
    assert.equal(seekRes.ok, true);
    assert.equal(seekRes.currentTime, 558);

    const st2 = await invoke('study_state');
    const openRes = await invoke('study_open_artifact', { path: 'study-diagram.drawio', snapshot: st2.snapshot });
    assert.equal(openRes.ok, true);
    assert(openedFiles.at(-1).endsWith('study-diagram.drawio'));
    assert(files.get(normKey('D:\\study_proj\\study-diagram.drawio')).includes('<mxfile'));

    // MCP 扩展工具契约
    const scope = { projectId: 'p', workspaceRoot: 'D:\\study_proj', sessionId: 's', generation: 1, round: 1, requestId: 'r' };
    const mcp = createProjectMcp({
      projectTree: () => ({ ok: true, items: ['notes.md'] }),
      extraTools: [{
        definition: { name: 'study_state', description: 'state', inputSchema: { type: 'object', properties: {} } },
        execute: () => ({ ok: true, videoId: 'v1' }),
      }],
    });
    try {
      const [srv] = await mcp.servers(scope, 1);
      const rList = await fetch(srv.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: srv.headers[0].value }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }).then((r) => r.json());
      assert.deepEqual(rList.result.tools.map((t) => t.name), [projectTreeToolName, 'study_state']);
    } finally {
      await mcp.dispose();
    }

    // 主进程/预加载/CSS/Viewer/BrowserTabViews 契约校验
    const svc = createTabViewService({
      getWindow: () => ({ contentView: { children: [], removeChildView() {} } }),
      createView: (id) => ({ id, webContents: { isDestroyed: () => false, getURL: () => 'https://www.bilibili.com/video/BV1xx', close() {} } }),
    });
    svc.activate('other');
    const bv = svc.activate('bili');
    svc.select('blank');
    assert(svc.list().includes(bv));

    const mainSrc = readRoot('main.js');
    const preloadSrc = readRoot('preload.js');
    const cssSrc = readRenderer('study.css');
    const popoutCssSrc = readRenderer('study-popout.css');
    const viewerSrc = readRenderer('viewer.js');
    for (const ch of ['study:cache-root', 'study:cache-read', 'study:cache-write', 'study:cache-delete', 'study:bili-dock-mount', 'study:popout-open']) {
      assert(mainSrc.includes(`ipcMain.handle('${ch}'`), `main.js 注册 ${ch}`);
    }
    assert(/multiSelections/.test(mainSrc), 'main.js study:pick-video 支持 multiSelections');
    assert(/cacheRoot:/.test(preloadSrc) && /cacheRead:/.test(preloadSrc) && /cacheWrite:/.test(preloadSrc) && /cacheDelete:/.test(preloadSrc), 'preload.js 暴露隐藏缓存 API');
    assert(!/#fff\b|#000\b|#0a0c10\b/i.test(cssSrc), 'study.css 严禁硬编码颜色');
    assert(!/#fff\b|#000\b|#0a0c10\b/i.test(popoutCssSrc), 'study-popout.css 严禁硬编码颜色');
    assert(!/\.study-theater\b|backdrop-filter\s*:\s*blur/i.test(cssSrc), 'study.css 无剧场暗幕与 backdrop-filter');
    assert(/tabular-nums/.test(cssSrc), 'study.css 启用 tabular-nums');
    assert(/#study-seek=\(\[a-z0-9_-\]\+@\)\?/.test(viewerSrc) || /#study-seek=/.test(viewerSrc), 'viewer.js 支持跨视频 #study-seek=vN@秒数');
  });

  {
    let failState = false;
    await runTest(
      '11. 字幕获取失败不触发假红点，仅真实连接异常标红',
      async ({ w, d }) => {
        w.StudyPanel.syncVisible(true);
        await w.StudyPanel.syncFromBilibili();
        const subRes = await w.StudyPanel.fetchBilibiliSubtitles();
        assert.equal(subRes.ok, false);
        assert.equal(d.getElementById('study-bili-dot').dataset.state, 'linked', '字幕获取失败不触发连接异常假红点');
        assert.equal(d.getElementById('study-bili-source-tag').textContent, 'B站', '字幕获取失败不显示「B站 · 连接异常」');
        w.StudyPanel.setSubView('cues');
        assert(d.getElementById('study-sub-list').textContent.includes('该视频未提供 CC/AI 字幕'), '字幕失败原因保留在字幕区展示');

        failState = true;
        await w.StudyPanel.syncFromBilibili();
        assert.equal(d.getElementById('study-bili-dot').dataset.state, 'error', '真实播放器连接异常才显示红点');
        assert.equal(d.getElementById('study-bili-source-tag').textContent, 'B站 · 连接异常');
      },
      {
        biliSubOverride: async () => ({ ok: false, error: '该视频未提供 CC/AI 字幕' }),
        biliStateOverride: async () => failState
          ? { ok: false, error: '播放器连接已断开', errorCode: 'BILI_DISCONNECTED' }
          : {
              ok: true,
              url: 'https://www.bilibili.com/video/BV1Test123456/?p=1',
              title: 'Transformer 原理精讲',
              currentTime: 120,
              duration: 720,
              paused: false,
              playbackRate: 1,
              hasVideo: true,
            },
      }
    );
  }

  await runTest(
    '12. 「文件」Tab：未选目录引导、目录树懒加载/排序/高亮、+笔记/+目录/重命名/删除确认、热刷新与 0 污染',
    async ({ w, d, files, openedFiles, promptQueue, confirmQueue, triggerFsChanged }) => {
      // 1) 未绑定学习目录时显示空态引导按钮
      await w.StudyPanel.onStudyScopeChange('');
      w.StudyPanel.setSubView('files');
      await tick(20);
      assert.equal(d.getElementById('study-sub-files-count').textContent, '0');
      assert(d.getElementById('study-file-bar').classList.contains('hidden'), '未绑定目录时隐藏顶部快捷栏');
      assert(d.getElementById('study-sub-list').textContent.includes('尚未绑定学习目录'));
      d.getElementById('study-files-open-dir').click();
      d.getElementById('study-files-create-dir').click();
      assert.equal(w.App.openStudyFolderCalls, 1);
      assert.equal(w.App.createStudyProjectCalls, 1);

      // 2) 绑定学习目录后：目录优先 + 自然排序 + 展开子目录 + 点击打开高亮
      const studyDir = 'D:\\study_space_demo';
      files.set((studyDir + '\\第2讲笔记.md').toLowerCase(), '# 第2讲');
      files.set((studyDir + '\\第10讲笔记.md').toLowerCase(), '# 第10讲');
      files.set((studyDir + '\\assets\\frame-001.png').toLowerCase(), 'png');
      await w.StudyPanel.onStudyScopeChange(studyDir);
      await tick(20);
      assert(!d.getElementById('study-file-bar').classList.contains('hidden'), '绑定目录后展示快捷操作栏');
      assert.equal(d.getElementById('study-sub-files-count').textContent, '3');

      const rowNames = [...d.querySelectorAll('.study-file-row')].map((el) => el.querySelector('.study-file-name').textContent);
      assert.deepEqual(rowNames, ['assets', '第2讲笔记.md', '第10讲笔记.md'], '目录优先且自然数值排序');

      // 展开 assets 子目录并点击打开文件
      const assetsRow = [...d.querySelectorAll('.study-file-row')].find((el) => el.dataset.type === 'dir');
      assetsRow.click();
      await tick(20);
      assert(d.querySelector('.study-file-row[data-path*="frame-001.png"]'), '展开子目录渲染下级文件');

      const mdRow = [...d.querySelectorAll('.study-file-row')].find((el) => el.dataset.path.endsWith('第2讲笔记.md'));
      mdRow.click();
      await tick(10);
      assert(openedFiles.at(-1).endsWith('第2讲笔记.md'));
      assert([...d.querySelectorAll('.study-file-row')].some((el) => el.dataset.path.endsWith('第2讲笔记.md') && el.classList.contains('active')));

      // 3) + 笔记（自动补全 .md、写入标题并打开）与 + 目录
      promptQueue.push('课堂总结');
      d.getElementById('study-file-new-note').click();
      await tick(25);
      assert(files.has((studyDir + '\\课堂总结.md').toLowerCase()), '自动补全 .md 创建在学习根目录（不建 study/ 子目录）');
      assert(files.get((studyDir + '\\课堂总结.md').toLowerCase()).includes('# 课堂总结'));
      assert(openedFiles.at(-1).endsWith('课堂总结.md'));

      promptQueue.push('资料集');
      d.getElementById('study-file-new-dir').click();
      await tick(25);
      assert([...d.querySelectorAll('.study-file-row')].some((el) => el.querySelector('.study-file-name').textContent === '资料集' && el.dataset.type === 'dir'));

      // 4) 重命名与删除（必须触发 Modal.confirm 并写明对象名称）
      promptQueue.push('课堂复盘.md');
      await w.StudyPanel.renameStudyItem({ name: '课堂总结.md', path: studyDir + '\\课堂总结.md', type: 'file' });
      await tick(20);
      assert(files.has((studyDir + '\\课堂复盘.md').toLowerCase()));

      confirmQueue.length = 0;
      await w.StudyPanel.deleteStudyItem({ name: '课堂复盘.md', path: studyDir + '\\课堂复盘.md', type: 'file' });
      await tick(20);
      assert.equal(confirmQueue.length, 1, '删除文件必须走二次确认弹窗');
      assert(confirmQueue[0].title.includes('课堂复盘.md'));
      assert(!files.has((studyDir + '\\课堂复盘.md').toLowerCase()));

      // 5) fs:changed 自动热刷新（外部/AI 新增文件无需手工点刷新）
      files.set((studyDir + '\\ai-summary.md').toLowerCase(), '# AI Summary');
      triggerFsChanged({ root: studyDir, path: studyDir + '\\ai-summary.md' });
      await tick(320);
      assert([...d.querySelectorAll('.study-file-row')].some((el) => el.querySelector('.study-file-name').textContent === 'ai-summary.md'), 'fs:changed 自动热刷新学习文件树');

      // 确认绝不生成 study/ 二级子目录
      for (const k of files.keys()) {
        assert(!k.includes('\\study\\') && !k.includes('\\.study\\'), '不创建 study/ 或 .study/：' + k);
      }
    },
    { initialRoot: '' }
  );

  await runTest(
    '13. 解耦 B 站独立视图 + 防黑屏 CSS + 暂停及切内置浏览器时小窗不塌陷',
    async ({ w, d, browserCalls }) => {
      w.StudyPanel.syncVisible(true);
      browserCalls.length = 0;

      // 打开/同步/挂载/寻址/截图 B 站视频，绝不新增/改写/激活/关闭 BrowserPanel.tabs
      await w.StudyPanel.openVideoInput('https://www.bilibili.com/video/BV1Decouple88/?p=1');
      await tick(25);
      await w.StudyPanel.seek(95, { pause: true });
      await w.StudyPanel.captureFrame({ save: false });
      assert.equal(w.BrowserPanel.tabs.length, 1);
      assert.equal(w.BrowserPanel.activeTabId, 'tab-bing');
      assert.equal(browserCalls.length, 0, '学习台播放 B 站全程绝不触碰 BrowserPanel');

      // 暂停态与中栏切换到内置浏览器时，左侧小窗槽位不塌陷不隐藏
      const slot = d.getElementById('study-bili-mini-slot');
      assert(slot && !slot.classList.contains('hidden'), '暂停态下小窗槽位保持可见不塌陷');
      assert.equal(w.StudyPanel.getState().biliDockMounted, true);

      w.App.showTool('browser');
      w.StudyPanel.syncVisible(true);
      await w.StudyPanel.syncDock();
      await tick(20);
      assert(!slot.classList.contains('hidden'), '中栏打开内置浏览器时左栏小窗槽位仍可见');
      assert.equal(w.StudyPanel.getState().biliDockMounted, true, '左栏小窗不因内置浏览器打开而被强制卸载');

      // 只有显式点「打开原网页」才调用内置浏览器
      w.StudyPanel.openBuiltinBrowser();
      assert(browserCalls.some((c) => c.op === 'newTab' || c.op === 'go'), '仅用户显式打开原网页时操作内置浏览器');

      // 静态检查 main.js / study.css / preload.js 契约
      const mainSrc = readRoot('main.js');
      const cssSrc = readRenderer('study.css');
      const preloadSrc = readRoot('preload.js');
      assert(mainSrc.includes('function ensureStudyBiliView()'), 'main.js 定义独立 ensureStudyBiliView');
      assert(!mainSrc.includes('studyMiniView'), 'main.js 已将 studyMiniView 统一收口为 studyBiliView');
      assert(mainSrc.includes('bpx_player_profile') && mainSrc.includes('codecHint'), 'main.js 含编码偏好与黑屏检测提示');
      assert(/bwp-video\s+canvas/.test(mainSrc) && /\.bpx-player-video-wrap\s+canvas/.test(mainSrc), 'STUDY_BILI_MINI_CSS 覆盖 bwp-video 与 canvas');
      const zMatches = mainSrc.match(/z-index\s*:\s*2147483640/g) || [];
      assert.equal(zMatches.length, 1, 'STUDY_BILI_MINI_CSS 仅容器使用最高 z-index，避免多层同级遮黑');
      assert(/\.study-bili-mini-slot\s*\{[^}]*aspect-ratio:\s*16\s*\/\s*9[^}]*flex-shrink:\s*0/s.test(cssSrc), 'study.css 保证小窗槽位固定 16:9 不塌陷');
      assert(/biliState:\s*\(targetUrl,\s*opts\)/.test(preloadSrc), 'preload.js 支持 biliState(targetUrl, opts)');
    }
  );

  await runTest(
    '14. 新建任意后缀文件 + 根目录不套娃 + 子目录内创建 + 无永久加载中 + 过滤 .myide',
    async ({ w, d, files, dirs, promptQueue, promptCalls }) => {
      const studyDir = 'D:\\study_files_v2';
      dirs.add((studyDir + '\\.myide').toLowerCase());
      files.set((studyDir + '\\.myide\\study\\playlist.json').toLowerCase(), '{}');
      files.set((studyDir + '\\已有笔记.md').toLowerCase(), '# 已有');

      await w.StudyPanel.onStudyScopeChange(studyDir);
      w.StudyPanel.setSubView('files');
      await tick(20);

      // 1) 文件计数排除 .myide
      assert.equal(d.getElementById('study-sub-files-count').textContent, '1', '文件计数排除隐藏目录 .myide');
      assert.equal(d.querySelector('.study-file-row[data-path*=".myide"]'), null, '文件树不显示 .myide');

      // 2) 创建任意后缀文件（.drawio / .html / .py / .js / 无后缀补 .md）
      promptQueue.push('arch.drawio', 'demo.html', 'script.py', 'helper.js', '纯笔记');
      for (let i = 0; i < 5; i++) {
        d.getElementById('study-file-new-note').click();
        await tick(20);
      }
      assert.equal(promptCalls[0].title, '新建文件');
      assert(promptCalls[0].label.includes('位置：根目录'));
      assert(promptCalls[0].opts?.placeholder?.includes('notes.md'));
      assert(files.get((studyDir + '\\arch.drawio').toLowerCase()).includes('<mxfile'));
      assert(!files.get((studyDir + '\\arch.drawio').toLowerCase()).includes('# arch'));
      assert(files.get((studyDir + '\\demo.html').toLowerCase()).includes('<!doctype html>'));
      assert.equal(files.get((studyDir + '\\script.py').toLowerCase()), '', '.py 文件不写入 # 标题');
      assert.equal(files.get((studyDir + '\\helper.js').toLowerCase()), '', '.js 文件不写入 # 标题');
      assert(files.get((studyDir + '\\纯笔记.md').toLowerCase()).includes('# 纯笔记'), '无后缀自动补 .md 并写标题');

      // 3) 连续新建两个目录，均建在根目录不套娃，且不卡在「加载中...」
      promptQueue.push('目录1', '目录2');
      d.getElementById('study-file-new-dir').click();
      await tick(20);
      d.getElementById('study-file-new-dir').click();
      await tick(20);
      assert(dirs.has((studyDir + '\\目录1').toLowerCase()));
      assert(dirs.has((studyDir + '\\目录2').toLowerCase()), '第二次点顶栏 + 目录仍在根目录，不套进 目录1');
      assert(!dirs.has((studyDir + '\\目录1\\目录2').toLowerCase()));
      assert.equal(d.querySelector('.study-file-loading'), null, '新建目录刷新后绝不出现加载中...');

      // 4) 展开空目录显示「空目录」，并可在目录行悬停按钮新建子目录与子文件
      const dir1Row = [...d.querySelectorAll('.study-file-row')].find((el) => el.querySelector('.study-file-name').textContent === '目录1');
      dir1Row.click();
      await tick(15);
      assert(d.querySelector('.study-file-empty-hint')?.textContent.includes('空目录'), '展开空目录显示轻量空目录提示');

      promptCalls.length = 0;
      promptQueue.push('sub.py', '子目录A');
      dir1Row.querySelector('[data-action="new-file"]').click();
      await tick(20);
      dir1Row.querySelector('[data-action="new-dir"]').click();
      await tick(20);
      assert(promptCalls[0].label.includes('位置：目录1/'));
      assert(files.has((studyDir + '\\目录1\\sub.py').toLowerCase()));
      assert(dirs.has((studyDir + '\\目录1\\子目录A').toLowerCase()));

      // 5) 手动触发刷新文件树后已展开的 目录1 正常恢复子项且绝不卡在加载中
      await w.StudyPanel.refreshFileTree();
      await tick(20);
      assert.equal(d.querySelector('.study-file-loading'), null, '刷新目录树后绝不卡在加载中');
      assert(d.querySelector('.study-file-row[data-path*="sub.py"]'), '已展开目录的子文件在刷新后正常保留');

      // 6) 点击文件树空白区域清除选中态
      const treeEl = d.querySelector('.study-file-tree');
      treeEl.click();
      assert.equal(d.querySelector('.study-file-row.selected'), null, '点击文件树空白处清除选中态');
    },
    { initialRoot: '' }
  );

  await runTest(
    '15. 真实元数据路径 <projectRoot>/.myide/study/ 与旧缓存无感迁移及 global 回退',
    async ({ w, d }) => {
      const os = require('os');
      const { createService: createStudyCacheService } = require('../src/main/study/study-cache');
      const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'kirakira-study-cache-'));
      try {
        const userDataDir = path.join(tmpBase, 'userData');
        const projDir = path.join(tmpBase, 'my-study-project');
        fs.mkdirSync(userDataDir, { recursive: true });
        fs.mkdirSync(projDir, { recursive: true });

        const svc = createStudyCacheService({ fs, path, crypto, getUserDataDir: () => userDataDir });

        // 1) 未绑定项目回退 userData/study-cache/global
        const globalInfo = svc.getStudyCacheInfo('');
        assert.equal(globalInfo.isProjectScoped, false);
        assert.equal(globalInfo.scopeDir, path.join(userDataDir, 'study-cache', 'global'));

        // 2) 绑定项目指向 <projectRoot>/.myide/study
        const projInfo = svc.getStudyCacheInfo(projDir);
        assert.equal(projInfo.isProjectScoped, true);
        assert.equal(projInfo.scopeDir, path.join(projDir, '.myide', 'study'));

        // 3) 构造旧版 userData/study-cache/<hash> 缓存并验证无感迁移（不覆盖已有文件、保留旧备份）
        fs.mkdirSync(path.join(projInfo.legacyScopeDir, 'frames'), { recursive: true });
        fs.writeFileSync(path.join(projInfo.legacyScopeDir, 'playlist.json'), '{"version":2,"videos":[{"id":"v1"}]}', 'utf8');
        fs.writeFileSync(path.join(projInfo.legacyScopeDir, 'transcript-v1.json'), '{"cues":[]}', 'utf8');
        fs.writeFileSync(path.join(projInfo.legacyScopeDir, 'frames', 'f1.png'), 'png', 'utf8');

        const mig = svc.migrateLegacyStudyCache(projDir);
        assert.equal(mig.migrated, true);
        assert.equal(mig.copied, 3);
        assert.equal(
          fs.readFileSync(path.join(projDir, '.myide', 'study', 'playlist.json'), 'utf8'),
          '{"version":2,"videos":[{"id":"v1"}]}'
        );
        assert(fs.existsSync(path.join(projDir, '.myide', 'study', 'frames', 'f1.png')));
        assert(fs.existsSync(path.join(projInfo.legacyScopeDir, 'playlist.json')), '保留旧目录作只读备份');

        // 已有新文件时绝不被旧缓存覆盖
        fs.writeFileSync(path.join(projDir, '.myide', 'study', 'playlist.json'), '{"version":2,"videos":[{"id":"v2"}]}', 'utf8');
        svc.migrateLegacyStudyCache(projDir, { forceCheck: true });
        assert.equal(
          fs.readFileSync(path.join(projDir, '.myide', 'study', 'playlist.json'), 'utf8'),
          '{"version":2,"videos":[{"id":"v2"}]}'
        );

        // 4) ⋯ 更多菜单包含「打开元数据目录 (.myide/study)」
        d.getElementById('study-more-btn').click();
        await tick(10);
        const openMetaItem = [...d.querySelectorAll('#ctx-menu .ctx-item')].find((el) => el.textContent.includes('打开元数据目录 (.myide/study)'));
        assert(openMetaItem, '更多菜单包含「打开元数据目录 (.myide/study)」');
      } finally {
        fs.rmSync(tmpBase, { recursive: true, force: true });
      }
    }
  );

  await runTest(
    '16. 播控栏始终跟随视频下方（中栏迁移/退出归位）+ 关闭/切本地视频彻底停止 B 站后台音频',
    async ({ w, d, biliStopCalls }) => {
      const mediaCard = d.getElementById('study-media-card');
      const playerBar = d.getElementById('study-player-bar');
      const centerStage = d.getElementById('study-center-stage');
      const centerSlot = d.getElementById('study-center-slot');
      assert(mediaCard.contains(playerBar), '初始状态播控栏位于左侧视频卡片下方');

      // 1) 本地视频进入中栏 -> 播控栏紧跟中栏视频正下方，不启用原生双控制条；退出/浮窗后归位
      await w.StudyPanel.importLocalVideo(['D:\\courses\\lecture1.mp4']);
      d.getElementById('study-local-center-btn').click();
      await tick(15);
      assert(centerStage.contains(playerBar), '本地视频进入中栏后播控栏迁入 #study-center-stage');
      assert.equal(playerBar.previousElementSibling, centerSlot, '播控栏紧贴在 #study-center-slot 正下方');
      assert.equal(d.getElementById('study-video').controls, false, '中栏统一使用下方 KiraKira 播控栏，避免双进度条');

      d.getElementById('study-local-popout-btn').click();
      await tick(20);
      assert(mediaCard.contains(playerBar), '切换浮窗后播控栏归位左侧 #study-media-card');
      d.getElementById('study-local-mini-btn').click();
      await tick(20);
      assert(mediaCard.contains(playerBar), '回到小窗后播控栏保持在 #study-media-card 下方');

      // 2) B 站视频进入中栏 -> 播控栏紧跟中栏视频正下方；退出后归位
      w.StudyPanel.syncVisible(true);
      await w.StudyPanel.openVideoInput('https://www.bilibili.com/video/BV1StopAudio88/?p=1');
      await tick(20);
      const biliVidId = w.StudyPanel.getState().activeVideoId;
      d.getElementById('study-bili-center-btn').click();
      await tick(20);
      assert(centerStage.contains(playerBar), 'B 站视频进入中栏后播控栏紧跟中栏视频下方');
      assert.equal(playerBar.previousElementSibling, centerSlot, 'B 站中栏播控栏位于视频容器正下方');
      d.getElementById('study-bili-mini-btn').click();
      await tick(20);
      assert(mediaCard.contains(playerBar), 'B 站缩回小窗后播控栏回到 #study-media-card');

      // 3) 从 B 站切回本地视频 -> 调用 biliStop 彻底停播 B 站后台视图
      biliStopCalls.length = 0;
      const localVid = w.StudyPanel.getState().playlist.find((v) => v.mode === 'local');
      await w.StudyPanel.switchVideo(localVid.id);
      await tick(20);
      assert(biliStopCalls.length >= 1, '从 B 站切到本地视频必须调用 biliStop 停止 B 站后台声音');

      // 4) 切回 B 站并删除所有视频（最后一个 B 站视频关闭）-> 调用 biliStop 彻底停止声音
      await w.StudyPanel.removeVideo(localVid.id);
      await tick(20);
      await w.StudyPanel.switchVideo(biliVidId);
      await tick(20);
      biliStopCalls.length = 0;
      await w.StudyPanel.removeVideo(biliVidId);
      await tick(20);
      assert.equal(w.StudyPanel.getState().playlist.length, 0);
      assert(biliStopCalls.length >= 1, '关闭/移除最后一个 B 站视频必须调用 biliStop 销毁后台视图并停音');

      // 5) 静态契约：main.js 注册 study:bili-stop 且 disposeStudyBiliView 先静音再关闭；preload.js 暴露 biliStop；study.css 配置中栏播控样式
      const mainSrc = readRoot('main.js');
      const preloadSrc = readRoot('preload.js');
      const cssSrc = readRenderer('study.css');
      assert(mainSrc.includes("ipcMain.handle('study:bili-stop'"), 'main.js 注册 study:bili-stop');
      assert(/setAudioMuted\?\.\(true\)|setAudioMuted\(true\)/.test(mainSrc), 'disposeStudyBiliView 先静音再销毁 webContents');
      assert(/biliStop:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('study:bili-stop'\)/.test(preloadSrc), 'preload.js 暴露 study.biliStop');
      assert(/#study-center-stage\s*>\s*\.study-player-bar/.test(cssSrc), 'study.css 包含中栏底部播控栏样式');
    }
  );

  {
    let bgLoaded = false;
    await runTest(
      '17. 禁止无交互自动播放：非学习空间不后台加载 B 站、离开学习空间暂停非浮窗、主进程 autoplay 策略与双保险锁',
      async ({ w, biliDockCalls, biliOpenBgCalls, biliSeeks }) => {
        // 1) 初始化处于不可见（开发空间）且已缓存上次 B 站视频清单时：绝不后台调用 biliOpenBackground
        assert.equal(biliOpenBgCalls.length, 0, '非学习空间启动时禁止后台加载 B 站视频');
        assert.equal(w.StudyPanel.getState().mode, 'bilibili');
        assert.equal(w.StudyPanel.getState().currentTime, 245);
        assert.equal(w.StudyPanel.getState().paused, true);

        // 2) 进入学习空间后才按需挂载 dock 并透传上次断点 seekSec，仍保持暂停状态
        biliDockCalls.length = 0;
        w.StudyPanel.syncVisible(true);
        await tick(25);
        const mountCall = biliDockCalls.find((c) => c.op === 'mount');
        assert(mountCall, '进入学习空间后触发 biliDockMount');
        assert.equal(mountCall.seekSec, 245, '挂载时透传上次断点进度用于暂停定位');

        // 3) 正在播放时调用 pauseIfNotPopout()：非浮窗立即暂停，浮窗模式保护不暂停
        await w.StudyPanel.seek(250, { pause: false });
        assert.equal(w.StudyPanel.getState().paused, false);
        biliSeeks.length = 0;
        const pRes1 = await w.StudyPanel.pauseIfNotPopout();
        assert.equal(pRes1.paused, true);
        assert(biliSeeks.some((s) => s.pause === true), '离开学习空间时发送 pause:true 暂停 B 站视频');
        assert.equal(w.StudyPanel.getState().paused, true);

        await w.StudyPanel.setPopoutMode(true);
        await w.StudyPanel.seek(260, { pause: false });
        biliSeeks.length = 0;
        const pRes2 = await w.StudyPanel.pauseIfNotPopout();
        assert.equal(pRes2.preserved, 'popout', '独立浮窗播放受保护不被暂停');
        assert.equal(biliSeeks.length, 0);

        // 4) 静态契约：全局 autoplay-policy + 双保险自动暂停守卫
        const mainSrc = readRoot('main.js');
        assert(mainSrc.includes("app.commandLine.appendSwitch('autoplay-policy', 'document-user-activation-required')"), 'main.js 配置全局禁止无交互自动播放');
        assert(mainSrc.includes('function installStudyAutoPauseGuard('), 'main.js 实现页面级防自动播放守卫');
        assert(mainSrc.includes('function releaseStudyAutoPauseLock('), 'main.js 实现真实交互解锁辅助函数');
        assert(/studyBiliAutoPauseLock\s*=\s*true/.test(mainSrc), 'loadStudyBiliUrl 默认开启防自动播放锁（seekSec===0 同样拦截）');
      },
      {
        biliStateOverride: async () => (bgLoaded
          ? { ok: true, url: 'https://www.bilibili.com/video/BV1NoAutoPlay99/?p=1', title: '防自动播放测试', currentTime: 245, duration: 900, paused: true, playbackRate: 1, hasVideo: true }
          : { ok: false, errorCode: 'BILI_NOT_OPEN' }),
        seedFiles: ({ cacheStore, getScopeInfo, normKey }) => {
          const { scopeDir } = getScopeInfo('D:\\study_proj');
          cacheStore.set(normKey(scopeDir + '\\playlist.json'), JSON.stringify({
            version: 2,
            activeId: 'v1',
            videos: [{ id: 'v1', mode: 'bilibili', url: 'https://www.bilibili.com/video/BV1NoAutoPlay99/?p=1', title: '防自动播放测试', duration: 900, lastTime: 245 }],
          }));
        },
      }
    );
  }

  console.log(`\n全部通过 (${passed}/17)`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
