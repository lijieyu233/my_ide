'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8');
const panelSource = fs.readFileSync(path.join(__dirname, '../renderer/ai-panel.js'), 'utf8');
const settingsSource = fs.readFileSync(path.join(__dirname, '../renderer/settings.js'), 'utf8');

const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(fn, timeout = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (fn()) return;
    await new Promise(r => setTimeout(r, 5));
  }
  throw new Error('等待条件超时');
}

function createPanelFixture(extraFiles = {}) {
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url: 'http://localhost',
  });
  const w = dom.window;
  const projectRoot = 'C:/work/kirakira-project';
  const files = {
    [projectRoot + '/src/demo.js']: Array.from({ length: 60 }, (_, i) => `const line${i + 1} = ${i + 1};`).join('\n'),
    ...extraFiles,
  };
  const state = {
    toasts: [],
    runs: [],
    aborts: [],
    continues: [],
    steers: [],
    queues: [],
    dequeues: [],
    answers: [],
    approves: [],
    compacts: [],
    rollbacks: [],
    turnRollbacks: [],
    confirmResult: true,
    rollbackConflictOnce: false,
    onEvent: null,
    onInvokeTool: null,
    toolResults: [],
  };

  w.App = {
    root: projectRoot,
    showAi() { w.document.getElementById('ai-panel').classList.remove('hidden'); },
    refreshAll() {},
    getPageContext() { return { id: 'project', name: '项目', projectContext: true }; },
    getTool() { return 'project'; },
    showTool() {},
    hideSideTool() {},
  };
  w.Viewer = { activeTab: null };
  w.MI = {
    toast(message, type) { state.toasts.push({ message, type }); },
    log() {},
    copyText: async () => true,
  };
  w.Settings = { open() {} };
  w.Modal = {
    stack: [],
    show(box) {
      this.stack.push(box);
      const mask = w.document.getElementById('modal-mask');
      mask.replaceChildren(box);
      mask.classList.remove('hidden');
    },
    hide() {
      const box = this.stack.pop();
      box?.onModalHide?.();
      const mask = w.document.getElementById('modal-mask');
      mask.replaceChildren();
      mask.classList.add('hidden');
    },
    async confirm() { return state.confirmResult; },
  };
  w.Shortcuts = { cancelCapture() {}, onChanged: () => () => {} };

  const policy = { permWrite: 'confirm', permRun: 'confirm', codexPermission: 'read-only', antigravityPermission: 'ask', allowPaths: [], denyCmds: [] };
  state.permissionUpdates = [];
  w.myIDE = {
    fs: {
      readFile: async p => {
        const key = String(p).replace(/\\/g, '/');
        if (Object.hasOwn(files, key)) return { content: files[key], encoding: 'utf8', textFormat: { encoding: 'utf8', bom: false } };
        return { error: 'ENOENT', errorCode: 'ENOENT' };
      },
      readDir: async () => [],
      listAll: async () => ({ files: Object.keys(files) }),
      writeFile: async () => ({ ok: true }),
      remove: async () => ({ ok: true }),
    },
    ai: {
      permissions: async () => ({ ok: true, root: projectRoot, config: { ...policy }, permissions: {} }),
      updatePermissions: async (_root, cfg) => {
        state.permissionUpdates.push({ ...cfg });
        Object.assign(policy, cfg);
        return { ok: true, root: projectRoot, config: { ...policy }, permissions: {} };
      },
      forgetPermission: async () => ({ ok: true, root: projectRoot, config: { ...policy }, permissions: {} }),
      clearSession: async () => ({ ok: true }),
      grantSession: async () => ({ ok: true }),
      onPermissionsChanged() {},
      onStopped() {},
      onChunk() {},
      onDone() {},
      chat: async () => { throw new Error('Standard 运行时可用时不应回退旧 ai.chat'); },
      finish: async () => ({ ok: true }),
      abort: async () => ({ ok: true }),
      standard: {
        run: async params => {
          state.runs.push(params);
          return { ok: true, sessionId: params.sessionId, runId: 'run_1', turnId: params.turnId || 'turn_1', status: 'running' };
        },
        continue: async (sessionId, extraRounds) => {
          state.continues.push({ sessionId, extraRounds });
          return { ok: true, sessionId, round: 30, maxRounds: 45, status: 'running' };
        },
        abort: async sessionId => {
          state.aborts.push(sessionId);
          return { ok: true, sessionId, aborted: true };
        },
        steer: async (sessionId, input) => {
          state.steers.push({ sessionId, input });
          return { ok: true, sessionId };
        },
        queue: async (sessionId, input) => {
          const item = { id: 'q_' + (state.queues.length + 1), text: input.text, createdAt: Date.now() };
          state.queues.push({ sessionId, input, item });
          return { ok: true, sessionId, item, queue: state.queues.map(x => x.item) };
        },
        dequeue: async (sessionId, itemId) => {
          state.dequeues.push({ sessionId, itemId });
          return { ok: true, sessionId, removed: true, queue: [] };
        },
        answer: async (sessionId, questionId, answer) => {
          state.answers.push({ sessionId, questionId, answer });
          return { ok: true, sessionId, questionId };
        },
        approve: async (sessionId, approvalId, decision) => {
          state.approves.push({ sessionId, approvalId, decision });
          return { ok: true, sessionId, approvalId, approved: !!decision?.approved };
        },
        compact: async (sessionId, opts) => {
          state.compacts.push({ sessionId, opts });
          return {
            ok: true,
            sessionId,
            compacted: true,
            beforeTokens: 24000,
            afterTokens: 4800,
            messages: [
              { role: 'user', content: '历史摘要：保留关键结论' },
              { role: 'assistant', content: '已了解，继续处理。' },
            ],
          };
        },
        modelMeta: async cfgOrModel => {
          const model = typeof cfgOrModel === 'string' ? cfgOrModel : (cfgOrModel?.model || '');
          const custom = typeof cfgOrModel === 'object' ? Number(cfgOrModel?.customContextWindow || 0) : 0;
          return {
            ok: true,
            model,
            protocol: cfgOrModel?.protocol === 'anthropic' ? 'anthropic' : 'openai',
            contextWindow: custom || (model.includes('claude') ? 200000 : 128000),
            supportsReasoning: /reasoner|r1|o3|claude-sonnet-4/i.test(model),
          };
        },
        models: async () => ({
          ok: true,
          protocol: 'openai',
          models: [
            { id: 'deepseek-reasoner', contextWindow: 128000, supportsReasoning: true },
            { id: 'gpt-4o', contextWindow: 128000, supportsReasoning: false },
          ],
        }),
        checkpoints: async () => ({
          ok: true,
          checkpoints: [{ turnId: 'turn_1', rolledBack: false, files: [{ relPath: 'src/demo.js' }] }],
        }),
        rollbackFile: async params => {
          state.rollbacks.push(params);
          if (state.rollbackConflictOnce && !params.force) {
            return { ok: false, conflict: true, relPath: params.relPath };
          }
          return { ok: true, relPath: params.relPath };
        },
        rollbackTurn: async params => {
          state.turnRollbacks.push(params);
          return { ok: true, turnId: params.turnId };
        },
        toolResult: async (invokeId, res) => {
          state.toolResults.push({ invokeId, res });
          return { ok: true };
        },
        onEvent: cb => { state.onEvent = cb; return () => { state.onEvent = null; }; },
        onInvokeTool: cb => { state.onInvokeTool = cb; return () => { state.onInvokeTool = null; }; },
      },
    },
  };

  const instrumented = panelSource.replace(
    '  return {aiAfterResult,',
    '  window.__testReplay = (list, preserve) => { msgs = list; replayMsgs(preserve); }; window.__testGetMsgs = () => msgs; window.__testOpenSession = openSession;\n  return {aiAfterResult,'
  );
  w.eval(instrumented);
  w.AiPanel.init();
  w.App.showAi();
  return { dom, w, state, projectRoot, close: () => dom.window.close() };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

