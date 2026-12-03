// git-ignore.js —— Git 忽略规则管理（.gitignore / .git/info/exclude / 全局忽略 + 动态预设 + 大文件筛查 + 已跟踪处理）
const fs = require('fs');
const os = require('os');
const path = require('path');
const git = require('isomorphic-git');
const gitNative = require('./git-native');

const posix = (p) => String(p || '').split(path.sep).join('/');
const nativePath = (p) => String(p || '').split('/').join(path.sep);

function resolveGitDir(root) {
  const dot = path.join(root, '.git');
  try {
    const st = fs.lstatSync(dot);
    if (st.isDirectory()) return dot;
    if (st.isFile()) {
      const m = /^gitdir:\s*(.+)$/im.exec(fs.readFileSync(dot, 'utf8'));
      if (m) {
        const raw = m[1].trim();
        return path.isAbsolute(raw) ? raw : path.resolve(root, raw);
      }
    }
  } catch {}
  return dot;
}

function readOptional(file) {
  try {
    return { exists: true, content: fs.readFileSync(file, 'utf8') };
  } catch (e) {
    if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return { exists: false, content: '' };
    return { exists: false, content: '', error: String((e && e.message) || e) };
  }
}

async function resolveGlobalIgnore(root) {
  const fallback = path.join(os.homedir(), '.gitignore_global');
  try {
    const r = await gitNative.run(['config', '--global', '--path', '--get', 'core.excludesFile'], { cwd: root, timeout: 4000 });
    if (r && r.ok && r.stdout.trim()) {
      const p = r.stdout.trim();
      return { path: p, configured: true, ...readOptional(p) };
    }
  } catch {}
  // 检查常见 XDG 默认位置，已存在则优先沿用
  const xdg = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'git', 'ignore');
  if (fs.existsSync(xdg)) return { path: xdg, configured: true, ...readOptional(xdg) };
  return { path: fallback, configured: fs.existsSync(fallback), ...readOptional(fallback) };
}

function compileRuleRegex(pattern) {
  let p = pattern;
  const dirOnly = p.endsWith('/');
  if (dirOnly) p = p.slice(0, -1);
  const anchored = p.includes('/');
  p = p.replace(/^\/+/, '');
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '*') {
      if (p[i + 1] === '*') {
        if (p[i + 2] === '/') { re += '(?:.*/)?'; i += 2; }
        else { re += '.*'; i += 1; }
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if ('\\^$.|+()[]{}'.includes(c)) re += '\\' + c;
    else re += c;
  }
  const body = anchored ? '^' + re + '$' : '(?:^|/)' + re + '$';
  return { regex: new RegExp(body), dirOnly, anchored };
}

function parseRulesWithMeta(text, scope, fileLabel) {
  const out = [];
  const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].replace(/\s+$/, '');
    if (!line || line.startsWith('#')) continue;
    const rawPattern = line;
    let negate = false;
    if (line.startsWith('!')) { negate = true; line = line.slice(1); }
    if (!line) continue;
    try {
      const { regex, dirOnly, anchored } = compileRuleRegex(line);
      out.push({ regex, dirOnly, anchored, negate, scope, file: fileLabel, line: i + 1, pattern: rawPattern });
    } catch {}
  }
  return out;
}

// 评估相对路径（POSIX）命中哪条规则（与 Git 语义一致：全局 -> .gitignore -> info/exclude，后命中覆盖前命中）
function evaluateWithRules(relPosix, isDirTarget, rules) {
  const segs = relPosix.split('/').filter(Boolean);
  let hit = null;
  for (let i = 0; i < segs.length; i++) {
    const sub = segs.slice(0, i + 1).join('/');
    const isDir = i < segs.length - 1 || isDirTarget;
    for (const r of rules) {
      if (r.dirOnly && !isDir) continue;
      if (r.regex.test(sub)) hit = { ignored: !r.negate, scope: r.scope, file: r.file, line: r.line, pattern: r.pattern };
    }
    if (i < segs.length - 1 && hit && hit.ignored) return hit;
  }
  return hit;
}

