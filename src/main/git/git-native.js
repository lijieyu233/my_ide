// git-native.js —— 原生 git 命令行后端（M2「按能力路由」里的 Native 那一半）
//
// 定位：**只负责"调用本机 git"这一件事**。
//   · merge / rebase / stash / hooks / partial staging / credential 这些 isomorphic-git 没有
//     （或做不好）的能力从这里走；
//   · 状态优先使用原生属性与过滤语义；无Git时的简单仓库扫描由 git-service.js 保留。
//   也就是说：**这不是推倒重建 Git 层，而是把已经在跑的 spawn git 收编成正式后端**。
//
// ⚠ 本文件同时被主进程与 git-worker 线程加载（git-service 会 require 它），所以配置**不靠内存注入**：
//   每次用之前读一次配置文件（1 秒缓存），跨进程 / 跨线程都一致。
//   `sandbox: true` 的 preload 不能 require 本地模块 → 渲染层只通过 IPC 拿 backendInfo / setGitExe。
const { execFile, exec } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// 能力位：探测不到本机 git 时全 false，上层据此隐藏/禁用高级功能（软依赖，不是启动硬依赖）
const EMPTY_CAPS = {
  merge: false, rebase: false, stash: false, hooks: false,
  partialStaging: false, credential: false, worktree: false,
};

// 配置文件默认放用户级 `~/.myide/git-native.json`（"本机 git 在哪"对所有项目都一样）。
// ⚠ 不用 app.getPath('userData')：git-worker 线程不经过 main 的初始化，注入路径必然有一边拿不到；
//   用固定的用户级路径，主进程 / worker / 测试三方天然一致。`setConfigPath` 只给测试改写到临时目录。
const defaultCfgPath = () => path.join(os.homedir(), '.myide', 'git-native.json');
let cfgPath = null;                       // null = 用默认路径
let cfgCache = { at: 0, data: { exe: '' } };
let probed = null;                        // 最近一次探测结果（probe 的缓存）

function setConfigPath(p) { cfgPath = p || null; cfgCache = { at: 0, data: { exe: '' } }; probed = null; }
function readCfg() {
  const now = Date.now();
  if (now - cfgCache.at < 1000) return cfgCache.data;
  let data = { exe: '' };
  const f = cfgPath || defaultCfgPath();
  try { data = Object.assign({ exe: '' }, JSON.parse(fs.readFileSync(f, 'utf8'))); } catch {}
  cfgCache = { at: now, data };
  return data;
}
function saveCfg(patch) {
  const data = Object.assign({ exe: '' }, readCfg(), patch);
  cfgCache = { at: Date.now(), data };
  try {
    const f = cfgPath || defaultCfgPath();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(data, null, 2));
  } catch {}
  return data;
}
const configuredExe = () => String((readCfg().exe || '')).trim();

// 候选顺序：用户指定 → PATH 里的 git → Windows 常见安装位置
const WIN_GUESS = [
  'C:/Program Files/Git/bin/git.exe',
  'C:/Program Files/Git/cmd/git.exe',
  'C:/Program Files (x86)/Git/bin/git.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Programs/Git/bin/git.exe'),
];
function candidates() {
  const out = [];
  const cfgExe = configuredExe();
  if (cfgExe) out.push(cfgExe);
  out.push('git');
  if (process.platform === 'win32') out.push(...WIN_GUESS.filter(Boolean));
  return [...new Set(out)];
}

// 跑一条 git 命令：**永不抛**，统一返回 { ok, code, stdout, stderr, error }
// ⚠ `env` 只做**叠加**（默认继承 process.env）。M4 的 continue 类命令必须带 GIT_EDITOR=true，
//   否则 git 会去拉编辑器、进程永远不退出（无头环境下表现为"卡住"）。
function run(args, { cwd, timeout = 15000, input = null, exe = null, env = null, raw = false } = {}) {
  const bin = exe || configuredExe() || 'git';
  return new Promise((resolve) => {
    let child;
    const done = (err, stdout, stderr) => resolve({
      ok: !err,
      code: err && typeof err.code === 'number' ? err.code : (err ? 1 : 0),
      stdout: raw ? Buffer.from(stdout || '') : String(stdout || ''),
      stderr: String(stderr || ''),
      error: err ? String(err.message || err) : '',
      ...(err?.killed ? { timedOut: true } : {}),
    });
    try {
      child = execFile(bin, args, {
        cwd: cwd || undefined, timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024, encoding: raw ? null : 'utf8',
        env: env ? Object.assign({}, process.env, env) : undefined,
      }, (err, stdout, stderr) => done(err, stdout, stderr));
    } catch (e) { done(e, '', ''); return; }
    if (input != null && child && child.stdin) { try { child.stdin.end(input); } catch {} }
  });
}

// 本机偶发：临时/新写入的仓库会短暂被占用（扫描、锁），git 命令无辜失败（exit 128/lock）。
// 只对**幂等**命令重试一次 —— merge / rebase 这类"重试会改变语义"的绝不能套这层。
async function runRetry(args, opts, tries = 2) {
  let r = null;
  for (let i = 0; i < tries; i++) {
    r = await run(args, opts);
    if (r.ok) return r;
    await new Promise((s) => setTimeout(s, 400));
  }
  return r;
}

// 不拉编辑器 / 不弹凭证框 / 不起后台 gc：所有可能触发交互或留后台进程的命令都套这一层。
// ⚠ `GIT_OPTIONAL_LOCKS=0` 是实测加的：不加时 git 会顺手起后台 `gc --auto`，
//   那个进程继承当前 stdio，会让「跑完命令的父进程」（npm test / 自检）卡在等管道关闭上。
const NO_EDIT = {
  GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true', GIT_TERMINAL_PROMPT: '0',
  GCM_INTERACTIVE: 'never', GIT_OPTIONAL_LOCKS: '0',
};

