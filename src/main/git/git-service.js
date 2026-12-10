// git-service.js —— isomorphic-git 封装（纯 Node，不依赖 Electron，可独立测试）
const git = require('isomorphic-git');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Windows 反斜杠路径 → POSIX 正斜杠（isomorphic-git 树操作需要）
const posix = (p) => String(p).split(path.sep).join('/');
const native = (p) => String(p).split('/').join(path.sep);

// ---------- 基础 ----------
// 注意：不用 git.findRoot —— 它在 Windows 反斜杠路径上有 bug
// （内部 path.posix.dirname 会把整条路径当文件名，返回 '.' 后误查相对 .git）
async function findRoot(dir) {
  let p = path.resolve(dir);
  for (;;) {
    try { fs.lstatSync(path.join(p, '.git')); return p; }
    catch(e) { if(e.code!=='ENOENT'&&e.code!=='ENOTDIR') throw e; }
    const parent = path.dirname(p);
    if (parent === p) return null;
    p = parent;
  }
}
async function isRepo(dir) {
  const root = await findRoot(dir);
  return root ? { root, yes: true } : { root: null, yes: false };
}

async function currentBranch(root) {
  try {
    const b = await git.currentBranch({ fs, dir: root, fullname: false });
    return b || '(无提交)';
  } catch { return '(无提交)'; }
}

// ---------- 状态（statusMatrix：一次 walk 批量计算，性能关键）----------
// statusMatrix 每行 [filepath, head, workdir, stage]，值 = oid 在 [undefined, headOid, workdirOid, stageOid] 的下标：
// 0=不存在 1=与HEAD同 2=workdir自身 3=stage自身
function matrixToStatus(m) {
  const [, h, w, s] = m;
  const H = h > 0, W = w > 0, S = s > 0;
  // inIndexOnly：这份变更**整份已经在 index 里**（stage=2 = index 与工作区一致）。
  // stage=3（index 与工作区不一致）说明 index 与工作区各有一份改动，不算「只在暂存区」。
  const inIndexOnly = s === 2;
  if (!H && !W && !S) return null;                       // 不存在
  if (H && W && S && h === w && w === s) return null;    // 未修改
  if (!H && W && !S) return { status: 'added', label: '新增', inIndexOnly };                    // 未跟踪
  if (!H && W && S) return { status: s === w ? 'added' : '*added', label: '新增', inIndexOnly }; // 已暂存新增（或暂存后又改）
  if (H && !W && !S) return { status: '*deleted', label: '已删除（已暂存）', inIndexOnly:true };
  if (H && !W && S) return { status: h===s?'deleted':'*deleted', label:h===s?'已删除':'已删除（暂存+未暂存）', inIndexOnly:false };
  if (H && W && !S) return { status: '*deleted', label: '已删除（暂存+未暂存）', inIndexOnly:false };
  // H && W && S：有修改
  if (h === s) return { status: 'modified', label: '已修改', inIndexOnly };        // [1,2,1] 未暂存
  if (w === s) return { status: '*modified', label: '已修改（已暂存）', inIndexOnly }; // [1,2,2]
  return { status: '*modified', label: '已修改（暂存+未暂存）', inIndexOnly };          // [1,2,3]
}

// ---------- .gitignore 支持（isomorphic-git statusMatrix 不解析 .gitignore，需自行过滤）----------
// 规则 → 正则：dirOnly=尾部'/'；anchored=含'/'（相对 .gitignore 所在目录）；否则匹配任意层级末段
function ignoreRuleRegex(pattern) {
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
        if (p[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } // **/ → 任意层级前缀
        else { re += '.*'; i += 1; }                        // ** → 任意（含 /）
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if ('\\^$.|+()[]{}'.includes(c)) re += '\\' + c;
    else re += c;
  }
  const body = anchored ? '^' + re + '$' : '(?:^|/)' + re + '$';
  return { regex: new RegExp(body), dirOnly, anchored };
}

function parseIgnoreText(text) {
  const rules = [];
  for (let line of String(text || '').split(/\r?\n/)) {
    line = line.replace(/\s+$/, '');
    if (!line || line.startsWith('#')) continue;
    let negate = false;
    if (line.startsWith('!')) { negate = true; line = line.slice(1); }
    if (!line) continue;
    const { regex, dirOnly, anchored } = ignoreRuleRegex(line);
    rules.push({ regex, dirOnly, anchored, negate });
  }
  return rules;
}

// 判定 relPath（POSIX 相对 root）是否被忽略：逐前缀段（父目录用 dirOnly 也命中）+ 后到规则优先
function isIgnoredPath(relPath, rules) {
  const segs = relPath.split('/');
  let ignored = false;
  for (let i = 0; i < segs.length; i++) {
    const sub = segs.slice(0, i + 1).join('/');
    const isDir = i < segs.length - 1;
    for (const r of rules) {
      if (r.dirOnly && !isDir) continue;
      const candidate=r.base?(sub.startsWith(r.base+'/')?sub.slice(r.base.length+1):null):sub;
      if (candidate!==null&&r.regex.test(candidate)) ignored = !r.negate;
    }
    if(isDir&&ignored)return true;
  }
  return ignored;
}

// 收集 relPath 各级父目录（含 root）下的 .gitignore 规则（带缓存，读写失败静默）
const ignoreCache = new Map(); // dirKey(绝对路径) -> rules[]（空数组=无/空文件）
function rulesForDir(dir) {
  let d = dir;
  while (d) {
    if (ignoreCache.has(d)) return ignoreCache.get(d);
    let rules = [];
    try {
      const text = fs.readFileSync(path.join(d, '.gitignore'), 'utf8');
      rules = parseIgnoreText(text);
    } catch(e) {if(e.code!=='ENOENT')throw e;}
    ignoreCache.set(d, rules);
    return rules;
  }
  return [];
}
function allRulesFor(rootDir, relPosix) {
  const segs = relPosix.split('/');
  const out = [];
  for (let i = 0; i <= segs.length - 1; i++) { // 各级父目录（不含文件自身所在层的文件名）
    const dirAbs = path.join(rootDir, ...segs.slice(0, i));
    out.push(...rulesForDir(dirAbs).map(r=>({...r,base:segs.slice(0,i).join('/')})));
  }
  return out;
}

// ---------- 快速矩阵（git 的 index stat 捷径 + 忽略目录剪枝）----------
// isomorphic 的 statusMatrix 每次刷新都把整棵工作区走一遍：node_modules 这类**被忽略的目录**
// 里的每个条目都要 readdir/lstat + 问一次忽略规则（本机实测 ~1.2s，绿盾会放大每一次 IO）。
// 而 git 自己的 fast path 是「index 里本来就存着每个文件的 stat——stat 没变 = 内容没变」：
//   * 走查时整棵剪掉「被忽略且下面没有已跟踪文件」的目录（node_modules 一次都不进）
//   * 文件 stat 与 index 一致 → workdir oid 直接取 index oid，一个字节都不读
//   * 只有 stat 对不上的文件才真正 read+sha1（通常就是刚保存的那一个）
// 行编码与 statusMatrix 完全一致（[path, head, workdir, stage]，值 = oid 在
// [undefined, headOid, workdirOid, stageOid] 里的下标），matrixToStatus 无需任何改动。
// 解析或读取异常必须上报；旧 statusMatrix 的 stat 缓存也会漏修改，不能作为可信回落。

// HEAD 树缓存（按 root，HEAD 一变就整体重建）：CRLF 校验要对每个"已修改"文件读一次
// HEAD blob，本机 readBlob 30~40ms/次，12 个文件就是 0.5s；HEAD 不变时树与 blob 全部可复用
const headTreeCache = new Map(); // root -> { headOid, tree: Map<path, oid>, blobs: Map<path, string> }
async function headInfo(root) {
  let headOid;
  try { headOid=await git.resolveRef({fs,dir:root,ref:'HEAD'}); }
  catch(e) { if(e.code==='NotFoundError')return null; throw e; }
  if (!headOid) return null;
  const hit = headTreeCache.get(root);
  if (hit && hit.headOid === headOid) return hit;
  const tree = new Map(), modes=new Map();
  const walkTree = async (oid, prefix) => {
    const { tree: entries } = await git.readTree({ fs, dir: root, oid });
    for (const e of entries) {
      const p = prefix ? prefix + '/' + e.path : e.path;
      if (e.type === 'tree') await walkTree(e.oid, p);
      else if (e.type === 'blob') {tree.set(p, e.oid);modes.set(p,parseInt(e.mode,8));}
      else throw Object.assign(Error('纯JS状态尚不支持子模块'),{code:'STATUS_CAPABILITY_LIMITED'});
    }
  };
  const commit = await git.readCommit({ fs, dir: root, oid: headOid });
  await walkTree(commit.commit.tree, '');
  const info = { headOid, tree, modes, blobs: new Map() };
  if (headTreeCache.size > 8) headTreeCache.clear(); // 多项目轮换时的简单上限
  headTreeCache.set(root, info);
  return info;
}

function gitdirOf(root) {
  const dot = path.join(root, '.git');
  let st;
  st = fs.statSync(dot);
  if (st.isDirectory()) return dot;
  try {
    const m = fs.readFileSync(dot, 'utf8').match(/^gitdir:\s*(.+)\r?$/m); // worktree/submodule 的 .git 是文件
    const p = m && m[1].trim();
    return p ? (path.isAbsolute(p) ? p : path.resolve(root, p)) : null;
  } catch(e) { throw e; }
}

// 解析 .git/index（v2/v3；v4 前缀压缩不解析 → 抛错走回落）。返回 Map<path, {oid, mtimeMs, size, ctimeSec}>
// （⚠ 与下面提交事务用的 readIndexEntries 是两回事：那个走 isomorphic 的 STAGE walker，
//   只有 oid/mode 没有 stat —— stat 捷径必须要磁盘 stat，所以这里直接读 index 原始字节）
function readIndexStat(gitdir) {
 let bytes;try{bytes=fs.readFileSync(path.join(gitdir,'index'));}catch(e){if(e.code==='ENOENT')return new Map();throw e;}
 const out=new Map();for(const r of require('./git-index').parseIndex(bytes)){if(r.stage||r.flags&0x8000||r.extendedFlags)throw Object.assign(Error('纯JS状态无法完整解释冲突或扩展索引标志'),{code:'INDEX_UNSUPPORTED'});if(![33188,33261,40960].includes(r.mode))throw Object.assign(Error('纯JS状态不支持该文件模式'),{code:'INDEX_UNSUPPORTED'});out.set(r.file,r);}return out;
}

const blobSha = (content) => crypto.createHash('sha1')
  .update(Buffer.concat([Buffer.from('blob ' + content.length + '\0'), content]))
  .digest('hex');

async function matrixFast(root, opts = {}) {
  const head = await headInfo(root)||{tree:new Map(),modes:new Map()};
  const gitdir = gitdirOf(root);
  if (!gitdir) throw new Error('找不到 .git → 回落');
  const idx = readIndexStat(gitdir);
  const folded=new Map();for(const p of new Set([...idx.keys(),...head.tree.keys()])){const key=p.toLowerCase();if(folded.has(key)&&folded.get(key)!==p)throw Object.assign(Error('大小写冲突需要系统Git解释'),{code:'STATUS_CAPABILITY_LIMITED'});folded.set(key,p);}
  let indexMtimeMs = 0;
  try { indexMtimeMs = fs.lstatSync(path.join(gitdir, 'index')).mtimeMs; } catch(e) {if(e.code!=='ENOENT')throw e;}
  for(const [file,entry] of idx){if(head.modes.has(file)&&entry.mode!==head.modes.get(file))throw Object.assign(Error('纯JS状态需要系统Git解释文件模式变化'),{code:'STATUS_CAPABILITY_LIMITED'});}
  // 含已跟踪文件的目录（index ∪ HEAD 的全部祖先）：剪枝时必须放行 —— 被忽略的目录里
  // 若有已跟踪文件，它们照常要进矩阵（与 git 行为一致，见 listIgnored 的注释）
  const trackedDirs = new Set();
  const addDirs = (p) => {
    let i = p.lastIndexOf('/');
    while (i > 0) { trackedDirs.add(p.slice(0, i)); i = p.lastIndexOf('/', i - 1); }
  };
  for (const p of idx.keys()) addDirs(p);
  for (const p of head.tree.keys()) addDirs(p);

  const rows = [];
  const seen = new Set();
  const walkDir = (abs, rel) => {
    let es;
    es = fs.readdirSync(abs, { withFileTypes: true });
    for (const e of es) {
      if (e.name === '.git') continue;
      const childAbs = path.join(abs, e.name);
      const childRel = rel ? rel + '/' + e.name : e.name;
      if(folded.has(childRel.toLowerCase())&&folded.get(childRel.toLowerCase())!==childRel)throw Object.assign(Error('大小写路径变化需要系统Git解释'),{code:'STATUS_CAPABILITY_LIMITED'});
      if (e.isDirectory()) {
        // 被忽略且没有已跟踪文件 → 整棵剪掉（node_modules 从此一次都不进）
        if (!trackedDirs.has(childRel)) {
          const rules = allRulesFor(root, childRel);
          if (rules.length && ignoredDir(childRel, rules)) continue;
        }
        walkDir(childAbs, childRel);
        continue;
      }
      seen.add(childRel);
      const entry = idx.get(childRel);
      const headOid = head.tree.get(childRel);
      let wOid;
      if (entry) {
        let st = null;
        st = fs.lstatSync(childAbs);
        if(st.isSymbolicLink()!==(entry.mode===40960))throw Object.assign(Error('纯JS状态需要系统Git解释文件类型变化'),{code:'STATUS_CAPABILITY_LIMITED'});
        const match = !opts.force && st
          && Math.floor(st.mtimeMs) === entry.mtimeMs
          && Math.floor(st.ctimeMs / 1000) === entry.ctimeSec
          && st.size === entry.size
          && st.mtimeMs < indexMtimeMs; // racy-git：index 写入之后动过的文件不信任 stat，老实哈希
        wOid = match ? entry.oid : blobSha(st && st.isSymbolicLink() ? Buffer.from(fs.readlinkSync(childAbs)) : fs.readFileSync(childAbs));
      } else {
        wOid = '\u0002workdir'; // 未跟踪：内容不参与状态判断（cell 恒为 2），不必哈希
      }
      const sOid = entry ? entry.oid : undefined;
      rows.push([
        childRel,
        headOid ? 1 : 0,
        wOid === undefined ? 0 : (wOid === headOid ? 1 : 2),
        !sOid ? 0 : (sOid === headOid ? 1 : (sOid === wOid ? 2 : 3)),
      ]);
    }
  };
  walkDir(root, '');

  // 只在 index / HEAD 里、磁盘上已不在的文件（删除类状态）也要进矩阵
  const pushAbsent = (p, headOid, sOid) => {
    if (seen.has(p)) return;
    seen.add(p);
    rows.push([p, headOid ? 1 : 0, 0, !sOid ? 0 : (sOid === headOid ? 1 : 3)]);
  };
  for (const [p, entry] of idx) pushAbsent(p, head.tree.get(p), entry.oid);
  for (const [p] of head.tree) pushAbsent(p, head.tree.get(p), undefined);

  return rows;
}

