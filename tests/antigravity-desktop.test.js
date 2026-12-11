'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { JSDOM } = require('jsdom');
const initSqlJs = require('sql.js');

const reader = require('../src/main/antigravity/antigravity-desktop-reader');
const bridge = require('../src/main/antigravity/antigravity-desktop-bridge');
const { createIpc } = require('../src/main/antigravity/antigravity-ipc');

async function withTempGemini(run) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'myide-agy-desktop-'));
  const geminiDir = path.join(root, '.gemini');
  await fsp.mkdir(path.join(geminiDir, 'config', 'projects'), { recursive: true });
  await fsp.mkdir(path.join(geminiDir, 'antigravity', 'brain'), { recursive: true });
  await fsp.mkdir(path.join(geminiDir, 'antigravity', 'annotations'), { recursive: true });
  try {
    await run({ root, geminiDir });
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
}

async function seedSummaryDb(dbPath, rows, ftsRows = []) {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run(`
    CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT "",
      preview TEXT NOT NULL DEFAULT "",
      step_count INTEGER NOT NULL DEFAULT 0,
      last_modified_time TEXT NOT NULL,
      workspace_uris TEXT NOT NULL DEFAULT "",
      status TEXT NOT NULL DEFAULT "",
      source TEXT NOT NULL DEFAULT "",
      project_id TEXT NOT NULL DEFAULT "",
      agent_name TEXT NOT NULL DEFAULT "",
      parent_conversation_id TEXT NOT NULL DEFAULT "",
      not_fully_idle INTEGER NOT NULL DEFAULT 0,
      last_user_input_time TEXT NOT NULL DEFAULT ""
    );
  `);
  for (const r of rows) {
    db.run(
      'INSERT INTO conversation_summaries VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [
        r.id, r.title || '', r.preview || '', r.stepCount || 0,
        r.updatedAt || '2026-11-28T01:00:00Z', r.workspaceUris || '',
        r.status || 'IDLE', r.source ?? '', r.projectId || '',
        '', r.parentId || '', r.running ? 1 : 0, r.updatedAt || '2026-11-28T01:00:00Z',
      ]
    );
  }
  if (ftsRows.length) {
    db.run('CREATE TABLE conversations_fts_content (id INTEGER PRIMARY KEY, c0 TEXT, c10 TEXT, c13 TEXT, c14 TEXT)');
    let idx = 1;
    for (const f of ftsRows) {
      db.run('INSERT INTO conversations_fts_content VALUES (?,?,?,?,?)', [idx++, f.id, f.title || '', f.userBody || '', f.agentBody || '']);
    }
  }
  const bytes = Buffer.from(db.export());
  db.close();
  await fsp.writeFile(dbPath, bytes);
}

