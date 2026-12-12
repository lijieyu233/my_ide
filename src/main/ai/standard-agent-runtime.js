'use strict';

// standard-agent-runtime.js —— KiraKira 主进程标准 AI Agent 状态机
// 支持多会话并发运行、只读工具智能并发、磁盘 Checkpoint、上下文自动压缩、
// 审批与交互提问挂起恢复、运行中插入（steer）/排队（queue）、只读子代理调研与 MCP/工作台按需工具包路由。

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const defaultAiService = require('./ai-service');
const { createSearchService, compileFilePattern } = require('../search/search-service');
const TextFormat = require('../files/text-format');
const {
  CORE_TOOL_MAP,
  TOOLKIT_CATALOG,
  getToolsForSession,
  isReadOnlyTool,
  buildToolkitSummaryPrompt,
  parseMcpToolName,
  listToolkitDomains,
  getToolkit,
} = require('./ai-tool-router');
const {
  sanitizeHistory,
  shouldCompact,
  compactMessages,
} = require('./ai-compaction');
const { createCheckpointStore, writeFileAtomic } = require('./ai-checkpoint');
const { createMcpManager } = require('./ai-mcp-client');
const defaultSkillsMemory = require('./ai-skills-memory');
const defaultWebTools = require('./ai-web-tools');
const { createShellJobManager } = require('./ai-shell-jobs');

const DEFAULT_MAX_ROUNDS = 30;
const MAX_READ_CONCURRENCY = 6;
const MAX_READ_FILE_LINES = 500;
const MAX_READ_FILE_CHARS = 40000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_EDIT_PREVIEW_BYTES = 200 * 1024;
const MAX_SUBAGENT_ROUNDS = 8;

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  '.ui-check-trash',
  'coverage',
  '__pycache__',
  '.next',
  '.nuxt',
  '.cache',
]);

const IMAGE_MIME_BY_EXT = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
});

const SUBAGENT_TOOL_NAMES = new Set([
  'read_file',
  'glob_files',
  'search_files',
  'list_files',
  'read_image',
  'web_search',
  'web_fetch',
]);

const WORKBENCH_TOOL_SET = new Set();
for (const tk of Object.values(TOOLKIT_CATALOG)) {
  for (const t of tk.tools) {
    if (t?.function?.name) WORKBENCH_TOOL_SET.add(t.function.name);
  }
}

// ── 路径边界与文件工具辅助 ───────────────────────────────────────────────

function canonicalizePath(targetPath) {
  const resolved = path.resolve(targetPath);
  try {
    return fs.realpathSync(resolved);
  } catch (err) {
    if (err.code !== 'ENOENT') return resolved;
    const parent = path.dirname(resolved);
    if (parent === resolved) return resolved;
    return path.join(canonicalizePath(parent), path.basename(resolved));
  }
}

function toPosixPath(p) {
  return String(p || '').split(path.sep).join('/');
}

function samePath(a, b) {
  const ca = canonicalizePath(a);
  const cb = canonicalizePath(b);
  return process.platform === 'win32'
    ? ca.toLowerCase() === cb.toLowerCase()
    : ca === cb;
}

function resolveProjectPath(projectRoot, rawPath, { allowRoot = false } = {}) {
  if (!projectRoot || typeof projectRoot !== 'string') {
    throw Object.assign(new Error('当前未打开项目工作区，无法访问本地文件'), { code: 'NO_PROJECT' });
  }
  const str = String(rawPath ?? '').trim();
  if (str.includes('\0')) {
    throw Object.assign(new Error('路径包含非法空字符'), { code: 'INVALID_PATH' });
  }
  const rootCanon = canonicalizePath(projectRoot);
  if (!str || str === '.' || str === './') {
    if (!allowRoot) {
      throw Object.assign(new Error('请提供具体的文件相对路径'), { code: 'INVALID_PATH' });
    }
    return { absPath: rootCanon, relPath: '', rootAbs: rootCanon };
  }

  const candidate = path.isAbsolute(str) ? path.resolve(str) : path.resolve(rootCanon, str);
  const targetCanon = canonicalizePath(candidate);
  const rootCmp = process.platform === 'win32' ? rootCanon.toLowerCase() : rootCanon;
  const targetCmp = process.platform === 'win32' ? targetCanon.toLowerCase() : targetCanon;
  const relCmp = path.relative(rootCmp, targetCmp);

  if (relCmp.startsWith('..') || path.isAbsolute(relCmp)) {
    throw Object.assign(new Error(`目标路径超出项目根目录范围，已拦截: ${rawPath}`), { code: 'PATH_OUTSIDE_PROJECT' });
  }
  if (!relCmp && !allowRoot) {
    throw Object.assign(new Error('目标路径不能是项目根目录本身'), { code: 'INVALID_PATH' });
  }
  const relDisplay = relCmp ? toPosixPath(path.relative(rootCanon, targetCanon)) : '';
  return { absPath: targetCanon, relPath: relDisplay, rootAbs: rootCanon };
}

function normalizePolicy(raw, fallback = 'auto') {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'deny') return 'deny';
  if (v === 'ask' || v === 'confirm') return 'ask';
  if (v === 'full') return 'full';
  if (v === 'auto') return 'auto';
  return fallback;
}

function matchAllowPathGlob(pattern, relPath) {
  const p = String(pattern || '').replace(/\\/g, '/').replace(/^\.\//, '').trim();
  if (!p) return false;
  const escape = text => text.replace(/[\\^$.|?+()[\]{}]/g, '\\$&');
  const rx = '^' + p.split('**').map(part => part.split('*').map(escape).join('[^/]*')).join('.*') + '$';
  return new RegExp(rx).test(String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, ''));
}

// 与 ai-tool-authority.js 保持一致：命令前缀按词边界匹配，避免记住 node 时误放行 nodeevil
function matchCommandPrefix(command, allowedPrefix) {
  const cmd = String(command || '').trim();
  const pref = String(allowedPrefix || '').trim();
  if (!cmd || !pref) return false;
  return cmd === pref || (cmd.startsWith(pref) && /\s/.test(cmd[pref.length] || ''));
}

function isDeniedCommand(command, denyCmds) {
  if (!Array.isArray(denyCmds) || !denyCmds.length) return false;
  const lower = String(command || '').trim().toLowerCase();
  if (!lower) return false;
  return denyCmds.some(item => {
    const p = String(item || '').trim().toLowerCase();
    return Boolean(p) && lower.startsWith(p);
  });
}

function normalizeMode(raw) {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'ask' || v === 'plan' || v === 'agent') return v;
  return 'agent';
}

function clampMaxRounds(value, fallback = DEFAULT_MAX_ROUNDS) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(1, Math.min(100, Math.floor(n)));
}

// ── 高危破坏命令识别（即使 auto 策略也强制审批） ─────────────────────────

function isDangerousCommand(command) {
  const raw = String(command || '').trim();
  if (!raw) return false;
  const lower = raw.toLowerCase();

  // 常见不可逆删除 / 格式化 / 分区 / 系统破坏模式
  const dangerousPatterns = [
    /(?:^|[;&|]\s*)rm\s+[^\n;|&]*-(?:[a-z]*r[a-z]*f|[a-z]*f[a-z]*r)\b/i,
    /\brm\s+[^\n;|&]*\s+(?:\/|~\/?|\*|[a-z]:\\?)(?:\s|$)/i,
    /(?:^|[;&|]\s*)format(?:\.com)?\s+/i,
    /(?:^|[;&|]\s*)(?:diskpart|mkfs(?:\.[a-z0-9]+)?|fdisk|parted)\b/i,
    /\bdd\s+[^\n;|&]*\bof=\/dev\//i,
    />\s*\/dev\/sd[a-z]/i,
    /\bremove-item\b[^\n;|&]*(?:-recurse|-r)\b[^\n;|&]*(?:-force|-fo)\b/i,
    /\bremove-item\b[^\n;|&]*(?:-force|-fo)\b[^\n;|&]*(?:-recurse|-r)\b/i,
    /\b(?:del|erase|rd|rmdir)\b[^\n;|&]*\/[sq]\b/i,
    /(?:^|[;&|]\s*)(?:shutdown|reboot|poweroff|halt)\b/i,
    /\bgit\s+reset\s+--hard\b/i,
    /\bgit\s+clean\s+-[a-z]*f/i,
    /\bgit\s+push\s+(?:[^\n;|&]*\s)?(?:--force|-f)\b/i,
    /\breg\s+delete\b/i,
  ];
  return dangerousPatterns.some(re => re.test(lower));
}

// ── 行级 Diff 统计（用于 edit 事件与 Checkpoint 记录） ───────────────────

function splitLinesForDiff(text) {
  if (!text) return [];
  return String(text).replace(/\r\n/g, '\n').split('\n');
}

function computeLineDiffStats(beforeText, afterText) {
  if (beforeText === afterText) return { additions: 0, deletions: 0 };
  const a = splitLinesForDiff(beforeText);
  const b = splitLinesForDiff(afterText);

  let start = 0;
  const minLen = Math.min(a.length, b.length);
  while (start < minLen && a[start] === b[start]) start++;

  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }

  const midA = a.slice(start, endA + 1);
  const midB = b.slice(start, endB + 1);
  if (!midA.length) return { additions: midB.length, deletions: 0 };
  if (!midB.length) return { additions: 0, deletions: midA.length };

  // 中段规模适中时用精确 LCS，极大文件退化为 O(n+m) 多重集合差值
  if (midA.length * midB.length <= 200000) {
    const m = midA.length;
    const n = midB.length;
    let prev = new Uint32Array(n + 1);
    let curr = new Uint32Array(n + 1);
    for (let i = 1; i <= m; i++) {
      const lineA = midA[i - 1];
      for (let j = 1; j <= n; j++) {
        if (lineA === midB[j - 1]) curr[j] = prev[j - 1] + 1;
        else curr[j] = prev[j] >= curr[j - 1] ? prev[j] : curr[j - 1];
      }
      const tmp = prev;
      prev = curr;
      curr = tmp;
      curr.fill(0);
    }
    const lcs = prev[n];
    return { additions: n - lcs, deletions: m - lcs };
  }

  const freq = new Map();
  for (const line of midA) freq.set(line, (freq.get(line) || 0) + 1);
  let matched = 0;
  for (const line of midB) {
    const c = freq.get(line) || 0;
    if (c > 0) {
      matched++;
      freq.set(line, c - 1);
    }
  }
  return { additions: midB.length - matched, deletions: midA.length - matched };
}

function buildDiffSummary(beforeText, afterText) {
  const beforeLines = splitLinesForDiff(beforeText).length;
  const afterLines = splitLinesForDiff(afterText).length;
  const { additions, deletions } = computeLineDiffStats(beforeText, afterText);
  return `原 ${beforeLines} 行 -> 新 ${afterLines} 行（+${additions} / -${deletions}，文件超过 200KB 已省略全文预览）`;
}

// ── 多模态用户消息构造 ───────────────────────────────────────────────────

function buildUserMessage(text, attachments) {
  const str = String(text ?? '');
  const list = Array.isArray(attachments) ? attachments : [];
  const imageBlocks = [];
  const textAttachments = [];

  for (const att of list) {
    if (!att || typeof att !== 'object') continue;
    const url = att.dataUrl || att.url || att.image_url?.url || '';
    if ((att.type === 'image' || att.type === 'image_url' || String(url).startsWith('data:image/')) && url) {
      imageBlocks.push({ type: 'image_url', image_url: { url: String(url) } });
    } else if (typeof att.text === 'string' && att.text) {
      const label = att.name || att.path || '附件';
      textAttachments.push(`[附件: ${label}]\n${att.text}`);
    }
  }

  const mergedText = textAttachments.length
    ? (str ? `${str}\n\n${textAttachments.join('\n\n')}` : textAttachments.join('\n\n'))
    : str;

  if (!imageBlocks.length) {
    return { role: 'user', content: mergedText };
  }

  const blocks = [];
  if (mergedText) blocks.push({ type: 'text', text: mergedText });
  blocks.push(...imageBlocks);
  return { role: 'user', content: blocks };
}