const StatusService=require('./git-status').createStatus({findRoot,resolveGitDir,jsStatus:async(root,opts)=>{
 ignoreCache.clear();
 const risk=text=>/^[ \t]*\[(?:filter|include)[^\]]*\]|^[ \t]*(?:attributesfile|excludesfile|eol|working-tree-encoding)[ \t]*=|^[ \t]*autocrlf[ \t]*=[ \t]*["']?(?:true|input)|^[ \t]*filemode[ \t]*=[ \t]*true/mi.test(text);
 const readOptional=file=>{try{return fs.readFileSync(file,'utf8');}catch(e){if(e.code==='ENOENT')return '';throw e;}};
 const gitdir=resolveGitDir(root),home=require('os').homedir(),xdg=process.env.XDG_CONFIG_HOME||path.join(home,'.config');
 if(!fs.statSync(path.join(root,'.git')).isDirectory()||process.env.GIT_CONFIG_COUNT||process.env.GIT_ATTR_SOURCE)throw Object.assign(Error('当前工作树或配置注入需要系统Git'),{code:'STATUS_CAPABILITY_LIMITED'});
 const configs=[path.join(gitdir,'config'),process.env.GIT_CONFIG_GLOBAL||path.join(home,'.gitconfig'),...(!process.env.GIT_CONFIG_GLOBAL?[path.join(xdg,'git','config')]:[])];
 if(process.env.GIT_CONFIG_NOSYSTEM!=='1')configs.push(...(process.env.GIT_CONFIG_SYSTEM?[process.env.GIT_CONFIG_SYSTEM]:process.platform==='win32'?[path.join(process.env.PROGRAMDATA||'C:/ProgramData','Git','config'),'C:/Program Files/Git/etc/gitconfig']:['/etc/gitconfig']));
 if(configs.some(file=>risk(readOptional(file))))throw Object.assign(Error('当前属性或过滤配置需要系统Git才能完整扫描'),{code:'STATUS_CAPABILITY_LIMITED'});
 const hasRules=text=>text.split(/\r?\n/).some(line=>line.trim()&&!line.trim().startsWith('#'));
 if([path.join(gitdir,'info','attributes'),path.join(gitdir,'info','exclude'),path.join(xdg,'git','attributes'),path.join(xdg,'git','ignore')].some(f=>hasRules(readOptional(f))))throw Object.assign(Error('当前Git属性或外部忽略来源需要系统Git才能完整扫描'),{code:'STATUS_CAPABILITY_LIMITED'});
 const versionFile=path.join(gitdir,'index'),before=require('../files/file-write').readSnapshot(versionFile),headBefore=await headInfo(root);
 const attrs=new Set();const verifyAttrs=file=>{for(let dir=path.dirname(path.join(root,file));;dir=path.dirname(dir)){if(!attrs.has(dir)){attrs.add(dir);if(hasRules(readOptional(path.join(dir,'.gitattributes'))))throw Object.assign(Error('当前Git属性需要系统Git才能完整扫描'),{code:'STATUS_CAPABILITY_LIMITED'});}if(dir===root)break;}};
 const matrix=await matrixFast(root,opts),changed=[],tracked=[];for(const row of matrix){verifyAttrs(row[0]);if(row[1]>0||row[3]>0)tracked.push(posix(row[0]));const st=matrixToStatus(row);if(!st)continue;if(st.status==='added'&&row[2]===2&&row[3]===0&&isIgnoredPath(posix(row[0]),allRulesFor(root,posix(row[0]))))continue;changed.push({file:native(row[0]),...st});}
 for(const dir of attrs){if(/^[^#\r\n]*[\\\[\]]/m.test(readOptional(path.join(dir,'.gitignore'))))throw Object.assign(Error('复杂忽略规则需要系统Git才能完整扫描'),{code:'STATUS_CAPABILITY_LIMITED'});}
 if(JSON.stringify(before.version)!==JSON.stringify(require('../files/file-write').readSnapshot(versionFile).version)||headBefore?.headOid!==(await headInfo(root))?.headOid)throw Object.assign(Error('扫描期间index或HEAD变化'),{code:'STATUS_CHANGED'});
 const branch=await git.currentBranch({fs,dir:root,fullname:false});
 changed.sort((a,b)=>a.file.localeCompare(b.file));tracked.sort();return {branch:branch||'(无提交)',changed,tracked,backend:opts.force?'js-full':'js-fast'};
}});
const status=(dir,opts)=>StatusService.status(dir,opts);
function requireCompleteStatus(st){if(!st?.isRepo||st.error||st.completeness!=='complete')throw Object.assign(Error('Git状态未完成，未执行写入：'+(st?.error||'请刷新重试')),{code:'STATUS_INCOMPLETE'});}

// ---------- 被忽略的文件（PyCharm 提交窗口的「忽略的文件」节点）----------
// 只列「未跟踪 + 命中 .gitignore」的项；命中规则的目录整棵跳过（否则 node_modules 会拖死遍历）。
// 已跟踪的文件即使命中规则也照常显示在变更列表里（与 git 行为一致），所以这里要排除它们。
// dirOnly 规则（node_modules/）只在「有下级」时才命中 → 判定目录时补一段假尾段（见 ignoredDir）
function ignoredDir(rel, rules) { return isIgnoredPath(rel + '/\u0001', rules); }
async function listIgnored(dir, { limit = 800, maxDepth = 8 } = {}) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { isRepo: false, error: '不是 Git 仓库', files: [] };
  // ⚡ 原生快路径：`git ls-files --others --ignored --exclude-standard --directory -z`
  // 取代全仓 `git.statusMatrix`（3500 文件仓从 ~10.9s 降到 ~320ms）
  const N = await nativeAvailable();
  if (N) {
    const r = await N.run(
      ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'],
      { cwd: root, timeout: 15000, env: N.NO_EDIT }
    );
    if (r.ok) {
      const items = [];
      for (const rec of String(r.stdout || '').split('\0')) {
        if (!rec) continue;
        const isDir = rec.endsWith('/');
        const rel = isDir ? rec.slice(0, -1) : rec;
        if (!rel) continue;
        items.push({ file: native(rel), dir: isDir });
      }
      items.sort((a, b) => a.file.localeCompare(b.file));
      const truncated = items.length > limit;
      return { isRepo: true, root, files: truncated ? items.slice(0, limit) : items, truncated };
    }
  }
  ignoreCache.clear();
  const tracked = new Set();
  try {
    const matrix = await git.statusMatrix({ fs, dir: root });
    for (const row of matrix) if (row[1] > 0) tracked.add(posix(row[0]));
  } catch {}
  const out = [];
  let truncated = false;
  const walk = (abs, rel) => {
    if (out.length >= limit) { truncated = true; return; }
    let entries = [];
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.length >= limit) { truncated = true; return; }
      if (e.name === '.git') continue;
      const childRel = rel ? rel + '/' + e.name : e.name;
      const childAbs = path.join(abs, e.name);
      let isDir = e.isDirectory();
      if (!isDir && e.isSymbolicLink()) {
        try { isDir = fs.statSync(childAbs).isDirectory(); } catch { isDir = false; }
      }
      if (isDir) {
        if (tracked.has(childRel)) continue; // 目录里有已跟踪文件（少见）：交给正常变更列表
        if (ignoredDir(childRel, allRulesFor(root, childRel))) {
          out.push({ file: native(childRel), dir: true });
          continue; // 整目录被忽略 → 不再下钻
        }
        if (rel.split('/').length < maxDepth) walk(childAbs, childRel);
        continue;
      }
      if (!tracked.has(childRel) && isIgnoredPath(childRel, allRulesFor(root, childRel))) {
        out.push({ file: native(childRel), dir: false });
      }
    }
  };
  walk(root, '');
  out.sort((a, b) => a.file.localeCompare(b.file));
  return { isRepo: true, root, files: out, truncated };
}

// ---------- .gitignore 编辑（提交窗口右键「添加到 .gitignore」/「不再忽略」）----------
// 只做「确切路径行」的增删（PyCharm 的 Add to .gitignore 同样是写入具体路径，不做模式推导）
function toRepoRel(root, p) {
  let s = String(p || '');
  if (path.isAbsolute(s)) s = path.relative(root, s);
  return posix(s);
}
async function addToGitignore(dir, file) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  const rel = toRepoRel(root, file);
  if (!rel || rel === '.' || rel.startsWith('..')) return { ok: false, error: '文件不在仓库内' };
  const gi = path.join(root, '.gitignore');
  let text = '';
  try { text = fs.readFileSync(gi, 'utf8'); } catch {}
  const hit = text.split(/\r?\n/).some((l) => { const t = l.trim(); return t === rel || t === '/' + rel; });
  if (hit) return { ok: true, skipped: true, pattern: rel };
  const prefix = text ? text + (text.endsWith('\n') ? '' : '\n') : '';
  fs.writeFileSync(gi, prefix + rel + '\n', 'utf8');
  ignoreCache.clear();
  return { ok: true, pattern: rel };
}
async function removeFromGitignore(dir, file) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  const rel = toRepoRel(root, file);
  const gi = path.join(root, '.gitignore');
  let text = '';
  try { text = fs.readFileSync(gi, 'utf8'); } catch { return { ok: false, error: '仓库里没有 .gitignore' }; }
  const lines = text.split(/\r?\n/);
  const kept = lines.filter((l) => { const t = l.trim(); return !(t === rel || t === '/' + rel); });
  if (kept.length === lines.length) return { ok: false, error: '该项目不在 .gitignore 的确切路径行中（可能匹配的是通配规则）' };
  fs.writeFileSync(gi, kept.join('\n'), 'utf8');
  ignoreCache.clear();
  return { ok: true, removed: lines.length - kept.length };
}

// ---------- 日志 ----------
async function log(dir, depth = 100, ref = 'HEAD') {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { isRepo: false, error: '不是 Git 仓库', commits: [] };
  try {
    const commits = await git.log({ fs, dir: root, depth, ref });
    const items = commits.map((c) => ({
      oid: c.oid,
      short: c.oid.slice(0, 7),
      message: (c.commit.message || '').split('\n')[0],
      fullMessage: c.commit.message || '',
      author: c.commit.author.name,
      email: c.commit.author.email,
      timestamp: c.commit.author.timestamp * 1000,
      parents: c.commit.parent,
    }));
    return { isRepo: true, root, branch: await currentBranch(root), commits: items, ref };
  } catch (e) {
    if (String(e.message || e).includes('HEAD')) {
      return { isRepo: true, root, branch: await currentBranch(root), commits: [], unborn: true };
    }
    return { isRepo: true, root, error: String(e.message || e), commits: [] };
  }
}

// ---------- 提交 ----------
async function getAuthor(root) {
  let name, email;
  try { name = await git.getConfig({ fs, dir: root, path: 'user.name' }); } catch {}
  try { email = await git.getConfig({ fs, dir: root, path: 'user.email' }); } catch {}
  return { name: name || 'me', email: email || 'me@localhost' };
}

// 本版本 isomorphic-git 的 commit() 不支持 filepaths 参数，需先显式 add/remove 暂存
//
// ★ 语义对齐 PyCharm：**勾选集合就是唯一权威**。commit() 提交的是整个 index，
//   所以「未勾选但已在 index 里」的文件必须显式 resetIndex 取消暂存，否则它会被一起提交
//   （老实现只 add 不 unstage → 取消勾选形同虚设，且暂存内容会被这次提交"吃掉"）。
//   resetIndex 只改 index，不动工作区 → 未勾选的改动仍留在工作区，提交后照常显示为未暂存。
// ---------- index（暂存区）工具：提交事务要用 ----------
// .git 可能是文件（worktree / submodule 的 gitdir 指针），别假设它是目录
function resolveGitDir(root) {
  const g = path.join(root, '.git');
  try {
    if (fs.statSync(g).isDirectory()) return g;
    const txt = fs.readFileSync(g, 'utf8');
    const m = txt.match(/^gitdir:\s*(.+)$/mi);
    if (m) return path.resolve(root, m[1].trim());
  } catch {}
  return g;
}

// ---------- 收进 index 的唯一入口：原生优先、无本机 git 回落 isomorphic ----------
// 为什么不能直接用 `git.add`：isomorphic-git 只读**仓库本地** `.git/config` 的 core.autocrlf
// （GitConfigManager 注释：只能读写本地 $GIT_DIR/config），而 autocrlf 真实机器上通常只在
// **全局** ~/.gitconfig → 它读到 undefined，不做 CRLF→LF 归一化，把工作区 CRLF 字节原样写进 index。
// 实测（文档 088）：本仓 commit() 提交 `l1\r\nl2\r\n` 后 `git ls-files --eol` 是 `i/crlf`，
// 而原生 git 是 `i/lf` —— 提交进仓库的行尾是错的，协作者会看到整文件重写。
//
// ⚠ 只在**确实有本机 git** 时走原生；探测失败（caps 全 false / 用户没装 git）时回落 isomorphic，
//   125 的写前完整状态检查会拒绝纯JS不支持的属性/过滤仓库，避免原生失败后换后端悄悄写错字节。
function nativeGitOrNull() {
  try { return require('./git-native'); } catch { return null; }
}
async function nativeAvailable() {
  const N = nativeGitOrNull();
  if (!N) return null;
  try {
    // ⚠ probe() 的返回字段是 `available`（不是 `ok`）—— 写错过一次，表现为"永远回落 isomorphic"，
    //   修完 CRLF 缺陷却完全没生效（复现脚本仍是 i/crlf）。
    const p = await N.probe();
    return p && p.available ? N : null;
  } catch { return null; }
}
// 暂存一个工作区文件（force：勾选被 .gitignore 忽略的文件时也要能收，= PyCharm 的强制加入）
async function stageFile(root, relPosix, { force = true } = {}) {
  const N = await nativeAvailable();
  if (N) {
    const r = await N.addPath(root, relPosix, force);
    if (r.ok) return { ok: true, via: 'native' };
    // 原生已应用过滤语义；失败不能再改走不认识这些属性的写入后端。
    return {ok:false,error:r.error||'暂存失败'};
  }
  try { const file=path.join(root,native(relPosix)),stat=fs.lstatSync(file),previous=(await readIndexEntries(root)).get(relPosix),bytes=stat.isSymbolicLink()?Buffer.from(fs.readlinkSync(file)):fs.readFileSync(file),oid=await git.writeBlob({fs,dir:root,blob:bytes});await git.updateIndex({fs,dir:root,filepath:relPosix,oid,mode:stat.isSymbolicLink()?40960:previous?.mode||33188,add:true,cache:{}});return { ok: true, via: 'iso' }; }
  catch (e) { return { ok: false, error: String(e.message || e) }; }
}

// 批量暂存工作区文件（原生走分块 `git add`，避免 N 个文件启 2N 个 git.exe 进程）
async function stageFiles(root, relPosixList, { force = true } = {}) {
  const list = [...new Set((relPosixList || []).filter(Boolean))];
  if (!list.length) return { ok: true };
  const N = await nativeAvailable();
  if (N && typeof N.addPaths === 'function') {
    const r = await N.addPaths(root, list, force);
    if (r.ok) return { ok: true, via: 'native' };
    return { ok: false, error: r.error || '暂存失败' };
  }
  const previousMap = await readIndexEntries(root);
  for (const relPosix of list) {
    try {
      const file = path.join(root, native(relPosix));
      const stat = fs.lstatSync(file);
      const previous = previousMap.get(relPosix);
      const bytes = stat.isSymbolicLink() ? Buffer.from(fs.readlinkSync(file)) : fs.readFileSync(file);
      const oid = await git.writeBlob({ fs, dir: root, blob: bytes });
      await git.updateIndex({ fs, dir: root, filepath: relPosix, oid, mode: stat.isSymbolicLink() ? 40960 : previous?.mode || 33188, add: true, cache: {} });
    } catch (e) {
      return { ok: false, error: '暂存失败 ' + relPosix + '：' + String(e.message || e) };
    }
  }
  return { ok: true, via: 'iso' };
}

// 读 index 里每个条目的 {oid, mode}（提交事务要在改 index 之前留好"原件"）
// 优先内存解析 v2/v3 索引（~2ms），v4/split 等扩展格式再回退 isomorphic walker。
async function readIndexEntries(root) {
  const map = new Map();
  try {
    const idxPath = path.join(resolveGitDir(root), 'index');
    if (fs.existsSync(idxPath)) {
      const rows = require('./git-index').parseIndex(fs.readFileSync(idxPath));
      for (const r of rows) if (r.stage === 0) map.set(posix(r.file), { oid: r.oid, mode: r.mode });
      return map;
    }
  } catch {}
  try {
    await git.walk({
      fs, dir: root, cache: {},
      trees: [git.STAGE()],
      map: async (filepath, [stage]) => {
        if (!stage) return 'null';
        const t = await stage.type();
        if (t !== 'blob') return t;
        map.set(posix(filepath), { oid: await stage.oid(), mode: await stage.mode() });
        return t;
      },
    });
  } catch {}
  return map;
}

async function commit(dir, { message, files, amend = false, author: authorOverride }) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  const author = authorOverride || await getAuthor(root);
  let st;
  try{st=await status(root);requireCompleteStatus(st);}catch(e){return {ok:false,error:String(e.message||e),errorCode:e.code};}
  // ---------- 提交事务：勾选集合决定"这次提交带走什么"，但**不许动用户的暂存区** ----------
  const idxEntries = await readIndexEntries(root);
  const idxPath = path.join(resolveGitDir(root), 'index');
  let idxBytes = null;
  try { if (fs.existsSync(idxPath)) idxBytes = fs.readFileSync(idxPath); } catch {}
  const touched = [];   // 我们改过 index 条目的文件（提交后要还回去）
  let committed = false;
  const N = await nativeAvailable();
  const hasHead = Boolean(await git.resolveRef({ fs, dir: root, ref: 'HEAD' }).catch(() => null));
  try {
    if (files) {
      const sel = new Set(files.map((f) => posix(f)));
      // 直接复用完整 status 结果识别「已暂存但本次未勾选」的文件，取代 10s+ 的全仓 git.statusMatrix
      const toReset = [];
      for (const c of (st.changed || [])) {
        const p = posix(c.file);
        if (sel.has(p)) continue;
        const hasStaged = c.xy ? (c.xy[0] !== '.' && c.xy[0] !== '?') : (String(c.status || '').startsWith('*') || !!c.inIndexOnly);
        if (hasStaged) toReset.push(p);
      }
      if (toReset.length) {
        if (N && typeof N.resetIndexPaths === 'function') {
          const rr = await N.resetIndexPaths(root, toReset, hasHead);
          if (!rr.ok) throw new Error('暂存区隔离失败：' + (rr.error || ''));
          touched.push(...toReset);
        } else {
          for (const p of toReset) {
            try { await git.resetIndex({ fs, dir: root, filepath: p }); touched.push(p); } catch {}
          }
        }
      }
    }
    if (files && files.length) {
      const toAdd = [], toRemove = [];
      for (const f of files) {
        if (fs.existsSync(path.join(root, f))) toAdd.push(posix(f));
        else toRemove.push(posix(f));
      }
      if (toAdd.length) {
        const r = await stageFiles(root, toAdd, { force: true });
        if (!r.ok) throw new Error('暂存失败：' + (r.error || ''));
      }
      if (toRemove.length) {
        if (N && typeof N.removePaths === 'function') {
          const r = await N.removePaths(root, toRemove);
          if (!r.ok) throw new Error('暂存删除失败：' + (r.error || ''));
        } else {
          for (const rel of toRemove) {
            await git.remove({ fs, dir: root, filepath: rel }); // 已删除的文件 → 暂存删除
          }
        }
      }
    }
    let r;
    if (N && typeof N.commitNative === 'function') {
      const cr = await N.commitNative(root, { message, author, amend });
      if (!cr.ok) throw new Error(cr.error || '提交失败');
      r = await git.resolveRef({ fs, dir: root, ref: 'HEAD' }).catch(async () => {
        const rev = await N.run(['rev-parse', 'HEAD'], { cwd: root, env: N.NO_EDIT });
        return rev.ok ? rev.stdout.trim() : '';
      });
    } else {
      r = await git.commit({ fs, dir: root, message, author, amend });
    }
    committed = true;
    // ③ 把①里记下的 index 条目原样写回（含"暂存后又改过"的情形：写回的是当时的 oid，不是工作区内容）
    if (touched.length) {
      if (N && typeof N.restoreIndexEntries === 'function') {
        const rr = await N.restoreIndexEntries(root, touched.map((p) => {
          const e = idxEntries.get(p);
          return e ? { path: p, oid: e.oid, mode: e.mode } : { path: p };
        }));
        if (!rr.ok) throw new Error('暂存区恢复失败：' + (rr.error || ''));
      } else {
        for (const p of touched) {
          const e = idxEntries.get(p);
          try {
            if (e) await git.updateIndex({ fs, dir: root, filepath: p, oid: e.oid, mode: e.mode });
            else await git.updateIndex({ fs, dir: root, filepath: p, remove: true });
          } catch {}
        }
      }
    }
    return { ok: true, oid: r, restored: touched.length };
  } catch (e) {
    // 事务失败：尽量把 index 恢复到进入时的样子（字节级兜底），别把用户的暂存状态弄丢
    if (idxBytes) { try { fs.writeFileSync(idxPath, idxBytes); } catch {} }
    else { try { for (const p of touched) await git.resetIndex({ fs, dir: root, filepath: p }); } catch {} }
    return { ok: false, error: String(e.message || e) + (committed ? '（提交已产生，但暂存区恢复失败）' : '') };
  }
}

