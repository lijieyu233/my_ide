'use strict';

const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const defaultMode = 'ask';
const modes = ['ask', 'workspace-auto', 'full-access'];
const labels = Object.freeze({
  ask: '按操作确认',
  'workspace-auto': '工作区自动',
  'full-access': '完全权限',
});

const TOOL_PERMISSION_VALUES = ['', 'request-review', 'proceed-in-sandbox', 'strict', 'always-proceed'];
const TOOL_PERMISSION_RANK = Object.freeze({
  strict: 0,
  '': 1,
  'request-review': 1,
  'proceed-in-sandbox': 2,
  'always-proceed': 3,
});
const AGENT_MODE_VALUES = ['', 'default', 'accept-edits', 'auto'];
const AGENT_MODE_RANK = Object.freeze({
  '': 0,
  default: 0,
  'accept-edits': 1,
  auto: 2,
});
const RULE_PATTERN = /^(read_file|write_file|read_url|execute_url|command|unsandboxed|mcp)\((.+)\)$/;
const MAX_RULE_LENGTH = 500;
const MAX_RULES_PER_LIST = 200;
const MAX_CLI_SETTINGS_BYTES = 1024 * 1024;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

const valid = mode => typeof mode === 'string' && Object.hasOwn(labels, mode);
const rank = mode => modes.indexOf(valid(mode) ? mode : defaultMode);
const skipPermissions = mode => mode === 'full-access';
function describe(mode) {
  const normalized = valid(mode) ? mode : defaultMode;
  return { mode: normalized, label: labels[normalized] };
}