// 探测：git 路径 + 版本 + 能力位。设置页「测试」、启动、自检都问这一个（默认 60s 缓存）。
async function probe(force) {
  if (!force && probed && Date.now() - probed.at < 60000) return probed;
  const info = {
    available: false, exe: '', version: '', source: '',
    caps: Object.assign({}, EMPTY_CAPS), error: '', at: Date.now(), candidates: candidates(),
  };
  for (const cand of info.candidates) {
    const r = await run(['--version'], { timeout: 5000, exe: cand });
    if (!r.ok) { info.error = r.error || ('exit ' + r.code); continue; }
    const m = r.stdout.match(/git version (\d+)\.(\d+)(?:\.(\d+))?/i);
    if (!m) { info.error = '无法解析版本：' + r.stdout.trim().slice(0, 60); continue; }
    info.available = true;
    info.exe = cand;
    info.version = m[1] + '.' + m[2] + (m[3] ? '.' + m[3] : '');
    info.source = cand === configuredExe() ? 'configured' : (cand === 'git' ? 'PATH' : 'guess');
    const major = parseInt(m[1], 10), minor = parseInt(m[2], 10);
    const ge = (M, N) => major > M || (major === M && minor >= N);
    info.caps = {
      merge: ge(1, 0), rebase: ge(1, 0), stash: ge(1, 0), hooks: ge(1, 0),
      partialStaging: ge(2, 0),   // apply --cached（hunk/行级暂存靠它）
      credential: ge(1, 7),       // git credential fill
      worktree: ge(2, 5),
    };
    break;
  }
  probed = info;
  return info;
}

// 设置页「测试」：拿一个候选路径试跑，**不落盘**（自检也只调这个 → 不动用户的配置）
async function testExe(cand) {
  const bin = String(cand || '').trim() || configuredExe() || 'git';
  const r = await run(['--version'], { timeout: 5000, exe: bin });
  if (!r.ok) return { ok: false, exe: bin, error: r.error || ('exit ' + r.code) };
  const m = r.stdout.match(/git version (\d+)\.(\d+)(?:\.(\d+))?/i);
  if (!m) return { ok: false, exe: bin, error: '无法解析版本：' + r.stdout.trim().slice(0, 60) };
  return { ok: true, exe: bin, version: m[1] + '.' + m[2] + (m[3] ? '.' + m[3] : '') };
}

// 设置页「测试 / 保存路径」：写配置 + 强制重新探测
async function setExe(p) {
  saveCfg({ exe: String(p || '').trim() });
  return probe(true);
}

// ---------- 系统 Git 凭证（`git credential fill`）：与命令行共享凭证管理器 ----------
// ⚠ 必须带 GCM_INTERACTIVE=never + GIT_TERMINAL_PROMPT=0：查不到就直接失败，**绝不弹窗阻塞 UI**（踩过）。
// 结果按 protocol//host 进程内缓存（**失败不写缓存**：一次抖动固化 null 会让后续推送全跳过系统凭证）。
const credCache = new Map();
function credentialFill(url, root) {
  let u; try { u = new URL(url); } catch { return Promise.resolve(null); }
  if (!/^https?:$/.test(u.protocol)) return Promise.resolve(null);   // 仅 http(s) 远程
  const key = (root || '') + '\n' + u.href;
  if (credCache.has(key)) return Promise.resolve(credCache.get(key));
  return new Promise((resolve) => {
    let settled = false;
    const done = (v, cache) => { if (!settled) { settled = true; if (cache) credCache.set(key, v); resolve(v); } };
    try {
      const bin = configuredExe() || 'git';
      const child = execFile(bin, ['credential', 'fill'], {
        cwd: root || undefined,
        timeout: 5000, windowsHide: true, maxBuffer: 64 * 1024,
        env: Object.assign({}, process.env, { GCM_INTERACTIVE: 'never', GIT_TERMINAL_PROMPT: '0' }),
      }, (err, stdout) => {
        if (err) return done(null, false);
        const s = String(stdout);
        const mu = s.match(/^username=(.*)$/m), mp = s.match(/^password=(.*)$/m);
        done(mu && mp ? { username: mu[1], password: mp[1] } : null, !!(mu && mp));
      });
      child.stdin.on('error', () => {});   // stdin 异常不致命（超时 kill 时可能触发）
      child.stdin.write('url=' + u.href + '\n\n');
      child.stdin.end();
    } catch { done(null); }
  });
}

// ---------- 代理：命令行 git 读 http.proxy（含 http.<url>.proxy 按主机匹配）----------
// isomorphic-git 完全忽略这份配置 → 只能直连碰运气。这里问同一个配置（三层级合并 + URL 匹配）。
const proxyCache = new Map();   // root \n url -> proxyUrl
function proxyFor(root, url) {
  const key = root + '\n' + url;
  if (proxyCache.has(key)) return Promise.resolve(proxyCache.get(key));
  return new Promise((resolve) => {
    let settled = false;
    const done = (v, cache) => { if (!settled) { settled = true; if (cache && v) proxyCache.set(key, v); resolve(v || null); } };
    try {
      execFile(configuredExe() || 'git', ['-C', root, 'config', '--get-urlmatch', 'http.proxy', url], {
        timeout: 5000, windowsHide: true, maxBuffer: 16 * 1024,
      }, (err, stdout) => done(!err && stdout ? stdout.trim() : null, !err && !!stdout));
    } catch { done(null, false); }
  });
}

function clearProxyCache(root) {
  if (!root) { proxyCache.clear(); return; }
  const prefix = root + '\n';
  for (const k of proxyCache.keys()) if (k.startsWith(prefix)) proxyCache.delete(k);
}

// 给自检/设置页用的形状（能安全过 IPC 的纯数据）
async function info(force) {
  const i = await probe(force);
  return {
    git: { available: i.available, exe: i.exe, version: i.version, source: i.source, error: i.error, candidates: i.candidates },
    caps: i.caps,
    fallback: { name: 'isomorphic-git', version: '1.41.4' },
    routing: ROUTING_DOC,
  };
}

// ---------- M4：分支工作流（merge / rebase / 操作状态机 / 冲突解决） ----------
// 全部走本机 git —— isomorphic-git **没有** merge / rebase，自己实现等于重写一遍合并算法（不可接受）。
// 入口仍是白名单能力（`merge` / `rebase` / `opState` / `conflicts` / `resolveFile` / `continueOp` …），
// 不提供任意命令口子。