const STACK_CATALOG = [
  { id: 'electron', title: 'Electron / Node', items: ['node_modules/', 'dist/', 'out/', 'release/', '*.log', '.env.local'] },
  { id: 'node', title: 'Node / 前端', items: ['node_modules/', 'dist/', '.vite/', '.env.local', 'coverage/'] },
  { id: 'nextjs', title: 'Next.js / Nuxt', items: ['.next/', '.nuxt/', '.output/', '.turbo/'] },
  { id: 'uniapp', title: 'uni-app / 小程序', items: ['unpackage/', 'node_modules/', 'dist/', '.hbuilderx/'] },
  { id: 'python', title: 'Python', items: ['__pycache__/', '*.py[cod]', '.venv/', 'venv/', '.pytest_cache/', '.mypy_cache/', '.ruff_cache/', '.env'] },
  { id: 'flutter', title: 'Flutter / Dart', items: ['.dart_tool/', 'build/', '.flutter-plugins', '.flutter-plugins-dependencies'] },
  { id: 'java', title: 'Java / Android / Gradle', items: ['target/', '.gradle/', 'build/', 'local.properties', '*.apk'] },
  { id: 'go', title: 'Go', items: ['bin/', 'vendor/', '*.exe', '*.test', 'coverage.out'] },
  { id: 'rust', title: 'Rust', items: ['target/', '**/*.rs.bk'] },
  { id: 'dotnet', title: '.NET / C#', items: ['bin/', 'obj/', '*.user', '.vs/'] },
  { id: 'obsidian', title: 'Obsidian 笔记库', items: ['.obsidian/workspace.json', '.obsidian/workspace-mobile.json', '.trash/', '*.tmp'] },
];

const CATEGORY_CATALOG = [
  { id: 'cat-media', title: '音视频素材', exts: ['.mp4', '.mov', '.avi', '.mkv', '.webm', '.wav', '.mp3'], items: ['*.mp4', '*.mov', '*.wav'] },
  { id: 'cat-model', title: '模型与权重文件', exts: ['.onnx', '.pt', '.pth', '.ckpt', '.gguf', '.safetensors'], items: ['*.onnx', '*.pt', '*.pth', '*.gguf'] },
  { id: 'cat-archive', title: '压缩包与安装包', exts: ['.zip', '.7z', '.rar', '.apk', '.exe', '.msi', '.dmg'], items: ['*.zip', '*.7z', '*.apk'] },
  { id: 'cat-db', title: '本地数据库', exts: ['.db', '.sqlite', '.sqlite3'], items: ['*.db', '*.sqlite', '*.sqlite3'] },
];

const FALLBACK_CATALOG = [
  { id: 'logs', title: '日志与缓存', items: ['*.log', '*.tmp', '.cache/', 'coverage/'] },
  { id: 'os', title: '系统与编辑器', items: ['.DS_Store', 'Thumbs.db', '.idea/', '.vscode/'] },
];

const NOISE_DIR_NAMES = new Set([
  'node_modules', 'dist', 'out', 'build', 'unpackage', '__pycache__', '.venv', 'venv',
  '.pytest_cache', '.mypy_cache', '.ruff_cache', '.next', '.nuxt', '.cache', '.turbo',
  '.hbuilderx', '.idea', '.trash', 'coverage', 'target', '.gradle',
]);
const NOISE_FILE_RE = /(\.log|\.tmp|\.pyc|\.pyo|\.bak)$/i;
const NOISE_EXACT_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