// ---------- 提交图数据（PyCharm Log：拓扑序 + 分支头映射）----------
// 拓扑排序：子提交先于父提交（链条连续的关键），同级按时间取最新（Kahn + 大顶堆）
// commitMap: Map<oid, {oid, parents[], timestamp}>，返回拓扑序数组
function topoSortNewestFirst(commitMap) {
  const childCount = new Map(); // oid -> 集合内尚未输出的子提交数（入度）
  for (const c of commitMap.values()) {
    for (const p of c.parents) {
      if (commitMap.has(p)) childCount.set(p, (childCount.get(p) || 0) + 1);
    }
  }
  const heap = []; // 大顶堆（按 timestamp）
  const push = (c) => {
    heap.push(c);
    let i = heap.length - 1;
    while (i > 0) {
      const pi = (i - 1) >> 1;
      if (heap[pi].timestamp >= heap[i].timestamp) break;
      [heap[pi], heap[i]] = [heap[i], heap[pi]];
      i = pi;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l].timestamp > heap[m].timestamp) m = l;
        if (r < heap.length && heap[r].timestamp > heap[m].timestamp) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  for (const c of commitMap.values()) if (!childCount.get(c.oid)) push(c);
  const out = [];
  while (heap.length) {
    const c = pop();
    out.push(c);
    for (const p of c.parents) {
      if (!commitMap.has(p)) continue;
      const n = (childCount.get(p) || 0) - 1;
      childCount.set(p, n);
      if (n === 0) push(commitMap.get(p));
    }
  }
  return out;
}

// 解析原生 `git log --format=%H%x1f%P%x1f%at%x1f%an%x1f%ae%x1f%B%x1e` 输出
function parseNativeLogRecords(stdout) {
  const out = [];
  for (const raw of String(stdout || '').split('\x1e')) {
    const rec = raw.replace(/^\r?\n/, '');
    if (!rec) continue;
    const parts = rec.split('\x1f');
    if (parts.length < 6) continue;
    const oid = parts[0].trim();
    if (!/^[a-f0-9]{40,64}$/i.test(oid)) continue;
    const parents = parts[1].trim() ? parts[1].trim().split(/\s+/) : [];
    const ts = Number(parts[2]) || 0;
    const author = parts[3] || '';
    const email = parts[4] || '';
    const fullMessage = parts.slice(5).join('\x1f').replace(/\r\n/g, '\n');
    out.push({
      oid,
      short: oid.slice(0, 7),
      message: fullMessage.split('\n')[0],
      fullMessage,
      author,
      email,
      timestamp: ts * 1000,
      parents,
    });
  }
  return out;
}

// logGraph：ref=null 所有分支头 / 'HEAD' / 分支名。
// 从头按时间新→旧收集 limit 个提交，再拓扑排序；branchHeads 供图上分支徽章用。
async function logGraph(dir, limit = 500, ref = null) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { isRepo: false, error: '不是 Git 仓库', commits: [] };
  try {
    const branchNames = await git.listBranches({ fs, dir: root });
    const current = (await git.currentBranch({ fs, dir: root, fullname: false })) || '';
    const branchHeads = {}; // oid -> [分支名]（每个分支头指向的提交，徽章用，所有视图都计算）
    for (const b of branchNames) {
      try {
        const oid = await git.resolveRef({ fs, dir: root, ref: b });
        (branchHeads[oid] = branchHeads[oid] || []).push(b);
      } catch {}
    }
    const headOid = (await git.resolveRef({ fs, dir: root, ref: 'HEAD' }).catch(() => null)) || null;
    if (!ref && !Object.keys(branchHeads).length && !headOid) {
      return { isRepo: true, root, branch: current || await currentBranch(root), commits: [], unborn: true, branchHeads: {}, headOid: null, truncated: false };
    }
    // ⚡ 原生快路径：单条 `git log --topo-order` 取代 500 次串行 `git.readCommit`（40s → ~320ms）
    const N = await nativeAvailable();
    const safeRef = !ref || (typeof ref === 'string' && !ref.startsWith('-'));
    if (N && safeRef) {
      const targetArgs = ref ? [ref === 'HEAD' ? 'HEAD' : ref] : ['--branches'];
      const r = await N.run(
        ['log', '--topo-order', '-n', String(limit + 1), '--format=%H%x1f%P%x1f%at%x1f%an%x1f%ae%x1f%B%x1e', ...targetArgs],
        { cwd: root, timeout: 30000, env: N.NO_EDIT }
      );
      if (r.ok) {
        const parsed = parseNativeLogRecords(r.stdout);
        const truncated = parsed.length > limit;
        const commits = truncated ? parsed.slice(0, limit) : parsed;
        return { isRepo: true, root, branch: current, commits, branchHeads, headOid, truncated };
      }
    }
    let headOids = [];
    if (ref) {
      // 单 ref 视图：仅从该 ref 出发
      const oid = await git.resolveRef({ fs, dir: root, ref: ref === 'HEAD' ? 'HEAD' : ref });
      headOids.push(oid);
    } else {
      headOids = [...new Set(Object.keys(branchHeads))];
    }
    // 按时间新→旧收集（大顶堆探索，等价 git log --all -n limit 的可见集合）
    const collected = new Map(); // oid -> {oid, parents, ts, raw}
    const seen = new Set();
    const frontier = []; // 小工具堆（按 ts 大顶）
    const fpush = (e) => {
      frontier.push(e);
      let i = frontier.length - 1;
      while (i > 0) {
        const pi = (i - 1) >> 1;
        if (frontier[pi].ts >= frontier[i].ts) break;
        [frontier[pi], frontier[i]] = [frontier[i], frontier[pi]];
        i = pi;
      }
    };
    const fpop = () => {
      const top = frontier[0];
      const last = frontier.pop();
      if (frontier.length) {
        frontier[0] = last;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < frontier.length && frontier[l].ts > frontier[m].ts) m = l;
          if (r < frontier.length && frontier[r].ts > frontier[m].ts) m = r;
          if (m === i) break;
          [frontier[m], frontier[i]] = [frontier[i], frontier[m]];
          i = m;
        }
      }
      return top;
    };
    for (const oid of headOids) {
      if (seen.has(oid)) continue;
      seen.add(oid);
      try {
        const c = await git.readCommit({ fs, dir: root, oid });
        fpush({ oid, ts: c.commit.author.timestamp, raw: c.commit });
      } catch {}
    }
    while (frontier.length && collected.size < limit) {
      const e = fpop();
      collected.set(e.oid, { oid: e.oid, parents: e.raw.parent || [], timestamp: e.raw.author.timestamp * 1000, raw: e.raw });
      for (const p of e.raw.parent || []) {
        if (seen.has(p)) continue;
        seen.add(p);
        try {
          const c = await git.readCommit({ fs, dir: root, oid: p });
          fpush({ oid: p, ts: c.commit.author.timestamp, raw: c.commit });
        } catch {}
      }
    }
    const ordered = topoSortNewestFirst(collected);
    const commits = ordered.map((c) => ({
      oid: c.oid,
      short: c.oid.slice(0, 7),
      message: (c.raw.message || '').split('\n')[0],
      fullMessage: c.raw.message || '',
      author: c.raw.author.name,
      email: c.raw.author.email,
      timestamp: c.timestamp,
      parents: c.parents,
    }));
    return {
      isRepo: true, root, branch: current, commits, branchHeads,
      headOid,
      truncated: collected.size >= limit && frontier.length > 0,
    };
  } catch (e) {
    if (String(e.message || e).includes('HEAD')) {
      return { isRepo: true, root, branch: await currentBranch(root), commits: [], unborn: true, branchHeads: {} };
    }
    return { isRepo: true, root, error: String(e.message || e), commits: [] };
  }
}