test('reader excludes CLI-only sessions, searches FTS content without fts5 module, and reads transcripts + FTS fallback', async () => withTempGemini(async ({ geminiDir }) => {
  const projA = 'proj-a-uuid';
  const projB = 'proj-b-uuid';
  await fsp.writeFile(path.join(geminiDir, 'config', 'projects', projA + '.json'), JSON.stringify({
    id: projA,
    name: '中文工程 A',
    projectResources: { resources: [{ gitFolder: { folderUri: 'file:///d%3A/work/%E4%B8%AD%E6%96%87%20A' } }] },
  }));
  await fsp.writeFile(path.join(geminiDir, 'config', 'projects', projB + '.json'), JSON.stringify({
    id: projB,
    name: 'Other B',
    projectResources: { resources: [{ gitFolder: { folderUri: 'file:///d%3A/work/other_b' } }] },
  }));

  await seedSummaryDb(path.join(geminiDir, 'antigravity', 'conversation_summaries.db'), [
    { id: 'conv-a-1', title: '修复登录逻辑', preview: '排查 token 刷新', stepCount: 6, projectId: projA, running: true, updatedAt: '2026-11-28T01:10:00Z' },
    { id: 'conv-cli-skip', title: 'CLI 会话不应混入桌面', preview: 'cli only', stepCount: 5, source: 'CORTEX_TRAJECTORY_SOURCE_CLI', projectId: projA, updatedAt: '2026-11-28T01:12:00Z' },
    { id: 'conv-a-child', title: '子代理任务', preview: 'hidden', stepCount: 2, projectId: projA, parentId: 'conv-a-1', updatedAt: '2026-11-28T01:11:00Z' },
    { id: 'conv-b-1', title: '优化报表导出', preview: 'CSV 编码修复', stepCount: 4, projectId: projB, updatedAt: '2026-11-28T01:05:00Z' },
  ], [
    { id: 'conv-a-1', title: '修复登录逻辑', userBody: '请帮我排查 oauth callback 超时', agentBody: '已定位到重定向超时' },
    { id: 'conv-b-1', title: '优化报表导出', userBody: '导出乱码怎么修', agentBody: '需要加上 UTF-8 BOM' },
  ]);

  const convADir = path.join(geminiDir, 'antigravity', 'brain', 'conv-a-1');
  await fsp.mkdir(path.join(convADir, '.system_generated', 'logs'), { recursive: true });
  await fsp.writeFile(path.join(convADir, '.system_generated', 'logs', 'transcript.jsonl'), [
    JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-11-28T01:10:00Z', content: '<USER_REQUEST>\n帮我看下登录报错\n</USER_REQUEST>\n<ADDITIONAL_METADATA>ignored</ADDITIONAL_METADATA>' }),
    JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', status: 'DONE', created_at: '2026-11-28T01:10:05Z', content: '我先读取鉴权文件。', tool_calls: [{ name: 'read_file', args: { Path: '"d:\\\\work\\\\auth.js"' } }] }),
    JSON.stringify({ step_index: 2, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: '2026-11-28T01:10:06Z', content: 'RAW_TOOL_OUTPUT_SHOULD_STAY_INSIDE_TOOL_CARD' }),
    JSON.stringify({ step_index: 3, source: 'SYSTEM', type: 'SYSTEM_MESSAGE', status: 'DONE', created_at: '2026-11-28T01:10:07Z', content: 'INTERNAL_SYSTEM_NOTICE' }),
  ].join('\n') + '\n');
  await fsp.writeFile(path.join(convADir, 'implementation_plan.md'), '# 登录修复方案\n细节内容', 'utf8');

  const convWalDir = path.join(geminiDir, 'antigravity', 'brain', 'conv-wal-live');
  await fsp.mkdir(path.join(convWalDir, '.system_generated', 'logs'), { recursive: true });
  await fsp.writeFile(path.join(convWalDir, '.system_generated', 'logs', 'transcript.jsonl'),
    JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>\n刚发起的新对话\n</USER_REQUEST>' }) + '\n');
  await fsp.writeFile(path.join(geminiDir, 'antigravity', 'annotations', 'conv-wal-live.pbtxt'), 'title:"刚发起的桌面会话" pinned:true\n');

  const scoped = await reader.listConversations({ geminiDir, workspaceRoot: 'D:\\work\\中文 A', scope: 'project' });
  assert.equal(scoped.ok, true);
  assert.deepEqual(scoped.matchedProjectIds, [projA]);
  assert.deepEqual(scoped.items.map(i => i.id), ['conv-a-1']); // excludes CLI + child

  // Full-text search matches agent_body in conversations_fts_content even without fts5 virtual table
  const ftsHit = await reader.listConversations({ geminiDir, scope: 'all', query: 'UTF-8 BOM' });
  assert.deepEqual(ftsHit.items.map(i => i.id), ['conv-b-1']);

  // FTS fallback when transcript.jsonl is absent
  const ftsDetail = await reader.readConversation({ geminiDir, conversationId: 'conv-b-1' });
  assert.equal(ftsDetail.ok, true);
  assert.equal(ftsDetail.hasTranscript, true);
  assert.equal(ftsDetail.entries.length, 2);
  assert.match(ftsDetail.entries[1].text, /UTF-8 BOM/);

  // Primary transcript + artifact: GENERIC tool result folds into tool.output, SYSTEM_MESSAGE skipped
  const detail = await reader.readConversation({ geminiDir, conversationId: 'conv-a-1' });
  assert.equal(detail.ok, true);
  assert.equal(detail.model, 'gemini-4-neon-high');
  assert.equal(detail.running, true); // ends with GENERIC tool result and fresh mtime
  assert.match(detail.activityLabel, /分析工具结果/);
  assert.equal(detail.entries.length, 3);
  assert.equal(detail.entries[2].kind, 'tool');
  assert.equal(detail.entries[2].output, 'RAW_TOOL_OUTPUT_SHOULD_STAY_INSIDE_TOOL_CARD');
  assert.equal(JSON.parse(detail.entries[2].args).Path, 'd:\\work\\auth.js');
  assert.equal(detail.artifacts[0].name, 'implementation_plan.md');

  // Appending final PLANNER_RESPONSE (no tool_calls) flips running -> false
  await fsp.appendFile(path.join(convADir, '.system_generated', 'logs', 'transcript.jsonl'),
    JSON.stringify({ step_index: 4, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-11-28T01:10:09Z', content: '已修复完成。' }) + '\n');
  const finished = await reader.readConversation({ geminiDir, conversationId: 'conv-a-1' });
  assert.equal(finished.running, false);
  assert.equal(finished.activityLabel, '');

  const art = await reader.readArtifact({ geminiDir, conversationId: 'conv-a-1', filename: 'implementation_plan.md' });
  assert.equal(art.ok, true);
  assert.match(art.content, /登录修复方案/);

  // Path traversal guard
  assert.equal((await reader.readConversation({ geminiDir, conversationId: '../secret' })).ok, false);
  assert.equal((await reader.readArtifact({ geminiDir, conversationId: 'conv-a-1', filename: '..\\x.md' })).ok, false);
}));

test('reader watcher emits live updates when transcript.jsonl grows', async () => withTempGemini(async ({ geminiDir }) => {
  const logsDir = path.join(geminiDir, 'antigravity', 'brain', 'live-1', '.system_generated', 'logs');
  await fsp.mkdir(logsDir, { recursive: true });
  const tFile = path.join(logsDir, 'transcript.jsonl');
  await fsp.writeFile(tFile, JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: 'hello' }) + '\n');

  const updates = [];
  const w = reader.createWatcher({ geminiDir, pollMs: 120, onUpdate: u => updates.push(u) });
  try {
    w.watch('live-1');
    for (let i = 0; i < 30 && updates.length < 1; i++) await new Promise(r => setTimeout(r, 40));
    assert.equal(updates.length >= 1, true);
    await fsp.appendFile(tFile, JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', content: 'world' }) + '\n');
    for (let i = 0; i < 40 && !updates.some(u => u.data.entries.length === 2); i++) await new Promise(r => setTimeout(r, 40));
    assert.equal(updates.at(-1).data.entries.length, 2);
  } finally {
    w.stop();
  }
}));

test('bridge installs non-blocking hooks (never PreToolUse), preserves config, and creates desktop conv via sidecar queue', async () => withTempGemini(async ({ geminiDir }) => {
  const cfgPath = path.join(geminiDir, 'config', 'config.json');
  await fsp.writeFile(cfgPath, JSON.stringify({ userSettings: { permissionPreset: 'AGENT_PERMISSION_PRESET_TURBO' }, plugins: { other: { enabled: true } } }, null, 2));

  const inst = await bridge.install({ geminiDir, nodePath: process.execPath });
  assert.equal(inst.ok, true);
  assert.equal(fs.existsSync(path.join(geminiDir, 'config', 'config.json.myide-backup')), true);

  // Critical safety invariant: hooks.json MUST NOT register PreToolUse!
  const hooksJson = JSON.parse(await fsp.readFile(path.join(bridge.bridgePaths(geminiDir).pluginDir, 'hooks.json'), 'utf8'));
  assert.equal(hooksJson['myide-desktop-observer'].PreToolUse, undefined);
  assert.ok(hooksJson['myide-desktop-observer'].SessionStart);
  assert.ok(hooksJson['myide-desktop-observer'].PostToolUse);
  assert.ok(hooksJson['myide-desktop-observer'].Stop);

  // Run generated hook-observer.js with PostToolUse payload
  const hookScript = path.join(bridge.bridgePaths(geminiDir).pluginDir, 'hook-observer.js');
  const stdout = execFileSync(process.execPath, [hookScript], {
    input: JSON.stringify({
      hookEventName: 'PostToolUse',
      conversationId: 'conv-hook-1',
      workspacePaths: ['D:\\proj'],
      modelName: 'gemini-4-neon',
      toolCall: { name: 'run_command', args: { CommandLine: 'secret-token-should-not-be-logged' } },
      stepIdx: 3,
    }),
    encoding: 'utf8',
  });
  assert.deepEqual(JSON.parse(stdout.trim()), {});
  const events = await bridge.readLiveEvents({ geminiDir });
  assert.equal(events.length, 1);
  assert.equal(events[0].event, 'PostToolUse');
  assert.equal(JSON.stringify(events[0]).includes('secret-token'), false);

  const offline = await bridge.createDesktopConversation({ geminiDir, prompt: '测试新建' });
  assert.equal(offline.ok, false);
  assert.equal(offline.errorCode, 'SIDECAR_NOT_RUNNING');

  const paths = bridge.bridgePaths(geminiDir);
  await fsp.writeFile(paths.heartbeatFile, JSON.stringify({ pid: process.pid, updatedAt: Date.now(), hasLsApi: true }));

  const responder = setInterval(async () => {
    try {
      const files = await fsp.readdir(paths.requestsDir);
      for (const f of files) {
        if (!f.endsWith('.json')) continue;
        const req = JSON.parse(await fsp.readFile(path.join(paths.requestsDir, f), 'utf8'));
        await fsp.writeFile(path.join(paths.responsesDir, req.id + '.json'), JSON.stringify({ id: req.id, ok: true, conversationId: 'new-desktop-conv-99', via: 'conversation_service' }));
        await fsp.unlink(path.join(paths.requestsDir, f));
      }
    } catch {}
  }, 50);
  try {
    const created = await bridge.createDesktopConversation({ geminiDir, prompt: '帮我总结今天改动', timeoutMs: 3000 });
    assert.equal(created.ok, true);
    assert.equal(created.conversationId, 'new-desktop-conv-99');
  } finally {
    clearInterval(responder);
  }

  const un = await bridge.uninstall({ geminiDir });
  assert.equal(un.ok, true);
  assert.equal(un.installed, false);
  const cfgFinal = JSON.parse(await fsp.readFile(cfgPath, 'utf8'));
  assert.equal(cfgFinal.userSettings.permissionPreset, 'AGENT_PERMISSION_PRESET_TURBO');
  assert.equal(cfgFinal.plugins[bridge.PLUGIN_ID], undefined);
}));

test('antigravity-ipc protects desktop endpoints with sender validation and disposes watchers', async () => withTempGemini(async ({ geminiDir }) => {
  const handlers = new Map();
  const ipcMain = { handle: (channel, fn) => handlers.set(channel, fn) };
  const trusted = { sender: { id: 1 } };
  const ipc = createIpc({
    ipcMain,
    service: {},
    sender: e => { if (e !== trusted) throw Object.assign(new Error('bad sender'), { code: 'INVALID_AI_SENDER' }); },
    readView: async () => ({}),
    assertRun: () => ({}),
    openApproval: async () => ({}),
    geminiDir,
  });
  try {
    const denied = await handlers.get('ai:antigravity-desktop-list')({ sender: { id: 2 } }, {});
    assert.equal(denied.ok, false);
    assert.equal(denied.errorCode, 'INVALID_AI_SENDER');
    const okList = await handlers.get('ai:antigravity-desktop-list')(trusted, { scope: 'all' });
    assert.equal(okList.ok, true);
  } finally {
    ipc.dispose();
  }
}));

test('native AiPanel antigravity-desktop mode reuses left sidebar, right chat canvas, Remote Control, and Sidecar new session', async () => {
  const html = fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8');
  const source = fs.readFileSync(path.join(__dirname, '../renderer/ai-panel.js'), 'utf8');
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://fixture.test' });
  const w = dom.window;
  const openedUrls = [];
  const toasts = [];
  const watched = [];
  const createdPrompts = [];
  let desktopListener = null;
  let installed = false;

  w.App = { root: 'C:/fixture/A', getPageContext: () => ({ id: 'project', name: '项目', projectContext: true }), showAi: () => w.document.getElementById('ai-panel').classList.remove('hidden'), getProjects: () => [], knownProjects: () => [], showTool() {}, refreshAll() {} };
  w.Viewer = { activeTab: null };
  w.MI = { toast: (text, type) => toasts.push({ text, type }), log() {} };
  w.Settings = { open() {} };
  w.Modal = { show() {}, hide() {}, confirm: async () => true };
  w.BrowserPanel = { open: url => openedUrls.push(url) };
  w.myIDE = {
    fs: { readFile: async () => ({ error: 'missing' }), readDir: async () => [] },
    ai: {
      permissions: async root => ({ ok: true, root, config: { permWrite: 'ask', permRun: 'ask' }, revision: 0 }),
      onPermissionsChanged() {}, onStopped() {}, onChunk() {}, onDone() {},
      finish: async () => ({ ok: true }), clearSession: async () => ({ ok: true }),
      antigravityOpenApp: async () => ({ ok: true }),
      antigravityDesktopList: async () => ({
        ok: true, scope: 'all', projectCount: 1, totalCount: 2,
        projects: [{ id: 'p-1', name: '心理项目', roots: ['C:/fixture/A'] }],
        items: [
          { id: 'desk-1', title: '桌面端主任务', preview: '排查构建', projectName: '心理项目', roots: ['C:/fixture/A'], inCurrentProject: true, stepCount: 5, updatedAt: Date.now(), hasTranscript: true },
          { id: 'desk-2', title: '全局问答', preview: '中文', projectName: '', roots: [], inCurrentProject: false, stepCount: 2, updatedAt: Date.now() - 1000, hasTranscript: true },
        ],
      }),
      antigravityDesktopRead: async ({ conversationId }) => ({
        ok: true, conversationId, title: '桌面端主任务', model: 'gemini-4-neon-high', hasTranscript: true,
        running: true, activityLabel: '桌面端正在执行 read_file', turnStartedAt: Date.now() - 5000,
        entries: [
          { kind: 'message', role: 'user', text: '请排查桌面端构建', createdAt: Date.now() - 5000 },
          { kind: 'message', role: 'assistant', text: '已定位到根因。', createdAt: Date.now() - 3000 },
          { kind: 'tool', name: 'read_file', status: 'RUNNING', args: '{"Path":"main.js"}' },
        ],
        artifacts: [{ name: 'plan.md', size: 32, updatedAt: Date.now() }],
      }),
      antigravityDesktopArtifact: async ({ filename }) => ({ ok: true, filename, content: '# Plan' }),
      antigravityDesktopWatch: async id => { watched.push(id); return { ok: true }; },
      antigravityDesktopBridgeStatus: async () => ({ ok: true, installed, sidecarAlive: installed, latestEvent: null }),
      antigravityDesktopBridgeInstall: async () => { installed = true; return { ok: true, note: '安装成功', status: { ok: true, installed: true, sidecarAlive: true } }; },
      antigravityDesktopBridgeUninstall: async () => { installed = false; return { ok: true, status: { ok: true, installed: false, sidecarAlive: false } }; },
      antigravityDesktopNew: async ({ prompt }) => { createdPrompts.push(prompt); return { ok: true, conversationId: 'desk-new-1' }; },
      onAntigravityDesktopEvent: fn => { desktopListener = fn; return () => {}; },
    },
  };

  try {
    w.eval(source);
    w.AiPanel.init();
    w.App.showAi();

    // Select Antigravity (Desktop) directly from the existing #ai-engine dropdown
    const engine = w.document.getElementById('ai-engine');
    assert.ok(engine.querySelector('[value="antigravity-desktop"]'));
    engine.value = 'antigravity-desktop';
    await engine.onchange();
    await new Promise(r => setTimeout(r, 40));

    // No standalone modal exists; messages render natively inside #ai-msgs & sidebar uses synced project name
    w.AiPanel.syncSessionSidebar(true);
    await new Promise(r => setTimeout(r, 20));
    const groupNames = [...w.document.querySelectorAll('.ai-hist-workspace-name')].map(el => el.textContent);
    assert.ok(groupNames.includes('心理项目'), 'expected synced desktop project name, got: ' + JSON.stringify(groupNames));
    assert.ok(groupNames.includes('会话列表'), 'expected unassigned desktop group name, got: ' + JSON.stringify(groupNames));
    assert.equal(w.document.getElementById('agyd-backdrop'), null);
    assert.match(w.document.getElementById('ai-msgs').textContent, /请排查桌面端构建/);
    assert.match(w.document.getElementById('ai-msgs').textContent, /已定位到根因/);
    assert.equal(watched.at(-1), 'desk-1');
    assert.equal(w.document.getElementById('ai-agy-remote').classList.contains('hidden'), false);

    // Live running animation synced to #ai-runstate, trailing tool group, and #ai-send
    const runStateEl = w.document.getElementById('ai-runstate');
    assert.equal(runStateEl.classList.contains('running'), true);
    assert.equal(runStateEl.classList.contains('hidden'), false);
    assert.match(runStateEl.textContent, /桌面端正在执行 read_file/);
    const trailingGroup = w.document.querySelector('#ai-msgs .ai-tool-group:last-of-type');
    assert.equal(trailingGroup?.dataset.phase, 'running');
    assert.equal(w.document.getElementById('ai-send').classList.contains('running'), true);

    // Live Stop event transitions running animation cleanly to completed
    desktopListener({ type: 'hook', event: { event: 'Stop', conversationId: 'desk-1', ts: Date.now() } });
    assert.equal(runStateEl.classList.contains('running'), false);
    assert.equal(runStateEl.dataset.outcome, 'completed');
    assert.equal(w.document.getElementById('ai-send').classList.contains('running'), false);

    // Remote Control button opens built-in BrowserPanel
    w.document.getElementById('ai-agy-remote').click();
    assert.deepEqual(openedUrls, ['https://antigravity.google.com']);

    // Existing #ai-perm popover installs bridge
    w.document.getElementById('ai-perm').click();
    w.document.querySelector('[data-antigravity-desktop-action="install-bridge"]').click();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(installed, true);

    // Start new session via existing '+' button and send via existing #ai-input
    w.document.getElementById('ai-new').click();
    await new Promise(r => setTimeout(r, 20));
    const input = w.document.getElementById('ai-input');
    input.value = '新建一条桌面端任务';
    input.dispatchEvent(new w.Event('input', { bubbles: true }));
    w.document.getElementById('ai-send').click();
    await new Promise(r => setTimeout(r, 40));
    assert.deepEqual(createdPrompts, ['新建一条桌面端任务']);

    // Live hook event updates status smoothly
    desktopListener({ type: 'hook', event: { event: 'Stop', ts: Date.now() } });
    assert.match(w.document.getElementById('ai-dsh-info').title, /桌面任务已完成/);
  } finally {
    w.close();
  }
});

test('desktop reader & AiPanel follow desktop annotations archived state with live catalog sync and archive toggle', async () => withTempGemini(async ({ geminiDir }) => {
  const projA = 'proj-arch-a';
  await fsp.writeFile(path.join(geminiDir, 'config', 'projects', projA + '.json'), JSON.stringify({
    id: projA,
    name: '心理项目',
    projectResources: { resources: [{ gitFolder: { folderUri: 'file:///c%3A/fixture/A' } }] },
  }));

  await seedSummaryDb(path.join(geminiDir, 'antigravity', 'conversation_summaries.db'), [
    { id: 'conv-arch-newer', title: '已归档子任务', preview: '完成并归档', stepCount: 3, projectId: projA, updatedAt: '2026-12-09T10:00:00Z' },
    { id: 'conv-active-1', title: '司令部', preview: '活跃主会话', stepCount: 8, projectId: projA, updatedAt: '2026-12-09T09:00:00Z' },
  ]);
  // Notice conv-arch-newer has NO brain/transcript.jsonl — its annotation must still be honored!
  await fsp.writeFile(path.join(geminiDir, 'antigravity', 'annotations', 'conv-arch-newer.pbtxt'), 'title:"已归档子任务" archived:true\n');

  const activeOnly = await reader.listConversations({ geminiDir, scope: 'all', archived: 'active', limit: 1 });
  assert.equal(activeOnly.ok, true);
  assert.equal(activeOnly.activeCount, 1);
  assert.equal(activeOnly.archivedCount, 1);
  assert.deepEqual(activeOnly.items.map(i => i.id), ['conv-active-1'], 'archived items must be excluded before slicing limit');

  const archivedOnly = await reader.listConversations({ geminiDir, scope: 'all', archived: 'only', limit: 10 });
  assert.deepEqual(archivedOnly.items.map(i => i.id), ['conv-arch-newer']);
  assert.equal(archivedOnly.items[0].archived, true);

  // Catalog watcher notifies on annotation .pbtxt updates
  const catalogEvents = [];
  const catWatch = reader.createCatalogWatcher({ geminiDir, debounceMs: 80, onChange: ev => catalogEvents.push(ev) });
  try {
    catWatch.start();
    await fsp.writeFile(path.join(geminiDir, 'antigravity', 'annotations', 'conv-active-1.pbtxt'), 'archived:true\n');
    for (let i = 0; i < 25 && catalogEvents.length < 1; i++) await new Promise(r => setTimeout(r, 40));
    assert.equal(catalogEvents.length >= 1, true);
    assert.equal(catalogEvents[0].type, 'catalog');
  } finally {
    catWatch.stop();
  }

  // Restore active state for renderer verification
  await fsp.writeFile(path.join(geminiDir, 'antigravity', 'annotations', 'conv-active-1.pbtxt'), 'archived:false\n');

  const html = fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8');
  const source = fs.readFileSync(path.join(__dirname, '../renderer/ai-panel.js'), 'utf8');
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://fixture.test' });
  const w = dom.window;
  let desktopListener = null;
  let listCalls = [];

  w.App = { root: 'C:/fixture/A', getPageContext: () => ({ id: 'project', name: '项目', projectContext: true }), showAi: () => w.document.getElementById('ai-panel').classList.remove('hidden'), getProjects: () => [], knownProjects: () => [], showTool() {}, refreshAll() {} };
  w.Viewer = { activeTab: null };
  w.MI = { toast() {}, log() {} };
  w.Settings = { open() {} };
  w.Modal = { show() {}, hide() {}, confirm: async () => true };
  w.myIDE = {
    fs: { readFile: async () => ({ error: 'missing' }), readDir: async () => [] },
    ai: {
      permissions: async root => ({ ok: true, root, config: { permWrite: 'ask', permRun: 'ask' }, revision: 0 }),
      onPermissionsChanged() {}, onStopped() {}, onChunk() {}, onDone() {},
      finish: async () => ({ ok: true }), clearSession: async () => ({ ok: true }),
      antigravityDesktopList: async params => {
        listCalls.push(params);
        return reader.listConversations({ geminiDir, scope: 'all', archived: params?.archived || 'all', limit: params?.limit || 120 });
      },
      antigravityDesktopRead: async ({ conversationId }) => ({ ok: true, conversationId, title: conversationId, hasTranscript: false, running: false, entries: [], artifacts: [] }),
      antigravityDesktopWatch: async () => ({ ok: true }),
      antigravityDesktopBridgeStatus: async () => ({ ok: true, installed: false, sidecarAlive: false }),
      onAntigravityDesktopEvent: fn => { desktopListener = fn; return () => {}; },
    },
  };

  try {
    w.eval(source);
    w.AiPanel.init();
    w.App.showAi();
    const engine = w.document.getElementById('ai-engine');
    engine.value = 'antigravity-desktop';
    await engine.onchange();
    w.AiPanel.syncSessionSidebar(true);
    await new Promise(r => setTimeout(r, 60));

    // Active view hides desktop-archived session by default
    const activeTitles = () => [...w.document.querySelectorAll('.ai-hist-row .ai-hist-nm')].map(el => el.textContent);
    assert.deepEqual(activeTitles(), ['司令部']);
    assert.equal(listCalls.at(-1).archived, 'active');

    // Archiving conv-active-1 on disk + catalog event immediately hides it from active sidebar
    await fsp.writeFile(path.join(geminiDir, 'antigravity', 'annotations', 'conv-active-1.pbtxt'), 'archived:true\n');
    desktopListener({ type: 'catalog', source: 'annotations' });
    await new Promise(r => setTimeout(r, 60));
    assert.deepEqual(activeTitles(), []);

    // Switching sidebar options to 「查看桌面端已归档」 shows both archived desktop sessions
    w.document.querySelector('[data-hist-options]').click();
    const archiveOpt = [...w.document.querySelectorAll('#ctx-menu .ctx-item')].find(el => /查看桌面端已归档/.test(el.textContent));
    assert.ok(archiveOpt, 'expected archive view toggle in desktop sidebar menu');
    archiveOpt.click();
    await new Promise(r => setTimeout(r, 60));
    assert.equal(listCalls.at(-1).archived, 'only');
    assert.deepEqual(activeTitles().sort(), ['司令部', '已归档子任务'].sort());
  } finally {
    w.close();
  }
}));

test('reader hydrates truncated message entries from transcript_full.jsonl and falls back cleanly when full log is absent', async () => withTempGemini(async ({ geminiDir }) => {
  const logsDir = path.join(geminiDir, 'antigravity', 'brain', 'conv-trunc-1', '.system_generated', 'logs');
  await fsp.mkdir(logsDir, { recursive: true });
  const fullUser = '<USER_REQUEST>\n请输出完整表格：' + '需求明细'.repeat(200) + '\n</USER_REQUEST>';
  const fullReply = '## 完整对比表格\n\n| 模块 | 说明 |\n| --- | --- |\n' + '| 融合管线 | 完整未截断说明 |\n'.repeat(120) + 'TAIL_MARKER_END';

  await fsp.writeFile(path.join(logsDir, 'transcript.jsonl'), [
    JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-12-10T01:00:00Z', content: '<USER_REQUEST>\n请输出完整表格：<truncated 2048 bytes>\n</USER_REQUEST>', truncated_fields: ['content'] }),
    JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', status: 'DONE', created_at: '2026-12-10T01:00:05Z', content: '## 完整对比表格\n<truncated 4087 bytes>TAIL_MARKER_END', truncated_fields: ['content'] }),
    JSON.stringify({ step_index: 2, source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', status: 'DONE', created_at: '2026-12-10T01:00:06Z', content: '普通短回复' }),
  ].join('\n') + '\n');

  // Without transcript_full.jsonl, falls back gracefully to compact transcript
  const fallback = await reader.readConversation({ geminiDir, conversationId: 'conv-trunc-1' });
  assert.equal(fallback.ok, true);
  assert.match(fallback.entries[1].text, /<truncated 4087 bytes>/);

  // With transcript_full.jsonl present, truncated USER_INPUT and PLANNER_RESPONSE are fully hydrated
  await fsp.writeFile(path.join(logsDir, 'transcript_full.jsonl'), [
    JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-12-10T01:00:00Z', content: fullUser }),
    JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', status: 'DONE', created_at: '2026-12-10T01:00:05Z', content: fullReply }),
    JSON.stringify({ step_index: 2, source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', status: 'DONE', created_at: '2026-12-10T01:00:06Z', content: '普通短回复' }),
  ].join('\n') + '\n');

  const hydrated = await reader.readConversation({ geminiDir, conversationId: 'conv-trunc-1' });
  assert.equal(hydrated.ok, true);
  assert.equal(hydrated.entries.length, 3);
  assert.equal(hydrated.entries[0].text.includes('<truncated'), false);
  assert.match(hydrated.entries[0].text, /需求明细/);
  assert.equal(hydrated.entries[1].text.includes('<truncated'), false);
  assert.match(hydrated.entries[1].text, /融合管线/);
  assert.match(hydrated.entries[1].text, /TAIL_MARKER_END/);
  assert.equal(hydrated.entries[2].text, '普通短回复');

  // Uploaded media images on USER_INPUT (including image-only turns) are preserved as file:// URLs
  const uploadDir = path.join(geminiDir, 'antigravity', 'brain', 'conv-trunc-1', '.user_uploaded');
  await fsp.mkdir(uploadDir, { recursive: true });
  const img1 = path.join(uploadDir, 'uploaded_media_1.png');
  const img2 = path.join(uploadDir, 'uploaded_media_2.png');
  await fsp.writeFile(img1, Buffer.from([137, 80, 78, 71]));
  await fsp.writeFile(img2, Buffer.from([137, 80, 78, 71]));
  await fsp.appendFile(path.join(logsDir, 'transcript.jsonl'), [
    JSON.stringify({ step_index: 3, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '<USER_REQUEST>\n这里怎么回事\n</USER_REQUEST>', media: [{ mime_type: 'image/png', uri: img1 }] }),
    JSON.stringify({ step_index: 4, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '<USER_REQUEST>\n\n</USER_REQUEST>', media: [{ mime_type: 'image/png', uri: img2 }] }),
  ].join('\n') + '\n');
  const withMedia = await reader.readConversation({ geminiDir, conversationId: 'conv-trunc-1' });
  assert.equal(withMedia.entries.length, 5);
  assert.equal(withMedia.entries[3].text, '这里怎么回事');
  assert.equal(withMedia.entries[3].images.length, 1);
  assert.match(withMedia.entries[3].images[0], /^file:\/\/\/.*uploaded_media_1\.png$/);
  assert.equal(withMedia.entries[4].text, '');
  assert.equal(withMedia.entries[4].images.length, 1);
  assert.match(withMedia.entries[4].images[0], /^file:\/\/\/.*uploaded_media_2\.png$/);
}));

test('desktop sidebar clears unread green dot immediately on click even with legacy cached sessions or unfocused window and keeps header title synced', async () => {
  const html = fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8');
  const source = fs.readFileSync(path.join(__dirname, '../renderer/ai-panel.js'), 'utf8');
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://fixture.test' });
  const w = dom.window;
  let desktopListener = null;
  let listTick = 0;

  // Seed legacy persisted antigravity-desktop session (which previously triggered restoreDshSession and stuck dshSessionAccess='loading')
  // and seed an unread completion mark for 司令部2.
  const sessKey = 'myide-ai-sessions:C:/fixture/A:antigravity-desktop';
  w.localStorage.setItem('myide-ai-cfg', JSON.stringify({ engine: 'antigravity-desktop' }));
  w.localStorage.setItem(sessKey, JSON.stringify([
    { id: 'agyd:desk-1', title: '旧缓存标题', ts: Date.now() - 5000, msgs: [{ role: 'user', content: '旧问题' }] },
  ]));
  w.localStorage.setItem(sessKey + ':active', 'agyd:desk-1');
  w.localStorage.setItem('myide-history-completions', JSON.stringify({
    'agyd:desk-2': { turn: 'ts:1796799184070', unread: true },
  }));

  // Simulate unfocused renderer (e.g. clicking directly while another window/webview held focus)
  Object.defineProperty(w.document, 'hasFocus', { value: () => false, configurable: true });

  w.App = { root: 'C:/fixture/A', getPageContext: () => ({ id: 'project', name: '项目', projectContext: true }), showAi: () => w.document.getElementById('ai-panel').classList.remove('hidden'), getProjects: () => [], knownProjects: () => [], showTool() {}, refreshAll() {} };
  w.Viewer = { activeTab: null };
  w.MI = { toast() {}, log() {} };
  w.Settings = { open() {} };
  w.Modal = { show() {}, hide() {}, confirm: async () => true };
  w.myIDE = {
    fs: { readFile: async () => ({ error: 'missing' }), readDir: async () => [] },
    ai: {
      permissions: async root => ({ ok: true, root, config: { permWrite: 'ask', permRun: 'ask' }, revision: 0 }),
      onPermissionsChanged() {}, onStopped() {}, onChunk() {}, onDone() {},
      finish: async () => ({ ok: true }), clearSession: async () => ({ ok: true }),
      antigravityDesktopList: async () => {
        listTick++;
        return {
          ok: true, scope: 'all', projectCount: 1, totalCount: 2,
          projects: [{ id: 'p-1', name: '心理项目', roots: ['C:/fixture/B'] }],
          items: [
            { id: 'desk-1', title: '司令部3', preview: '运行中', projectName: '心理项目', roots: ['C:/fixture/B'], inCurrentProject: false, running: true, stepCount: 5, updatedAt: Date.now(), hasTranscript: true },
            { id: 'desk-2', title: '司令部2', preview: '已完成', projectName: '心理项目', roots: ['C:/fixture/B'], inCurrentProject: false, running: false, stepCount: 8, updatedAt: Date.now() - 1000 + listTick * 10, hasTranscript: true },
          ],
        };
      },
      antigravityDesktopRead: async ({ conversationId }) => ({
        ok: true,
        conversationId,
        title: conversationId === 'desk-2' ? '司令部2' : '司令部3',
        model: 'gemini-4-neon-high',
        hasTranscript: true,
        running: conversationId === 'desk-1',
        entries: [
          { kind: 'message', role: 'user', text: '给出本轮验证页面链接', createdAt: Date.now() - 5000 },
          { kind: 'message', role: 'assistant', text: '已按新划分调整项目总入口页', createdAt: Date.now() - 2000 },
        ],
        artifacts: [],
      }),
      antigravityDesktopWatch: async () => ({ ok: true }),
      antigravityDesktopBridgeStatus: async () => ({ ok: true, installed: false, sidecarAlive: false }),
      onAntigravityDesktopEvent: fn => { desktopListener = fn; return () => {}; },
    },
  };

  try {
    w.eval(source);
    w.AiPanel.init();
    w.App.showAi();
    w.AiPanel.onProjectChange();
    w.AiPanel.syncSessionSidebar(true);
    await new Promise(r => setTimeout(r, 60));

    // Before clicking 司令部2, its row shows the green unread dot
    const rowBefore = w.document.querySelector('.ai-hist-row[data-id="agyd:desk-2"]');
    assert.ok(rowBefore, 'expected 司令部2 row in sidebar');
    assert.equal(rowBefore.classList.contains('unread'), true);
    assert.ok(rowBefore.querySelector('.ai-hist-unread'));

    // Click 司令部2: unread green dot must clear immediately AND header title must show 司令部2
    rowBefore.querySelector('.ai-hist-open').click();
    await new Promise(r => setTimeout(r, 60));

    const rowAfter = w.document.querySelector('.ai-hist-row[data-id="agyd:desk-2"]');
    assert.equal(rowAfter.classList.contains('cur'), true);
    assert.equal(rowAfter.classList.contains('unread'), false, 'unread class must clear after clicking desktop session');
    assert.equal(rowAfter.querySelector('.ai-hist-unread'), null, 'green dot must disappear after clicking desktop session');
    assert.equal(w.document.getElementById('ai-current-session').textContent, '司令部2');

    // Focus restored + background catalog refresh with newer timestamp while viewing 司令部2 must NOT re-light its dot
    Object.defineProperty(w.document, 'hasFocus', { value: () => true, configurable: true });
    desktopListener({ type: 'catalog', source: 'db' });
    await new Promise(r => setTimeout(r, 60));
    const rowAfterPoll = w.document.querySelector('.ai-hist-row[data-id="agyd:desk-2"]');
    assert.equal(rowAfterPoll.classList.contains('unread'), false, 'currently viewed desktop session must not re-light unread dot');
  } finally {
    w.close();
  }
});

test('desktop transcript live updates preserve reading scroll position and nav tick without jumping to top', async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
  const source = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'ai-panel.js'), 'utf8');
  const dom = new JSDOM(html, { url: 'http://localhost', runScripts: 'outside-only' });
  const w = dom.window;
  const noop = () => {};
  let desktopListener = null;

  const baseEntries = [
    { kind: 'message', role: 'user', text: '第一轮需求', createdAt: 1000 },
    { kind: 'message', role: 'assistant', text: '第一轮回复正文', createdAt: 2000 },
    { kind: 'message', role: 'user', text: '第二轮需求', createdAt: 3000 },
    { kind: 'message', role: 'assistant', text: '第二轮回复正文', createdAt: 4000 },
    { kind: 'message', role: 'user', text: '第三轮需求', createdAt: 5000 },
    { kind: 'tool', name: 'run_command', status: 'RUNNING', args: '{"cmd":"npm test"}', output: '', createdAt: 6000 },
    { kind: 'message', role: 'assistant', text: '第三轮初步进度', createdAt: 7000 },
  ];

  w.requestAnimationFrame = fn => setTimeout(() => fn(0), 0);
  w.cancelAnimationFrame = id => clearTimeout(id);
  w.ResizeObserver = class { observe() {} disconnect() {} };
  w.HTMLElement.prototype.scrollIntoView = noop;
  w.localStorage.setItem('myide-ai-cfg', JSON.stringify({ engine: 'antigravity-desktop', model: '' }));
  w.App = {
    root: 'C:/fixture/A',
    rootName: 'A',
    aiVisible: true,
    active: () => null,
    getContent: () => '',
    isBrowserTab: () => false,
    showAi: noop,
    hideAi: noop,
    openBrowserTab: noop,
    openFile: noop,
    revealInTree: noop,
    refreshTree: noop,
  };
  w.MI = { toast: noop, copyText: noop };
  w.Modal = { show() {}, hide() {}, confirm: async () => true };
  w.myIDE = {
    fs: { readFile: async () => ({ error: 'missing' }), readDir: async () => [] },
    ai: {
      permissions: async root => ({ ok: true, root, config: { permWrite: 'ask', permRun: 'ask' }, revision: 0 }),
      onPermissionsChanged() {}, onStopped() {}, onChunk() {}, onDone() {},
      finish: async () => ({ ok: true }), clearSession: async () => ({ ok: true }),
      antigravityDesktopList: async () => ({
        ok: true, scope: 'all', projectCount: 1, totalCount: 1,
        projects: [{ id: 'p-1', name: 'A', roots: ['C:/fixture/A'] }],
        items: [
          { id: 'desk-scroll', title: '司令部', preview: '运行中', projectName: 'A', roots: ['C:/fixture/A'], inCurrentProject: true, running: true, stepCount: 7, updatedAt: Date.now(), hasTranscript: true },
        ],
      }),
      antigravityDesktopRead: async () => ({
        ok: true, conversationId: 'desk-scroll', title: '司令部', model: 'gemini-4-hydrogen-high',
        hasTranscript: true, running: true, entries: baseEntries.map(e => ({ ...e })), artifacts: [],
      }),
      antigravityDesktopWatch: async () => ({ ok: true }),
      antigravityDesktopBridgeStatus: async () => ({ ok: true, installed: false, sidecarAlive: false }),
      onAntigravityDesktopEvent: fn => { desktopListener = fn; return () => {}; },
    },
  };

  try {
    w.eval(source);
    w.AiPanel.init();
    const box = w.document.getElementById('ai-msgs');
    const nav = w.document.getElementById('ai-message-nav');
    const latest = w.document.getElementById('ai-message-latest');

    // Simulate realistic layout metrics for children (each child 200px tall) and viewport (300px tall)
    const rowH = 200;
    Object.defineProperty(box, 'clientHeight', { configurable: true, get: () => 300 });
    Object.defineProperty(box, 'scrollHeight', { configurable: true, get: () => box.children.length * rowH });
    const patchOffsets = () => {
      Array.from(box.children).forEach((child, idx) => {
        Object.defineProperty(child, 'offsetTop', { configurable: true, get: () => idx * rowH });
        Object.defineProperty(child, 'offsetHeight', { configurable: true, get: () => rowH });
      });
    };
    let scrollPos = 0;
    Object.defineProperty(box, 'scrollTop', {
      configurable: true,
      get: () => scrollPos,
      set: v => {
        const max = Math.max(0, box.scrollHeight - box.clientHeight);
        scrollPos = Math.max(0, Math.min(Number(v) || 0, max));
      },
    });
    // Mirror browser clamping scrollTop to 0 whenever replaceChildren empties the container
    const origReplace = box.replaceChildren.bind(box);
    box.replaceChildren = (...args) => { origReplace(...args); if (!box.children.length) scrollPos = 0; };

    w.AiPanel.onProjectChange();
    await new Promise(r => setTimeout(r, 60));
    patchOffsets();

    // User scrolls up to read the 2nd user turn ("第二轮需求", child index 2 -> offsetTop 400)
    const firstUserNode = box.querySelectorAll('.ai-msg.ai-user')[0];
    const secondUserNode = box.querySelectorAll('.ai-msg.ai-user')[1];
    box.scrollTop = 415;
    box.dispatchEvent(new w.Event('scroll'));
    await new Promise(r => setTimeout(r, 20));
    assert.equal(box.scrollTop, 415);
    assert.equal(latest.hidden, false, 'manual scroll up should show jump-to-latest button');
    assert.equal(nav.querySelector('button[aria-current="true"]')?.dataset.index, '1');

    // 1. Identical transcript push must be a no-op (preserve exact DOM nodes and scrollTop)
    desktopListener({
      type: 'transcript',
      conversationId: 'desk-scroll',
      data: { ok: true, conversationId: 'desk-scroll', title: '司令部', running: true, entries: baseEntries.map(e => ({ ...e })), artifacts: [] },
    });
    await new Promise(r => setTimeout(r, 30));
    assert.equal(box.querySelectorAll('.ai-msg.ai-user')[0], firstUserNode, 'identical transcript must not rebuild DOM');
    assert.equal(box.scrollTop, 415, 'identical transcript must not move scrollTop');

    // 2. Tail timeline append must append incrementally without replacing nodes or yanking scrollTop
    const grownEntries = [
      ...baseEntries.map(e => ({ ...e })),
      { kind: 'message', role: 'assistant', text: '第三轮新增后续输出', createdAt: 8000 },
    ];
    desktopListener({
      type: 'transcript',
      conversationId: 'desk-scroll',
      data: { ok: true, conversationId: 'desk-scroll', title: '司令部', running: true, entries: grownEntries, artifacts: [] },
    });
    patchOffsets();
    await new Promise(r => setTimeout(r, 30));
    assert.equal(box.querySelectorAll('.ai-msg.ai-user')[1], secondUserNode, 'tail append must preserve existing user nodes');
    assert.equal(box.scrollTop, 415, 'tail append while reading history must not jump to top or bottom');
    assert.equal(nav.querySelector('button[aria-current="true"]')?.dataset.index, '1');

    // 3. Sliding window drop + earlier tool status change (forces full rebuild):
    //    must anchor to the exact paragraph ("第二轮需求", now child index 0 after 2 head entries dropped) instead of jumping to 0 or resetting active tick!
    const shiftedEntries = [
      { kind: 'message', role: 'user', text: '第二轮需求', createdAt: 3000 },
      { kind: 'message', role: 'assistant', text: '第二轮回复正文', createdAt: 4000 },
      { kind: 'message', role: 'user', text: '第三轮需求', createdAt: 5000 },
      { kind: 'tool', name: 'run_command', status: 'COMPLETED', args: '{"cmd":"npm test"}', output: 'ok', createdAt: 6000 },
      { kind: 'message', role: 'assistant', text: '第三轮初步进度', createdAt: 7000 },
      { kind: 'message', role: 'assistant', text: '第三轮新增后续输出', createdAt: 8000 },
    ];
    // Anchor before shift: child index 2 ("第二轮需求", offsetTop 400), delta = 15.
    // After shift, "第二轮需求" is child index 0 (offsetTop 0) -> restored scrollTop = 15 (still inside "第二轮需求", NOT jumping to bottom or wrong turn).
    // Let's also test anchoring on child index 3 ("第二轮回复正文", offsetTop 600 -> after shift child index 1, offsetTop 200 -> scrollTop 215)!
    box.scrollTop = 615;
    box.dispatchEvent(new w.Event('scroll'));
    await new Promise(r => setTimeout(r, 20));
    const origAppend = box.appendChild.bind(box);
    box.appendChild = node => { const r = origAppend(node); patchOffsets(); return r; };
    desktopListener({
      type: 'transcript',
      conversationId: 'desk-scroll',
      data: { ok: true, conversationId: 'desk-scroll', title: '司令部', running: false, entries: shiftedEntries, artifacts: [] },
    });
    await new Promise(r => setTimeout(r, 30));
    assert.equal(box.scrollTop, 215, 'sliding-window rebuild must stay anchored on the same reading paragraph');
    assert.equal(latest.hidden, false, 'in-place rebuild must preserve paused reading state');
  } finally {
    w.close();
  }
});