function detectProjectSignals(root) {
  const markers = new Set();
  let hasElectron = false;
  let hasNextOrNuxt = false;
  const checkPkg = (pkgPath) => {
    try {
      const txt = fs.readFileSync(pkgPath, 'utf8');
      if (/"electron"\s*:/.test(txt)) hasElectron = true;
      if (/"(next|nuxt)"\s*:/.test(txt)) hasNextOrNuxt = true;
    } catch {}
  };
  const scanLevel = (dir, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === '.git' || e.name === 'node_modules') continue;
      const lower = e.name.toLowerCase();
      if (e.isDirectory()) {
        if (e.name === '.obsidian') markers.add('obsidian');
        if (e.name === 'uni_modules') markers.add('uniapp');
        // 仅向常见 monorepo / 子应用一级子目录探测，保持毫秒级速度
        if (depth === 0 && ['apps', 'packages', 'src', 'uni-app', 'server', 'backend', 'frontend', 'client', 'web', 'mobile'].includes(lower)) {
          scanLevel(path.join(dir, e.name), 1);
        } else if (depth === 1 && ['apps', 'packages'].includes(path.basename(dir).toLowerCase())) {
          scanLevel(path.join(dir, e.name), 2);
        }
        continue;
      }
      if (lower === 'package.json') { markers.add('node'); checkPkg(path.join(dir, e.name)); }
      else if (lower === 'pages.json' || lower === 'manifest.json') markers.add('uniapp');
      else if (lower === 'pyproject.toml' || lower === 'requirements.txt' || lower === 'pipfile' || lower === 'setup.py') markers.add('python');
      else if (lower === 'pubspec.yaml') markers.add('flutter');
      else if (lower === 'pom.xml' || lower.startsWith('build.gradle')) markers.add('java');
      else if (lower === 'go.mod') markers.add('go');
      else if (lower === 'cargo.toml') markers.add('rust');
      else if (lower.endsWith('.csproj') || lower.endsWith('.sln')) markers.add('dotnet');
      else if (lower.startsWith('next.config.') || lower.startsWith('nuxt.config.')) hasNextOrNuxt = true;
    }
  };
  scanLevel(root, 0);
  const stackIds = new Set();
  if (hasElectron) stackIds.add('electron');
  else if (markers.has('node')) stackIds.add('node');
  if (hasNextOrNuxt) stackIds.add('nextjs');
  for (const id of ['uniapp', 'python', 'flutter', 'java', 'go', 'rust', 'dotnet', 'obsidian']) {
    if (markers.has(id)) stackIds.add(id);
  }
  return stackIds;
}

async function listTrackedSet(root) {
  const tracked = new Set();
  try {
    const r = await gitNative.run(['ls-files', '-z'], { cwd: root, timeout: 6000 });
    if (r && r.ok) {
      for (const s of r.stdout.split('\0')) if (s) tracked.add(posix(s));
      return { tracked, nativeOk: true };
    }
  } catch {}
  try {
    const matrix = await git.statusMatrix({ fs, dir: root });
    for (const row of matrix) if (row[1] > 0 || row[3] > 0) tracked.add(posix(row[0]));
  } catch {}
  return { tracked, nativeOk: false };
}

async function listSkipWorktree(root) {
  try {
    const r = await gitNative.run(['ls-files', '-v', '-z'], { cwd: root, timeout: 6000 });
    if (!r || !r.ok) return { files: [], supported: false };
    const files = [];
    for (const entry of r.stdout.split('\0')) {
      if (entry.length > 2 && entry[0] === 'S' && entry[1] === ' ') files.push(posix(entry.slice(2)));
    }
    return { files: files.sort(), supported: true };
  } catch {
    return { files: [], supported: false };
  }
}

function scanWorkspace(root, rules, tracked, { largeMB = 50, maxDepth = 6, maxEntries = 8000, maxIgnored = 400 } = {}) {
  const thresholdBytes = Math.max(1, Number(largeMB) || 50) * 1024 * 1024;
  const largeFiles = [];
  const ignoredItems = [];
  const noiseSet = new Set();
  const seenExts = new Set();
  let scanned = 0;
  let truncated = false;
  let ignoredTruncated = false;

  const walk = (abs, rel, depth) => {
    if (scanned >= maxEntries) { truncated = true; return; }
    let entries = [];
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (scanned >= maxEntries) { truncated = true; return; }
      if (e.name === '.git') continue;
      scanned++;
      const childRel = rel ? rel + '/' + e.name : e.name;
      const childAbs = path.join(abs, e.name);
      let isDir = e.isDirectory();
      if (e.isSymbolicLink()) continue;
      const hit = evaluateWithRules(childRel, isDir, rules);
      if (isDir) {
        if (hit && hit.ignored) {
          if (ignoredItems.length < maxIgnored) {
            ignoredItems.push({ path: childRel + '/', dir: true, scope: hit.scope, file: hit.file, line: hit.line, pattern: hit.pattern });
          } else ignoredTruncated = true;
          continue; // 被忽略的目录不继续下钻，避免 node_modules 拖慢
        }
        if (depth <= 1 && NOISE_DIR_NAMES.has(e.name)) noiseSet.add(childRel + '/');
        if (depth < maxDepth) walk(childAbs, childRel, depth + 1);
        continue;
      }
      const ext = path.extname(e.name).toLowerCase();
      if (ext) seenExts.add(ext);
      if (hit && hit.ignored) {
        if (!tracked.has(childRel)) {
          if (ignoredItems.length < maxIgnored) {
            ignoredItems.push({ path: childRel, dir: false, scope: hit.scope, file: hit.file, line: hit.line, pattern: hit.pattern });
          } else ignoredTruncated = true;
        }
        continue;
      }
      if (!tracked.has(childRel)) {
        if (depth <= 1 && (NOISE_EXACT_FILES.has(e.name) || NOISE_FILE_RE.test(e.name))) {
          noiseSet.add(NOISE_FILE_RE.test(e.name) ? '*' + ext : childRel);
        }
        try {
          const st = fs.statSync(childAbs);
          if (st.size >= thresholdBytes) {
            largeFiles.push({ path: childRel, sizeBytes: st.size, sizeMB: Math.round((st.size / (1024 * 1024)) * 10) / 10 });
          }
        } catch {}
      }
    }
  };
  walk(root, '', 0);
  largeFiles.sort((a, b) => b.sizeBytes - a.sizeBytes);
  ignoredItems.sort((a, b) => a.path.localeCompare(b.path));
  return { largeFiles: largeFiles.slice(0, 200), ignoredItems, noise: [...noiseSet].sort(), seenExts, truncated, ignoredTruncated };
}