// ---------- 分支 ----------
async function branches(dir) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { isRepo: false, error: '不是 Git 仓库', branches: [], current: '', remotes: [], upstream: '' };
  try {
    const list = await git.listBranches({ fs, dir: root });
    const current = (await git.currentBranch({ fs, dir: root, fullname: false })) || '';
    // M4 收尾：远程分支（各 remote 下的引用）+ 当前分支的 upstream（命令行 pull/push 的默认去向）
    const remotes = [];
    try {
      const rs = await git.listRemotes({ fs, dir: root }).catch(() => []);
      for (const rm of rs) {
        const bs = await git.listBranches({ fs, dir: root, remote: rm.remote }).catch(() => []);
        for (const b of bs) remotes.push(rm.remote + '/' + b);
      }
    } catch {}
    // ⚡ 优先直接从 .git/config 读 branch.<name>.remote/merge（~1ms，零子进程）；
    //   只有仓库未配置时才不必启动 1~3 个 git.exe（每次 ~220ms）
    let upstream = '';
    if (current) {
      try {
        const r0 = (await git.getConfig({ fs, dir: root, path: 'branch.' + current + '.remote' })) || '';
        const m0 = (await git.getConfig({ fs, dir: root, path: 'branch.' + current + '.merge' })) || '';
        if (r0 && m0) upstream = String(r0).trim() + '/' + String(m0).trim().replace(/^refs\/heads\//, '');
      } catch {}
    }
    return { isRepo: true, branches: list.sort(), current, remotes, upstream };
  } catch (e) {
    return { isRepo: true, error: String(e.message || e), branches: [], current: '', remotes: [], upstream: '' };
  }
}
// ⚠ 这是**回落实现**：应用里 `git:checkout` 现在优先走原生 git（`git-ops.js` 里 checkout 同时写了
//   `op` 与 `native` 两个字段，main.js 按"原生可用就用原生"注册）。本函数只在**本机没找到 git 可执行文件**
//   时被调用 —— 因为它有个已知缺陷：isomorphic-git 不实现 core.autocrlf 归一化，autocrlf 仓库里工作区的
//   CRLF 文件会被算成"已修改"，于是切分支抛 CheckoutConflictError 报一串没动过的文件（2026-09-28 实测，13 个）。
//   `status()` 已改用原生属性语义，纯JS遇到复杂属性会明确受限；**不给这里猜测补丁**：这里没法区分
//   "真改动" 与 "只差行尾"，而 checkout 一旦误判放行就是**覆盖用户没提交的内容**，不能赌。
async function checkout(dir, ref) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  try {
    await git.checkout({ fs, dir: root, ref });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

// 从当前 HEAD 新建分支并切换过去（PyCharm Branches → New Branch）
async function createBranch(dir, name) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  if (!name || !/^[A-Za-z0-9._/-]+$/.test(name)) return { ok: false, error: '分支名不合法' };
  try {
    await git.branch({ fs, dir: root, ref: name, checkout: true });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

// 放弃单个文件的修改：已跟踪 → 从 HEAD 恢复原始字节；未跟踪 → 从磁盘删除
async function discard(dir, file) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  const rel = posix(String(file).replace(/^[\\/]+/, ''));
  const abs = path.isAbsolute(file) ? file : path.join(root, native(file));
  try {
    let blob = null;
    try {
      const resolved = await git.resolveRef({ fs, dir: root, ref: 'HEAD' });
      const r = await git.readBlob({ fs, dir: root, oid: resolved, filepath: rel });
      blob = r.blob;
    } catch {}
    if (blob != null) {
      fs.writeFileSync(abs, Buffer.from(blob));
    } else if (fs.existsSync(abs)) {
      fs.rmSync(abs, { force: true });
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

// ---------- 用户配置（提交作者）----------
async function getUserConfig(dir) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { name: '', email: '', isRepo: false };
  let name = '', email = '';
  try { name = await git.getConfig({ fs, dir: root, path: 'user.name' }); } catch {}
  try { email = await git.getConfig({ fs, dir: root, path: 'user.email' }); } catch {}
  return { name: name || '', email: email || '', isRepo: true };
}
async function setUserConfig(dir, { name, email }) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  try {
    if (name) await git.setConfig({ fs, dir: root, path: 'user.name', value: name });
    if (email) await git.setConfig({ fs, dir: root, path: 'user.email', value: email });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

async function initRepo(dir) {
  try {
    await git.init({ fs, dir, defaultBranch: 'main' });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

// ---------- 读取某 commit 中某文件内容 ----------
async function blobAt(root, oid, file) {
  if (!oid) return null;
  try {
    // HEAD 快路径：树与 blob 内容按 HEAD oid 缓存（headInfo），免去逐层读树 ——
    // 本机 readBlob 30~40ms/次，modified 文件一多 CRLF 校验就是 0.5s（headTreeCache 的由来）
    if (oid === 'HEAD') {
      const hit = headTreeCache.get(root);
      // 先验 HEAD 没变（终端里 commit 会绕过本进程）：变了就走通用路径，绝不拿旧树比对新工作区
      if (hit && (await git.resolveRef({ fs, dir: root, ref: 'HEAD' }).catch(() => null)) === hit.headOid) {
        const p = posix(file);
        const blobOid = hit.tree.get(p);
        if (blobOid === undefined) return null; // HEAD 树里没有 = 读不到
        let text = hit.blobs.get(p);
        if (text === undefined) {
          const { blob } = await git.readBlob({ fs, dir: root, oid: blobOid });
          text = Buffer.from(blob).toString('utf8');
          hit.blobs.set(p, text);
        }
        return text;
      }
    }
    const resolved = await git.resolveRef({ fs, dir: root, ref: oid });
    const { blob } = await git.readBlob({ fs, dir: root, oid: resolved, filepath: posix(file) });
    return Buffer.from(blob).toString('utf8');
  } catch { return null; }
}

// 二进制检测（git 同款启发式）：文本内容出现 NUL 字节即视为二进制，
// 否则 readFileSync/readBlob 的 utf8 解码会把 exe/图片渲染成乱码 diff
function isBinaryText(t) {
  return typeof t === 'string' && t.indexOf('\0') !== -1;
}

// 行数阈值会把大文件小改伪报为整份替换；按稳定锚点分区并给高复杂度未决段独立预算。
const { linesOf, diffLines, buildHunks } = require('./git-line-diff');

// ---------- 对比：工作区 vs HEAD ----------
async function diffWorkdir(dir, file) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { error: '不是 Git 仓库' };
  // file 可能是相对路径（提交窗口传 repo 相对路径）：相对进程 cwd 解析在打包 exe 下
  // cwd=exe 目录 ≠ 仓库目录，会读不到文件（表现为"点击无反应/整文件假差异"）→ 统一锚定到仓库根
  if (!path.isAbsolute(file)) file = path.join(root, file);
  const rel = path.relative(root, file);
  let oldText = null, newText = null;
  try { oldText = await blobAt(root, 'HEAD', rel); } catch {}
  try {
    const st = fs.statSync(file);
    if (st.size > 20 * 1024 * 1024) return { file: rel, tooLarge: true, size: st.size };
    newText = fs.readFileSync(file, 'utf8');
  } catch {}
  if (oldText === null && newText === null) return { error: '无法读取文件' };
  if (oldText === newText) return { file: rel, unchanged: true };
  if (isBinaryText(oldText) || isBinaryText(newText)) return { file: rel, binary: true };
  // CRLF 归一化（autocrlf 仓库）：HEAD 是 LF、工作区是 CRLF 时按归一化比对，
  // 否则每个真实改动都会连带整文件行尾差异刷屏（与 git diff 行为一致）
  if (oldText && newText && oldText.indexOf('\r') === -1 && newText.includes('\r\n')) {
    newText = newText.replace(/\r\n/g, '\n');
    if (oldText === newText) return { file: rel, unchanged: true };
  }
  return { file: rel, oldText: oldText ?? '', newText: newText ?? '', hunks: buildHunks(oldText ?? '', newText ?? '') };
}

// ---------- M3：双区差异（未暂存 / 已暂存）+ hunk 级暂存 ----------
// 双区语义（对齐 git status 的两栏，也是 M3 的 UI 依据）：
//   「更改」区   → **index → 工作区**：diffUnstaged（这是"还没进暂存区"的那部分）
//   「已暂存」区 → **HEAD → index**：diffStaged  （这是"已经进暂存区、下次提交会带走"的那部分）
// 文件同时有暂存与未暂存改动时（statusMatrix 的 stage=3），两个 diff 各自成立、互不干扰。

const stripCR = (s) => (String(s).endsWith('\r') ? String(s).slice(0, -1) : String(s));
const detectEol = (t) => (/\r\n/.test(t) ? '\r\n' : '\n');
function splitEol(t) {
  if (t === '') return { lines: [], had: false };   // 空文本 = 0 行（别变成 ['']）
  const had = /\n$/.test(t);
  const lines = String(t).split('\n');
  if (had) lines.pop();
  return { lines, had };
}

// 用同一套 CRLF 规则把两段文本变成 hunk（与 diffWorkdir 完全一致，别各写一套）
function hunkify(aText, bText) {
  let a = aText, b = bText;
  if (a && b && a.indexOf('\r') === -1 && b.includes('\r\n')) b = b.replace(/\r\n/g, '\n');
  if (a === b) return { oldText: a, newText: b, hunks: [] };
  return { oldText: a, newText: b, hunks: buildHunks(a, b) };
}

const HunkService=require('./git-hunks').createHunks({git,findRoot,resolveGitDir,hunkify,applyHunkToText});
const diffUnstaged=(dir,file)=>HunkService.diff(dir,file,'unstaged');
const diffStaged=(dir,file)=>HunkService.diff(dir,file,'staged');

// 把 hunk 应用到一段文本（forward: a→b / reverse: b→a）。
// ⚠ **带前置校验**：目标位置的现有内容必须与 hunk 对应侧逐行相符，否则拒绝并让上层提示刷新。
//   这是"自研拼接"能站得住脚的关键 —— 我们不猜，改不动就报错（比 git apply 的模糊匹配更保守）。
// ⚠ 行尾：比对时统一剥掉行尾 \r，写回时按原文的 EOL 约定拼（autocrlf 仓库的文件不会被改成 LF）。
function applyHunkToText(text, hunk, reverse) {
  const { lines, had } = splitEol(text);
  const eol = detectEol(text);
  const start = reverse ? hunk.newStart : hunk.oldStart;
  const count = reverse ? hunk.newLines : hunk.oldLines;
  const expect = hunk.rows.filter((r) => (reverse ? r.bNum : r.aNum)).map((r) => stripCR(reverse ? r.bText : r.aText));
  const want = hunk.rows.filter((r) => (reverse ? r.aNum : r.bNum)).map((r) => stripCR(reverse ? r.aText : r.bText));
  const have = lines.slice(start - 1, start - 1 + count).map(stripCR);
  if (have.length !== expect.length || have.some((l, i) => l !== expect[i])) {
    return { ok: false, error: '文件内容与差异不一致（可能已被改动），请刷新后重试' };
  }
  const out = lines.slice(0, start - 1).concat(want, lines.slice(start - 1 + count));
  // 统一剥掉行尾 \r 再按原文的 EOL 拼回：混着来的话会拼出 \r\r\n
  return { ok: true, text: out.map(stripCR).join(eol) + (had ? eol : '') };
}

const stageHunk=(dir,file,selection)=>HunkService.action(dir,file,selection,'stage');
const unstageHunk=(dir,file,selection)=>HunkService.action(dir,file,selection,'unstage');
const revertHunk=(dir,file,selection,recoveryRoot)=>HunkService.action(dir,file,selection,'revert',recoveryRoot);

// ---------- 某提交涉及的文件列表 ----------
async function treeFiles(root, oid) {
  const out = {};
  if (!oid) return out;
  await git.walk({
    fs, dir: root,
    trees: [git.TREE({ ref: oid })],
    map: async (filepath, entries) => {
      const [t] = entries;
      if (filepath === '.') return;
      if (t && (await t.type()) === 'blob') out[filepath] = await t.oid();
    },
  });
  return out;
}

const commitFileCache=new Map();
async function commitFiles(dir, oid) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { error: '不是 Git 仓库' };
  try {
    const resolved=await git.resolveRef({fs,dir:root,ref:oid}),cacheKey=root+'\0'+resolved;
    if(commitFileCache.has(cacheKey)){const hit=commitFileCache.get(cacheKey);commitFileCache.delete(cacheKey);commitFileCache.set(cacheKey,hit);return JSON.parse(hit);}
    const c = await git.readCommit({ fs, dir: root, oid:resolved });
    const parent=c.commit.parent[0]?await git.readCommit({fs,dir:root,oid:c.commit.parent[0]}):null,changed=[];
    // 提交树不可变；相同子树的OID已证明没有变更，不应重复遍历仓库里所有文件。
    async function compare(before,after,prefix=''){
      if(before===after)return;
      const [a,b]=await Promise.all([before?git.readTree({fs,dir:root,oid:before}):{tree:[]},after?git.readTree({fs,dir:root,oid:after}):{tree:[]}]);
      const old=new Map(a.tree.map(entry=>[entry.path,entry])),next=new Map(b.tree.map(entry=>[entry.path,entry]));
      for(const name of new Set([...old.keys(),...next.keys()])){const x=old.get(name),y=next.get(name),file=prefix+name;
        if(x?.oid===y?.oid&&x?.type===y?.type)continue;
        if(x?.type==='tree'||y?.type==='tree')await compare(x?.type==='tree'?x.oid:null,y?.type==='tree'?y.oid:null,file+'/');
        if(x?.type==='blob'||y?.type==='blob')changed.push({file:native(file),status:x?.type!=='blob'?'added':y?.type!=='blob'?'deleted':'modified'});
      }
    }
    await compare(parent?.commit.tree||null,c.commit.tree);
    changed.sort((a, b) => a.file.localeCompare(b.file));
    const result={files:changed,isMerge:c.commit.parent.length>1},encoded=JSON.stringify(result);
    if(Buffer.byteLength(encoded)<512*1024){commitFileCache.set(cacheKey,encoded);while(commitFileCache.size>32)commitFileCache.delete(commitFileCache.keys().next().value);}
    return result;
  } catch (e) {
    return { error: String(e.message || e) };
  }
}

// ---------- 对比：某提交 vs 其父提交 ----------
async function diffCommit(dir, oid, file) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { error: '不是 Git 仓库' };
  try {
    const c = await git.readCommit({ fs, dir: root, oid });
    const parent = c.commit.parent[0] || null;
    const [oldText, newText] = await Promise.all([blobAt(root, parent, file),blobAt(root,oid,file)]);
    if (oldText === null && newText === null) return { error: '文件中不存在于该提交' };
    if (oldText === newText) return { file, unchanged: true };
    if (isBinaryText(oldText) || isBinaryText(newText)) return { file, binary: true };
    const hunks = buildHunks(oldText ?? '', newText ?? '');
    const unresolvedRanges = hunks.filter(h => h.incomplete).map(h => ({ oldStart: h.oldStart, oldLines: h.oldLines, newStart: h.newStart, newLines: h.newLines, reasonCode: h.reasonCode, reason: h.reason }));
    const readOnly = hunks.find(h => h.readOnlyReason);
    // 同一路径只计算一次：超预算是局部未决，不再用另一轮整文件粗替换掩盖原因。
    return { file, oldText: oldText ?? '', newText: newText ?? '', hunks,
      completeness: unresolvedRanges.length ? 'incomplete' : 'complete',
      ...(readOnly ? { readOnlyReason: readOnly.readOnlyReason, reasonCode: readOnly.reasonCode } : {}),
      ...(unresolvedRanges.length ? { unresolvedRanges } : {}),
    };
  } catch (e) {
    return { error: String(e.message || e), ...(e.code ? { errorCode: e.code } : {}) };
  }
}

// 批量回滚（提交窗口「回滚选中」）：循环 discard，汇总成功/失败
async function discardFiles(dir, files) {
  const failed = [];
  let ok = 0;
  for (const f of (files || [])) {
    const r = await discard(dir, f);
    if (r.ok) ok++;
    else failed.push({ file: f, error: r.error });
  }
  return { ok, failed };
}

// ---------- 分支 / 提交对比（A vs B）----------
// A 独有提交 = A 祖先集 - B 祖先集（等价 git log B..A），B 独有反之；
// 差异文件 = 两头指向的树做 blob oid 对比（等价 git diff A B --name-status）
async function compareRefs(dir, aRef, bRef) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { error: '不是 Git 仓库' };
  if (!aRef || !bRef) return { error: '请选择两个对比目标' };
  try {
    const aOid = await git.resolveRef({ fs, dir: root, ref: aRef });
    const bOid = await git.resolveRef({ fs, dir: root, ref: bRef });
    if (aOid === bOid) return { isRepo: true, same: true, aOnly: [], bOnly: [], files: [] };
    const ancestors = async (oid) => {
      const set = new Set();
      const stack = [oid];
      while (stack.length) {
        const cur = stack.pop();
        if (set.has(cur)) continue;
        set.add(cur);
        try {
          const c = await git.readCommit({ fs, dir: root, oid: cur });
          stack.push(...(c.commit.parent || []));
        } catch {}
      }
      return set;
    };
    const [setA, setB] = [await ancestors(aOid), await ancestors(bOid)];
    const readCommits = async (oids) => {
      const out = [];
      for (const oid of oids) {
        try {
          const c = await git.readCommit({ fs, dir: root, oid });
          out.push({
            oid, short: oid.slice(0, 7),
            message: (c.commit.message || '').split('\n')[0],
            author: c.commit.author.name,
            timestamp: c.commit.author.timestamp * 1000,
          });
        } catch {}
      }
      out.sort((x, y) => y.timestamp - x.timestamp);
      return out;
    };
    const aOnly = await readCommits([...setA].filter((o) => !setB.has(o)));
    const bOnly = await readCommits([...setB].filter((o) => !setA.has(o)));
    const [ta, tb] = [await treeFiles(root, aOid), await treeFiles(root, bOid)];
    const all = new Set([...Object.keys(ta), ...Object.keys(tb)]);
    const files = [];
    for (const f of all) {
      if (!(f in ta)) files.push({ file: native(f), status: 'added' });      // B 有 A 无（相对 A 新增）
      else if (!(f in tb)) files.push({ file: native(f), status: 'deleted' });
      else if (ta[f] !== tb[f]) files.push({ file: native(f), status: 'modified' });
    }
    files.sort((x, y) => x.file.localeCompare(y.file));
    return { isRepo: true, same: false, aOnly, bOnly, files };
  } catch (e) { return { error: String(e.message || e) }; }
}

// 对比两 ref 的单个文件内容（blobAt 内部 resolveRef，支持分支名 / HEAD / oid）
async function diffRefs(dir, aRef, bRef, file) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { error: '不是 Git 仓库' };
  try {
    const [oldText, newText] = [await blobAt(root, aRef, file), await blobAt(root, bRef, file)];
    if (oldText === null && newText === null) return { error: '文件不存在于两个分支' };
    if (oldText === newText) return { file, unchanged: true };
    if (isBinaryText(oldText) || isBinaryText(newText)) return { file, binary: true };
    return { file, oldText: oldText ?? '', newText: newText ?? '', hunks: buildHunks(oldText ?? '', newText ?? '') };
  } catch (e) { return { error: String(e.message || e) }; }
}

// ---------- 远程（fetch / pull / push / remote 管理）----------
// ---------- SSH 远程必须走原生 git ----------
// isomorphic-git 只认 http(s)，`git@host:` / `ssh://` 一律不支持（会直接抛错），
// 且 SSH 要靠系统 ssh 密钥/known_hosts，只能交给命令行 git。
// 这里只做「是否必须走原生」的判定；实际执行统一交给 git-native
// （能力探测选 exe、幂等重试、NO_EDIT 环境），不另起一套 spawn。
function needNativeRemote(url) {
  const u = String(url || '');
  if (/^git@|^ssh:\/\//i.test(u)) return true;
  // 🔴 isomorphic-git **只认 http(s)**：本地路径（C:\...、/home/x/repo）、UNC（\\host\share）、
  //   file:// 在它那儿一律是 `Cannot parse remote URL` —— push / fetch / pull(ff) 三条通道
  //   在这些远程下 100% 失败。交给原生 git（本来它们也只有原生能干），https 链路不受影响。
  return !/^https?:\/\//i.test(u);
}

const rawHttp = require('isomorphic-git/http/node');
// 原生 git 后端（M2）：只承担 credential / proxy 这类"必须问命令行"的能力
const nativeGit = require('./git-native');
const netHttp = require('http');
const netHttps = require('https');
const tls = require('tls');

// 远程 URL → 主机（含端口）。http://user@host:port/path → host:port；非 http(s) 返回 null
function hostOf(url) {
  try { return new URL(url).host; } catch { return null; }
}

// ---------- 代理支持（修复 isomorphic-git 忽略 git config 代理 → GitHub 直连不稳）----------
// 命令行 git 读 http.proxy（含 http.<url>.proxy 按主机匹配）走代理；isomorphic-git 完全忽略 → 只能直连碰运气。
// 这里用 git config --get-urlmatch 读同一份配置（三层级合并 + URL 匹配，与命令行行为一致），
// https 目标构造 HTTP CONNECT 隧道 agent 注入底层 http client。

// 查 git config 里该远程 URL 的 http.proxy（不走网络，仅读配置；结果缓存）
// —— 已收编进原生后端（git-native.js 的 proxyFor，实现与缓存都在那边）
function gitConfigProxy(root, url) { return nativeGit.proxyFor(root, url); }

// HTTP CONNECT 隧道 agent（https 目标经 http 代理；agent 按 proxyUrl 缓存复用）
// 注意：createConnection 是 Agent 的原型方法，构造参数传入会被忽略，必须子类覆写。
class TunnelAgent extends netHttps.Agent {
  constructor(proxyUrl) {
    super({ keepAlive: false });
    this._proxy = new URL(proxyUrl);
  }
  createConnection(options, callback) {
    let settled = false;
    const done = (err, sock) => { if (!settled) { settled = true; err ? callback(err) : callback(null, sock); } };
    try {
      const host = options.host, port = options.port || 443;
      const p = this._proxy;
      const req = netHttp.request({
        host: p.hostname, port: parseInt(p.port || 80, 10),
        method: 'CONNECT', path: host + ':' + port,
      });
      req.setTimeout(15000, () => req.destroy(new Error('代理 CONNECT 超时')));
      req.once('connect', (res, socket) => {
        if (res.statusCode !== 200) { socket.destroy(); return done(new Error('代理 CONNECT 被拒: HTTP ' + res.statusCode)); }
        const sock = tls.connect({ socket, servername: host, rejectUnauthorized: true });
        sock.once('secureConnect', () => done(null, sock));
        sock.once('error', (e) => done(e));
      });
      req.once('error', (e) => done(e));
      req.end();
    } catch (e) { done(e); }
  }
}
const tunnelAgentCache = new Map(); // proxyUrl -> TunnelAgent
function tunnelAgentFor(proxyUrl) {
  if (tunnelAgentCache.has(proxyUrl)) return tunnelAgentCache.get(proxyUrl);
  try { new URL(proxyUrl); } catch { return null; }
  if (!/^https?:/i.test(proxyUrl)) return null;
  const agent = new TunnelAgent(proxyUrl);
  tunnelAgentCache.set(proxyUrl, agent);
  return agent;
}

// 按远程 URL 取 http client：git config 配了代理且目标为 https → 注入隧道 agent；否则直连原生 client
async function httpFor(root, url) {
  if (!url || !/^https:/i.test(url)) return rawHttp; // 仅 https 目标支持 CONNECT 隧道
  const proxy = await gitConfigProxy(root, url);
  if (!proxy) return rawHttp;
  const agent = tunnelAgentFor(proxy);
  if (!agent) return rawHttp;
  return { request: (req) => rawHttp.request(Object.assign({}, req, { agent })) };
}

// 系统 Git 凭证管理器查询 —— 已收编进原生后端（git-native.js）
// （M2「按能力路由」：credential / proxy 走 native，其余继续走 isomorphic-git）
function systemCredentialFill(url, root) { return nativeGit.credentialFill(url, root); }

// 候选凭证迭代制（onAuth 与 onAuthFailure 共用同一迭代器）：
// isomorphic-git 语义：首次 401 调 onAuth 取凭证，之后每次 401 调 onAuthFailure 取下一个；
// 返回 null 即停止重试并抛 401。任一候选成功即通过。
// 候选优先级：host 匹配的渲染层凭证 > 远程 URL 内嵌凭证 > 系统 Git 凭证管理器 > '*' 兜底凭证。
// 注意 '*' 兜底（早期全局单份凭证迁移而来）可能是为其他主机存的，排在系统凭证之后，
// 避免它毒害本可用系统凭证成功的推送（GitHub/GitLab 多主机混用场景）。
function onAuthOf(auth, remoteUrl, root, used = () => {}) {
  const host = hostOf(remoteUrl);
  const cands = [];
  if (auth) {
    if (host && auth[host] && auth[host].username) cands.push([auth[host], 'myide']);
    if (auth.username) cands.push([auth, 'legacy']); // 兼容旧平铺格式 {username,password}
  }
  if (remoteUrl) { // URL 内嵌凭证（isomorphic-git 不解析 URL userinfo，这里代为生效）
    try {
      const u = new URL(remoteUrl);
      if (u.username) cands.push([{ username: decodeURIComponent(u.username), password: decodeURIComponent(u.password || '') }, 'url']);
    } catch {}
  }
  const star = auth && auth['*'] && auth['*'].username ? auth['*'] : null;
  const supply = (cred, source) => {
    used(source);
    return { username: cred.username, password: cred.password || '' };
  };
  let i = 0, sysTried = false, starTried = false;
  return async () => {
    while (i < cands.length) {
      const [cred, source] = cands[i++];
      if (cred?.username) return supply(cred, source);
    }
    if (!sysTried) {
      sysTried = true;
      const sys = await systemCredentialFill(remoteUrl, root); // 系统 Git 凭证（命令行存过的）
      if (sys?.username) return supply(sys, 'system');
    }
    if (!starTried && star) { starTried = true; return supply(star, 'legacy'); }
    return null; // 候选耗尽：isomorphic-git 停止重试，外层统一转友好报错
  };
}

// 网络错误 → 友好提示（认证耗尽时指明已尝试所有凭证，引导到远程仓库弹窗）
function friendlyNetError(e, pr) {
  const msg = String((e && e.message) || e);
  if (/HTTP Error: 40[13]/.test(msg)) {
    return '认证失败：' + (hostOf(pr && pr.url) || '远程') + ' 拒绝了所有已存凭证，请在「远程仓库」弹窗中为该主机保存正确的用户名和密码/令牌';
  }
  return msg;
}

// GitLab 对不带 .git 后缀的 http(s) 远程会 301 重定向到 .git 地址，isomorphic-git 不跟随重定向 → 报 404。
// 这里在 404 时自动把远程 URL 规范化（补 .git，写回 git config）重试一次；仍失败则还原 URL 报原错误。
// fetch 按 remote 名重新解析配置；显式传 URL 的调用使用本次尝试的地址。
async function withRemoteUrlFix(root, pr, op) {
  try {
    return await op(pr.url);
  } catch (e) {
    const msg = String((e && e.message) || e);
    const fixable = /404/.test(msg) && pr && pr.url && /^https?:/i.test(pr.url) && !/\.git\/?$/.test(pr.url);
    if (!fixable) throw e;
    const fixedUrl = pr.url.replace(/\/+$/, '') + '.git';
    await git.addRemote({ fs, dir: root, remote: pr.name, url: fixedUrl, force: true });
    try {
      const r = await op(fixedUrl);
      return Object.assign({}, r, { urlFixed: true, fixedUrl });
    } catch (e2) {
      await git.addRemote({ fs, dir: root, remote: pr.name, url: pr.url, force: true }); // 还原，避免误改无关 404
      throw e2;
    }
  }
}

// 远程跟踪分支（refs/remotes/<remote>/…）：松散 refs 目录 + packed-refs 两处合并，无网络
// 返回 [{ name, head, oid }] —— head=true 表示远程默认分支（refs/remotes/<remote>/HEAD 指向）
function remoteBranchesSync(root, remoteName) {
  const branches = new Map(); // name -> oid
  const base = path.join(root, '.git', 'refs', 'remotes', remoteName);
  try {
    if (fs.existsSync(base)) {
      const walk = (dir, prefix) => {
        for (const n of fs.readdirSync(dir)) {
          const p = path.join(dir, n);
          let st; try { st = fs.statSync(p); } catch { continue; }
          if (st.isDirectory()) walk(p, prefix + n + '/');
          else if (n !== 'HEAD') branches.set(prefix + n, fs.readFileSync(p, 'utf8').trim());
        }
      };
      walk(base, '');
    }
  } catch {}
  try {
    const packed = path.join(root, '.git', 'packed-refs');
    if (fs.existsSync(packed)) {
      for (const line of fs.readFileSync(packed, 'utf8').split('\n')) {
        const m = line.match(/^([0-9a-f]{40}) refs\/remotes\/([^/\s]+)\/(.+)$/);
        if (m && m[2] === remoteName && m[3] !== 'HEAD' && !branches.has(m[3])) branches.set(m[3], m[1]);
      }
    }
  } catch {}
  // 远程默认分支：refs/remotes/<remote>/HEAD 内容形如 "ref: refs/remotes/<remote>/main"
  let headName = null;
  try {
    const hf = path.join(base, 'HEAD');
    if (fs.existsSync(hf)) {
      const v = fs.readFileSync(hf, 'utf8').trim();
      const m = v.match(/^ref:\s*refs\/remotes\/[^/]+\/(.+)$/);
      if (m) headName = m[1];
    }
  } catch {}
  return [...branches.entries()]
    .sort((a, b) => (headName === b[0]) - (headName === a[0]) || a[0].localeCompare(b[0]))
    .map(([name, oid]) => ({ name, head: name === headName, oid: String(oid).slice(0, 7) }));
}

async function listRemotes(dir) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { isRepo: false, error: '不是 Git 仓库', remotes: [] };
  try {
    const list = await git.listRemotes({ fs, dir: root });
    return { isRepo: true, remotes: list.map((r) => ({ name: r.remote, url: r.url, branches: remoteBranchesSync(root, r.remote) })) };
  } catch (e) {
    return { isRepo: true, error: String(e.message || e), remotes: [] };
  }
}

async function addRemote(dir, { name, url, previousUrl }) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  if (!name || !/^[A-Za-z0-9._-]+$/.test(name)) return { ok: false, error: '远程名不合法' };
  if (typeof url !== 'string' || !url.trim() || /[\x00-\x1f]/.test(url)) return { ok: false, error: '仓库地址无效' };
  if (previousUrl !== undefined && typeof previousUrl !== 'string') return { ok: false, error: '原仓库地址无效' };
  // 🔴 Windows 本地路径 / UNC 里的反斜杠必须先规范成正斜杠：git config 把 `\` 当转义符，
  //   原样写进 .git/config 会让**所有原生 git 命令**报 `bad config line N` —— status / push /
  //   merge / rebase / 冲突处理 / pre-commit 钩子全线失效，而且报错完全看不懂。
  //   实测原生 `git remote add` 就是这么规范化的（C:\a\b → C:/a/b），这里保持一致行为。
  //   ⚠ 只对"没有 scheme"的输入做（本地路径 / UNC / scp-like），http(s)、ssh、git+ssh 原样保留。
  if (!/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(url)) url = url.replace(/\\/g, '/');
  try {
    if (previousUrl === undefined) {
      await git.addRemote({ fs, dir: root, remote: name, url });
    } else {
      const configPath = 'remote.' + name + '.url';
      const current = await git.getConfig({ fs, dir: root, path: configPath });
      if (current !== previousUrl) return { ok: false, error: '仓库地址已变化，请重新打开远程设置' };
      await git.setConfig({ fs, dir: root, path: configPath, value: url });
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

async function checkRemote(dir, { name, auth } = {}) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  try {
    const remotes = await git.listRemotes({ fs, dir: root });
    const url = remotes.find(remote => remote.remote === name)?.url;
    if (!url || needNativeRemote(url)) return { ok: false, error: '此验证适用于 HTTP(S) 远程仓库' };
    const endpoint = new URL(url);
    const saved = auth?.[endpoint.host];
    const http = await httpFor(root, url);
    let authSource = endpoint.username || endpoint.password ? 'url' : 'anonymous';
    let headers;
    let onAuth;
    if (saved?.username) {
      // 用户刚保存凭证时，验证这一份。旧地址凭证或系统凭证成功会掩盖新凭证填错。
      endpoint.username = endpoint.password = '';
      headers = { Authorization: 'Basic ' + Buffer.from(saved.username + ':' + (saved.password || '')).toString('base64') };
      authSource = 'myide';
    } else {
      onAuth = onAuthOf(auth, url, root, source => { authSource = source; });
    }
    await git.listServerRefs({
      url: saved?.username ? endpoint.href : url, headers, forPush: true, protocolVersion: 1, onAuth, onAuthFailure: onAuth,
      http: { request: request => http.request({ ...request, fetchOptions: { timeout: 12000, maxRedirects: 0 } }) },
    });
    return { ok: true, authSource };
  } catch (error) {
    const message = String(error.message || error);
    if (/HTTP Error: 40[13]/i.test(message)) return { ok: false, error: '推送服务拒绝访问，请检查用户名、令牌和仓库写入权限。' };
    return { ok: false, error: message };
  }
}

function tcpProbe(hostname, port, timeoutMs = 4500) {
  return new Promise((resolve) => {
    const net = require('net');
    const started = Date.now();
    let settled = false;
    const sock = net.createConnection({ host: hostname, port });
    const done = (res) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch {}
      resolve({ ...res, ms: Date.now() - started });
    };
    sock.setTimeout(timeoutMs, () => done({ ok: false, error: '连接超时（' + Math.round(timeoutMs / 1000) + 's）' }));
    sock.on('connect', () => done({ ok: true }));
    sock.on('error', (err) => done({ ok: false, error: err.code || err.message || '连接失败' }));
  });
}

// 一键连接体检：分 4 步检查「仓库状态 → 网络/代理 → 身份与认证 → 推送握手」。
// probe=false 时只返回本地环境摘要（弹窗打开瞬时加载，不发网络包）。
async function diagnoseRemote(dir, { name, auth, probe = true } = {}) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  const branch = await currentBranch(root).catch(() => null);
  const remotes = await git.listRemotes({ fs, dir: root }).catch(() => []);
  const target = (name && remotes.find((r) => r.remote === name))
    || remotes.find((r) => r.remote === 'origin')
    || remotes[0]
    || null;
  const url = target?.url || '';
  const isHttp = /^https?:\/\//i.test(url);
  let endpoint = null;
  if (isHttp) { try { endpoint = new URL(url); } catch {} }
  const upstreamRemote = branch && branch !== '(无提交)'
    ? await git.getConfig({ fs, dir: root, path: 'branch.' + branch + '.remote' }).catch(() => null)
    : null;
  const upstreamMerge = branch && branch !== '(无提交)'
    ? await git.getConfig({ fs, dir: root, path: 'branch.' + branch + '.merge' }).catch(() => null)
    : null;
  const upstream = upstreamRemote && upstreamMerge
    ? upstreamRemote + '/' + String(upstreamMerge).replace(/^refs\/heads\//, '')
    : (target && branch && branch !== '(无提交)' ? target.remote + '/' + branch : null);
  const userCfg = await getUserConfig(root).catch(() => ({ name: '', email: '' }));
  const op = await nativeGit.opState(root).catch(() => ({ state: 'NORMAL' }));
  const lockPath = path.join(root, '.git', 'index.lock');
  let indexLock = { exists: false, ageMs: 0 };
  try {
    const st = fs.lstatSync(lockPath);
    if (st.isFile()) indexLock = { exists: true, ageMs: Math.max(0, Date.now() - st.mtimeMs) };
  } catch {}
  const proxy = isHttp ? await gitConfigProxy(root, url).catch(() => null) : null;
  const host = endpoint?.host || '';
  const hasEmbeddedCred = !!(endpoint && (endpoint.username || endpoint.password));
  const hasSavedAuth = !!(host && auth?.[host]?.username);
  const env = {
    branch: branch || '',
    upstream,
    remote: target?.remote || null,
    host,
    origin: endpoint ? endpoint.protocol + '//' + endpoint.host : '',
    isHttp,
    hasEmbeddedCred,
    hasSavedAuth,
    userName: userCfg.name || '',
    userEmail: userCfg.email || '',
    proxy: proxy || null,
    indexLock,
    opState: op?.state || 'NORMAL',
  };
  if (!probe) return { ok: true, env, steps: [] };

  const steps = [];
  // Step 1: 仓库状态与锁文件
  if (indexLock.exists) {
    const mins = Math.max(1, Math.round(indexLock.ageMs / 60000));
    steps.push({
      id: 'repo', state: 'err', code: 'INDEX_LOCK',
      title: '1. 发现残留锁文件 .git/index.lock',
      desc: `锁文件已存在约 ${mins} 分钟，会阻塞所有提交、拉取与切分支操作。若确认没有其他 Git 进程在运行，可一键清理。`,
    });
  } else if (env.opState !== 'NORMAL') {
    steps.push({
      id: 'repo', state: 'err', code: 'UNFINISHED',
      title: `1. 存在未完成的 ${env.opState} 操作`,
      desc: '上一次合并/变基尚未收尾，会阻塞拉取和切换分支。请先处理面板中的冲突或终止该操作。',
    });
  } else {
    steps.push({
      id: 'repo', state: 'ok', code: 'OK',
      title: '1. 仓库状态正常',
      desc: `无残留锁文件，当前分支 ${env.branch || '(无提交)'}，工作状态正常`,
    });
  }

  // Step 2: 网络与代理
  let netOk = true;
  if (!target) {
    netOk = false;
    steps.push({
      id: 'network', state: 'err', code: 'REMOTE_MISSING',
      title: '2. 尚未配置远程仓库',
      desc: '当前仓库没有远程连接，请先点击上方「添加仓库」。',
    });
  } else if (isHttp && endpoint) {
    const cleanHost = endpoint.hostname;
    const cleanPort = Number(endpoint.port) || (endpoint.protocol === 'https:' ? 443 : 80);
    if (proxy) {
      let pu = null;
      try { pu = new URL(proxy); } catch {}
      const pHost = pu?.hostname || '';
      const pPort = Number(pu?.port) || (pu?.protocol === 'https:' ? 443 : 80);
      const pr = pHost ? await tcpProbe(pHost, pPort, 4000) : { ok: false, error: '代理地址格式无效' };
      if (!pr.ok) {
        netOk = false;
        steps.push({
          id: 'network', state: 'err', code: 'PROXY_UNREACHABLE',
          title: '2. 代理配置不可达导致连不上远程',
          desc: `Git 生效代理为 ${proxy}，但连接失败（${pr.error}）。如果是内网/自建服务 ${host}，建议为该主机设为直连。`,
        });
      } else {
        steps.push({
          id: 'network', state: 'ok', code: 'OK',
          title: `2. 代理连通（${pr.ms} ms）`,
          desc: `当前通过代理 ${proxy} 访问 ${host}`,
        });
      }
    } else {
      const tr = await tcpProbe(cleanHost, cleanPort, 4500);
      if (!tr.ok) {
        netOk = false;
        steps.push({
          id: 'network', state: 'err', code: 'NETWORK_UNREACHABLE',
          title: `2. 无法连接 ${host}`,
          desc: `直连 ${cleanHost}:${cleanPort} 失败（${tr.error}）。请检查网络、VPN/内网连通性、端口或 Git 代理配置。`,
        });
      } else {
        steps.push({
          id: 'network', state: 'ok', code: 'OK',
          title: `2. 网络直连正常（${tr.ms} ms）`,
          desc: `直连 ${cleanHost}:${cleanPort} 成功，无代理拦截`,
        });
      }
    }
  } else {
    steps.push({
      id: 'network', state: 'ok', code: 'SSH_NATIVE',
      title: '2. 使用系统 Git / SSH 通道',
      desc: '非 HTTP(S) 远程将由本机 Git 负责网络与密钥连接',
    });
  }

  // Step 3: 提交身份与认证来源
  if (!env.userName || !env.userEmail) {
    steps.push({
      id: 'auth', state: 'warn', code: 'MISSING_USER',
      title: '3. 未配置 Git 提交者姓名或邮箱',
      desc: '提交代码时 Git 会要求 user.name 和 user.email。',
    });
  } else if (isHttp && hasEmbeddedCred && !hasSavedAuth) {
    steps.push({
      id: 'auth', state: 'warn', code: 'EMBEDDED_CRED',
      title: '3. 身份已配置（建议迁出 URL 内嵌凭证）',
      desc: `提交者 ${env.userName} <${env.userEmail}>；仓库地址里直接写了密码/令牌，改密码后容易引发 401 或与新凭证冲突。`,
    });
  } else {
    const src = !isHttp ? '系统 SSH / Git 凭证' : hasSavedAuth ? 'KiraKira 安全凭证' : '系统 Git 凭证或匿名';
    steps.push({
      id: 'auth', state: 'ok', code: 'OK',
      title: '3. 提交身份与凭证来源正常',
      desc: `提交者 ${env.userName} <${env.userEmail}> · 认证源：${src}`,
    });
  }

  // Step 4: 推送服务握手验证
  if (!target || !netOk) {
    steps.push({
      id: 'handshake', state: 'warn', code: 'SKIPPED',
      title: '4. 推送服务握手（已跳过）',
      desc: '请先修复前面的网络或远程配置问题后再验证。',
    });
  } else if (isHttp) {
    const ck = await checkRemote(root, { name: target.remote, auth });
    if (ck.ok) {
      const srcMap = { myide: 'KiraKira 安全凭证', url: '地址内嵌凭证', system: '系统 Git 凭证', legacy: '旧版凭证', anonymous: '匿名访问' };
      steps.push({
        id: 'handshake', state: 'ok', code: 'OK',
        title: '4. 推送服务握手通过',
        desc: `已连通 ${target.remote}（使用${srcMap[ck.authSource] || '默认认证'}），分支写权限以实际推送为准`,
      });
    } else {
      const isAuthErr = /40[13]|拒绝访问|认证|令牌|用户名|permission|auth/i.test(ck.error || '');
      steps.push({
        id: 'handshake', state: 'err', code: isAuthErr ? 'AUTH' : 'NETWORK',
        title: isAuthErr ? '4. 认证被拒绝（401 / 403）' : '4. 推送服务握手失败',
        desc: ck.error || '未能完成推送服务握手，请检查凭证、权限或网络代理。',
      });
    }
  } else {
    const N = require('./git-native');
    const lr = await N.run(['ls-remote', '--heads', target.remote], { cwd: root, timeout: 12000, env: { ...N.NO_EDIT, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } });
    if (lr.ok) {
      steps.push({ id: 'handshake', state: 'ok', code: 'OK', title: '4. 远程连接握手通过', desc: `已通过本机 Git 连通 ${target.remote}` });
    } else {
      const raw = String(lr.stderr || lr.error || '');
      const isAuthErr = /permission denied|publickey|authentication|40[13]/i.test(raw);
      steps.push({
        id: 'handshake', state: 'err', code: isAuthErr ? 'AUTH' : 'NETWORK',
        title: isAuthErr ? '4. SSH / 远程认证失败' : '4. 无法连通远程仓库',
        desc: raw.trim().split('\n')[0] || '请检查本机 SSH 密钥或网络连接',
      });
    }
  }

  return { ok: true, env, steps };
}

async function clearIndexLock(dir) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  const lockPath = path.join(root, '.git', 'index.lock');
  try {
    const st = fs.lstatSync(lockPath);
    if (!st.isFile()) return { ok: false, error: '目标不是常规锁文件，已拒绝删除' };
    fs.unlinkSync(lockPath);
    return { ok: true, removed: true };
  } catch (e) {
    if (e && e.code === 'ENOENT') return { ok: true, removed: false };
    return { ok: false, error: '清理锁文件失败：' + String(e.message || e) };
  }
}

