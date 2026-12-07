// tests/study.test.js —— 学习工作台（视频/B站跨标签联动/倍速/速记/字幕流/最近记录 + AiWorkbench + MCP）测试
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { JSDOM } = require('jsdom');
const { createProjectMcp, projectTreeToolName } = require('../src/main/antigravity/antigravity-project-mcp');
const { createService: createTabViewService } = require('../src/main/browser/browser-tab-views');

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
  const browserCalls = [];
  let biliStateCalls = 0;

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
    getTool() { return this.tool; },
    getPageContext() { return { id: 'project', projectContext: true }; },
    showAi() { this.aiOpen = true; },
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
    fs: {
      mkdir: async () => ({ ok: true }),
      readDir: async (dir) => {
        const prefix = normKey(dir).replace(/\\+$/, '') + '\\';
        const out = [];
        for (const key of binaryFiles.keys()) {
          if (key.startsWith(prefix)) {
            const name = key.slice(prefix.length);
            if (name && !name.includes('\\')) {
              out.push({ name, type: 'file', path: dir + '\\' + name, mtime: Date.now() });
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
      onChanged: () => {},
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

  for (const file of ['ai-workbench-tools.js', 'ai-workbench.js', 'study.js', 'ai-workbench-study.js']) {
    w.eval(readRenderer(file));
  }
  w.StudyPanel.init();

  return {
    w, d, files, binaryFiles, openedFiles, toasts, aiCalls, biliSeeks, biliRates,
    biliSubCalls, browserCalls, getBiliStateCalls: () => biliStateCalls,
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

  await runTest('本地视频导入自动识别同名字幕、落盘缓存，点击时间戳链接回跳视频', async ({ w, d, files, normKey }) => {
    const res = await w.StudyPanel.importLocalVideo();
    assert.equal(res.ok, true);
    assert.equal(res.cues, 3, '自动识别同目录同名 .srt');
    assert(files.has(normKey('D:\\study_proj\\.study\\transcript.json')), '缓存字幕到 .study/transcript.json');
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

  await runTest('B 站联动同步进度、倍速同步、多语言切换、截帧缩略预览与登录引导', async ({ w, d, files, binaryFiles, aiCalls, biliSeeks, biliRates, biliSubCalls, browserCalls, normKey }) => {
    const syncRes = await w.StudyPanel.syncFromBilibili();
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.mode, 'bilibili');
    assert.equal(syncRes.title, 'Transformer 原理精讲');

    const subRes = await w.StudyPanel.fetchBilibiliSubtitles();
    assert.equal(subRes.ok, true);
    assert.equal(subRes.count, 3);

    // 多语言选择器出现并支持切换语言重新拉取
    const langSel = d.getElementById('study-bili-lang');
    assert(!langSel.classList.contains('hidden'), '有候选语言时展示语言选择器');
    assert.equal(langSel.options.length, 2);
    langSel.value = 'en';
    langSel.dispatchEvent(new w.Event('change', { bubbles: true }));
    await tick(10);
    assert.equal(biliSubCalls.at(-1).language, 'en');
    assert.equal(w.StudyPanel.getState().biliLanguage, 'en');
    assert.equal(w.StudyPanel.getState().totalCues, 2);

    // 倍速按钮在 B 站模式同步调用 biliRate
    const speedBtn = d.getElementById('study-speed');
    speedBtn.click();
    await tick(5);
    assert.equal(biliRates.at(-1), 1.25, 'B 站倍速通过 biliRate 同步为 1.25x');
    assert.equal(w.StudyPanel.getState().speed, 1.25);

    await w.StudyPanel.seek(340, { pause: true });
    assert.equal(biliSeeks.at(-1).sec, 340);
    assert.equal(biliSeeks.at(-1).pause, true);

    const snap = await w.StudyPanel.insertFrameIntoNotes();
    assert.equal(snap.ok, true);
    assert.equal(snap.inserted, true);
    assert(snap.relPath.startsWith('.study/frames/frame-05-40-'), '截帧落盘到 .study/frames/');
    assert(binaryFiles.has(normKey('D:\\study_proj\\' + snap.relPath.replace(/\//g, '\\'))), '二进制 PNG 已写入');
    const notes = files.get(normKey('D:\\study_proj\\notes.md'));
    assert(notes.includes('![关键帧 05:40](' + snap.relPath + ')'), 'notes.md 插入关键帧图床引用');
    assert(notes.includes('[05:40](#study-seek=340)'), 'notes.md 包含可点击时间戳');

    // 最近截帧缩略预览与资产计数器更新
    const thumbBtn = d.getElementById('study-bili-thumb');
    assert(!thumbBtn.classList.contains('hidden'), 'B 站模式截帧后显示缩略图预览');
    assert.equal(d.getElementById('study-frame-count').textContent, '1 帧');
    assert.equal(d.getElementById('study-open-last-frame').disabled, false);

    // 一键打开内置浏览器保留侧栏 study 面板
    d.getElementById('study-bili-open-browser').click();
    assert.equal(w.App.tool, 'browser');
    assert.equal(w.App.toolOpts?.preserveSidebar, true);
    assert.equal(browserCalls.at(-1).op, 'newTab');

    await w.StudyPanel.askAi('explain');
    assert.equal(aiCalls.length, 1);
    assert(aiCalls[0].imageDataUrl.startsWith('data:image/png;base64,'), '提问附带当前帧画面');
    assert(aiCalls[0].attachment.content.includes('Scale dot product of Q and K'), '提问附带当前语种字幕上下文');
  });

  await runTest('模式切换正确启停 B 站轮询（修复切自本地视频不启动 biliPollTimer 的 Bug）', async ({ w, d, getBiliStateCalls }) => {
    await w.StudyPanel.importLocalVideo();
    w.StudyPanel.syncVisible(true);
    assert.equal(w.StudyPanel.getState().biliPolling, false, '本地模式下不启动 B 站轮询');

    const beforeCalls = getBiliStateCalls();
    d.querySelector('.study-seg-btn[data-study-mode="bilibili"]').click();
    await tick(10);
    assert.equal(w.StudyPanel.getState().mode, 'bilibili');
    assert.equal(w.StudyPanel.getState().biliPolling, true, '切到 B 站模式立即启动 biliPollTimer');
    assert(getBiliStateCalls() > beforeCalls, '切换模式后立即触发一次 biliState 同步');

    d.querySelector('.study-seg-btn[data-study-mode="local"]').click();
    assert.equal(w.StudyPanel.getState().mode, 'local');
    assert.equal(w.StudyPanel.getState().biliPolling, false, '切回本地模式立即停止 biliPollTimer');
  });

  await runTest('时间戳速记框 Enter 静默写入 notes.md，不弹成功 Toast 也不抢夺页面焦点', async ({ w, d, files, openedFiles, toasts, normKey }) => {
    await w.StudyPanel.importLocalVideo();
    await w.StudyPanel.seek(185);
    w.App.showTool('browser');
    const quickInput = d.getElementById('study-quick-note');
    quickInput.value = '这里讲了自注意力的缩放因子';
    quickInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await tick(15);

    const notes = files.get(normKey('D:\\study_proj\\notes.md'));
    assert(notes && notes.includes('- [03:05](#study-seek=185) 这里讲了自注意力的缩放因子'), '速记以标准时间戳格式写入 notes.md');
    assert.equal(quickInput.value, '', '写入后自动清空输入框');
    assert.equal(toasts.length, 0, '常规速记静默更新状态，不弹成功 Toast');
    assert.equal(openedFiles.length, 0, '速记不强制跳转编辑器抢走当前视频视角');
    assert(d.getElementById('study-status').textContent.includes('03:05'));
  });

  await runTest('播放快捷键（Space/←/→）不劫持输入框、本地音量/静音/PiP 控制正常', async ({ w, d }) => {
    await w.StudyPanel.importLocalVideo();
    const panel = d.getElementById('panel-study');
    const video = d.getElementById('study-video');

    // 面板内 Space 切换播放/暂停，←/→ 快进快退 5s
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

    // 在速记输入框按 Space / ArrowLeft 不得误触视频播放控制
    const quickInput = d.getElementById('study-quick-note');
    quickInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
    quickInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    await tick(5);
    assert.equal(w.StudyPanel.getState().paused, false, '输入框内 Space 不劫持播放状态');
    assert.equal(w.StudyPanel.getState().currentTime, 20, '输入框内 ArrowLeft 不劫持进度');

    // 本地音量/静音与画中画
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
    // 1. 空态检查：本地模式空态含导入字幕与 Whisper 引导；B 站模式含提取字幕与打开内置浏览器
    assert(d.querySelector('.study-sub-empty')?.textContent.includes('导入字幕'));
    assert(d.querySelector('.study-sub-empty')?.textContent.includes('Whisper'));
    w.StudyPanel.setMode('bilibili');
    assert(d.querySelector('.study-sub-empty')?.textContent.includes('提取 B 站字幕'));
    assert(d.querySelector('.study-sub-empty')?.textContent.includes('打开内置浏览器'));
    w.StudyPanel.setMode('local');

    // 2. 加载含潜在 HTML/XSS 片段的字幕验证安全文本切分高亮
    files.set(normKey('D:\\courses\\xss.srt'), [
      '1',
      '00:00:05,000 --> 00:00:10,000',
      '<img src=x onerror=alert(1)> 第一句 Attention 注意力',
      '',
      '2',
      '00:01:00,000 --> 00:01:10,000',
      '第二句 Softmax 归一化 attention 权重',
    ].join('\n'));
    // 注：SRT 解析会剥离尖括号标签，再用 JSON 直接验证原文注入 <img ...>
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
    assert.equal(d.getElementById('study-sub-meta').textContent, '匹配 2/2 段', '显示搜索匹配计数');
    const marks = [...d.querySelectorAll('.study-cue-txt mark.study-sub-hit')];
    assert.equal(marks.length, 2, '安全切分高亮两个匹配关键词');
    assert.equal(marks[0].textContent, 'Attention', '保留原文大小写');
    assert.equal(d.querySelectorAll('.study-cue-txt img').length, 0, '严禁将文本拼接成 HTML 导致 XSS');

    // 一键清空搜索
    const clearBtn = d.getElementById('study-sub-clear');
    assert(!clearBtn.classList.contains('hidden'), '有关键词时显示清空按钮');
    clearBtn.click();
    assert.equal(searchInput.value, '');
    assert(clearBtn.classList.contains('hidden'));
    assert.equal(d.getElementById('study-sub-meta').textContent, '2 段');

    // 3. 用户上滚暂停自动跟随，浮现「回到当前句」胶囊，点击恢复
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

  await runTest('最近学习记录快速切换（恢复模式、地址、进度与字幕，且轮询不乱序）', async ({ w, d }) => {
    // 1. 先载入本地视频并定位到 120s
    await w.StudyPanel.importLocalVideo('D:\\courses\\lecture1.mp4');
    await w.StudyPanel.seek(120);

    // 2. 切到 B 站课程并提取字幕、定位到 340s
    await w.StudyPanel.syncFromBilibili();
    await w.StudyPanel.fetchBilibiliSubtitles();
    await w.StudyPanel.seek(340);

    const recent = w.StudyPanel.getRecentStudies();
    assert.equal(recent.length, 2, '记录两条不同课程');
    assert.equal(recent[0].mode, 'bilibili');
    assert.equal(recent[1].mode, 'local');

    // 打开最近记录浮层并点击恢复第一条本地课程
    d.getElementById('study-recent-btn').click();
    const pop = d.getElementById('study-recent-pop');
    assert(!pop.classList.contains('hidden'));
    const items = [...d.querySelectorAll('.study-recent-item')];
    assert.equal(items.length, 2);
    items[1].click();
    await tick(10);

    const st = w.StudyPanel.getState();
    assert.equal(st.mode, 'local', '恢复本地视频模式');
    assert.equal(st.sourcePath, 'D:\\courses\\lecture1.mp4', '恢复视频路径');
    assert.equal(st.currentTime, 120, '恢复播放进度');
    assert.equal(st.totalCues, 3, '恢复对应字幕');
  });

  await runTest('browserTabViews.list() 与主进程跨标签 B 站联动查找契约检查', async () => {
    const service = createTabViewService({
      getWindow: () => ({ contentView: { children: [], removeChildView() {} } }),
      createView: (id) => ({ id, webContents: { isDestroyed: () => false, getURL: () => id === 'bili' ? 'https://www.bilibili.com/video/BV1xx' : 'https://example.com', close() {} } }),
    });
    const v1 = service.activate('other');
    const v2 = service.activate('bili');
    assert.equal(service.list().length, 2, 'list() 返回池内全部存活视图');
    service.select('blank'); // 模拟切离或无活动视图
    assert.equal(service.active, null);
    assert(service.list().includes(v2) && service.list().includes(v1), 'active 为 null 时 list() 仍保留存活 B 站视图');

    const mainSrc = readRoot('main.js');
    const preloadSrc = readRoot('preload.js');
    const cssSrc = readRenderer('study.css');
    assert(/function findBiliWebContents\(/.test(mainSrc), 'main.js 存在 findBiliWebContents()');
    assert(/ipcMain\.handle\('study:bili-rate'/.test(mainSrc), 'main.js 注册 study:bili-rate');
    assert(/biliRate:/.test(preloadSrc), 'preload.js 暴露 biliRate');
    assert(/stayHidden:\s*true,\s*stayAwake:\s*true/.test(mainSrc), 'study:bili-capture 支持后台离屏截帧');
    assert(!/#fff\b|#000\b|#0a0c10\b/i.test(cssSrc), 'study.css 严禁硬编码主题颜色');
    assert(/tabular-nums/.test(cssSrc), 'study.css 数值计时启用 tabular-nums');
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
    assert(cap.relPath.startsWith('.study/frames/'));

    const seekRes = await invoke('study_seek', { seconds: 558, pause: true, snapshot: cap.snapshot });
    assert.equal(seekRes.ok, true);
    assert.equal(seekRes.currentTime, 558);

    const st2 = await invoke('study_state');
    const openRes = await invoke('study_open_artifact', { path: 'attention-arch.drawio', snapshot: st2.snapshot });
    assert.equal(openRes.ok, true);
    assert(openedFiles.at(-1).endsWith('attention-arch.drawio'));
    assert(files.get(normKey('D:\\study_proj\\attention-arch.drawio')).includes('<mxfile'), '不存在的 .drawio 自动写入有效模板');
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

  console.log('学习工作台 ' + passed + ' 通过 / 0 失败');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