const has = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };
const readTrim = (p) => { try { return fs.readFileSync(p, 'utf8').trim(); } catch { return ''; } };

// 从项目目录向上找 .git（目录；worktree/submodule 的 .git 是文件，按内容里的 gitdir 解析）
// ⚡ 纯 fs 实现，取代 opState 原来每次 spawn `git rev-parse --git-dir`（本机 git.exe 启动 ~1.1s）
function resolveGitdir(repo) {
  let p = path.resolve(repo);
  for (;;) {
    const dot = path.join(p, '.git');
    if (has(dot)) {
      if (fs.statSync(dot).isDirectory()) return dot;
      const m = readTrim(dot).match(/^gitdir:\s*(.+)$/m);
      if (m) { const g = m[1].trim(); return path.isAbsolute(g) ? g : path.resolve(p, g); }
      return null;
    }
    const parent = path.dirname(p);
    if (parent === p) return null;
    p = parent;
  }
}

// 进行中的 Git 操作标记（与 opState 的判据同源）：一个都不在 = NORMAL，无需 spawn 任何命令
const OP_MARKERS = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'];
function hasPendingOp(gitdir) {
  return OP_MARKERS.some((n) => has(path.join(gitdir, n)));
}

// 当前 Git 操作状态：NORMAL / MERGING / REBASING / CHERRY_PICKING / REVERTING
// 判据就是 `.git` 下的标记文件（与 git 自己判断 "You have not concluded your merge" 同源）。
// ⚠ `rebase-merge` = 交互式 rebase（`-i`），`rebase-apply` = 普通 rebase / am。两者都算 REBASING。
async function opState(repo) {
  const state = { state: 'NORMAL', target: '', onto: '', step: '', total: '' };
  try {
    // ⚡ 零 spawn：gitdir 用 fs 向上找；没有任何操作标记时直接 NORMAL ——
    //   每次刷新省掉一次 `git rev-parse`（本机 ~1.1s），分支逻辑与原来逐字等价
    const g = resolveGitdir(repo);
    if (!g || !hasPendingOp(g)) return state;
    const f = (n) => path.join(g, n);
    if (has(f('rebase-merge')) || has(f('rebase-apply'))) {
      state.state = 'REBASING';
      const dir = has(f('rebase-merge')) ? f('rebase-merge') : f('rebase-apply');
      state.target = readTrim(path.join(dir, 'head-name')).replace(/^refs\/heads\//, '');
      state.onto = readTrim(path.join(dir, 'onto')).slice(0, 7);
      // merge 后端叫 msgnum/end，apply 后端（本机强制用的那个）叫 next/last
      state.step = readTrim(path.join(dir, 'msgnum')) || readTrim(path.join(dir, 'next'));
      state.total = readTrim(path.join(dir, 'end')) || readTrim(path.join(dir, 'last'));
    } else if (has(f('MERGE_HEAD'))) {
      state.state = 'MERGING';
      state.target = readTrim(f('MERGE_HEAD')).slice(0, 7);
      // 尽量还原成分支名（MERGE_MSG 第一行就是 "Merge branch 'x'"）
      const mm = readTrim(f('MERGE_MSG'));
      const m = mm.match(/Merge (?:branch|commit|remote-tracking branch) '([^']+)'/);
      if (m) state.target = m[1];
    } else if (has(f('CHERRY_PICK_HEAD'))) {
      state.state = 'CHERRY_PICKING';
      state.target = readTrim(f('CHERRY_PICK_HEAD')).slice(0, 7);
    } else if (has(f('REVERT_HEAD'))) {
      state.state = 'REVERTING';
      state.target = readTrim(f('REVERT_HEAD')).slice(0, 7);
    }
  } catch {}
  return state;
}

// 冲突文件列表（`git diff --name-only --diff-filter=U` = 未合并的条目；git 自己的口径）
// ⚠ 本机偶发一次 `git diff` 非零退出（空 stderr，重试即成功 —— 环境层面的抖动，不是代码问题）；
//   这是只读命令，失败重试一次比直接报错给用户体验好得多。
// ⚡ 没有 merge/rebase/cherry-pick/revert 标记时不可能有未合并条目 → 零 spawn 直接返回空
//   （本机两次 git.exe ≈ 2.2s，是每次刷新的最大固定开销之一）
async function conflicts(repo) {
  const g = resolveGitdir(repo);
  if (!g || !hasPendingOp(g)) return { ok: true, files: [] };
  const r = await runRetry(['diff', '--name-only', '--diff-filter=U', '-z'], { cwd: repo, timeout: 10000, env: NO_EDIT });
  if (!r.ok) return { ok: false, error: r.stderr.trim() || r.error, files: [] };
  const files = r.stdout.split('\0').map((s) => s.trim()).filter(Boolean);
  // 顺带给出每个文件是否已经解决（status --porcelain 里 UU=未解决，M /A = 已 add 过）
  const st = await run(['status', '--porcelain', '-z'], { cwd: repo, timeout: 10000, env: NO_EDIT });
  const map = new Map();
  for (const line of String(st.stdout).split('\0')) {
    if (line.length < 4) continue;
    const xy = line.slice(0, 2).trim();
    map.set(line.slice(3).trim(), xy);
  }
  return {
    ok: true,
    files: files.map((f) => ({ file: f, resolved: map.has(f) && !/U/.test(map.get(f) || '') })),
  };
}

// 冲突文件的三方内容：:1=共同祖先(base) :2=ours :3=theirs
// ⚠ rebase 时 ours/theirs 的含义会**反过来**（git 语义：ours=新基底、theirs=正在重放的提交），
//   UI 文案必须按 opState 说明，不能一律写成"你的修改"。
async function conflictSides(repo, file) {
  const get = async (n) => {
    // 只读 → 允许重试：本机偶发空错误的抖动，别让它变成"读不到三方内容"
    const r = await runRetry(['show', ':' + n + ':' + file], { cwd: repo, timeout: 10000, env: NO_EDIT });
    return r.ok ? r.stdout : null;
  };
  const [base, ours, theirs] = [await get(1), await get(2), await get(3)];
  return { ok: ours !== null || theirs !== null, base, ours, theirs };
}