async function setHostDirectProxy(dir, { url } = {}) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  let parsed;
  try { parsed = new URL(String(url || '').trim()); } catch { return { ok: false, error: '无效的 HTTP(S) 仓库地址' }; }
  if (!/^https?:$/i.test(parsed.protocol) || !parsed.host) return { ok: false, error: '仅支持为 HTTP(S) 主机配置直连' };
  const origin = parsed.protocol + '//' + parsed.host;
  try {
    await git.setConfig({ fs, dir: root, path: 'http.' + origin + '.proxy', value: '' });
    nativeGit.clearProxyCache?.(root);
    return { ok: true, origin };
  } catch (e) {
    return { ok: false, error: '写入直连配置失败：' + String(e.message || e) };
  }
}

async function removeRemote(dir, name) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  try {
    await git.deleteRemote({ fs, dir: root, remote: name });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

// fetch：只更新 refs/remotes，不动工作区
async function fetchRemote(dir, { auth } = {}) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  const pr = await primaryRemote(root);
  if (!pr?.url) return { ok: false, error: '未配置远程仓库' };
  // SSH 远程 isomorphic-git 不支持 → 走原生 git（fetch 幂等，允许重试一次抖动的失败）
  if (needNativeRemote(pr.url)) {
    const N = require('./git-native');
    const r = await N.runRetry(['fetch', '--prune', pr.name], { cwd: root, timeout: 120000, env: N.NO_EDIT });
    return r.ok ? { ok: true, fetchHead: true }
      : { ok: false, error: (r.stderr.trim() || r.error || 'fetch 失败') };
  }
  try {
    return await withRemoteUrlFix(root, pr, async () => {
      const onAuth = onAuthOf(auth, pr.url, root);
      const r = await git.fetch({
        fs, dir: root, http: await httpFor(root, pr.url), remote: pr.name,
        onAuth, onAuthFailure: onAuth, // 共用迭代器：401 后自动换下一个候选凭证
      });
      return { ok: true, fetchHead: r && r.fetchHead };
    });
  } catch (e) {
    return { ok: false, error: friendlyNetError(e, pr) };
  }
}