function normalizeForCompare(value) {
  const resolved = path.resolve(value).replace(/^\\\\\?\\/, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function realpathWithMissingTail(target) {
  const resolved = path.resolve(target);
  const missing = [];
  let cursor = resolved;
  while (true) {
    try {
      const real = fsSync.realpathSync(cursor);
      return missing.length ? path.join(real, ...missing.reverse()) : real;
    } catch (error) {
      if (error?.code !== 'ENOENT') return null;
      const parent = path.dirname(cursor);
      if (parent === cursor) return null;
      missing.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

function hasGitSegment(filePath) {
  return path.resolve(filePath).split(/[\\/]+/).some(segment => segment.toLowerCase() === '.git');
}

function isWithinDirectory(target, root) {
  const rel = path.relative(normalizeForCompare(root), normalizeForCompare(target));
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}

function isProtectedMatch(candidate, protectedFiles) {
  if (!Array.isArray(protectedFiles) || !protectedFiles.length) return false;
  const candidateResolved = normalizeForCompare(candidate);
  const candidateReal = realpathWithMissingTail(candidate);
  const candidateRealNorm = candidateReal ? normalizeForCompare(candidateReal) : '';
  for (const item of protectedFiles) {
    if (typeof item !== 'string' || !item.trim()) continue;
    const itemResolved = normalizeForCompare(item);
    const itemReal = realpathWithMissingTail(item);
    const itemRealNorm = itemReal ? normalizeForCompare(itemReal) : '';
    if (candidateResolved === itemResolved || (candidateRealNorm && itemRealNorm && candidateRealNorm === itemRealNorm)) {
      return true;
    }
  }
  return false;
}

function shouldAutoAllow({ mode, cwd, toolCall, projectTree = false, protectedFiles = [] } = {}) {
  if (mode !== 'workspace-auto' || projectTree) return false;
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return false;
  if (!toolCall || typeof toolCall !== 'object' || Array.isArray(toolCall)) return false;
  if (toolCall.kind === 'execute' || toolCall.kind === 'fetch') return false;

  const rawInput = toolCall.rawInput && typeof toolCall.rawInput === 'object' && !Array.isArray(toolCall.rawInput)
    ? toolCall.rawInput
    : null;
  if (rawInput) {
    for (const key of ['command', 'cmd', 'script', 'CommandLine', 'url']) {
      if (typeof rawInput[key] === 'string' && rawInput[key].trim()) return false;
    }
  }

  const paths = [];
  if (rawInput) {
    for (const key of ['path', 'file_path', 'filePath']) {
      if (typeof rawInput[key] === 'string' && rawInput[key].trim()) paths.push(rawInput[key]);
    }
  }
  if (Array.isArray(toolCall.content)) {
    for (const part of toolCall.content) {
      if (part?.type === 'diff' && typeof part.path === 'string' && part.path.trim()) {
        paths.push(part.path);
      }
    }
  }
  if (!paths.length) return false;

  let realCwd;
  try {
    realCwd = fsSync.realpathSync(cwd);
    if (!fsSync.statSync(realCwd).isDirectory()) return false;
  } catch {
    return false;
  }

  for (const candidate of paths) {
    if (typeof candidate !== 'string' || !candidate.trim() || candidate.includes('\0')) return false;
    const resolved = path.isAbsolute(candidate) ? path.resolve(candidate) : path.resolve(cwd, candidate);
    const realTarget = realpathWithMissingTail(resolved);
    if (!realTarget) return false;
    if (!isWithinDirectory(realTarget, realCwd)) return false;
    if (hasGitSegment(resolved) || hasGitSegment(realTarget)) return false;
    if (isProtectedMatch(resolved, protectedFiles) || isProtectedMatch(realTarget, protectedFiles)) return false;
  }
  return true;
}

function defaultCliSettingsPath() {
  return path.join(os.homedir(), '.gemini', 'antigravity-cli', 'settings.json');
}

function validateRule(rule) {
  if (typeof rule !== 'string' || rule.length > MAX_RULE_LENGTH || /[\x00-\x1f\x7f]/.test(rule)) return false;
  if (rule.trim() !== rule) return false;
  const match = RULE_PATTERN.exec(rule);
  if (!match) return false;
  const inner = match[2];
  return inner.length > 0 && inner.trim() === inner;
}

function normalizeRuleList(list) {
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw fail('AGY_CLI_SETTINGS_INVALID', 'Antigravity CLI 权限规则列表必须是数组');
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!validateRule(item)) throw fail('AGY_CLI_SETTINGS_INVALID', 'Antigravity CLI 权限规则格式无效');
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
    if (out.length > MAX_RULES_PER_LIST) throw fail('AGY_CLI_SETTINGS_INVALID', 'Antigravity CLI 权限规则数量超出上限');
  }
  return out;
}

function sanitizeExistingRuleList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (validateRule(item) && !seen.has(item)) {
      seen.add(item);
      out.push(item);
      if (out.length >= MAX_RULES_PER_LIST) break;
    }
  }
  return out;
}

async function readCliSettings({ settingsPath } = {}) {
  const target = settingsPath || defaultCliSettingsPath();
  let raw;
  try {
    const stat = await fs.stat(target);
    if (stat.size > MAX_CLI_SETTINGS_BYTES) throw fail('AGY_CLI_SETTINGS_INVALID', 'Antigravity CLI 配置文件过大');
    raw = await fs.readFile(target, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return {
        ok: true,
        exists: false,
        path: target,
        toolPermission: '',
        agentMode: '',
        allowNonWorkspaceAccess: false,
        permissions: { allow: [], ask: [], deny: [] },
      };
    }
    if (error?.code === 'AGY_CLI_SETTINGS_INVALID') throw error;
    throw fail('AGY_CLI_SETTINGS_INVALID', '无法读取 Antigravity CLI 配置文件');
  }

  let parsed;
  try {
    parsed = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    throw fail('AGY_CLI_SETTINGS_INVALID', 'Antigravity CLI settings.json 解析失败');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw fail('AGY_CLI_SETTINGS_INVALID', 'Antigravity CLI settings.json 结构无效');
  }

  const toolPermission = typeof parsed.toolPermission === 'string' && TOOL_PERMISSION_VALUES.includes(parsed.toolPermission)
    ? parsed.toolPermission
    : '';
  const agentMode = typeof parsed.agentMode === 'string' && AGENT_MODE_VALUES.includes(parsed.agentMode)
    ? parsed.agentMode
    : '';
  const allowNonWorkspaceAccess = parsed.allowNonWorkspaceAccess === true;
  const perms = parsed.permissions && typeof parsed.permissions === 'object' && !Array.isArray(parsed.permissions)
    ? parsed.permissions
    : {};

  return {
    ok: true,
    exists: true,
    path: target,
    toolPermission,
    agentMode,
    allowNonWorkspaceAccess,
    permissions: {
      allow: sanitizeExistingRuleList(perms.allow),
      ask: sanitizeExistingRuleList(perms.ask),
      deny: sanitizeExistingRuleList(perms.deny),
    },
  };
}

function normalizeCliPermissionsInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw fail('AGY_CLI_SETTINGS_INVALID', 'Antigravity CLI 权限输入无效');
  }
  const normalized = {};
  if (Object.hasOwn(input, 'toolPermission')) {
    if (typeof input.toolPermission !== 'string' || !TOOL_PERMISSION_VALUES.includes(input.toolPermission)) {
      throw fail('AGY_CLI_SETTINGS_INVALID', 'toolPermission 取值无效');
    }
    normalized.toolPermission = input.toolPermission;
  }
  if (Object.hasOwn(input, 'agentMode')) {
    if (typeof input.agentMode !== 'string' || !AGENT_MODE_VALUES.includes(input.agentMode)) {
      throw fail('AGY_CLI_SETTINGS_INVALID', 'agentMode 取值无效');
    }
    normalized.agentMode = input.agentMode;
  }
  if (Object.hasOwn(input, 'allowNonWorkspaceAccess')) {
    if (typeof input.allowNonWorkspaceAccess !== 'boolean') {
      throw fail('AGY_CLI_SETTINGS_INVALID', 'allowNonWorkspaceAccess 必须是布尔值');
    }
    normalized.allowNonWorkspaceAccess = input.allowNonWorkspaceAccess;
  }
  if (input.permissions !== undefined && (!input.permissions || typeof input.permissions !== 'object' || Array.isArray(input.permissions))) {
    throw fail('AGY_CLI_SETTINGS_INVALID', 'permissions 结构无效');
  }
  const perms = input.permissions || {};
  normalized.permissions = {
    allow: normalizeRuleList(perms.allow),
    ask: normalizeRuleList(perms.ask),
    deny: normalizeRuleList(perms.deny),
  };
  return normalized;
}