// 取某一侧覆盖冲突文件并标记为已解决（git checkout --ours/--theirs + git add）
async function resolveFile(repo, file, side) {
  const flag = side === 'theirs' ? '--theirs' : '--ours';
  const a = await runRetry(['checkout', flag, '--', file], { cwd: repo, timeout: 10000, env: NO_EDIT });
  if (!a.ok) return { ok: false, error: a.stderr.trim() || a.error };
  const b = await runRetry(['add', '--', file], { cwd: repo, timeout: 10000, env: NO_EDIT });
  return b.ok ? { ok: true } : { ok: false, error: b.stderr.trim() || b.error };
}

// merge：默认允许 fast-forward；noFf 强制建合并提交；ffOnly 只接受快进
// ⚠ 本机有个必须绕的坑：刚跑完的 git 进程与随后的状态探测之间会偶发"看不见标记文件"
//   （`rev-parse --git-dir` 瞬时失败 / MERGE_HEAD 还没可见），于是"冲突"被误判成"命令失败"。
//   两者都是只读探测 → 多重试几次；真的失败也有上限（1.2s 内必然得出结论）。
async function stateAfter(repo, want, tries = 5) {
  let st = null;
  for (let i = 0; i < tries; i++) {
    st = await opState(repo);
    if (!want || st.state === want) return st;
    await new Promise((s) => setTimeout(s, 250));
  }
  return st;
}

async function merge(repo, ref, opts = {}) {
  const args = ['merge'];
  if (opts.noFf) args.push('--no-ff');
  if (opts.ffOnly) args.push('--ff-only');
  args.push('--', ref);
  let r = null, st = null;
  for (let i = 0; i < 2; i++) {
    r = await run(args, { cwd: repo, timeout: 30000, env: NO_EDIT });
    if (r.ok) return { ok: true, conflict: false, state: await stateAfter(repo), out: r.stdout.trim() };
    // merge 冲突时 git 退出码非 0，但仓库进入了 MERGING —— 这不是"失败"，是"待你解决"
    st = await stateAfter(repo, 'MERGING');
    if (st.state === 'MERGING') return { ok: true, conflict: true, state: st, out: r.stdout.trim() || r.stderr.trim() };
    // 状态还是 NORMAL = 这条命令什么都没做（瞬时锁 / 探测抖动）→ 可以安全重试一次
  }
  return { ok: false, error: r.stderr.trim() || r.stdout.trim() || r.error, state: st };
}

async function rebase(repo, ref) {
  // ⚠ **必须 `-c rebase.backend=apply`**：本机实测（git 2.55 + 绿盾），默认的 merge 后端在
  //   "rebase 到 FETCH_HEAD/远程提交"时会报 `could not mark as interactive` 并把**整个 .git 删掉**
  //   （灾难级数据损失，试验 5+ 次全部复现；apply 后端 100% 正常，冲突时写 rebase-apply，
  //   opState 对两个目录都认）。别删这个参数。
  const args = ['-c', 'rebase.backend=apply', 'rebase', '--', ref];
  let r = null, st = null;
  for (let i = 0; i < 2; i++) {
    r = await run(args, { cwd: repo, timeout: 60000, env: NO_EDIT });
    if (r.ok) return { ok: true, conflict: false, state: await stateAfter(repo), out: r.stdout.trim() };
    st = await stateAfter(repo, 'REBASING');
    if (st.state === 'REBASING') return { ok: true, conflict: true, state: st, out: r.stdout.trim() || r.stderr.trim() };
  }
  return { ok: false, error: r.stderr.trim() || r.stdout.trim() || r.error, state: st };
}

// 继续 / 跳过 / 终止 —— 按当前状态选命令（用户不需要知道自己在哪种状态）
// ⚠ 这几个命令的重试规则与 merge/rebase 一致：**只在"状态没动"时重试一次**
//   （状态已从 MERGING 变 NORMAL = 上一次其实成功了，绝不能再来一次）。
async function runOpStep(repo, cmd, before, timeout = 60000) {
  let r = null;
  for (let i = 0; i < 2; i++) {
    r = await run(cmd, { cwd: repo, timeout, env: NO_EDIT });
    if (r.ok) break;
    const now = await stateAfter(repo);
    if (now.state !== before) break;      // 状态变了 = 已经生效，别再动
  }
  return r;
}

async function continueOp(repo) {
  const st = await opState(repo);
  const cmd = { MERGING: ['merge', '--continue'], REBASING: ['rebase', '--continue'],
    CHERRY_PICKING: ['cherry-pick', '--continue'], REVERTING: ['revert', '--continue'] }[st.state];
  if (!cmd) return { ok: false, error: '当前没有进行中的 Git 操作' };
  const r = await runOpStep(repo, cmd, st.state);
  return { ok: r.ok, error: r.ok ? '' : r.stderr.trim() || r.stdout.trim() || r.error, state: await opState(repo), out: r.stdout.trim() };
}
async function skipOp(repo) {
  const st = await opState(repo);
  // merge / revert 没有 --skip（语义上无处可跳）→ 明确拒绝，别让按钮点了没反应
  const cmd = { REBASING: ['rebase', '--skip'], CHERRY_PICKING: ['cherry-pick', '--skip'] }[st.state];
  if (!cmd) return { ok: false, error: st.state === 'NORMAL' ? '当前没有进行中的 Git 操作' : st.state + ' 不支持跳过（只有 rebase / cherry-pick 可以）' };
  const r = await runOpStep(repo, cmd, st.state);
  return { ok: r.ok, error: r.ok ? '' : r.stderr.trim() || r.stdout.trim() || r.error, state: await opState(repo), out: r.stdout.trim() };
}
async function abortOp(repo) {
  const st = await opState(repo);
  const cmd = { MERGING: ['merge', '--abort'], REBASING: ['rebase', '--abort'],
    CHERRY_PICKING: ['cherry-pick', '--abort'], REVERTING: ['revert', '--abort'] }[st.state];
  if (!cmd) return { ok: false, error: '当前没有进行中的 Git 操作' };
  const r = await runOpStep(repo, cmd, st.state, 30000);
  return { ok: r.ok, error: r.ok ? '' : r.stderr.trim() || r.stdout.trim() || r.error, state: await opState(repo) };
}