// pull：fetch + fast-forward 合并（分叉时明确报错，不静默产生合并提交）
// 拉取策略（M4 收尾）：ff=默认快进；ff-only=分叉就报错；merge=分叉时建合并提交；
// rebase=把本地提交重放上去。merge / rebase / ff-only 整条走**原生 git**
// （isomorphic 没有真合并；fetch 也用原生，这样 FETCH_HEAD 语义与命令行完全一致），
// 撞冲突交给 M4 的解决流程。
//
// 🔴 ff（默认策略）是 2026-09-30 修过的一条：**fetch 留 isomorphic，快进合并改走原生**。
//   原因（用户现场："我刚拉下代码怎么就显示有更改"）：isomorphic 的 `git.pull` 内部是
//   `_merge` → `_checkout` 两步，而它的快进分支**只写 ref、不碰工作区**
//   （见 node_modules/isomorphic-git/index.cjs 的 `_merge`：`writeRef` 后直接 return），
//   真正落盘靠紧随其后的 `_checkout`；可那个 checkout 不认 core.autocrlf（见 git-native.js
//   里 checkout 的注释），在本仓这种「LF 提交 + CRLF 工作区」的仓库上把每个 CRLF 文件都算成
//   "有本地改动" → 抛 CheckoutConflictError。于是 refs 前进了、工作区留在旧版本，两者的差集
//   被提交窗口显示成一屏从没动过的改动（实测 10 项：6 个 CRLF 文件 + 被删的文档 + 2 个 LF 文件）。
//   ⚠ 只把落盘那步交给原生：原生 git 先做行尾归一化再比对，**只在真有本地改动时拒绝**，
//     且拒绝发生在移动 ref 之前 —— 不会再有"指针走了、文件没走"的半吊子状态。
//   为什么 fetch 不一起交给原生：应用「远程仓库」弹窗里存的凭证是经 `auth` 传进来的，
//   只有 isomorphic 这条路认；原生 git 只认系统凭证助手（gh CLI），
//   用户若只在弹窗里填过 token，整条拉取就会拉不动。代理同理（后端已注入 CONNECT 隧道）。
async function pullRemote(dir, { auth, strategy, expectedTarget } = {}) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  const branch = await currentBranch(root);
  if (!branch || branch === '(无提交)') return { ok: false, error: '当前无分支' };
  const pr = await primaryRemote(root);
  if (!pr) return { ok: false, error: '未配置远程仓库' };
  const strat = ['ff', 'ff-only', 'merge', 'rebase'].includes(strategy) ? strategy : 'ff';
  const info = await nativeGit.info(false).catch(() => null);
  const host = hostOf(pr.url);
  const explicitAuth = auth && ((auth[host] && auth[host].username) || auth.username || (auth['*'] && auth['*'].username));
  const targetMismatch = target => expectedTarget && target !== expectedTarget
    ? { ok: false, code: 'PULL_TARGET_CHANGED', remote: pr.name, target, error: '当前拉取目标与推送目标不同。请检查分支的上游设置。' }
    : null;
  // 默认复用命令行的网络栈；现场同仓库CLI成功而JS隧道在TLS握手前断开。
  // 用户单独保存的令牌仍走原有认证链，不能因切换后端而丢失其凭证。
  if (info?.git?.available && !explicitAuth && !/^https?:\/\/[^/]*@/i.test(pr.url)) {
    let remote = pr.name, ref = 'refs/heads/' + branch;
    const configuredRemote = await git.getConfig({fs, dir:root, path:'branch.'+branch+'.remote'});
    const configuredRef = await git.getConfig({fs, dir:root, path:'branch.'+branch+'.merge'});
    if (configuredRemote && configuredRef) {
      remote = configuredRemote; ref = configuredRef;
    }
    const target = remote + '/' + ref.replace(/^refs\/heads\//, '');
    const mismatch = targetMismatch(target);
    if (mismatch) return mismatch;
    const env = {...nativeGit.NO_EDIT, GCM_INTERACTIVE:'never', GIT_TERMINAL_PROMPT:'0'};
    const fail = async (result, phase) => {
      const detail = String(result.stderr?.trim() || result.stdout?.trim() || result.error || 'Git未返回结果')
        .replace(/(https?:\/\/)[^\s/@]+(?::[^\s/@]*)?@/gi, '$1***@');
      let code='GIT_FAILED', error='拉取未完成，请查看详细信息后重试', proxy=null;
      if (/index\.lock|Another git process seems to be running/i.test(detail)) {code='INDEX_LOCK';error='仓库存在残留锁文件 .git/index.lock，阻塞了本次拉取。';}
      else if (/would be overwritten|local changes|Please commit.*stash/i.test(detail)) {code='LOCAL_CHANGES';error='本地修改挡住了更新。请先提交，或用「搁置改动」保留后再拉取；仅加入Git暂存区不能解决。';}
      else if (/not possible to fast-forward|not a fast-forward|diverg/i.test(detail)) {code='DIVERGED';error='本地与远程提交已分叉，双方都有新提交，不能直接更新。请在「拉取方式」中选择合并或变基。';}
      else if (/Authentication failed|could not read Username|could not read Password|401|403|Permission denied/i.test(detail)) {code='AUTH';error='远程登录失败。请打开「远程设置」检查账号或访问令牌。';}
      else if (/resolve host|connect|ECONNREFUSED|ECONNRESET|ETIMEDOUT|TLS|SSL|timed? out|timeout|network/i.test(detail)) {code='NETWORK';proxy=await gitConfigProxy(root, pr.url).catch(()=>null);error='无法连接远程仓库。请检查网络或Git代理，然后重试。';}
      else if (/MERGE_HEAD|unmerged|resolve your current index|rebase.*progress/i.test(detail)) {code='UNFINISHED';error='上一次合并或变基尚未完成，请先处理面板中的冲突。';}
      return {ok:false, strategy:strat, code, error, detail, target, phase, remote, ...(proxy ? { proxy } : {})};
    };
    const before = await nativeGit.run(['rev-parse','HEAD'], {cwd:root,env});
    // 明确只取当前分支的上游，不把抓取所有分支后的任意FETCH_HEAD当作更新目标。
    const fetched = await nativeGit.run(['fetch','--no-tags','--',remote,ref], {cwd:root,timeout:120000,env});
    if (!fetched.ok) return await fail(fetched,'fetch');
    const fetchedHead = await nativeGit.run(['rev-parse','--verify','FETCH_HEAD^{commit}'], {cwd:root,env});
    if (!fetchedHead.ok) return await fail(fetchedHead,'fetch');
    const head = fetchedHead.stdout.trim();
    if (!/^[a-f0-9]{40,64}$/i.test(head)) return {ok:false,error:'远程提交标识无效，未更新本地文件',target};
    if (strat==='ff' || strat==='ff-only') {
      const merged = await nativeGit.run(['merge','--ff-only',head], {cwd:root,timeout:30000,env});
      if (!merged.ok) return await fail(merged,'merge');
      return {ok:true,strategy:strat,target,oid:head,upToDate:before.ok&&before.stdout.trim()===head};
    }
    const merged = strat==='rebase' ? await nativeGit.rebase(root,head) : await nativeGit.merge(root,head);
    if (!merged.ok) return await fail({error:merged.error},strat);
    return {...merged,ok:true,strategy:strat,target};
  }
  const mismatch = targetMismatch(pr.name + '/' + branch);
  if (mismatch) return mismatch;
  // SSH 远程 isomorphic 完全不支持 → 不进这个分支，直接落到下面的原生 git 流程（语义等价）
  if (strat === 'ff' && !needNativeRemote(pr.url)) {
    try {
      return await withRemoteUrlFix(root, pr, async () => {
        const onAuth = onAuthOf(auth, pr.url, root);
        // ① fetch：isomorphic（凭证 / 代理兜底链在这条路上）。ref: branch 必须传 ——
        //    不传它会拉全部远程分支，fetchHead 可能落在别的分支上，下面的快进就并错分支了。
        const f = await git.fetch({
          fs, dir: root, http: await httpFor(root, pr.url), remote: pr.name, ref: branch,
          onAuth, onAuthFailure: onAuth,
        });
        const head = f && f.fetchHead;
        if (!head) return { ok: true, strategy: strat, fetchHead: true };
        // ② 快进合并：原生。取不到本机 git 时只能退回 isomorphic 的老路径（那条在本仓
        //    这类 autocrlf 仓库上会留下"refs 走了、工作区没走"的半吊子状态 —— 无本机 git 时无解）
        const info = await nativeGit.info(false).catch(() => null);
        if (!(info && info.git && info.git.available)) {
          return {ok:false,strategy:strat,error:'需要安装本机Git才能安全更新文件。请在设置中配置Git路径后重试；远程提交已下载，本地文件未改变。'};
        }
        const m = await nativeGit.merge(root, head, { ffOnly: true });
        if (!m.ok) {
          const why = String(m.error || '');
          const tgt = pr.name + '/' + branch;
          if (/index\.lock|Another git process seems to be running/i.test(why)) {
            return { ok: false, code: 'INDEX_LOCK', remote: pr.name, target: tgt, strategy: strat, error: '仓库存在残留锁文件 .git/index.lock，阻塞了本次拉取。', detail: why };
          }
          if (/not possible to fast-forward|not a fast-forward|diverg/i.test(why)) {
            return { ok: false, code: 'DIVERGED', remote: pr.name, target: tgt, strategy: strat, error: '本地与远程已分叉：请换「拉取并合并 / 拉取并变基」，或先处理本地更改', detail: why };
          }
          // 真有未提交改动时原生 git 会拒绝并**保持工作区与 refs 原样**（这正是要的行为）
          if (/would be overwritten|local changes|Please commit.*stash/i.test(why)) {
            return { ok: false, code: 'LOCAL_CHANGES', remote: pr.name, target: tgt, strategy: strat, error: '本地有未提交的改动，会被远程更新覆盖：先提交或暂存后再拉取', detail: why };
          }
          if (/MERGE_HEAD|unmerged|resolve your current index|rebase.*progress/i.test(why)) {
            return { ok: false, code: 'UNFINISHED', remote: pr.name, target: tgt, strategy: strat, error: '上一次合并或变基尚未完成，请先处理面板中的冲突。', detail: why };
          }
          return { ok: false, strategy: strat, remote: pr.name, target: tgt, error: why, detail: why };
        }
        return { ok: true, oid: head, strategy: strat };
      });
    } catch (e) {
      const msg = String(e.message || e);
      const tgt = pr.name + '/' + branch;
      if (/HTTP Error: 40[13]/i.test(msg)) return { ok: false, code: 'AUTH', remote: pr.name, target: tgt, error: friendlyNetError(e, pr), detail: msg };
      if (/fast-forward|Not a fast-forward|diverg/i.test(msg)) {
        return { ok: false, code: 'DIVERGED', remote: pr.name, target: tgt, error: '本地与远程已分叉：请换「拉取并合并 / 拉取并变基」，或先处理本地更改', detail: msg };
      }
      if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|TLS|SSL|timed? out|timeout|network|代理/i.test(msg)) {
        const proxy = await gitConfigProxy(root, pr.url).catch(() => null);
        return { ok: false, code: 'NETWORK', remote: pr.name, target: tgt, error: friendlyNetError(e, pr), detail: msg, ...(proxy ? { proxy } : {}) };
      }
      return { ok: false, remote: pr.name, target: tgt, error: msg, detail: msg };
    }
  }
  // ---- 以下策略走原生 git ----
  const N = require('./git-native');
  const f = await N.run(['fetch', '--prune', pr.name], { cwd: root, timeout: 120000, env: N.NO_EDIT });
  if (!f.ok) {
    const raw = String(f.stderr.trim() || f.error || '');
    const tgt = pr.name + '/' + branch;
    let code = 'GIT_FAILED';
    if (/index\.lock|Another git process/i.test(raw)) code = 'INDEX_LOCK';
    else if (/Authentication failed|could not read (?:username|password)|401|403|Permission denied/i.test(raw)) code = 'AUTH';
    else if (/resolve host|connect|TLS|SSL|timed? out|timeout|network/i.test(raw)) code = 'NETWORK';
    const proxy = code === 'NETWORK' ? await gitConfigProxy(root, pr.url).catch(() => null) : null;
    return { ok: false, code, remote: pr.name, target: tgt, error: '拉取失败：' + raw, detail: raw, ...(proxy ? { proxy } : {}) };
  }
  // ⚠ ff 与 ff-only 都是"只快进"：以前 ff 只在 isomorphic 分支成立，落到原生后会被当成 merge
  //   （分叉时静默建合并提交）——本地路径远程现在也走原生，这里必须补上，否则语义不一致。
  if (strat === 'ff-only' || strat === 'ff') {
    const m = await N.run(['merge', '--ff-only', 'FETCH_HEAD'], { cwd: root, timeout: 30000, env: N.NO_EDIT });
    if (m.ok) return { ok: true, strategy: strat };
    const why = m.stderr.trim() || m.stdout.trim() || m.error;
    const tgt = pr.name + '/' + branch;
    const isLocal = /would be overwritten|local changes|Please commit.*stash/i.test(why);
    const isLock = /index\.lock|Another git process/i.test(why);
    return {
      ok: false, strategy: strat, remote: pr.name, target: tgt,
      code: isLock ? 'INDEX_LOCK' : isLocal ? 'LOCAL_CHANGES' : 'DIVERGED',
      error: isLock ? '仓库存在残留锁文件 .git/index.lock，阻塞了本次拉取。'
        : isLocal ? '本地修改挡住了更新。请先提交，或用「搁置改动」保留后再拉取。'
        : strat === 'ff-only' ? '不是快进（本地与远程已分叉）：' + why
        : '本地与远程已分叉：请换「拉取并合并 / 拉取并变基」，或先处理本地更改',
      detail: why,
    };
  }
  const r = strat === 'rebase' ? await N.rebase(root, 'FETCH_HEAD') : await N.merge(root, 'FETCH_HEAD');
  if (!r.ok) return { ok: false, error: r.error, strategy: strat, state: r.state };
  if (r.conflict) return { ok: true, strategy: strat, conflict: true, state: r.state };
  return { ok: true, strategy: strat, out: r.out };
}

