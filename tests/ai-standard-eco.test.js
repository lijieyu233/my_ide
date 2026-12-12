'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert/strict');

const { createCheckpointStore } = require('../src/main/ai/ai-checkpoint');
const { createMcpManager } = require('../src/main/ai/ai-mcp-client');
const {
  discoverSkills,
  readSkillBody,
  loadProjectRules,
  createMemoryStore,
} = require('../src/main/ai/ai-skills-memory');
const {
  validatePublicUrl,
  htmlToMarkdown,
  webFetch,
  webSearch,
  parseDuckDuckGoHtml,
} = require('../src/main/ai/ai-web-tools');
const { sanitizeEnv, createShellJobManager } = require('../src/main/ai/ai-shell-jobs');

let passed = 0;
const tempDirs = [];

function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

function createMockResponse({ status = 200, headers = {}, body = '' } = {}) {
  const lowerHeaders = new Map();
  for (const [k, v] of Object.entries(headers)) {
    lowerHeaders.set(k.toLowerCase(), String(v));
  }
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(key) {
        return lowerHeaders.get(String(key).toLowerCase()) || null;
      },
    },
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

async function waitFor(predicate, timeoutMs = 4000, intervalMs = 40) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

(async () => {
  // ── 1. ai-checkpoint ──────────────────────────────────────────────────────
  await test('checkpoint: 新文件与已有文件同轮多次修改快照 + 跨实例重启恢复', () => {
    const baseDir = makeTempDir('myide-ckpt-store-');
    const projectRoot = makeTempDir('myide-ckpt-proj-');
    const existingFile = path.join(projectRoot, 'src', 'app.js');
    const createdFile = path.join(projectRoot, 'src', 'new-feature.js');
    fs.mkdirSync(path.dirname(existingFile), { recursive: true });
    fs.writeFileSync(existingFile, 'console.log("v0");\n', 'utf8');

    const store = createCheckpointStore({ baseDir });
    const turn = store.beginTurn({
      projectRoot,
      sessionId: 'sess-1',
      turnId: 'turn-1',
      userMsgId: 'msg-1',
      label: '重构主入口',
    });

    // 同一轮对已有文件修改两次：仅首次保留 v0
    const snap1 = store.snapshotBeforeWrite(turn, existingFile);
    assert.equal(snap1.existedBefore, true);
    assert.equal(snap1.reused, false);
    fs.writeFileSync(existingFile, 'console.log("v1");\n', 'utf8');
    store.recordAfterWrite(turn, existingFile, { additions: 1, deletions: 1 });

    const snap2 = store.snapshotBeforeWrite(turn, existingFile);
    assert.equal(snap2.reused, true);
    assert.equal(snap2.beforeHash, snap1.beforeHash);
    fs.writeFileSync(existingFile, 'console.log("v2");\n', 'utf8');
    store.recordAfterWrite(turn, existingFile, { additions: 2, deletions: 1 });

    // 同一轮新建文件
    const newSnap = store.snapshotBeforeWrite(turn, createdFile);
    assert.equal(newSnap.existedBefore, false);
    assert.equal(newSnap.beforeHash, null);
    fs.writeFileSync(createdFile, 'export const feature = true;\n', 'utf8');
    const manifest = store.recordAfterWrite(turn, createdFile, { additions: 1, deletions: 0 });
    assert.equal(manifest.files.length, 2);

    // 模拟应用重启：新建 store 实例从磁盘读取
    const reloadedStore = createCheckpointStore({ baseDir });
    const list = reloadedStore.listCheckpoints({ projectRoot, sessionId: 'sess-1' });
    assert.equal(list.length, 1);
    assert.equal(list[0].turnId, 'turn-1');
    assert.equal(list[0].label, '重构主入口');
    const appRec = list[0].files.find((f) => f.relPath === 'src/app.js');
    assert.equal(appRec.additions, 3);
    assert.equal(appRec.deletions, 2);
  });

  await test('checkpoint: 单文件/整轮回滚、冲突保护、强制覆盖与路径逃逸拦截', () => {
    const baseDir = makeTempDir('myide-ckpt-store-');
    const projectRoot = makeTempDir('myide-ckpt-proj-');
    const fileA = path.join(projectRoot, 'a.txt');
    const fileB = path.join(projectRoot, 'sub', 'b.txt');
    fs.writeFileSync(fileA, 'original-A', 'utf8');

    const store = createCheckpointStore({ baseDir });
    const turn = store.beginTurn({ projectRoot, sessionId: 's1', turnId: 't1', label: '改动 AB' });
    store.snapshotBeforeWrite(turn, fileA);
    fs.writeFileSync(fileA, 'ai-A', 'utf8');
    store.recordAfterWrite(turn, fileA, { additions: 1, deletions: 1 });

    store.snapshotBeforeWrite(turn, fileB);
    fs.mkdirSync(path.dirname(fileB), { recursive: true });
    fs.writeFileSync(fileB, 'ai-new-B', 'utf8');
    store.recordAfterWrite(turn, fileB, { additions: 1, deletions: 0 });

    // 路径逃逸拦截
    const escapeRes = store.rollbackFile({
      projectRoot,
      sessionId: 's1',
      turnId: 't1',
      relPath: '../outside.txt',
    });
    assert.equal(escapeRes.ok, false);

    // 手动改动 fileA -> 触发冲突保护（单文件与整轮均不得半截回滚）
    fs.writeFileSync(fileA, 'user-manual-A', 'utf8');
    const singleConflict = store.rollbackFile({
      projectRoot,
      sessionId: 's1',
      turnId: 't1',
      relPath: 'a.txt',
    });
    assert.equal(singleConflict.ok, false);
    assert.equal(singleConflict.conflict, true);
    assert.equal(fs.readFileSync(fileA, 'utf8'), 'user-manual-A');

    const turnConflict = store.rollbackTurn({
      projectRoot,
      sessionId: 's1',
      turnId: 't1',
    });
    assert.equal(turnConflict.ok, false);
    assert.equal(turnConflict.conflict, true);
    assert.equal(turnConflict.conflicts.length, 1);
    assert.equal(turnConflict.conflicts[0].relPath, 'a.txt');
    // fileB 必须未被半截删除
    assert.equal(fs.existsSync(fileB), true);

    // force: true 强制整轮回滚：fileA 恢复 original-A，新建 fileB 被删除
    const forced = store.rollbackTurn({
      projectRoot,
      sessionId: 's1',
      turnId: 't1',
      force: true,
    });
    assert.equal(forced.ok, true);
    assert.equal(forced.restoredCount, 1);
    assert.equal(forced.deletedCount, 1);
    assert.equal(fs.readFileSync(fileA, 'utf8'), 'original-A');
    assert.equal(fs.existsSync(fileB), false);
  });

  // ── 2. ai-mcp-client ──────────────────────────────────────────────────────
  await test('mcp-client: 真实 Node Stdio MCP Server 握手、列工具、调用与优雅清理', async () => {
    const tmp = makeTempDir('myide-mcp-stdio-');
    const serverScript = path.join(tmp, 'mock-mcp-server.js');
    const configPath = path.join(tmp, 'ai-mcp.json');

    fs.writeFileSync(
      serverScript,
      [
        "const readline = require('readline');",
        "const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });",
        'let initializedNotified = false;',
        "rl.on('line', (line) => {",
        '  if (!line.trim()) return;',
        '  const msg = JSON.parse(line);',
        "  if (msg.method === 'notifications/initialized') { initializedNotified = true; return; }",
        "  if (msg.method === 'initialize') {",
        "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'mock-stdio', version: '0.1.0' } } }) + '\\n');",
        '    return;',
        '  }',
        "  if (msg.method === 'tools/list') {",
        "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'echo', description: 'Echo text', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }] } }) + '\\n');",
        '    return;',
        '  }',
        "  if (msg.method === 'tools/call') {",
        "    const text = (msg.params && msg.params.arguments && msg.params.arguments.text) || '';",
        "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'ECHO:' + text + '|init=' + initializedNotified }] } }) + '\\n');",
        '    return;',
        '  }',
        '});',
      ].join('\n'),
      'utf8'
    );

    const manager = createMcpManager({ configPath, requestTimeoutMs: 5000, disableExternalSync: true });
    try {
      manager.saveConfig({
        servers: [
          {
            id: 'local_demo',
            name: '本地示例 MCP',
            transport: 'stdio',
            command: process.execPath,
            args: [serverScript],
            env: { DEMO_FLAG: '1' },
            enabled: true,
          },
        ],
      });

      const results = await manager.connectEnabledServers();
      assert.equal(results.length, 1);
      assert.equal(results[0].ok, true);
      assert.equal(results[0].toolsCount, 1);

      const tools = manager.listAllTools();
      assert.equal(tools.length, 1);
      assert.equal(tools[0].toolName, 'mcp__local_demo__echo');
      assert.equal(tools[0].originalName, 'echo');

      // 两种调用方式均应可用
      const r1 = await manager.callTool('mcp__local_demo__echo', { text: '你好MCP' });
      assert.equal(r1.ok, true);
      assert.equal(r1.text, 'ECHO:你好MCP|init=true');

      const r2 = await manager.callTool('local_demo', 'echo', { text: 'second' });
      assert.equal(r2.ok, true);
      assert.equal(r2.text, 'ECHO:second|init=true');

      const status = manager.getStatus();
      assert.equal(status[0].status, 'connected');
      assert.equal(status[0].toolsCount, 1);
    } finally {
      await manager.disposeAll();
    }

    assert.equal(manager.listAllTools().length, 0);
    assert.equal(manager.getStatus()[0].status, 'disconnected');
  });

  await test('mcp-client: Streamable HTTP 兼容 application/json 与 text/event-stream (SSE)', async () => {
    const tmp = makeTempDir('myide-mcp-http-');
    const configPath = path.join(tmp, 'ai-mcp.json');
    const seenSessionIds = [];

    const mockFetcher = async (url, opts) => {
      const req = JSON.parse(opts.body);
      if (opts.headers['Mcp-Session-Id']) {
        seenSessionIds.push(opts.headers['Mcp-Session-Id']);
      }

      if (url.includes('/json-srv')) {
        if (req.method === 'initialize') {
          return createMockResponse({
            status: 200,
            headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'sid-json-1' },
            body: {
              jsonrpc: '2.0',
              id: req.id,
              result: { protocolVersion: '2024-11-05', serverInfo: { name: 'json-srv' } },
            },
          });
        }
        if (req.method === 'notifications/initialized') {
          return createMockResponse({ status: 202, body: '' });
        }
        if (req.method === 'tools/list') {
          return createMockResponse({
            status: 200,
            headers: { 'Content-Type': 'application/json' },
            body: {
              jsonrpc: '2.0',
              id: req.id,
              result: { tools: [{ name: 'sum', description: 'Add numbers', inputSchema: { type: 'object' } }] },
            },
          });
        }
        if (req.method === 'tools/call') {
          const { a, b } = req.params.arguments;
          return createMockResponse({
            status: 200,
            headers: { 'Content-Type': 'application/json' },
            body: {
              jsonrpc: '2.0',
              id: req.id,
              result: { content: [{ type: 'text', text: String(a + b) }] },
            },
          });
        }
      }

      if (url.includes('/sse-srv')) {
        if (req.method === 'initialize') {
          return createMockResponse({
            status: 200,
            headers: { 'Content-Type': 'text/event-stream', 'Mcp-Session-Id': 'sid-sse-9' },
            body: `event: message\ndata: ${JSON.stringify({
              jsonrpc: '2.0',
              id: req.id,
              result: { protocolVersion: '2024-11-05', serverInfo: { name: 'sse-srv' } },
            })}\n\n`,
          });
        }
        if (req.method === 'notifications/initialized') {
          return createMockResponse({ status: 202, body: '' });
        }
        if (req.method === 'tools/list') {
          return createMockResponse({
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
            body: `data: ${JSON.stringify({
              jsonrpc: '2.0',
              id: req.id,
              result: { tools: [{ name: 'ping', description: 'Ping', inputSchema: { type: 'object' } }] },
            })}\n\n`,
          });
        }
        if (req.method === 'tools/call') {
          return createMockResponse({
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
            body: `data: ${JSON.stringify({
              jsonrpc: '2.0',
              id: req.id,
              result: { content: [{ type: 'text', text: 'pong-sse' }] },
            })}\n\n`,
          });
        }
      }
      return createMockResponse({ status: 404, body: 'not found' });
    };

    const manager = createMcpManager({ configPath, fetcher: mockFetcher, disableExternalSync: true });
    manager.saveConfig({
      servers: [
        { id: 'jsonSrv', name: 'JSON MCP', transport: 'http', url: 'https://example.com/json-srv', enabled: true },
        { id: 'sseSrv', name: 'SSE MCP', transport: 'http', url: 'https://example.com/sse-srv', enabled: true },
      ],
    });

    const connected = await manager.connectEnabledServers();
    assert.equal(connected.every((r) => r.ok), true);

    const sumRes = await manager.callTool('mcp__jsonSrv__sum', { a: 19, b: 23 });
    assert.equal(sumRes.ok, true);
    assert.equal(sumRes.text, '42');

    const pingRes = await manager.callTool('mcp__sseSrv__ping', {});
    assert.equal(pingRes.ok, true);
    assert.equal(pingRes.text, 'pong-sse');

    assert.equal(seenSessionIds.includes('sid-json-1'), true);
    assert.equal(seenSessionIds.includes('sid-sse-9'), true);
    await manager.disposeAll();
  });

  await test('mcp-client: 外部多源同步（Antigravity JSON + Codex TOML + 项目 .mcp.json）、本地优先与只读开关隔离', async () => {
    const tmp = makeTempDir('myide-mcp-ext-');
    const configPath = path.join(tmp, 'ai-mcp.json');
    const projectRoot = makeTempDir('myide-mcp-proj-');
    const agyConfigPath = path.join(tmp, 'antigravity-mcp.json');
    const codexTomlPath = path.join(tmp, 'codex-config.toml');
    const projectMcpPath = path.join(projectRoot, '.mcp.json');
    const mockScript = path.join(tmp, 'ext-echo-server.js');

    fs.writeFileSync(
      mockScript,
      [
        "const readline = require('readline');",
        "const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });",
        "rl.on('line', (line) => {",
        '  if (!line.trim()) return;',
        '  const msg = JSON.parse(line);',
        "  if (msg.method === 'initialize') { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'ext-codex-stdio' } } }) + '\\n'); return; }",
        "  if (msg.method === 'tools/list') { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'ping_ext', description: 'Ping ext', inputSchema: { type: 'object', properties: {} } }] } }) + '\\n'); return; }",
        "  if (msg.method === 'tools/call') { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'PONG_FROM_CODEX_TOML:' + (process.env.EXT_TAG || '') }] } }) + '\\n'); return; }",
        '});',
      ].join('\n'),
      'utf8'
    );

    const agyRaw = JSON.stringify({
      mcpServers: {
        agy_http: {
          serverUrl: 'https://example.com/agy-mcp',
          headers: { Authorization: 'Bearer test-token' },
        },
        agy_disabled: {
          command: process.execPath,
          args: [mockScript],
          disabled: true,
        },
        shared_id: {
          url: 'https://example.com/from-agy',
        },
      },
    }, null, 2);
    fs.writeFileSync(agyConfigPath, agyRaw, 'utf8');

    const codexRaw = [
      '# Codex 全局配置',
      'model = "gpt-5"',
      '',
      '[mcp_servers.codex_stdio]',
      `command = '${process.execPath}'`,
      'args = [',
      `  '${mockScript}',`,
      ']',
      'enabled = true',
      '',
      '[mcp_servers.codex_stdio.env]',
      'EXT_TAG = "from-toml"',
      '',
      '[mcp_servers.codex_broken]',
      'command = "definitely_nonexistent_mcp_cmd_98765"',
      'args = ["--version"]',
      'enabled = true',
      '',
      '[mcp_servers."shared_override"]',
      'url = "https://example.com/from-codex"',
    ].join('\n');
    fs.writeFileSync(codexTomlPath, codexRaw, 'utf8');

    const projRaw = JSON.stringify({
      mcpServers: {
        proj_srv: {
          url: 'https://example.com/proj-mcp',
        },
        shared_override: {
          url: 'https://example.com/from-project',
        },
      },
    }, null, 2);
    fs.writeFileSync(projectMcpPath, projRaw, 'utf8');

    const manager = createMcpManager({
      configPath,
      requestTimeoutMs: 4000,
      externalSources: [
        { path: agyConfigPath, format: 'json', source: 'antigravity' },
        { path: codexTomlPath, format: 'toml', source: 'codex' },
      ],
    });

    try {
      // 本地同名 shared_id 应优先于外部 antigravity
      manager.saveConfig({
        servers: [
          {
            id: 'shared_id',
            name: '本地覆盖版',
            transport: 'http',
            url: 'https://example.com/from-local',
            enabled: false,
          },
        ],
      }, projectRoot);

      const cfg = manager.getConfig(projectRoot);
      assert.equal(cfg.servers.length, 1);
      assert.equal(cfg.servers[0].id, 'shared_id');
      assert.equal(cfg.syncedServers.some((s) => s.id === 'shared_id'), false);

      const agyHttp = cfg.syncedServers.find((s) => s.id === 'agy_http');
      assert.ok(agyHttp);
      assert.equal(agyHttp.source, 'antigravity');
      assert.equal(agyHttp.readonly, true);
      assert.equal(agyHttp.transport, 'http');
      assert.equal(agyHttp.url, 'https://example.com/agy-mcp');
      assert.equal(agyHttp.enabled, true);

      const agyDisabled = cfg.syncedServers.find((s) => s.id === 'agy_disabled');
      assert.ok(agyDisabled);
      assert.equal(agyDisabled.enabled, false);

      const codexStdio = cfg.syncedServers.find((s) => s.id === 'codex_stdio');
      assert.ok(codexStdio);
      assert.equal(codexStdio.source, 'codex');
      assert.equal(codexStdio.readonly, true);
      assert.equal(codexStdio.transport, 'stdio');
      assert.equal(codexStdio.env.EXT_TAG, 'from-toml');

      const projOverride = cfg.syncedServers.find((s) => s.id === 'shared_override');
      assert.ok(projOverride);
      assert.equal(projOverride.source, 'project');
      assert.equal(projOverride.url, 'https://example.com/from-project');

      // 切换外部禁用开关：持久化在 ai-mcp.json，绝不改动外部文件
      const toggledOff = manager.setExternalEnabled('codex_stdio', false);
      assert.equal(toggledOff.ok, true);
      assert.equal(toggledOff.disabledExternalIds.includes('codex_stdio'), true);
      assert.equal(manager.getConfig(projectRoot).syncedServers.find((s) => s.id === 'codex_stdio').enabled, false);
      assert.equal(fs.readFileSync(codexTomlPath, 'utf8'), codexRaw);
      assert.equal(fs.readFileSync(agyConfigPath, 'utf8'), agyRaw);
      assert.equal(fs.readFileSync(projectMcpPath, 'utf8'), projRaw);

      // 再次通过 saveConfig 恢复启用，验证复用 saveConfig 的 disabledExternalIds 通道
      const savedBack = manager.saveConfig({
        servers: cfg.servers,
        disabledExternalIds: [],
      }, projectRoot);
      assert.equal(savedBack.syncedServers.find((s) => s.id === 'codex_stdio').enabled, true);

      // 真实连接 Codex TOML 同步来的 Stdio MCP 并调用工具
      const connOk = await manager.connectServer('codex_stdio', projectRoot);
      assert.equal(connOk.ok, true);
      assert.equal(connOk.toolsCount, 1);
      const callRes = await manager.callTool('mcp__codex_stdio__ping_ext', {});
      assert.equal(callRes.ok, true);
      assert.equal(callRes.text, 'PONG_FROM_CODEX_TOML:from-toml');

      // 命令不存在的外部 MCP 应安全失败并记入 lastError，不崩溃
      const connBad = await manager.connectServer('codex_broken', projectRoot);
      assert.equal(connBad.ok, false);
      assert.equal(connBad.status, 'error');
      const statusList = manager.getStatus(projectRoot);
      const brokenStatus = statusList.find((s) => s.id === 'codex_broken');
      assert.ok(brokenStatus);
      assert.equal(brokenStatus.status, 'error');
      assert.ok(brokenStatus.lastError);
      assert.equal(brokenStatus.source, 'codex');
      assert.equal(brokenStatus.readonly, true);

      const localStatus = statusList.find((s) => s.id === 'shared_id');
      assert.equal(localStatus.source, 'myide');
      assert.equal(localStatus.readonly, false);
    } finally {
      await manager.disposeAll();
    }
  });

  // ── 3. ai-skills-memory ───────────────────────────────────────────────────
  await test('skills-memory: 项目级覆盖全局级 Skills、frontmatter 解析与正文 32KB 限制', () => {
    const projectRoot = makeTempDir('myide-skills-proj-');
    const globalSkillsDir = makeTempDir('myide-skills-global-');

    const globalOverlap = path.join(globalSkillsDir, 'deploy');
    const globalOnly = path.join(globalSkillsDir, 'plain-skill');
    const projOverlap = path.join(projectRoot, '.myide', 'skills', 'deploy');
    fs.mkdirSync(globalOverlap, { recursive: true });
    fs.mkdirSync(globalOnly, { recursive: true });
    fs.mkdirSync(projOverlap, { recursive: true });

    fs.writeFileSync(
      path.join(globalOverlap, 'SKILL.md'),
      '---\nname: deploy\ndescription: Global deploy guide\n---\nGlobal body',
      'utf8'
    );
    fs.writeFileSync(
      path.join(globalOnly, 'SKILL.md'),
      '# Plain Skill Title\nFallback description line.\nMore details.',
      'utf8'
    );
    fs.writeFileSync(
      path.join(projOverlap, 'SKILL.md'),
      '---\nname: deploy\ndescription: "Project deploy override"\n---\nProject body\n' + 'A'.repeat(40000),
      'utf8'
    );

    const skills = discoverSkills({ projectRoot, globalSkillsDir });
    assert.equal(skills.length, 2);

    const deploy = skills.find((s) => s.name === 'deploy');
    assert.equal(deploy.scope, 'project');
    assert.equal(deploy.description, 'Project deploy override');

    const plain = skills.find((s) => s.name === 'plain-skill');
    assert.equal(plain.scope, 'global');
    assert.equal(plain.description, 'Plain Skill Title');

    const bodyRes = readSkillBody(deploy.path);
    assert.equal(bodyRes.ok, true);
    assert.equal(bodyRes.truncated, true);
    assert.equal(bodyRes.bytes, 32 * 1024);
    assert.equal(bodyRes.body.includes('Project body'), true);
  });

  await test('skills-memory: 外部多源 Skills 同步发现与优先级覆盖（项目 > myide > 外部生态）', () => {
    const projectRoot = makeTempDir('myide-ext-skills-proj-');
    const agyDir = makeTempDir('myide-ext-skills-agy-');
    const agentsDir = makeTempDir('myide-ext-skills-agents-');
    const claudeDir = makeTempDir('myide-ext-skills-claude-');
    const codexDir = makeTempDir('myide-ext-skills-codex-');
    const myideGlobalDir = makeTempDir('myide-ext-skills-myide-');

    const writeSkill = (root, folder, name, desc) => {
      const dir = path.join(root, folder);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${desc}\n---\nBody of ${desc}`, 'utf8');
    };

    writeSkill(agyDir, 'only-agy', 'only-agy', 'From Antigravity');
    writeSkill(agyDir, 'tier-global', 'tier-global', 'From Antigravity');
    writeSkill(agentsDir, 'only-agents', 'only-agents', 'From Agents');
    writeSkill(claudeDir, 'tier-global', 'tier-global', 'From Claude');
    writeSkill(codexDir, 'tier-ext', 'tier-ext', 'From Codex');
    writeSkill(myideGlobalDir, 'tier-global', 'tier-global', 'From MyIDE Global');
    writeSkill(myideGlobalDir, 'tier-proj', 'tier-proj', 'From MyIDE Global');

    writeSkill(path.join(projectRoot, '.claude', 'skills'), 'tier-proj', 'tier-proj', 'From Project Claude');
    writeSkill(path.join(projectRoot, '.gemini', 'skills'), 'proj-gemini-only', 'proj-gemini-only', 'From Project Gemini');
    writeSkill(path.join(projectRoot, '.myide', 'skills'), 'tier-proj', 'tier-proj', 'From Project MyIDE');

    const skills = discoverSkills({
      projectRoot,
      globalSkillsDir: myideGlobalDir,
      externalGlobalDirs: [
        { dir: agyDir, source: 'antigravity' },
        { dir: agentsDir, source: 'agents' },
        { dir: claudeDir, source: 'claude' },
        { dir: codexDir, source: 'codex' },
      ],
    });

    const byName = new Map(skills.map((s) => [s.name, s]));
    assert.equal(byName.get('only-agy').source, 'antigravity');
    assert.equal(byName.get('only-agy').synced, true);
    assert.equal(byName.get('only-agents').source, 'agents');
    assert.equal(byName.get('tier-ext').source, 'codex');
    assert.equal(byName.get('tier-ext').synced, true);

    // 全局 myide 覆盖全局外部生态
    assert.equal(byName.get('tier-global').source, 'myide');
    assert.equal(byName.get('tier-global').synced, false);
    assert.equal(byName.get('tier-global').description, 'From MyIDE Global');

    // 项目外部生态可被发现
    assert.equal(byName.get('proj-gemini-only').scope, 'project');
    assert.equal(byName.get('proj-gemini-only').source, 'project-gemini');
    assert.equal(byName.get('proj-gemini-only').synced, true);

    // 项目 .myide/skills 最高优先级覆盖项目外部生态与全局
    assert.equal(byName.get('tier-proj').scope, 'project');
    assert.equal(byName.get('tier-proj').source, 'project');
    assert.equal(byName.get('tier-proj').synced, false);
    assert.equal(byName.get('tier-proj').description, 'From Project MyIDE');

    // includeExternal: false 时仅保留 myide 全局与项目
    const localOnly = discoverSkills({
      projectRoot,
      globalSkillsDir: myideGlobalDir,
      includeExternal: false,
      externalGlobalDirs: [{ dir: agyDir, source: 'antigravity' }],
    });
    assert.equal(localOnly.some((s) => s.synced), false);
    assert.equal(localOnly.some((s) => s.name === 'only-agy'), false);
    assert.equal(localOnly.some((s) => s.name === 'proj-gemini-only'), false);
  });

  await test('skills-memory: 多源项目规则优先级合并与截断提示', () => {
    const projectRoot = makeTempDir('myide-rules-proj-');
    fs.mkdirSync(path.join(projectRoot, '.myide'), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, '.myide', 'ai-rules.md'), 'RULE_1_TOP', 'utf8');
    fs.writeFileSync(path.join(projectRoot, 'AGENTS.md'), 'RULE_2_AGENTS_' + 'X'.repeat(300), 'utf8');
    fs.writeFileSync(path.join(projectRoot, '.cursorrules'), 'RULE_3_CURSOR', 'utf8');

    const full = loadProjectRules(projectRoot, { maxChars: 10000, includeGlobal: false });
    assert.equal(full.truncated, false);
    assert.deepEqual(
      full.sources.map((s) => s.relPath),
      ['.myide/ai-rules.md', 'AGENTS.md', '.cursorrules']
    );
    assert.equal(full.sources.every((s) => s.scope === 'project'), true);
    assert.ok(full.text.indexOf('RULE_1_TOP') < full.text.indexOf('RULE_2_AGENTS_'));
    assert.ok(full.text.indexOf('RULE_2_AGENTS_') < full.text.indexOf('RULE_3_CURSOR'));

    const clipped = loadProjectRules(projectRoot, { maxChars: 150, includeGlobal: false });
    assert.equal(clipped.truncated, true);
    assert.equal(clipped.text.includes('已截断'), true);
  });

  await test('skills-memory: 全局规则自动补充读取、scope 标注与同路径去重', () => {
    const projectRoot = makeTempDir('myide-rules-global-proj-');
    const globalDir = makeTempDir('myide-rules-global-home-');
    const projAgents = path.join(projectRoot, 'AGENTS.md');
    const globalGemini = path.join(globalDir, 'GEMINI.md');
    const globalClaude = path.join(globalDir, 'CLAUDE.md');
    const missingFile = path.join(globalDir, 'NON_EXISTENT.md');

    fs.writeFileSync(projAgents, 'PROJECT_AGENTS_RULE', 'utf8');
    fs.writeFileSync(globalGemini, 'GLOBAL_GEMINI_RULE', 'utf8');
    fs.writeFileSync(globalClaude, 'GLOBAL_CLAUDE_RULE', 'utf8');

    const merged = loadProjectRules(projectRoot, {
      maxChars: 10000,
      globalRuleFiles: [
        { path: projAgents, label: '全局 AGENTS.md' }, // 与项目 AGENTS.md 同路径，应去重
        { path: globalGemini, label: '全局 GEMINI.md' },
        { path: globalClaude, label: '全局 CLAUDE.md' },
        { path: missingFile, label: '全局 MISSING.md' },
      ],
    });

    assert.equal(merged.truncated, false);
    assert.deepEqual(
      merged.sources.map((s) => ({ relPath: s.relPath, scope: s.scope })),
      [
        { relPath: 'AGENTS.md', scope: 'project' },
        { relPath: '全局 GEMINI.md', scope: 'global' },
        { relPath: '全局 CLAUDE.md', scope: 'global' },
      ]
    );
    assert.ok(merged.text.indexOf('PROJECT_AGENTS_RULE') < merged.text.indexOf('GLOBAL_GEMINI_RULE'));
    assert.ok(merged.text.indexOf('GLOBAL_GEMINI_RULE') < merged.text.indexOf('GLOBAL_CLAUDE_RULE'));

    // 无 projectRoot 时仍可读取全局规则
    const globalOnly = loadProjectRules('', {
      externalGlobalRuleFiles: [{ path: globalGemini, label: '全局 GEMINI.md' }],
    });
    assert.equal(globalOnly.sources.length, 1);
    assert.equal(globalOnly.sources[0].scope, 'global');
    assert.equal(globalOnly.text.includes('GLOBAL_GEMINI_RULE'), true);
  });

  await test('skills-memory: 本地长期记忆 CRUD、搜索、Prompt 格式化与明文密钥拦截', () => {
    const baseDir = makeTempDir('myide-mem-store-');
    const projectRoot = makeTempDir('myide-mem-proj-');
    const store = createMemoryStore({ baseDir });

    const r1 = store.add(projectRoot, {
      title: '构建约定',
      content: '前端构建使用 esbuild，提交前必须运行 npm run check:js',
      category: 'convention',
      tags: ['build', 'ci'],
    });
    assert.equal(r1.ok, true);

    const r2 = store.add(projectRoot, {
      title: '端口配置',
      content: '本地调试代理运行在 10808 端口',
      category: 'env',
      tags: ['proxy'],
    });
    assert.equal(r2.ok, true);

    // 拒绝各类明文敏感密钥
    const badSamples = [
      'key=sk-1234567890abcdef123456',
      'token=ghp_1234567890abcdefghij1234567890',
      'google=AIzaSyA1234567890abcdefghij12345',
      '-----BEGIN RSA PRIVATE KEY-----\nMIIE...',
    ];
    for (const bad of badSamples) {
      const rejected = store.add(projectRoot, { title: 'secret', content: bad });
      assert.equal(rejected.ok, false);
      assert.equal(rejected.code, 'SENSITIVE_SECRET_DETECTED');
    }

    // 更新也必须拦截明文密钥
    const badUpdate = store.update(projectRoot, r1.item.id, {
      content: 'leak sk-abcdef1234567890123456',
    });
    assert.equal(badUpdate.ok, false);

    // 正常更新与搜索
    const upd = store.update(projectRoot, r1.item.id, {
      tags: ['build', 'ci', 'syntax'],
    });
    assert.equal(upd.ok, true);
    assert.equal(upd.item.tags.includes('syntax'), true);

    const found = store.search(projectRoot, 'esbuild syntax');
    assert.equal(found.length, 1);
    assert.equal(found[0].id, r1.item.id);

    const promptText = store.formatForPrompt(projectRoot, { maxChars: 1000 });
    assert.equal(promptText.includes('构建约定'), true);
    assert.equal(promptText.includes('端口配置'), true);

    const del = store.remove(projectRoot, r2.item.id);
    assert.equal(del.ok, true);
    assert.equal(store.list(projectRoot).length, 1);
  });

  // ── 4. ai-web-tools ───────────────────────────────────────────────────────
  await test('web-tools: SSRF 拦截全部私网/环回/本地/非 HTTP 协议', async () => {
    const blockedUrls = [
      'http://127.0.0.1:8080/admin',
      'http://localhost:3000',
      'http://sub.localhost/api',
      'http://printer.local/status',
      'http://192.168.1.1/',
      'http://10.0.0.5/secret',
      'http://172.16.0.1/internal',
      'http://169.254.169.254/latest/meta-data/',
      'http://0.0.0.0/',
      'http://[::1]:8080/',
      'http://[::ffff:127.0.0.1]/',
      'http://[fc00::1]/',
      'http://[fe80::1]/',
      'file:///etc/passwd',
      'ftp://example.com/file.txt',
    ];
    for (const u of blockedUrls) {
      const check = validatePublicUrl(u);
      assert.equal(check.ok, false, `应当拦截: ${u}`);
    }

    assert.equal(validatePublicUrl('https://example.com/docs').ok, true);
    assert.equal(validatePublicUrl('https://172.32.0.1/public').ok, true);

    // DNS 解析到私网 IP 同样应被拦截
    const dnsBlocked = await webFetch({
      url: 'https://rebind.example.com/',
      dnsLookup: async () => [{ address: '127.0.0.1', family: 4 }],
      fetcher: async () => {
        throw new Error('不应发起网络请求');
      },
    });
    assert.equal(dnsBlocked.ok, false);
    assert.equal(dnsBlocked.blocked, true);
  });

  await test('web-tools: HTML 转 Markdown（去 script/style/nav，保留标题/链接/代码块）', async () => {
    const sampleHtml = `
      <!doctype html>
      <html>
        <head>
          <title>KiraKira &amp; Docs</title>
          <style>body { color: red; }</style>
          <script>alert("xss")</script>
        </head>
        <body>
          <nav><a href="/home">NavLink</a></nav>
          <main>
            <h1>欢迎使用 KiraKira</h1>
            <p>访问 <a href="https://example.com/guide">官方文档</a> 获取更多信息。</p>
            <ul>
              <li>支持 <code>MCP</code> 协议</li>
              <li>支持磁盘快照</li>
            </ul>
            <pre><code>const x = 1 &lt; 2;\nconsole.log(x);</code></pre>
          </main>
          <footer>Footer copyright</footer>
        </body>
      </html>
    `;

    const converted = htmlToMarkdown(sampleHtml);
    assert.equal(converted.title, 'KiraKira & Docs');
    assert.equal(converted.markdown.includes('# 欢迎使用 KiraKira'), true);
    assert.equal(converted.markdown.includes('[官方文档](https://example.com/guide)'), true);
    assert.equal(converted.markdown.includes('- 支持 `MCP` 协议'), true);
    assert.equal(converted.markdown.includes('const x = 1 < 2;'), true);
    assert.equal(converted.markdown.includes('alert("xss")'), false);
    assert.equal(converted.markdown.includes('color: red'), false);
    assert.equal(converted.markdown.includes('NavLink'), false);
    assert.equal(converted.markdown.includes('Footer copyright'), false);

    const fetched = await webFetch({
      url: 'https://example.com/article',
      skipDnsCheck: true,
      fetcher: async () => createMockResponse({
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
        body: sampleHtml,
      }),
    });
    assert.equal(fetched.ok, true);
    assert.equal(fetched.title, 'KiraKira & Docs');
    assert.equal(fetched.content.includes('[官方文档](https://example.com/guide)'), true);
  });

  await test('web-tools: DuckDuckGo HTML 搜索结果解析与 uddg 重定向解包', async () => {
    const ddgHtml = `
      <div class="result">
        <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnodejs.org%2Fdocs&amp;rut=abc">Node.js &amp; Docs</a>
        <a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnodejs.org%2Fdocs">Official <b>Node.js</b> documentation.</a>
      </div>
      <div class="result">
        <a class="result__a" href="https://electronjs.org/">Electron Framework</a>
        <div class="result__snippet">Build cross-platform desktop apps.</div>
      </div>
    `;

    const parsed = parseDuckDuckGoHtml(ddgHtml, 5);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].title, 'Node.js & Docs');
    assert.equal(parsed[0].url, 'https://nodejs.org/docs');
    assert.equal(parsed[0].snippet, 'Official Node.js documentation.');
    assert.equal(parsed[1].url, 'https://electronjs.org/');

    const res = await webSearch({
      query: 'nodejs docs',
      maxResults: 2,
      fetcher: async (u) => {
        assert.equal(u.startsWith('https://html.duckduckgo.com/html/?q='), true);
        return createMockResponse({ status: 200, headers: { 'Content-Type': 'text/html' }, body: ddgHtml });
      },
    });
    assert.equal(res.ok, true);
    assert.equal(res.results.length, 2);
    assert.equal(res.results[0].url, 'https://nodejs.org/docs');
  });

  // ── 5. ai-shell-jobs ──────────────────────────────────────────────────────
  await test('shell-jobs: 敏感环境变量脱敏（子进程无法读到 API_KEY / SECRET / TOKEN）', async () => {
    const dirtyEnv = {
      ...process.env,
      OPENAI_API_KEY: 'sk-should-be-stripped',
      MY_SECRET_TOKEN: 'tok-should-be-stripped',
      DB_PASSWORD: 'pw-should-be-stripped',
      SAFE_CUSTOM_VAR: 'visible-value',
    };
    const cleaned = sanitizeEnv(dirtyEnv);
    assert.equal(cleaned.OPENAI_API_KEY, undefined);
    assert.equal(cleaned.MY_SECRET_TOKEN, undefined);
    assert.equal(cleaned.DB_PASSWORD, undefined);
    assert.equal(cleaned.SAFE_CUSTOM_VAR, 'visible-value');

    const mgr = createShellJobManager();
    try {
      const cmd = `"${process.execPath}" -e "console.log(JSON.stringify({k:process.env.OPENAI_API_KEY||null,t:process.env.MY_SECRET_TOKEN||null,s:process.env.SAFE_CUSTOM_VAR||null}))"`;
      const res = await mgr.runCommand({ command: cmd, env: dirtyEnv, timeoutMs: 10000 });
      assert.equal(res.ok, true);
      const parsed = JSON.parse(res.stdout.trim());
      assert.equal(parsed.k, null);
      assert.equal(parsed.t, null);
      assert.equal(parsed.s, 'visible-value');
    } finally {
      await mgr.disposeAll();
    }
  });

  await test('shell-jobs: 前台命令超时终止进程树', async () => {
    const mgr = createShellJobManager();
    try {
      const cmd = `"${process.execPath}" -e "setInterval(() => {}, 1000)"`;
      const res = await mgr.runCommand({ command: cmd, timeoutMs: 350, maxTimeoutMs: 5000 });
      assert.equal(res.ok, false);
      assert.equal(res.timedOut, true);
      assert.equal(res.status, 'timeout');
    } finally {
      await mgr.disposeAll();
    }
  });

  await test('shell-jobs: 后台作业启动、readOutput、listJobs、stopJob 与 disposeAll', async () => {
    const mgr = createShellJobManager();
    try {
      const cmd = `"${process.execPath}" -e "console.log('BG_READY'); setInterval(() => console.log('TICK'), 200)"`;
      const started = mgr.runCommand({ command: cmd, background: true });
      assert.equal(started.ok, true);
      assert.equal(started.status, 'running');
      assert.ok(started.jobId);

      const sawOutput = await waitFor(() => {
        const out = mgr.readOutput(started.jobId, { tailLines: 20 });
        return out.ok && out.stdout.includes('BG_READY');
      }, 5000);
      assert.equal(sawOutput, true);

      const listed = mgr.listJobs();
      assert.equal(listed.some((j) => j.jobId === started.jobId && j.background === true), true);

      const stopped = await mgr.stopJob(started.jobId);
      assert.equal(stopped.ok, true);
      assert.notEqual(mgr.readOutput(started.jobId).status, 'running');

      // 再起一个后台任务验证 disposeAll 统一回收
      const bg2 = mgr.runCommand({ command: cmd, background: true });
      assert.equal(bg2.ok, true);
      await mgr.disposeAll();
      assert.notEqual(mgr.readOutput(bg2.jobId).status, 'running');
    } finally {
      await mgr.disposeAll();
    }
  });

  console.log(`Wave 1B 标准生态测试：${passed} 通过 / 0 失败`);
})()
  .catch((err) => {
    console.error(err && err.stack ? err.stack : err);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const dir of tempDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
  });