// ---------- M4-C：分支操作（切换 / 从指定提交建分支 / 重命名 / 删除） ----------
// ⚠ isomorphic-git 的 `git.branch` 只能从 HEAD 建分支、不能删/改名 —— 这几个只能靠本机 git。
//
// 🔴 `checkout` 也必须走原生（2026-09-28 修）：isomorphic-git **不实现 core.autocrlf 归一化**，
//   它拿工作区磁盘字节直接算 sha1，而 index 里存的是归一化后的 LF blob → 本仓（autocrlf=true、
//   无 .gitattributes）里每个 CRLF 文件都被算成"已修改"。切换分支时它只对"这次要写盘的文件"做
//   冲突检查，于是抛 CheckoutConflictError 报一串**根本没动过**的文件（13 个），而 `git status` 是干净的。
//   原生 git 会先归一化再比对，只在**真有本地改动**时拒绝 —— 报错文案也是给用户看的标准版。
//   ⚠ git-service.js 里那份 isomorphic 实现**保留**（没装本机 git 时的回落，见 git-ops.js 的双字段）。
async function checkout(repo, ref) {
  // 白名单同时挡住 `-` 开头的参数注入（`git checkout -x` 会变成选项）
  if (!ref || !/^[A-Za-z0-9._/-]+$/.test(ref) || ref.startsWith('-')) return { ok: false, error: '分支名不合法' };
  const r = await run(['checkout', ref], { cwd: repo, timeout: 30000, env: NO_EDIT });
  return r.ok ? { ok: true } : { ok: false, error: r.stderr.trim() || r.stdout.trim() || r.error };
}
async function branchCreate(repo, name, ref, switchTo) {
  // 白名单同时挡住 `-` 开头的参数注入（`git branch -x` 会变成选项）；参数名不用 `checkout` 免得遮蔽上面的函数
  if (!name || !/^[A-Za-z0-9._/-]+$/.test(name) || name.startsWith('-')) return { ok: false, error: '分支名不合法' };
  const args = switchTo ? ['checkout', '-b', name] : ['branch', name];
  if (ref) args.push(ref);
  const r = await run(args, { cwd: repo, timeout: 15000, env: NO_EDIT });
  return r.ok ? { ok: true } : { ok: false, error: r.stderr.trim() || r.error };
}
async function branchRename(repo, from, to) {
  const bad = (s) => !s || !/^[A-Za-z0-9._/-]+$/.test(s) || s.startsWith('-');
  if (bad(from) || bad(to)) return { ok: false, error: '分支名不合法' };
  const r = await run(['branch', '-m', from, to], { cwd: repo, timeout: 15000, env: NO_EDIT });
  return r.ok ? { ok: true } : { ok: false, error: r.stderr.trim() || r.error };
}
async function branchDelete(repo, name, force) {
  if (!name || !/^[A-Za-z0-9._/-]+$/.test(name) || name.startsWith('-')) return { ok: false, error: '分支名不合法' };
  // -D（强删，丢弃未合并提交）需明确确认；默认 -d（未合并的会拒绝，更安全）
  const r = await run(['branch', force ? '-D' : '-d', name], { cwd: repo, timeout: 15000, env: NO_EDIT });
  return r.ok ? { ok: true } : { ok: false, error: r.stderr.trim() || r.error };
}

// M4 收尾：自定义合并结果（冲突窗口里手工编辑后的那份）→ 写文件 + git add 标记已解决。
// ⚠ 写文件要在**这一侧**做而不是走渲染层的 fs IPC：resolveFile 之后的 add 必须和写入是同一份内容，
//   分两步走会让"写失败但已 add"成为可能（把空文件/旧内容提交出去）。
async function resolveCustom(repo, file, content) {
  const abs = path.isAbsolute(file) ? file : path.join(repo, file);
  try { fs.writeFileSync(abs, String(content ?? ''), 'utf8'); } catch (e) { return { ok: false, error: String(e.message || e) }; }
  const a = await runRetry(['add', '--', file], { cwd: repo, timeout: 10000, env: NO_EDIT });
  return a.ok ? { ok: true } : { ok: false, error: a.stderr.trim() || a.error };
}

// 把工作区文件写进 index —— **必须走原生**（2026-09-29 修，见文档 088）。
//
// 🔴 根因：isomorphic-git 的 `git.add` 只读**仓库本地** `.git/config` 里的 `core.autocrlf`
//   （`GitConfigManager` 注释明写"目前只能读写本地 $GIT_DIR/config"），而真实机器上 autocrlf
//   通常只写在**全局** `~/.gitconfig` —— 于是它读到的永远是 undefined，`FileSystem.read` 里
//   那段 `if (options.autocrlf === 'true') buffer.replace(/\r\n/g,'\n')` 根本不执行，
//   工作区的 CRLF 字节被原样算 sha1 写进 index。
//   实测取证（本仓 commit() vs 原生 git 对照，同一份 `l1\r\nl2\r\n`）：
//     本仓：`git ls-files --eol` → `i/crlf w/crlf`，HEAD blob = "l1\r\nl2\r\n"（含 CR）
//     原生：`git ls-files --eol` → `i/lf   w/crlf`，HEAD blob = "l1\nl2\n"
//   → 提交进仓库的是 CRLF 版本，与所有协作者/所有 CI 都"整文件重写"，且**别人检出后
//     再提交会把行尾来回翻转**。这是数据损坏级别的问题，不只是显示问题。
//   ⚠ 和 084 修的 checkout / pull 是**同一个根因的另一半**：那次修了"从 index 落盘到工作区"，
//     这次修"从工作区收进 index"，两条路合起来 autocrlf 才真正闭环。
//
// 语义与 `git.add --force` 对齐（PyCharm 勾选被忽略的文件 = 强制加入）；
// 路径统一走 `--` 分隔，杜绝以 `-` 开头的文件名被当成选项。
async function addPath(repo, file, force) {
  // 只读索引查询的瞬时失败也要重试；否则新仓库的一次 ls-files 失败会被误当成后续 status/Shelve 故障。
  const lookup=await runRetry(['--literal-pathspecs','ls-files','--cached','-z','--',file],{cwd:repo,env:NO_EDIT});
  if(!lookup.ok)return {ok:false,error:lookup.stderr.trim()||lookup.error};
  const args = ['--literal-pathspecs','add'];
  // isomorphic 写过的同尺寸 stat 可能被 git add 信任；已跟踪文件必须重新 clean/hash。
  if(lookup.stdout)args.push('--renormalize');
  if (force !== false) args.push('--force');   // 默认强加：调用点大多是"用户明确勾选了它"
  args.push('--', file);
  const r = await runRetry(args, { cwd: repo, timeout: 15000, env: NO_EDIT });
  return r.ok ? { ok: true } : { ok: false, error: r.stderr.trim() || r.stdout.trim() || r.error };
}

