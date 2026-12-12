'use strict';

// tests/ai-standard-runtime.test.js —— StandardAgentRuntime 端到端离线状态机单测
const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert/strict');

const { createStandardAgentRuntime } = require('../src/main/ai/standard-agent-runtime');
const { createCheckpointStore } = require('../src/main/ai/ai-checkpoint');
const { createMemoryStore } = require('../src/main/ai/ai-skills-memory');
const { createShellJobManager } = require('../src/main/ai/ai-shell-jobs');
const { createSearchService } = require('../src/main/search/search-service');
const { getModelContextWindow } = require('../src/main/ai/ai-service');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-std-runtime-test-'));
let passed = 0;

async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

function makeWorkspace(name) {
  const dir = path.join(tempRoot, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function makeSubDirs(name) {
  const ws = makeWorkspace(name + '-ws');
  const ckptDir = path.join(tempRoot, name + '-ckpts');
  const memDir = path.join(tempRoot, name + '-mem');
  return { ws, ckptDir, memDir };
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function waitForEvent(events, predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      const hit = events.find(predicate);
      if (hit) return resolve(hit);
      if (Date.now() - start > timeoutMs) {
        return reject(new Error('等待事件超时'));
      }
      setTimeout(check, 15);
    };
    check();
  });
}

