'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const { createDaemonServer, compactUpdateForTurnBuffer } = require('../src/main/antigravity/antigravity-host-daemon');
const { createSharedHost, isRunning } = require('../src/main/antigravity/antigravity-shared-host');
const { createService } = require('../src/main/antigravity/ai-antigravity');

async function test(name, fn) {
  try {
    await fn();
    console.log('PASS', name);
  } catch (error) {
    console.error('FAIL', name);
    console.error(error?.stack || error);
    process.exitCode = 1;
  }
}

async function until(predicate, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await delay(25);
  }
  throw new Error('Timed out waiting for condition');
}

const fakeAcpScript = `
const { TextDecoder } = require('util');
let seq = 0;
const sessions = new Map();
const activePrompts = new Map();

function write(msg) {
  process.stdout.write(JSON.stringify(msg) + '\\n');
}

function defaultOptions(model = 'gemini-4-neon', reasoning = 'high') {
  return [
    { id: 'model', category: 'model', type: 'select', currentValue: model, options: [{ value: 'gemini-4-neon', name: 'Gemini 4 Neon' }, { value: 'gemini-pro', name: 'Gemini Pro' }] },
    { id: 'thought_level', category: 'thought_level', type: 'select', currentValue: reasoning, options: [{ value: 'high', name: 'High' }, { value: 'low', name: 'Low' }] },
  ];
}

function handle(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.method === 'initialize') {
    write({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { loadSession: true, sessionCapabilities: { list: {}, resume: {} } },
        agentInfo: { name: 'fake-agy', version: '1.5.21' },
        authMethods: [],
      },
    });
    return;
  }
  if (msg.method === 'session/new') {
    const id = 'fake-native-' + (++seq);
    const cwd = msg.params.cwd;
    const entry = { sessionId: id, cwd, model: 'gemini-4-neon', reasoning: 'high', updates: [] };
    sessions.set(id, entry);
    write({ jsonrpc: '2.0', id: msg.id, result: { sessionId: id, configOptions: defaultOptions() } });
    return;
  }
  if (msg.method === 'session/list') {
    const list = [...sessions.values()].map(s => ({
      sessionId: s.sessionId,
      cwd: process.platform === 'win32' ? '/' + s.cwd.replace(/\\\\/g, '/') : s.cwd,
      title: 'Fake Session',
      updatedAt: Date.now(),
    }));
    write({ jsonrpc: '2.0', id: msg.id, result: { sessions: list } });
    return;
  }
  if (msg.method === 'session/set_config_option') {
    const s = sessions.get(msg.params.sessionId);
    if (s) {
      if (msg.params.configId === 'model') s.model = msg.params.value;
      if (msg.params.configId === 'thought_level') s.reasoning = msg.params.value;
    }
    write({ jsonrpc: '2.0', id: msg.id, result: { configOptions: defaultOptions(s?.model, s?.reasoning) } });
    return;
  }
  if (msg.method === 'session/load' || msg.method === 'session/resume') {
    const s = sessions.get(msg.params.sessionId);
    if (!s) {
      write({ jsonrpc: '2.0', id: msg.id, error: { code: -32002, message: 'Session not found' } });
      return;
    }
    if (msg.method === 'session/load') {
      for (const u of s.updates) write({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: s.sessionId, update: u } });
    }
    write({ jsonrpc: '2.0', id: msg.id, result: { sessionId: s.sessionId, configOptions: defaultOptions(s.model, s.reasoning) } });
    return;
  }
  if (msg.method === 'session/cancel') {
    const ctrl = activePrompts.get(msg.params?.sessionId);
    if (ctrl) ctrl.cancel();
    return;
  }
  if (msg.method === 'session/prompt') {
    const sid = msg.params.sessionId;
    const s = sessions.get(sid);
    const text = (msg.params.prompt || []).map(b => b.text || '').join('');
    s.updates.push({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text } });
    let timer1, timer2, cancelled = false;
    const finish = (stopReason, replyText) => {
      clearTimeout(timer1);
      clearTimeout(timer2);
      activePrompts.delete(sid);
      if (replyText) {
        const msgUpd = { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: replyText } };
        s.updates.push(msgUpd);
        write({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: msgUpd } });
      }
      write({ jsonrpc: '2.0', id: msg.id, result: { stopReason } });
    };
    activePrompts.set(sid, { cancel: () => { if (!cancelled) { cancelled = true; finish('cancelled', 'cancelled partial'); } } });
    if (text.includes('SLOW_DETACH')) {
      write({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'working detached...' } } } });
      timer1 = setTimeout(() => {
        if (!cancelled) write({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'still running...' } } } });
      }, 150);
      timer2 = setTimeout(() => {
        if (!cancelled) finish('end_turn', 'slow background done');
      }, 500);
    } else {
      timer1 = setTimeout(() => {
        if (!cancelled) finish('end_turn', 'background done reply');
      }, 180);
    }
  }
}

const decoder = new TextDecoder('utf-8');
let acc = '';
process.stdin.on('data', chunk => {
  acc += decoder.decode(chunk, { stream: true });
  while (true) {
    const idx = acc.indexOf('\\n');
    if (idx < 0) break;
    const line = acc.slice(0, idx).trim();
    acc = acc.slice(idx + 1);
    if (line) handle(JSON.parse(line));
  }
});
`;