// 批量暂存工作区文件：按命令长度分块执行 ls-files + add，替代逐文件 2×N 次子进程启动
async function addPaths(repo, files, force) {
  const list = [...new Set((files || []).filter(Boolean))];
  if (!list.length) return { ok: true };
  // 按参数数量与总字节长度分块，避免 Windows 命令行长度超限（32KB）
  const chunks = [];
  let cur = [], chars = 0;
  for (const f of list) {
    const len = String(f).length + 3;
    if (cur.length >= 100 || (cur.length && chars + len > 12000)) {
      chunks.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(f);
    chars += len;
  }
  if (cur.length) chunks.push(cur);

  for (const chunk of chunks) {
    const lookup = await runRetry(['--literal-pathspecs', 'ls-files', '--cached', '-z', '--', ...chunk], { cwd: repo, env: NO_EDIT });
    if (!lookup.ok) return { ok: false, error: lookup.stderr.trim() || lookup.error };
    const cachedSet = new Set(String(lookup.stdout || '').split('\0').filter(Boolean));
    const tracked = [], untracked = [];
    for (const f of chunk) {
      if (cachedSet.has(f)) tracked.push(f);
      else untracked.push(f);
    }
    // isomorphic 写过的同尺寸 stat 可能被 git add 信任；已跟踪文件必须重新 clean/hash。
    if (tracked.length) {
      const args = ['--literal-pathspecs', 'add', '--renormalize'];
      if (force !== false) args.push('--force');
      args.push('--', ...tracked);
      const r = await runRetry(args, { cwd: repo, timeout: 30000, env: NO_EDIT });
      if (!r.ok) return { ok: false, error: r.stderr.trim() || r.stdout.trim() || r.error };
    }
    if (untracked.length) {
      const args = ['--literal-pathspecs', 'add'];
      if (force !== false) args.push('--force');
      args.push('--', ...untracked);
      const r = await runRetry(args, { cwd: repo, timeout: 30000, env: NO_EDIT });
      if (!r.ok) return { ok: false, error: r.stderr.trim() || r.stdout.trim() || r.error };
    }
  }
  return { ok: true };
}

// 批量从 index 移除已删除的文件：单条 `git update-index --force-remove -z --stdin`
// 替代 1700+ 次 isomorphic-git git.remove 非原子全量覆写 .git/index（防绿盾下 Invalid checksum 与 O(N²) 写盘）
async function removePaths(repo, files) {
  const list = [...new Set((files || []).filter(Boolean))];
  if (!list.length) return { ok: true };
  const input = Buffer.from(list.join('\0') + '\0', 'utf8');
  const r = await runRetry(['update-index', '--force-remove', '-z', '--stdin'], { cwd: repo, timeout: 60000, env: NO_EDIT, input });
  return r.ok ? { ok: true } : { ok: false, error: r.stderr.trim() || r.stdout.trim() || r.error };
}

// 批量把未勾选但已暂存的文件临时退回 HEAD（有 HEAD 用 reset HEAD -- chunk；无 HEAD 用 force-remove）
async function resetIndexPaths(repo, files, hasHead) {
  const list = [...new Set((files || []).filter(Boolean))];
  if (!list.length) return { ok: true };
  if (!hasHead) return removePaths(repo, list);
  const chunks = [];
  let cur = [], chars = 0;
  for (const f of list) {
    const len = String(f).length + 3;
    if (cur.length >= 100 || (cur.length && chars + len > 12000)) {
      chunks.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(f);
    chars += len;
  }
  if (cur.length) chunks.push(cur);
  for (const chunk of chunks) {
    const r = await runRetry(['--literal-pathspecs', 'reset', '-q', 'HEAD', '--', ...chunk], { cwd: repo, timeout: 30000, env: NO_EDIT });
    if (!r.ok) return { ok: false, error: r.stderr.trim() || r.stdout.trim() || r.error };
  }
  return { ok: true };
}

// 批量还原提交事务前记录的外部暂存条目（单条 `update-index -z --index-info` + 必要时 force-remove）
async function restoreIndexEntries(repo, entries) {
  const toRestore = [], toRemove = [];
  for (const item of (entries || [])) {
    if (!item || !item.path) continue;
    if (item.oid) {
      const modeOct = Number(item.mode || 33188).toString(8).padStart(6, '0');
      toRestore.push(`${modeOct} ${item.oid}\t${item.path}`);
    } else {
      toRemove.push(item.path);
    }
  }
  if (toRestore.length) {
    const input = Buffer.from(toRestore.join('\0') + '\0', 'utf8');
    const r = await runRetry(['update-index', '-z', '--index-info'], { cwd: repo, timeout: 60000, env: NO_EDIT, input });
    if (!r.ok) return { ok: false, error: r.stderr.trim() || r.stdout.trim() || r.error };
  }
  if (toRemove.length) {
    const r = await removePaths(repo, toRemove);
    if (!r.ok) return r;
  }
  return { ok: true };
}

// 原生提交：使用 git 自己的原子 index.lock 与对象写入，彻底避免 isomorphic-git 读大索引校验异常
async function commitNative(repo, { message, author, amend = false }) {
  const env = Object.assign({}, NO_EDIT);
  if (author && author.name) {
    env.GIT_AUTHOR_NAME = String(author.name);
    env.GIT_COMMITTER_NAME = String(author.name);
  }
  if (author && author.email) {
    env.GIT_AUTHOR_EMAIL = String(author.email);
    env.GIT_COMMITTER_EMAIL = String(author.email);
  }
  const args = ['commit', '--no-verify', '--allow-empty', '--cleanup=verbatim', '-F', '-'];
  if (amend) args.splice(1, 0, '--amend');
  const r = await run(args, { cwd: repo, timeout: 120000, env, input: Buffer.from(String(message ?? ''), 'utf8') });
  if (!r.ok) return { ok: false, error: r.stderr.trim() || r.stdout.trim() || r.error };
  return { ok: true };
}

// M4 收尾：安全强推。--force-with-lease 不带参数 = 以「本地记录的远程跟踪引用」为租约：
// 上次 fetch 之后远程又被别人推过 → 推送被拒绝（比 --force 裸推安全）。
async function pushForceWithLease(repo, remote, branch) {
  const r = await run(['push', '--force-with-lease', remote || 'origin', branch], {
    cwd: repo, timeout: 60000, env: NO_EDIT,
  });
  if (r.ok) return { ok: true };
  const err = r.stderr.trim() || r.stdout.trim() || r.error;
  if (/stale info|rejected.*fetch first|cannot be expected/i.test(err)) {
    return { ok: false, error: '远程在你上次拉取之后有新提交，租约校验拒绝强推。先 ⬇ 拉取看一眼再决定。' };
  }
  return { ok: false, error: err };
}

// M4 收尾：读工作区里那份（带 <<<<<<< ======= >>>>>>> 标记）—— 手工合并最自然的起点。
// 走原生侧而不是渲染层 fs：与 resolveCustom 的写入同一侧，路径拼接语义一致。
async function readWorktreeText(repo, file) {
  const abs = path.isAbsolute(file) ? file : path.join(repo, file);
  try { return { ok: true, text: fs.readFileSync(abs, 'utf8') }; } catch (e) { return { ok: false, error: String(e.message || e) }; }
}

// M4 收尾：upstream（当前分支 ↔ 远程分支的跟踪关系）
// ⚠ 本机 git.exe 写不进 `refs/remotes/**`（4 段路径 rc=0 但不落地）→ `refs/remotes/origin/main`
//   压根不存在，`git branch --set-upstream-to=origin/main` 会以"分支不存在"拒绝。
//   但用户要的其实就是 branch.<name>.remote/merge（git 自己存 upstream 的方式），这两条
//   **是能写进去的**（实测 push -u 之后 config 里确实有）→ 拿不到引用时直接写 config。
async function setUpstream(repo, ref) {
  const r = await run(['branch', '--set-upstream-to=' + ref], { cwd: repo, timeout: 15000, env: NO_EDIT });
  if (r.ok) return { ok: true };
  const m = String(ref || '').match(/^([^/]+)\/(.+)$/);
  const cur = await run(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repo, timeout: 5000, env: NO_EDIT });
  const name = cur.ok ? cur.stdout.trim() : '';
  if (m && name && name !== 'HEAD') {
    const a = await run(['config', 'branch.' + name + '.remote', m[1]], { cwd: repo, timeout: 10000, env: NO_EDIT });
    const b = await run(['config', 'branch.' + name + '.merge', 'refs/heads/' + m[2]], { cwd: repo, timeout: 10000, env: NO_EDIT });
    if (a.ok && b.ok) return { ok: true, viaConfig: true, note: 'remote-tracking 引用不可用，已直接写入 config' };
  }
  return { ok: false, error: r.stderr.trim() || r.stdout.trim() || r.error };
}
async function unsetUpstream(repo) {
  const branch = await run(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repo, timeout: 5000, env: NO_EDIT });
  const name = branch.ok ? branch.stdout.trim() : '';
  if (!name || name === 'HEAD') return { ok: false, error: '当前不在分支上（detached HEAD）' };
  const r = await run(['branch', '--unset-upstream', name], { cwd: repo, timeout: 15000, env: NO_EDIT });
  if (r.ok) return { ok: true };
  // 兜底：直接删 config 那两行（键不存在时 --unset 返回非 0，所以"删掉任一行"就算成功）
  const a = await run(['config', '--unset', 'branch.' + name + '.remote'], { cwd: repo, timeout: 10000, env: NO_EDIT });
  const b = await run(['config', '--unset', 'branch.' + name + '.merge'], { cwd: repo, timeout: 10000, env: NO_EDIT });
  if (a.ok || b.ok) return { ok: true, viaConfig: true };
  return { ok: false, error: r.stderr.trim() || r.stdout.trim() || r.error };
}