function accumulateUsage(total, usage) {
  if (!usage || typeof usage !== 'object') return;
  const p = Number(usage.promptTokens ?? usage.prompt_tokens ?? 0) || 0;
  const c = Number(usage.completionTokens ?? usage.completion_tokens ?? 0) || 0;
  const t = Number(usage.totalTokens ?? (p + c)) || 0;
  const hit = Number(usage.cachedTokens ?? usage.cache_hit ?? 0) || 0;
  const write = Number(usage.cacheWriteTokens ?? 0) || 0;
  total.promptTokens += p;
  total.completionTokens += c;
  total.totalTokens += t;
  total.cachedTokens += hit;
  total.cacheWriteTokens += write;
}

// ── System Prompt 组装 ───────────────────────────────────────────────────

function assembleSystemPrompt({ projectRoot, mode, cfg, skills, rules, memoryText, mcpServers }) {
  const sections = [];

  sections.push([
    '你是 KiraKira 内置的标准 AI 编程助手（Standard Agent）。请始终使用清晰、简洁的简体中文回复（代码与标识符保持原样）。',
    '',
    '核心工作准则：',
    '1. 先读后改：修改任何文件前，先通过 `read_file`、`search_files`、`glob_files` 或 `list_files` 确认准确上下文，严禁凭空猜测文件内容或行号。',
    '2. 精准局部编辑：修改已有文件时优先使用 `replace_edit`（支持单次替换或批量 `edits[]` 原子修改），仅在新建文件或大幅重写时使用 `write_file`。',
    '3. 关键决策主动确认：遇到需求存在明显歧义、多方案权衡或高风险变更时，调用 `ask_user` 向用户明确提问，不要擅自假设。',
    '4. 复杂任务拆解跟踪：涉及多步骤开发或排查时，使用 `todo_write` 维护结构化目标与进度清单，并随推进及时更新状态。',
    '5. 严禁虚构事实：如实汇报工具返回的文件路径、命令输出与报错信息，不编造未执行过的验证结论。',
  ].join('\n'));

  const modeDescriptions = {
    ask: '当前处于 **问答模式（Ask / 只读）**：仅可使用只读工具查阅代码与网页，禁止修改文件或执行命令。',
    plan: '当前处于 **规划模式（Plan / 只读）**：严禁写入/修改任何文件或执行 Shell 命令。请充分调研代码，必要时用 `ask_user` 澄清、`todo_write` 梳理步骤或 `spawn_subagent` 并行只读调研，最终输出清晰、可执行的结构化实施计划。',
    agent: '当前处于 **执行模式（Agent）**：可自主读写项目文件、运行验证命令，并按需调用 `activate_toolkit` 激活工作台扩展工具包或 MCP 工具。',
  };

  sections.push([
    '## 当前工作区与运行模式',
    projectRoot ? `- 项目根目录：\`${projectRoot}\`` : '- 项目根目录：未打开项目（仅可使用无项目依赖的对话/网页/工具）',
    `- ${modeDescriptions[mode] || modeDescriptions.agent}`,
  ].join('\n'));

  if (cfg?.injectMyideRules !== false && rules && rules.text) {
    sections.push('## 项目规则\n' + rules.text);
  }

  if (Array.isArray(skills) && skills.length > 0) {
    const skillLines = [
      '## 可用技能（Skills）',
      '当任务与以下技能高度相关时，请先调用 `read_file` 按需读取对应 `SKILL.md` 全文并遵循其流程：',
    ];
    for (const s of skills) {
      const tag = `${s.scope === 'project' ? '项目级' : '全局'}${s.synced && s.source ? `/${s.source}` : ''}`;
      skillLines.push(`- **${s.name}**（${tag}）：${s.description || '无描述'}［路径：\`${s.path}\`］`);
    }
    sections.push(skillLines.join('\n'));
  }

  if (memoryText) {
    sections.push('## 项目长期记忆\n' + memoryText);
  }

  const toolkitSummary = buildToolkitSummaryPrompt(mcpServers);
  if (toolkitSummary) {
    sections.push('## 扩展工作台与 MCP 工具包\n' + toolkitSummary);
  }

  if (cfg?.systemPromptExtra && String(cfg.systemPromptExtra).trim()) {
    sections.push('## 附加指令\n' + String(cfg.systemPromptExtra).trim());
  }

  return sections.join('\n\n');
}

// ── 并发池执行（保持结果顺序与原列表严格一致） ─────────────────────────

async function runWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const limit = Math.max(1, Math.min(concurrency, items.length));

  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => next()));
  return results;
}

// ── 工厂函数：createStandardAgentRuntime ─────────────────────────────────

