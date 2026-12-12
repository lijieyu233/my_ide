'use strict';

// Skills 自动发现 + 多源项目规则聚合 + 本地项目长期记忆库（含明文密钥拦截）。
const fs = require('fs');
const path = require('path');
const os = require('os');
const { randomUUID } = require('crypto');
const { writeFileAtomic, hashProjectRoot } = require('./ai-checkpoint');

const MAX_SKILL_BYTES = 32 * 1024;
const RULE_CANDIDATES = [
  '.myide/ai-rules.md',
  'AGENTS.md',
  'CLAUDE.md',
  'GEMINI.md',
  '.cursorrules',
];

const SENSITIVE_PATTERNS = [
  { name: 'OpenAI/Anthropic 风格密钥', re: /\bsk-[A-Za-z0-9_-]{16,}\b/ },
  { name: 'GitHub Personal Access Token', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { name: 'Google API Key', re: /\bAIza[0-9A-Za-z_-]{20,}\b/ },
  { name: 'PEM 私钥', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
];

function stripQuotes(val) {
  const s = String(val || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function parseSkillMarkdown(rawText, fallbackName) {
  const normalized = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  let frontmatter = {};
  let body = normalized;

  const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (fmMatch) {
    const fmLines = fmMatch[1].split('\n');
    body = normalized.slice(fmMatch[0].length);
    for (let i = 0; i < fmLines.length; i++) {
      const line = fmLines[i];
      const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
      if (!kv) continue;
      const key = kv[1].trim().toLowerCase();
      let val = kv[2].trim();
      if (val === '|' || val === '>') {
        const block = [];
        while (i + 1 < fmLines.length && (/^\s+/.test(fmLines[i + 1]) || fmLines[i + 1].trim() === '')) {
          i++;
          block.push(fmLines[i].replace(/^\s+/, ''));
        }
        val = val === '>' ? block.join(' ').trim() : block.join('\n').trim();
      } else {
        val = stripQuotes(val);
      }
      frontmatter[key] = val;
    }
  }

  const name = (frontmatter.name && frontmatter.name.trim()) || fallbackName;
  let description = (frontmatter.description && frontmatter.description.trim()) || '';
  if (!description) {
    for (const line of body.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      description = trimmed.replace(/^#+\s*/, '').trim();
      if (description) break;
    }
  }

  return {
    name,
    description,
    frontmatter,
    body: body.trim(),
  };
}

function getDefaultExternalGlobalSkillDirs() {
  const home = os.homedir();
  return [
    { dir: path.join(home, '.gemini', 'antigravity', 'skills'), source: 'antigravity' },
    { dir: path.join(home, '.agents', 'skills'), source: 'agents' },
    { dir: path.join(home, '.claude', 'skills'), source: 'claude' },
    { dir: path.join(home, '.codex', 'skills'), source: 'codex' },
  ];
}

function getProjectExternalSkillDirs(resolvedRoot) {
  return [
    { dir: path.join(resolvedRoot, '.agents', 'skills'), source: 'project-agents' },
    { dir: path.join(resolvedRoot, '.claude', 'skills'), source: 'project-claude' },
    { dir: path.join(resolvedRoot, '.gemini', 'skills'), source: 'project-gemini' },
  ];
}

function getDefaultGlobalRuleFiles() {
  const home = os.homedir();
  return [
    { path: path.join(home, '.gemini', 'GEMINI.md'), label: '全局 GEMINI.md' },
    { path: path.join(home, '.claude', 'CLAUDE.md'), label: '全局 CLAUDE.md' },
    { path: path.join(home, '.codex', 'AGENTS.md'), label: '全局 AGENTS.md' },
  ];
}

function canonicalPathKey(filePath) {
  let resolved = path.resolve(filePath);
  try {
    resolved = fs.realpathSync(resolved);
  } catch {
    // 忽略 realpath 失败，回退至 path.resolve
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function scanSkillsDirectory(dirPath, scope, { source = 'myide', synced = false } = {}) {
  if (!dirPath || !fs.existsSync(dirPath)) return [];
  let entries;
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }

  const found = [];
  for (const entry of entries) {
    const skillDir = path.join(dirPath, entry.name);
    if (!entry.isDirectory()) {
      if (!entry.isSymbolicLink()) continue;
      try {
        if (!fs.statSync(skillDir).isDirectory()) continue;
      } catch {
        continue;
      }
    }
    const skillFile = path.join(skillDir, 'SKILL.md');
    if (!fs.existsSync(skillFile)) continue;
    try {
      const stat = fs.statSync(skillFile);
      if (!stat.isFile()) continue;
      // 仅读取头部足够提取 frontmatter 与首段描述的字节，避免扫描期读取大文件。
      const previewSize = Math.min(stat.size, 8192);
      const buf = Buffer.alloc(previewSize);
      const fd = fs.openSync(skillFile, 'r');
      let bytesRead = 0;
      try {
        bytesRead = fs.readSync(fd, buf, 0, previewSize, 0);
      } finally {
        fs.closeSync(fd);
      }
      const parsed = parseSkillMarkdown(buf.subarray(0, bytesRead).toString('utf8'), entry.name);
      found.push({
        name: parsed.name,
        description: parsed.description,
        scope,
        source,
        synced: Boolean(synced),
        dir: skillDir,
        path: skillFile,
      });
    } catch {
      // 单个损坏 Skill 不影响整体发现
    }
  }
  return found;
}

function discoverSkills({ projectRoot, globalSkillsDir, includeExternal = true, externalGlobalDirs } = {}) {
  const byName = new Map();

  // 1. 全局外部生态目录（低优先级，仅在允许外部同步且未用自定义 globalSkillsDir 隔离时自动扫描本机默认目录）
  if (includeExternal !== false) {
    let extDirs = [];
    if (Array.isArray(externalGlobalDirs)) {
      extDirs = externalGlobalDirs
        .map((item) => (typeof item === 'string'
          ? { dir: item, source: 'external' }
          : (item && item.dir ? { dir: item.dir, source: item.source || 'external' } : null)))
        .filter(Boolean);
    } else if (!globalSkillsDir) {
      extDirs = getDefaultExternalGlobalSkillDirs();
    }
    for (const item of extDirs) {
      for (const skill of scanSkillsDirectory(path.resolve(item.dir), 'global', { source: item.source, synced: true })) {
        byName.set(skill.name.toLowerCase(), skill);
      }
    }
  }

  // 2. 全局 KiraKira 目录（覆盖全局外部生态同名 Skill）
  const globalDir = path.resolve(
    globalSkillsDir || path.join(os.homedir(), '.myide', 'skills')
  );
  for (const skill of scanSkillsDirectory(globalDir, 'global', { source: 'myide', synced: false })) {
    byName.set(skill.name.toLowerCase(), skill);
  }

  // 3. 项目级目录（先项目外部生态，再 .myide/skills，同名高优先级覆盖低优先级）
  if (projectRoot) {
    const resolvedRoot = path.resolve(projectRoot);
    if (includeExternal !== false) {
      for (const item of getProjectExternalSkillDirs(resolvedRoot)) {
        for (const skill of scanSkillsDirectory(item.dir, 'project', { source: item.source, synced: true })) {
          byName.set(skill.name.toLowerCase(), skill);
        }
      }
    }
    const projectDir = path.join(resolvedRoot, '.myide', 'skills');
    for (const skill of scanSkillsDirectory(projectDir, 'project', { source: 'project', synced: false })) {
      byName.set(skill.name.toLowerCase(), skill);
    }
  }

  return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function readSkillBody(skillPath, { maxBytes = MAX_SKILL_BYTES } = {}) {
  if (!skillPath || typeof skillPath !== 'string') {
    return { ok: false, error: 'skillPath 必须为非空字符串' };
  }
  const absPath = path.resolve(skillPath);
  let stat;
  try {
    stat = fs.statSync(absPath);
  } catch (err) {
    return { ok: false, error: `读取 Skill 失败: ${err.message}`, path: absPath };
  }
  if (!stat.isFile()) {
    return { ok: false, error: '目标不是普通文件', path: absPath };
  }

  const limit = Math.min(Math.max(1024, Number(maxBytes) || MAX_SKILL_BYTES), MAX_SKILL_BYTES);
  const truncated = stat.size > limit;
  const readLen = Math.min(stat.size, limit);
  const buf = Buffer.alloc(readLen);
  const fd = fs.openSync(absPath, 'r');
  let bytesRead = 0;
  try {
    bytesRead = fs.readSync(fd, buf, 0, readLen, 0);
  } finally {
    fs.closeSync(fd);
  }

  const rawText = buf.subarray(0, bytesRead).toString('utf8');
  const fallbackName = path.basename(path.dirname(absPath));
  const parsed = parseSkillMarkdown(rawText, fallbackName);
  const body = truncated
    ? `${parsed.body}\n\n[... Skill 正文超过 ${limit} 字节上限，已截断 ...]`
    : parsed.body;

  return {
    ok: true,
    path: absPath,
    name: parsed.name,
    description: parsed.description,
    body,
    bytes: bytesRead,
    totalBytes: stat.size,
    truncated,
  };
}

function loadProjectRules(projectRoot, opts = {}) {
  const {
    maxChars = 12000,
    includeGlobal = true,
    globalRuleFiles,
    externalGlobalRuleFiles,
  } = opts || {};

  const hasProject = Boolean(projectRoot && typeof projectRoot === 'string');
  if (!hasProject && includeGlobal === false) {
    return { text: '', sources: [], truncated: false };
  }

  const limit = Math.max(100, Number(maxChars) || 12000);
  const candidates = [];

  if (hasProject) {
    const resolvedRoot = path.resolve(projectRoot);
    for (const relPath of RULE_CANDIDATES) {
      candidates.push({
        absPath: path.join(resolvedRoot, relPath),
        relPath,
        scope: 'project',
      });
    }
  }

  if (includeGlobal !== false) {
    const injectedGlobals = globalRuleFiles ?? externalGlobalRuleFiles;
    const rawGlobals = Array.isArray(injectedGlobals)
      ? injectedGlobals
      : getDefaultGlobalRuleFiles();
    for (const entry of rawGlobals) {
      if (!entry) continue;
      if (typeof entry === 'string') {
        const absPath = path.resolve(entry);
        candidates.push({
          absPath,
          relPath: `全局 ${path.basename(absPath)}`,
          scope: 'global',
        });
      } else if (typeof entry === 'object') {
        const rawPath = entry.path || entry.filePath;
        if (!rawPath) continue;
        const absPath = path.resolve(rawPath);
        candidates.push({
          absPath,
          relPath: entry.label || entry.relPath || `全局 ${path.basename(absPath)}`,
          scope: 'global',
        });
      }
    }
  }

  const sections = [];
  const sources = [];
  const seenPaths = new Set();
  let remaining = limit;
  let truncated = false;

  for (const item of candidates) {
    const { absPath, relPath, scope } = item;
    if (!fs.existsSync(absPath)) continue;
    const pathKey = canonicalPathKey(absPath);
    if (seenPaths.has(pathKey)) continue;
    seenPaths.add(pathKey);

    let stat;
    try {
      stat = fs.statSync(absPath);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;

    let content;
    try {
      content = fs.readFileSync(absPath, 'utf8').replace(/^\uFEFF/, '').trim();
    } catch {
      continue;
    }
    if (!content) continue;

    const header = `## [${relPath}]\n`;
    const separator = sections.length > 0 ? '\n\n' : '';
    const overhead = separator.length + header.length;

    if (remaining <= overhead + 20) {
      truncated = true;
      break;
    }

    const availableForBody = remaining - overhead;
    let chunk = content;
    let fileTruncated = false;
    if (content.length > availableForBody) {
      chunk = content.slice(0, availableForBody);
      fileTruncated = true;
      truncated = true;
    }

    sections.push(separator + header + chunk);
    sources.push({ relPath, chars: chunk.length, truncated: fileTruncated, scope });
    remaining -= overhead + chunk.length;

    if (fileTruncated) break;
  }

  let text = sections.join('');
  if (truncated) {
    text += `\n\n[... 项目规则总长度已达 ${limit} 字符上限，其余内容已截断 ...]`;
  }
  return { text, sources, truncated };
}

function detectSensitiveSecret(text) {
  const sample = String(text || '');
  for (const rule of SENSITIVE_PATTERNS) {
    if (rule.re.test(sample)) {
      return { matched: true, kind: rule.name };
    }
  }
  return { matched: false, kind: null };
}

function checkFieldsForSecrets({ title, content, tags }) {
  const fields = [title, content, ...(Array.isArray(tags) ? tags : [])];
  for (const f of fields) {
    const hit = detectSensitiveSecret(f);
    if (hit.matched) return hit;
  }
  return { matched: false, kind: null };
}

function createMemoryStore({ baseDir } = {}) {
  const rootBaseDir = path.resolve(
    baseDir || path.join(os.homedir(), '.myide', 'ai-memory')
  );

  function getStorePath(projectRoot) {
    return path.join(rootBaseDir, hashProjectRoot(projectRoot) + '.json');
  }

  function readItems(projectRoot) {
    const filePath = getStorePath(projectRoot);
    if (!fs.existsSync(filePath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return Array.isArray(parsed && parsed.items) ? parsed.items : [];
    } catch {
      return [];
    }
  }

  function saveItems(projectRoot, items) {
    const filePath = getStorePath(projectRoot);
    const payload = {
      schema: 1,
      projectRoot: path.resolve(projectRoot),
      updatedAt: Date.now(),
      items,
    };
    writeFileAtomic(filePath, JSON.stringify(payload, null, 2));
  }

  function list(projectRoot) {
    return readItems(projectRoot)
      .slice()
      .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  }

  function add(projectRoot, { title = '', content = '', category = 'note', tags = [] } = {}) {
    const cleanTitle = String(title || '').trim();
    const cleanContent = String(content || '').trim();
    if (!cleanTitle && !cleanContent) {
      return { ok: false, error: '记忆标题和内容不能同时为空', code: 'EMPTY_MEMORY' };
    }
    const cleanTags = Array.isArray(tags)
      ? [...new Set(tags.map((t) => String(t || '').trim()).filter(Boolean))]
      : [];

    const secretHit = checkFieldsForSecrets({
      title: cleanTitle,
      content: cleanContent,
      tags: cleanTags,
    });
    if (secretHit.matched) {
      return {
        ok: false,
        code: 'SENSITIVE_SECRET_DETECTED',
        error: `检测到明文敏感信息（${secretHit.kind}），已拒绝写入本地长期记忆`,
      };
    }

    const now = Date.now();
    const item = {
      id: 'mem_' + randomUUID().replace(/-/g, '').slice(0, 12),
      title: cleanTitle || cleanContent.slice(0, 40),
      content: cleanContent,
      category: String(category || 'note').trim() || 'note',
      tags: cleanTags,
      createdAt: now,
      updatedAt: now,
    };

    const items = readItems(projectRoot);
    items.push(item);
    saveItems(projectRoot, items);
    return { ok: true, item };
  }

  function update(projectRoot, id, patch = {}) {
    const items = readItems(projectRoot);
    const idx = items.findIndex((x) => x.id === id);
    if (idx === -1) {
      return { ok: false, error: `未找到记忆条目: ${id}`, code: 'NOT_FOUND' };
    }

    const current = items[idx];
    const nextTitle = patch.title !== undefined ? String(patch.title).trim() : current.title;
    const nextContent = patch.content !== undefined ? String(patch.content).trim() : current.content;
    const nextCategory = patch.category !== undefined
      ? (String(patch.category).trim() || 'note')
      : current.category;
    const nextTags = patch.tags !== undefined
      ? (Array.isArray(patch.tags) ? [...new Set(patch.tags.map((t) => String(t || '').trim()).filter(Boolean))] : current.tags)
      : current.tags;

    const secretHit = checkFieldsForSecrets({
      title: nextTitle,
      content: nextContent,
      tags: nextTags,
    });
    if (secretHit.matched) {
      return {
        ok: false,
        code: 'SENSITIVE_SECRET_DETECTED',
        error: `检测到明文敏感信息（${secretHit.kind}），已拒绝更新本地长期记忆`,
      };
    }

    const updated = {
      ...current,
      title: nextTitle,
      content: nextContent,
      category: nextCategory,
      tags: nextTags,
      updatedAt: Date.now(),
    };
    items[idx] = updated;
    saveItems(projectRoot, items);
    return { ok: true, item: updated };
  }

  function remove(projectRoot, id) {
    const items = readItems(projectRoot);
    const next = items.filter((x) => x.id !== id);
    if (next.length === items.length) {
      return { ok: false, removed: false, error: `未找到记忆条目: ${id}`, code: 'NOT_FOUND' };
    }
    saveItems(projectRoot, next);
    return { ok: true, removed: true, id };
  }

  function search(projectRoot, query) {
    const raw = String(query || '').trim().toLowerCase();
    const items = list(projectRoot);
    if (!raw) return items;
    const tokens = raw.split(/\s+/).filter(Boolean);

    const scored = [];
    for (const item of items) {
      const titleLow = String(item.title || '').toLowerCase();
      const contentLow = String(item.content || '').toLowerCase();
      const catLow = String(item.category || '').toLowerCase();
      const tagsLow = (item.tags || []).join(' ').toLowerCase();
      const full = `${titleLow} ${contentLow} ${catLow} ${tagsLow}`;

      if (!tokens.every((tok) => full.includes(tok))) continue;
      let score = 0;
      for (const tok of tokens) {
        if (titleLow.includes(tok)) score += 3;
        if (tagsLow.includes(tok)) score += 2;
        if (catLow.includes(tok)) score += 2;
        if (contentLow.includes(tok)) score += 1;
      }
      scored.push({ item, score });
    }

    scored.sort((a, b) => b.score - a.score || (b.item.updatedAt - a.item.updatedAt));
    return scored.map((s) => s.item);
  }

  function formatForPrompt(projectRoot, { maxChars = 3000 } = {}) {
    const items = list(projectRoot);
    if (!items.length) return '';
    const limit = Math.max(100, Number(maxChars) || 3000);
    const lines = [];
    let used = 0;
    let truncated = false;

    for (const item of items) {
      const tagStr = item.tags && item.tags.length ? ` [tags: ${item.tags.join(', ')}]` : '';
      const line = `- [${item.category}] **${item.title}**: ${item.content}${tagStr}`;
      const extra = (lines.length ? 1 : 0) + line.length;
      if (used + extra > limit) {
        truncated = true;
        break;
      }
      lines.push(line);
      used += extra;
    }

    if (!lines.length && items.length) {
      const first = items[0];
      return `- [${first.category}] **${first.title}**: ${first.content}`.slice(0, limit);
    }
    if (truncated) {
      lines.push('[... 更多长期记忆已省略 ...]');
    }
    return lines.join('\n');
  }

  return {
    baseDir: rootBaseDir,
    list,
    add,
    update,
    remove,
    search,
    formatForPrompt,
  };
}

module.exports = {
  discoverSkills,
  readSkillBody,
  loadProjectRules,
  createMemoryStore,
  detectSensitiveSecret,
  parseSkillMarkdown,
};