// ---------- M5：提交前检查（Before Commit）----------
// 同一套执行器跑两类东西：**用户配置的命令**（如 npm run lint）与 **`.git/hooks/pre-commit`**。
// 后者交给 git 自己跑（`git hook run pre-commit`）—— 它知道怎么在 Windows 上找 sh、
// 怎么处理不可执行位，我们自己 spawn 只会踩平台差异。

// 用户配置的命令走 shell（要用到管道/&&/npm 等）：windowsHide + 清掉交互类环境变量
function runShell(cmd, { cwd, timeout = 300000 } = {}) {
  return new Promise((resolve) => {
    let child;
    const done = (err, stdout, stderr) => resolve({
      ok: !err,
      code: err && typeof err.code === 'number' ? err.code : (err ? 1 : 0),
      stdout: String(stdout || ''), stderr: String(stderr || ''),
      error: err ? String(err.message || err) : '',
    });
    try {
      child = exec(cmd, {
        cwd: cwd || undefined, timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
        env: Object.assign({}, process.env, NO_EDIT),
      }, (err, stdout, stderr) => done(err, stdout, stderr));
    } catch (e) { done(e, '', ''); return; }
    if (child && child.stdin) { try { child.stdin.end(); } catch {} }
  });
}

const clip = (s, n = 6000) => {
  const t = String(s || '').trim();
  return t.length > n ? '…（只保留末尾 ' + n + ' 字符）\n' + t.slice(-n) : t;
};

