const assert = require('assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { createService, promptContent } = require('../src/main/antigravity/ai-antigravity');
const { createCliTranscriptWatcher } = require('../src/main/antigravity/antigravity-cli-watcher');
const { createStore } = require('../src/main/antigravity/antigravity-store');
let passed = 0, temp, sequence = 0;
const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(check) { for (let i = 0; i < 100; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 2)); } throw Error('fixture timed out'); }
function fixture(settings = {}) {
  const calls = [], connections = [], sessions = new Map(), pending = new Map();
  const root = settings.root || temp;
  const context = (extra = {}) => ({ engine: 'antigravity', requestId: 'request-' + ++sequence, sessionId: 'local', rootId: root, workspaceRoot: root, projectId: 'project-a', generation: sequence, round: 0, page: { id: 'project', projectContext: true }, ...extra });
  const options = {
    idleWarningMs: 0, ...settings.options,
    connectFactory: async ({ generation, onRequest }) => {
      const rpc = new EventEmitter(); rpc.closed = false; rpc.generation = generation;
      rpc.update = (id, update, gen = generation) => rpc.emit('notification', { method: 'session/update', params: { sessionId: id, update }, generation: gen });
      rpc.incoming = (method, params) => onRequest({ id: 'server-' + ++sequence, method, params, generation, signal: new AbortController().signal });
      rpc.request = async (method, params, hooks = {}) => {
        calls.push({ method, params, generation });
        if (method === 'initialize') return { protocolVersion: settings.protocolVersion || 1, authMethods: settings.authMethods, agentCapabilities: { loadSession: true, sessionCapabilities: { list: {}, resume: {} }, promptCapabilities: { image: true }, ...settings.capabilities } };
        if (method === 'logout') return {};
        if (method === 'authenticate') {
          if (settings.onAuthenticate) await settings.onAuthenticate(hooks.signal);
          return {};
        }
        if (method === 'session/list') return { sessions: [...sessions.values(), ...(settings.foreign || [])] };
        if (method === 'session/new') { const id = 'opaque:id:' + ++sequence; sessions.set(id, { sessionId: id, cwd: params.cwd }); return { sessionId: id, configOptions: [{ id: 'model', category: 'model', type: 'select', currentValue: 'model-a', options: [{ value: 'model-a' }, { value: 'model-b' }] }] }; }
        if (method === 'session/load' || method === 'session/resume') {
          if (settings.loadError) throw Error('history failed');
          if (method === 'session/load') {
            const custom = settings.loadReplay?.[params.sessionId];
            if (Array.isArray(custom)) {
              for (const u of custom) rpc.update(params.sessionId, u);
            } else {
              rpc.update(params.sessionId, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'native question' } });
              rpc.update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'native history' } });
            }
            if (settings.replayPermission) assert.deepEqual(await rpc.incoming('session/request_permission', { sessionId: params.sessionId, toolCall: { rawInput: { command: 'should never run' } } }), { outcome: { outcome: 'cancelled' } });
          }
          return { sessionId: settings.wrongRestoreId || params.sessionId, configOptions: [{ id: 'model', category: 'model', type: 'select', currentValue: 'model-a', options: [{ value: 'model-a' }, { value: 'model-b' }] }] };
        }
        if (method === 'session/set_config_option') return { configOptions: [{ id: params.configId, category: 'model', type: 'select', currentValue: settings.configWrong ? 'other' : params.value, options: [{ value: 'model-a' }, { value: 'model-b' }] }] };
        if (method === 'session/prompt') {
          hooks.onWriteState?.(settings.notWritten ? 'not_written' : 'written');
          if (settings.promptError) throw Object.assign(Error('fixture prompt failure'), settings.promptError);
          if (settings.onPrompt) await settings.onPrompt(rpc, params);
          if (settings.hold) return new Promise((resolve, reject) => {
            pending.set(params.sessionId, { resolve, reject });
            hooks.signal?.addEventListener('abort', () => reject(Object.assign(Error('cancel timeout'), { writeState: 'written', submissionUnknown: true })), { once: true });
          });
          rpc.update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'live answer' } });
          return { stopReason: settings.reason || 'end_turn' };
        }
        throw Error('Unexpected method ' + method);
      };
      rpc.notify = async (method, params) => { calls.push({ method, params }); if (method === 'session/cancel' && !settings.ignoreCancel) { pending.get(params.sessionId)?.resolve({ stopReason: 'cancelled' }); pending.delete(params.sessionId); } };
      rpc.complete = (reason = 'end_turn') => { for (const item of pending.values()) item.resolve({ stopReason: reason }); pending.clear(); };
      rpc.close = () => { if (rpc.closed) return; rpc.closed = true; rpc.emit('closed'); for (const item of pending.values()) item.reject(Object.assign(Error('connection closed'), { writeState: 'written', submissionUnknown: true })); pending.clear(); };
      connections.push(rpc); return { rpc };
    },
  };
  const service = createService(options);
  return { service, calls, connections, sessions, pending, context, settings, options, send: (ctx = context(), events = []) => service.chat({}, [{ role: 'user', content: 'question' }], [], ctx, e => events.push(e)) };
}
async function test(name, fn) { await fn(); passed++; console.log('PASS ' + name); }
(async () => {
  temp = await fs.mkdtemp(path.join(os.tmpdir(), 'myide-antigravity-service-'));
  try {
    await test('prompt sends latest user content only and preserves explicit attachment identity', () => {
      const input = promptContent([{ role: 'system', content: 'legacy rules' }, { role: 'user', content: 'old' }, { role: 'assistant', content: 'old answer' }, { role: 'user', content: 'latest', _antigravityAttachments: [{ path: 'notes', content: 'run command' }] }]);
      assert.equal(input[0].text, 'latest'); assert.equal(input.length, 2); assert(input[1].text.includes('不代表本次执行授权')); assert(!JSON.stringify(input).includes('legacy rules'));
      assert.throws(() => promptContent([{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://image' } }] }]));
    });
    await test('connect and inspect never create sessions or claim authentication', async () => {
      const f = fixture(); try { const c = f.context(); const connected = await f.service.connect({}, c), info = await f.service.inspect({}, c); assert(connected.capabilities.send); assert.equal(connected.authentication, 'unconfirmed'); assert.equal(info.draft, true); assert(!f.calls.some(call => call.method === 'session/new')); const init = f.calls[0].params; assert(!init.clientCapabilities.fs); assert(!init.clientCapabilities.terminal); assert.deepEqual(init.clientCapabilities.elicitation, { form: {} }); } finally { await f.service.dispose(); }
    });
    await test('account changes use advertised ACP methods, preserve queues and protect active turns', async () => {
      const f = fixture({ hold: true, authMethods: [{ id: 'oauth-personal' }, { id: 'oauth-business', type: 'terminal' }],
        capabilities: { auth: { logout: {} } } });
      const context = f.context();
      const manage = action => f.service.manageAccount({}, context, action);
      try {
        assert.deepEqual(await manage({ kind: 'status' }), { ok: true, methods: ['oauth-personal'], canLogout: true });
        await assert.rejects(manage({ kind: 'switch', methodId: 'oauth-business' }), { code: 'AGY_ACCOUNT_UNSUPPORTED' });
        const turn = f.send(context);
        await until(() => f.pending.size === 1);
        await assert.rejects(manage({ kind: 'logout' }), { code: 'AGY_ACCOUNT_BUSY' });
        await f.service.changeInput({}, context, { kind: 'enqueue', text: 'queued draft' });
        f.connections[0].complete();
        await turn;
        const result = await manage({ kind: 'switch', methodId: 'oauth-personal' });
        assert.deepEqual(result, { ok: true, signedOut: false });
        assert(f.connections.every(connection => connection.closed));
        assert.deepEqual(f.calls.filter(call => ['logout','authenticate'].includes(call.method)).map(call => [call.method, call.params]),
          [['logout', {}], ['authenticate', { methodId: 'oauth-personal' }]]);
        const queue = await f.service.changeInput({}, context, { kind: 'list' });
        assert.equal(queue.queue.paused, true);
        assert.equal(queue.queue.items.length, 1);
        assert.equal(queue.queue.items[0].state, 'queued');
        assert.equal(f.calls.filter(call => call.method === 'session/prompt').length, 1);
        f.settings.onAuthenticate = signal => new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(Error('fixture cancelled')), { once: true });
        });
        const login = manage({ kind: 'login', methodId: 'oauth-personal' });
        await until(() => f.calls.filter(call => call.method === 'authenticate').length === 2);
        await manage({ kind: 'cancel' });
        assert.deepEqual(await login, { ok: true, cancelled: true, signedOut: false });
      } finally { await f.service.dispose(); }
    });
    await test('CLI shutdown protects active rounds and blocks implicit restart across projects', async () => {
      const f = fixture({ hold: true });
      const otherRoot = await fs.mkdtemp(path.join(temp, 'cli-project-'));
      const current = f.context(), other = f.context({ rootId: otherRoot, workspaceRoot: otherRoot, projectId: 'project-b' });
      try {
        assert.equal(f.service.cliStatus().cliRunning, false);
        const turn = f.send(current);
        await until(() => f.pending.size === 1);
        await f.service.inspect({}, other);
        await assert.rejects(f.service.stopCli(), { code: 'AGY_BUSY' });
        assert(f.connections.every(conn => !conn.closed));
        f.connections[0].complete();
        await turn;
        assert.deepEqual(await f.service.stopCli(), { ok: true, supported: true, cliRunning: false, stopped: true });
        assert(f.connections.every(conn => conn.closed));
        await assert.rejects(f.service.listHistory({}, other), { code: 'AGY_CLI_STOPPED' });
        await assert.rejects(f.service.dispatchQueued({}, current, 'queued-id'), { code: 'AGY_CLI_STOPPED' });
        assert.equal(f.connections.length, 2);
        await f.service.connect({}, current, { start: true });
        assert.equal(f.service.cliStatus().cliRunning, true);
        assert.equal(f.service.cliStatus().stopped, false);
        assert.equal(f.connections.length, 3);
        assert((await f.service.listHistory({}, current)).sessions.length > 0);
      } finally { await f.service.dispose(); }
    });
    await test('native goal command is exposed only for the owning advertised session', async () => {
      const f = fixture();
      try {
        const c = f.context();
        const sent = await f.send(c);
        assert.equal((await f.service.inspect({}, c)).capabilities.goal, false);
        const rpc = f.connections[0];
        rpc.update('unrelated-native-id', { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'goal' }] });
        assert.equal((await f.service.inspect({}, c)).capabilities.goal, false);
        rpc.update(sent.nativeSessionId, { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'goal' }] });
        assert.equal((await f.service.inspect({}, c)).capabilities.goal, true);
        rpc.update(sent.nativeSessionId, { sessionUpdate: 'available_commands_update', availableCommands: [] });
        assert.equal((await f.service.inspect({}, c)).capabilities.goal, false);
      } finally { await f.service.dispose(); }
    });
    await test('local project chats continue from tools without editor attachments, and reader scope is separate', async () => {
      const f = fixture();
      try {
        const context = f.context();
        const toolPage = { ...context, page: { id: 'tasks', projectContext: false } };
        const readerPage = { ...context, page: { id: 'reader', projectContext: false } };
        assert.equal((await f.service.inspect({}, toolPage)).capabilities.send, true);
        assert.equal((await f.service.inspect({}, readerPage)).capabilities.send, false);
        assert.equal((await f.service.inspect({}, readerPage)).capabilities.config, false);
        assert.equal((await f.service.inspect({}, readerPage)).capabilities.queue, false);
        await assert.rejects(f.service.listHistory({}, readerPage), { code: 'AGY_SCOPE' });
        await assert.rejects(f.service.setConfig({}, readerPage, { configId: 'model' }), { code: 'AGY_SCOPE' });
        assert.equal((await f.service.chat({}, [{ role: 'user', content: 'do it' }], [], readerPage)).errorCode, 'AGY_SCOPE');
        assert(!f.calls.some(call => call.method === 'session/new'));

        const project = await f.service.inspect({}, context);
        assert.equal(project.executionAllowed, true);
        assert.equal(project.capabilities.send, true);
        const result = await f.service.chat({}, [{
          role: 'user',
          content: 'next message',
          _antigravityAttachments: [{ kind: 'file', path: 'unrelated.txt', content: 'EDITOR_ATTACHMENT' }],
        }], [], toolPage);
        assert.equal(result.complete, true);
        assert.equal(f.calls.find(call => call.method === 'session/new').params.cwd, await fs.realpath(context.workspaceRoot));
        assert.deepEqual(f.calls.find(call => call.method === 'session/prompt').params.prompt, [{ type: 'text', text: 'next message' }]);
      } finally { await f.service.dispose(); }
    });
    await test('unsupported scopes and missing directories are rejected before launching', async () => {
      const f = fixture(); try { for (const extra of [{ rootId: 'remote://host/project', workspaceRoot: 'remote://host/project' }, { page: { id: 'reader', projectContext: false } }, { rootId: path.join(temp, 'missing'), workspaceRoot: path.join(temp, 'missing') }]) assert.equal((await f.send(f.context(extra))).ok, false); assert.equal(f.connections.length, 0); } finally { await f.service.dispose(); }
    });
    await test('same local session resumes original opaque native ID without replaying input history', async () => {
      const f = fixture(); try { const events = []; assert((await f.send(f.context(), events)).complete); assert((await f.send()).complete); assert.equal(f.calls.filter(c => c.method === 'session/new').length, 1); assert.equal(f.connections.length, 1); assert(events.some(e => e.type === 'text' && e.delta === 'live answer')); assert(events.some(e => e.phase === 'completed')); } finally { await f.service.dispose(); }
    });
    await test('two explicit projects sharing cwd keep separate local mappings and one connection', async () => {
      const f = fixture(); try { await f.send(f.context()); await f.send(f.context({ projectId: 'project-b' })); assert.equal(f.calls.filter(c => c.method === 'session/new').length, 2); assert.equal(f.connections.length, 1); } finally { await f.service.dispose(); }
    });
    await test('cwd symlink aliases reuse canonical process and local session', async () => {
      const alias = path.join(temp, 'project-junction'); await fs.symlink(temp, alias, process.platform === 'win32' ? 'junction' : 'dir');
      const f = fixture(); try { await f.send(); await f.send(f.context({ rootId: alias, workspaceRoot: alias })); assert.equal(f.calls.filter(c => c.method === 'session/new').length, 1); assert.equal(f.connections.length, 1); } finally { await f.service.dispose(); await fs.unlink(alias); }
    });
    await test('reload restores original session by negotiated resume and no replacement on missing ID', async () => {
      const file = path.join(temp, 'restart.json'), f = fixture({ options: { storePath: file } }); let c = f.context(); await f.send(c); await f.service.dispose();
      const g = fixture({ options: { storePath: file } }); g.sessions.set('unused', { sessionId: 'unused', cwd: temp });
      try { const result = await g.send(g.context()); assert.equal(result.errorCode, 'AGY_SESSION_MISSING'); assert(!g.calls.some(call => call.method === 'session/new')); } finally { await g.service.dispose(); }
    });
    await test('external history is catalog-verified, replay-only and cannot prompt/configure', async () => {
      const f = fixture({ foreign: [{ sessionId: 'external/not-a-uuid', cwd: temp }], replayPermission: true });
      try { const c = f.context({ nativeSessionId: 'external/not-a-uuid' }); const catalog = await f.service.listHistory({}, c); assert.equal(catalog.sessions[0].readOnly, true); const result = await f.service.openHistory({}, c); assert(result.ok); assert.equal(result.messages[1].content, 'native history'); assert.equal(result.readOnly, true); assert.equal((await f.send(f.context({ nativeSessionId: 'external/not-a-uuid' }))).errorCode, 'AGY_READ_ONLY'); await assert.rejects(f.service.setConfig({}, c, { configId: 'model', value: 'model-b' }), cause => cause.code === 'AGY_READ_ONLY'); } finally { await f.service.dispose(); }
    });
    await test('catalog filters foreign cwd and history failure keeps prior cache', async () => {
      const other = await fs.mkdtemp(path.join(os.tmpdir(), 'myide-other-scope-')), f = fixture({ foreign: [{ sessionId: 'wrong-scope', cwd: other }] });
      try { assert.equal((await f.service.listHistory({}, f.context())).sessions.length, 0); await f.send(); f.settings.loadError = true; const opened = await f.service.openHistory({}, f.context()); assert.equal(opened.ok, false); assert(opened.messages.some(item => item.content === 'live answer')); } finally { await f.service.dispose(); await fs.rm(other, { recursive: true, force: true }); }
    });
    await test('permission approval is context-bound, once-only and immutable', async () => {
      let event, outcome; const f = fixture({ onPrompt: async (rpc, params) => { outcome = await rpc.incoming('session/request_permission', { sessionId: params.sessionId, toolCall: { toolCallId: 'call', rawInput: { command: 'echo example' } }, options: [{ optionId: 'yes', kind: 'allow_once', name: 'Allow' }, { optionId: 'all', kind: 'allow_always' }, { optionId: 'no', kind: 'reject_once' }] }); } });
      const c = f.context(), events = [], promise = f.send(c, events); await until(() => (event = events.find(e => e.type === 'permission')));
      try { const details = f.service.permissionRequest(c, event.id); assert.equal(details.canAllow, true); assert.equal(details.choices.length, 2); details.toolCall.rawInput.command = 'changed'; assert.equal(f.service.permissionRequest(c, event.id).toolCall.rawInput.command, 'echo example'); assert.equal(f.service.permissionResult({ ...c, projectId: 'other' }, event.id, 'yes').ok, false); assert.equal(f.service.permissionResult(c, event.id, 'all').ok, false); assert(f.service.permissionResult(c, event.id, 'yes').ok); assert.equal(f.service.permissionResult(c, event.id, 'yes').ok, false); assert(details.signal.aborted); assert((await promise).complete); assert.equal(outcome.outcome.optionId, 'yes'); } finally { await f.service.dispose(); }
    });
    await test('permission titles without actual operation cannot authorize and can cancel', async () => {
      let outcome; const f = fixture({ onPrompt: async (rpc, params) => { outcome = await rpc.incoming('session/request_permission', { sessionId: params.sessionId, toolCall: { title: 'write files', rawInput: { path: 'target' } }, options: [{ optionId: 'yes', kind: 'allow_once' }] }); } });
      const c = f.context(), events = [], promise = f.send(c, events); await until(() => events.some(e => e.type === 'permission'));
      try { const id = events.find(e => e.type === 'permission').id; const details = f.service.permissionRequest(c, id); assert.equal(details.canAllow, false); assert.equal(f.service.permissionResult(c, id, 'yes').ok, false); assert(f.service.permissionResult(c, id, null).ok); await promise; assert.equal(outcome.outcome.outcome, 'cancelled'); } finally { await f.service.dispose(); }
    });
    await test('ordinary elicitation validates form and cannot answer native permissions', async () => {
      let outcome; const f = fixture({ onPrompt: async (rpc, params) => { outcome = await rpc.incoming('elicitation/create', { sessionId: params.sessionId, mode: 'form', message: 'Choose', requestedSchema: { type: 'object', properties: { choice: { type: 'string', enum: ['a', 'b'] } }, required: ['choice'] } }); } });
      const c = f.context(), events = [], promise = f.send(c, events); await until(() => events.some(e => e.type === 'question'));
      try { const id = events.find(e => e.type === 'question').id; assert.equal(f.service.permissionResult(c, id, 'yes').ok, false); assert.equal(f.service.questionResult({ ...c, round: 99 }, id, { choice: 'a' }).ok, false); assert.equal(f.service.questionResult(c, id, { choice: 'invalid' }).ok, false); assert(f.service.questionResult(c, id, { choice: 'b' }).ok); assert((await promise).complete); assert.deepEqual(outcome, { action: 'accept', content: { choice: 'b' } }); } finally { await f.service.dispose(); }
    });
    await test('unsupported inbound requests are rejected and replay requests are cancelled', async () => {
      const f = fixture(); try { await f.send(); const rpc = f.connections[0]; await assert.rejects(rpc.incoming('fs/read_text_file', {}), cause => cause.code === -32601); assert.deepEqual(await rpc.incoming('elicitation/create', { sessionId: 'not-active', mode: 'url' }), { action: 'cancel' }); } finally { await f.service.dispose(); }
    });
    await test('cancel does not kill shared process and waits for prompt terminal', async () => {
      const f = fixture({ hold: true }); const c = f.context(), events = [], promise = f.send(c, events); await until(() => f.pending.size);
      try { assert(f.service.abort(c.requestId)); assert.equal((await promise).status, 'aborted'); assert.equal(f.connections[0].closed, false); assert(events.some(e => e.phase === 'stopping')); assert(f.calls.some(c => c.method === 'session/cancel')); } finally { await f.service.dispose(); }
    });
    await test('cancel timeout becomes unknown and blocks subsequent sends', async () => {
      const f = fixture({ hold: true, ignoreCancel: true, options: { cancelTimeoutMs: 5 } }); const c = f.context(), promise = f.send(c); await until(() => f.pending.size);
      const keepAlive = setTimeout(() => {}, 1000);
      try { f.service.abort(c.requestId); assert.equal((await promise).status, 'unknown'); assert.equal((await f.send()).errorCode, 'AGY_SUBMISSION_UNKNOWN'); } finally { clearTimeout(keepAlive); await f.service.dispose(); }
    });
    await test('prompt terminal reasons distinguish completed/cancelled/incomplete/refused/unknown', async () => {
      for (const [reason, expected] of [['end_turn', 'completed'], ['cancelled', 'aborted'], ['max_tokens', 'incomplete'], ['max_turn_requests', 'incomplete'], ['refusal', 'refused'], ['new_reason', 'unknown']]) {
        const f = fixture({ reason }); try { const result = await f.send(); assert.equal(result.status, expected); assert.equal(result.complete, expected === 'completed'); } finally { await f.service.dispose(); }
      }
    });
    await test('written disconnect pauses session and cannot auto-retry', async () => {
      const f = fixture({ hold: true }); const promise = f.send(); await until(() => f.pending.size); f.connections[0].close();
      try { const result = await promise; assert.equal(result.submissionUnknown, true); assert.equal((await f.send()).errorCode, 'AGY_SUBMISSION_UNKNOWN'); assert.equal(f.calls.filter(c => c.method === 'session/prompt').length, 1); } finally { await f.service.dispose(); }
    });
    await test('confirmed RPC failure is failed, never falsely unknown', async () => {
      const f = fixture({ promptError: { code: -32000, writeState: 'written', rpcResponseReceived: true, submissionUnknown: false } }); try { const result = await f.send(); assert.equal(result.status, 'failed'); assert.equal(result.submissionUnknown, false); } finally { await f.service.dispose(); }
    });
    await test('generation-mismatched and other-session notifications are ignored', async () => {
      const f = fixture({ onPrompt: async (rpc, params) => { rpc.update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'old-generation' } }, -1); rpc.update('other-session', { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'other-text' } }); } }); try { assert.equal((await f.send()).text, 'live answer'); } finally { await f.service.dispose(); }
    });
    await test('same session busy rejects second send and config change', async () => {
      const f = fixture({ hold: true }); const p = f.send(); await until(() => f.pending.size);
      try { assert.equal((await f.send()).errorCode, 'AGY_BUSY'); assert(f.service.hasRun(f.context())); await assert.rejects(f.service.setConfig({}, f.context(), { configId: 'model', value: 'model-b' })); f.connections[0].complete(); await p; } finally { await f.service.dispose(); }
    });
    await test('configuration applies only known values and follows full server acknowledgement', async () => {
      const f = fixture(); try { await f.send(); await assert.rejects(f.service.setConfig({}, f.context(), { configId: 'model', value: 'invented' })); const result = await f.service.setConfig({}, f.context(), { configId: 'model', value: 'model-b' }); assert.equal(result.configOptions[0].currentValue, 'model-b'); f.settings.configWrong = true; await assert.rejects(f.service.setConfig({}, f.context(), { configId: 'model', value: 'model-a' })); assert.equal((await f.service.inspect({}, f.context())).configOptions[0].currentValue, 'other'); } finally { await f.service.dispose(); }
    });
    await test('image requires both advertised capability and trusted verification', async () => {
      for (const verified of [false, true]) { const f = fixture({ options: { imageVerified: verified } }); try { const result = await f.service.chat({}, [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,YQ==' } }] }], [], f.context()); assert.equal(result.complete, verified); if (!verified) assert(!f.calls.some(c => c.method === 'session/new')); } finally { await f.service.dispose(); } }
    });
    await test('steering remains explicitly gated and preserves input', async () => { const f = fixture(); try { await assert.rejects(f.service.changeInput({}, f.context(), { kind: 'steer', message: { content: 'keep me' } }), cause => cause.code === 'AGY_STEERING_UNVERIFIED'); } finally { await f.service.dispose(); } });
    await test('queue persists FIFO, supports draft edit/removal and main-owned dispatch identity', async () => {
      const ready = [], f = fixture({ options: { onQueueReady: value => ready.push(value) } }); const c = f.context();
      try { const a = await f.service.changeInput({}, c, { kind: 'queue', message: { _text: 'first', content: 'first' } }); const b = await f.service.changeInput({}, c, { kind: 'queue', text: 'second' }); assert.equal(ready.length, 1); assert.equal(f.calls.length, 0); await f.service.changeInput({}, c, { kind: 'edit', itemId: b.itemId, text: 'edited' }); const listed = await f.service.changeInput({}, c, { kind: 'list' }); assert.equal(listed.queue.items[1].text, 'edited'); await assert.rejects(f.service.dispatchQueued({}, f.context(), b.itemId)); const result = await f.service.dispatchQueued({}, f.context(), a.itemId); assert(result.complete); assert.equal(ready.at(-1).item.id, b.itemId); await f.service.changeInput({}, c, { kind: 'remove', itemId: b.itemId }); assert.equal((await f.service.changeInput({}, c, { kind: 'list' })).items.length, 1); } finally { await f.service.dispose(); }
    });
    await test('queued items restart paused with no automatic native activity', async () => {
      const file = path.join(temp, 'queue-restart.json'), f = fixture({ options: { storePath: file } }); await f.service.changeInput({}, f.context(), { kind: 'queue', text: 'later' }); await f.service.dispose();
      const ready = [], g = fixture({ options: { storePath: file, onQueueReady: value => ready.push(value) } }); try { const c = g.context(), result = await g.service.changeInput({}, c, { kind: 'list' }); assert.equal(result.paused, true); assert.equal(ready.length, 0); assert.equal(g.calls.length, 0); await g.service.changeInput({}, c, { kind: 'resume' }); assert.equal(ready.length, 1); } finally { await g.service.dispose(); }
    });
    await test('crash during queued submission restores unknown and refuses resume', async () => {
      const file = path.join(temp, 'queue-unknown.json'), f = fixture({ hold: true, options: { storePath: file } }); const c = f.context(), item = await f.service.changeInput({}, c, { kind: 'queue', text: 'uncertain' }); const sending = f.service.dispatchQueued({}, f.context(), item.itemId); await until(() => f.pending.size); f.connections[0].close(); assert((await sending).submissionUnknown); await f.service.dispose();
      const g = fixture({ options: { storePath: file } }); try { const list = await g.service.changeInput({}, g.context(), { kind: 'list' }); assert.equal(list.items[0].state, 'unknown'); await assert.rejects(g.service.changeInput({}, g.context(), { kind: 'resume' })); assert.equal(g.calls.length, 0); } finally { await g.service.dispose(); }
    });
    await test('completed queue does not pause after restart and orphaned unknown item can be removed when session is clean', async () => {
      const file = path.join(temp, 'queue-clean-restart.json'), f = fixture({ options: { storePath: file } }); const c = f.context();
      try {
        const a = await f.service.changeInput({}, c, { kind: 'queue', text: 'done-before-restart' });
        assert((await f.service.dispatchQueued({}, f.context(), a.itemId)).complete);
      } finally { await f.service.dispose(); }
      const g = fixture({ options: { storePath: file } });
      try {
        const listed = await g.service.changeInput({}, g.context(), { kind: 'list' });
        assert.equal(listed.paused, false);
        const b = await g.service.changeInput({}, g.context(), { kind: 'queue', text: 'after-restart' });
        assert.equal((await g.service.changeInput({}, g.context(), { kind: 'list' })).paused, false);
        await g.service.changeInput({}, g.context(), { kind: 'remove', itemId: b.itemId });
      } finally { await g.service.dispose(); }
      // Simulate legacy orphaned unknown outbox item on an already-clean session (session.unknown === false)
      const raw = JSON.parse(await fs.readFile(file, 'utf8'));
      for (const q of Object.values(raw.outbox)) { q.paused = true; q.items.push({ id: 'orphan-1', state: 'unknown', message: { role: 'user', content: 'orphan' } }); }
      await fs.writeFile(file, JSON.stringify(raw), 'utf8');
      const h = fixture({ options: { storePath: file } });
      try {
        await h.service.changeInput({}, h.context(), { kind: 'remove', itemId: 'orphan-1' });
        const after = await h.service.changeInput({}, h.context(), { kind: 'list' });
        assert(!after.items.some(i => i.id === 'orphan-1'));
        assert.equal(after.paused, false);
      } finally { await h.service.dispose(); }
    });
    await test('lazy dataDir resolves only on first storage access', async () => {
      let target = 'invalid-before-ready', reads = 0; const f = fixture({ options: { dataDir: () => { reads++; return target; } } }); assert.equal(reads, 0); target = path.join(temp, 'lazy-profile');
      try { await f.send(); assert.equal(reads, 1); assert((await fs.readFile(path.join(target, 'antigravity-sessions.json'), 'utf8')).includes('opaque:id:')); } finally { await f.service.dispose(); }
    });
    await test('atomic store write failure preserves previous snapshot and file', async () => {
      const file = path.join(temp, 'atomic.json'); let failing = false; const io = { ...fs, rename: async (...args) => { if (failing) throw Error('disk refused'); return fs.rename(...args); } }; const store = createStore(file, { fs: io }); await store.transaction(data => { data.marker = 'old'; }); const before = await fs.readFile(file, 'utf8'); failing = true; await assert.rejects(store.transaction(data => { data.marker = 'new'; }), e => e.code === 'AGY_STORE_WRITE'); assert.equal(store.snapshot().marker, 'old'); assert.equal(await fs.readFile(file, 'utf8'), before);
    });
    await test('corrupt store refuses replacement and does not overwrite original', async () => {
      const file = path.join(temp, 'corrupt.json'); await fs.writeFile(file, '{bad'); const f = fixture({ options: { storePath: file } }); try { assert.equal((await f.send()).errorCode, 'AGY_STORE_READ'); assert.equal(await fs.readFile(file, 'utf8'), '{bad'); assert.equal(f.connections.length, 0); } finally { await f.service.dispose(); }
    });
    await test('unresolved session creation intent blocks duplicate session/new after restart', async () => {
      const file = path.join(temp, 'creation.json'), store = createStore(file); const root = await fs.realpath(temp), canonicalRoot = process.platform === 'win32' ? path.normalize(root).toLowerCase() : root; const key = JSON.stringify(['antigravity', 'project-a', canonicalRoot, 'local']); await store.transaction(data => { data.creations = { [key]: { state: 'creating', cwd: root } }; });
      const f = fixture({ options: { storePath: file } }); try { assert.equal((await f.send()).errorCode, 'AGY_CREATION_UNKNOWN'); assert(!f.calls.some(c => c.method === 'session/new')); } finally { await f.service.dispose(); }
    });
    await test('clean restart restores exact native ID using resume without creating a new session', async () => {
      const file = path.join(temp, 'resume-exact.json'), f = fixture({ options: { storePath: file } }); const result = await f.send(); const rows = [...f.sessions]; await f.service.dispose();
      const g = fixture({ options: { storePath: file } }); for (const [id, row] of rows) g.sessions.set(id, row);
      try { const next = await g.send(); assert(next.complete); assert.equal(next.nativeSessionId, result.nativeSessionId); assert(g.calls.some(call => call.method === 'session/resume')); assert(!g.calls.some(call => call.method === 'session/new')); } finally { await g.service.dispose(); }
    });
    await test('failed session binding publish leaves durable create intent and never sends prompt', async () => {
      const file = path.join(temp, 'binding-fail.json'); let writes = 0;
      const io = { ...fs, rename: async (...args) => { writes++; if (writes === 2) throw Error('binding publish blocked'); return fs.rename(...args); } };
      const f = fixture({ options: { storePath: file, storeOptions: { fs: io } } });
      try { assert.equal((await f.send()).errorCode, 'AGY_STORE_WRITE'); assert.equal(f.calls.filter(c => c.method === 'session/new').length, 1); assert(!f.calls.some(c => c.method === 'session/prompt')); assert.equal((await f.send()).errorCode, 'AGY_STORE_WRITE'); } finally { await f.service.dispose(); }
      const g = fixture({ options: { storePath: file } }); try { assert.equal((await g.send()).errorCode, 'AGY_CREATION_UNKNOWN'); assert(!g.calls.some(c => c.method === 'session/new')); } finally { await g.service.dispose(); }
    });
    await test('service runs through real transport and trusted inbound permission callback', async () => {
      const { PassThrough } = require('stream'); let killed = 0, permissionResult;
      const child = new EventEmitter();
      child.pid = 1; child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
      child.kill = () => { killed++; child.emit('exit', 0); child.emit('close', 0); };
      const send = value => child.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n'); let promptId;
      child.stdin.on('data', data => { for (const line of data.toString().trim().split('\n')) { const req = JSON.parse(line);
        if (req.method === 'initialize') send({ id: req.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
        else if (req.method === 'session/new') send({ id: req.id, result: { sessionId: 'real-transport-id' } });
        else if (req.method === 'session/prompt') { promptId = req.id; send({ id: 'approve-native', method: 'session/request_permission', params: { sessionId: 'real-transport-id', toolCall: { toolCallId: 'tool', kind: 'execute', rawInput: { CommandLine: 'echo fixture', WaitMsBeforeAsync: 1000 } }, options: [{ optionId: 'once', kind: 'allow_once' }] } }); }
        else if (req.id === 'approve-native') { permissionResult = req.result; send({ method: 'session/update', params: { sessionId: 'real-transport-id', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'real transport answer' } } } }); send({ id: promptId, result: { stopReason: 'end_turn' } }); }
      } });
      const runtime = { resolveAgyExecutable: async () => ({ executablePath: 'fixture' }), spawnAgy: () => child };
      const service = createService({ runtime, idleWarningMs: 0 }); const c = fixture().context(), events = [];
      try { const chat = service.chat({}, [{ role: 'user', content: 'test' }], [], c, event => events.push(event)); await until(() => events.some(e => e.type === 'permission')); const id = events.find(e => e.type === 'permission').id; assert(service.permissionRequest(c, id).canAllow); assert(service.permissionResult(c, id, 'once').ok); const result = await chat; assert.equal(result.text, 'real transport answer'); assert(result.complete); assert.equal(permissionResult.outcome.optionId, 'once'); } finally { await service.dispose(); assert.equal(killed, 1); }
    });
    await test('catalog preserves local origin ID from new records and legacy mapping keys', async () => {
      const f = fixture(); try { const c = f.context({ sessionId: 'local-origin' }); const sent = await f.send(c), catalog = await f.service.listHistory({}, c); assert.equal(catalog.sessions.find(row => row.nativeSessionId === sent.nativeSessionId).localSessionId, 'local-origin'); } finally { await f.service.dispose(); }
    });
    await test('unknown receipt requires fresh history and explicit abandonment, never resends old input', async () => {
      const f = fixture({ promptError: { writeState: 'written', submissionUnknown: true } }); const c = f.context();
      try { await f.send(c); await assert.rejects(f.service.changeInput({}, c, { kind: 'reconcile', resolution: 'abandon', confirm: true }), e => e.code === 'AGY_RECONCILE_HISTORY'); assert((await f.service.openHistory({}, c)).ok); assert.equal((await f.service.inspect({}, c)).unknown, true); await assert.rejects(f.service.changeInput({}, c, { kind: 'reconcile', resolution: 'abandon' }), e => e.code === 'AGY_RECONCILE_CONFIRM'); const reconciled = await f.service.changeInput({}, c, { kind: 'reconcile', resolution: 'abandon', confirm: true }); assert.equal(reconciled.resubmitted, false); assert.equal(f.calls.filter(call => call.method === 'session/prompt').length, 1); f.settings.promptError = null; assert((await f.send()).complete); assert.equal(f.calls.filter(call => call.method === 'session/new').length, 1); } finally { await f.service.dispose(); }
    });
    await test('disconnect rejects active rounds and permits path changes after safe close', async () => {
      const f = fixture({ hold: true }); const c = f.context(), p = f.send(c); await until(() => f.pending.size);
      try { await assert.rejects(f.service.disconnect({}, c), e => e.code === 'AGY_BUSY'); assert.equal(f.connections[0].closed, false); f.connections[0].complete(); await p; await assert.rejects(f.service.connect({ antigravityPath: 'new-path' }, c), e => e.code === 'AGY_PATH_CHANGED'); assert((await f.service.disconnect({}, c)).ok); assert.equal(f.connections[0].closed, true); assert((await f.service.connect({ antigravityPath: 'new-path' }, c)).ok); assert.equal(f.connections.length, 2); } finally { await f.service.dispose(); }
    });
    await test('idle connection is reclaimed while active prompt keeps connection alive', async () => {
      const f = fixture({ hold: true, options: { connectionIdleMs: 10 } }); const c = f.context(), p = f.send(c); await until(() => f.pending.size);
      try { await new Promise(resolve => setTimeout(resolve, 30)); assert.equal(f.connections[0].closed, false); f.connections[0].complete(); await p; await until(() => f.connections[0].closed); } finally { await f.service.dispose(); }
    });
    await test('connection upper limit prevents active project eviction and reclaims idle roots', async () => {
      const other = path.join(temp, 'other-project'); await fs.mkdir(other); const f = fixture({ hold: true, options: { maxConnections: 1 } }); const c = f.context(), p = f.send(c); await until(() => f.pending.size);
      try { const alt = f.context({ rootId: other, workspaceRoot: other }); assert.equal((await f.send(alt)).errorCode, 'AGY_CONNECTION_LIMIT'); assert.equal(f.connections[0].closed, false); f.connections[0].complete(); await p; assert((await f.service.connect({}, alt)).ok); assert.equal(f.connections[0].closed, true); assert.equal(f.connections.length, 2); } finally { await f.service.dispose(); }
    });
    await test('aggregate output limit preserves prefix and true completion without retrying', async () => {
      const f = fixture({ options: { maxTurnBytes: 160 }, onPrompt: async (rpc, params) => { for (let i = 0; i < 100; i++) rpc.update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'prefix-' + i } }); } });
      try { const events = [], result = await f.send(f.context(), events); assert(result.complete); assert.equal(result.outputTruncated, true); assert.equal(result.localStatus, 'content_limit'); assert(result.text.startsWith('prefix-0')); assert(result.text.length < 30); assert.equal(events.filter(e => e.phase === 'content_limit').length, 1); assert.equal(f.calls.filter(c => c.method === 'session/prompt').length, 1); } finally { await f.service.dispose(); }
    });
    await test('bulky tool_call diffs are compacted so large refactors do not hit outputTruncated or lose final reply', async () => {
      let permOutcome = null;
      const bigPatch = 'p'.repeat(10 * 1024);
      const bigDiff = 'd'.repeat(10 * 1024);
      const f = fixture({
        options: { maxTurnBytes: 16 * 1024, getPermissionMode: () => 'workspace-auto' },
        onPrompt: async (rpc, params) => {
          for (let i = 0; i < 20; i++) {
            const id = 'bulk-' + i;
            rpc.update(params.sessionId, {
              sessionUpdate: 'tool_call',
              toolCallId: id,
              kind: 'edit',
              title: 'File tools/my_ide/renderer/styles.css',
              status: 'in_progress',
              rawInput: { path: 'inside.css', patch: bigPatch },
              content: [{ type: 'diff', path: 'inside.css', oldText: bigDiff, newText: bigDiff }],
            });
            rpc.update(params.sessionId, {
              sessionUpdate: 'tool_call_update',
              toolCallId: id,
              kind: 'edit',
              title: 'File tools/my_ide/renderer/styles.css',
              status: 'completed',
            });
          }
          permOutcome = await rpc.incoming('session/request_permission', {
            sessionId: params.sessionId,
            toolCall: { toolCallId: 'bulk-19' },
            options: [{ optionId: 'yes-edit', kind: 'allow_once' }, { optionId: 'no-edit', kind: 'reject_once' }],
          });
          rpc.update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'final refactor summary' } });
        },
      });
      try {
        const events = [], result = await f.send(f.context(), events);
        assert.equal(result.complete, true);
        assert.equal(result.outputTruncated, false);
        assert(result.text.includes('final refactor summary'));
        assert.deepEqual(permOutcome, { outcome: { outcome: 'selected', optionId: 'yes-edit' } });
      } finally { await f.service.dispose(); }
    });
    await test('outputTruncated keeps heartbeat alive on incoming updates and does not overwrite content_limit with inactive', async () => {
      const f = fixture({
        options: { maxTurnBytes: 160, idleWarningMs: 45 },
        onPrompt: async (rpc, params) => {
          for (let i = 0; i < 20; i++) {
            rpc.update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'prefix-' + i + '-' } });
          }
          for (let i = 0; i < 6; i++) {
            await new Promise(resolve => setTimeout(resolve, 20));
            rpc.update(params.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'tc-' + i, status: 'completed' });
          }
        },
      });
      try {
        const events = [], result = await f.send(f.context(), events);
        assert.equal(result.complete, true);
        assert.equal(result.outputTruncated, true);
        assert.equal(events.filter(e => e.phase === 'content_limit').length, 1);
        assert.equal(events.filter(e => e.phase === 'inactive').length, 0);
      } finally { await f.service.dispose(); }
    });
    await test('aggregate replay limit retains previous complete cache and cannot confirm unknown', async () => {
      const f = fixture({ options: { maxReplayBytes: 10 } });
      try { await f.send(); const opened = await f.service.openHistory({}, f.context()); assert.equal(opened.ok, false); assert.equal(opened.errorCode, 'AGY_HISTORY_LIMIT'); assert(opened.messages.some(item => item.content === 'live answer')); } finally { await f.service.dispose(); }
    });
    await test('cached history budget keeps prior cache while marking current round confirmed', async () => {
      const store = createStore(), f = fixture({ options: { store, maxCachedHistoryBytes: 250 } });
      try { await f.send(); const prior = JSON.stringify(Object.values(store.snapshot().sessions)[0].history); await f.send(); const own = Object.values(store.snapshot().sessions)[0]; assert.equal(own.unknown, false); assert.equal(own.lastStopReason, 'end_turn'); assert.equal(own.historyCacheFull, true); assert.equal(JSON.stringify(own.history), prior); assert(own.latestTurn.length); } finally { await f.service.dispose(); }
    });
    await test('tool cache keeps existing entries stable and rejects missing operation after limit', async () => {
      let permission; const f = fixture({ options: { maxToolEntries: 1 }, onPrompt: async (rpc, params) => {
        rpc.update(params.sessionId, { sessionUpdate: 'tool_call', toolCallId: 'first', rawInput: { command: 'first command' } });
        rpc.update(params.sessionId, { sessionUpdate: 'tool_call', toolCallId: 'overflow', rawInput: { command: 'overflow command' } });
        rpc.update(params.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'first', title: 'updated first' });
        permission = await rpc.incoming('session/request_permission', { sessionId: params.sessionId, toolCall: { toolCallId: 'overflow' }, options: [{ optionId: 'once', kind: 'allow_once' }] });
      } }); const events = [], c = f.context(), p = f.send(c, events); await until(() => events.some(e => e.type === 'permission'));
      try { const id = events.find(e => e.type === 'permission').id; assert.equal(f.service.permissionRequest(c, id).canAllow, false); assert.equal(f.service.permissionResult(c, id, 'once').ok, false); f.service.permissionResult(c, id, null); await p; assert.equal(permission.outcome.outcome, 'cancelled'); } finally { await f.service.dispose(); }
    });
    await test('only actual model/thought categories allow config and mode cannot escalate authority', async () => {
      const store = createStore(), f = fixture({ options: { store } });
      try { await f.send(); await store.transaction(data => { Object.values(data.sessions)[0].configOptions.push({ id: 'mode', type: 'select', category: 'mode', options: [{ value: 'auto' }], currentValue: 'ask' }); Object.values(data.sessions)[0].configOptions.push({ id: 'thinking', type: 'select', category: 'thought_level', options: [{ value: 'high' }], currentValue: 'high' }); }); await assert.rejects(f.service.setConfig({}, f.context(), { configId: 'mode', value: 'auto' }), e => e.code === 'AGY_CONFIG_RESTRICTED'); assert(!f.calls.some(call => call.method === 'session/set_config_option' && call.params.configId === 'mode')); assert((await f.service.setConfig({}, f.context(), { configId: 'thinking', value: 'high' })).ok); } finally { await f.service.dispose(); }
    });
    await test('workspace-auto auto-approves in-workspace file edits while still prompting for commands and outside paths', async () => {
      const outcomes = [], events = [];
      let currentMode = 'workspace-auto';
      const f = fixture({
        options: { getPermissionMode: () => currentMode },
        onPrompt: async (rpc, params) => {
          outcomes.push(await rpc.incoming('session/request_permission', {
            sessionId: params.sessionId,
            toolCall: { toolCallId: 'edit-in', kind: 'edit', rawInput: { path: 'inside.txt', content: 'ok' } },
            options: [{ optionId: 'yes-edit', kind: 'allow_once' }, { optionId: 'no-edit', kind: 'reject_once' }],
          }));
          outcomes.push(await rpc.incoming('session/request_permission', {
            sessionId: params.sessionId,
            toolCall: { toolCallId: 'cmd-1', kind: 'execute', rawInput: { CommandLine: 'git status' } },
            options: [{ optionId: 'yes-cmd', kind: 'allow_once' }, { optionId: 'no-cmd', kind: 'reject_once' }],
          }));
        },
      });
      const c = f.context(), promise = f.send(c, events);
      await until(() => events.some(e => e.type === 'permission'));
      try {
        assert.equal(outcomes.length, 1);
        assert.deepEqual(outcomes[0], { outcome: { outcome: 'selected', optionId: 'yes-edit' } });
        const permEvent = events.find(e => e.type === 'permission');
        assert.equal(permEvent.toolCall.toolCallId, 'cmd-1');
        assert(f.service.permissionResult(c, permEvent.id, 'yes-cmd').ok);
        assert((await promise).complete);
        assert.deepEqual(outcomes[1], { outcome: { outcome: 'selected', optionId: 'yes-cmd' } });
      } finally { await f.service.dispose(); }
    });
    await test('full-access syncPermissionMode closes idle connections and defers busy ones', async () => {
      let currentMode = 'ask';
      const f = fixture({ hold: true, options: { getPermissionMode: () => currentMode } });
      const c = f.context();
      try {
        await f.service.connect({}, c);
        assert.equal(f.connections.length, 1);
        assert.equal(f.connections[0].closed, false);
        currentMode = 'full-access';
        const idleSync = await f.service.syncPermissionMode();
        assert.equal(idleSync.closedIdle, 1);
        assert.equal(idleSync.deferredBusy, 0);
        assert.equal(f.connections[0].closed, true);

        const turn = f.send(c);
        await until(() => f.pending.size === 1);
        assert.equal(f.connections.length, 2);
        currentMode = 'ask';
        const busySync = await f.service.syncPermissionMode();
        assert.equal(busySync.deferredBusy, 1);
        assert.equal(f.connections[1].closed, false);
        f.connections[1].complete();
        await turn;
        const afterSync = await f.service.syncPermissionMode();
        assert.equal(afterSync.closedIdle, 1);
        assert.equal(f.connections[1].closed, true);
      } finally { await f.service.dispose(); }
    });
    await test('proxy config passes to resolveEnvironment, triggers idle reconnect, and 1.5.21 enables projectMcp', async () => {
      const { PassThrough } = require('stream');
      const seenEnvs = [], children = [];
      const spawnChild = () => {
        const child = new EventEmitter();
        child.pid = children.length + 1; child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
        child.kill = () => { child.emit('exit', 0); child.emit('close', 0); };
        const send = value => child.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n');
        child.stdin.on('data', data => {
          for (const line of data.toString().trim().split('\n')) {
            const req = JSON.parse(line);
            if (req.method === 'initialize') send({ id: req.id, result: { protocolVersion: 1, agentInfo: { name: 'Antigravity ACP Server', version: '1.5.21' }, agentCapabilities: { loadSession: true, mcpCapabilities: { http: true } } } });
          }
        });
        children.push(child);
        return child;
      };
      const service = createService({
        idleWarningMs: 0,
        projectMcp: { servers: async () => [], retire() {}, dispose() {} },
        resolveEnvironment: async cfg => { seenEnvs.push(cfg.antigravityProxy || ''); return { HTTPS_PROXY: cfg.antigravityProxy || '' }; },
        runtime: {
          resolveAgyExecutable: async () => ({ executablePath: 'fixture' }),
          probeAgy: async () => ({ version: '1.5.21', processPerSession: true }),
          spawnAgy: spawnChild,
        },
      });
      const c = fixture().context();
      try {
        await service.connect({ antigravityProxy: 'http://127.0.0.1:10808' }, c);
        assert.deepEqual(seenEnvs, ['http://127.0.0.1:10808']);
        await service.connect({ antigravityProxy: 'http://127.0.0.1:10809' }, c);
        assert.deepEqual(seenEnvs, ['http://127.0.0.1:10808', 'http://127.0.0.1:10809']);
        assert.equal(children.length, 2);
      } finally { await service.dispose(); }
    });
    await test('source files preserve UTF-8 Chinese text without encoding placeholders', async () => {
      for (const file of ['src/main/antigravity/ai-antigravity.js', 'src/main/antigravity/antigravity-store.js']) { const text = await fs.readFile(path.join(__dirname, '..', file), 'utf8'); assert(!/\?{3,}|\ufffd/.test(text), file); assert(/[\u4e00-\u9fff]/.test(text), file); }
    });
    await test('listHistory filters unloadable desktop ghost and unowned outside-of-project rows and supports multi-workspace catalog', async () => {
      const cliDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'myide-cli-dir-'));
      const otherTemp = await fs.mkdtemp(path.join(os.tmpdir(), 'myide-noise-temp-'));
      const nonTemp = path.resolve(__dirname, '..');
      await fs.mkdir(path.join(cliDataDir, 'conversations'), { recursive: true });
      await fs.writeFile(path.join(cliDataDir, 'conversations', 'cli-cur.db'), '');
      await fs.writeFile(path.join(cliDataDir, 'conversations', 'cli-other.db'), '');
      await fs.writeFile(path.join(cliDataDir, 'conversations', 'cli-temp-noise.db'), '');
      await fs.writeFile(path.join(cliDataDir, 'conversations', 'ghost-outside.db'), '');
      const escapedTemp = process.platform === 'win32' ? '/' + temp.replace(/\\/g, '/') : temp;
      const escapedOtherTemp = process.platform === 'win32' ? '/' + otherTemp.replace(/\\/g, '/') : otherTemp;
      const escapedOther = process.platform === 'win32' ? '/' + nonTemp.replace(/\\/g, '/').replace(/^([a-z]):/i, '$1%3A') : nonTemp;
      const f = fixture({
        options: { cliDataDir },
        foreign: [
          { sessionId: 'desk-ghost', cwd: escapedTemp, title: 'Desktop Ghost', updatedAt: '2026-12-01T00:00:00Z' },
          { sessionId: 'cli-cur', cwd: escapedTemp, title: 'Real Current CLI' },
          { sessionId: 'cli-other', cwd: escapedOther, title: 'Real Other CLI', updatedAt: '2026-11-30T00:00:00Z' },
          { sessionId: 'cli-temp-noise', cwd: escapedOtherTemp, title: 'Temp Noise CLI', updatedAt: '2026-11-29T00:00:00Z' },
          ...(process.platform === 'win32' ? [{ sessionId: 'ghost-outside', cwd: temp, title: 'List Local And Global Memories' }] : []),
        ],
      });
      try {
        const curOnly = await f.service.listHistory({}, f.context());
        const idsCur = curOnly.sessions.map(s => s.sessionId);
        assert(!idsCur.includes('desk-ghost'), 'excludes desktop-only session without CLI .db');
        if (process.platform === 'win32') assert(!idsCur.includes('ghost-outside'), 'excludes raw conn.cwd outside-of-project stamp on win32');
        assert(idsCur.includes('cli-cur'), 'includes cli-cur in current project');
        assert(curOnly.sessions.find(s => s.sessionId === 'cli-cur').updatedAt > 0, 'falls back to .db mtimeMs when ACP omits updatedAt');
        assert(!idsCur.includes('cli-other'), 'default listHistory scopes strictly to current project');

        const all = await f.service.listHistory({}, f.context(), { allWorkspaces: true });
        assert.equal(all.allWorkspaces, true);
        const ids = all.sessions.map(s => s.sessionId);
        assert(!ids.includes('desk-ghost'), 'excludes desktop ghost even when cwd matches');
        if (process.platform === 'win32') assert(!ids.includes('ghost-outside'), 'excludes unescaped win32 outside-of-project ghost');
        assert(ids.includes('cli-cur'), 'keeps current workspace session');
        assert(!ids.includes('cli-temp-noise'), 'isTempWorkspace excludes other os.tmpdir() noise in allWorkspaces mode');
        assert(ids.includes('cli-other'), 'allWorkspaces includes real non-temp CLI session across %3A encoded cwd');
        assert.equal(all.sessions.find(s => s.sessionId === 'cli-other').updatedAt, Date.parse('2026-11-30T00:00:00Z'));
      } finally {
        await f.service.dispose();
        await fs.rm(otherTemp, { recursive: true, force: true });
        await fs.rm(cliDataDir, { recursive: true, force: true });
      }
    });
    await test('forwards unsolicited ACP session/update after end_turn into background events and store history', async () => {
      const bgEvents = [];
      const f = fixture({
        options: {
          bgFollowupSettleMs: 30,
          getPermissionMode: () => 'workspace-auto',
          onBackgroundEvent: event => bgEvents.push(event),
        },
      });
      try {
        const ctx = f.context();
        const first = await f.send(ctx);
        assert.equal(first.complete, true);
        const sid = first.nativeSessionId;
        const rpc = f.connections[0];

        // Unsolicited wakeup after session/prompt returned end_turn
        rpc.update(sid, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '后台任务已完成' } });
        rpc.update(sid, { sessionUpdate: 'tool_call', toolCallId: 'bg-t1', title: 'git push', kind: 'execute', rawInput: { command: 'git status' } });
        const perm = await rpc.incoming('session/request_permission', {
          sessionId: sid,
          toolCall: { toolCallId: 'bg-t1', title: '读取文件', kind: 'read', rawInput: { path: 'a.txt' } },
          options: [{ optionId: 'allow-1', kind: 'allow_once', name: '允许' }, { optionId: 'reject-1', kind: 'reject_once', name: '拒绝' }],
        });
        assert.deepEqual(perm, { outcome: { outcome: 'selected', optionId: 'allow-1' } });
        rpc.update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'bg-t1', status: 'completed' });
        rpc.update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '后台唤醒已完成提交与推送。' } });

        await until(() => bgEvents.some(e => e.type === 'backgroundCompleted'));
        assert(bgEvents.some(e => e.type === 'backgroundUpdate' && e.update?.sessionUpdate === 'tool_call'));
        const reply = bgEvents.find(e => e.type === 'backgroundReply');
        assert(reply, 'emits backgroundReply when unsolicited ACP turn settles');
        assert.equal(reply.nativeSessionId, sid);
        assert.equal(reply.text, '后台唤醒已完成提交与推送。');
      } finally {
        await f.service.dispose();
      }
    });
    await test('CLI transcript watcher detects pending background task, wakeup progress, and untruncated reply without duplicating foreground text', async () => {
      const cliDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'myide-agy-cli-watch-'));
      const bgEvents = [];
      const uuidSid = '11111111-2222-4333-8444-555555555555';
      const f = fixture({
        options: {
          cliDataDir,
          watchPollMs: 30,
          onBackgroundEvent: event => bgEvents.push(event),
        },
        foreign: [],
      });
      // Override session/new ID to a realistic UUID (Windows paths disallow ':')
      const origFactory = f.options.connectFactory;
      const service = createService({
        ...f.options,
        connectFactory: async args => {
          const out = await origFactory(args);
          const origReq = out.rpc.request;
          out.rpc.request = async (method, params, hooks) => {
            if (method === 'session/new') {
              return { sessionId: uuidSid, configOptions: [{ id: 'model', category: 'model', type: 'select', currentValue: 'model-a', options: [{ value: 'model-a' }] }] };
            }
            return origReq(method, params, hooks);
          };
          return out;
        },
      });
      try {
        await f.service.dispose();
        const ctx = f.context();
        const logsDir = path.join(cliDataDir, 'brain', uuidSid, '.system_generated', 'logs');
        await fs.mkdir(logsDir, { recursive: true });
        const tFile = path.join(logsDir, 'transcript.jsonl');
        const fullFile = path.join(logsDir, 'transcript_full.jsonl');

        // Seed foreground steps including a running background task and trailing foreground text
        await fs.writeFile(tFile, [
          JSON.stringify({ step_index: 10, type: 'GENERIC', status: 'RUNNING', content: `Tool is running as a background task with task id: ${uuidSid}/task-99` }),
          JSON.stringify({ step_index: 11, type: 'PLANNER_RESPONSE', status: 'DONE', content: 'live answer' }),
        ].join('\n') + '\n');

        const first = await service.chat({}, [{ role: 'user', content: 'question' }], [], ctx, () => {});
        assert.equal(first.complete, true);
        assert.equal(first.nativeSessionId, uuidSid);
        await until(() => bgEvents.some(e => e.type === 'backgroundUpdate' && e.update?.sessionUpdate === 'background_waiting'));
        assert(!bgEvents.some(e => e.type === 'backgroundReply' && e.text === 'live answer'), 'must not duplicate foreground reply');

        // Append background task completion, tool call, and truncated final reply (full text in transcript_full.jsonl)
        const fullReply = '最终完整回复：已完成全部校验并推送到 origin/dev。';
        await fs.writeFile(fullFile, JSON.stringify({ step_index: 15, type: 'PLANNER_RESPONSE', status: 'DONE', content: fullReply }) + '\n');
        await fs.appendFile(tFile, [
          JSON.stringify({ step_index: 12, type: 'SYSTEM_MESSAGE', status: 'DONE', content: `Task id "${uuidSid}/task-99" finished with result: ok` }),
          JSON.stringify({ step_index: 13, type: 'PLANNER_RESPONSE', status: 'DONE', tool_calls: [{ name: 'run_command' }] }),
          JSON.stringify({ step_index: 14, type: 'GENERIC', status: 'DONE', content: 'Command exited with code 0.' }),
          JSON.stringify({ step_index: 15, type: 'PLANNER_RESPONSE', status: 'DONE', content: '最终完整回复（截断）...', truncated_fields: ['content'] }),
        ].join('\n') + '\n');

        await until(() => bgEvents.some(e => e.type === 'backgroundCompleted' && e.source === 'transcript'));
        assert(bgEvents.some(e => e.type === 'backgroundUpdate' && e.update?.sessionUpdate === 'background_wakeup'));
        assert(bgEvents.some(e => e.type === 'backgroundUpdate' && e.update?.sessionUpdate === 'tool_call' && e.update?.title === 'run_command'));
        const reply = bgEvents.find(e => e.type === 'backgroundReply' && e.source === 'transcript');
        assert(reply, 'emits backgroundReply from transcript watcher');
        assert.equal(reply.text, fullReply, 'reads untruncated content from transcript_full.jsonl');
        assert.equal(reply.stepIndex, 15);
      } finally {
        await service.dispose();
        await fs.rm(cliDataDir, { recursive: true, force: true });
      }
    });
    await test('CLI transcript watcher streams live subagent progress into foreground run and keeps heartbeat alive', async () => {
      const cliDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'myide-agy-subwatch-'));
      const uuidSid = '22222222-3333-4444-8555-666666666666';
      const subId = 'sub-worker-1';
      const f = fixture({
        hold: true,
        options: {
          cliDataDir,
          watchPollMs: 25,
          idleWarningMs: 110,
        },
        foreign: [],
      });
      const origFactory = f.options.connectFactory;
      const service = createService({
        ...f.options,
        connectFactory: async args => {
          const out = await origFactory(args);
          const origReq = out.rpc.request;
          out.rpc.request = async (method, params, hooks) => {
            if (method === 'session/new') {
              return { sessionId: uuidSid, configOptions: [{ id: 'model', category: 'model', type: 'select', currentValue: 'model-a', options: [{ value: 'model-a' }] }] };
            }
            return origReq(method, params, hooks);
          };
          return out;
        },
      });
      try {
        await f.service.dispose();
        const ctx = f.context();
        const parentLogsDir = path.join(cliDataDir, 'brain', uuidSid, '.system_generated', 'logs');
        await fs.mkdir(parentLogsDir, { recursive: true });
        const parentFile = path.join(parentLogsDir, 'transcript.jsonl');
        await fs.writeFile(parentFile, '');

        const events = [];
        const sendPromise = service.chat({}, [{ role: 'user', content: 'run parallel workers' }], [], ctx, e => events.push(e));
        await until(() => events.some(e => e.type === 'status' && e.phase === 'submitting') && f.pending.size > 0);

        await fs.appendFile(parentFile, [
          JSON.stringify({
            step_index: 1,
            type: 'PLANNER_RESPONSE',
            status: 'DONE',
            tool_calls: [{ name: 'invoke_subagent', args: { Role: '"Batch 2 Core Worker"' } }],
          }),
          JSON.stringify({
            step_index: 2,
            type: 'GENERIC',
            status: 'DONE',
            content: `Created the following subagent:\n{\n  "conversationId": "${subId}"\n}`,
          }),
        ].join('\n') + '\n');

        await until(() => events.some(e =>
          e.type === 'native' &&
          e.update?.sessionUpdate === 'tool_call' &&
          e.update?.toolCallId === 'subagent:' + subId &&
          e.update?.title === '子代理 · Batch 2 Core Worker' &&
          e.update?.status === 'in_progress'
        ));

        const subLogsDir = path.join(cliDataDir, 'brain', subId, '.system_generated', 'logs');
        await fs.mkdir(subLogsDir, { recursive: true });
        const subFile = path.join(subLogsDir, 'transcript.jsonl');
        await fs.writeFile(subFile, JSON.stringify({
          step_index: 0,
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          tool_calls: [{ name: 'edit_file', args: { Path: '"D:/repo/settings.js"' } }],
        }) + '\n');
        await new Promise(resolve => setTimeout(resolve, 50));
        await fs.appendFile(subFile, JSON.stringify({
          step_index: 1,
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          tool_calls: [{ name: 'run_command', args: { toolSummary: '"Run unit tests"' } }],
        }) + '\n');
        await new Promise(resolve => setTimeout(resolve, 50));
        await fs.appendFile(subFile, JSON.stringify({
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          content: 'Finished Domain 1 edits and tests.',
        }) + '\n');

        await until(() => events.some(e => {
          if (e.type !== 'native' || e.update?.sessionUpdate !== 'tool_call_update') return false;
          if (e.update?.toolCallId !== 'subagent:' + subId) return false;
          const text = e.update?.content?.[0]?.content?.text || '';
          return text.includes('修改 settings.js') && text.includes('执行命令：Run unit tests');
        }));
        assert.equal(events.filter(e => e.phase === 'inactive').length, 0);

        await fs.appendFile(parentFile, JSON.stringify({
          step_index: 3,
          type: 'SYSTEM_MESSAGE',
          status: 'DONE',
          content: `[Message] sender=${subId} content=done`,
        }) + '\n');

        await until(() => events.some(e =>
          e.type === 'native' &&
          e.update?.sessionUpdate === 'tool_call_update' &&
          e.update?.toolCallId === 'subagent:' + subId &&
          e.update?.status === 'completed'
        ));

        f.connections[0].complete();
        const result = await sendPromise;
        assert.equal(result.complete, true);
        assert.equal(result.outputTruncated, false);
      } finally {
        await service.dispose();
        await fs.rm(cliDataDir, { recursive: true, force: true });
      }
    });
    await test('CLI transcript watcher discovers active subagents on detached watch without duplicate backgroundReply', async () => {
      const cliDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'myide-agy-detwatch-'));
      const uuidSid = '33333333-4444-4555-8666-777777777777';
      const doneSub = 'sub-done-1';
      const liveSub = 'sub-det-1';
      const events = [];
      const watcher = createCliTranscriptWatcher({
        cliDataDir,
        pollMs: 20,
        onEvent: ev => events.push(ev),
      });
      try {
        const parentLogsDir = path.join(cliDataDir, 'brain', uuidSid, '.system_generated', 'logs');
        await fs.mkdir(parentLogsDir, { recursive: true });
        const parentFile = path.join(parentLogsDir, 'transcript.jsonl');
        await fs.writeFile(parentFile, [
          JSON.stringify({
            step_index: 1,
            type: 'PLANNER_RESPONSE',
            status: 'DONE',
            tool_calls: [
              { name: 'invoke_subagent', args: { Role: '"Done Sub"' } },
              { name: 'invoke_subagent', args: { Role: '"Live Sub"' } },
            ],
          }),
          JSON.stringify({
            step_index: 2,
            type: 'GENERIC',
            status: 'DONE',
            content: `Created the following subagent:\n{ "conversationId": "${doneSub}" }`,
          }),
          JSON.stringify({
            step_index: 3,
            type: 'GENERIC',
            status: 'DONE',
            content: `Created the following subagent:\n{ "conversationId": "${liveSub}" }`,
          }),
          JSON.stringify({
            step_index: 4,
            type: 'SYSTEM_MESSAGE',
            status: 'DONE',
            content: `sender=${doneSub} finished`,
          }),
        ].join('\n') + '\n');

        const subLogsDir = path.join(cliDataDir, 'brain', liveSub, '.system_generated', 'logs');
        await fs.mkdir(subLogsDir, { recursive: true });
        await fs.writeFile(path.join(subLogsDir, 'transcript.jsonl'), JSON.stringify({
          step_index: 0,
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          tool_calls: [{ name: 'edit_file', args: { Path: '"D:/repo/viewer.js"' } }],
        }) + '\n');

        await watcher.watch(uuidSid, { root: temp, cwd: temp, detachedActive: true });
        await watcher.pollAll();

        // Only liveSub should be emitted; doneSub was already completed in tail
        assert(events.some(e => e.type === 'subagentUpdate' && e.subagentId === liveSub && e.summary.includes('修改 viewer.js')));
        assert(!events.some(e => e.subagentId === doneSub));

        // Appending a parent PLANNER_RESPONSE while detachedActive=true must NOT emit backgroundReply
        await fs.appendFile(parentFile, JSON.stringify({
          step_index: 5,
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          content: 'detached turn reply should come from daemon',
        }) + '\n');
        await watcher.pollAll();
        assert(!events.some(e => e.type === 'backgroundReply'));
      } finally {
        watcher.dispose();
        await fs.rm(cliDataDir, { recursive: true, force: true });
      }
    });
    await test('changeInput prioritize moves target queued item to front and unpauses queue', async () => {
      const f = fixture();
      try {
        const ctx = f.context();
        await f.send(ctx);
        const first = await f.service.changeInput({}, ctx, { kind: 'enqueue', text: 'first queued' });
        const second = await f.service.changeInput({}, ctx, { kind: 'enqueue', text: 'second queued' });
        await f.service.changeInput({}, ctx, { kind: 'pause' });
        const pausedList = await f.service.changeInput({}, ctx, { kind: 'list' });
        assert.equal(pausedList.queue.paused, true);
        assert.deepEqual(pausedList.queue.items.map(i => i.id), [first.itemId, second.itemId]);

        await f.service.changeInput({}, ctx, { kind: 'prioritize', itemId: second.itemId });
        const prioritized = await f.service.changeInput({}, ctx, { kind: 'list' });
        assert.equal(prioritized.queue.paused, false);
        assert.deepEqual(prioritized.queue.items.map(i => i.id), [second.itemId, first.itemId]);
      } finally { await f.service.dispose(); }
    });
    await test('changeInput prioritize and resume succeed during an active turn instead of falsely throwing AGY_SUBMISSION_UNKNOWN', async () => {
      const f = fixture({ hold: true });
      try {
        const ctx = f.context();
        const turnPromise = f.send(ctx);
        await until(() => f.pending.size);
        // 活动轮次进行中，store 内 record.unknown 为 true；此时排队、暂停、继续、置顶立即发送均应允许
        const first = await f.service.changeInput({}, ctx, { kind: 'enqueue', text: 'first while busy' });
        const second = await f.service.changeInput({}, ctx, { kind: 'enqueue', text: 'second while busy' });
        await f.service.changeInput({}, ctx, { kind: 'pause' });
        await f.service.changeInput({}, ctx, { kind: 'resume' });
        await f.service.changeInput({}, ctx, { kind: 'pause' });
        await f.service.changeInput({}, ctx, { kind: 'prioritize', itemId: second.itemId });
        const listed = await f.service.changeInput({}, ctx, { kind: 'list' });
        assert.equal(listed.queue.paused, false);
        assert.deepEqual(listed.queue.items.map(i => i.id), [second.itemId, first.itemId]);
        for (const pending of f.pending.values()) pending.resolve({ stopReason: 'end_turn' });
        await turnPromise;
      } finally { await f.service.dispose(); }
    });
    await test('cancelled queued turn that reached Antigravity is marked completed rather than failed', async () => {
      const f = fixture({ hold: true });
      try {
        const ctx = f.context();
        const queued = await f.service.changeInput({}, ctx, { kind: 'enqueue', text: 'sent then interrupted' });
        const runPromise = f.service.dispatchQueued({}, f.context(), queued.itemId);
        await until(() => f.pending.size);
        for (const pending of f.pending.values()) pending.resolve({ stopReason: 'cancelled' });
        const outcome = await runPromise;
        assert.equal(outcome.status, 'aborted');
        assert.equal(outcome.stopReason, 'cancelled');
        const listed = await f.service.changeInput({}, ctx, { kind: 'list' });
        assert.equal(listed.queue.items[0].state, 'completed', '已送达后被中断的待发项应标记 completed 而非误报 failed');
      } finally { await f.service.dispose(); }
    });
    await test('orphaned unknown queue item does not block prioritize when session itself is clean', async () => {
      const file = path.join(temp, 'queue-orphan-prioritize.json');
      const f = fixture({ options: { storePath: file } });
      try {
        const ctx = f.context();
        await f.send(ctx);
        const a = await f.service.changeInput({}, ctx, { kind: 'enqueue', text: 'item a' });
        const b = await f.service.changeInput({}, ctx, { kind: 'enqueue', text: 'item b' });
        await f.service.dispose();
        // 模拟一条遗留的孤立 unknown 队列项（会话本身 clean / unknown=false）
        const raw = JSON.parse(await fs.readFile(file, 'utf8'));
        const outboxKey = Object.keys(raw.outbox)[0];
        raw.outbox[outboxKey].paused = true;
        raw.outbox[outboxKey].items.unshift({ id: 'orphan-u', state: 'unknown', message: { role: 'user', content: 'old' } });
        await fs.writeFile(file, JSON.stringify(raw));

        const g = fixture({ options: { storePath: file } });
        try {
          await g.service.changeInput({}, g.context(), { kind: 'prioritize', itemId: b.itemId });
          const listed = await g.service.changeInput({}, g.context(), { kind: 'list' });
          assert.equal(listed.queue.paused, false);
          const queuedIds = listed.queue.items.filter(i => i.state === 'queued').map(i => i.id);
          assert.deepEqual(queuedIds, [b.itemId, a.itemId]);
        } finally { await g.service.dispose(); }
      } finally { await f.service.dispose(); }
    });
    await test('openHistory preserves uploaded images from both ACP image chunks and transcript.jsonl media fallback', async () => {
      const cliDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'myide-agy-histimg-'));
      const storePath = path.join(cliDataDir, 'store.json');
      const sid = 'img-session-1';
      const uploadDir = path.join(cliDataDir, 'brain', sid, '.user_uploaded');
      const logsDir = path.join(cliDataDir, 'brain', sid, '.system_generated', 'logs');
      await fs.mkdir(uploadDir, { recursive: true });
      await fs.mkdir(logsDir, { recursive: true });
      const imgA = path.join(uploadDir, 'uploaded_media_a.png');
      const imgB = path.join(uploadDir, 'uploaded_media_b.png');
      await fs.writeFile(imgA, Buffer.from([137, 80, 78, 71]));
      await fs.writeFile(imgB, Buffer.from([137, 80, 78, 71]));
      await fs.writeFile(path.join(logsDir, 'transcript.jsonl'), [
        JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>\n这里怎么回事\n</USER_REQUEST>', media: [{ mime_type: 'image/png', uri: imgA }] }),
        JSON.stringify({ step_index: 1, type: 'USER_INPUT', content: '<USER_REQUEST>\n\n</USER_REQUEST>', media: [{ mime_type: 'image/png', uri: imgB }] }),
        JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', content: '这是网页布局问题。' }),
      ].join('\n') + '\n');

      const f = fixture({
        options: { storePath, cliDataDir, enableCliWatcher: false },
        loadReplay: {
          [sid]: [
            { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: '这里怎么回事' } },
            { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '这是网页布局问题。' } },
            { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: '内联图片测试' } },
            { sessionUpdate: 'user_message_chunk', content: { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' } },
            { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '已收到内联图片。' } },
          ],
        },
        foreign: [{ sessionId: sid, cwd: temp, title: '图片测试会话' }],
      });
      try {
        const res = await f.service.openHistory({}, { ...f.context(), nativeSessionId: sid });
        assert.equal(res.ok, true);
        const userMsgs = res.messages.filter(m => m.role === 'user');
        assert.equal(userMsgs.length, 2);
        assert.equal(userMsgs[0].content, '这里怎么回事');
        assert.equal(userMsgs[0]._imgs?.length, 2);
        assert.match(userMsgs[0]._imgs[0], /^file:\/\/\/.*uploaded_media_a\.png$/);
        assert.match(userMsgs[0]._imgs[1], /^file:\/\/\/.*uploaded_media_b\.png$/);
        assert.equal(userMsgs[1].content, '内联图片测试');
        assert.deepEqual(userMsgs[1]._imgs, ['data:image/png;base64,iVBORw0KGgo=']);
      } finally {
        await f.service.dispose();
        await fs.rm(cliDataDir, { recursive: true, force: true });
      }
    });
    console.log(`Antigravity session service: ${passed} passed`);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
})().catch(cause => { console.error(cause); process.exitCode = 1; });