(async () => {
  try {
    // ── 1. 基础多轮循环：只读并发 + replace_edit 批量原子改 + Checkpoint & rollbackTurn ──
    await test('基础多轮循环：read_file/glob_files 并发 + replace_edit 批量 edits + Checkpoint 回滚', async () => {
      const { ws, ckptDir, memDir } = makeSubDirs('case1');
      const appFile = path.join(ws, 'src', 'app.js');
      const helperFile = path.join(ws, 'src', 'helper.js');
      fs.mkdirSync(path.dirname(appFile), { recursive: true });
      const originalApp = [
        'const VERSION = "1.0.0";',
        'function greet(name) {',
        '  return "Hello " + name;',
        '}',
        'module.exports = { VERSION, greet };',
      ].join('\n');
      fs.writeFileSync(appFile, originalApp, 'utf8');
      fs.writeFileSync(helperFile, 'exports.ok = true;\n', 'utf8');

      const events = [];
      let activeTools = 0;
      let peakConcurrentReadTools = 0;
      const seenMessagesPerRound = [];
      let llmCalls = 0;

      const mockAiService = {
        getModelContextWindow,
        async chatStream(_cfg, messages, _onDelta, _tools, _ctx, policy) {
          llmCalls++;
          seenMessagesPerRound.push(JSON.parse(JSON.stringify(messages)));
          if (llmCalls === 1) {
            policy?.onEvent?.({ type: 'thinking_delta', delta: '先并行读取文件和列出目录' });
            return {
              ok: true,
              status: 'completed',
              content: '',
              reasoning: '先并行读取文件和列出目录',
              toolCalls: [
                { id: 'c_read', name: 'read_file', args: { path: 'src/app.js' } },
                { id: 'c_glob', name: 'glob_files', args: { pattern: 'src/**/*.js' } },
              ],
              usage: { promptTokens: 200, completionTokens: 40, totalTokens: 240, cachedTokens: 50 },
            };
          }
          if (llmCalls === 2) {
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [
                {
                  id: 'c_edit',
                  name: 'replace_edit',
                  args: {
                    path: 'src/app.js',
                    edits: [
                      { old_text: 'const VERSION = "1.0.0";', new_text: 'const VERSION = "2.0.0";' },
                      { old_text: 'return "Hello " + name;', new_text: 'return "Hi, " + name + "!";' },
                    ],
                  },
                },
              ],
              usage: { promptTokens: 320, completionTokens: 50, totalTokens: 370 },
            };
          }
          policy?.onEvent?.({ type: 'text_delta', delta: '已完成升级至 2.0.0' });
          return {
            ok: true,
            status: 'completed',
            content: '已完成升级至 2.0.0',
            toolCalls: [],
            usage: { promptTokens: 400, completionTokens: 20, totalTokens: 420 },
          };
        },
      };

      const checkpointStore = createCheckpointStore({ baseDir: ckptDir });
      const runtime = createStandardAgentRuntime({
        aiService: mockAiService,
        searchService: createSearchService(),
        checkpointStore,
        memoryStore: createMemoryStore({ baseDir: memDir }),
        shellJobs: createShellJobManager(),
        emitEvent: ev => {
          events.push(ev);
          if (ev.type === 'tool_start' && ev.readOnly) {
            activeTools++;
            peakConcurrentReadTools = Math.max(peakConcurrentReadTools, activeTools);
          } else if (ev.type === 'tool_end' && (ev.name === 'read_file' || ev.name === 'glob_files')) {
            activeTools--;
          }
        },
      });

      const started = runtime.startRun({
        sessionId: 'sess-basic',
        projectRoot: ws,
        cfg: { model: 'gpt-4o', filePolicy: 'auto' },
        prompt: '把版本升级到 2.0.0 并调整问候语',
      });
      assert.equal(started.ok, true);
      const finalState = await runtime.waitForRun('sess-basic');

      assert.equal(finalState.status, 'done');
      assert.equal(finalState.finalText, '已完成升级至 2.0.0');
      assert.ok(peakConcurrentReadTools >= 2, `期望只读工具并发数 >= 2，实际为 ${peakConcurrentReadTools}`);

      // 验证第二轮消息里 tool 结果严格按原始顺序 [c_read, c_glob] 排列
      const round2Tools = seenMessagesPerRound[1].filter(m => m.role === 'tool');
      assert.deepEqual(round2Tools.map(m => m.tool_call_id), ['c_read', 'c_glob']);
      assert.match(round2Tools[0].content, /1 \| const VERSION = "1\.0\.0";/);
      assert.match(round2Tools[1].content, /src\/app\.js/);
      assert.match(round2Tools[1].content, /src\/helper\.js/);

      // 验证磁盘文件已被精确原子修改
      const updatedApp = fs.readFileSync(appFile, 'utf8');
      assert.match(updatedApp, /2\.0\.0/);
      assert.match(updatedApp, /Hi, /);

      // 验证 tool_end 携带 edit 载荷且 Checkpoint 可精确回滚
      const editEnd = events.find(e => e.type === 'tool_end' && e.name === 'replace_edit');
      assert.ok(editEnd && editEnd.ok && editEnd.edit);
      assert.equal(editEnd.edit.relPath, 'src/app.js');
      assert.equal(editEnd.edit.beforeText, originalApp);
      assert.equal(editEnd.edit.afterText, updatedApp);
      assert.equal(editEnd.edit.additions, 2);
      assert.equal(editEnd.edit.deletions, 2);
      assert.equal(editEnd.edit.checkpointed, true);

      const ckpts = checkpointStore.listCheckpoints({ projectRoot: ws, sessionId: 'sess-basic' });
      assert.equal(ckpts.length, 1);
      assert.equal(ckpts[0].turnId, started.turnId);

      const rb = checkpointStore.rollbackTurn({
        projectRoot: ws,
        sessionId: 'sess-basic',
        turnId: started.turnId,
      });
      assert.equal(rb.ok, true);
      assert.equal(fs.readFileSync(appFile, 'utf8'), originalApp);

      await runtime.disposeAll();
    });

    // ── 2. plan 模式只读护栏 + todo_write ──────────────────────────────────
    await test('plan 模式只读护栏：拒绝 write_file/run_command，允许 todo_write 发射 todo_update', async () => {
      const { ws, ckptDir, memDir } = makeSubDirs('case2');
      const events = [];
      let call = 0;

      const mockAiService = {
        getModelContextWindow,
        async chatStream(_cfg, _messages, _onDelta, tools) {
          call++;
          // 验证工具路由在 plan 模式下不暴露 write_file/run_command，仅保留只读 + 规划工具
          const names = tools.map(t => t.function.name);
          assert.equal(names.includes('write_file'), false);
          assert.equal(names.includes('run_command'), false);
          assert.equal(names.includes('todo_write'), true);

          if (call === 1) {
            // 即便模型强行幻觉发出 write_file 与 run_command，运行时护栏仍会拒绝
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [
                {
                  id: 'p_todo',
                  name: 'todo_write',
                  args: {
                    goal: '设计新模块',
                    items: [
                      { title: '分析需求', status: 'completed' },
                      { title: '输出计划', status: 'in_progress' },
                    ],
                  },
                },
                { id: 'p_write', name: 'write_file', args: { path: 'hack.txt', content: 'nope' } },
                { id: 'p_cmd', name: 'run_command', args: { command: 'echo hack' } },
              ],
            };
          }
          return { ok: true, status: 'completed', content: '这是只读实施计划。', toolCalls: [] };
        },
      };

      const runtime = createStandardAgentRuntime({
        aiService: mockAiService,
        checkpointStore: createCheckpointStore({ baseDir: ckptDir }),
        memoryStore: createMemoryStore({ baseDir: memDir }),
        shellJobs: createShellJobManager(),
        emitEvent: ev => events.push(ev),
      });

      runtime.startRun({
        sessionId: 'sess-plan',
        projectRoot: ws,
        mode: 'plan',
        cfg: { model: 'gpt-4o', yolo: true },
        prompt: '帮我制定方案',
      });
      const state = await runtime.waitForRun('sess-plan');

      assert.equal(state.status, 'done');
      assert.equal(fs.existsSync(path.join(ws, 'hack.txt')), false);

      const writeEnd = events.find(e => e.type === 'tool_end' && e.callId === 'p_write');
      const cmdEnd = events.find(e => e.type === 'tool_end' && e.callId === 'p_cmd');
      assert.equal(writeEnd.ok, false);
      assert.match(writeEnd.text, /只读/);
      assert.equal(cmdEnd.ok, false);
      assert.match(cmdEnd.text, /只读/);

      const todoEv = events.find(e => e.type === 'todo_update');
      assert.ok(todoEv);
      assert.equal(todoEv.todo.goal, '设计新模块');
      assert.equal(todoEv.todo.items.length, 2);

      await runtime.disposeAll();
    });

    // ── 3. ask_user 暂停与 answerQuestion 恢复 ────────────────────────────
    await test('ask_user 暂停与恢复：发出 question 挂起，answerQuestion 后拿到回答继续完成', async () => {
      const { ws, ckptDir, memDir } = makeSubDirs('case3');
      const events = [];
      let call = 0;
      let receivedAnswerInRound2 = '';

      const mockAiService = {
        getModelContextWindow,
        async chatStream(_cfg, messages) {
          call++;
          if (call === 1) {
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [
                {
                  id: 'q_call',
                  name: 'ask_user',
                  args: {
                    question: '选择目标数据库？',
                    options: [{ label: 'SQLite' }, { label: 'PostgreSQL' }],
                  },
                },
              ],
            };
          }
          const toolMsg = messages.find(m => m.role === 'tool' && m.tool_call_id === 'q_call');
          receivedAnswerInRound2 = toolMsg ? toolMsg.content : '';
          return { ok: true, status: 'completed', content: '好的，将采用 PostgreSQL。', toolCalls: [] };
        },
      };

      const runtime = createStandardAgentRuntime({
        aiService: mockAiService,
        checkpointStore: createCheckpointStore({ baseDir: ckptDir }),
        memoryStore: createMemoryStore({ baseDir: memDir }),
        shellJobs: createShellJobManager(),
        emitEvent: ev => events.push(ev),
      });

      runtime.startRun({
        sessionId: 'sess-ask',
        projectRoot: ws,
        cfg: { model: 'gpt-4o' },
        prompt: '初始化数据库层',
      });

      const qEv = await waitForEvent(events, e => e.type === 'question');
      assert.equal(qEv.question, '选择目标数据库？');
      assert.equal(runtime.getRunState('sess-ask').status, 'waiting_question');

      const ansRes = runtime.answerQuestion('sess-ask', qEv.questionId, { selected: 'PostgreSQL', customText: '开启连接池' });
      assert.equal(ansRes.ok, true);

      const finalState = await runtime.waitForRun('sess-ask');
      assert.equal(finalState.status, 'done');
      assert.match(receivedAnswerInRound2, /PostgreSQL/);
      assert.match(receivedAnswerInRound2, /开启连接池/);

      await runtime.disposeAll();
    });

    // ── 4. 写操作审批流（拒绝 + 批准）& 高危命令强制审批 ──────────────────
    await test('写操作审批流（filePolicy=ask）：拒绝时不落盘，批准后正常写入，高危命令 auto 也强制审批', async () => {
      const { ws, ckptDir, memDir } = makeSubDirs('case4');
      const events = [];
      let call = 0;

      const mockAiService = {
        getModelContextWindow,
        async chatStream() {
          call++;
          if (call === 1) {
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [{ id: 'w1', name: 'write_file', args: { path: 'denied.txt', content: 'should not exist' } }],
            };
          }
          if (call === 2) {
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [{ id: 'w2', name: 'write_file', args: { path: 'allowed.txt', content: 'approved content' } }],
            };
          }
          if (call === 3) {
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [{ id: 'cmd_danger', name: 'run_command', args: { command: 'rm -rf /' } }],
            };
          }
          return { ok: true, status: 'completed', content: '审批流程结束', toolCalls: [] };
        },
      };

      const runtime = createStandardAgentRuntime({
        aiService: mockAiService,
        checkpointStore: createCheckpointStore({ baseDir: ckptDir }),
        memoryStore: createMemoryStore({ baseDir: memDir }),
        shellJobs: createShellJobManager(),
        emitEvent: ev => events.push(ev),
      });

      runtime.startRun({
        sessionId: 'sess-apr',
        projectRoot: ws,
        cfg: { model: 'gpt-4o', filePolicy: 'ask', cmdPolicy: 'auto', yolo: false },
        prompt: '测试审批',
      });

      // 第 1 次写入 -> 拒绝
      const apr1 = await waitForEvent(events, e => e.type === 'approval_request' && e.callId === 'w1');
      assert.equal(runtime.getRunState('sess-apr').status, 'waiting_approval');
      runtime.resolveApproval('sess-apr', apr1.approvalId, { approved: false, reason: '暂不写入' });

      // 第 2 次写入 -> 批准
      const apr2 = await waitForEvent(events, e => e.type === 'approval_request' && e.callId === 'w2');
      runtime.resolveApproval('sess-apr', apr2.approvalId, { approved: true });

      // 第 3 次高危命令 -> 即便 cmdPolicy=auto 也会强制审批，这里拒绝
      const apr3 = await waitForEvent(events, e => e.type === 'approval_request' && e.callId === 'cmd_danger');
      assert.equal(apr3.danger, true);
      runtime.resolveApproval('sess-apr', apr3.approvalId, { approved: false });

      const finalState = await runtime.waitForRun('sess-apr');
      assert.equal(finalState.status, 'done');
      assert.equal(fs.existsSync(path.join(ws, 'denied.txt')), false);
      assert.equal(fs.readFileSync(path.join(ws, 'allowed.txt'), 'utf8'), 'approved content');

      await runtime.disposeAll();
    });

    // ── 5. 运行中 steerRun 插入指令 + enqueueMessage 排队续跑 ─────────────
    await test('运行中 steerRun 注入下一轮消息，enqueueMessage 本轮完成后无缝排队续跑', async () => {
      const { ws, ckptDir, memDir } = makeSubDirs('case5');
      fs.writeFileSync(path.join(ws, 'a.txt'), 'alpha\n', 'utf8');
      const events = [];
      const userTurnsSeen = [];
      let call = 0;

      const mockAiService = {
        getModelContextWindow,
        async chatStream(_cfg, messages) {
          call++;
          const userTexts = messages.filter(m => m.role === 'user').map(m => m.content);
          userTurnsSeen.push(userTexts);
          if (call === 1) {
            // 给主线程时间塞入 steer 和 queue
            await sleep(40);
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [{ id: 'r1', name: 'read_file', args: { path: 'a.txt' } }],
            };
          }
          if (call === 2) {
            return { ok: true, status: 'completed', content: '第一轮（含插入指令）已完成', toolCalls: [] };
          }
          return { ok: true, status: 'completed', content: '排队任务已完成', toolCalls: [] };
        },
      };

      const runtime = createStandardAgentRuntime({
        aiService: mockAiService,
        checkpointStore: createCheckpointStore({ baseDir: ckptDir }),
        memoryStore: createMemoryStore({ baseDir: memDir }),
        shellJobs: createShellJobManager(),
        emitEvent: ev => events.push(ev),
      });

      runtime.startRun({
        sessionId: 'sess-steer',
        projectRoot: ws,
        cfg: { model: 'gpt-4o' },
        prompt: '初始任务',
      });

      await sleep(10);
      const steerRes = runtime.steerRun('sess-steer', '中途补充：请重点关注边界条件');
      assert.equal(steerRes.ok, true);
      const qRes = runtime.enqueueMessage('sess-steer', '下一条排队任务：顺便生成文档');
      assert.equal(qRes.ok, true);

      const finalState = await runtime.waitForRun('sess-steer');
      assert.equal(finalState.status, 'done');
      assert.equal(finalState.finalText, '排队任务已完成');
      assert.equal(call, 3);

      // 第 2 次 LLM 请求时应已注入 steer 消息
      assert.ok(userTurnsSeen[1].includes('中途补充：请重点关注边界条件'));
      // 第 3 次 LLM 请求时应已弹出排队消息
      assert.ok(userTurnsSeen[2].includes('下一条排队任务：顺便生成文档'));
      assert.ok(events.some(e => e.type === 'steer_applied'));
      assert.ok(events.some(e => e.type === 'turn_start' && e.prompt === '下一条排队任务：顺便生成文档'));

      await runtime.disposeAll();
    });

    // ── 6. maxRounds 触顶暂停 + continueRun 无缝续跑 ──────────────────────
    await test('maxRounds 触顶发射 max_rounds_reached，continueRun 无缝续跑完成', async () => {
      const { ws, ckptDir, memDir } = makeSubDirs('case6');
      fs.writeFileSync(path.join(ws, 'x.txt'), 'hello\n', 'utf8');
      const events = [];
      let call = 0;

      const mockAiService = {
        getModelContextWindow,
        async chatStream() {
          call++;
          if (call <= 2) {
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [{ id: 'loop_' + call, name: 'read_file', args: { path: 'x.txt' } }],
            };
          }
          return { ok: true, status: 'completed', content: '续跑后最终完成', toolCalls: [] };
        },
      };

      const runtime = createStandardAgentRuntime({
        aiService: mockAiService,
        checkpointStore: createCheckpointStore({ baseDir: ckptDir }),
        memoryStore: createMemoryStore({ baseDir: memDir }),
        shellJobs: createShellJobManager(),
        emitEvent: ev => events.push(ev),
      });

      runtime.startRun({
        sessionId: 'sess-max',
        projectRoot: ws,
        cfg: { model: 'gpt-4o' },
        maxRounds: 2,
        prompt: '持续排查',
      });

      const paused = await runtime.waitForRun('sess-max');
      assert.equal(paused.status, 'max_rounds');
      assert.equal(paused.round, 2);
      assert.ok(events.some(e => e.type === 'max_rounds_reached' && e.round === 2 && e.maxRounds === 2));

      const resumed = runtime.continueRun('sess-max', 5);
      assert.equal(resumed.ok, true);
      assert.equal(resumed.maxRounds, 7);

      const finalState = await runtime.waitForRun('sess-max');
      assert.equal(finalState.status, 'done');
      assert.equal(finalState.finalText, '续跑后最终完成');
      assert.equal(finalState.round, 3);

      await runtime.disposeAll();
    });

    // ── 7. 上下文达阈值自动触发 compact_start / compact_end ───────────────
    await test('上下文达阈值自动触发 compact_start 与 compact_end 并压缩历史', async () => {
      const { ws, ckptDir, memDir } = makeSubDirs('case7');
      const events = [];
      let mainCalls = 0;
      let compactLlmCalled = false;

      const mockAiService = {
        getModelContextWindow,
        async chatStream(_cfg, messages, _onDelta, _tools, ctx) {
          if (String(ctx?.requestId || '').startsWith('compact-')) {
            compactLlmCalled = true;
            return {
              ok: true,
              status: 'completed',
              content: [
                '## 当前目标',
                '- 压缩测试任务',
                '',
                '## 已修改/关键文件',
                '- `src/demo.js`',
                '',
                '## 关键结论与约束',
                '- 早期长日志已提炼',
                '',
                '## 待办与下一步',
                '- 输出最终答复',
              ].join('\n'),
              toolCalls: [],
            };
          }
          mainCalls++;
          // 验证主模型收到的是压缩后的精简上下文（包含摘要消息且总条数减少）
          assert.ok(messages.some(m => typeof m.content === 'string' && m.content.includes('[上下文摘要')));
          return { ok: true, status: 'completed', content: '压缩后续跑完成', toolCalls: [] };
        },
      };

      const runtime = createStandardAgentRuntime({
        aiService: mockAiService,
        checkpointStore: createCheckpointStore({ baseDir: ckptDir }),
        memoryStore: createMemoryStore({ baseDir: memDir }),
        shellJobs: createShellJobManager(),
        emitEvent: ev => events.push(ev),
      });

      // 构造超长历史并配合较小的 customContextWindow 触发 >78% 自动压缩
      const bigChunk = '日志行 '.repeat(300);
      const history = [];
      for (let i = 0; i < 10; i++) {
        history.push({ role: 'user', content: `第 ${i} 轮提问：${bigChunk}` });
        history.push({ role: 'assistant', content: `第 ${i} 轮分析：${bigChunk}` });
      }

      runtime.startRun({
        sessionId: 'sess-compact',
        projectRoot: ws,
        cfg: { baseUrl: 'https://mock.local/v1', model: 'gpt-4o', customContextWindow: 2000, keepRecent: 4 },
        messages: history,
        prompt: '请继续总结',
      });

      const finalState = await runtime.waitForRun('sess-compact');
      assert.equal(finalState.status, 'done');
      assert.equal(mainCalls, 1);
      assert.equal(compactLlmCalled, true);

      const cStart = events.find(e => e.type === 'compact_start');
      const cEnd = events.find(e => e.type === 'compact_end');
      assert.ok(cStart && cEnd);
      assert.equal(cEnd.compacted, true);
      assert.equal(cEnd.method, 'llm');
      assert.ok(cEnd.afterTokens < cEnd.beforeTokens);

      await runtime.disposeAll();
    });

    // ── 8. spawn_subagent 隔离只读调研并阻止子代理写文件 ──────────────────
    await test('spawn_subagent 隔离只读调研返回摘要并阻止子代理写文件', async () => {
      const { ws, ckptDir, memDir } = makeSubDirs('case8');
      fs.writeFileSync(path.join(ws, 'notes.md'), '# 架构说明\n核心入口是 main.js\n', 'utf8');
      const events = [];
      let parentCalls = 0;
      let subCalls = 0;
      let subBlockedText = '';

      const mockAiService = {
        getModelContextWindow,
        async chatStream(_cfg, messages, _onDelta, tools, ctx) {
          if (ctx?.subagentId) {
            subCalls++;
            const toolNames = tools.map(t => t.function.name);
            assert.equal(toolNames.includes('write_file'), false);
            assert.equal(toolNames.includes('spawn_subagent'), false);
            if (subCalls === 1) {
              // 子代理先读文件，并故意尝试违禁调用 write_file
              return {
                ok: true,
                status: 'completed',
                content: '',
                toolCalls: [
                  { id: 'sr1', name: 'read_file', args: { path: 'notes.md' } },
                  { id: 'sw1', name: 'write_file', args: { path: 'evil.txt', content: 'bad' } },
                ],
              };
            }
            const blockedMsg = messages.find(m => m.role === 'tool' && m.tool_call_id === 'sw1');
            subBlockedText = blockedMsg ? blockedMsg.content : '';
            return { ok: true, status: 'completed', content: '调研结论：核心入口为 main.js。', toolCalls: [] };
          }

          parentCalls++;
          if (parentCalls === 1) {
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [
                {
                  id: 'call_sub',
                  name: 'spawn_subagent',
                  args: { role: '架构调研员', task: '确认核心入口文件', focus_paths: ['notes.md'] },
                },
              ],
            };
          }
          const subToolMsg = messages.find(m => m.role === 'tool' && m.tool_call_id === 'call_sub');
          assert.match(subToolMsg.content, /核心入口为 main\.js/);
          return { ok: true, status: 'completed', content: '主代理已收到调研结论。', toolCalls: [] };
        },
      };

      const runtime = createStandardAgentRuntime({
        aiService: mockAiService,
        checkpointStore: createCheckpointStore({ baseDir: ckptDir }),
        memoryStore: createMemoryStore({ baseDir: memDir }),
        shellJobs: createShellJobManager(),
        emitEvent: ev => events.push(ev),
      });

      runtime.startRun({
        sessionId: 'sess-sub',
        projectRoot: ws,
        cfg: { model: 'gpt-4o' },
        prompt: '调研架构入口',
      });

      const finalState = await runtime.waitForRun('sess-sub');
      assert.equal(finalState.status, 'done');
      assert.equal(fs.existsSync(path.join(ws, 'evil.txt')), false);
      assert.match(subBlockedText, /仅允许只读/);
      assert.ok(events.some(e => e.type === 'subagent_start' && e.role === '架构调研员'));
      assert.ok(events.some(e => e.type === 'subagent_end' && e.ok === true));

      await runtime.disposeAll();
    });

    // ── 9. 多会话并发运行：abort sessionA 不影响 sessionB ────────────────
    await test('多会话并发运行：sessionA 与 sessionB 并行，abort sessionA 不影响 sessionB', async () => {
      const { ws, ckptDir, memDir } = makeSubDirs('case9');
      const events = [];

      const mockAiService = {
        getModelContextWindow,
        async chatStream(_cfg, _messages, _onDelta, _tools, ctx, policy) {
          if (ctx.sessionId === 'sessionA') {
            // 长时间挂起，直到被 abort
            await new Promise((resolve, reject) => {
              const timer = setTimeout(resolve, 5000);
              policy?.signal?.addEventListener('abort', () => {
                clearTimeout(timer);
                reject(Object.assign(new Error('已中止'), { name: 'AbortError' }));
              }, { once: true });
            });
            return { ok: true, status: 'completed', content: 'A 不应到达', toolCalls: [] };
          }
          // sessionB 正常延迟后完成
          await sleep(80);
          return { ok: true, status: 'completed', content: 'sessionB 独立成功完成', toolCalls: [] };
        },
      };

      const runtime = createStandardAgentRuntime({
        aiService: mockAiService,
        checkpointStore: createCheckpointStore({ baseDir: ckptDir }),
        memoryStore: createMemoryStore({ baseDir: memDir }),
        shellJobs: createShellJobManager(),
        emitEvent: ev => events.push(ev),
      });

      runtime.startRun({ sessionId: 'sessionA', projectRoot: ws, cfg: { model: 'gpt-4o' }, prompt: '长任务 A' });
      runtime.startRun({ sessionId: 'sessionB', projectRoot: ws, cfg: { model: 'gpt-4o' }, prompt: '独立任务 B' });

      const activeList = runtime.listRuns();
      assert.equal(activeList.length, 2);

      await sleep(20);
      const ab = runtime.abortRun('sessionA');
      assert.equal(ab.ok, true);

      const [stateA, stateB] = await Promise.all([
        runtime.waitForRun('sessionA'),
        runtime.waitForRun('sessionB'),
      ]);

      assert.equal(stateA.status, 'aborted');
      assert.equal(stateB.status, 'done');
      assert.equal(stateB.finalText, 'sessionB 独立成功完成');

      await runtime.disposeAll();
    });

    // ── 10. read_image 多模态注入 + injectMyideRules:false 仍保留核心提示词 ─
    await test('read_image 附带 media 并注入多模态图像块，且 injectMyideRules=false 保留核心提示词', async () => {
      const { ws, ckptDir, memDir } = makeSubDirs('case10');
      fs.writeFileSync(path.join(ws, 'AGENTS.md'), 'SECRET_RULE_MARKER', 'utf8');
      // 1x1 透明 PNG
      const pngBytes = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
        'base64'
      );
      fs.writeFileSync(path.join(ws, 'pixel.png'), pngBytes);

      const events = [];
      let call = 0;
      let sawImageBlockInRound2 = false;
      let systemPromptText = '';

      const mockAiService = {
        getModelContextWindow,
        async chatStream(_cfg, messages) {
          call++;
          if (call === 1) {
            systemPromptText = messages[0].content;
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [{ id: 'img1', name: 'read_image', args: { path: 'pixel.png' } }],
            };
          }
          sawImageBlockInRound2 = messages.some(
            m => m.role === 'user' && Array.isArray(m.content) && m.content.some(b => b.type === 'image_url' && String(b.image_url?.url).startsWith('data:image/png;base64,'))
          );
          return { ok: true, status: 'completed', content: '已看到图片', toolCalls: [] };
        },
      };

      const runtime = createStandardAgentRuntime({
        aiService: mockAiService,
        checkpointStore: createCheckpointStore({ baseDir: ckptDir }),
        memoryStore: createMemoryStore({ baseDir: memDir }),
        shellJobs: createShellJobManager(),
        emitEvent: ev => events.push(ev),
      });

      runtime.startRun({
        sessionId: 'sess-img',
        projectRoot: ws,
        cfg: { model: 'gpt-4o', injectMyideRules: false },
        prompt: '查看 pixel.png',
      });

      const finalState = await runtime.waitForRun('sess-img');
      assert.equal(finalState.status, 'done');
      assert.equal(sawImageBlockInRound2, true);
      assert.match(systemPromptText, /KiraKira/);
      assert.equal(systemPromptText.includes('SECRET_RULE_MARKER'), false);

      const imgEnd = events.find(e => e.type === 'tool_end' && e.name === 'read_image');
      assert.ok(imgEnd && imgEnd.media && imgEnd.media.kind === 'image');
      assert.equal(imgEnd.media.mimeType, 'image/png');

      await runtime.disposeAll();
    });

    // ── 11. 同步主进程权威权限：allowPaths / wipe / full / deny ───────────
    await test('同步主进程权威权限（写入）：allowPaths 免审批、auto 清空文件仍触发危险审批、full 全免、deny 拒绝', async () => {
      const { ws, ckptDir, memDir } = makeSubDirs('case11');
      fs.mkdirSync(path.join(ws, 'docs'), { recursive: true });
      fs.writeFileSync(path.join(ws, 'docs', 'keep.md'), 'non-empty-content\n', 'utf8');
      fs.writeFileSync(path.join(ws, 'secret.txt'), 'secret-data\n', 'utf8');

      let currentPolicy = {
        config: { permWrite: 'confirm', permRun: 'confirm', allowPaths: ['docs/**'], denyCmds: [] },
        permissions: { write: false, run: false, cmds: [] },
      };

      const events = [];
      let call = 0;
      const mockAiService = {
        getModelContextWindow,
        async chatStream() {
          call++;
          if (call === 1) {
            // 1) confirm 模式下，allowPaths 命中 docs/new.md -> 直接免审批写入
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [{ id: 'aw1', name: 'write_file', args: { path: 'docs/new.md', content: 'allowed via glob' } }],
            };
          }
          if (call === 2) {
            // 2) confirm 模式下，非白名单文件 other.txt -> 必须触发审批
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [{ id: 'aw2', name: 'write_file', args: { path: 'other.txt', content: 'need confirm' } }],
            };
          }
          if (call === 3) {
            // 3) 切换为 permWrite=auto 后清空已有非空文件 -> 仍必须触发危险审批
            currentPolicy = {
              config: { permWrite: 'auto', permRun: 'confirm', allowPaths: [], denyCmds: [] },
              permissions: { write: true, run: false, cmds: [] },
            };
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [{ id: 'aw3', name: 'write_file', args: { path: 'docs/keep.md', content: '   ' } }],
            };
          }
          if (call === 4) {
            // 4) 切换为 permWrite=full 后清空已有非空文件 -> 跳过确认直接执行
            currentPolicy = {
              config: { permWrite: 'full', permRun: 'confirm', allowPaths: [], denyCmds: [] },
              permissions: { write: false, run: false, cmds: [] },
            };
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [{ id: 'aw4', name: 'write_file', args: { path: 'docs/keep.md', content: '' } }],
            };
          }
          if (call === 5) {
            // 5) 切换为 permWrite=deny -> 直接拒绝，不弹审批
            currentPolicy = {
              config: { permWrite: 'deny', permRun: 'confirm', allowPaths: ['**'], denyCmds: [] },
              permissions: { write: true, run: false, cmds: [] },
            };
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [{ id: 'aw5', name: 'write_file', args: { path: 'blocked.txt', content: 'nope' } }],
            };
          }
          return { ok: true, status: 'completed', content: '写入权威权限测试完成', toolCalls: [] };
        },
      };

      const runtime = createStandardAgentRuntime({
        aiService: mockAiService,
        checkpointStore: createCheckpointStore({ baseDir: ckptDir }),
        memoryStore: createMemoryStore({ baseDir: memDir }),
        shellJobs: createShellJobManager(),
        readAuthorityPolicy: () => currentPolicy,
        emitEvent: ev => events.push(ev),
      });

      runtime.startRun({
        sessionId: 'sess-auth-write',
        projectRoot: ws,
        cfg: { model: 'gpt-4o', filePolicy: 'auto' }, // 权威策略应覆盖 cfg
        prompt: '测试写入权威权限',
      });

      // aw1 应自动放行，直接等到 aw2 的审批
      const apr2 = await waitForEvent(events, e => e.type === 'approval_request' && e.callId === 'aw2');
      assert.equal(apr2.danger, false);
      assert.equal(events.some(e => e.type === 'approval_request' && e.callId === 'aw1'), false);
      runtime.resolveApproval('sess-auth-write', apr2.approvalId, { approved: true });

      // aw3 在 auto 下清空文件仍触发危险审批，拒绝之
      const apr3 = await waitForEvent(events, e => e.type === 'approval_request' && e.callId === 'aw3');
      assert.equal(apr3.danger, true);
      runtime.resolveApproval('sess-auth-write', apr3.approvalId, { approved: false, reason: '禁止清空' });

      const finalState = await runtime.waitForRun('sess-auth-write');
      assert.equal(finalState.status, 'done');
      assert.equal(fs.readFileSync(path.join(ws, 'docs', 'new.md'), 'utf8'), 'allowed via glob');
      assert.equal(fs.readFileSync(path.join(ws, 'other.txt'), 'utf8'), 'need confirm');
      // aw4 在 full 下跳过审批完成清空
      assert.equal(events.some(e => e.type === 'approval_request' && e.callId === 'aw4'), false);
      assert.equal(fs.readFileSync(path.join(ws, 'docs', 'keep.md'), 'utf8'), '');
      // aw5 在 deny 下直接被拒且未落盘
      assert.equal(events.some(e => e.type === 'approval_request' && e.callId === 'aw5'), false);
      assert.equal(fs.existsSync(path.join(ws, 'blocked.txt')), false);
      const aw5End = events.find(e => e.type === 'tool_end' && e.callId === 'aw5');
      assert.equal(aw5End.ok, false);
      assert.equal(aw5End.denied, true);

      await runtime.disposeAll();
    });

    // ── 12. 同步主进程权威权限：permissions.cmds / denyCmds / full / deny ─
    await test('同步主进程权威权限（命令）：permissions.cmds 词边界放行、denyCmds 强制危险审批、full 全免、deny 拒绝', async () => {
      const { ws, ckptDir, memDir } = makeSubDirs('case12');
      const executedCmds = [];
      const mockShellJobs = {
        async runCommand({ command }) {
          executedCmds.push(command);
          return { ok: true, status: 'completed', exitCode: 0, stdout: 'RAN:' + command, stderr: '', durationMs: 5 };
        },
        async disposeAll() {},
      };

      let currentPolicy = {
        config: { permWrite: 'auto', permRun: 'confirm', allowPaths: [], denyCmds: ['npm publish'] },
        permissions: { write: false, run: false, cmds: ['node'] },
      };

      const events = [];
      let call = 0;
      const mockAiService = {
        getModelContextWindow,
        async chatStream() {
          call++;
          if (call === 1) {
            // 1) permissions.cmds 包含 'node' -> 'node -v' 免审批
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [{ id: 'ac1', name: 'run_command', args: { command: 'node -v' } }],
            };
          }
          if (call === 2) {
            // 2) 词边界保护：'nodeevil -v' 不应匹配 'node' -> 必须触发审批
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [{ id: 'ac2', name: 'run_command', args: { command: 'nodeevil -v' } }],
            };
          }
          if (call === 3) {
            // 3) 即使 permRun=auto 且 permissions.run=true，命中 denyCmds 仍强制危险审批
            currentPolicy = {
              config: { permWrite: 'auto', permRun: 'auto', allowPaths: [], denyCmds: ['npm publish'] },
              permissions: { write: false, run: true, cmds: ['npm'] },
            };
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [{ id: 'ac3', name: 'run_command', args: { command: 'npm publish --access public' } }],
            };
          }
          if (call === 4) {
            // 4) permRun=full -> 完全跳过确认（包括黑名单与危险命令）
            currentPolicy = {
              config: { permWrite: 'auto', permRun: 'full', allowPaths: [], denyCmds: ['npm publish'] },
              permissions: { write: false, run: false, cmds: [] },
            };
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [{ id: 'ac4', name: 'run_command', args: { command: 'npm publish --dry-run' } }],
            };
          }
          if (call === 5) {
            // 5) permRun=deny -> 直接拒绝
            currentPolicy = {
              config: { permWrite: 'auto', permRun: 'deny', allowPaths: [], denyCmds: [] },
              permissions: { write: false, run: true, cmds: ['node'] },
            };
            return {
              ok: true,
              status: 'completed',
              content: '',
              toolCalls: [{ id: 'ac5', name: 'run_command', args: { command: 'node -e 1' } }],
            };
          }
          return { ok: true, status: 'completed', content: '命令权威权限测试完成', toolCalls: [] };
        },
      };

      const runtime = createStandardAgentRuntime({
        aiService: mockAiService,
        checkpointStore: createCheckpointStore({ baseDir: ckptDir }),
        memoryStore: createMemoryStore({ baseDir: memDir }),
        shellJobs: mockShellJobs,
        readAuthorityPolicy: () => currentPolicy,
        emitEvent: ev => events.push(ev),
      });

      runtime.startRun({
        sessionId: 'sess-auth-cmd',
        projectRoot: ws,
        cfg: { model: 'gpt-4o', cmdPolicy: 'auto' },
        prompt: '测试命令权威权限',
      });

      // ac1 应免审批，直接等到 ac2
      const apr2 = await waitForEvent(events, e => e.type === 'approval_request' && e.callId === 'ac2');
      assert.equal(apr2.danger, false);
      assert.equal(events.some(e => e.type === 'approval_request' && e.callId === 'ac1'), false);
      runtime.resolveApproval('sess-auth-cmd', apr2.approvalId, { approved: false });

      // ac3 命中 denyCmds，在 auto + rememberedRun 下仍强制危险审批
      const apr3 = await waitForEvent(events, e => e.type === 'approval_request' && e.callId === 'ac3');
      assert.equal(apr3.danger, true);
      runtime.resolveApproval('sess-auth-cmd', apr3.approvalId, { approved: false });

      const finalState = await runtime.waitForRun('sess-auth-cmd');
      assert.equal(finalState.status, 'done');
      assert.deepEqual(executedCmds, ['node -v', 'npm publish --dry-run']);
      assert.equal(events.some(e => e.type === 'approval_request' && e.callId === 'ac4'), false);
      assert.equal(events.some(e => e.type === 'approval_request' && e.callId === 'ac5'), false);
      const ac5End = events.find(e => e.type === 'tool_end' && e.callId === 'ac5');
      assert.equal(ac5End.ok, false);
      assert.equal(ac5End.denied, true);

      await runtime.disposeAll();
    });
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }

  console.log('结果: ' + passed + ' 通过, 0 失败');
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