(async () => {
  await test('1. @file#L10-L50 行区间引用解析与边界兜底', async () => {
    const f = createPanelFixture();
    try {
      const { parseAtFileRef, sliceFileLinesWithNumbers } = f.w.AiPanel;
      const plain = obj => (obj ? { ...obj } : obj);
      assert.deepEqual(plain(parseAtFileRef('@src/demo.js#L10-L50')), { relPath: 'src/demo.js', startLine: 10, endLine: 50 });
      assert.deepEqual(plain(parseAtFileRef('src/demo.js#L10-50')), { relPath: 'src/demo.js', startLine: 10, endLine: 50 });
      assert.deepEqual(plain(parseAtFileRef('@src/demo.js#L12')), { relPath: 'src/demo.js', startLine: 12, endLine: 12 });
      assert.deepEqual(plain(parseAtFileRef('@src/demo.js#l25-l15')), { relPath: 'src/demo.js', startLine: 15, endLine: 25 });
      assert.deepEqual(plain(parseAtFileRef('@src/demo.js#invalid')), { relPath: 'src/demo.js#invalid', startLine: null, endLine: null });
      assert.deepEqual(plain(parseAtFileRef('@src/demo.js#L0-L5')), { relPath: 'src/demo.js', startLine: null, endLine: null });

      const sample = 'a\nb\nc\nd\ne';
      const normal = sliceFileLinesWithNumbers(sample, 2, 4);
      assert.equal(normal.text, '2 | b\n3 | c\n4 | d');
      assert.equal(normal.clamped, false);

      const single = sliceFileLinesWithNumbers(sample, 3, 3);
      assert.equal(single.text, '3 | c');

      const clampedEnd = sliceFileLinesWithNumbers(sample, 4, 99);
      assert.equal(clampedEnd.text, '4 | d\n5 | e');
      assert.equal(clampedEnd.clamped, true);

      const outOfRange = sliceFileLinesWithNumbers(sample, 50, 60);
      assert.equal(outOfRange.clamped, true);
      assert.match(outOfRange.text, /超出文件总行数 5 行/);

      // 发送消息含 @src/demo.js#L10-L12 时自动按行区间附带进 attachments
      await f.w.AiPanel.setConfig({ baseUrl: 'https://api.example.com/v1', model: 'deepseek-reasoner' });
      f.w.document.getElementById('ai-input').value = '检查 @src/demo.js#L10-L12 的逻辑';
      f.w.document.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 1);
      const att = f.state.runs[0].attachments.find(a => a.path === 'src/demo.js#L10-L12');
      assert(att, '应注入行区间附件');
      assert.match(att.text, /10 \| const line10 = 10;/);
      assert.match(att.text, /12 \| const line12 = 12;/);
      assert(!att.text.includes('13 | const line13'), '不应超出结束行');
    } finally {
      f.close();
    }
  });

  await test('2. _dshTimeline 实时流、工具组、Diff 卡片回滚、目标进度、提问与审批以及回放渲染', async () => {
    const f = createPanelFixture();
    try {
      await f.w.AiPanel.setConfig({ baseUrl: 'https://api.example.com/v1', model: 'deepseek-reasoner' });
      await tick();
      // 推理模型应展示 #ai-dsh-options 与挡位下拉
      assert.equal(f.w.document.getElementById('ai-dsh-options').classList.contains('hidden'), false);
      const effortSel = f.w.document.getElementById('ai-dsh-reasoning');
      effortSel.value = 'high';
      effortSel.dispatchEvent(new f.w.Event('change'));
      await tick();
      assert.equal(f.w.AiPanel.getConfig().reasoningEffort, 'high');

      f.w.document.getElementById('ai-input').value = '帮我重构 src/demo.js';
      f.w.document.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 1);
      const sid = f.state.runs[0].sessionId;
      const tid = f.state.runs[0].turnId;

      f.state.onEvent({ type: 'run_start', sessionId: sid, runId: 'run_1', turnId: tid });
      f.state.onEvent({ type: 'thinking_delta', sessionId: sid, delta: '先分析目标文件结构' });
      f.state.onEvent({
        type: 'todo_update',
        sessionId: sid,
        todo: {
          goal: '重构 demo.js',
          items: [
            { id: 't1', title: '读取源码', status: 'completed' },
            { id: 't2', title: '修改实现', status: 'in_progress' },
          ],
        },
      });
      const goalBox = f.w.document.getElementById('ai-codex-goal');
      assert.equal(goalBox.hidden, false);
      assert.match(goalBox.textContent, /1\/2/);
      assert.match(goalBox.textContent, /重构 demo\.js/);
      assert.equal(goalBox.querySelectorAll('.ai-goal-todo-item').length, 2);

      // 工具调用 + 图片预览 + 编辑 Diff 卡片
      f.state.onEvent({ type: 'tool_start', sessionId: sid, callId: 'c1', name: 'read_image', args: { path: 'ui.png' } });
      f.state.onEvent({
        type: 'tool_end',
        sessionId: sid,
        callId: 'c1',
        name: 'read_image',
        ok: true,
        text: '已读取图片',
        media: { kind: 'image', relPath: 'ui.png', dataUrl: 'data:image/png;base64,AAAA' },
      });
      f.state.onEvent({ type: 'tool_start', sessionId: sid, callId: 'c2', name: 'replace_edit', args: { path: 'src/demo.js' } });
      f.state.onEvent({
        type: 'tool_end',
        sessionId: sid,
        callId: 'c2',
        name: 'replace_edit',
        ok: true,
        text: '已替换',
        durationMs: 42,
        edit: {
          path: f.projectRoot + '/src/demo.js',
          relPath: 'src/demo.js',
          beforeText: 'const a = 1;\n',
          afterText: 'const a = 2;\nconst b = 3;\n',
          additions: 2,
          deletions: 1,
          turnId: tid,
          checkpointed: true,
        },
      });

      // 提问卡片复用 makeCodexQuestionCard
      f.state.onEvent({
        type: 'question',
        sessionId: sid,
        questionId: 'q1',
        question: '确认保留兼容导出吗？',
        options: [{ label: '保留兼容' }, { label: '直接移除' }],
        allowCustom: true,
      });
      const qCard = f.w.document.querySelector('.ai-codex-question');
      assert(qCard, '应复用 .ai-codex-question 渲染提问卡');
      qCard.querySelector('input[type="radio"]').checked = true;
      qCard.querySelector('input[type="radio"]').dispatchEvent(new f.w.Event('change', { bubbles: true }));
      qCard.dispatchEvent(new f.w.Event('submit', { cancelable: true }));
      await until(() => f.state.answers.length === 1);
      assert.equal(f.state.answers[0].answer.selected, '保留兼容');

      // 审批确认条复用 .ai-confirm
      f.state.onEvent({
        type: 'approval_request',
        sessionId: sid,
        approvalId: 'apr1',
        kind: 'command',
        summary: '执行命令: npm test',
        detail: { command: 'npm test' },
        danger: false,
      });
      const aprCard = f.w.document.querySelector('.ai-confirm.ai-confirm-inline');
      assert(aprCard, '应复用 .ai-confirm 渲染审批卡');
      aprCard.querySelector('[data-apr="session"]').click();
      await until(() => f.state.approves.length === 1);
      assert.deepEqual({ ...f.state.approves[0].decision }, { approved: true, scope: 'session' });

      // Usage 真实窗口 + 缓存统计
      f.state.onEvent({
        type: 'usage',
        sessionId: sid,
        usage: { promptTokens: 20000, completionTokens: 1200, cachedTokens: 12000 },
        contextWindow: 128000,
      });

      // 正文输出与结束
      f.state.onEvent({ type: 'text_delta', sessionId: sid, delta: '重构已完成。' });
      f.state.onEvent({ type: 'run_end', sessionId: sid, turnId: tid, status: 'done', text: '重构已完成。' });
      await tick();

      const msgs = f.w.__testGetMsgs();
      const lastAssistant = msgs.at(-1);
      assert(Array.isArray(lastAssistant._dshTimeline), '应持久化 _dshTimeline');
      const kinds = lastAssistant._dshTimeline.map(p => p.kind);
      assert(kinds.includes('thought'), '应含 thought');
      assert(kinds.includes('tool'), '应含 tool');
      assert(kinds.includes('codexMedia'), '应含 codexMedia');
      assert(kinds.includes('edit'), '应含 edit');
      assert(kinds.includes('text'), '应含 text');

      // 回放渲染：切换会话或重载后所有节点（含 Diff 卡片）都必须完整复现
      const serialized = JSON.parse(JSON.stringify(msgs));
      f.w.__testReplay(serialized);
      assert(f.w.document.querySelector('.ai-dsh-thought'), '回放应渲染思考块');
      assert(f.w.document.querySelector('.ai-tool-group'), '回放应渲染工具组');
      assert(f.w.document.querySelector('.ai-tool-images img'), '回放应渲染图片');
      const editCard = f.w.document.querySelector('.ai-edit');
      assert(editCard, '回放应渲染 Diff 卡片');
      assert.match(editCard.textContent, /src\/demo\.js/);
      assert.match(editCard.textContent, /\+2/);

      // 点击「回滚此文件」，测试冲突时二次确认带 force:true 重试
      f.state.rollbackConflictOnce = true;
      editCard.querySelector('.e-undo').click();
      await until(() => f.state.rollbacks.length === 2);
      assert.equal(f.state.rollbacks[0].force, false);
      assert.equal(f.state.rollbacks[1].force, true);
      assert(editCard.classList.contains('undone'), '回滚成功后应标记已撤销');

      // 上下文气泡应展示真实窗口、缓存命中率与压缩上下文按钮
      f.w.document.getElementById('ai-context-details').click();
      const ctxPop = f.w.document.querySelector('.ai-ctx-pop');
      assert(ctxPop, '应打开上下文气泡');
      assert.match(ctxPop.textContent, /128\.0k/);
      assert.match(ctxPop.textContent, /缓存命中/);
      assert(ctxPop.querySelector('#cb-compact'), '上下文气泡应含压缩上下文按钮');
    } finally {
      f.close();
    }
  });

  await test('3. /规划 切换只读模式、统一紧凑权限浮层与跨模式双向同步以及 /压缩上下文', async () => {
    const f = createPanelFixture();
    try {
      await f.w.AiPanel.setConfig({ baseUrl: 'https://api.example.com/v1', model: 'gpt-4o' });
      assert.equal(f.w.AiPanel.getStandardMode(), 'agent');
      assert.equal(f.w.document.querySelector('#ai-perm .ai-perm-text').textContent, '按操作确认');

      const input = f.w.document.getElementById('ai-input');
      input.value = '/规划';
      input.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await tick();
      assert.equal(f.w.AiPanel.getStandardMode(), 'plan');
      assert.equal(f.w.document.querySelector('#ai-perm .ai-perm-text').textContent, '规划只读');
      assert.match(input.placeholder, /规划模式（只读）/);

      // 验证普通模式 .ai-perm-pop 彻底精简为唯一一排 3 档 .ai-seg，无旧细分权限面板
      f.w.document.getElementById('ai-perm').click();
      let permPop = f.w.document.querySelector('.ai-perm-pop');
      assert(permPop, '应打开权限气泡');
      assert(permPop.classList.contains('ai-perm-pop--compact'), '应使用 ai-perm-pop--compact 紧凑样式');
      assert.equal(permPop.querySelectorAll('.ai-seg').length, 1, '应仅保留 1 组 3 档 .ai-seg');
      const unifiedBtns = [...permPop.querySelectorAll('.ai-seg [data-set^="unifiedPermission:"]')];
      assert.deepEqual(unifiedBtns.map(b => b.textContent), ['按操作确认', '工作区自动', '完全权限']);
      assert.equal(permPop.querySelector('.ai-perm-local'), null, '不得再渲染 .ai-perm-local 折叠块');
      assert(!permPop.textContent.includes('细分权限'), '不得包含「细分权限」旧文案');
      assert(!permPop.textContent.includes('改文件'), '不得包含「改文件」旧面板');
      assert(!permPop.textContent.includes('执行命令'), '不得包含「执行命令」旧面板');
      assert.equal(permPop.querySelectorAll('select').length, 0, '严禁把权限气泡改为 <select>');
      assert.match(permPop.textContent, /规划只读/);

      // 切回执行模式
      permPop.querySelector('[data-standard-exit-plan]').click();
      await tick();
      assert.equal(f.w.AiPanel.getStandardMode(), 'agent');
      assert.equal(f.w.document.querySelector('#ai-perm .ai-perm-text').textContent, '按操作确认');

      // 点击统一 3 档「工作区自动」：一次同步 permWrite / permRun / codexPermission / antigravityPermission
      permPop = f.w.document.querySelector('.ai-perm-pop');
      permPop.querySelector('[data-set="unifiedPermission:auto"]').click();
      await until(() => f.w.document.querySelector('#ai-perm .ai-perm-text').textContent === '工作区自动');
      assert.equal(f.state.permissionUpdates.length, 1);
      assert.deepEqual(f.state.permissionUpdates[0], {
        permWrite: 'auto',
        permRun: 'auto',
        codexPermission: 'workspace-write',
        antigravityPermission: 'workspace-auto',
      });

      // 点击统一 3 档「完全权限」：同步所有 4 个权限字段
      permPop = f.w.document.querySelector('.ai-perm-pop');
      permPop.querySelector('[data-set="unifiedPermission:full"]').click();
      await until(() => f.w.document.querySelector('#ai-perm .ai-perm-text').textContent === '完全权限');
      assert.equal(f.state.permissionUpdates.length, 2);
      assert.deepEqual(f.state.permissionUpdates[1], {
        permWrite: 'full',
        permRun: 'full',
        codexPermission: 'danger-full-access',
        antigravityPermission: 'full-access',
      });

      // /压缩上下文 应触发 standard.compact 并更新会话消息
      input.value = '/压缩上下文';
      input.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await until(() => f.state.compacts.length === 1);
      await tick();
      assert.equal(f.w.__testGetMsgs().length, 2);
      assert(f.state.toasts.some(t => t.message.includes('已压缩上下文')));
    } finally {
      f.close();
    }
  });

  await test('4. 设置页新字段读写兼容 + MCP / Skills / 本地长期记忆联动', async () => {
    const dom = new JSDOM('<div id="modal-mask" class="hidden"></div>', {
      url: 'http://localhost',
      runScripts: 'outside-only',
    });
    const w = dom.window;
    let config = {
      engine: 'standard',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-fixture',
      model: 'deepseek-reasoner',
      protocol: 'auto',
      maxRounds: 30,
      reasoningEffort: 'medium',
    };
    const mcpServers = [
      { id: 'docs', name: 'Docs MCP', transport: 'http', url: 'http://127.0.0.1:9000/mcp', enabled: true },
    ];
    const externalMcpServers = [
      { id: 'agy-memory', name: 'Local Memory', transport: 'stdio', command: 'node', args: ['mem.js'], source: 'antigravity', readonly: true, enabled: true },
      { id: 'proj-github', name: 'GitHub', transport: 'http', url: 'https://mcp.github.invalid', source: 'project', readonly: true, enabled: true },
    ];
    let disabledExternalIds = [];
    let memories = [
      { id: 'mem_1', title: '代码风格', content: '使用简体中文注释' },
    ];
    const ops = [];

    w.App = { root: 'C:/work/kirakira-project' };
    w.MI = { toast(msg, type) { ops.push({ op: 'toast', msg, type }); } };
    w.Modal = {
      stack: [],
      show(box) { this.stack.push(box); w.document.getElementById('modal-mask').replaceChildren(box); },
      hide() { const box = this.stack.pop(); box?.onModalHide?.(); w.document.getElementById('modal-mask').replaceChildren(); },
    };
    w.Shortcuts = { cancelCapture() {}, onChanged: () => () => {} };
    const provider = { id: 'custom', name: '自定义', models: ['gpt-4o'], baseUrl: '' };
    w.AiPanel = {
      PROVIDERS: [provider],
      providerOf: () => provider,
      getConfig: () => ({ injectMyideRules: true, ...config }),
      setConfig: async patch => { config = { ...config, ...patch }; ops.push({ op: 'setConfig', patch }); return { ok: true }; },
      loadPerms: () => ({}),
    };
    w.myIDE = {
      fs: { pickFile: async () => '' },
      ai: {
        standard: {
          models: async () => ({ ok: true, models: [{ id: 'claude-sonnet-4-5' }, { id: 'deepseek-reasoner' }] }),
          modelMeta: async cfg => ({ ok: true, model: cfg.model, protocol: cfg.protocol === 'anthropic' ? 'anthropic' : 'openai', contextWindow: 200000, supportsReasoning: true }),
          mcp: {
            getConfig: async () => ({ ok: true, config: { servers: mcpServers.slice(), disabledExternalIds: disabledExternalIds.slice() } }),
            saveConfig: async cfg => {
              mcpServers.splice(0, mcpServers.length, ...(cfg.servers || []));
              disabledExternalIds = Array.isArray(cfg.disabledExternalIds) ? cfg.disabledExternalIds.slice() : [];
              ops.push({ op: 'mcpSave', cfg });
              return { ok: true, config: { servers: mcpServers.slice(), disabledExternalIds: disabledExternalIds.slice() } };
            },
            status: async () => ({
              ok: true,
              servers: [
                ...mcpServers.map(s => ({ ...s, status: 'connected', toolsCount: 3 })),
                ...externalMcpServers.map(s => ({
                  ...s,
                  enabled: !disabledExternalIds.includes(s.id),
                  status: disabledExternalIds.includes(s.id) ? 'disconnected' : 'connected',
                  toolsCount: disabledExternalIds.includes(s.id) ? 0 : 5,
                })),
              ],
            }),
            connect: async id => { ops.push({ op: 'mcpConnect', id }); return { ok: true }; },
            disconnect: async id => { ops.push({ op: 'mcpDisconnect', id }); return { ok: true }; },
          },
          skills: {
            list: async () => ({
              ok: true,
              skills: [
                { name: 'release-check', scope: 'project', source: 'project', description: '发布前检查流程', path: '.myide/skills/release-check/SKILL.md' },
                { name: 'agent-browser', scope: 'global', source: 'agents', description: '浏览器自动化技能', path: 'C:/Users/demo/.agents/skills/agent-browser/SKILL.md' },
                { name: 'plugin-dev', scope: 'global', source: 'antigravity', description: '插件开发指南', path: 'C:/Users/demo/.gemini/antigravity/builtin/skills/plugin/SKILL.md' },
              ],
              rules: {
                text: '规则',
                sources: [
                  { relPath: 'AGENTS.md', scope: 'project', source: 'project' },
                  { relPath: '~/.gemini/GEMINI.md', scope: 'global', source: 'antigravity' },
                ],
              },
            }),
          },
          memory: {
            list: async () => ({ ok: true, items: memories.slice() }),
            add: async (_root, item) => { const next = { id: 'mem_2', ...item }; memories.push(next); return { ok: true, item: next }; },
            remove: async (_root, id) => { memories = memories.filter(x => x.id !== id); return { ok: true }; },
          },
        },
      },
    };

    try {
      w.eval(settingsSource);
      w.Settings.open('ai');
      await until(() => w.document.querySelectorAll('[data-mcp-id]').length === 3);
      await until(() => w.document.getElementById('ai-std-skills-list').textContent.includes('release-check'));
      await until(() => w.document.querySelectorAll('[data-mem-id]').length === 1);

      // 校验外部同步 MCP 条目展示来源徽章，不显示「删除」，支持「停用 / 启用」切换并写入 disabledExternalIds
      const extRow = w.document.querySelector('[data-mcp-id="agy-memory"]');
      assert(extRow, '应渲染外部同步 MCP 条目');
      assert.match(extRow.textContent, /同步 · Antigravity/);
      assert.equal(extRow.querySelector('[data-mcp-op="delete"]'), null, '外部同步 MCP 不得显示删除按钮');
      const disableBtn = extRow.querySelector('[data-mcp-op="disable-external"]');
      assert(disableBtn, '外部同步 MCP 应显示停用按钮');
      disableBtn.click();
      await until(() => disabledExternalIds.includes('agy-memory'));
      await until(() => w.document.querySelector('[data-mcp-id="agy-memory"] [data-mcp-op="enable-external"]'));
      assert.equal(mcpServers.length, 1, '停用外部 MCP 不得误改本地 servers 列表');

      // 重新启用外部同步 MCP
      w.document.querySelector('[data-mcp-id="agy-memory"] [data-mcp-op="enable-external"]').click();
      await until(() => !disabledExternalIds.includes('agy-memory'));
      await until(() => w.document.querySelector('[data-mcp-id="agy-memory"] [data-mcp-op="disable-external"]'));

      // 项目 .mcp.json 来源徽章与本地删除按钮均正常
      const projRow = w.document.querySelector('[data-mcp-id="proj-github"]');
      assert.match(projRow.textContent, /项目 \.mcp\.json/);
      const localRow = w.document.querySelector('[data-mcp-id="docs"]');
      assert(localRow.querySelector('[data-mcp-op="delete"]'), '本地添加 MCP 保留删除按钮');

      // 校验 Skills 与规则来源徽章展示
      const skillsText = w.document.getElementById('ai-std-skills-list').textContent;
      assert.match(skillsText, /Antigravity/);
      assert.match(skillsText, /Agents/);
      assert.match(skillsText, /项目/);
      assert.match(skillsText, /~\/\.gemini\/GEMINI\.md/);

      // injectMyideRules 默认开启
      assert.equal(w.document.getElementById('ai-cfg-inject-rules').checked, true);

      // 拉取模型
      w.document.getElementById('ai-cfg-fetch-models').click();
      await until(() => w.document.querySelectorAll('#ai-model-list option').length === 2);

      // 设置页权限已精简为统一单档，无旧「文件写入 / 执行命令」拆分下拉
      assert.equal(w.document.getElementById('ai-cfg-permw'), null);
      assert.equal(w.document.getElementById('ai-cfg-permr'), null);
      const unifiedPermSel = w.document.getElementById('ai-cfg-perm-unified');
      assert(unifiedPermSel, '应提供统一访问权限档位选择');
      unifiedPermSel.value = 'auto';

      // 修改协议、最大轮次、自定义窗口并保存（不丢 reasoningEffort，并同步 4 个权限字段）
      w.document.getElementById('ai-cfg-standard-protocol').value = 'anthropic';
      w.document.getElementById('ai-cfg-standard-maxrounds').value = '45';
      w.document.getElementById('ai-cfg-standard-ctxwindow').value = '200000';
      w.document.getElementById('ai-cfg-inject-rules').checked = false;
      w.document.getElementById('ai-cfg-save').click();
      await tick();

      assert.equal(config.protocol, 'anthropic');
      assert.equal(config.maxRounds, 45);
      assert.equal(config.customContextWindow, 200000);
      assert.equal(config.injectMyideRules, false);
      assert.equal(config.reasoningEffort, 'medium');
      assert.equal(config.permWrite, 'auto');
      assert.equal(config.permRun, 'auto');
      assert.equal(config.codexPermission, 'workspace-write');
      assert.equal(config.antigravityPermission, 'workspace-auto');

      // 再次打开应尊重已显式关闭的 injectMyideRules: false
      w.Modal.hide();
      w.Settings.open('ai');
      assert.equal(w.document.getElementById('ai-cfg-inject-rules').checked, false);
      assert.equal(w.document.getElementById('ai-cfg-standard-protocol').value, 'anthropic');
      assert.equal(w.document.getElementById('ai-cfg-standard-maxrounds').value, '45');

      // 添加一条本地长期记忆
      w.document.getElementById('ai-std-mem-title').value = '测试约定';
      w.document.getElementById('ai-std-mem-content').value = '提交前执行 npm run test:ai';
      w.document.getElementById('ai-std-mem-add').click();
      await until(() => w.document.querySelectorAll('[data-mem-id]').length === 2);
      assert.equal(memories.length, 2);
    } finally {
      dom.window.close();
    }
  });

  console.log(`ai-standard-ui: ${passed} 通过 / 0 失败`);
})().catch(err => {
  console.error(err.stack || err);
  process.exitCode = 1;
});