function createStandardAgentRuntime(deps = {}) {
  const aiService = deps.aiService || defaultAiService;
  const searchService = deps.searchService || createSearchService();
  const checkpointStore = deps.checkpointStore || createCheckpointStore();
  const mcpManager = deps.mcpManager || createMcpManager({ fetcher: deps.fetcher });
  const memoryStore = deps.memoryStore || defaultSkillsMemory.createMemoryStore();
  const shellJobs = deps.shellJobs || createShellJobManager();
  const webTools = deps.webTools || defaultWebTools;
  const skillsModule = deps.skillsModule || defaultSkillsMemory;
  const emitEventCb = typeof deps.emitEvent === 'function' ? deps.emitEvent : () => {};
  const dispatchRendererTool = typeof deps.dispatchRendererTool === 'function' ? deps.dispatchRendererTool : null;
  const readAuthorityPolicy = typeof deps.readAuthorityPolicy === 'function' ? deps.readAuthorityPolicy : null;
  const fetcher = deps.fetcher;

  // sessionId -> runState
  const runs = new Map();

  // 合并主进程权威权限存储（若挂载）与本次 run.cfg，保证策略口径单一权威
  function resolveEffectivePolicy(run) {
    let auth = null;
    if (readAuthorityPolicy) {
      try {
        auth = readAuthorityPolicy(run.projectRoot || '');
      } catch {
        auth = null;
      }
    }
    const authCfg = auth && auth.config && typeof auth.config === 'object' ? auth.config : null;
    const authPerms = auth && auth.permissions && typeof auth.permissions === 'object' ? auth.permissions : null;

    const rawWrite = authCfg?.permWrite ?? authCfg?.write ?? run.cfg?.permWrite ?? run.cfg?.filePolicy;
    const rawRun = authCfg?.permRun ?? authCfg?.run ?? run.cfg?.permRun ?? run.cfg?.cmdPolicy;

    const writeMode = normalizePolicy(rawWrite, 'auto');
    const runMode = normalizePolicy(rawRun, 'ask');

    const allowPaths = Array.isArray(authCfg?.allowPaths)
      ? authCfg.allowPaths
      : (Array.isArray(run.cfg?.allowPaths) ? run.cfg.allowPaths : []);
    const denyCmds = Array.isArray(authCfg?.denyCmds)
      ? authCfg.denyCmds
      : (Array.isArray(authCfg?.denyCommands)
        ? authCfg.denyCommands
        : (Array.isArray(run.cfg?.denyCmds) ? run.cfg.denyCmds : []));

    const rememberedWrite = Boolean(authPerms?.write);
    const rememberedRun = Boolean(authPerms?.run);
    const allowedCmds = Array.isArray(authPerms?.cmds)
      ? authPerms.cmds
      : (Array.isArray(authPerms?.commands) ? authPerms.commands : []);

    return {
      writeMode,
      runMode,
      allowPaths,
      denyCmds,
      rememberedWrite,
      rememberedRun,
      allowedCmds,
      yolo: Boolean(run.cfg?.yolo),
    };
  }

  function emit(event) {
    try {
      emitEventCb({ timestamp: Date.now(), ...event });
    } catch {
      // 事件接收端异常绝不中断主状态机
    }
  }

  function setStatus(run, nextStatus) {
    const prevStatus = run.status;
    if (prevStatus === nextStatus) return;
    run.status = nextStatus;
    run.updatedAt = Date.now();
    emit({
      type: 'status_change',
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      status: nextStatus,
      prevStatus,
    });
  }

  function emitQueueUpdate(run) {
    emit({
      type: 'queue_update',
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      queue: run.queue.map(q => ({ id: q.id, text: q.text, createdAt: q.createdAt })),
    });
  }

  function ensureCheckpointTurn(run) {
    if (!run.projectRoot || !checkpointStore) return null;
    if (!run.checkpointTurnCtx) {
      run.checkpointTurnCtx = checkpointStore.beginTurn({
        projectRoot: run.projectRoot,
        sessionId: run.sessionId,
        turnId: run.turnId,
        userMsgId: run.userMsgId || null,
        label: run.turnLabel || '',
      });
    }
    return run.checkpointTurnCtx;
  }

  function formatContextWindow(run) {
    if (typeof aiService.getModelContextWindow === 'function') {
      return aiService.getModelContextWindow(run.cfg?.model, run.cfg?.customContextWindow || run.cfg?.contextWindow);
    }
    return 64000;
  }

  // ── 审批等待与提问等待 ─────────────────────────────────────────────────

  function waitWithAbort(signal, setup) {
    if (signal?.aborted) {
      return Promise.reject(Object.assign(new Error('运行已中止'), { name: 'AbortError' }));
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(Object.assign(new Error('运行已中止'), { name: 'AbortError' }));
      };
      let teardown = null;
      const cleanup = () => {
        if (signal) {
          try { signal.removeEventListener('abort', onAbort); } catch {}
        }
        if (typeof teardown === 'function') {
          try { teardown(); } catch {}
          teardown = null;
        }
      };
      const doneResolve = val => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      };
      const doneReject = err => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      teardown = setup(doneResolve, doneReject);
    });
  }

  async function requestApproval(run, { callId, kind, toolName, summary, detail, danger = false }) {
    const approvalId = 'apr_' + randomUUID().replace(/-/g, '').slice(0, 12);
    const prevStatus = run.status;
    setStatus(run, 'waiting_approval');

    emit({
      type: 'approval_request',
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      callId,
      approvalId,
      kind,
      toolName,
      summary,
      detail,
      danger: Boolean(danger),
    });

    try {
      const decision = await waitWithAbort(run.abortController.signal, (resolve, reject) => {
        run.pendingApproval = {
          approvalId,
          callId,
          kind,
          toolName,
          summary,
          detail,
          danger: Boolean(danger),
          createdAt: Date.now(),
          resolve,
          reject,
        };
        return () => {
          if (run.pendingApproval && run.pendingApproval.approvalId === approvalId) {
            run.pendingApproval = null;
          }
        };
      });

      const approved = typeof decision === 'boolean' ? decision : Boolean(decision && decision.approved === true);
      const scope = (decision && typeof decision === 'object' && decision.scope) || 'once';
      const reason = (decision && typeof decision === 'object' && decision.reason) ? String(decision.reason) : '';

      if (approved && scope === 'session' && !danger) {
        if (kind === 'write') run.sessionApprovedWrite = true;
        if (kind === 'command') run.sessionApprovedCmd = true;
      }

      if (!run.abortController.signal.aborted && run.status === 'waiting_approval') {
        setStatus(run, prevStatus === 'waiting_approval' ? 'running' : prevStatus);
      }

      emit({
        type: 'approval_resolved',
        sessionId: run.sessionId,
        runId: run.runId,
        turnId: run.turnId,
        callId,
        approvalId,
        approved,
        scope,
        reason,
      });

      return { approved, scope, reason };
    } catch (err) {
      if (run.pendingApproval && run.pendingApproval.approvalId === approvalId) {
        run.pendingApproval = null;
      }
      throw err;
    }
  }

  // ── 原生工具实现 ───────────────────────────────────────────────────────

  function isWhitelistedSkillPath(run, rawPath) {
    if (!rawPath || !Array.isArray(run.discoveredSkills) || !run.discoveredSkills.length) return null;
    const candidate = path.isAbsolute(String(rawPath)) ? String(rawPath) : null;
    if (!candidate) return null;
    for (const s of run.discoveredSkills) {
      if (s && s.path && samePath(candidate, s.path)) {
        return s;
      }
    }
    return null;
  }

  async function toolReadFile(run, args) {
    const rawPath = String(args?.path || '').trim();
    if (!rawPath) return { ok: false, text: '缺少必填参数 path' };

    const skillMatch = isWhitelistedSkillPath(run, rawPath);
    let absPath;
    let relPath;
    if (skillMatch) {
      absPath = skillMatch.path;
      relPath = skillMatch.path;
    } else {
      const resolved = resolveProjectPath(run.projectRoot, rawPath, { allowRoot: false });
      absPath = resolved.absPath;
      relPath = resolved.relPath;
    }

    let stat;
    try {
      stat = await fs.promises.stat(absPath);
    } catch (err) {
      return { ok: false, text: `无法读取文件 ${relPath}: ${err.code === 'ENOENT' ? '文件不存在' : err.message}` };
    }
    if (!stat.isFile()) {
      return { ok: false, text: `目标不是普通文件: ${relPath}` };
    }
    if (stat.size > 8 * 1024 * 1024) {
      return { ok: false, text: `文件 ${relPath} 过大（${stat.size} 字节，上限 8MB），请改用搜索工具定位片段` };
    }

    const bytes = await fs.promises.readFile(absPath);
    const decoded = TextFormat.decodeText(bytes);
    if (decoded.binary) {
      return { ok: false, text: `文件 ${relPath} 为二进制文件（${stat.size} 字节）；若是图片请改用 read_image` };
    }

    const allLines = decoded.content.replace(/\r\n/g, '\n').split('\n');
    const totalLines = allLines.length;
    const startLine = Number.isInteger(args?.start_line) && args.start_line >= 1 ? args.start_line : 1;
    const requestedEnd = Number.isInteger(args?.end_line) && args.end_line >= startLine
      ? Math.min(args.end_line, totalLines)
      : Math.min(totalLines, startLine + MAX_READ_FILE_LINES - 1);

    if (startLine > totalLines) {
      return { ok: true, text: `文件 ${relPath} 共 ${totalLines} 行，请求的起始行 ${startLine} 超出范围。` };
    }

    const outLines = [];
    let chars = 0;
    let actualEnd = startLine - 1;
    let truncated = false;

    for (let ln = startLine; ln <= requestedEnd; ln++) {
      const formatted = `${ln} | ${allLines[ln - 1]}`;
      if (outLines.length >= MAX_READ_FILE_LINES || (chars + formatted.length + 1 > MAX_READ_FILE_CHARS && outLines.length > 0)) {
        truncated = true;
        break;
      }
      outLines.push(formatted);
      chars += formatted.length + 1;
      actualEnd = ln;
    }

    if (actualEnd < totalLines && !(Number.isInteger(args?.end_line) && actualEnd >= args.end_line)) {
      truncated = true;
    }

    let header = `[${relPath}] 第 ${startLine}-${actualEnd} 行（共 ${totalLines} 行）`;
    let body = outLines.join('\n');
    if (truncated && actualEnd < totalLines) {
      body += `\n...（已截断，剩余第 ${actualEnd + 1}-${totalLines} 行，可用 start_line=${actualEnd + 1} 继续分段读取）`;
    }
    return { ok: true, text: `${header}\n${body}` };
  }

  async function toolGlobFiles(run, args) {
    const pattern = String(args?.pattern || '').trim();
    if (!pattern) return { ok: false, text: '缺少必填参数 pattern' };

    const { absPath: baseDir, rootAbs } = resolveProjectPath(run.projectRoot, args?.path || '.', { allowRoot: true });
    const maxResults = Math.max(1, Math.min(500, Number(args?.max_results) || 200));
    const matcher = compileFilePattern(pattern);
    if (!matcher) return { ok: false, text: 'glob pattern 无效' };

    const allowDot = /(^|\/)\.[^/]/.test(pattern.replace(/\\/g, '/'));
    const matches = [];
    let truncated = false;

    async function walk(dir, depth) {
      if (truncated || run.abortController.signal.aborted || depth > 40) return;
      let entries;
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (truncated || run.abortController.signal.aborted) return;
        if (entry.isSymbolicLink()) continue;
        const name = entry.name;
        if (IGNORED_DIRS.has(name)) continue;
        if (!allowDot && name.startsWith('.')) continue;

        const full = path.join(dir, name);
        if (entry.isDirectory()) {
          await walk(full, depth + 1);
        } else if (entry.isFile()) {
          const relFromBase = toPosixPath(path.relative(baseDir, full));
          if (matcher(relFromBase)) {
            const relFromRoot = toPosixPath(path.relative(rootAbs, full));
            matches.push(relFromRoot);
            if (matches.length >= maxResults) {
              truncated = true;
              return;
            }
          }
        }
      }
    }

    await walk(baseDir, 0);
    matches.sort((a, b) => a.localeCompare(b));
    if (!matches.length) {
      return { ok: true, text: `未找到匹配 "${pattern}" 的文件。` };
    }
    let text = matches.join('\n');
    if (truncated) {
      text += `\n...（已达最大返回数 ${maxResults}，请缩小 path 或更精确的 pattern）`;
    }
    return { ok: true, text };
  }

  async function toolSearchFiles(run, args, callId) {
    const query = String(args?.query || '');
    if (!query || /[\r\n]/.test(query)) {
      return { ok: false, text: 'search_files 的 query 必须为非空单行字符串' };
    }

    const { absPath: searchRoot, rootAbs } = resolveProjectPath(run.projectRoot, args?.path || '.', { allowRoot: true });
    const maxResults = Math.max(1, Math.min(200, Number(args?.max_results) || 80));
    const contextLines = Math.max(0, Math.min(5, Number(args?.context_lines) || 0));
    const owner = `std:${run.sessionId}:${callId || randomUUID().slice(0, 8)}`;
    const requestId = 'sf-' + randomUUID().replace(/-/g, '').slice(0, 12);

    const onAbort = () => {
      try { searchService.cancel(owner, requestId).catch(() => {}); } catch {}
    };
    run.abortController.signal.addEventListener('abort', onAbort, { once: true });

    let res;
    try {
      res = await searchService.start(
        owner,
        {
          requestId,
          root: searchRoot,
          projectGeneration: 0,
          query,
          options: {
            regex: Boolean(args?.regex),
            caseSensitive: Boolean(args?.case_sensitive),
            filePattern: args?.file_pattern ? String(args.file_pattern) : undefined,
            contextLines,
            maxResults,
          },
        },
        null,
        false
      );
    } finally {
      run.abortController.signal.removeEventListener('abort', onAbort);
    }

    if (res?.errorCode === 'INVALID_REGEX' || (res?.doneReason === 'error' && res?.error && !res?.results?.length)) {
      return { ok: false, text: res.error || '搜索失败' };
    }

    const hits = Array.isArray(res?.results) ? res.results : [];
    if (!hits.length) {
      return { ok: true, text: `未搜索到 "${query}" 的匹配项。` };
    }

    const lines = [];
    for (const hit of hits) {
      const rel = hit.path ? toPosixPath(path.relative(rootAbs, hit.path)) : hit.file;
      if (contextLines > 0 && Array.isArray(hit.before)) {
        const startBefore = hit.line - hit.before.length;
        hit.before.forEach((bLine, idx) => {
          lines.push(`  ${rel}:${startBefore + idx} | ${bLine}`);
        });
      }
      lines.push(`${rel}:${hit.line}: ${hit.text}`);
      if (contextLines > 0 && Array.isArray(hit.after)) {
        hit.after.forEach((aLine, idx) => {
          lines.push(`  ${rel}:${hit.line + 1 + idx} | ${aLine}`);
        });
      }
      if (contextLines > 0) lines.push('---');
    }

    let text = `共命中 ${hits.length} 处${res.truncated ? '（已达上限或截断）' : ''}：\n${lines.join('\n')}`;
    if (text.length > 36000) {
      text = text.slice(0, 36000) + '\n...（搜索结果过长已截断）';
    }
    return { ok: true, text };
  }

  async function toolListFiles(run, args) {
    const { absPath: baseDir, relPath } = resolveProjectPath(run.projectRoot, args?.path || '.', { allowRoot: true });
    const maxDepth = Math.max(1, Math.min(6, Number(args?.depth) || 2));
    const maxEntries = 500;
    const out = [];
    let truncated = false;

    async function walk(dir, depth, indent) {
      if (truncated || run.abortController.signal.aborted) return;
      let entries;
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      for (const entry of entries) {
        if (truncated) return;
        const name = entry.name;
        if (IGNORED_DIRS.has(name)) continue;
        if (name.startsWith('.') && name !== '.myide' && !/^\.env($|\.)/.test(name)) continue;
        const isDir = entry.isDirectory();
        out.push(`${indent}${name}${isDir ? '/' : ''}`);
        if (out.length >= maxEntries) {
          truncated = true;
          return;
        }
        if (isDir && !entry.isSymbolicLink() && depth < maxDepth) {
          await walk(path.join(dir, name), depth + 1, indent + '  ');
        }
      }
    }

    let stat;
    try {
      stat = await fs.promises.stat(baseDir);
    } catch (err) {
      return { ok: false, text: `无法访问目录 ${relPath || '.'}: ${err.message}` };
    }
    if (!stat.isDirectory()) {
      return { ok: false, text: `目标不是目录: ${relPath}` };
    }

    await walk(baseDir, 1, '');
    if (!out.length) return { ok: true, text: `目录 ${relPath || '.'} 为空。` };
    let text = `[${relPath || '.'}]（深度 ${maxDepth}）\n${out.join('\n')}`;
    if (truncated) text += `\n...（已达 ${maxEntries} 项显示上限）`;
    return { ok: true, text };
  }

  async function toolReadImage(run, args) {
    const rawPath = String(args?.path || '').trim();
    if (!rawPath) return { ok: false, text: '缺少必填参数 path' };

    const { absPath, relPath } = resolveProjectPath(run.projectRoot, rawPath, { allowRoot: false });
    const ext = path.extname(absPath).toLowerCase();
    const mimeType = IMAGE_MIME_BY_EXT[ext];
    if (!mimeType) {
      return { ok: false, text: `不支持的图片格式 "${ext || '(无扩展名)'}"，仅支持 png/jpg/jpeg/webp/gif` };
    }

    let stat;
    try {
      stat = await fs.promises.stat(absPath);
    } catch (err) {
      return { ok: false, text: `无法读取图片 ${relPath}: ${err.code === 'ENOENT' ? '文件不存在' : err.message}` };
    }
    if (!stat.isFile()) {
      return { ok: false, text: `目标不是普通文件: ${relPath}` };
    }
    if (stat.size > MAX_IMAGE_BYTES) {
      return { ok: false, text: `图片 ${relPath} 超过 5MB 上限（当前 ${(stat.size / (1024 * 1024)).toFixed(2)}MB）` };
    }

    const buf = await fs.promises.readFile(absPath);
    const dataUrl = `data:${mimeType};base64,${buf.toString('base64')}`;
    const media = {
      kind: 'image',
      path: absPath,
      relPath,
      dataUrl,
      mimeType,
      bytes: stat.size,
    };
    return {
      ok: true,
      text: `已读取本地图片 ${relPath}（${mimeType}，${stat.size} 字节），已附带到下一轮视觉上下文中。`,
      media,
    };
  }

  async function checkWritePermission(run, { callId, toolName, relPath, absPath, summary, detail, wipe = false }) {
    if (run.mode === 'ask' || run.mode === 'plan') {
      return {
        allowed: false,
        denied: true,
        text: `当前处于 ${run.mode === 'plan' ? '规划（Plan）' : '问答（Ask）'} 只读模式，禁止执行 ${toolName} 写入文件 ${relPath}。`,
      };
    }
    const pol = resolveEffectivePolicy(run);
    if (pol.writeMode === 'deny') {
      return { allowed: false, denied: true, text: `当前权限策略禁止 AI 修改文件（permWrite=deny），已拒绝写入 ${relPath}。` };
    }
    if (pol.writeMode === 'full') {
      return { allowed: true };
    }

    const pathAllowed = pol.allowPaths.some(g => matchAllowPathGlob(g, relPath));
    const autoAllowed = !wipe && (
      pol.writeMode === 'auto'
      || pol.rememberedWrite
      || pol.yolo
      || run.sessionApprovedWrite
      || pathAllowed
    );

    if (!autoAllowed) {
      const decision = await requestApproval(run, {
        callId,
        kind: 'write',
        toolName,
        summary: wipe ? `[清空文件] ${summary}` : summary,
        detail: wipe ? { ...detail, wipe: true } : detail,
        danger: Boolean(wipe),
      });
      if (!decision.approved) {
        return {
          allowed: false,
          denied: true,
          text: `用户拒绝了写入文件 ${relPath}` + (decision.reason ? `（原因：${decision.reason}）` : ''),
        };
      }
    }
    return { allowed: true };
  }

  async function commitCheckedWrite(run, { absPath, relPath, beforeText, afterText, textFormat }) {
    const turnCtx = ensureCheckpointTurn(run);
    if (turnCtx) {
      checkpointStore.snapshotBeforeWrite(turnCtx, absPath);
    }

    const encoded = textFormat
      ? TextFormat.encodeText(afterText, textFormat)
      : Buffer.from(afterText, 'utf8');
    writeFileAtomic(absPath, encoded);

    const { additions, deletions } = computeLineDiffStats(beforeText, afterText);
    if (turnCtx) {
      checkpointStore.recordAfterWrite(turnCtx, absPath, { additions, deletions });
    }

    const tooLarge = Buffer.byteLength(beforeText, 'utf8') > MAX_EDIT_PREVIEW_BYTES
      || Buffer.byteLength(afterText, 'utf8') > MAX_EDIT_PREVIEW_BYTES;
    const edit = {
      path: absPath,
      relPath,
      beforeText: tooLarge ? '' : beforeText,
      afterText: tooLarge ? '' : afterText,
      ...(tooLarge ? { truncated: true, diffSummary: buildDiffSummary(beforeText, afterText) } : {}),
      additions,
      deletions,
      turnId: run.turnId,
      checkpointed: Boolean(turnCtx),
    };
    return { edit, additions, deletions };
  }

  async function toolWriteFile(run, args, callId) {
    const rawPath = String(args?.path || '').trim();
    if (!rawPath) return { ok: false, text: '缺少必填参数 path' };
    if (typeof args?.content !== 'string') return { ok: false, text: 'content 必须为字符串' };

    const { absPath, relPath } = resolveProjectPath(run.projectRoot, rawPath, { allowRoot: false });
    let beforeText = '';
    let existed = false;
    let textFormat = null;
    try {
      const stat = await fs.promises.stat(absPath);
      if (!stat.isFile()) return { ok: false, text: `目标已存在且不是普通文件: ${relPath}` };
      const bytes = await fs.promises.readFile(absPath);
      const decoded = TextFormat.decodeText(bytes);
      if (decoded.binary) return { ok: false, text: `目标文件 ${relPath} 是二进制文件，拒绝文本覆写` };
      beforeText = decoded.content;
      textFormat = decoded.textFormat;
      existed = true;
    } catch (err) {
      if (err.code !== 'ENOENT') return { ok: false, text: `读取目标文件失败: ${err.message}` };
    }

    const afterText = args.content;
    const wipe = existed && beforeText.trim() !== '' && afterText.trim() === '';
    const perm = await checkWritePermission(run, {
      callId,
      toolName: 'write_file',
      relPath,
      absPath,
      summary: `${existed ? '覆写' : '新建'}文件 ${relPath}`,
      detail: { relPath, absPath, existed, bytes: Buffer.byteLength(afterText, 'utf8') },
      wipe,
    });
    if (!perm.allowed) return { ok: false, denied: perm.denied, text: perm.text };

    const { edit, additions, deletions } = await commitCheckedWrite(run, {
      absPath,
      relPath,
      beforeText,
      afterText,
      textFormat,
    });
    return {
      ok: true,
      text: `已${existed ? '写入' : '创建'} ${relPath}（+${additions} / -${deletions} 行，已记录 Checkpoint ${run.turnId}）。`,
      edit,
    };
  }

  async function toolReplaceEdit(run, args, callId) {
    const rawPath = String(args?.path || '').trim();
    if (!rawPath) return { ok: false, text: '缺少必填参数 path' };

    const { absPath, relPath } = resolveProjectPath(run.projectRoot, rawPath, { allowRoot: false });
    let beforeText = '';
    let textFormat = null;
    try {
      const stat = await fs.promises.stat(absPath);
      if (!stat.isFile()) return { ok: false, text: `目标不是普通文件: ${relPath}` };
      const bytes = await fs.promises.readFile(absPath);
      const decoded = TextFormat.decodeText(bytes);
      if (decoded.binary) return { ok: false, text: `目标文件 ${relPath} 是二进制文件，无法执行文本替换` };
      beforeText = decoded.content;
      textFormat = decoded.textFormat;
    } catch (err) {
      return { ok: false, text: `无法读取目标文件 ${relPath}: ${err.code === 'ENOENT' ? '文件不存在' : err.message}` };
    }

    // 整理替换清单（支持单次 old_text/new_text 或批量 edits[]）
    let editList = [];
    if (Array.isArray(args?.edits) && args.edits.length > 0) {
      editList = args.edits.map((item, idx) => ({
        idx: idx + 1,
        oldText: item?.old_text ?? item?.search,
        newText: item?.new_text ?? item?.replace,
        replaceAll: Boolean(item?.replace_all),
      }));
    } else {
      editList = [{
        idx: 1,
        oldText: args?.old_text ?? args?.search,
        newText: args?.new_text ?? args?.replace,
        replaceAll: Boolean(args?.replace_all),
      }];
    }

    // 先在内存中原子预演全部 edits，任何一项失败则不落盘
    let workingText = beforeText;
    let totalReplacements = 0;
    for (const op of editList) {
      if (typeof op.oldText !== 'string' || !op.oldText.length) {
        return { ok: false, text: `第 ${op.idx} 处替换缺少非空 old_text，文件未修改` };
      }
      if (typeof op.newText !== 'string') {
        return { ok: false, text: `第 ${op.idx} 处替换缺少字符串 new_text，文件未修改` };
      }
      const parts = workingText.split(op.oldText);
      const count = parts.length - 1;
      if (count === 0) {
        return {
          ok: false,
          text: `第 ${op.idx} 处替换在 ${relPath} 中未找到匹配的 old_text，整批修改已取消（文件保持原样）。请先 read_file 核对精确文本。`,
        };
      }
      if (count > 1 && !op.replaceAll) {
        return {
          ok: false,
          text: `第 ${op.idx} 处替换在 ${relPath} 中命中 ${count} 处且未开启 replace_all，整批修改已取消（文件保持原样）。请补充更多上下文使匹配唯一或设置 replace_all: true。`,
        };
      }
      workingText = parts.join(op.newText);
      totalReplacements += count;
    }

    const wipe = beforeText.trim() !== '' && workingText.trim() === '';
    const perm = await checkWritePermission(run, {
      callId,
      toolName: 'replace_edit',
      relPath,
      absPath,
      summary: `局部修改文件 ${relPath}（${editList.length} 项替换）`,
      detail: { relPath, absPath, editCount: editList.length, totalReplacements },
      wipe,
    });
    if (!perm.allowed) return { ok: false, denied: perm.denied, text: perm.text };

    const { edit, additions, deletions } = await commitCheckedWrite(run, {
      absPath,
      relPath,
      beforeText,
      afterText: workingText,
      textFormat,
    });
    return {
      ok: true,
      text: `已完成 ${relPath} 的 ${totalReplacements} 处替换（+${additions} / -${deletions} 行，已记录 Checkpoint ${run.turnId}）。`,
      edit,
    };
  }

  async function toolRunCommand(run, args, callId) {
    const command = String(args?.command || '').trim();
    if (!command) return { ok: false, text: '缺少必填参数 command' };

    if (run.mode === 'ask' || run.mode === 'plan') {
      return {
        ok: false,
        denied: true,
        text: `当前处于 ${run.mode === 'plan' ? '规划（Plan）' : '问答（Ask）'} 只读模式，禁止执行命令。`,
      };
    }

    const { absPath: workdir, relPath } = resolveProjectPath(run.projectRoot, args?.cwd || '.', { allowRoot: true });
    const pol = resolveEffectivePolicy(run);

    if (pol.runMode === 'deny') {
      return { ok: false, denied: true, text: '当前权限策略禁止 AI 执行命令（permRun=deny）。' };
    }

    if (pol.runMode !== 'full') {
      const deniedByBlacklist = isDeniedCommand(command, pol.denyCmds);
      const danger = isDangerousCommand(command) || deniedByBlacklist;
      const cmdPrefixAllowed = pol.allowedCmds.some(p => matchCommandPrefix(command, p));
      const autoAllowed = !danger && (
        pol.runMode === 'auto'
        || pol.rememberedRun
        || pol.yolo
        || run.sessionApprovedCmd
        || cmdPrefixAllowed
      );

      // 高危破坏命令与黑名单命令即使在 auto / 已记住放行下也必须强制危险审批
      if (!autoAllowed) {
        const decision = await requestApproval(run, {
          callId,
          kind: 'command',
          toolName: 'run_command',
          summary: `${danger ? '[高危命令] ' : ''}执行命令: ${command.slice(0, 120)}`,
          detail: {
            command,
            cwd: workdir,
            relCwd: relPath || '.',
            background: Boolean(args?.background),
            danger,
            ...(deniedByBlacklist ? { deniedByBlacklist: true } : {}),
          },
          danger,
        });
        if (!decision.approved) {
          return {
            ok: false,
            denied: true,
            text: `用户拒绝执行命令: ${command}` + (decision.reason ? `（原因：${decision.reason}）` : ''),
          };
        }
      }
    }

    const res = await shellJobs.runCommand({
      command,
      cwd: workdir,
      timeoutMs: Number(args?.timeout_ms) || 30000,
      maxTimeoutMs: 600000,
      background: Boolean(args?.background),
      signal: run.abortController.signal,
    });

    if (args?.background) {
      return {
        ok: Boolean(res?.ok),
        text: res?.ok
          ? `后台命令已启动：job_id=${res.jobId}（pid=${res.pid ?? 'unknown'}，status=${res.status}）。可用 read_command_output / stop_command 管理。`
          : `后台命令启动失败：${res?.stderr || res?.error || '未知错误'}`,
      };
    }

    const parts = [];
    parts.push(`状态: ${res.status}${res.timedOut ? '（已超时终止）' : ''} | 退出码: ${res.exitCode ?? 'null'} | 耗时: ${res.durationMs ?? 0}ms`);
    if (res.stdout) parts.push(`[stdout]\n${res.stdout.slice(-16000)}`);
    if (res.stderr) parts.push(`[stderr]\n${res.stderr.slice(-8000)}`);
    if (!res.stdout && !res.stderr) parts.push('（无输出）');
    if (res.truncated) parts.push('（输出超过环形缓冲上限，已保留末尾最新内容）');
    return { ok: Boolean(res.ok), text: parts.join('\n') };
  }

  async function toolReadCommandOutput(_run, args) {
    const jobId = String(args?.job_id || '').trim();
    if (!jobId) return { ok: false, text: '缺少必填参数 job_id' };
    const res = shellJobs.readOutput(jobId, { tailLines: Number(args?.tail_lines) || 120 });
    if (!res.ok) return { ok: false, text: res.error || `未找到作业 ${jobId}` };
    const parts = [`作业 ${res.jobId} | 状态: ${res.status} | 退出码: ${res.exitCode ?? '运行中'} | 耗时: ${res.durationMs}ms`];
    if (res.stdout) parts.push(`[stdout]\n${res.stdout}`);
    if (res.stderr) parts.push(`[stderr]\n${res.stderr}`);
    if (!res.stdout && !res.stderr) parts.push('（暂无输出）');
    return { ok: true, text: parts.join('\n') };
  }

  async function toolStopCommand(_run, args) {
    const jobId = String(args?.job_id || '').trim();
    if (!jobId) return { ok: false, text: '缺少必填参数 job_id' };
    const res = await shellJobs.stopJob(jobId);
    if (!res.ok) return { ok: false, text: res.error || `停止作业失败: ${jobId}` };
    return { ok: true, text: `作业 ${res.jobId} 已停止（status=${res.status}）。` };
  }

  async function toolTodoWrite(run, args) {
    const rawItems = Array.isArray(args?.items) ? args.items : [];
    const validStatuses = new Set(['pending', 'in_progress', 'completed', 'blocked']);
    const items = rawItems.map((item, idx) => {
      const status = validStatuses.has(item?.status) ? item.status : 'pending';
      return {
        id: String(item?.id || `todo_${idx + 1}`),
        title: String(item?.title || '').trim() || `步骤 ${idx + 1}`,
        status,
        detail: item?.detail ? String(item.detail) : '',
      };
    });
    const goal = args?.goal !== undefined ? String(args.goal) : run.todoState.goal;
    run.todoState = { goal, items, updatedAt: Date.now() };
    emit({
      type: 'todo_update',
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      todo: run.todoState,
    });
    const doneCount = items.filter(i => i.status === 'completed').length;
    return { ok: true, text: `已更新任务清单（${doneCount}/${items.length} 完成）${goal ? `，目标：${goal}` : ''}。` };
  }

  async function toolAskUser(run, args, callId) {
    const question = String(args?.question || '').trim();
    if (!question) return { ok: false, text: 'ask_user 缺少必填参数 question' };

    const options = Array.isArray(args?.options)
      ? args.options
        .filter(o => o && typeof o.label === 'string' && o.label.trim())
        .map(o => ({ label: o.label.trim(), description: o.description ? String(o.description).trim() : '' }))
      : [];
    const allowCustom = args?.allow_custom !== false;
    const questionId = 'q_' + randomUUID().replace(/-/g, '').slice(0, 12);
    const prevStatus = run.status;

    setStatus(run, 'waiting_question');
    emit({
      type: 'question',
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      callId,
      questionId,
      question,
      options,
      allowCustom,
    });

    const answer = await waitWithAbort(run.abortController.signal, (resolve, reject) => {
      run.pendingQuestion = {
        questionId,
        callId,
        question,
        options,
        allowCustom,
        createdAt: Date.now(),
        resolve,
        reject,
      };
      return () => {
        if (run.pendingQuestion && run.pendingQuestion.questionId === questionId) {
          run.pendingQuestion = null;
        }
      };
    });

    if (!run.abortController.signal.aborted && run.status === 'waiting_question') {
      setStatus(run, prevStatus === 'waiting_question' ? 'running' : prevStatus);
    }

    emit({
      type: 'question_answered',
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      callId,
      questionId,
      answer,
    });

    let formatted;
    if (typeof answer === 'string') {
      formatted = answer;
    } else if (answer && typeof answer === 'object') {
      const parts = [];
      if (answer.selected) parts.push(`已选：${Array.isArray(answer.selected) ? answer.selected.join(', ') : answer.selected}`);
      if (answer.customText || answer.text || answer.answer) parts.push(String(answer.customText || answer.text || answer.answer));
      formatted = parts.join('\n') || JSON.stringify(answer);
    } else {
      formatted = String(answer ?? '');
    }

    return { ok: true, text: `用户答复：\n${formatted}` };
  }

  async function toolWebSearch(_run, args) {
    const query = String(args?.query || '').trim();
    if (!query) return { ok: false, text: '缺少必填参数 query' };
    const res = await webTools.webSearch({
      query,
      maxResults: Number(args?.max_results) || 5,
      fetcher,
    });
    if (!res.ok) return { ok: false, text: res.error || '联网搜索失败' };
    if (!res.results || !res.results.length) return { ok: true, text: `未搜索到关于 "${query}" 的网页结果。` };
    const text = res.results.map((r, i) => `${i + 1}. ${r.title}\n   URL: ${r.url}${r.snippet ? `\n   摘要: ${r.snippet}` : ''}`).join('\n\n');
    return { ok: true, text };
  }

  async function toolWebFetch(_run, args) {
    const url = String(args?.url || '').trim();
    if (!url) return { ok: false, text: '缺少必填参数 url' };
    const res = await webTools.webFetch({
      url,
      maxChars: Number(args?.max_chars) || 16000,
      fetcher,
    });
    if (!res.ok) return { ok: false, text: res.error || '抓取网页失败' };
    const header = [res.title ? `标题: ${res.title}` : '', `URL: ${res.url}`].filter(Boolean).join('\n');
    return { ok: true, text: `${header}\n\n${res.content}` };
  }

  async function toolActivateToolkit(run, args) {
    const rawDomain = String(args?.domain || '').trim();
    const lower = rawDomain.toLowerCase();
    if (!lower) {
      return { ok: false, text: `缺少 domain 参数。可用工作台域：${listToolkitDomains().join(', ')}，或 mcp:<serverId>` };
    }

    if (lower.startsWith('mcp:')) {
      const serverId = rawDomain.slice(4).trim();
      if (!serverId) return { ok: false, text: '请提供具体的 MCP 服务名，例如 mcp:github' };
      run.activeToolkits.add('mcp:' + serverId.toLowerCase());
      const statuses = mcpManager ? mcpManager.getStatus(run.projectRoot || undefined) : [];
      const target = statuses.find(s => s.id === serverId || s.id.toLowerCase() === serverId.toLowerCase());
      if (!target) {
        return { ok: false, text: `未找到名为 "${serverId}" 的 MCP 服务器配置。` };
      }
      if (target.status !== 'connected') {
        const conn = await mcpManager.connectServer(target.id, run.projectRoot || undefined);
        if (!conn.ok) {
          return { ok: false, text: `连接 MCP 服务器 ${target.id} 失败: ${conn.error || '未知错误'}` };
        }
      }
      const srvTools = mcpManager.listAllTools().filter(t => t.serverId === target.id);
      const names = srvTools.map(t => t.toolName);
      emit({
        type: 'toolkit_activated',
        sessionId: run.sessionId,
        runId: run.runId,
        turnId: run.turnId,
        domain: `mcp:${target.id}`,
        tools: names,
      });
      return {
        ok: true,
        text: `已激活 MCP 服务 mcp:${target.id}（共 ${names.length} 个工具：${names.join(', ') || '无'}），将在下一轮对话可用。`,
      };
    }

    const tk = getToolkit(lower);
    if (!tk) {
      return { ok: false, text: `未知扩展工具域 "${rawDomain}"。可用域：${listToolkitDomains().join(', ')}，或 mcp:<serverId>` };
    }
    run.activeToolkits.add(tk.domain);
    const available = run.mode === 'plan'
      ? tk.tools.filter(t => (tk.readOnlyTools || []).includes(t.function.name)).map(t => t.function.name)
      : tk.tools.map(t => t.function.name);
    emit({
      type: 'toolkit_activated',
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      domain: tk.domain,
      tools: available,
    });
    return {
      ok: true,
      text: `已激活工作台工具包 ${tk.domain}（${tk.label}），可用工具：${available.join(', ')}，将在下一轮生效。`,
    };
  }

  async function toolSpawnSubagent(run, args, callId) {
    if (run.isSubagent) {
      return { ok: false, text: '子代理禁止递归调用 spawn_subagent' };
    }
    const role = String(args?.role || '代码调研员').trim() || '代码调研员';
    const task = String(args?.task || '').trim();
    if (!task) return { ok: false, text: 'spawn_subagent 缺少必填参数 task' };
    const focusPaths = Array.isArray(args?.focus_paths)
      ? args.focus_paths.map(p => String(p || '').trim()).filter(Boolean)
      : [];

    const subagentId = 'sub_' + randomUUID().replace(/-/g, '').slice(0, 10);
    emit({
      type: 'subagent_start',
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      callId,
      subagentId,
      role,
      task,
      focusPaths,
    });

    const subTools = [];
    for (const name of SUBAGENT_TOOL_NAMES) {
      const t = CORE_TOOL_MAP.get(name);
      if (t) subTools.push(t);
    }

    const subRun = {
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      projectRoot: run.projectRoot,
      mode: 'ask',
      cfg: run.cfg,
      abortController: run.abortController,
      discoveredSkills: run.discoveredSkills,
      isSubagent: true,
    };

    const subSystem = [
      `你是被主 Agent 派发的只读调研子代理，角色：${role}。`,
      '你仅拥有只读工具（读取文件、搜索、列目录、看图、联网查询），严禁尝试修改文件、执行命令或再派发子代理。',
      '请在尽量少的轮次内完成精准定位，并直接返回精炼、带文件路径和关键依据的中文结论。',
      run.projectRoot ? `项目根目录：\`${run.projectRoot}\`` : '',
      focusPaths.length ? `优先关注路径：${focusPaths.map(p => `\`${p}\``).join(', ')}` : '',
    ].filter(Boolean).join('\n');

    const subMessages = [
      { role: 'system', content: subSystem },
      { role: 'user', content: task },
    ];

    let rounds = 0;
    let finalSummary = '';
    try {
      while (rounds < MAX_SUBAGENT_ROUNDS) {
        if (run.abortController.signal.aborted) {
          throw Object.assign(new Error('父会话已中止'), { name: 'AbortError' });
        }
        rounds += 1;
        const res = await aiService.chatStream(
          run.cfg,
          subMessages,
          null,
          subTools,
          { requestId: `${run.runId}-${subagentId}-r${rounds}`, sessionId: run.sessionId, subagentId },
          { retry: true, signal: run.abortController.signal }
        );
        if (run.abortController.signal.aborted || res?.aborted || res?.status === 'aborted') {
          throw Object.assign(new Error('父会话已中止'), { name: 'AbortError' });
        }
        if (!res || !res.ok) {
          const errMsg = res?.error || res?.message || '子代理调用模型失败';
          emit({
            type: 'subagent_end',
            sessionId: run.sessionId,
            runId: run.runId,
            turnId: run.turnId,
            callId,
            subagentId,
            role,
            ok: false,
            summary: '',
            rounds,
            error: errMsg,
          });
          return { ok: false, text: `子代理（${role}）执行失败：${errMsg}` };
        }

        const text = String(res.content ?? res.text ?? '');
        const toolCalls = Array.isArray(res.toolCalls) ? res.toolCalls : [];
        const assistantMsg = { role: 'assistant', content: text };
        if (toolCalls.length) {
          assistantMsg.tool_calls = toolCalls.map(tc => ({
            id: tc.id,
            type: 'function',
            function: { name: tc.name, arguments: typeof tc.args === 'string' ? tc.args : JSON.stringify(tc.args || {}) },
          }));
        }
        subMessages.push(assistantMsg);

        if (!toolCalls.length) {
          finalSummary = text.trim() || '（子代理未返回正文）';
          break;
        }

        const toolResults = await runWithConcurrency(toolCalls, MAX_READ_CONCURRENCY, async tc => {
          if (!SUBAGENT_TOOL_NAMES.has(tc.name)) {
            return { ok: false, text: `子代理仅允许只读调研工具，已拒绝调用 ${tc.name}。` };
          }
          try {
            return await executeSingleToolInner(subRun, tc.name, tc.args || {}, tc.id);
          } catch (err) {
            return { ok: false, text: err?.message || String(err) };
          }
        });

        const roundMedia = [];
        for (let i = 0; i < toolCalls.length; i++) {
          const tc = toolCalls[i];
          const tr = toolResults[i];
          subMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.name,
            content: String(tr?.text ?? ''),
            ...(tr?.ok === false ? { is_error: true } : {}),
          });
          if (tr?.media && tr.media.kind === 'image' && tr.media.dataUrl) {
            roundMedia.push(tr.media);
          }
        }
        if (roundMedia.length) {
          subMessages.push({
            role: 'user',
            content: [
              { type: 'text', text: `[子代理读取图片：${roundMedia.map(m => m.relPath || m.path).join(', ')}]` },
              ...roundMedia.map(m => ({ type: 'image_url', image_url: { url: m.dataUrl } })),
            ],
          });
        }
      }

      if (!finalSummary) {
        const lastAssistant = [...subMessages].reverse().find(m => m.role === 'assistant' && m.content);
        finalSummary = (lastAssistant && String(lastAssistant.content).trim())
          || `子代理已达最大调研轮次（${MAX_SUBAGENT_ROUNDS} 轮），暂无最终摘要。`;
      }

      emit({
        type: 'subagent_end',
        sessionId: run.sessionId,
        runId: run.runId,
        turnId: run.turnId,
        callId,
        subagentId,
        role,
        ok: true,
        summary: finalSummary,
        rounds,
      });

      return { ok: true, text: `[子代理 ${role} 调研结论（${rounds} 轮）]\n${finalSummary}` };
    } catch (err) {
      emit({
        type: 'subagent_end',
        sessionId: run.sessionId,
        runId: run.runId,
        turnId: run.turnId,
        callId,
        subagentId,
        role,
        ok: false,
        summary: '',
        rounds,
        error: err?.message || String(err),
      });
      throw err;
    }
  }

  async function toolExecuteMcp(run, name, args, callId) {
    if (run.mode === 'ask' || run.mode === 'plan') {
      return { ok: false, denied: true, text: `当前处于只读模式，禁止调用外部 MCP 工具 ${name}。` };
    }
    const pol = resolveEffectivePolicy(run);
    if (pol.runMode === 'deny') {
      return { ok: false, denied: true, text: `当前权限策略禁止调用外部 MCP 工具 ${name}（permRun=deny）。` };
    }
    if (pol.runMode === 'ask' && !pol.rememberedRun && !pol.yolo && !run.sessionApprovedCmd) {
      const decision = await requestApproval(run, {
        callId,
        kind: 'mcp',
        toolName: name,
        summary: `调用 MCP 工具 ${name}`,
        detail: { toolName: name, args },
        danger: false,
      });
      if (!decision.approved) {
        return { ok: false, denied: true, text: `用户拒绝调用 MCP 工具 ${name}` };
      }
    }
    const res = await mcpManager.callTool(name, args || {});
    return {
      ok: Boolean(res?.ok),
      text: res?.text || res?.error || (res?.ok ? '（MCP 工具执行完成，无输出）' : 'MCP 工具调用失败'),
    };
  }

  async function toolExecuteWorkbench(run, name, args, callId) {
    const readOnly = isReadOnlyTool(name);
    if (!readOnly && (run.mode === 'ask' || run.mode === 'plan')) {
      return { ok: false, denied: true, text: `当前处于只读模式，禁止调用有副作用的工作台工具 ${name}。` };
    }
    if (!readOnly) {
      const pol = resolveEffectivePolicy(run);
      if (pol.runMode === 'deny') {
        return { ok: false, denied: true, text: `当前权限策略禁止执行工作台操作 ${name}。` };
      }
      if (pol.runMode === 'ask' && !pol.rememberedRun && !pol.yolo && !run.sessionApprovedCmd) {
        const decision = await requestApproval(run, {
          callId,
          kind: 'workbench',
          toolName: name,
          summary: `执行工作台操作 ${name}`,
          detail: { toolName: name, args },
          danger: false,
        });
        if (!decision.approved) {
          return { ok: false, denied: true, text: `用户拒绝执行工作台操作 ${name}` };
        }
      }
    }
    if (!dispatchRendererTool) {
      return { ok: false, text: `当前运行环境未挂载工作台扩展工具执行通道，无法执行 ${name}` };
    }
    const res = await dispatchRendererTool({
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      callId,
      name,
      args: args || {},
      projectRoot: run.projectRoot,
      signal: run.abortController.signal,
    });
    if (typeof res === 'string') return { ok: true, text: res };
    if (res && typeof res === 'object') {
      const ok = res.ok !== false && !res.error;
      const text = typeof res.text === 'string'
        ? res.text
        : (res.error ? String(res.error) : JSON.stringify(res.data ?? res));
      return { ok, text, ...(res.media ? { media: res.media } : {}) };
    }
    return { ok: true, text: '（工作台工具已执行）' };
  }

  async function executeSingleToolInner(run, name, args, callId) {
    switch (name) {
      case 'read_file': return toolReadFile(run, args);
      case 'glob_files': return toolGlobFiles(run, args);
      case 'search_files': return toolSearchFiles(run, args, callId);
      case 'list_files': return toolListFiles(run, args);
      case 'read_image': return toolReadImage(run, args);
      case 'write_file': return toolWriteFile(run, args, callId);
      case 'replace_edit': return toolReplaceEdit(run, args, callId);
      case 'run_command': return toolRunCommand(run, args, callId);
      case 'read_command_output': return toolReadCommandOutput(run, args);
      case 'stop_command': return toolStopCommand(run, args);
      case 'todo_write': return toolTodoWrite(run, args);
      case 'ask_user': return toolAskUser(run, args, callId);
      case 'web_search': return toolWebSearch(run, args);
      case 'web_fetch': return toolWebFetch(run, args);
      case 'spawn_subagent': return toolSpawnSubagent(run, args, callId);
      case 'activate_toolkit': return toolActivateToolkit(run, args);
      default:
        break;
    }

    if (parseMcpToolName(name)) {
      return toolExecuteMcp(run, name, args, callId);
    }
    if (WORKBENCH_TOOL_SET.has(name)) {
      return toolExecuteWorkbench(run, name, args, callId);
    }
    return { ok: false, text: `未知工具 "${name}"，无法执行。` };
  }

  async function executeToolWithEvents(run, tc) {
    const callId = tc.id || ('call_' + randomUUID().replace(/-/g, '').slice(0, 10));
    const name = String(tc.name || '');
    const args = tc.args && typeof tc.args === 'object' ? tc.args : {};
    const readOnly = isReadOnlyTool(name);
    const startedAt = Date.now();

    emit({
      type: 'tool_start',
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      round: run.round,
      callId,
      name,
      args,
      readOnly,
    });

    let outcome;
    try {
      outcome = await executeSingleToolInner(run, name, args, callId);
    } catch (err) {
      if (run.abortController.signal.aborted || err?.name === 'AbortError') {
        emit({
          type: 'tool_end',
          sessionId: run.sessionId,
          runId: run.runId,
          turnId: run.turnId,
          round: run.round,
          callId,
          name,
          ok: false,
          text: '操作已中止',
          durationMs: Date.now() - startedAt,
          aborted: true,
        });
        throw err;
      }
      outcome = { ok: false, text: err?.message || String(err), error: err?.message || String(err) };
    }

    const durationMs = Date.now() - startedAt;
    emit({
      type: 'tool_end',
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      round: run.round,
      callId,
      name,
      ok: Boolean(outcome?.ok),
      text: String(outcome?.text ?? ''),
      durationMs,
      ...(outcome?.edit ? { edit: outcome.edit } : {}),
      ...(outcome?.media ? { media: outcome.media } : {}),
      ...(outcome?.denied ? { denied: true } : {}),
      ...(outcome?.error ? { error: outcome.error } : {}),
    });

    return outcome;
  }

  // 智能批次执行：连续只读工具并发（上限 6），非只读工具按原顺序串行，最终结果严格保持原始顺序
  async function executeToolBatch(run, toolCalls) {
    const results = new Array(toolCalls.length);
    let idx = 0;

    while (idx < toolCalls.length) {
      if (run.abortController.signal.aborted) {
        throw Object.assign(new Error('运行已中止'), { name: 'AbortError' });
      }
      const tc = toolCalls[idx];
      if (isReadOnlyTool(tc.name)) {
        const start = idx;
        const chunk = [];
        while (idx < toolCalls.length && isReadOnlyTool(toolCalls[idx].name)) {
          chunk.push(toolCalls[idx]);
          idx++;
        }
        const chunkRes = await runWithConcurrency(chunk, MAX_READ_CONCURRENCY, item => executeToolWithEvents(run, item));
        for (let k = 0; k < chunkRes.length; k++) {
          results[start + k] = chunkRes[k];
        }
      } else {
        results[idx] = await executeToolWithEvents(run, tc);
        idx++;
      }
    }

    return results;
  }

  // ── 上下文压缩 ─────────────────────────────────────────────────────────

  async function performCompaction(run, { reason = 'auto', check = null, cfgOverride = null, keepRecent } = {}) {
    const beforeTokens = check?.usedTokens || check?.estimatedTokens || 0;
    const windowTokens = check?.windowTokens || formatContextWindow(run);
    const ratio = check?.ratio || (windowTokens > 0 ? Number((beforeTokens / windowTokens).toFixed(4)) : 0);

    emit({
      type: 'compact_start',
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      reason,
      beforeTokens,
      windowTokens,
      ratio,
    });

    const res = await compactMessages({
      cfg: cfgOverride || run.cfg,
      messages: run.messages,
      aiService,
      keepRecent: keepRecent ?? run.cfg?.keepRecent ?? 6,
      signal: run.abortController?.signal,
    });

    if (res.compacted) {
      run.messages = res.messages;
      run.lastUsage = null;
    }
    run.lastCompactedMsgCount = run.messages.length;

    emit({
      type: 'compact_end',
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      reason,
      compacted: res.compacted,
      method: res.method,
      summary: res.summary,
      beforeTokens: res.beforeTokens,
      afterTokens: res.afterTokens,
    });

    return res;
  }

  // ── 主状态机循环 ───────────────────────────────────────────────────────

  function finalizeRun(run, finalStatus, errorMessage = null, errorCode = null) {
    run.pendingQuestion = null;
    run.pendingApproval = null;
    if (errorMessage) run.error = errorMessage;
    if (errorCode) run.errorCode = errorCode;
    setStatus(run, finalStatus);

    emit({
      type: 'run_end',
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      status: finalStatus,
      text: run.finalText || '',
      ...(errorMessage ? { error: errorMessage } : {}),
      ...(errorCode ? { errorCode } : {}),
      round: run.round,
      usage: run.lastUsage,
      totalUsage: { ...run.totalUsage },
      messagesCount: run.messages.length,
    });

    return getRunState(run.sessionId);
  }

  function startQueuedTurn(run, nextItem) {
    run.turnId = 'turn_' + randomUUID().replace(/-/g, '').slice(0, 12);
    run.turnLabel = String(nextItem.text || '').slice(0, 80);
    run.userMsgId = nextItem.id;
    run.checkpointTurnCtx = null;
    run.round = 0;
    run.finalText = '';
    run.messages.push(buildUserMessage(nextItem.text, nextItem.attachments));
    run.updatedAt = Date.now();
    emit({
      type: 'turn_start',
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      prompt: nextItem.text,
      queuedItemId: nextItem.id,
    });
  }

  async function runLoop(run) {
    try {
      while (true) {
        if (run.abortController.signal.aborted) {
          return finalizeRun(run, 'aborted');
        }

        // 1. 触达轮次上限 -> 暂停并允许前端 continueRun 无缝续跑
        if (run.round >= run.maxRounds) {
          setStatus(run, 'max_rounds');
          emit({
            type: 'max_rounds_reached',
            sessionId: run.sessionId,
            runId: run.runId,
            turnId: run.turnId,
            round: run.round,
            maxRounds: run.maxRounds,
          });
          return getRunState(run.sessionId);
        }

        // 2. 注入中途插入的 steer 指令
        if (run.steers.length > 0) {
          const drained = run.steers.splice(0, run.steers.length);
          for (const s of drained) {
            run.messages.push(buildUserMessage(s.text, s.attachments));
            emit({
              type: 'steer_applied',
              sessionId: run.sessionId,
              runId: run.runId,
              turnId: run.turnId,
              steerId: s.id,
              text: s.text,
            });
          }
        }

        // 3. 历史清洗 + 上下文阈值自动压缩（避免刚压缩过且消息未增长时反复触发）
        run.messages = sanitizeHistory(run.messages);
        const canAutoCompact = run.messages.length >= run.lastCompactedMsgCount + 2 || run.lastCompactedMsgCount === 0;
        if (canAutoCompact) {
          const check = shouldCompact({
            messages: run.messages,
            model: run.cfg?.model,
            customWindow: run.cfg?.customContextWindow || run.cfg?.contextWindow,
            threshold: run.cfg?.compactThreshold ?? 0.78,
            lastPromptTokens: run.lastUsage?.promptTokens || run.lastUsage?.prompt_tokens || 0,
          });
          if (check.needed) {
            await performCompaction(run, { reason: 'auto', check });
            if (run.abortController.signal.aborted) {
              return finalizeRun(run, 'aborted');
            }
          }
        }

        // 4. 推进轮次并构建本轮工具集
        run.round += 1;
        run.updatedAt = Date.now();
        const mcpTools = mcpManager ? mcpManager.listAllTools() : [];
        const tools = getToolsForSession({
          mode: run.mode,
          activeToolkits: run.activeToolkits,
          mcpTools,
        });

        emit({
          type: 'round_start',
          sessionId: run.sessionId,
          runId: run.runId,
          turnId: run.turnId,
          round: run.round,
          maxRounds: run.maxRounds,
          toolCount: tools.length,
        });

        // 5. 流式调用模型
        const requestId = `${run.runId}-r${run.round}`;
        let sawTextDelta = false;
        let sawUsageEvent = false;
        const contextWindow = formatContextWindow(run);

        const streamRes = await aiService.chatStream(
          run.cfg,
          run.messages,
          null,
          tools,
          { requestId, sessionId: run.sessionId, runId: run.runId, turnId: run.turnId },
          {
            retry: true,
            signal: run.abortController.signal,
            onEvent: ev => {
              if (!ev || run.abortController.signal.aborted) return;
              if (ev.type === 'text_delta') {
                sawTextDelta = true;
                emit({
                  type: 'text_delta',
                  sessionId: run.sessionId,
                  runId: run.runId,
                  turnId: run.turnId,
                  round: run.round,
                  delta: ev.delta,
                });
              } else if (ev.type === 'thinking_delta') {
                emit({
                  type: 'thinking_delta',
                  sessionId: run.sessionId,
                  runId: run.runId,
                  turnId: run.turnId,
                  round: run.round,
                  delta: ev.delta,
                });
              } else if (ev.type === 'tool_call_delta') {
                emit({
                  type: 'tool_call_delta',
                  sessionId: run.sessionId,
                  runId: run.runId,
                  turnId: run.turnId,
                  round: run.round,
                  index: ev.index,
                  id: ev.id,
                  name: ev.name,
                  argsDelta: ev.argsDelta,
                });
              } else if (ev.type === 'usage') {
                sawUsageEvent = true;
                run.lastUsage = ev.usage;
                emit({
                  type: 'usage',
                  sessionId: run.sessionId,
                  runId: run.runId,
                  turnId: run.turnId,
                  round: run.round,
                  usage: ev.usage,
                  totalUsage: { ...run.totalUsage },
                  contextWindow,
                });
              } else if (ev.type === 'retry') {
                emit({
                  type: 'retry',
                  sessionId: run.sessionId,
                  runId: run.runId,
                  turnId: run.turnId,
                  round: run.round,
                  attempt: ev.attempt,
                  maxRetries: ev.maxRetries,
                  delayMs: ev.delayMs,
                  reason: ev.reason,
                });
              }
            },
          }
        );

        if (run.abortController.signal.aborted || streamRes?.aborted || streamRes?.status === 'aborted') {
          return finalizeRun(run, 'aborted');
        }
        if (!streamRes || !streamRes.ok) {
          const errMsg = streamRes?.error || streamRes?.message || 'AI 请求失败';
          return finalizeRun(run, 'error', errMsg, streamRes?.errorCode || 'AI_ERROR');
        }

        const replyText = String(streamRes.content ?? streamRes.text ?? '');
        if (replyText && !sawTextDelta) {
          emit({
            type: 'text_delta',
            sessionId: run.sessionId,
            runId: run.runId,
            turnId: run.turnId,
            round: run.round,
            delta: replyText,
          });
        }
        if (streamRes.usage) {
          run.lastUsage = streamRes.usage;
          accumulateUsage(run.totalUsage, streamRes.usage);
          if (!sawUsageEvent) {
            emit({
              type: 'usage',
              sessionId: run.sessionId,
              runId: run.runId,
              turnId: run.turnId,
              round: run.round,
              usage: streamRes.usage,
              totalUsage: { ...run.totalUsage },
              contextWindow,
            });
          }
        }

        const toolCalls = Array.isArray(streamRes.toolCalls) ? streamRes.toolCalls : [];
        const assistantMsg = { role: 'assistant', content: replyText };
        if (streamRes.reasoning) assistantMsg.reasoning = streamRes.reasoning;
        if (Array.isArray(streamRes.reasoningBlocks) && streamRes.reasoningBlocks.length) {
          assistantMsg.reasoningBlocks = streamRes.reasoningBlocks;
        }
        if (toolCalls.length > 0) {
          assistantMsg.tool_calls = toolCalls.map(tc => ({
            id: tc.id,
            type: 'function',
            function: {
              name: tc.name,
              arguments: typeof tc.args === 'string' ? tc.args : JSON.stringify(tc.args || {}),
            },
          }));
        }
        run.messages.push(assistantMsg);

        // 6. 模型未再请求工具 -> 若有 steer 则继续；若有 queue 则顺次开启下一轮；否则结束
        if (toolCalls.length === 0) {
          run.finalText = replyText;
          if (run.steers.length > 0) {
            continue;
          }
          if (run.queue.length > 0) {
            emit({
              type: 'turn_complete',
              sessionId: run.sessionId,
              runId: run.runId,
              turnId: run.turnId,
              text: replyText,
              round: run.round,
              usage: run.lastUsage,
              totalUsage: { ...run.totalUsage },
              hasQueuedNext: true,
            });
            const nextItem = run.queue.shift();
            emitQueueUpdate(run);
            startQueuedTurn(run, nextItem);
            continue;
          }
          emit({
            type: 'turn_complete',
            sessionId: run.sessionId,
            runId: run.runId,
            turnId: run.turnId,
            text: replyText,
            round: run.round,
            usage: run.lastUsage,
            totalUsage: { ...run.totalUsage },
            hasQueuedNext: false,
          });
          return finalizeRun(run, 'done');
        }

        // 7. 执行工具批次
        const batchResults = await executeToolBatch(run, toolCalls);
        if (run.abortController.signal.aborted) {
          return finalizeRun(run, 'aborted');
        }

        const roundMedia = [];
        for (let i = 0; i < toolCalls.length; i++) {
          const tc = toolCalls[i];
          const res = batchResults[i];
          run.messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.name,
            content: String(res?.text ?? ''),
            ...(res?.ok === false ? { is_error: true } : {}),
          });
          if (res?.media && res.media.kind === 'image' && res.media.dataUrl) {
            roundMedia.push(res.media);
          }
        }

        if (roundMedia.length > 0) {
          run.messages.push({
            role: 'user',
            content: [
              { type: 'text', text: `[read_image 附带图片：${roundMedia.map(m => m.relPath || m.path).join(', ')}]` },
              ...roundMedia.map(m => ({ type: 'image_url', image_url: { url: m.dataUrl } })),
            ],
          });
        }
      }
    } catch (err) {
      if (run.abortController.signal.aborted || err?.name === 'AbortError') {
        return finalizeRun(run, 'aborted');
      }
      return finalizeRun(run, 'error', err?.message || String(err), err?.code || 'RUNTIME_ERROR');
    }
  }

  // ── 外部控制接口 ───────────────────────────────────────────────────────

  function isActiveStatus(status) {
    return status === 'running' || status === 'waiting_question' || status === 'waiting_approval';
  }

  function startRun(params = {}) {
    const sessionId = String(params.sessionId || '').trim() || ('sess_' + randomUUID().replace(/-/g, '').slice(0, 10));
    const existing = runs.get(sessionId);
    if (existing && isActiveStatus(existing.status)) {
      return {
        ok: false,
        sessionId,
        code: 'SESSION_BUSY',
        error: '当前会话仍在运行中，请使用排队（queue）、中途插入（steer）或先停止任务',
      };
    }

    const projectRoot = params.projectRoot ? path.resolve(String(params.projectRoot)) : '';
    const mode = normalizeMode(params.mode || params.cfg?.mode);
    const cfg = { ...(params.cfg || {}) };
    const runId = 'run_' + randomUUID().replace(/-/g, '').slice(0, 12);
    const turnId = String(params.turnId || '').trim() || ('turn_' + randomUUID().replace(/-/g, '').slice(0, 12));
    const maxRounds = clampMaxRounds(params.maxRounds ?? cfg.maxRounds, DEFAULT_MAX_ROUNDS);

    const discoveredSkills = skillsModule.discoverSkills
      ? skillsModule.discoverSkills({ projectRoot: projectRoot || undefined })
      : [];
    const rules = (cfg.injectMyideRules !== false && skillsModule.loadProjectRules)
      ? skillsModule.loadProjectRules(projectRoot || '')
      : { text: '', sources: [], truncated: false };
    const memoryText = (projectRoot && memoryStore && typeof memoryStore.formatForPrompt === 'function')
      ? memoryStore.formatForPrompt(projectRoot)
      : '';
    const mcpServers = (mcpManager && typeof mcpManager.getStatus === 'function')
      ? mcpManager.getStatus(projectRoot || undefined).map(s => ({
        id: s.id,
        name: s.name,
        connected: s.status === 'connected',
        toolCount: s.toolsCount,
      }))
      : [];

    const systemPrompt = assembleSystemPrompt({
      projectRoot,
      mode,
      cfg,
      skills: discoveredSkills,
      rules,
      memoryText,
      mcpServers,
    });

    // 组装消息列表：固定将最新 system prompt 放首位，后续接历史与本轮用户输入
    const prior = Array.isArray(params.messages)
      ? params.messages.filter(m => m && typeof m === 'object' && String(m.role || '').toLowerCase() !== 'system')
      : (params.continueHistory && existing ? existing.messages.filter(m => String(m.role || '').toLowerCase() !== 'system') : []);

    const initialMessages = [{ role: 'system', content: systemPrompt }, ...prior];
    const promptText = params.prompt !== undefined ? String(params.prompt) : '';
    if (promptText || (Array.isArray(params.attachments) && params.attachments.length > 0)) {
      initialMessages.push(buildUserMessage(promptText, params.attachments));
    }

    const initialToolkits = new Set(
      (Array.isArray(params.activeToolkits) ? params.activeToolkits : [])
        .map(d => String(d || '').trim().toLowerCase())
        .filter(Boolean)
    );

    const run = {
      sessionId,
      runId,
      turnId,
      userMsgId: params.userMsgId || null,
      turnLabel: promptText.slice(0, 80),
      projectRoot,
      mode,
      cfg,
      status: 'running',
      abortController: new AbortController(),
      messages: initialMessages,
      activeToolkits: initialToolkits,
      discoveredSkills,
      round: 0,
      maxRounds,
      queue: [],
      steers: [],
      pendingQuestion: null,
      pendingApproval: null,
      sessionApprovedWrite: false,
      sessionApprovedCmd: false,
      todoState: existing?.todoState ? { ...existing.todoState, items: [...existing.todoState.items] } : { goal: '', items: [], updatedAt: Date.now() },
      lastUsage: null,
      totalUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, cachedTokens: 0, cacheWriteTokens: 0 },
      checkpointTurnCtx: null,
      lastCompactedMsgCount: 0,
      finalText: '',
      error: null,
      errorCode: null,
      startedAt: Date.now(),
      updatedAt: Date.now(),
      promise: null,
    };

    runs.set(sessionId, run);
    emit({
      type: 'run_start',
      sessionId,
      runId,
      turnId,
      projectRoot,
      mode,
      maxRounds,
      round: 0,
    });

    // 异步启动主循环，防止调用方同步返回前事件乱序
    run.promise = Promise.resolve().then(() => runLoop(run));

    return {
      ok: true,
      sessionId,
      runId,
      turnId,
      status: run.status,
      maxRounds: run.maxRounds,
    };
  }

  function continueRun(sessionId, extraRounds = 15) {
    const run = runs.get(sessionId);
    if (!run) {
      return { ok: false, sessionId, error: `未找到会话: ${sessionId}` };
    }
    if (run.status !== 'max_rounds') {
      return { ok: false, sessionId, error: `会话当前状态为 ${run.status}，无法续跑` };
    }
    const extra = Math.max(1, Math.min(100, Number(extraRounds) || 15));
    run.maxRounds = Math.min(200, run.maxRounds + extra);
    run.abortController = new AbortController();
    setStatus(run, 'running');
    emit({
      type: 'run_resumed',
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      round: run.round,
      maxRounds: run.maxRounds,
    });
    run.promise = Promise.resolve().then(() => runLoop(run));
    return {
      ok: true,
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      status: run.status,
      round: run.round,
      maxRounds: run.maxRounds,
    };
  }

  function abortRun(sessionId) {
    const run = runs.get(sessionId);
    if (!run) return { ok: false, sessionId, error: `未找到会话: ${sessionId}` };
    if (!isActiveStatus(run.status) && run.status !== 'max_rounds') {
      return { ok: true, sessionId, aborted: false, status: run.status };
    }
    if (run.status === 'max_rounds') {
      finalizeRun(run, 'aborted');
      return { ok: true, sessionId, aborted: true, status: 'aborted' };
    }
    try { run.abortController.abort(); } catch {}
    return { ok: true, sessionId, aborted: true, status: 'aborting' };
  }

  function steerRun(sessionId, input) {
    const run = runs.get(sessionId);
    if (!run || !isActiveStatus(run.status)) {
      return { ok: false, sessionId, error: '当前会话未在运行中，无法插入指令' };
    }
    const text = typeof input === 'string' ? input.trim() : String(input?.text || '').trim();
    const attachments = typeof input === 'object' && input ? input.attachments : undefined;
    if (!text && !(Array.isArray(attachments) && attachments.length)) {
      return { ok: false, sessionId, error: '插入指令内容不能为空' };
    }
    const steer = {
      id: 'st_' + randomUUID().replace(/-/g, '').slice(0, 10),
      text,
      attachments,
      createdAt: Date.now(),
    };
    run.steers.push(steer);
    emit({
      type: 'steer_queued',
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      steer: { id: steer.id, text: steer.text, createdAt: steer.createdAt },
    });
    return { ok: true, sessionId, steer: { id: steer.id, text: steer.text, createdAt: steer.createdAt } };
  }

  function enqueueMessage(sessionId, input) {
    const run = runs.get(sessionId);
    if (!run || !isActiveStatus(run.status)) {
      return { ok: false, sessionId, error: '当前会话未在运行中，请直接发起新对话' };
    }
    const text = typeof input === 'string' ? input.trim() : String(input?.text || '').trim();
    const attachments = typeof input === 'object' && input ? input.attachments : undefined;
    if (!text && !(Array.isArray(attachments) && attachments.length)) {
      return { ok: false, sessionId, error: '排队消息内容不能为空' };
    }
    const item = {
      id: 'qmsg_' + randomUUID().replace(/-/g, '').slice(0, 10),
      text,
      attachments,
      createdAt: Date.now(),
    };
    run.queue.push(item);
    emitQueueUpdate(run);
    return {
      ok: true,
      sessionId,
      item: { id: item.id, text: item.text, createdAt: item.createdAt },
      queue: run.queue.map(q => ({ id: q.id, text: q.text, createdAt: q.createdAt })),
    };
  }

  function removeQueuedMessage(sessionId, itemId) {
    const run = runs.get(sessionId);
    if (!run) return { ok: false, sessionId, error: `未找到会话: ${sessionId}` };
    const before = run.queue.length;
    run.queue = run.queue.filter(q => q.id !== itemId);
    const removed = run.queue.length !== before;
    if (removed) emitQueueUpdate(run);
    return {
      ok: true,
      sessionId,
      removed,
      queue: run.queue.map(q => ({ id: q.id, text: q.text, createdAt: q.createdAt })),
    };
  }

  function answerQuestion(sessionId, questionId, answer) {
    const run = runs.get(sessionId);
    if (!run || !run.pendingQuestion) {
      return { ok: false, sessionId, error: '当前会话没有等待答复的问题' };
    }
    if (questionId && run.pendingQuestion.questionId !== questionId) {
      return { ok: false, sessionId, error: `questionId 不匹配（期望 ${run.pendingQuestion.questionId}）` };
    }
    const pending = run.pendingQuestion;
    run.pendingQuestion = null;
    pending.resolve(answer);
    return { ok: true, sessionId, questionId: pending.questionId };
  }

  function resolveApproval(sessionId, approvalId, decision) {
    const run = runs.get(sessionId);
    if (!run || !run.pendingApproval) {
      return { ok: false, sessionId, error: '当前会话没有等待审批的操作' };
    }
    if (approvalId && run.pendingApproval.approvalId !== approvalId) {
      return { ok: false, sessionId, error: `approvalId 不匹配（期望 ${run.pendingApproval.approvalId}）` };
    }
    const pending = run.pendingApproval;
    run.pendingApproval = null;
    const normalized = typeof decision === 'boolean'
      ? { approved: decision, scope: 'once' }
      : { approved: Boolean(decision && decision.approved === true), scope: decision?.scope || 'once', reason: decision?.reason || '' };
    pending.resolve(normalized);
    return { ok: true, sessionId, approvalId: pending.approvalId, approved: normalized.approved };
  }

  async function compactSession(sessionId, opts = {}) {
    const run = runs.get(sessionId);
    if (run) {
      const res = await performCompaction(run, {
        reason: 'manual',
        cfgOverride: opts.cfg,
        keepRecent: opts.keepRecent,
      });
      return { ok: true, sessionId, ...res };
    }
    if (Array.isArray(opts.messages)) {
      const res = await compactMessages({
        cfg: opts.cfg,
        messages: opts.messages,
        aiService,
        keepRecent: opts.keepRecent ?? 6,
      });
      return { ok: true, sessionId, ...res };
    }
    return { ok: false, sessionId, error: `未找到会话 ${sessionId}，且未传入 messages` };
  }

  function serializeRunSummary(run) {
    return {
      sessionId: run.sessionId,
      runId: run.runId,
      turnId: run.turnId,
      projectRoot: run.projectRoot,
      mode: run.mode,
      status: run.status,
      round: run.round,
      maxRounds: run.maxRounds,
      queueCount: run.queue.length,
      steerCount: run.steers.length,
      hasPendingQuestion: Boolean(run.pendingQuestion),
      hasPendingApproval: Boolean(run.pendingApproval),
      todo: run.todoState,
      activeToolkits: [...run.activeToolkits],
      lastUsage: run.lastUsage,
      totalUsage: { ...run.totalUsage },
      startedAt: run.startedAt,
      updatedAt: run.updatedAt,
    };
  }

  function listRuns() {
    return Array.from(runs.values())
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(serializeRunSummary);
  }

  function getRunState(sessionId) {
    const run = runs.get(sessionId);
    if (!run) return null;
    return {
      ...serializeRunSummary(run),
      queue: run.queue.map(q => ({ id: q.id, text: q.text, createdAt: q.createdAt })),
      pendingQuestion: run.pendingQuestion ? {
        questionId: run.pendingQuestion.questionId,
        callId: run.pendingQuestion.callId,
        question: run.pendingQuestion.question,
        options: run.pendingQuestion.options,
        allowCustom: run.pendingQuestion.allowCustom,
        createdAt: run.pendingQuestion.createdAt,
      } : null,
      pendingApproval: run.pendingApproval ? {
        approvalId: run.pendingApproval.approvalId,
        callId: run.pendingApproval.callId,
        kind: run.pendingApproval.kind,
        toolName: run.pendingApproval.toolName,
        summary: run.pendingApproval.summary,
        detail: run.pendingApproval.detail,
        danger: run.pendingApproval.danger,
        createdAt: run.pendingApproval.createdAt,
      } : null,
      messagesCount: run.messages.length,
      finalText: run.finalText,
      error: run.error,
      errorCode: run.errorCode,
    };
  }

  function waitForRun(sessionId) {
    const run = runs.get(sessionId);
    return run && run.promise ? run.promise : Promise.resolve(null);
  }

  async function disposeAll() {
    for (const run of runs.values()) {
      if (isActiveStatus(run.status)) {
        try { run.abortController.abort(); } catch {}
      }
    }
    const promises = Array.from(runs.values()).map(r => r.promise).filter(Boolean);
    await Promise.allSettled(promises);
    await Promise.allSettled([
      shellJobs?.disposeAll ? shellJobs.disposeAll() : Promise.resolve(),
      mcpManager?.disposeAll ? mcpManager.disposeAll() : Promise.resolve(),
    ]);
  }

  return {
    startRun,
    continueRun,
    abortRun,
    steerRun,
    enqueueMessage,
    removeQueuedMessage,
    answerQuestion,
    resolveApproval,
    compactSession,
    listRuns,
    getRunState,
    waitForRun,
    disposeAll,
    // 供诊断与上层复用
    checkpointStore,
    mcpManager,
    memoryStore,
    shellJobs,
  };
}

module.exports = {
  createStandardAgentRuntime,
  assembleSystemPrompt,
  isDangerousCommand,
  computeLineDiffStats,
  resolveProjectPath,
};