function isCliSettingsEscalation(before = {}, after = {}) {
  const beforePerms = before.permissions || {};
  const afterPerms = after.permissions || {};
  const beforeAllow = new Set(beforePerms.allow || []);
  if ((afterPerms.allow || []).some(rule => !beforeAllow.has(rule))) return true;

  const afterDeny = new Set(afterPerms.deny || []);
  if ((beforePerms.deny || []).some(rule => !afterDeny.has(rule))) return true;

  const afterAsk = new Set(afterPerms.ask || []);
  if ((beforePerms.ask || []).some(rule => !afterAsk.has(rule))) return true;

  if (after.allowNonWorkspaceAccess === true && before.allowNonWorkspaceAccess !== true) return true;

  const beforeTool = before.toolPermission || '';
  const afterTool = after.toolPermission !== undefined ? after.toolPermission : beforeTool;
  if ((TOOL_PERMISSION_RANK[afterTool] ?? 1) > (TOOL_PERMISSION_RANK[beforeTool] ?? 1)) return true;

  const beforeAgent = before.agentMode || '';
  const afterAgent = after.agentMode !== undefined ? after.agentMode : beforeAgent;
  if ((AGENT_MODE_RANK[afterAgent] ?? 0) > (AGENT_MODE_RANK[beforeAgent] ?? 0)) return true;

  return false;
}

async function updateCliSettings(input, { settingsPath } = {}) {
  const target = settingsPath || defaultCliSettingsPath();
  const normalized = normalizeCliPermissionsInput(input);
  let existing = {};
  let hasExisting = false;
  try {
    const stat = await fs.stat(target);
    if (stat.size > MAX_CLI_SETTINGS_BYTES) throw fail('AGY_CLI_SETTINGS_INVALID', 'Antigravity CLI 配置文件过大');
    const raw = await fs.readFile(target, 'utf8');
    existing = raw.trim() ? JSON.parse(raw) : {};
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      throw fail('AGY_CLI_SETTINGS_INVALID', 'Antigravity CLI settings.json 结构无效');
    }
    hasExisting = true;
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      if (error?.code === 'AGY_CLI_SETTINGS_INVALID') throw error;
      throw fail('AGY_CLI_SETTINGS_INVALID', 'Antigravity CLI settings.json 解析失败');
    }
  }

  await fs.mkdir(path.dirname(target), { recursive: true });
  if (hasExisting) {
    try {
      await fs.copyFile(target, target + '.myide-backup', fsSync.constants.COPYFILE_EXCL);
    } catch {}
  }

  const next = { ...existing };
  if (Object.hasOwn(normalized, 'toolPermission')) {
    if (normalized.toolPermission) next.toolPermission = normalized.toolPermission;
    else delete next.toolPermission;
  }
  if (Object.hasOwn(normalized, 'agentMode')) {
    if (normalized.agentMode) next.agentMode = normalized.agentMode;
    else delete next.agentMode;
  }
  if (Object.hasOwn(normalized, 'allowNonWorkspaceAccess')) {
    next.allowNonWorkspaceAccess = normalized.allowNonWorkspaceAccess;
  }
  const existingPerms = existing.permissions && typeof existing.permissions === 'object' && !Array.isArray(existing.permissions)
    ? existing.permissions
    : {};
  next.permissions = {
    ...existingPerms,
    allow: normalized.permissions.allow,
    ask: normalized.permissions.ask,
    deny: normalized.permissions.deny,
  };

  const tmp = target + '.myide-tmp-' + process.pid;
  await fs.writeFile(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8');
  await fs.rename(tmp, target);

  return readCliSettings({ settingsPath: target });
}

module.exports = {
  defaultMode,
  modes,
  labels,
  valid,
  rank,
  skipPermissions,
  describe,
  shouldAutoAllow,
  defaultCliSettingsPath,
  validateRule,
  readCliSettings,
  normalizeCliPermissionsInput,
  isCliSettingsEscalation,
  updateCliSettings,
};
