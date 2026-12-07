// tests/study.test.js —— 学习工作台（视频/B站字幕/截帧/时间戳跳播 + AiWorkbench DSH 工具 + Antigravity MCP 桥）测试
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { JSDOM } = require('jsdom');
const { createProjectMcp, projectTreeToolName } = require('../src/main/antigravity/antigravity-project-mcp');

const readRenderer = (file) => fs.readFileSync(path.join(__dirname, '../renderer', file), 'utf8');
let passed = 0;

function createFixture() {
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

  w.MI = { toast: (...args) => toasts.push(args) };
  w.App = {
    root: 'D:\\study_proj',
    tool: 'project',
    showTool(name) { this.tool = name; },
    getTool() { return this.tool; },
    getPageContext() { return { id: 'project', projectContext: true }; },
    showAi() { this.aiOpen = true; },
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
      biliState: async () => ({
        ok: true,
        url: 'https://www.bilibili.com/video/BV1Test123456/?p=1',
        title: 'Transformer 原理精讲_哔哩哔哩_bilibili',
        currentTime: 340,
        duration: 720,
        paused: false,
      }),
      biliSeek: async (sec, pause) => {
        biliSeeks.push({ sec, pause });
        return { ok: true, currentTime: sec, duration: 720, paused: !!pause };
      },
      biliSubtitles: async (url) => ({
        ok: true,
        video: { url: url || 'https://www.bilibili.com/video/BV1Test123456/?p=1', title: 'Transformer 原理精讲', duration: 720 },
        language: 'ai-zh',
        cues: [
          { from: 18, to: 26, text: 'RNN 串行处理导致长程衰减。' },
          { from: 335, to: 348, text: 'Q 和 K 点积后再除以根号 dk。' },
          { from: 558, to: 570, text: 'Softmax 权重对 Value 加权求和。' },
        ],
      }),
      biliCapture: async () => ({ ok: true, dataUrl: fakePng, width: 640, height: 360 }),
    },
    ai: {
      workbenchVerify: async () => ({ ok: true }),
    },
  };

  // JSDOM 的 crypto.subtle 兜底（供 AiWorkbench.stateHash 使用）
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

  return { w, d, files, binaryFiles, openedFiles, toasts, aiCalls, biliSeeks, normKey, close: () => w.close() };
}

async function runTest(name, fn) {
  const f = createFixture();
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

    // 模拟 Markdown / AI 面板中的可点击时间戳
    const link = d.createElement('a');
    link.href = '#study-seek=340';
    link.textContent = '05:40';
    d.body.appendChild(link);
    link.click();
    assert.equal(w.App.tool, 'study', '点击时间戳切到学习工作台');
    assert.equal(w.StudyPanel.getState().currentTime, 340, '精准跳播到 340 秒');
    assert.equal(w.StudyPanel.getState().activeCue.text, 'Query 和 Key 做点积得到注意力分数。');
  });

  await runTest('B 站联动同步进度、提取字幕、截帧插笔记与正向携带画面/字幕问 AI', async ({ w, files, binaryFiles, aiCalls, biliSeeks, normKey }) => {
    const syncRes = await w.StudyPanel.syncFromBilibili();
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.mode, 'bilibili');
    assert.equal(syncRes.title, 'Transformer 原理精讲');

    const subRes = await w.StudyPanel.fetchBilibiliSubtitles();
    assert.equal(subRes.ok, true);
    assert.equal(subRes.count, 3);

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

    await w.StudyPanel.askAi('explain');
    assert.equal(aiCalls.length, 1);
    assert(aiCalls[0].imageDataUrl.startsWith('data:image/png;base64,'), '提问附带当前帧画面');
    assert(aiCalls[0].attachment.content.includes('Q 和 K 点积后再除以根号 dk'), '提问附带 ±45s 字幕上下文');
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