// push：当前分支 → 上游分支（未配上游时回退主远程同名分支）
async function pushRemote(dir, { auth, remote, force } = {}) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  const branch = await currentBranch(root);
  if (!branch || branch === '(无提交)') return { ok: false, error: '当前无可推送的提交' };
  const upstreamRemote = await git.getConfig({ fs, dir: root, path: 'branch.' + branch + '.remote' }).catch(() => null);
  const upstreamMerge = await git.getConfig({ fs, dir: root, path: 'branch.' + branch + '.merge' }).catch(() => null);
  let pr = null;
  const targetRemote = remote || (upstreamRemote && upstreamRemote !== '.' ? upstreamRemote : null);
  if (targetRemote) {
    const list = await git.listRemotes({ fs, dir: root }).catch(() => []);
    const hit = list.find((r) => r.remote === targetRemote);
    if (hit) pr = { name: hit.remote, url: hit.url };
    else if (remote) return { ok: false, code: 'REMOTE_MISSING', remote, error: '未配置远程仓库「' + remote + '」，请检查推送目标。' };
  }
  if (!pr) pr = await primaryRemote(root);
  if (!pr?.url) return { ok: false, code: 'REMOTE_MISSING', error: '未配置远程仓库' };
  const ref = 'refs/heads/' + branch;
  const useUpstreamMerge = (!remote || remote === upstreamRemote) && typeof upstreamMerge === 'string' && upstreamMerge.startsWith('refs/heads/');
  const remoteRef = useUpstreamMerge ? upstreamMerge : ref;
  const remoteBranch = remoteRef.slice('refs/heads/'.length);
  const success = { ok: true, remote: pr.name, branch: remoteBranch, force: !!force };
  const configuredPushUrl = await git.getConfig({ fs, dir: root, path: 'remote.' + pr.name + '.pushurl' });
  const pushUrl = configuredPushUrl || pr.url;
  const host = hostOf(pushUrl);
  const hasAppCredential = !!(auth?.[host]?.username || auth?.username || auth?.['*']?.username);
  const nativeOnly = needNativeRemote(pushUrl);
  async function fail(raw, phase, timedOut = false) {
    const detail = String(raw || 'Git 未返回推送结果').replace(/(https?:\/\/)[^\s/@]+@/gi, '$1***@');
    let code = 'PUSH_FAILED', error = detail, proxy = null;
    if (/index\.lock|Another git process seems to be running/i.test(detail)) {
      code = 'INDEX_LOCK'; error = '仓库存在残留锁文件 .git/index.lock，阻塞了本次推送。';
    } else if (timedOut || /timed? out|timeout|too slow/i.test(detail)) {
      code = 'PUSH_TIMEOUT';
      proxy = await gitConfigProxy(root, pushUrl).catch(() => null);
      error = phase === 'connect' ? '连接推送服务超时。请检查网络或代理后重试。' :
        '推送等待超时，远端是否已收到提交尚未确认。可重试普通推送。';
    } else if (/fetch first|\bbehind\b|non[- ]fast[- ]forward|not[- ]fast[- ]forward/i.test(detail)) {
      code = 'PUSH_BEHIND'; error = '远程有新提交，请先拉取再推送。';
    } else if (/pre-receive hook declined|protected branch/i.test(detail)) {
      code = 'PUSH_REJECTED'; error = '服务端拒绝推送 ' + remoteBranch + '，请检查分支保护或提交规则。';
    } else if (/authentication failed|could not read (?:username|password)|permission denied|(?:HTTP Error:|returned error:)\s*40[13]/i.test(detail)) {
      code = 'AUTH'; error = friendlyNetError({message: detail}, {url: pushUrl});
    } else if (/resolve host|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|Failed to connect|Could not connect|TLS|SSL|network|代理/i.test(detail)) {
      code = 'NETWORK';
      proxy = await gitConfigProxy(root, pushUrl).catch(() => null);
      error = '无法连接推送服务，请检查网络或 Git 代理配置。';
    }
    return { ok: false, code, error, detail, remote: pr.name, branch: remoteBranch, ...(proxy ? { proxy } : {}) };
  }
  const native = nativeOnly || (!hasAppCredential && (await nativeGit.info(false).catch(() => null))?.git?.available);
  if (native) {
    // 系统凭证走与命令行相同的打包、上传、代理和凭证助手。
    const args = [
      '-c', 'http.lowSpeedLimit=1', '-c', 'http.lowSpeedTime=120',
      'push', '--no-mirror', '--no-follow-tags', '--recurse-submodules=no', ...(force ? ['--force'] : []), '--', pr.name, ref + ':' + remoteRef,
    ];
    const env = { ...nativeGit.NO_EDIT, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
    const r = await nativeGit.run(args, { cwd: root, timeout: 600000, env });
    return r.ok ? success : await fail(r.stderr.trim() || r.error, 'push', r.timedOut);
  }
  let phase = 'connect';
  async function pushWithAppClient(url) {
    const onAuth = onAuthOf(auth, url, root);
    const client = await httpFor(root, url);
    await git.push({
      fs, dir: root, remote: pr.name, ref, remoteRef, url,
      http: { request: request => {
        phase = request.method === 'POST' ? 'upload' : 'connect';
        const timeout = phase === 'upload' ? 120000 : 20000;
        return client.request({ ...request, fetchOptions: { ...request.fetchOptions, timeout } });
      } },
      force: !!force, onAuth, onAuthFailure: onAuth,
    });
    return success;
  }
  try {
    return configuredPushUrl ? await pushWithAppClient(pushUrl) : await withRemoteUrlFix(root, pr, pushWithAppClient);
  } catch (e) {
    return await fail(e.message || e, phase);
  }
}

// 主远程：优先 origin，否则第一个远程（避免远程名非 origin 时全链路失效）
// config 无远程时回退扫描 refs/remotes/*（手工跟踪 ref 也能算 ahead/behind；url 置 null）
async function primaryRemote(root) {
  const remotes = await git.listRemotes({ fs, dir: root }).catch(() => []);
  if (remotes.length) {
    const origin = remotes.find((r) => r.remote === 'origin');
    const r = origin || remotes[0];
    return { name: r.remote, url: r.url };
  }
  try {
    const dir = path.join(root, '.git', 'refs', 'remotes');
    if (!fs.existsSync(dir)) return null;
    const names = fs.readdirSync(dir).filter((n) => {
      try {
        return fs.statSync(path.join(dir, n)).isDirectory() && fs.readdirSync(path.join(dir, n)).length > 0;
      } catch { return false; }
    }).sort();
    if (!names.length) return null;
    const name = names.includes('origin') ? 'origin' : names[0];
    return { name, url: null };
  } catch { return null; }
}

// 远端某个分支的真实 oid —— ⚠ **不能只信 refs/remotes**。
// 🔴 本机 git.exe 写不进 `refs/remotes/**`（4 段路径 rc=0 但文件不落地）→ `git fetch` 明明成功输出
//    `* [new branch] main -> origin/main`，`refs/remotes/origin/main` 却不存在。后果是 ahead/behind
//    恒为 null、push 预览把已推送的提交也算进去（还误标"首次推送"）、set-upstream 被拒。
//    三级兜底：① 标准 remote-tracking 引用（正常机器上都走这条）
//             ② .git/FETCH_HEAD（fetch 的产物，2 段路径 → 本机也落得下来，形如
//                "<oid>\t\tbranch 'main' of <url>"）
//             ③ git ls-remote（最后手段，要走网络，只读不改工作区）
async function remoteOid(root, remote, branch, remoteUrl, localOnly = false) {
  if (!remote || !branch) return null;
  try {
    const oid = await git.resolveRef({ fs, dir: root, ref: 'refs/remotes/' + remote + '/' + branch });
    if (oid) return String(oid);
  } catch {}
  try {
    const txt = fs.readFileSync(path.join(root, '.git', 'FETCH_HEAD'), 'utf8');
    const want = new RegExp("branch\\s+'" + branch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "'\\s+of\\s");
    const urlKey = remoteUrl ? String(remoteUrl).replace(/\\/g, '/') : '';
    for (const line of txt.split('\n')) {
      const m = line.match(/^([0-9a-f]{40})\s+(.*)$/);
      if (!m || !want.test(m[2])) continue;
      if (urlKey && m[2].indexOf(urlKey) < 0) continue;  // 多远程时按 url 区分
      return m[1];
    }
  } catch {}
  if(localOnly)return null;
  try {
    const N = require('./git-native');
    const r = await N.run(['ls-remote', remote, 'refs/heads/' + branch], { cwd: root, timeout: 15000, env: N.NO_EDIT });
    const m = r.ok && String(r.stdout).match(/^([0-9a-f]{40})/);
    if (m) return m[1];
  } catch {}
  return null;
}

// ahead/behind：本地分支 vs 远程跟踪分支
// opts.fetch=true 时先静默 fetch（更新 refs/remotes 后再算，反映远程真实状态；失败回退本地 refs）
const aheadCountCache = new Map();
async function aheadBehind(dir, opts = {}) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return {};
  const branch = await currentBranch(root);
  if (!branch || branch === '(无提交)') return { branch };
  const pr = await primaryRemote(root);
  if (!pr) return { branch, remote: null, remoteUrl: null, ahead: null, behind: null };
  let fetched = false;
  if (opts.fetch && pr.url) { // 无 url（纯本地 ref 回退场景）不联网
    try {
      // 公开仓库不触发 401 不会调 onAuth；私有仓库按候选迭代取凭证（host 匹配 > URL 内嵌 > 系统凭证 > '*' 兜底）
      const onAuth = onAuthOf(opts.auth, pr.url, root);
      await git.fetch({ fs, dir: root, http: await httpFor(root, pr.url), remote: pr.name, onAuth, onAuthFailure: onAuth });
      fetched = true;
    } catch {} // 网络不通/需认证：静默回退本地 refs（显示旧值总比报错好）
  }
  // ⚠ 走 remoteOid 的三级兜底（refs/remotes → FETCH_HEAD → ls-remote）：本机 git 写不进
  //   refs/remotes 时，只 resolveRef 会恒为 null → 面板上的 ↑/↓ 永远不显示。
  const upstream = await remoteOid(root, pr.name, branch, pr.url, !!opts.localOnly);
  const head = await git.resolveRef({ fs, dir: root, ref: 'HEAD' }).catch(() => null);
  const countKey=root+'\0'+head+'\0'+upstream;
  if(opts.localOnly&&head&&upstream&&aheadCountCache.has(countKey))return {branch,remote:pr.name,remoteUrl:pr.url,fetched,...aheadCountCache.get(countKey)};
  let ahead = null, behind = null, countVerified = false;
  if (upstream && head) {
    // ⚠ 必须先找 merge-base 再各自计数：直接 `countNotReached(upstream, head)` 在**本地领先**时
    //   （远端是本地的祖先，沿父链永远到不了 head）会把整段历史都数成 behind —— 实测本地多提交
    //   一个后报 ahead=1 behind=1。分叉时同理，两边都只数"自己独有"的那段才是对的。
    let base = null;
    try {
      const bs = await git.findMergeBase({ fs, dir: root, oids: [String(head), String(upstream)] });
      base = (bs && bs[0]) || null;
    } catch {}
    countVerified = !!base;
    const stop = base || '0000000000000000000000000000000000000000';   // 无共同祖先 = 整段都算
    ahead = await countNotReached(root, head, stop);
    behind = await countNotReached(root, upstream, stop);
  }
  // 引用没变时计数也不会变，不必因每次文件保存再次遍历提交历史。
  if(opts.localOnly&&head&&upstream&&countVerified){aheadCountCache.set(countKey,{ahead,behind});while(aheadCountCache.size>32)aheadCountCache.delete(aheadCountCache.keys().next().value);}
  return { branch, remote: pr.name, remoteUrl: pr.url, fetched, ahead, behind };
}

// Push 预览：列出本地领先远程跟踪分支的待推送提交（HEAD → refs/remotes/<remote>/<branch>，纯本地 refs，无网络）
async function listPushCommits(dir, remote) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  const branch = await currentBranch(root);
  if (!branch || branch === '(无提交)') return { ok: false, error: '当前无可推送的提交' };
  const head = await git.resolveRef({ fs, dir: root, ref: 'HEAD' }).catch(() => null);
  if (!head) return { ok: false, error: '当前无可推送的提交' };
  const configured = remote ? (await git.listRemotes({ fs, dir: root })).find(item => item.remote === remote) : null;
  const pr = remote ? { name: remote, url: configured?.url } : await primaryRemote(root);
  if (!pr || remote && !pr.url) return { ok: false, code: 'REMOTE_MISSING', error: '未配置推送目标，请检查远程仓库地址。' };
  // ⚠ 同上走三级兜底：拿不到远端 oid 时会把**已推送过**的提交也列成待推送（还标 first:true），
  //   本机 refs/remotes 不落地就是这种情况。
  const upstream = await remoteOid(root, pr.name, branch, pr.url);
  // 无上游：全部分支历史都是待推送（首次 push 场景），上限保护 500
  const stop = upstream || '0000000000000000000000000000000000000000';
  const seen = new Set([stop]);
  const queue = [head];
  const commits = [];
  while (queue.length && commits.length < 500) {
    const oid = queue.shift();
    if (seen.has(oid)) continue;
    seen.add(oid);
    try {
      const c = await git.readCommit({ fs, dir: root, oid });
      commits.push({
        oid, short: oid.slice(0, 7),
        message: (c.commit.message || '').split('\n')[0],
        author: c.commit.author.name,
        timestamp: c.commit.author.timestamp * 1000,
      });
      for (const p of (c.commit.parent || [])) queue.push(p);
    } catch { break; }
  }
  if (!upstream && !commits.length) return { ok: false, error: '当前无可推送的提交' };
  // 时间正序展示（旧→新，推送顺序）
  commits.reverse();
  return { ok: true, branch, remote: pr.name, remoteUrl: pr.url, configured: !!pr.url, first: !upstream, count: commits.length, commits };
}

// 从 from 出发沿父链 BFS、不越过 stop，统计未到达 stop 的提交数（上限保护）
async function countNotReached(root, fromOid, stopOid) {
  const seen = new Set([stopOid]);
  const queue = [fromOid];
  let n = 0;
  while (queue.length && n < 5000) {
    const oid = queue.shift();
    if (seen.has(oid)) continue;
    seen.add(oid);
    n++;
    try {
      const c = await git.readCommit({ fs, dir: root, oid });
      for (const p of (c.commit.parent || [])) queue.push(p);
    } catch { break; }
  }
  return n;
}

// ---------- 标签 ----------
async function listTags(dir) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { isRepo: false, error: '不是 Git 仓库', tags: [] };
  try {
    // ⚡ 原生快路径：单条 `for-each-ref` 替代 N 次串行 `readCommit`
    const N = await nativeAvailable();
    if (N) {
      const r = await N.run(
        ['for-each-ref', '--sort=-creatordate', '--format=%(refname:short)%00%(objectname)%00%(*objectname)%00%(subject)%00%(creatordate:unix)%0a', 'refs/tags'],
        { cwd: root, timeout: 15000, env: N.NO_EDIT }
      );
      if (r.ok) {
        const tags = [];
        for (const line of String(r.stdout || '').split('\n')) {
          if (!line) continue;
          const [name, objOid, derefOid, subject, ts] = line.split('\0');
          if (!name) continue;
          const oid = (derefOid || objOid || '').trim();
          tags.push({
            name,
            oid,
            short: oid.slice(0, 7),
            message: subject || '',
            timestamp: (Number(ts) || 0) * 1000,
          });
        }
        tags.sort((a, b) => b.timestamp - a.timestamp);
        return { isRepo: true, tags };
      }
    }
    const names = await git.listTags({ fs, dir: root });
    const tags = [];
    for (const name of names) {
      try {
        const oid = await git.resolveRef({ fs, dir: root, ref: name });
        const c = await git.readCommit({ fs, dir: root, oid });
        tags.push({
          name, oid,
          short: oid.slice(0, 7),
          message: (c.commit.message || '').split('\n')[0],
          timestamp: c.commit.author.timestamp * 1000,
        });
      } catch {}
    }
    tags.sort((a, b) => b.timestamp - a.timestamp);
    return { isRepo: true, tags };
  } catch (e) {
    return { isRepo: true, error: String(e.message || e), tags: [] };
  }
}