// 依次跑：超大文件检查 → hook → 用户命令。**失败即停**（PyCharm 行为：前一项没过就不必再跑后面的）
async function precommitRun(repo, opts = {}) {
  const results = [];
  const push = (r) => { results.push(r); return r.ok; };
  if (Number(opts.largeFileMB) > 0 && Array.isArray(opts.files) && opts.files.length) {
    const limitMB = Number(opts.largeFileMB);
    const limitBytes = limitMB * 1024 * 1024;
    const overs = [];
    for (const f of opts.files) {
      const abs = path.isAbsolute(f) ? f : path.join(repo, f);
      try {
        const st = fs.statSync(abs);
        if (st.isFile() && st.size > limitBytes) {
          overs.push(f + ' (' + (st.size / (1024 * 1024)).toFixed(1) + ' MB)');
        }
      } catch {}
    }
    if (overs.length) {
      push({ name: '超大文件拦截 (> ' + limitMB + ' MB)', ok: false, out: '以下待提交文件超过上限，建议移入忽略设置：\n' + overs.join('\n') });
      return { ok: false, results };
    }
    push({ name: '超大文件拦截 (> ' + limitMB + ' MB)', ok: true, out: '未超过上限' });
  }
  if (opts.runHooks !== false) {
    const dot = await run(['rev-parse', '--git-dir'], { cwd: repo, timeout: 5000 });
    let hookFile = '';
    if (dot.ok) {
      const g = path.isAbsolute(dot.stdout.trim()) ? dot.stdout.trim() : path.join(repo, dot.stdout.trim());
      hookFile = path.join(g, 'hooks', 'pre-commit');
    }
    if (!hookFile || !fs.existsSync(hookFile)) {
      push({ name: 'Git 钩子 pre-commit', ok: true, skipped: true, out: '没有 pre-commit 脚本（正常）' });
    } else {
      const r = await run(['hook', 'run', 'pre-commit'], { cwd: repo, timeout: opts.timeout || 600000, env: NO_EDIT });
      push({ name: 'Git 钩子 pre-commit', ok: r.ok, code: r.code, out: clip(r.stdout + r.stderr) || '(无输出)' });
      if (!r.ok) return { ok: false, results };
    }
  }
  for (const c of (Array.isArray(opts.commands) ? opts.commands : [])) {
    if (!c || !String(c.cmd || '').trim()) continue;
    const r = await runShell(String(c.cmd), { cwd: repo, timeout: Number(c.timeout) || opts.timeout || 600000 });
    push({ name: String(c.name || c.cmd), cmd: String(c.cmd), ok: r.ok, code: r.code, out: clip(r.stdout + r.stderr) || '(无输出)' });
    if (!r.ok) return { ok: false, results };   // 失败即停
  }
  return { ok: true, results };
}

// TODO / FIXME 之类标记扫描：只看**这次要提交的文件**（PyCharm 的 Check TODO 同理）
async function scanTodo(repo, files, kinds) {
  const pat = new RegExp('\\b(' + ((Array.isArray(kinds) && kinds.length ? kinds : ['TODO', 'FIXME', 'XXX', 'HACK']).join('|')) + ')\\b');
  const hits = [];
  for (const f of (Array.isArray(files) ? files : [])) {
    const abs = path.isAbsolute(f) ? f : path.join(repo, f);
    let text = '';
    try {
      const st = fs.statSync(abs);
      if (st.size > 2 * 1024 * 1024) continue;      // 大文件不扫（避免把二进制/日志当代码）
      text = fs.readFileSync(abs, 'utf8');
    } catch { continue; }
    if (text.indexOf('\u0000') !== -1) continue;    // 二进制
    text.split(/\r?\n/).forEach((line, i) => {
      const m = line.match(pat);
      if (m) hits.push({ file: f, line: i + 1, kind: m[1], text: line.trim().slice(0, 160) });
    });
  }
  return { ok: true, hits: hits.slice(0, 500), truncated: hits.length > 500 };
}

// 「按能力路由」的表：现在只有 credential / proxy 内部走 native（M2）；M3/M4 往这里加
// partialStaging（apply --cached）与 merge/rebase/stash/hooks。**没有 git.exec(任意字符串) 这种口子**，
// 上层只能调用明确列出的能力。
const ROUTING_DOC = {
  native: ['credential', 'checkout', 'merge', 'rebase', 'opState', 'conflicts', 'resolveFile', 'continue/skip/abort'],
  // ⚠ pull 是**混合**：fetch 走 isomorphic（应用弹窗里存的凭证只在那条路上认），
  //   快进落盘走 native merge —— 理由见 git-service.js 的 pullRemote（isomorphic 的
  //   _merge 只写 ref，落盘靠的 _checkout 不认 autocrlf → "指针走了、工作区没走"）。
  isomorphic: ['status', 'log', 'diff', 'commit', 'branch', 'tag', 'shelve', 'revert', 'cherryPick', 'blame', 'pull.fetch'],
  nativePartial: ['pull.merge'],
  planned: { partialStaging: 'git apply --cached', stash: 'git stash', hooks: '提交时执行 .git/hooks/*' },
};

module.exports = {
  setConfigPath, probe, info, setExe, testExe, run, runRetry, credentialFill, proxyFor, clearProxyCache,
  getExe: () => configuredExe() || 'git', EMPTY_CAPS,
  // M4：分支工作流与冲突（本机 git；无本机 git 时由上层按 caps 隐藏）
  opState, conflicts, conflictSides, resolveFile, merge, rebase, continueOp, skipOp, abortOp,
  checkout, branchCreate, branchRename, branchDelete,
  resolveCustom, readWorktreeText, pushForceWithLease, setUpstream, unsetUpstream, NO_EDIT,
  precommitRun, scanTodo, runShell,
  // 行尾归一化闭环（文档 088）：从工作区收进 index 的那一步 + 原生批量提交事务
  addPath, addPaths, removePaths, resetIndexPaths, restoreIndexEntries, commitNative,
};