function buildPresets(stackIds, noise, seenExts, existingRuleSet) {
  const detected = [];
  const categories = [];
  const others = [];
  const filterMissing = (items) => items.filter((x) => !existingRuleSet.has(x));

  const missingNoise = filterMissing(noise);
  if (missingNoise.length) {
    detected.push({ id: '__noise__', title: '工作区未忽略噪音', items: missingNoise, missing: missingNoise, kind: 'warn' });
  }
  for (const tpl of STACK_CATALOG) {
    const missing = filterMissing(tpl.items);
    if (stackIds.has(tpl.id)) detected.push({ ...tpl, missing });
    else others.push({ ...tpl, missing });
  }
  for (const cat of CATEGORY_CATALOG) {
    if (!cat.exts.some((ext) => seenExts.has(ext))) continue;
    categories.push({ id: cat.id, title: cat.title, items: cat.items, missing: filterMissing(cat.items) });
  }
  for (const fb of FALLBACK_CATALOG) {
    others.push({ ...fb, missing: filterMissing(fb.items) });
  }
  return { detected, categories, others };
}

function createIgnoreManager({ findRoot, clearCache }) {
  async function ignoreOverview(dir, opts = {}) {
    const root = await findRoot(dir);
    if (!root) return { ok: false, isRepo: false, error: '不是 Git 仓库' };
    const gitDir = resolveGitDir(root);
    const giPath = path.join(root, '.gitignore');
    const exPath = path.join(gitDir, 'info', 'exclude');
    const gi = readOptional(giPath);
    const ex = readOptional(exPath);
    const gl = await resolveGlobalIgnore(root);

    const rules = [
      ...parseRulesWithMeta(gl.content, 'global', '全局'),
      ...parseRulesWithMeta(gi.content, 'gitignore', '.gitignore'),
      ...parseRulesWithMeta(ex.content, 'exclude', 'info/exclude'),
    ];
    const existingRuleSet = new Set(rules.map((r) => r.pattern));

    const [{ tracked }, skipInfo] = await Promise.all([listTrackedSet(root), listSkipWorktree(root)]);
    const stackIds = detectProjectSignals(root);
    const scan = scanWorkspace(root, rules, tracked, { largeMB: opts.largeMB || 50 });

    // 已跟踪但命中忽略规则的冲突文件
    const trackedIgnored = [];
    for (const rel of tracked) {
      const hit = evaluateWithRules(rel, false, rules);
      if (hit && hit.ignored) {
        trackedIgnored.push({ path: rel, scope: hit.scope, file: hit.file, line: hit.line, pattern: hit.pattern });
        if (trackedIgnored.length >= 200) break;
      }
    }
    trackedIgnored.sort((a, b) => a.path.localeCompare(b.path));

    return {
      ok: true,
      isRepo: true,
      root,
      repoName: path.basename(root),
      files: {
        gitignore: { path: giPath, exists: gi.exists, content: gi.content },
        exclude: { path: exPath, exists: ex.exists, content: ex.content },
        global: { path: gl.path, exists: gl.exists, content: gl.content, configured: gl.configured },
      },
      presets: buildPresets(stackIds, scan.noise, scan.seenExts, existingRuleSet),
      largeFiles: scan.largeFiles,
      largeTruncated: scan.truncated,
      trackedIgnored,
      skipWorktree: skipInfo.files,
      skipSupported: skipInfo.supported,
      ignoredItems: scan.ignoredItems,
      ignoredTruncated: scan.ignoredTruncated,
    };
  }

  async function ignoreSave(dir, payload = {}) {
    const root = await findRoot(dir);
    if (!root) return { ok: false, error: '不是 Git 仓库' };
    const gitDir = resolveGitDir(root);
    const updates = payload.files && typeof payload.files === 'object' ? payload.files : payload;
    const saved = [];
    const targetFor = async (scope) => {
      if (scope === 'gitignore') return { path: path.join(root, '.gitignore'), isGlobal: false };
      if (scope === 'exclude') return { path: path.join(gitDir, 'info', 'exclude'), isGlobal: false };
      if (scope === 'global') {
        const gl = await resolveGlobalIgnore(root);
        return { path: gl.path, isGlobal: true, configured: gl.configured };
      }
      return null;
    };
    for (const scope of ['gitignore', 'exclude', 'global']) {
      if (typeof updates[scope] !== 'string') continue;
      const target = await targetFor(scope);
      if (!target) continue;
      const normalized = updates[scope].replace(/\r\n/g, '\n');
      const finalText = normalized.length && !normalized.endsWith('\n') ? normalized + '\n' : normalized;
      fs.mkdirSync(path.dirname(target.path), { recursive: true });
      fs.writeFileSync(target.path, finalText, 'utf8');
      if (target.isGlobal && !target.configured) {
        try { await gitNative.run(['config', '--global', 'core.excludesFile', target.path], { cwd: root, timeout: 4000 }); } catch {}
      }
      saved.push(scope);
    }
    if (clearCache) clearCache();
    return { ok: true, saved };
  }

  async function ignoreUntrack(dir, files) {
    const root = await findRoot(dir);
    if (!root) return { ok: false, error: '不是 Git 仓库' };
    const list = (Array.isArray(files) ? files : [files])
      .map((f) => posix(path.isAbsolute(String(f || '')) ? path.relative(root, String(f)) : String(f || '')).replace(/^\/+|\/+$/g, ''))
      .filter((rel) => rel && rel !== '.' && !rel.startsWith('..'));
    if (!list.length) return { ok: false, error: '没有可移出跟踪的有效路径' };
    try {
      const r = await gitNative.run(['rm', '--cached', '-r', '--', ...list], { cwd: root, timeout: 15000 });
      if (r && r.ok) {
        if (clearCache) clearCache();
        return { ok: true, files: list };
      }
      // 没装本机 git 或返回错时尝试 isomorphic-git 回退（仅单文件）
      if (r && r.code !== 'NO_GIT') return { ok: false, error: (r.stderr || r.stdout || '移出跟踪失败').trim() };
    } catch {}
    try {
      for (const rel of list) await git.remove({ fs, dir: root, filepath: rel });
      if (clearCache) clearCache();
      return { ok: true, files: list };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  async function ignoreSkipWorktree(dir, file, enable = true) {
    const root = await findRoot(dir);
    if (!root) return { ok: false, error: '不是 Git 仓库' };
    const rel = posix(path.isAbsolute(String(file || '')) ? path.relative(root, String(file)) : String(file || '')).replace(/^\/+|\/+$/g, '');
    if (!rel || rel === '.' || rel.startsWith('..')) return { ok: false, error: '文件路径不在当前仓库内' };
    const flag = enable ? '--skip-worktree' : '--no-skip-worktree';
    const r = await gitNative.run(['update-index', flag, '--', rel], { cwd: root, timeout: 8000 });
    if (!r || !r.ok) {
      return { ok: false, error: (r && (r.stderr || r.stdout) || '需要本机 Git 才能设置 skip-worktree（仅对已跟踪文件有效）').trim() };
    }
    return { ok: true, file: rel, enabled: !!enable };
  }

  return { ignoreOverview, ignoreSave, ignoreUntrack, ignoreSkipWorktree };
}

module.exports = { createIgnoreManager, evaluateWithRules, parseRulesWithMeta };