async function createTag(dir, { name, message, oid }) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  if (!name || !/^[A-Za-z0-9._/-]+$/.test(name)) return { ok: false, error: '标签名不合法' };
  try {
    // oid 省略 → 指向当前 HEAD；有 message → 附注标签，否则轻量标签
    await git.tag({ fs, dir: root, ref: name, message: message || undefined, object: oid || undefined });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

// ---------- 还原提交（git revert：生成反向新提交）----------
async function revertCommit(dir, oid) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  try {
    const c = await git.readCommit({ fs, dir: root, oid });
    const parents = c.commit.parent || [];
    if (parents.length > 1) return { ok: false, error: '合并提交暂不支持还原' };
    const parent = parents[0] || null;
    const [oldTree, newTree] = [await treeFiles(root, parent), await treeFiles(root, oid)];
    const files = new Set([...Object.keys(oldTree), ...Object.keys(newTree)]);
    const changed = [];
    for (const f of files) {
      if (!(f in oldTree)) changed.push({ file: f, status: 'deleted' });   // 提交里新增 → 还原=删除
      else if (!(f in newTree)) changed.push({ file: f, status: 'added' });// 提交里删除 → 还原=恢复
      else if (oldTree[f] !== newTree[f]) changed.push({ file: f, status: 'modified' });
    }
    // 涉及文件必须工作区干净（git revert 同样要求）
    const st = await status(dir);requireCompleteStatus(st);
    if (st.changed && st.changed.length) {
      const conflict = st.changed.filter((x) => changed.some((y) => posix(y.file) === posix(x.file)));
      if (conflict.length) return { ok: false, error: '以下文件有未提交的本地修改，请先提交或回滚：\n' + conflict.map((x) => x.file).join('\n') };
    }
    // 生成反向补丁：写回父版本内容 / 删除新增文件
    for (const ch of changed) {
      const rel = posix(ch.file);
      const abs = path.join(root, ch.file);
      if (ch.status === 'deleted') {
        fs.rmSync(abs, { force: true });
        await git.remove({ fs, dir: root, filepath: rel });
      } else {
        const { blob } = await git.readBlob({ fs, dir: root, oid: parent, filepath: rel });
        fs.writeFileSync(abs, Buffer.from(blob));
        await stageFile(root, rel);
      }
    }
    const msg = `Revert "${(c.commit.message || '').split('\n')[0]}"\n\nThis reverts commit ${oid}.`;
    const newOid = await git.commit({ fs, dir: root, message: msg, author: await getAuthor(root) });
    return { ok: true, oid: newOid, files: changed.length };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

// ---------- Cherry-pick（摘取提交：将该提交的变更重放到当前 HEAD 并建新提交） ----------
// isomorphic-git 无内置 cherry-pick → 手工重放：读取 提交 vs 其父 的差异，
// 把「提交版本」内容写进工作区（revert 的镜像：revert 写回父版本）。
async function cherryPick(dir, oid) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  try {
    const c = await git.readCommit({ fs, dir: root, oid });
    const parents = c.commit.parent || [];
    if (parents.length > 1) return { ok: false, error: '合并提交暂不支持摘取' };
    const parent = parents[0] || null;
    const [oldTree, newTree] = [await treeFiles(root, parent), await treeFiles(root, oid)];
    const files = new Set([...Object.keys(oldTree), ...Object.keys(newTree)]);
    const changed = [];
    for (const f of files) {
      if (!(f in oldTree)) changed.push({ file: f, status: 'added' });     // 提交里新增 → 摘取=写入
      else if (!(f in newTree)) changed.push({ file: f, status: 'deleted' }); // 提交里删除 → 摘取=删除
      else if (oldTree[f] !== newTree[f]) changed.push({ file: f, status: 'modified' });
    }
    if (!changed.length) return { ok: false, error: '该提交没有变更可摘取' };
    // 涉及文件必须工作区干净（避免摘取内容与本地改动混淆丢失）
    const st = await status(dir);requireCompleteStatus(st);
    if (st.changed && st.changed.length) {
      const conflict = st.changed.filter((x) => changed.some((y) => posix(y.file) === posix(x.file)));
      if (conflict.length) return { ok: false, error: '以下文件有未提交的本地修改，请先提交或回滚：\n' + conflict.map((x) => x.file).join('\n') };
    }
    for (const ch of changed) {
      const rel = posix(ch.file);
      const abs = path.join(root, ch.file);
      if (ch.status === 'deleted') {
        fs.rmSync(abs, { force: true });
        await git.remove({ fs, dir: root, filepath: rel });
      } else {
        const { blob } = await git.readBlob({ fs, dir: root, oid, filepath: rel });
        fs.writeFileSync(abs, Buffer.from(blob));
        await stageFile(root, rel);
      }
    }
    const msg = (c.commit.message || '').trim();
    const newOid = await git.commit({ fs, dir: root, message: msg + '\n\n(cherry picked from commit ' + oid + ')', author: await getAuthor(root) });
    return { ok: true, oid: newOid, files: changed.length, message: msg };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

// ---------- Shelve 搁置（PyCharm 式：未提交改动快照存 .git/myide-shelves/，不依赖 git stash） ----------
// 快照式：搁置 = 保存工作区内容（base64，二进制安全）+ 回滚到 HEAD；恢复 = 写回快照。
// 比 patch 式简单且无三方合并冲突问题；恢复时若目标文件有未提交改动则拒绝（force 可覆盖）。
const SHELVES_DIR = 'myide-shelves';

function shelveFile(root, id) {
  return path.join(root, '.git', SHELVES_DIR, id + '.json');
}

async function shelveCreate(dir, { name, files } = {}) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  try {
    const st = await status(dir);requireCompleteStatus(st);
    let targets = st.changed;
    if (files && files.length) {
      const set = new Set(files.map((f) => posix(f)));
      targets = st.changed.filter((c) => set.has(posix(c.file)));
    }
    if (!targets.length) return { ok: false, error: '没有可搁置的更改' };
    // 快照工作区状态
    const items = [];
    for (const t of targets) {
      const rel = posix(t.file);
      const isDeleted = t.status === 'deleted' || t.status === '*deleted';
      if (isDeleted) {
        items.push({ path: rel, status: 'deleted', content: null });
      } else {
        const buf = fs.readFileSync(path.join(root, native(rel)));
        items.push({ path: rel, status: t.status.startsWith('*') ? t.status.slice(1) : t.status, content: buf.toString('base64') });
      }
    }
    const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    const meta = {
      id, name: (name || '').trim() || '搁置 ' + items.length + ' 个文件',
      createdAt: Date.now(),
      branch: st.branch || '',
      files: items,
    };
    fs.mkdirSync(path.join(root, '.git', SHELVES_DIR), { recursive: true });
    fs.writeFileSync(shelveFile(root, id), JSON.stringify(meta));
    // 回滚这些文件（工作区+暂存区恢复 HEAD）
    // 注意：HEAD 有的文件 discard 后必须 git.add 同步 index，否则 statusMatrix 是 [1,1,0] 会误报 modified
    for (const it of items) {
      const inHead = await blobAt(root, 'HEAD', it.path) !== null;
      if (inHead) {
        const r = await discard(dir, it.path);
        if (!r.ok) return { ok: false, error: '已搁置但部分文件回滚失败：' + it.path };
        await stageFile(root, posix(it.path));
      } else {
        // HEAD 没有（新增/未跟踪）：清 index + 删文件
        try { await git.remove({ fs, dir: root, filepath: it.path }); } catch {}
        fs.rmSync(path.join(root, native(it.path)), { force: true });
      }
    }
    return { ok: true, id, files: items.length };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

async function shelveList(dir) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库', shelves: [] };
  try {
    const dirPath = path.join(root, '.git', SHELVES_DIR);
    if (!fs.existsSync(dirPath)) return { ok: true, shelves: [] };
    const shelves = [];
    for (const f of fs.readdirSync(dirPath)) {
      if (!f.endsWith('.json')) continue;
      try {
        const m = JSON.parse(fs.readFileSync(path.join(dirPath, f), 'utf8'));
        shelves.push({
          id: m.id, name: m.name, createdAt: m.createdAt, branch: m.branch,
          files: (m.files || []).map((x) => ({ path: x.path, status: x.status })),
        });
      } catch {}
    }
    shelves.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return { ok: true, shelves };
  } catch (e) {
    return { ok: false, error: String(e.message || e), shelves: [] };
  }
}

async function shelveApply(dir, id, { force } = {}) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  try {
    const file = shelveFile(root, id);
    if (!fs.existsSync(file)) return { ok: false, error: '搁置不存在或已被删除' };
    const m = JSON.parse(fs.readFileSync(file, 'utf8'));
    const items = m.files || [];
    if (!items.length) return { ok: false, error: '该搁置没有文件' };
    const st = await status(dir,{force:true});requireCompleteStatus(st);
    // 目标文件当前有未提交改动 → 拒绝（force 覆盖）
    if (!force) {
      const dirty = new Set(st.changed.map((c) => posix(c.file)));
      const conflict = items.filter((x) => dirty.has(x.path)).map((x) => x.path);
      if (conflict.length) {
        return { ok: false, conflict: true, error: '以下文件有未提交的修改，恢复搁置会覆盖它们：\n' + conflict.join('\n') + '\n（可选择强制覆盖继续）' };
      }
    }
    for (const it of items) {
      const abs = path.join(root, native(it.path));
      if (it.content == null) {
        // 快照时文件被删除 → 恢复删除动作
        fs.rmSync(abs, { force: true });
      } else {
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, Buffer.from(it.content, 'base64'));
      }
    }
    return { ok: true, files: items.length };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

async function shelveDelete(dir, id) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { ok: false, error: '不是 Git 仓库' };
  try {
    const file = shelveFile(root, id);
    if (!fs.existsSync(file)) return { ok: false, error: '搁置不存在' };
    fs.rmSync(file, { force: true });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

// ---------- 文件历史（log --follow 简化版：改动的提交，不含重命名追踪）----------
/**
 * 文件历史：只列出改动过这些文件的提交。
 *
 * file 可以是单个路径或路径数组（2026-10-30 文件树多选「显示历史」）。
 * 数组语义是**并集**：任一文件在这个提交里有变化就算 —— 用户选一组文件，
 * 想知道的是「这组东西是什么时候被改动的」，不是「同时改了全部这些文件」。
 */
async function logFile(dir, file, limit = 500) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { isRepo: false, error: '不是 Git 仓库', commits: [] };
  const inputs = (Array.isArray(file) ? file : [file])
    .map((f) => {
      let v = String(f).replace(/\\/g, '/');
      // 绝对路径要相对化（文件树传的是绝对路径，git 要的是仓库相对路径）。
      // 注意先比对 root 再剥前导斜杠 —— 顺序反了会把盘符路径变成相对路径。
      const base = String(root).replace(/\\/g, '/').replace(/\/+$/, '');
      if (v.toLowerCase().startsWith(base.toLowerCase() + '/')) v = v.slice(base.length + 1);
      return posix(v.replace(/^[\\/]+/, ''));
    })
    .filter(Boolean);
  if (!inputs.length) return { isRepo: true, root, file: '', commits: [] };
  const rel = inputs[0];
  try {
    // ⚡ 原生快路径：单条 `git log -- <paths>` 替代 500×K 次串行 `readBlob`
    const N = await nativeAvailable();
    if (N) {
      const r = await N.run(
        ['--literal-pathspecs', 'log', '-n', String(limit), '--format=%H%x1f%P%x1f%at%x1f%an%x1f%ae%x1f%B%x1e', '--', ...inputs],
        { cwd: root, timeout: 30000, env: N.NO_EDIT }
      );
      if (r.ok) {
        const commits = parseNativeLogRecords(r.stdout).map((c) => ({
          oid: c.oid, short: c.short, message: c.message,
          author: c.author, email: c.email, timestamp: c.timestamp, parents: c.parents,
        }));
        return { isRepo: true, root, file: native(rel), files: inputs.map(native), commits };
      }
      if (/does not have any commits yet|unknown revision|bad default revision/i.test(r.stderr || '')) {
        return { isRepo: true, commits: [], unborn: true, file: native(rel) };
      }
    }
    const entries = await git.log({ fs, dir: root, depth: limit });
    const oidCache = new Map(); // commitOid -> blobOid|null（按文件区分）
    const blobOidAt = async (commitOid, path) => {
      const key = commitOid + '\0' + path;
      if (oidCache.has(key)) return oidCache.get(key);
      let v = null;
      try { const r = await git.readBlob({ fs, dir: root, oid: commitOid, filepath: path }); v = r.oid; } catch {}
      oidCache.set(key, v);
      return v;
    };
    // 任一文件在该提交里的 blob 与父提交不同 → 计入（并集）
    // ⚠ 两个 null 要分清：
    //   · 当前提交没有这个文件、父提交也没有 → 不是改动（否则「查一个不存在的文件的历史」
    //     会把整个仓库的提交全返回回来，因为 null !== '\0' 恒真）
    //   · 当前没有、父有 → 这是**删除**，必须计入
    //   · 当前有、父没有 → 新增，计入
    const changedAt = async (e, path) => {
      const cOid = await blobOidAt(e.oid, path);
      const hasParent = e.commit.parent && e.commit.parent[0];
      const pOid = hasParent ? await blobOidAt(e.commit.parent[0], path) : null;
      if (cOid === null && pOid === null) return false;
      return cOid !== pOid;
    };
    const commits = [];
    for (const e of entries) {
      let changed = false;
      for (const path of inputs) {
        if (await changedAt(e, path)) { changed = true; break; }
      }
      if (changed) {
        commits.push({
          oid: e.oid, short: e.oid.slice(0, 7),
          message: (e.commit.message || '').split('\n')[0],
          author: e.commit.author.name, email: e.commit.author.email,
          timestamp: e.commit.author.timestamp * 1000, parents: e.commit.parent,
        });
      }
    }
    return { isRepo: true, root, file: native(rel), files: inputs.map(native), commits };
  } catch (e) {
    if (String(e.message || e).includes('HEAD')) return { isRepo: true, commits: [], unborn: true, file: native(rel) };
    return { isRepo: true, error: String(e.message || e), commits: [], file: native(rel) };
  }
}

// ---------- Blame（谁在哪个提交改的这行）----------
// 算法：正向重放——从最早引入文件的提交开始，逐提交应用 diff，
// 新增行记为该提交、上下文行携带旧归因；最后叠加未提交的工作区改动（归因 = 未提交）
async function blame(dir, file) {
  const { yes, root } = await isRepo(dir);
  if (!yes) return { error: '不是 Git 仓库' };
  const rel = posix(String(file).replace(/^[\\/]+/, ''));
  const abs = path.isAbsolute(file) ? file : path.join(root, native(file));
  // ⚡ 原生快路径：`git blame --line-porcelain` 替代全历史逐提交 diffLines 重放（数十秒 → ~300ms）
  const N = await nativeAvailable();
  if (N) {
    const r = await N.run(
      ['--literal-pathspecs', 'blame', '--line-porcelain', '--', rel],
      { cwd: root, timeout: 30000, env: N.NO_EDIT }
    );
    if (r.ok) {
      const lines = [];
      let cur = null;
      for (const rawLine of String(r.stdout || '').split('\n')) {
        if (!cur) {
          const m = rawLine.match(/^([a-f0-9]{40,64})\s+\d+\s+\d+/i);
          if (m) cur = { oid: m[1], author: '', timestamp: 0 };
          continue;
        }
        if (rawLine.startsWith('\t')) {
          const text = rawLine.slice(1).replace(/\r$/, '');
          const uncommitted = /^0+$/.test(cur.oid);
          lines.push({
            text,
            oid: uncommitted ? undefined : cur.oid,
            short: uncommitted ? undefined : cur.oid.slice(0, 7),
            author: uncommitted ? undefined : cur.author,
            timestamp: uncommitted ? undefined : cur.timestamp,
            uncommitted,
          });
          cur = null;
        } else if (rawLine.startsWith('author ')) {
          cur.author = rawLine.slice(7);
        } else if (rawLine.startsWith('author-time ')) {
          cur.timestamp = (Number(rawLine.slice(12)) || 0) * 1000;
        }
      }
      return { file: native(rel), lines };
    }
    if (/no such path|does not exist|fatal: file .* has only/i.test(r.stderr || '')) {
      let text = '';
      try { text = fs.readFileSync(abs, 'utf8'); } catch { return { error: '文件不存在' }; }
      return {
        file: native(rel), untracked: true,
        lines: linesOf(text).map((t) => ({ text: t, commit: null, uncommitted: true })),
      };
    }
  }
  const hist = await logFile(dir, rel, 300);
  if (hist.error) return { error: hist.error };
  if (!hist.commits.length) {
    // 无历史（未跟踪/未提交）→ 全部归因为未提交
    let text = '';
    try { text = fs.readFileSync(abs, 'utf8'); } catch { return { error: '文件不存在' }; }
    return {
      file: native(rel), untracked: true,
      lines: linesOf(text).map((t) => ({ text: t, commit: null, uncommitted: true })),
    };
  }
  const blobText = async (commitOid) => {
    try {
      const { blob } = await git.readBlob({ fs, dir: root, oid: commitOid, filepath: rel });
      const t = Buffer.from(blob).toString('utf8');
      return isBinaryText(t) ? null : t;
    } catch { return null; }
  };
  let lines = [];
  let blames = [];
  for (const c of [...hist.commits].reverse()) { // 旧 → 新重放
    const text = await blobText(c.oid);
    if (text === null) continue;
    const textLines = linesOf(text);
    const ops = diffLines(lines.map((l) => l.text).join('\n'), text);
    const newLines = [], newBlames = [];
    for (const o of ops) {
      if (o.type === 'ctx') { newLines.push(lines[o.aLine]); newBlames.push(blames[o.aLine]); }
      else if (o.type === 'add') { newLines.push({ text: textLines[o.bLine] ?? '' }); newBlames.push(c); }
    }
    lines = newLines; blames = newBlames;
  }
  // 叠加未提交的工作区改动
  let workText = null;
  try {
    workText = fs.readFileSync(abs, 'utf8');
    if (isBinaryText(workText)) workText = null;
  } catch {}
  if (workText !== null) {
    const headText = lines.map((l) => l.text).join('\n');
    if (headText !== workText) {
      const workLines = linesOf(workText);
      const ops = diffLines(headText, workText);
      const newLines = [], newBlames = [];
      for (const o of ops) {
        if (o.type === 'ctx') { newLines.push(lines[o.aLine]); newBlames.push(blames[o.aLine]); }
        else if (o.type === 'add') { newLines.push({ text: workLines[o.bLine] ?? '' }); newBlames.push({ uncommitted: true }); }
      }
      lines = newLines; blames = newBlames;
    }
  }
  return {
    file: native(rel),
    lines: lines.map((l, i) => ({
      text: l.text,
      oid: blames[i] && blames[i].oid, short: blames[i] && blames[i].short,
      author: blames[i] && blames[i].author, timestamp: blames[i] && blames[i].timestamp,
      uncommitted: !!(blames[i] && blames[i].uncommitted),
    })),
  };
}

const { createIgnoreManager } = require('./git-ignore');
const { ignoreOverview, ignoreSave, ignoreUntrack, ignoreSkipWorktree } = createIgnoreManager({
  findRoot,
  clearCache: () => ignoreCache.clear(),
});

module.exports = {
  findRoot, isRepo, status, log, logGraph, topoSortNewestFirst, commit, initRepo,
  branches, checkout, createBranch, discard, discardFiles, getUserConfig, setUserConfig,
  diffWorkdir, diffCommit, diffRefs, compareRefs, commitFiles, diffLines, buildHunks, linesOf, matrixToStatus,
  // M3：双区差异 + hunk 级暂存/取消暂存/回退（+ 供测试直接验的纯拼接函数）
  diffUnstaged, diffStaged, stageHunk, unstageHunk, revertHunk, applyHunkToText,
  listRemotes, addRemote, removeRemote, checkRemote, diagnoseRemote, clearIndexLock, setHostDirectProxy, fetchRemote, pullRemote, pushRemote, aheadBehind,
  listTags, createTag, revertCommit, cherryPick, listPushCommits,
  shelveCreate, shelveList, shelveApply, shelveDelete, logFile, blame,
  addToGitignore, removeFromGitignore, listIgnored,
  ignoreOverview, ignoreSave, ignoreUntrack, ignoreSkipWorktree,
};
// 导出的写操作共用仓库队列；内部调用保留原流程，不递归获取同一把队列锁。
const serializeGit=require('./git-queue').createQueue();
for(const name of ['commit','checkout','createBranch','discard','discardFiles','stageHunk','unstageHunk','revertHunk','pullRemote','shelveCreate','shelveApply','revertCommit','cherryPick','ignoreSave','ignoreUntrack','ignoreSkipWorktree','clearIndexLock','setHostDirectProxy']){const original=module.exports[name];module.exports[name]=(dir,...args)=>serializeGit(dir,()=>original(dir,...args));}