async function withEnv(fn) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'myide-agy-shared-'));
  const workspace = path.join(temp, 'workspace');
  const fakeBin = path.join(temp, 'fake-bin');
  const fakeScriptFile = path.join(fakeBin, 'fake-acp.js');
  const exePath = path.join(fakeBin, process.platform === 'win32' ? 'agy.exe' : 'agy');
  const stateDir = path.join(temp, 'host-state');
  const storePath = path.join(temp, 'antigravity-sessions.json');
  await fs.mkdir(workspace, { recursive: true });
  await fs.mkdir(fakeBin, { recursive: true });
  await fs.writeFile(fakeScriptFile, fakeAcpScript);
  await fs.writeFile(exePath, 'stub');

  const runtime = {
    resolveAgyExecutable: async () => ({ executablePath: exePath }),
    probeAgy: async () => ({ ok: true, version: '1.5.21', processPerSession: false }),
    buildAgyEnvironment: env => env,
  };
  const spawnedChildren = [];
  const spawnAgyImpl = () => {
    const child = spawn(process.execPath, [fakeScriptFile], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    spawnedChildren.push(child);
    return child;
  };
  try {
    await fn({ temp, workspace, exePath, stateDir, storePath, runtime, spawnAgyImpl, spawnedChildren });
  } finally {
    for (const c of spawnedChildren) { try { c.kill(); } catch {} }
    await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
}

(async () => {
  await test('real detached daemon spawns via sharedHost, rejects invalid token, and shuts down cleanly', async () => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'myide-agy-real-daemon-'));
    const stateDir = path.join(temp, 'daemon');
    let pid = null;
    try {
      const host = createSharedHost({ stateDirectory: stateDir });
      assert.equal(host.isRunningSync(), false);
      const state = await host.ensureStarted();
      pid = state.pid;
      assert.equal(Number.isInteger(pid), true);
      assert.equal(isRunning(pid), true);
      assert.equal(host.isRunningSync(), true);
      const st = await host.status();
      assert.equal(st.ok, true);
      assert.equal(st.running, true);

      // Invalid token must be rejected immediately.
      const authRes = await new Promise(resolve => {
        const s = net.createConnection({ host: '127.0.0.1', port: state.port });
        let buf = '';
        s.once('connect', () => s.write(JSON.stringify({ op: 'ping', token: 'wrong-token' }) + '\n'));
        s.on('data', d => { buf += d.toString(); });
        s.once('close', () => resolve(buf));
      });
      assert.match(authRes, /Unauthorized|AGY_HOST_AUTH/);

      const down = await host.shutdown();
      assert.equal(down.ok, true);
      await until(() => !isRunning(pid), 4000);
      assert.equal(host.isRunningSync(), false);
    } finally {
      if (pid && isRunning(pid)) { try { process.kill(pid); } catch {} }
      await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
    }
  });

  await test('closing MyIDE (dispose) keeps Antigravity CLI turn running and reconciles completed turn on reopen', async () => withEnv(async env => {
    const daemon = await createDaemonServer({ stateDir: env.stateDir, spawnAgyImpl: env.spawnAgyImpl });
    try {
      const sharedHost = createSharedHost({ stateDirectory: env.stateDir });
      const ctx = {
        sessionId: 'local-1',
        rootId: env.workspace,
        workspaceRoot: env.workspace,
        projectId: env.workspace,
        page: { id: 'project', projectContext: true, projectId: env.workspace },
      };

      const svc1 = createService({ storePath: env.storePath, runtime: env.runtime, sharedHost, connectionIdleMs: 0 });
      const events = [];
      const queued = await svc1.changeInput({ antigravityPath: env.exePath }, ctx, { kind: 'queue', text: 'FAST_DETACH please' });
      const chatPromise = svc1.dispatchQueued({ antigravityPath: env.exePath }, { ...ctx, requestId: 'req-1' }, queued.itemId, e => events.push(e));
      await until(() => events.some(e => e.type === 'status' && e.phase === 'submitting'));
      await until(async () => (await sharedHost.status()).activeTurnCount === 1);

      // Simulate closing MyIDE mid-turn after queued prompt has reached the daemon.
      await svc1.dispose();
      const chatResult = await chatPromise;
      assert.equal(chatResult.submissionUnknown, true);

      // Fake ACP child must STILL be alive in the detached daemon!
      assert.equal(env.spawnedChildren.length, 1);
      assert.equal(env.spawnedChildren[0].exitCode, null);

      // Wait for fake ACP child to complete the background turn.
      await until(async () => {
        const col = await sharedHost.collectTurn(env.workspace, 'fake-native-1', false);
        return Boolean(col.completed);
      });

      // Reopen a brand-new service instance (simulating MyIDE restart).
      const svc2 = createService({ storePath: env.storePath, runtime: env.runtime, sharedHost, connectionIdleMs: 0 });
      try {
        assert.equal(svc2.cliStatus().cliRunning, true);
        const hist = await svc2.openHistory({ antigravityPath: env.exePath }, ctx);
        assert.equal(hist.ok, true);
        assert.equal(hist.unknown, false);
        assert.equal(hist.messages.some(m => m.content === 'background done reply'), true);
        assert.equal(hist.configOptions.length, 2);

        // Detached completion must also reconcile the in-flight outbox item out of 'unknown' + unpause empty queue!
        const outboxAfter = await svc2.changeInput({ antigravityPath: env.exePath }, ctx, { kind: 'list' });
        assert.equal(outboxAfter.items[0].state, 'completed');
        assert.equal(outboxAfter.paused, false);

        const info = await svc2.inspect({ antigravityPath: env.exePath }, ctx);
        assert.equal(info.unknown, false);
        assert.equal(info.capabilities.send, true);
        assert.equal(info.configOptions[0].currentValue, 'gemini-4-neon');

        const stopRes = await svc2.stopCli();
        assert.equal(stopRes.stopped, true);
        assert.equal(stopRes.cliRunning, false);
      } finally {
        await svc2.dispose();
      }
    } finally {
      await daemon.close().catch(() => {});
    }
  }));

  await test('reopening mid-turn attaches live updates, blocks stopCli until done, and supports cancel-detached', async () => withEnv(async env => {
    const daemon = await createDaemonServer({ stateDir: env.stateDir, spawnAgyImpl: env.spawnAgyImpl });
    try {
      const sharedHost = createSharedHost({ stateDirectory: env.stateDir });
      const ctx = {
        sessionId: 'local-slow',
        rootId: env.workspace,
        workspaceRoot: env.workspace,
        projectId: env.workspace,
        page: { id: 'project', projectContext: true, projectId: env.workspace },
      };

      const svc1 = createService({ storePath: env.storePath, runtime: env.runtime, sharedHost, connectionIdleMs: 0 });
      const events1 = [];
      const p1 = svc1.chat({ antigravityPath: env.exePath }, [{ role: 'user', content: 'SLOW_DETACH run' }], [], { ...ctx, requestId: 'req-slow-1' }, e => events1.push(e));
      await until(() => events1.some(e => e.type === 'native'));
      await svc1.dispose();
      await p1;

      const bgEvents = [];
      const svc2 = createService({
        storePath: env.storePath,
        runtime: env.runtime,
        sharedHost,
        connectionIdleMs: 0,
        onBackgroundEvent: ev => bgEvents.push(ev),
      });
      try {
        const hist = await svc2.openHistory({ antigravityPath: env.exePath }, ctx);
        assert.equal(hist.ok, true);
        assert.equal(hist.backgroundRunning, true);
        assert.equal(hist.unknown, false);
        assert.equal(hist.messages.some(m => m.role === 'user' && m.content.includes('SLOW_DETACH run')), true);
        assert.ok(hist.backgroundUpdates.length >= 1);

        const info = await svc2.inspect({ antigravityPath: env.exePath }, ctx);
        assert.equal(info.backgroundRunning, true);
        assert.equal(info.capabilities.send, false);

        const listRunning = await svc2.listHistory({ antigravityPath: env.exePath }, ctx);
        assert.equal(listRunning.sessions.find(s => s.nativeSessionId === info.nativeSessionId)?.running, true);

        await assert.rejects(svc2.stopCli(), { code: 'AGY_BUSY' });

        await until(() => bgEvents.some(e => e.type === 'detachedCompleted'), 6000);
        const infoAfter = await svc2.inspect({ antigravityPath: env.exePath }, ctx);
        assert.equal(infoAfter.unknown, false);
        assert.equal(infoAfter.capabilities.send, true);

        const listAfter = await svc2.listHistory({ antigravityPath: env.exePath }, ctx);
        assert.equal(listAfter.sessions.find(s => s.nativeSessionId === info.nativeSessionId)?.running, false);

        // Start a second slow turn, dispose/detach, then cancel-detached
        const svc2b = svc2;
        const p2 = svc2b.chat({ antigravityPath: env.exePath }, [{ role: 'user', content: 'SLOW_DETACH second' }], [], { ...ctx, requestId: 'req-slow-2' }, () => {});
        await until(() => env.spawnedChildren.length === 1);
        await until(async () => {
          const st = await sharedHost.status();
          return st.activeTurnCount === 1;
        });
        assert.equal(svc2b.detach('req-slow-2'), true);
        const cancelRes = await svc2b.changeInput({ antigravityPath: env.exePath }, ctx, { kind: 'cancel-detached' });
        assert.equal(cancelRes.ok, true);
        assert.equal(cancelRes.sent, true);
        const r2 = await p2;
        assert.equal(r2.aborted, true);

        await svc2.stopCli();
      } finally {
        await svc2.dispose();
      }
    } finally {
      await daemon.close().catch(() => {});
    }
  }));

  await test('matches Windows projectId drive-letter casing and hydrates draft configOptions', async () => withEnv(async env => {
    const daemon = await createDaemonServer({ stateDir: env.stateDir, spawnAgyImpl: env.spawnAgyImpl });
    try {
      const sharedHost = createSharedHost({ stateDirectory: env.stateDir });
      const upperProject = process.platform === 'win32'
        ? env.workspace.replace(/^([a-z]):/, (_, d) => d.toUpperCase() + ':')
        : env.workspace;
      const lowerProject = process.platform === 'win32'
        ? env.workspace.replace(/^([a-z]):/, (_, d) => d.toLowerCase() + ':')
        : env.workspace;

      const svc = createService({ storePath: env.storePath, runtime: env.runtime, sharedHost, connectionIdleMs: 0 });
      try {
        const res = await svc.chat({ antigravityPath: env.exePath }, [{ role: 'user', content: 'hello once' }], [], {
          sessionId: 'sess-casing',
          rootId: env.workspace,
          workspaceRoot: env.workspace,
          projectId: upperProject,
          requestId: 'req-case-1',
          page: { id: 'project', projectContext: true, projectId: upperProject },
        });
        assert.equal(res.complete, true);

        // Inspect existing session using opposite drive-letter casing in projectId
        const inspected = await svc.inspect({ antigravityPath: env.exePath }, {
          sessionId: 'sess-casing',
          rootId: env.workspace,
          workspaceRoot: env.workspace,
          projectId: lowerProject,
          page: { id: 'project', projectContext: true, projectId: lowerProject },
        });
        assert.equal(inspected.draft, undefined);
        assert.equal(inspected.sessionId, res.nativeSessionId);
        assert.equal(inspected.configOptions[0].currentValue, 'gemini-4-neon');

        // Draft session immediately receives cached configOptions without creating a native session
        const draftCtx = {
          sessionId: 'sess-brand-new-draft',
          rootId: env.workspace,
          workspaceRoot: env.workspace,
          projectId: lowerProject,
          page: { id: 'project', projectContext: true, projectId: lowerProject },
        };
        const draftInfo = await svc.inspect({ antigravityPath: env.exePath }, draftCtx);
        assert.equal(draftInfo.draft, true);
        assert.equal(draftInfo.configOptions.length, 2);
        assert.equal(draftInfo.configOptions[0].currentValue, 'gemini-4-neon');

        // User changes model BEFORE first send -> persists on draft & applies on session/new
        const changed = await svc.setConfig({ antigravityPath: env.exePath }, draftCtx, { configId: 'model', value: 'gemini-pro' });
        assert.equal(changed.ok, true);
        assert.equal(changed.configOptions[0].currentValue, 'gemini-pro');

        const sent = await svc.chat({ antigravityPath: env.exePath }, [{ role: 'user', content: 'first msg on draft' }], [], {
          ...draftCtx,
          requestId: 'req-draft-1',
        });
        assert.equal(sent.complete, true);
        const afterSend = await svc.inspect({ antigravityPath: env.exePath }, draftCtx);
        assert.equal(afterSend.configOptions[0].currentValue, 'gemini-pro');

        await svc.stopCli();
      } finally {
        await svc.dispose();
      }
    } finally {
      await daemon.close().catch(() => {});
    }
  }));

  await test('skips non-message replay updates (tool_call / agent_thought_chunk) when computing replay budget', async () => withEnv(async env => {
    const hugeUpdates = [];
    for (let i = 0; i < 20; i++) {
      hugeUpdates.push({ sessionUpdate: 'tool_call', toolCallId: 'tc-' + i, rawInput: { output: 'x'.repeat(2048) } });
      hugeUpdates.push({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 't'.repeat(2048) } });
    }
    hugeUpdates.push({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'hi' } });
    hugeUpdates.push({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } });

    const connectFactory = async ({ cwd }) => {
      const { EventEmitter } = require('node:events');
      const rpc = new EventEmitter();
      rpc.closed = false;
      rpc.pending = new Map();
      rpc.inbound = new Map();
      rpc.close = () => { rpc.closed = true; };
      rpc.request = async (method, params) => {
        if (method === 'initialize') return { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } }, agentInfo: { name: 'stub', version: '1.5.21' }, authMethods: [] };
        if (method === 'session/new') return { sessionId: 's-big-1', configOptions: [] };
        if (method === 'session/list') return { sessions: [{ sessionId: 's-big-1', cwd: process.platform === 'win32' ? '/' + cwd.replace(/\\/g, '/') : cwd }] };
        if (method === 'session/load') {
          for (const u of hugeUpdates) rpc.emit('notification', { method: 'session/update', params: { sessionId: params.sessionId, update: u } });
          return { sessionId: params.sessionId, configOptions: [] };
        }
        if (method === 'session/prompt') return { stopReason: 'end_turn' };
        return {};
      };
      rpc.notify = async () => {};
      return { rpc };
    };

    const svc = createService({ storePath: env.storePath, maxReplayBytes: 512, connectFactory, connectionIdleMs: 0 });
    try {
      const ctx = {
        sessionId: 'local-big',
        rootId: env.workspace,
        workspaceRoot: env.workspace,
        projectId: env.workspace,
        page: { id: 'project', projectContext: true, projectId: env.workspace },
      };
      await svc.chat({}, [{ role: 'user', content: 'seed' }], [], { ...ctx, requestId: 'req-seed-1' });
      const opened = await svc.openHistory({}, ctx);
      assert.equal(opened.ok, true);
      assert.deepEqual(opened.messages, [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'ok' }]);
    } finally {
      await svc.dispose();
    }
  }));

  await test('compactUpdateForTurnBuffer bounds oversized tool_call payloads while leaving agent_message_chunk untouched', async () => {
    const bigRaw = 'r'.repeat(8192);
    const compactedTool = compactUpdateForTurnBuffer({
      sessionUpdate: 'tool_call',
      toolCallId: 'call-99',
      title: 'File tools/my_ide/renderer/styles.css',
      kind: 'edit',
      status: 'in_progress',
      rawInput: { path: 'styles.css', patch: bigRaw },
      rawOutput: bigRaw,
      content: [
        { type: 'diff', path: 'styles.css', oldText: bigRaw, newText: bigRaw },
        { type: 'text', text: bigRaw },
      ],
    });
    assert.equal(compactedTool.toolCallId, 'call-99');
    assert.equal(compactedTool.title, 'File tools/my_ide/renderer/styles.css');
    assert.equal(compactedTool.kind, 'edit');
    assert.equal(compactedTool.status, 'in_progress');
    assert.equal(compactedTool.rawInput._truncated, true);
    assert(compactedTool.rawInput.bytes > 4096);
    assert.equal(compactedTool.rawOutput.length, 2049);
    assert(compactedTool.rawOutput.endsWith('…'));
    assert.deepEqual(compactedTool.content[0], { type: 'diff', path: 'styles.css', truncated: true });
    assert.equal(compactedTool.content[1].truncated, true);
    assert.equal(compactedTool.content[1].text.length, 2049);

    const msg = { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: bigRaw } };
    assert.equal(compactUpdateForTurnBuffer(msg), msg);
  });

  await test('cancel-detached reports alreadyFinished and inspect clears stale backgroundRunning once daemon completes', async () => withEnv(async env => {
    const daemon = await createDaemonServer({ stateDir: env.stateDir, spawnAgyImpl: env.spawnAgyImpl });
    try {
      const sharedHost = createSharedHost({ stateDirectory: env.stateDir });
      const ctx = {
        sessionId: 'local-stale-prune',
        rootId: env.workspace,
        workspaceRoot: env.workspace,
        projectId: env.workspace,
        page: { id: 'project', projectContext: true, projectId: env.workspace },
      };

      const svc1 = createService({ storePath: env.storePath, runtime: env.runtime, sharedHost, connectionIdleMs: 0 });
      const events1 = [];
      const p1 = svc1.chat({ antigravityPath: env.exePath }, [{ role: 'user', content: 'SLOW_DETACH once' }], [], { ...ctx, requestId: 'req-stale-1' }, e => events1.push(e));
      await until(() => events1.some(e => e.type === 'native'));
      await svc1.dispose();
      await p1;

      const svc2 = createService({ storePath: env.storePath, runtime: env.runtime, sharedHost, connectionIdleMs: 0 });
      try {
        const runningInfo = await svc2.inspect({ antigravityPath: env.exePath }, ctx);
        assert.equal(runningInfo.backgroundRunning, true);

        await until(async () => (await sharedHost.status()).activeTurnCount === 0, 6000);
        const cancelStale = await svc2.changeInput({ antigravityPath: env.exePath }, ctx, { kind: 'cancel-detached' });
        assert.equal(cancelStale.ok, true);
        assert.equal(cancelStale.sent, false);
        assert.equal(cancelStale.alreadyFinished, true);

        const afterInfo = await svc2.inspect({ antigravityPath: env.exePath }, ctx);
        assert.equal(afterInfo.backgroundRunning, false);
        assert.equal(afterInfo.capabilities.send, true);

        await svc2.stopCli();
      } finally {
        await svc2.dispose();
      }
    } finally {
      await daemon.close().catch(() => {});
    }
  }));
})();
