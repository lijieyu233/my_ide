// tests/git.test.js —— git-service 与 diff 算法自测（node tests/git.test.js）
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Worker } = require('worker_threads');
const G = require('../src/main/git/git-service');
const git = require('isomorphic-git');

let passed = 0, failed = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function ok(name, fn) {
  try { fn(); passed++; console.log('  ok', name); }
  catch (e) { failed++; console.log('  FAIL', name, '->', e.message); }
}
async function okAsync(name, fn) {
  try { await fn(); passed++; console.log('  ok', name); }
  catch (e) { failed++; console.log('  FAIL', name, '->', e.message); }
}

console.log('[diffLines 单元测试]');
ok('完全相同的文本 -> 全部上下文', () => {
  const ops = G.diffLines('a\nb\nc\n', 'a\nb\nc\n');
  assert.ok(ops.every((o) => o.type === 'ctx'));
  assert.strictEqual(ops.length, 3);
});
ok('追加行 -> 上下文 + add', () => {
  const ops = G.diffLines('a\nb\n', 'a\nb\nc\n');
  assert.deepStrictEqual(ops.map((o) => o.type), ['ctx', 'ctx', 'add']);
  assert.strictEqual(ops[2].bLine, 2);
});
ok('中间插入 -> ctx + add + ctx', () => {
  const ops = G.diffLines('a\nc\n', 'a\nb\nc\n');
  assert.deepStrictEqual(ops.map((o) => o.type), ['ctx', 'add', 'ctx']);
});
ok('删除行 -> ctx + del + ctx', () => {
  const ops = G.diffLines('a\nb\nc\n', 'a\nc\n');
  assert.deepStrictEqual(ops.map((o) => o.type), ['ctx', 'del', 'ctx']);
  assert.strictEqual(ops[1].aLine, 1);
});
ok('替换行 -> del + add', () => {
  const ops = G.diffLines('a\nX\nc\n', 'a\nY\nc\n');
  assert.deepStrictEqual(ops.map((o) => o.type), ['ctx', 'del', 'add', 'ctx']);
});
ok('旧文本为空 -> 全 add', () => {
  const ops = G.diffLines('', 'x\ny\n');
  assert.ok(ops.every((o) => o.type === 'add'));
  assert.strictEqual(ops.length, 2);
});
ok('新文本为空 -> 全 del', () => {
  const ops = G.diffLines('x\ny\n', '');
  assert.ok(ops.every((o) => o.type === 'del'));
  assert.strictEqual(ops.length, 2);
});
ok('单行无换行符', () => {
  const ops = G.diffLines('hello', 'hello');
  assert.strictEqual(ops.length, 1);
  assert.strictEqual(ops[0].type, 'ctx');
});
ok('尾部无换行 vs 有换行', () => {
  const ops = G.diffLines('a\nb', 'a\nb\n');
  assert.strictEqual(ops.length, 2);
  assert.ok(ops.every((o) => o.type === 'ctx'));
});
ok('多行块替换', () => {
  const oldT = Array.from({ length: 50 }, (_, i) => 'old' + i).join('\n');
  const newT = Array.from({ length: 50 }, (_, i) => 'new' + i).join('\n');
  const ops = G.diffLines(oldT, newT);
  assert.strictEqual(ops.filter((o) => o.type === 'del').length, 50);
  assert.strictEqual(ops.filter((o) => o.type === 'add').length, 50);
});
ok('diff 可完整还原两侧内容', () => {
  const cases = [['a\nb\nc\n', 'a\nB\nc\nd\n'], ['', 'x\n'], ['x\n', ''], ['1\n2\n3\n', '3\n2\n1\n'], ['a\nb', 'a\nb\n']];
  for (const [o, n] of cases) {
    const ops = G.diffLines(o, n);
    const oldLines = [], newLines = [];
    for (const op of ops) {
      if (op.type !== 'add') oldLines.push(G.linesOf(o)[op.aLine]);
      if (op.type !== 'del') newLines.push(G.linesOf(n)[op.bLine]);
    }
    assert.deepStrictEqual(oldLines.join('\n'), G.linesOf(o).join('\n'));
    assert.deepStrictEqual(newLines.join('\n'), G.linesOf(n).join('\n'));
  }
});
ok('buildHunks 带 3 行上下文', () => {
  const oldT = 'a1\na2\na3\na4\na5\na6\na7\na8\na9\na10\n';
  const newT = 'a1\na2\na3\nCHANGED\na5\na6\na7\na8\na9\na10\n';
  const h = G.buildHunks(oldT, newT);
  assert.strictEqual(h.length, 1);
  assert.strictEqual(h[0].rows.filter((r) => r.type === 'add').length, 1);
  assert.ok(h[0].oldStart >= 1);
});
ok('无差异 -> 空 hunks', () => {
  assert.strictEqual(G.buildHunks('x\ny\n', 'x\ny\n').length, 0);
});

ok('topoSortNewestFirst：子提交先于父提交（链条连续）', () => {
  // a ← b ← c（c 最新）；d 从 a 分叉
  const mk = (oid, parents, ts) => ({ oid, parents, timestamp: ts });
  const map = new Map([
    ['c', mk('c', ['b'], 30)],
    ['b', mk('b', ['a'], 20)],
    ['a', mk('a', [], 10)],
    ['d', mk('d', ['a'], 25)],
  ]);
  const out = G.topoSortNewestFirst(map);
  assert.strictEqual(out.length, 4);
  const idx = new Map(out.map((c, i) => [c.oid, i]));
  assert.ok(idx.get('c') < idx.get('b'), 'c 在 b 前');
  assert.ok(idx.get('b') < idx.get('a'), 'b 在 a 前');
  assert.ok(idx.get('d') < idx.get('a'), '分叉的 d 在共同祖先 a 前');
  assert.strictEqual(out[0].oid, 'c', '无子提交且最新的先出');
  assert.strictEqual(out[1].oid, 'd', '同级按时间 d(25) 先于 b(20)');
});

console.log('[git 集成测试]');
// 读 HEAD 里某文件的内容 / 读 index（暂存区）里那一份 —— 「提交事务」的断言靠这两个
async function headText(repo, file) {
  const oid = await git.resolveRef({ fs, dir: repo, ref: 'HEAD' });
  const { blob } = await git.readBlob({ fs, dir: repo, oid, filepath: file });
  return Buffer.from(blob).toString('utf8');
}
async function indexText(repo, file) {
  let oid = null;
  await git.walk({
    fs, dir: repo, trees: [git.STAGE()],
    map: async (fp, [st]) => {
      if (!st) return 'null';
      const t = await st.type();                 // walker 条目是带异步方法的对象，且返回 null 会剪掉子树
      if (t === 'blob' && fp === file) oid = await st.oid();
      return t;
    },
  });
  if (!oid) return null;
  const { blob } = await git.readBlob({ fs, dir: repo, oid });
  return Buffer.from(blob).toString('utf8');
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-test-'));
// Git 夹具不能依赖或改写用户全局配置；外部 attributes/ignore 也会污染无原生 Git 时的能力判定。
os.homedir = () => tmp;
process.env.HOME = process.env.USERPROFILE = tmp;
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'global.gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, '');
require('../src/main/git/git-native').setConfigPath(path.join(tmp, 'native-config.json'));
const repo = path.join(tmp, 'repo');
fs.mkdirSync(repo);

(async () => {
  await okAsync('初始化仓库', async () => {
    const r = await G.initRepo(repo);
    assert.strictEqual(r.ok, true);
    const st = await G.status(repo);
    assert.strictEqual(st.isRepo, true);
    assert.strictEqual(st.changed.length, 0);
  });

  await okAsync('首次提交', async () => {
    fs.writeFileSync(path.join(repo, 'a.txt'), 'line1\nline2\n');
    const r = await G.commit(repo, { message: 'first commit', files: ['a.txt'] });
    assert.strictEqual(r.ok, true);
    const lg = await G.log(repo);
    assert.strictEqual(lg.commits.length, 1);
    assert.strictEqual(lg.commits[0].message, 'first commit');
    assert.strictEqual(lg.commits[0].author, 'me');
    const st = await G.status(repo);
    assert.strictEqual(st.changed.length, 0, '提交后工作区应干净');
  });

  await okAsync('修改 + 新增文件 -> 状态正确', async () => {
    fs.writeFileSync(path.join(repo, 'a.txt'), 'line1\nline2 CHANGED\n');
    fs.writeFileSync(path.join(repo, 'b.txt'), 'new file\n');
    const st = await G.status(repo);
    assert.strictEqual(st.changed.length, 2);
    const a = st.changed.find((c) => c.file === 'a.txt');
    const b = st.changed.find((c) => c.file === 'b.txt');
    assert.ok(['modified', '*modified'].includes(a.status), 'a.txt status = ' + a.status);
    assert.ok(['added', '*added'].includes(b.status), 'b.txt status = ' + b.status);
  });

  await okAsync('工作区 diff：old/new 内容与 hunks', async () => {
    const d = await G.diffWorkdir(repo, path.join(repo, 'a.txt'));
    assert.strictEqual(d.oldText, 'line1\nline2\n');
    assert.strictEqual(d.newText, 'line1\nline2 CHANGED\n');
    assert.ok(d.hunks.length >= 1);
    assert.ok(d.hunks[0].rows.some((r) => r.type === 'del' && r.aText === 'line2'));
    assert.ok(d.hunks[0].rows.some((r) => r.type === 'add' && r.bText === 'line2 CHANGED'));
  });

  await okAsync('部分文件提交（只提交 a.txt）', async () => {
    const r = await G.commit(repo, { message: 'second', files: ['a.txt'] });
    assert.strictEqual(r.ok, true);
    const st = await G.status(repo);
    assert.strictEqual(st.changed.length, 1);
    assert.strictEqual(st.changed[0].file, 'b.txt');
  });

  await okAsync('提交历史顺序', async () => {
    const lg = await G.log(repo);
    assert.strictEqual(lg.commits.length, 2);
    assert.strictEqual(lg.commits[0].message, 'second');
    assert.strictEqual(lg.commits[1].message, 'first commit');
  });

  await okAsync('commitFiles：列出每个提交涉及的文件（含状态）', async () => {
    const lg = await G.log(repo);
    const c2 = await G.commitFiles(repo, lg.commits[0].oid);
    assert.deepStrictEqual(c2.files, [{ file: 'a.txt', status: 'modified' }]);
    const c1 = await G.commitFiles(repo, lg.commits[1].oid);
    assert.deepStrictEqual(c1.files, [{ file: 'a.txt', status: 'added' }]); // 首提交无父 → 全新增
  });

  await okAsync('commit diff：提交 vs 父提交', async () => {
    const lg = await G.log(repo);
    const d = await G.diffCommit(repo, lg.commits[0].oid, 'a.txt');
    assert.strictEqual(d.oldText, 'line1\nline2\n');
    assert.strictEqual(d.newText, 'line1\nline2 CHANGED\n');
  });

  await okAsync('首次提交 diff：父为空 -> 全新增', async () => {
    const lg = await G.log(repo);
    const d = await G.diffCommit(repo, lg.commits[1].oid, 'a.txt');
    assert.strictEqual(d.oldText, '');
    assert.ok(d.hunks[0].rows.every((r) => r.type === 'add'));
  });

  await okAsync('删除文件 diff', async () => {
    fs.unlinkSync(path.join(repo, 'a.txt'));
    const d = await G.diffWorkdir(repo, path.join(repo, 'a.txt'));
    assert.strictEqual(d.newText, '');
    assert.ok(d.hunks[0].rows.every((r) => r.type === 'del'));
    const r = await G.commit(repo, { message: 'remove a', files: ['a.txt'] });
    assert.strictEqual(r.ok, true);
  });

  await okAsync('二进制文件 diff -> binary 标记（不渲染乱码）', async () => {
    const brepo = path.join(tmp, 'bin-repo');
    fs.mkdirSync(brepo);
    await G.initRepo(brepo);
    const bin = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    fs.writeFileSync(path.join(brepo, 'img.bin'), bin);
    await G.commit(brepo, { message: 'add bin', files: ['img.bin'] });
    fs.writeFileSync(path.join(brepo, 'img.bin'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xff]));
    const d = await G.diffWorkdir(brepo, path.join(brepo, 'img.bin'));
    assert.strictEqual(d.binary, true, '应返回 binary 标记');
    assert.strictEqual(d.hunks, undefined, '二进制不应生成 hunks');
    // diffCommit 同样识别
    const r2 = await G.commit(brepo, { message: 'bin v2', files: ['img.bin'] });
    assert.strictEqual(r2.ok, true);
    const oid = (await G.log(brepo)).commits[0].oid;
    const d2 = await G.diffCommit(brepo, oid, 'img.bin');
    assert.strictEqual(d2.binary, true, 'diffCommit 也应返回 binary 标记');
  });

  await okAsync('amend：合并进上一次提交', async () => {
    const r = await G.commit(repo, { message: 'second v2', files: ['b.txt'], amend: true });
    assert.strictEqual(r.ok, true);
    const lg = await G.log(repo);
    assert.strictEqual(lg.commits.length, 3); // 提交数不增加（替换了最后一个）
    assert.strictEqual(lg.commits[0].message, 'second v2');
    const c = await G.commitFiles(repo, lg.commits[0].oid);
    assert.deepStrictEqual(c.files, [{ file: 'a.txt', status: 'deleted' }, { file: 'b.txt', status: 'added' }]);
    const st = await G.status(repo);
    assert.strictEqual(st.changed.length, 0);
  });

  await okAsync('非仓库目录 -> isRepo false', async () => {
    const plain = path.join(tmp, 'plain');
    fs.mkdirSync(plain);
    const st = await G.status(plain);
    assert.strictEqual(st.isRepo, false);
  });

  await okAsync('子目录文件状态与提交', async () => {
    fs.mkdirSync(path.join(repo, 'sub'));
    fs.writeFileSync(path.join(repo, 'sub', 'deep.txt'), 'deep\n');
    const st = await G.status(repo);
    assert.strictEqual(st.changed.length, 1);
    assert.strictEqual(st.changed[0].file, 'sub/deep.txt'.replace(/\//g, path.sep));
    const r = await G.commit(repo, { message: 'add deep', files: ['sub/deep.txt'.replace(/\//g, path.sep)] });
    assert.strictEqual(r.ok, true);
    const d = await G.diffCommit(repo, (await G.log(repo)).commits[0].oid, 'sub/deep.txt'.replace(/\//g, path.sep));
    assert.strictEqual(d.newText, 'deep\n');
  });

  await okAsync('discard：放弃修改恢复到 HEAD / 未跟踪删除', async () => {
    // 已跟踪文件修改后放弃 → 恢复 HEAD 内容
    fs.writeFileSync(path.join(repo, 'sub', 'deep.txt'), 'changed\n');
    const d1 = await G.discard(repo, path.join('sub', 'deep.txt'));
    assert.strictEqual(d1.ok, true);
    assert.strictEqual(fs.readFileSync(path.join(repo, 'sub', 'deep.txt'), 'utf8'), 'deep\n');
    // 未跟踪文件放弃 → 从磁盘删除
    fs.writeFileSync(path.join(repo, 'untracked.txt'), 'tmp\n');
    const d2 = await G.discard(repo, 'untracked.txt');
    assert.strictEqual(d2.ok, true);
    assert.strictEqual(fs.existsSync(path.join(repo, 'untracked.txt')), false);
  });

  await okAsync('discardFiles：批量回滚（恢复 + 删除，汇总结果）', async () => {
    fs.writeFileSync(path.join(repo, 'sub', 'deep.txt'), 'changed again\n');
    fs.writeFileSync(path.join(repo, 'tmp2.txt'), 'temp\n');
    const r = await G.discardFiles(repo, [path.join('sub', 'deep.txt'), 'tmp2.txt']);
    assert.strictEqual(r.ok, 2, '两个成功: ' + JSON.stringify(r));
    assert.strictEqual(r.failed.length, 0);
    assert.strictEqual(fs.readFileSync(path.join(repo, 'sub', 'deep.txt'), 'utf8'), 'deep\n', '已跟踪恢复 HEAD');
    assert.strictEqual(fs.existsSync(path.join(repo, 'tmp2.txt')), false, '未跟踪被删除');
    // 空列表不崩
    const r2 = await G.discardFiles(repo, []);
    assert.deepStrictEqual(r2, { ok: 0, failed: [] });
  });

  await okAsync('createBranch：新建并切换分支', async () => {
    const r = await G.createBranch(repo, 'feature');
    assert.strictEqual(r.ok, true);
    const br = await G.branches(repo);
    assert.ok(br.branches.includes('feature'), '分支列表含 feature');
    assert.strictEqual(br.current, 'feature', '已切换到 feature');
    // 切回 main，避免影响后续
    await G.checkout(repo, 'main');
  });

  await okAsync('logGraph：多分支拓扑序 + 分支头映射 + ref 过滤 + 截断', async () => {
    // 制造分叉：feature 上提交 f.txt，main 上提交 g.txt
    await G.checkout(repo, 'feature');
    fs.writeFileSync(path.join(repo, 'f.txt'), 'f\n');
    await G.commit(repo, { message: 'feature work', files: ['f.txt'] });
    await G.checkout(repo, 'main');
    fs.writeFileSync(path.join(repo, 'g.txt'), 'g\n');
    await G.commit(repo, { message: 'main work', files: ['g.txt'] });

    // 所有分支视图
    const lg = await G.logGraph(repo);
    assert.strictEqual(lg.isRepo, true);
    assert.strictEqual(lg.branch, 'main');
    assert.strictEqual(lg.commits.length, 6, '6 个提交全部可见: ' + lg.commits.length);
    // 拓扑序：父提交必须排在子提交之后（链条连续的根因）
    const idx = new Map(lg.commits.map((c, i) => [c.oid, i]));
    for (const c of lg.commits) {
      for (const p of c.parents) {
        if (idx.has(p)) assert.ok(idx.get(p) > idx.get(c.oid), `父 ${p.slice(0, 7)} 应在子 ${c.oid.slice(0, 7)} 之后`);
      }
    }
    const byMsg = Object.fromEntries(lg.commits.map((c) => [c.message, c]));
    assert.ok(idx.get(byMsg['add deep'].oid) > idx.get(byMsg['feature work'].oid), '分叉点在 feature 头之后');
    assert.ok(idx.get(byMsg['add deep'].oid) > idx.get(byMsg['main work'].oid), '分叉点在 main 头之后');
    // 分支头映射（图上徽章数据源）+ HEAD
    assert.deepStrictEqual(lg.branchHeads[byMsg['feature work'].oid], ['feature']);
    assert.deepStrictEqual(lg.branchHeads[byMsg['main work'].oid], ['main']);
    assert.strictEqual(lg.headOid, byMsg['main work'].oid);

    // ref 视图：只看 feature 侧
    const lf = await G.logGraph(repo, 500, 'feature');
    const fMsgs = lf.commits.map((c) => c.message);
    assert.ok(fMsgs.includes('feature work'), 'feature 视图含 feature work');
    assert.ok(!fMsgs.includes('main work'), 'feature 视图不含 main work');
    assert.strictEqual(fMsgs.length, 5, 'feature 侧 5 个提交: ' + fMsgs.join(','));

    // limit 截断
    const lt = await G.logGraph(repo, 2);
    assert.strictEqual(lt.commits.length, 2);
    assert.strictEqual(lt.truncated, true, '截断标记');
  });

  await okAsync('compareRefs：分支对比（独有提交 + 差异文件 + same）', async () => {
    // main vs feature：分叉后各自一条提交（g.txt / f.txt）
    const r = await G.compareRefs(repo, 'main', 'feature');
    assert.strictEqual(r.isRepo, true);
    assert.strictEqual(r.same, false);
    const aMsgs = r.aOnly.map((c) => c.message);
    const bMsgs = r.bOnly.map((c) => c.message);
    assert.ok(aMsgs.includes('main work') && !aMsgs.includes('feature work'), 'main 独有含 main work: ' + aMsgs.join(','));
    assert.ok(bMsgs.includes('feature work') && !bMsgs.includes('main work'), 'feature 独有含 feature work: ' + bMsgs.join(','));
    const st = Object.fromEntries(r.files.map((f) => [f.file, f.status]));
    assert.strictEqual(st['g.txt'], 'deleted', 'g.txt 从 main → feature 为删除（feature 无）');
    assert.strictEqual(st['f.txt'], 'added', 'f.txt 从 main → feature 为新增（feature 独有）');
    // 同一 ref → same
    const rs = await G.compareRefs(repo, 'main', 'main');
    assert.strictEqual(rs.same, true);
  });

  await okAsync('diffRefs：两分支间的单文件 diff', async () => {
    // feature → main：g.txt 在 feature 不存在、在 main 为 'g\n'
    const d1 = await G.diffRefs(repo, 'feature', 'main', 'g.txt');
    assert.strictEqual(d1.oldText ?? '', '', 'feature 侧无 g.txt');
    assert.strictEqual(d1.newText, 'g\n');
    assert.ok(d1.hunks.length >= 1);
    // main → feature：f.txt 在 feature 独有（main 侧为空）
    const d2 = await G.diffRefs(repo, 'main', 'feature', 'f.txt');
    assert.strictEqual(d2.oldText ?? '', '', 'main 侧无 f.txt');
    assert.strictEqual(d2.newText, 'f\n');
    // 两分支都无的文件
    const d3 = await G.diffRefs(repo, 'main', 'feature', 'no-such.txt');
    assert.strictEqual(d3.error, '文件不存在于两个分支');
  });

  await okAsync('worker 调度链路：init/commit/status', async () => {
    const wdir = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-worker-'));
    const call = (op, args) => new Promise((resolve, reject) => {
      const w = new Worker(path.join(__dirname, '..', 'src/main/git/git-worker.js'));
      w.once('message', async (m) => { try { await w.terminate(); resolve(m.error ? { error: m.error } : m.result); } catch (e) { reject(e); } });
      w.on('error', reject);
      w.postMessage({ id: 1, op, args });
    });
    const r1 = await call('initRepo', [wdir]);
    assert.strictEqual(r1.ok, true);
    fs.writeFileSync(path.join(wdir, 'w.txt'), 'worker\n');
    const r2 = await call('commit', [wdir, { message: 'worker commit', files: ['w.txt'] }]);
    assert.strictEqual(r2.ok, true);
    const r3 = await call('status', [wdir]);
    assert.strictEqual(r3.isRepo, true);
    assert.strictEqual(r3.changed.length, 0);
    const resolved = path.resolve(wdir);
    assert.strictEqual(path.dirname(resolved), path.resolve(os.tmpdir()));
    assert.ok(path.basename(resolved).startsWith('myide-worker-'));
    // Node 24/Windows 的同步递归 rm 会在只读 Git object 上报 EPERM；异步 rm 正确处理只读属性。
    await fs.promises.rm(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    assert.ok(!fs.existsSync(resolved), 'worker 退出后必须实际清理全部夹具');
  });

  await okAsync('.gitignore：未跟踪被过滤，已跟踪照常显示，否定规则生效', async () => {
    const repo2 = path.join(tmp, 'repo2');
    fs.mkdirSync(repo2);
    await G.initRepo(repo2);
    fs.writeFileSync(path.join(repo2, 'a.txt'), 'v1\n');
    await G.commit(repo2, { message: 'init', files: ['a.txt'] });
    // 规则：.idea/ 目录、*.log、任意层级 build/、否定 !keep.log
    fs.writeFileSync(path.join(repo2, '.gitignore'), '.idea/\n*.log\nbuild/\n!keep.log\n');
    // isomorphic-git statusMatrix 用 mtime 秒级判断修改：同秒内的写入检测不到，跨秒再改
    await new Promise((r) => setTimeout(r, 1100));
    fs.writeFileSync(path.join(repo2, 'a.txt'), 'v2\n'); // 已跟踪文件修改
    fs.mkdirSync(path.join(repo2, '.idea'), { recursive: true });
    fs.writeFileSync(path.join(repo2, '.idea', 'workspace.xml'), 'x');
    fs.writeFileSync(path.join(repo2, 'debug.log'), 'log');
    fs.writeFileSync(path.join(repo2, 'keep.log'), 'keep');
    fs.mkdirSync(path.join(repo2, 'build'), { recursive: true });
    fs.writeFileSync(path.join(repo2, 'build', 'out.js'), 'x');
    fs.mkdirSync(path.join(repo2, 'sub', 'build'), { recursive: true });
    fs.writeFileSync(path.join(repo2, 'sub', 'build', 'nested.js'), 'x');
    fs.writeFileSync(path.join(repo2, 'c.txt'), 'normal\n');
    const st = await G.status(repo2);
    const files = st.changed.map((c) => c.file);
    assert.ok(!files.some((f) => f.replace(/\\/g, '/').startsWith('.idea/')), '.idea/ 被忽略: ' + JSON.stringify(files));
    assert.ok(!files.includes('debug.log'), '*.log 被忽略');
    assert.ok(!files.some((f) => f.replace(/\\/g, '/') === 'build/out.js'), 'build/ 被忽略');
    assert.ok(!files.some((f) => f.replace(/\\/g, '/') === 'sub/build/nested.js'), '任意层级 build/ 被忽略');
    assert.ok(files.includes('keep.log'), '否定规则 !keep.log 保留');
    assert.ok(files.includes('c.txt'), '未忽略的未跟踪文件照常显示');
    assert.ok(files.some((c) => c === 'a.txt' && st.changed.find((x) => x.file === 'a.txt').status.includes('modified')), '已跟踪文件修改不受 .gitignore 影响');
  });

  await okAsync('CRLF 误报：autocrlf 仓库（LF 提交 + CRLF 工作区）不报已修改', async () => {
    // 真实 git 提交时归一化 LF、工作区文件是 CRLF（autocrlf=true 场景）：
    // isomorphic-git 按原始字节比对会把所有 CRLF 文件误报为已修改
    const repo3 = path.join(tmp, 'repo3');
    fs.mkdirSync(repo3);
    await G.initRepo(repo3);
    await require('../src/main/git/git-native').run(['config','core.autocrlf','true'],{cwd:repo3});
    // 用 LF 内容提交（模拟真实 git 归一化后的仓库）
    fs.writeFileSync(path.join(repo3, 'a.txt'), 'line1\nline2\n', 'utf8');
    fs.mkdirSync(path.join(repo3, 'sub'));
    fs.writeFileSync(path.join(repo3, 'sub', 'b.txt'), 'x\n', 'utf8');
    await G.commit(repo3, { message: 'init', files: ['a.txt', 'sub/b.txt'] });
    // 工作区改写为 CRLF（内容不变）
    fs.writeFileSync(path.join(repo3, 'a.txt'), 'line1\r\nline2\r\n', 'utf8');
    fs.writeFileSync(path.join(repo3, 'sub', 'b.txt'), 'x\r\n', 'utf8');
    const st = await G.status(repo3);
    assert.strictEqual(st.changed.length, 0, 'CRLF-only 差异不报已修改: ' + JSON.stringify(st.changed));
    // 真实修改 + CRLF → 正常报 modified，且 diff 只显示真实改动行
    fs.writeFileSync(path.join(repo3, 'a.txt'), 'line1\r\nline2 CHANGED\r\n', 'utf8');
    const st2 = await G.status(repo3);
    assert.strictEqual(st2.changed.length, 1, '真实修改照常报');
    const d = await G.diffWorkdir(repo3, path.join(repo3, 'a.txt'));
    assert.ok(d.hunks, 'diff 有 hunks');
    const delRows = d.hunks.flatMap((h) => h.rows).filter((r) => r.type === 'del');
    assert.strictEqual(delRows.length, 1, 'CRLF 归一化后 diff 只有 1 行删除（不整文件刷屏）, got ' + delRows.length);
  });

  await okAsync('blame：行级作者归属 + 二次修改归属 + 未提交行', async () => {
    const repo4 = path.join(tmp, 'repo4');
    fs.mkdirSync(repo4);
    await G.initRepo(repo4);
    fs.writeFileSync(path.join(repo4, 'b.txt'), 'l1\nl2\nl3\n');
    await G.commit(repo4, { message: 'first', files: ['b.txt'] });
    const c1 = (await G.log(repo4)).commits[0];
    // 未提交修改：追加两行 → 前 3 行归属 first，后 2 行 uncommitted
    fs.writeFileSync(path.join(repo4, 'b.txt'), 'l1\nl2\nl3\nl4\nl5\n');
    let bl = await G.blame(repo4, 'b.txt');
    assert.strictEqual(bl.lines.length, 5);
    assert.ok(bl.lines.slice(0, 3).every((l) => l.oid === c1.oid), '原 3 行归属 first 提交');
    assert.ok(bl.lines.slice(3).every((l) => l.uncommitted), '新增 2 行归属工作区未提交');
    assert.strictEqual(bl.lines[0].text, 'l1');
    // 提交修改后再改中间行并提交 → 修改行归属新提交，其余不变
    await G.commit(repo4, { message: 'second', files: ['b.txt'] });
    const c2 = (await G.log(repo4)).commits[0];
    fs.writeFileSync(path.join(repo4, 'b.txt'), 'l1\nL2X\nl3\nl4\nl5\n');
    await G.commit(repo4, { message: 'third', files: ['b.txt'] });
    const c3 = (await G.log(repo4)).commits[0];
    bl = await G.blame(repo4, 'b.txt');
    assert.strictEqual(bl.lines.length, 5);
    assert.strictEqual(bl.lines[1].oid, c3.oid, '修改行归属 third 提交');
    assert.ok(bl.lines.slice(3).every((l) => !l.uncommitted), '无未提交行');
    assert.ok([0, 2].every((i) => bl.lines[i].oid === c1.oid), '首次提交的行仍归属 first');
    assert.ok([3, 4].every((i) => bl.lines[i].oid === c2.oid), 'l4/l5 在 second 提交引入，归属 second');
    assert.strictEqual(bl.lines[1].author, c3.author, '行注解带作者');
    assert.ok(bl.lines[1].timestamp > 0, '行注解带时间戳');
  });

  await okAsync('logFile：单文件历史 + 多文件历史取并集（2026-10-30 文件树多选）', async () => {
    const repo = path.join(tmp, 'repo-logfile');
    fs.mkdirSync(repo);
    await G.initRepo(repo);
    fs.writeFileSync(path.join(repo, 'a.txt'), 'a1\n');
    fs.writeFileSync(path.join(repo, 'b.txt'), 'b1\n');
    await G.commit(repo, { message: 'both', files: ['a.txt', 'b.txt'] });
    // 只改 a → 第二个提交
    fs.writeFileSync(path.join(repo, 'a.txt'), 'a2\n');
    await G.commit(repo, { message: 'only-a', files: ['a.txt'] });
    // 只改 b → 第三个提交
    fs.writeFileSync(path.join(repo, 'b.txt'), 'b2\n');
    await G.commit(repo, { message: 'only-b', files: ['b.txt'] });

    const one = await G.logFile(repo, 'a.txt', 50);
    assert.ok(one.isRepo, '是 Git 仓库');
    assert.deepStrictEqual(one.commits.map((c) => c.message), ['only-a', 'both'],
      '单文件历史只含改过 a.txt 的提交, got ' + JSON.stringify(one.commits.map((c) => c.message)));

    // 多文件：并集 —— only-a、only-b、both 三个都在
    const both = await G.logFile(repo, ['a.txt', 'b.txt'], 50);
    assert.deepStrictEqual(both.commits.map((c) => c.message), ['only-b', 'only-a', 'both'],
      '多文件历史取并集（新→旧）, got ' + JSON.stringify(both.commits.map((c) => c.message)));
    assert.deepStrictEqual(both.files, ['a.txt', 'b.txt'], '结果回带参与过滤的文件列表');

    // 绝对路径也要能吃（树传的是绝对路径）
    const abs = await G.logFile(repo, [path.join(repo, 'a.txt')], 50);
    assert.deepStrictEqual(abs.commits.map((c) => c.message), ['only-a', 'both'], '绝对路径同样过滤正确');

    // 没改过的文件 → 空列表（不是报错）
    const none = await G.logFile(repo, ['never.txt'], 50);
    assert.strictEqual(none.commits.length, 0, '没有历史时返回空列表');
    assert.ok(!none.error, '空历史不是错误');
  });

  await okAsync('cherry-pick：摘取提交到当前分支（改/增/删文件 + 脏工作区拒绝）', async () => {
    const repo5 = path.join(tmp, 'repo5');
    fs.mkdirSync(repo5);
    await G.initRepo(repo5);
    // 基线：master 上 a.txt
    fs.writeFileSync(path.join(repo5, 'a.txt'), 'base\n');
    await G.commit(repo5, { message: 'base', files: ['a.txt'] });
    // 建分支 feat 改 a.txt + 新增 n.txt + 删 d.txt（先加后删验删除重放）
    fs.writeFileSync(path.join(repo5, 'd.txt'), 'del me\n');
    await G.commit(repo5, { message: 'add d', files: ['d.txt'] });
    await G.createBranch(repo5, 'feat');
    fs.writeFileSync(path.join(repo5, 'a.txt'), 'base\ncherry line\n');
    fs.writeFileSync(path.join(repo5, 'n.txt'), 'new file\n');
    fs.rmSync(path.join(repo5, 'd.txt'));
    await G.commit(repo5, { message: 'feat change', files: ['a.txt', 'n.txt', 'd.txt'] });
    const featC = (await G.log(repo5)).commits[0];
    // 回 main 摘取（initRepo 默认分支是 main）
    await G.checkout(repo5, 'main');
    // 脏工作区（涉及文件）→ 拒绝
    fs.writeFileSync(path.join(repo5, 'a.txt'), 'base\nDIRTY\n');
    let r = await G.cherryPick(repo5, featC.oid);
    assert.ok(!r.ok && /未提交的本地修改/.test(r.error), '涉及文件脏工作区时拒绝摘取');
    await sleep(1200); // 跨秒：绕过 statusMatrix 的 mtime 秒级缓存（同秒写回会复用脏 oid）
    fs.writeFileSync(path.join(repo5, 'a.txt'), 'base\n');
    await sleep(50);
    // 正常摘取
    r = await G.cherryPick(repo5, featC.oid);
    assert.ok(r.ok, '摘取成功: ' + (r.error || ''));
    assert.strictEqual(r.files, 3, '涉及 3 个文件, got ' + r.files);
    assert.strictEqual(fs.readFileSync(path.join(repo5, 'a.txt'), 'utf8'), 'base\ncherry line\n', '修改文件已重放');
    assert.strictEqual(fs.readFileSync(path.join(repo5, 'n.txt'), 'utf8'), 'new file\n', '新增文件已写入');
    assert.ok(!fs.existsSync(path.join(repo5, 'd.txt')), '删除文件已重放');
    // 新提交在 main HEAD，完整消息带 cherry picked 溯源（log.message 只取首行，用 fullMessage 验证）
    const head = (await G.log(repo5)).commits[0];
    assert.ok(head.message.includes('feat change'), '新提交保留原消息');
    assert.ok(head.fullMessage.includes('cherry picked from commit'), '消息带溯源标注');
    // 重复摘取 → 内容一致仍生成新提交（幂等内容）
    await sleep(1200);
    r = await G.cherryPick(repo5, featC.oid);
    assert.ok(r.ok, '重复摘取不报错（生成内容相同的新提交）');
    assert.strictEqual(fs.readFileSync(path.join(repo5, 'a.txt'), 'utf8'), 'base\ncherry line\n', '内容保持一致');
    // cherry-pick 非仓库路径报错
    r = await G.cherryPick(path.join(tmp, '不存在目录'), featC.oid);
    assert.ok(!r.ok, '非仓库路径报错');
  });

  await okAsync('Push 预览：列出本地领先 origin 的待推送提交（旧→新）', async () => {
    const repo6 = path.join(tmp, 'repo6');
    fs.mkdirSync(repo6);
    await G.initRepo(repo6);
    // 基线提交 + 手工写 refs/remotes/origin/main 模拟已推送状态
    // （isomorphic-git 不支持 file:// transport，无法用本地 bare 仓真推；listPushCommits 纯本地 refs 计算）
    fs.writeFileSync(path.join(repo6, 'a.txt'), 'base\n');
    await G.commit(repo6, { message: 'base', files: ['a.txt'] });
    const baseOid = (await G.log(repo6)).commits[0].oid;
    const refDir = path.join(repo6, '.git', 'refs', 'remotes', 'origin');
    fs.mkdirSync(refDir, { recursive: true });
    fs.writeFileSync(path.join(refDir, 'main'), baseOid + '\n');
    const ab0 = await G.aheadBehind(repo6);
    assert.strictEqual(ab0.ahead, 0, '上游同步时 ahead=0');
    let r = await G.listPushCommits(repo6);
    assert.ok(r.ok, '同步后预览应返回 ok（0 个待推送）');
    assert.strictEqual(r.count, 0, '无待推送提交, got ' + r.count);
    // 本地两个新提交 → 预览列出 2 个（时间正序）
    fs.writeFileSync(path.join(repo6, 'b.txt'), 'b\n');
    await G.commit(repo6, { message: 'second', files: ['b.txt'] });
    fs.writeFileSync(path.join(repo6, 'c.txt'), 'c\n');
    await G.commit(repo6, { message: 'third', files: ['c.txt'] });
    r = await G.listPushCommits(repo6);
    assert.ok(r.ok && r.count === 2, '待推送 2 个, got ' + (r && r.count));
    assert.strictEqual(r.commits[0].message, 'second', '旧提交在前');
    assert.strictEqual(r.commits[1].message, 'third', '新提交在后');
    assert.ok(r.commits[0].short && r.commits[0].author, '条目带 short/author');
    // 模拟推送完成（上游 ref 前移到 HEAD）→ 清零
    const headOid = (await G.log(repo6)).commits[0].oid;
    fs.writeFileSync(path.join(refDir, 'main'), headOid + '\n');
    r = await G.listPushCommits(repo6);
    assert.ok(r.ok && r.count === 0, '推送后预览清零');
    // 无提交仓库 → 报错
    const repo7 = path.join(tmp, 'repo7');
    fs.mkdirSync(repo7);
    await G.initRepo(repo7);
    r = await G.listPushCommits(repo7);
    assert.ok(!r.ok, '无提交仓库报「无可推送」');
  });

  await okAsync('Shelve 搁置：快照+回滚 → 列表 → 恢复（改/增/删全覆盖 + 脏冲突拒绝）', async () => {
    const repo8 = path.join(tmp, 'repo8');
    fs.mkdirSync(repo8);
    await G.initRepo(repo8);
    fs.writeFileSync(path.join(repo8, 'base.txt'), 'base\n');
    await G.commit(repo8, { message: 'base', files: ['base.txt'] });
    // 三种改动：修改 base.txt / 新增 new.txt / 删除 base.txt 之外先加 to-del.txt 提交后再删
    fs.writeFileSync(path.join(repo8, 'to-del.txt'), 'del me\n');
    await G.commit(repo8, { message: 'add to-del', files: ['to-del.txt'] });
    await sleep(50);
    fs.writeFileSync(path.join(repo8, 'base.txt'), 'base\nchanged\n');
    fs.writeFileSync(path.join(repo8, 'new.txt'), 'brand new\n');
    fs.rmSync(path.join(repo8, 'to-del.txt'));
    // 搁置全部
    let r = await G.shelveCreate(repo8, { name: '我的搁置' });
    assert.ok(r.ok, '搁置成功: ' + (r.error || ''));
    assert.strictEqual(r.files, 3, '搁置 3 个文件, got ' + r.files);
    // 搁置后工作区回滚干净
    const st = await G.status(repo8);
    assert.strictEqual(st.changed.length, 0, '搁置后工作区干净, got ' + JSON.stringify(st.changed));
    assert.strictEqual(fs.readFileSync(path.join(repo8, 'base.txt'), 'utf8'), 'base\n', '修改已回滚');
    assert.ok(!fs.existsSync(path.join(repo8, 'new.txt')), '新增文件已删除');
    assert.ok(fs.existsSync(path.join(repo8, 'to-del.txt')), '删除已回滚（文件恢复）');
    // 列表
    r = await G.shelveList(repo8);
    assert.ok(r.ok && r.shelves.length === 1, '列表 1 条');
    const s = r.shelves[0];
    assert.strictEqual(s.name, '我的搁置', '名称保留');
    assert.ok(s.branch, '记录分支');
    assert.strictEqual(s.files.length, 3, '记录 3 个文件');
    // 恢复
    r = await G.shelveApply(repo8, s.id);
    assert.ok(r.ok, '恢复成功: ' + (r.error || ''));
    assert.strictEqual(fs.readFileSync(path.join(repo8, 'base.txt'), 'utf8'), 'base\nchanged\n', '修改已恢复');
    assert.strictEqual(fs.readFileSync(path.join(repo8, 'new.txt'), 'utf8'), 'brand new\n', '新增已恢复');
    assert.ok(!fs.existsSync(path.join(repo8, 'to-del.txt')), '删除已恢复');
    // 恢复后再恢复 → 目标脏 → 冲突拒绝（conflict 标记）
    r = await G.shelveApply(repo8, s.id);
    assert.ok(!r.ok && r.conflict, '脏目标时返回 conflict');
    // force 覆盖恢复
    r = await G.shelveApply(repo8, s.id, { force: true });
    assert.ok(r.ok, 'force 恢复成功');
    // 指定文件搁置（只搁 base.txt）
    r = await G.shelveCreate(repo8, { name: '部分', files: ['base.txt'] });
    assert.ok(r.ok && r.files === 1, '指定文件搁置 1 个');
    assert.strictEqual(fs.readFileSync(path.join(repo8, 'base.txt'), 'utf8'), 'base\n', '指定文件已回滚');
    assert.strictEqual(fs.readFileSync(path.join(repo8, 'new.txt'), 'utf8'), 'brand new\n', '未指定文件不动');
    // 删除搁置
    r = await G.shelveList(repo8);
    assert.strictEqual(r.shelves.length, 2, '共 2 条搁置');
    r = await G.shelveDelete(repo8, r.shelves[1].id);
    assert.ok(r.ok, '删除搁置');
    r = await G.shelveList(repo8);
    assert.strictEqual(r.shelves.length, 1, '删除后剩 1 条');
    // 无改动时搁置报错
    const repo9 = path.join(tmp, 'repo9');
    fs.mkdirSync(repo9);
    await G.initRepo(repo9);
    r = await G.shelveCreate(repo9, {});
    assert.ok(!r.ok && /没有可搁置/.test(r.error), '无改动搁置报错');
  });

  await okAsync('listRemotes：远程列表 + 跟踪分支（松散 refs / packed-refs / HEAD 标记）', async () => {
    const repo10 = path.join(tmp, 'repo10');
    fs.mkdirSync(repo10);
    await G.initRepo(repo10);
    // 造一个提交，拿真实 oid
    fs.writeFileSync(path.join(repo10, 'a.txt'), 'a\n');
    const c = await G.commit(repo10, { message: 'init', files: ['a.txt'] });
    assert.ok(c.ok, '初始提交成功');
    const log = await G.log(repo10);
    const oid = log.commits[0].oid;

    // 添加两个远程
    assert.ok((await G.addRemote(repo10, { name: 'origin', url: 'https://example.com/origin.git' })).ok);
    assert.ok((await G.addRemote(repo10, { name: 'mirror', url: 'https://example.com/mirror.git' })).ok);

    // 无跟踪 refs → branches 为空
    let lr = await G.listRemotes(repo10);
    assert.strictEqual(lr.remotes.length, 2, '列出 2 个远程');
    assert.ok(lr.remotes.every((rm) => rm.branches.length === 0), '无跟踪 refs 时分支为空');

    // origin：写松散 refs（main + dev + HEAD 指向 main）
    const od = path.join(repo10, '.git', 'refs', 'remotes', 'origin');
    fs.mkdirSync(od, { recursive: true });
    fs.writeFileSync(path.join(od, 'main'), oid + '\n');
    fs.writeFileSync(path.join(od, 'dev'), oid + '\n');
    fs.writeFileSync(path.join(od, 'HEAD'), 'ref: refs/remotes/origin/main\n');
    // mirror：走 packed-refs（feature 分支）
    fs.writeFileSync(path.join(repo10, '.git', 'packed-refs'),
      '# pack-refs with: peeled fully-peeled sorted\n' + oid + ' refs/remotes/mirror/feature\n');

    lr = await G.listRemotes(repo10);
    const origin = lr.remotes.find((rm) => rm.name === 'origin');
    const mirror = lr.remotes.find((rm) => rm.name === 'mirror');
    assert.ok(origin, 'origin 在列表中');
    assert.ok(mirror, 'mirror 在列表中');
    assert.strictEqual(origin.branches.length, 2, 'origin 2 个分支（HEAD 不算）');
    const main = origin.branches.find((b) => b.name === 'main');
    assert.ok(main && main.head === true, 'main 标记为默认分支');
    assert.ok(origin.branches.some((b) => b.name === 'dev' && !b.head), 'dev 非默认');
    assert.ok(main.oid === oid.slice(0, 7), '分支 oid 前 7 位: ' + main.oid);
    assert.strictEqual(mirror.branches.length, 1, 'mirror 1 个分支（packed-refs）');
    assert.strictEqual(mirror.branches[0].name, 'feature', 'packed-refs 分支名');
    // HEAD 排最前
    assert.strictEqual(origin.branches[0].name, 'main', '默认分支排最前');
  });

  await okAsync('提交语义：勾选集合是唯一权威（未勾选但已暂存的文件不会被一起提交）', async () => {
    const repo11 = path.join(tmp, 'repo11');
    fs.mkdirSync(repo11);
    await G.initRepo(repo11);
    fs.writeFileSync(path.join(repo11, 'a.txt'), 'A1\n');
    fs.writeFileSync(path.join(repo11, 'b.txt'), 'B1\n');
    await G.commit(repo11, { message: 'init', files: ['a.txt', 'b.txt'] });

    const headText = async (f) => {
      const oid = await git.resolveRef({ fs, dir: repo11, ref: 'HEAD' });
      const rb = await git.readBlob({ fs, dir: repo11, oid, filepath: f });
      return Buffer.from(rb.blob).toString();
    };
    // 改两个文件，并把 a.txt「在别处」加进暂存区（模拟 index 里已有内容）
    fs.writeFileSync(path.join(repo11, 'a.txt'), 'A2 staged\n');
    fs.writeFileSync(path.join(repo11, 'b.txt'), 'B2\n');
    await git.add({ fs, dir: repo11, filepath: 'a.txt' });
    assert.ok((await G.status(repo11)).changed.some((c) => c.file === 'a.txt' && c.status.charAt(0) === '*'),
      'a.txt 已处于暂存状态');

    // 只勾选 b.txt 提交（a.txt 在 UI 上被取消勾选）
    const r = await G.commit(repo11, { message: '只提交 b', files: ['b.txt'] });
    assert.ok(r.ok, '提交成功: ' + (r.error || ''));
    assert.strictEqual((await headText('a.txt')).trim(), 'A1', '★ 未勾选的 a.txt 未被提交（旧实现会一起提交）');
    assert.strictEqual((await headText('b.txt')).trim(), 'B2', '勾选的 b.txt 已提交');
    assert.strictEqual(fs.readFileSync(path.join(repo11, 'a.txt'), 'utf8').trim(), 'A2 staged',
      'a.txt 的工作区改动保留（没被提交吃掉）');
    // ⚠ 这句在 M1 改过：老实现提交前顺手把未勾选的暂存内容 unstage（"回到未暂存"），
    //   M1 的提交事务改成**原样保留**用户的暂存状态 → 提交后 a.txt 仍然是已暂存（*modified）。
    assert.ok((await G.status(repo11)).changed.some((c) => c.file === 'a.txt' && c.status === '*modified'),
      'a.txt 提交后仍留在暂存区（M1：不再替用户 unstage）');
  });

  await okAsync('.gitignore：addToGitignore / removeFromGitignore（落盘 + 忽略生效 + 幂等 + 未命中报错）', async () => {
    const repo12 = path.join(tmp, 'repo12');
    fs.mkdirSync(repo12);
    await G.initRepo(repo12);
    fs.writeFileSync(path.join(repo12, 'keep.txt'), 'k\n');
    await G.commit(repo12, { message: 'init', files: ['keep.txt'] });
    fs.writeFileSync(path.join(repo12, 'debug.log'), 'noise\n');

    let r = await G.addToGitignore(repo12, 'debug.log');
    assert.ok(r.ok && r.pattern === 'debug.log', '写入规则: ' + JSON.stringify(r));
    assert.ok(fs.readFileSync(path.join(repo12, '.gitignore'), 'utf8').includes('debug.log'), '.gitignore 已落盘');
    assert.ok(!(await G.status(repo12)).changed.some((c) => c.file === 'debug.log'),
      '被忽略的未跟踪文件不出现在变更列表');

    const again = await G.addToGitignore(repo12, 'debug.log');
    assert.ok(again.ok && again.skipped, '重复添加被识别为已存在（幂等）');

    r = await G.removeFromGitignore(repo12, 'debug.log');
    assert.ok(r.ok, '移除成功');
    assert.ok(!fs.readFileSync(path.join(repo12, '.gitignore'), 'utf8').includes('debug.log'), '规则行已删除');
    assert.ok((await G.status(repo12)).changed.some((c) => c.file === 'debug.log'), '移除后重新出现在变更列表');

    const miss = await G.removeFromGitignore(repo12, 'never-added.txt');
    assert.ok(!miss.ok, '未命中时报错而不是静默成功');
  });

  await okAsync('pushRemote：可指定远程，无远程时友好报错（不抛异常）', async () => {
    const repo13 = path.join(tmp, 'repo13');
    fs.mkdirSync(repo13);
    await G.initRepo(repo13);
    fs.writeFileSync(path.join(repo13, 'f.txt'), 'x\n');
    await G.commit(repo13, { message: 'init', files: ['f.txt'] });
    // 没有任何远程：即使显式指定了远程名也应回退并给出明确错误
    const r = await G.pushRemote(repo13, { remote: 'nonexistent', force: true });
    assert.ok(!r.ok && /未配置远程/.test(r.error), '无远程时友好报错: ' + r.error);
    await G.addRemote(repo13, { name: 'origin', url: 'https://example.invalid/a.git' });
    await G.addRemote(repo13, { name: 'mirror', url: 'https://example.invalid/b.git' });
    const lr = await G.listRemotes(repo13);
    assert.strictEqual(lr.remotes.length, 2, '配置 2 个远程后列表为 2');
  });

  await okAsync('HTTP 推送按凭证来源选择客户端并锁定目标，超时不自动重发', async () => {
    const repo = path.join(tmp, 'push-routing');
    fs.mkdirSync(repo);
    await G.initRepo(repo);
    fs.writeFileSync(path.join(repo, 'file.txt'), 'push fixture\n');
    assert((await G.commit(repo, { message: 'initial', files: ['file.txt'] })).ok);
    await G.addRemote(repo, { name: 'origin', url: 'https://git.example.test/repo.git' });
    const iso = require('isomorphic-git');
    const native = require('../src/main/git/git-native');
    const { run, info } = native;
    const isoPush = iso.push;
    let called = 0;
    try {
      native.info = async () => ({ git: { available: true } });
      native.run = async (args, opts) => {
        called++;
        assert.deepEqual(args.slice(-2), ['origin', 'refs/heads/main:refs/heads/main']);
        assert(args.includes('http.lowSpeedTime=120'));
        assert(!args.includes('--force'));
        assert.equal(opts.env.GIT_TERMINAL_PROMPT, '0');
        return { ok: false, stderr: 'error: RPC failed; Operation timed out', error: '' };
      };
      iso.push = async () => assert.fail('系统凭证推送不应经过 JS 客户端');
      const result = await G.pushRemote(repo);
      assert.equal(result.code, 'PUSH_TIMEOUT');
      assert.equal(called, 1);

      const auth = { 'git.example.test': { username: 'myide-user', password: 'fixture-token' } };
      iso.push = async ({ onAuth, ref, remoteRef }) => {
        assert.equal(ref, 'refs/heads/main');
        assert.equal(remoteRef, ref);
        assert.deepEqual(await onAuth(), auth['git.example.test']);
      };
      assert((await G.pushRemote(repo, { auth })).ok);
      assert.equal(called, 1);

      // 配置了异名上游远程与分支时，未显式传 remote 应推送到上游目标而不是硬编码 origin/main
      await G.addRemote(repo, { name: 'upstream', url: 'https://git.example.test/team/upstream.git' });
      await iso.setConfig({ fs, dir: repo, path: 'branch.main.remote', value: 'upstream' });
      await iso.setConfig({ fs, dir: repo, path: 'branch.main.merge', value: 'refs/heads/release' });
      native.run = async (args) => {
        called++;
        assert.deepEqual(args.slice(-2), ['upstream', 'refs/heads/main:refs/heads/release']);
        return { ok: true, stdout: '', stderr: '' };
      };
      const upRes = await G.pushRemote(repo);
      assert(upRes.ok && upRes.remote === 'upstream' && upRes.branch === 'release', '应按分支上游推送: ' + JSON.stringify(upRes));
      assert.equal(called, 2);
    } finally {
      native.run = run;
      native.info = info;
      iso.push = isoPush;
    }
  });

  // ---------- 提交事务：勾选集合决定"这次提交带走什么"，但不许动用户的暂存区 ----------
  // 场景来自 M1 需求原文：HEAD A=a0 B=b0；用户在终端 `git add A`（index A=a1）；
  // 工作区 A=a1 B=b1；IDE 只勾 B 提交 → 新 HEAD 里 A 仍是 a0、B 是 b1，且 **A 依然留在暂存区**。
  await okAsync('提交事务：只提交勾选的文件，外部暂存的内容原样保留', async () => {
    const rp = path.join(tmp, 'repo-tx');
    fs.mkdirSync(rp);
    await G.initRepo(rp);
    // ⚠ 每个版本内容长度都不一样：isomorphic-git 的 statusMatrix 对「同尺寸 + 同秒写入」的文件
    //   会命中 stat 缓存而漏报修改（racy-git 场景），测试数据必须避开，否则断言会时过时不过。
    fs.writeFileSync(path.join(rp, 'a.txt'), 'a0\n');
    fs.writeFileSync(path.join(rp, 'b.txt'), 'b0\n');
    await G.commit(rp, { message: 'base', files: ['a.txt', 'b.txt'] });

    fs.writeFileSync(path.join(rp, 'a.txt'), 'a1 staged\n');
    await git.add({ fs, dir: rp, filepath: 'a.txt' });   // 模拟"终端里 git add A"
    fs.writeFileSync(path.join(rp, 'b.txt'), 'b1 in worktree\n');    // B 未暂存

    let st = await G.status(rp);
    const ca = st.changed.find((c) => c.file === 'a.txt');
    const cb = st.changed.find((c) => c.file === 'b.txt');
    assert.ok(ca && ca.inIndexOnly === true, 'a.txt 应标为"整份在暂存区"');
    assert.ok(cb && !cb.inIndexOnly, 'b.txt 不该标为在暂存区，got ' + JSON.stringify(cb));

    const r = await G.commit(rp, { message: 'only b', files: ['b.txt'] });
    assert.strictEqual(r.ok, true, r.error);
    assert.strictEqual(r.restored, 1, '应当有 1 个文件的暂存条目被原样还回');

    assert.strictEqual(await headText(rp, 'a.txt'), 'a0\n', 'HEAD 里的 a.txt 不该被这次提交带走');
    assert.strictEqual(await headText(rp, 'b.txt'), 'b1 in worktree\n', 'HEAD 里的 b.txt 应是工作区那份');
    assert.strictEqual(await indexText(rp, 'a.txt'), 'a1 staged\n', 'a.txt 必须仍留在暂存区且仍是 a1');
    st = await G.status(rp);
    assert.ok(st.changed.find((c) => c.file === 'a.txt'), 'a.txt 提交后仍应显示为暂存中的变更');
    assert.ok(!st.changed.find((c) => c.file === 'b.txt'), 'b.txt 提交后应变干净');
  });

  await okAsync('提交事务：暂存后又改过工作区的文件，还回的是"当时暂存的那一份"', async () => {
    const rp = path.join(tmp, 'repo-tx2');
    fs.mkdirSync(rp);
    await G.initRepo(rp);
    fs.writeFileSync(path.join(rp, 'c.txt'), 'c0\n');
    fs.writeFileSync(path.join(rp, 'd.txt'), 'd0\n');
    await G.commit(rp, { message: 'base', files: ['c.txt', 'd.txt'] });

    fs.writeFileSync(path.join(rp, 'c.txt'), 'c1 staged\n');
    await git.add({ fs, dir: rp, filepath: 'c.txt' });   // 暂存 c1
    fs.writeFileSync(path.join(rp, 'c.txt'), 'c2 in worktree\n');    // 工作区又改成 c2
    fs.writeFileSync(path.join(rp, 'd.txt'), 'd1 in worktree\n');

    const r = await G.commit(rp, { message: 'only d', files: ['d.txt'] });
    assert.strictEqual(r.ok, true, r.error);
    assert.strictEqual(await headText(rp, 'c.txt'), 'c0\n', 'HEAD 的 c.txt 不动');
    assert.strictEqual(await indexText(rp, 'c.txt'), 'c1 staged\n', '还回的是当时暂存的 c1，不是工作区的 c2');
    const st = await G.status(rp);
    const cc = st.changed.find((x) => x.file === 'c.txt');
    assert.ok(cc && cc.status === '*modified', 'c.txt 应是「暂存+未暂存」，got ' + (cc && cc.status));
  });

  // ---------- M3：hunk 级部分提交（拼接 + 真实仓库往返） ----------
  await okAsync('M3 hunk：applyHunkToText 前置校验 + CRLF 保真', async () => {
    const h = {
      oldStart: 2, oldLines: 1, newStart: 2, newLines: 1,
      rows: [{ type: 'del', aText: 'l2', bText: '', aNum: 2, bNum: 0 },
             { type: 'add', aText: '', bText: 'L2', aNum: 0, bNum: 2 }],
    };
    assert.strictEqual(G.applyHunkToText('l1\nl2\nl3\n', h, false).text, 'l1\nL2\nl3\n', '正向拼接');
    assert.strictEqual(G.applyHunkToText('l1\nL2\nl3\n', h, true).text, 'l1\nl2\nl3\n', '反向拼接');
    const bad = G.applyHunkToText('l1\nXX\nl3\n', h, false);
    assert.ok(!bad.ok && /不一致/.test(bad.error), '内容对不上必须拒绝，不能硬改');
    assert.strictEqual(G.applyHunkToText('l1\r\nl2\r\nl3\r\n', h, false).text, 'l1\r\nL2\r\nl3\r\n', 'CRLF 文件写回仍是 CRLF');
    assert.strictEqual(G.applyHunkToText('l1\nl2', h, false).text, 'l1\nL2', '末行无换行也保持无换行');
  });

  await okAsync('M3 hunk：暂存 → 回退 → 取消暂存（真实仓库，双区差异各自成立）', async () => {
    const rp = path.join(tmp, 'repo-hunk');
    fs.mkdirSync(rp);
    assert.ok((await G.initRepo(rp)).ok, 'hunk 夹具仓库初始化失败');
    const base = Array.from({ length: 20 }, (_, i) => 'line ' + (i + 1)).join('\n') + '\n';
    fs.writeFileSync(path.join(rp, 'h.txt'), base);
    const setupCommit = await G.commit(rp, { message: 'base', files: ['h.txt'] });
    assert.ok(setupCommit.ok, 'hunk 夹具基线提交失败: ' + JSON.stringify(setupCommit));
    // 两处改动隔得够远 → 必然切成两块
    fs.writeFileSync(path.join(rp, 'h.txt'), base.replace('line 2\n', 'line 2 CHANGED\n').replace('line 18\n', 'line 18 CHANGED\n'));

    const checkedDiff = (d, label) => {
      assert.ok(!d.error, label + '失败: ' + JSON.stringify(d));
      assert.ok(Array.isArray(d.hunks) && d.snapshot?.snapshotId, label + '缺少可操作快照: ' + JSON.stringify(d));
      return d;
    };
    let du = checkedDiff(await G.diffUnstaged(rp, 'h.txt'), '初始未暂存差异');
    assert.strictEqual(du.hunks.length, 2, '未暂存差异分成 2 块，got ' + du.hunks.length);

    const selection=(d)=>({snapshotId:d.snapshot.snapshotId,hunkId:d.hunks[0].hunkId,operationId:require('crypto').randomUUID()});
    const r1 = await G.stageHunk(rp, 'h.txt', selection(du));           // 只暂存第 1 块
    assert.ok(r1.ok, 'stageHunk 失败: ' + (r1.error || ''));
    let c = (await G.status(rp)).changed.find((x) => x.file === 'h.txt');
    assert.strictEqual(c && c.status, '*modified', '暂存一块后应是「暂存+未暂存」，got ' + (c && c.status));

    const ds = checkedDiff(await G.diffStaged(rp, 'h.txt'), '暂存后的已暂存差异');
    assert.strictEqual(ds.hunks.length, 1, '已暂存差异只剩 1 块，got ' + ds.hunks.length);
    assert.ok(ds.newText.includes('line 2 CHANGED') && !ds.newText.includes('line 18 CHANGED'),
      '已暂存的是第 1 块');
    du = checkedDiff(await G.diffUnstaged(rp, 'h.txt'), '暂存后的未暂存差异');
    assert.strictEqual(du.hunks.length, 1, '未暂存差异只剩 1 块，got ' + du.hunks.length);
    assert.ok(du.oldText.includes('line 2 CHANGED'), '未暂存差异的基线是 index（已含第 1 块）');

    const rv = await G.revertHunk(rp, 'h.txt', selection(du));          // 回退第 2 块（只动工作区）
    assert.ok(rv.ok, 'revertHunk 失败: ' + (rv.error || ''));
    const wt = fs.readFileSync(path.join(rp, 'h.txt'), 'utf8');
    assert.ok(wt.includes('line 18') && !wt.includes('line 18 CHANGED'), '工作区第 2 块已回退');
    assert.ok(wt.includes('line 2 CHANGED'), '工作区第 1 块保持（与 index 一致）');

    const wtBefore = fs.readFileSync(path.join(rp, 'h.txt'), 'utf8');
    const ru = await G.unstageHunk(rp, 'h.txt', selection(checkedDiff(await G.diffStaged(rp,'h.txt'), '回退后的已暂存差异'))); // 取消暂存第 1 块
    assert.ok(ru.ok, 'unstageHunk 失败: ' + (ru.error || ''));
    c = (await G.status(rp)).changed.find((x) => x.file === 'h.txt');
    assert.ok(!c || c.status === 'modified', '取消暂存后回到「未暂存」，got ' + (c && c.status));
    assert.strictEqual(fs.readFileSync(path.join(rp, 'h.txt'), 'utf8'), wtBefore,
      '取消暂存只动 index，工作区一个字节都不该变');
    assert.ok(wtBefore.includes('line 2 CHANGED'), '取消暂存后工作区仍保留那处改动（回到未暂存而已）');
  });

  // ---------- M4：分支工作流（merge / rebase / 操作状态机 / 冲突解决）----------
  // ⚠ 走**本机 git**（isomorphic-git 没有 merge/rebase）。没装 git 就跳过并说明，不算失败
  //   —— 本机 git 是软依赖，这条测试同理。
  const NATIVE = require('../src/main/git/git-native');
  const ninfo = await NATIVE.probe(true);
  if (!ninfo.available) {
    console.log('  SKIP M4 分支工作流（未检测到本机 git，合并/变基能力不可用）');
  } else {
    // 造一个「两边都改了同一个文件」的仓库：base → feat 分支改 a.txt → main 也改 a.txt
    const mkConflictRepo = async (tag) => {
      const rp = path.join(tmp, 'repo-' + tag);
      fs.mkdirSync(rp);
      await G.initRepo(rp);
      await G.setUserConfig(rp, { name: 'm4', email: 'm4@example.com' });
      fs.writeFileSync(path.join(rp, 'a.txt'), 'base\n');
      await G.commit(rp, { message: 'base', files: ['a.txt'] });
      await G.createBranch(rp, 'feat');
      fs.writeFileSync(path.join(rp, 'a.txt'), 'feat\n');
      await G.commit(rp, { message: 'feat', files: ['a.txt'] });
      await G.checkout(rp, 'main');
      fs.writeFileSync(path.join(rp, 'a.txt'), 'main\n');
      await G.commit(rp, { message: 'main', files: ['a.txt'] });
      return rp;
    };

    await okAsync('M4 状态机：NORMAL → merge 冲突 → MERGING → 解决 → continue → NORMAL', async () => {
      const rp = await mkConflictRepo('merge');
      assert.strictEqual((await NATIVE.opState(rp)).state, 'NORMAL', '起始应是 NORMAL');

      const m = await NATIVE.merge(rp, 'feat');
      // ⚠ merge 冲突不是"失败"：git 退出码非 0，但仓库进入了 MERGING 状态 → 应当是 ok + conflict
      // ⚠ 失败信息要带上整个返回（这台机器偶发"冲突被误判成失败"，只打 error 时它是空的）
      assert.ok(m.ok, 'merge 不该被当成失败: ' + JSON.stringify(m).slice(0, 200));
      assert.strictEqual(m.conflict, true, '应报冲突');
      assert.strictEqual(m.state.state, 'MERGING', '状态应变成 MERGING');
      assert.strictEqual(m.state.target, 'feat', 'MERGE_MSG 里应还原出被合并的分支名');

      const cf = await NATIVE.conflicts(rp);
      assert.ok(cf.ok, cf.error);
      assert.deepStrictEqual(cf.files.map((f) => f.file), ['a.txt'], '冲突文件是 a.txt');
      assert.strictEqual(cf.files[0].resolved, false, '还没解决');

      const sides = await NATIVE.conflictSides(rp, 'a.txt');
      assert.strictEqual(sides.base, 'base\n', '共同祖先');
      assert.strictEqual(sides.ours, 'main\n', 'merge 时 ours = 当前分支');
      assert.strictEqual(sides.theirs, 'feat\n', 'merge 时 theirs = 被合并进来的');

      const rs = await NATIVE.resolveFile(rp, 'a.txt', 'ours');
      assert.ok(rs.ok, 'resolveFile 失败: ' + (rs.error || ''));
      assert.strictEqual((await NATIVE.conflicts(rp)).files.length, 0, '解决后不再有未合并条目');

      const c = await NATIVE.continueOp(rp);
      assert.ok(c.ok, 'continue 失败: ' + (c.error || ''));
      assert.strictEqual((await NATIVE.opState(rp)).state, 'NORMAL', 'continue 后回到 NORMAL');
      assert.ok(fs.readFileSync(path.join(rp, 'a.txt'), 'utf8').includes('main'),
        '选了 ours → 文件内容应是当前分支那一份');
    });

    await okAsync('M4 状态机：rebase 冲突 → REBASING → abort → NORMAL（且回到 rebase 之前）', async () => {
      const rp = await mkConflictRepo('rebase');
      const before = fs.readFileSync(path.join(rp, 'a.txt'), 'utf8');
      const rb = await NATIVE.rebase(rp, 'feat');
      assert.ok(rb.ok, 'rebase 不该被当成失败: ' + JSON.stringify(rb).slice(0, 200));
      assert.strictEqual(rb.conflict, true, '应报冲突');
      const st = await NATIVE.opState(rp);
      assert.strictEqual(st.state, 'REBASING', '状态应变成 REBASING');
      assert.strictEqual(st.target, 'main', 'head-name 应是正在被 rebase 的分支');
      assert.ok(st.step && st.total, '应读出进度: ' + st.step + '/' + st.total);

      // ⚠ rebase 时 ours/theirs 的语义与 merge **相反**：ours = 新基底，theirs = 正在重放的提交
      const sides = await NATIVE.conflictSides(rp, 'a.txt');
      assert.strictEqual(sides.ours, 'feat\n', 'rebase 时 ours = 新基底（feat）');
      assert.strictEqual(sides.theirs, 'main\n', 'rebase 时 theirs = 正在重放的提交（main）');

      const ab = await NATIVE.abortOp(rp);
      assert.ok(ab.ok, 'abort 失败: ' + (ab.error || ''));
      assert.strictEqual((await NATIVE.opState(rp)).state, 'NORMAL', 'abort 后回到 NORMAL');
      // ⚠ 比内容要剥掉 \r：本机 core.autocrlf 生效时，git 检出会把 LF 写成 CRLF，
      //   "内容一样"不等于"字节一样"（比字节会在别的机器上莫名其妙红）
      const norm = (s) => String(s).replace(/\r\n/g, '\n');
      assert.strictEqual(norm(fs.readFileSync(path.join(rp, 'a.txt'), 'utf8')), norm(before),
        'abort 应回到 rebase 之前的内容');
    });

    await okAsync('M4 状态机：没有进行中的操作时 continue / skip / abort 都明确拒绝', async () => {
      const rp = path.join(tmp, 'repo-idle');
      fs.mkdirSync(rp);
      await G.initRepo(rp);
      for (const fn of ['continueOp', 'skipOp', 'abortOp']) {
        const r = await NATIVE[fn](rp);
        assert.strictEqual(r.ok, false, fn + ' 在 NORMAL 下不该成功');
        assert.ok(/没有进行中的 Git 操作/.test(r.error || ''), fn + ' 的错误文案应说明原因，got: ' + r.error);
      }
    });

    await okAsync('M4 收尾：可编辑合并结果 —— resolveCustom 写回的是手工拼的那一份', async () => {
      const rp = await mkConflictRepo('custom');
      await NATIVE.merge(rp, 'feat');
      const r = await NATIVE.resolveCustom(rp, 'a.txt', 'merged by hand\n');
      assert.ok(r.ok, 'resolveCustom 失败: ' + (r.error || ''));
      const norm = (s) => String(s).replace(/\r\n/g, '\n');
      assert.strictEqual(norm(fs.readFileSync(path.join(rp, 'a.txt'), 'utf8')), 'merged by hand\n',
        '文件内容应是手工拼的那一份（不是 ours 也不是 theirs）');
      const cf = await NATIVE.conflicts(rp);
      assert.ok(cf.ok && cf.files.length === 0, '写回 + add 后冲突清零');
      const c = await NATIVE.continueOp(rp);
      assert.ok(c.ok, 'continue 失败: ' + (c.error || ''));
      const h = await NATIVE.run(['show', 'HEAD:a.txt'], { cwd: rp, env: NATIVE.NO_EDIT });
      assert.strictEqual(norm(h.stdout), 'merged by hand\n', '手工合并结果真的进了提交');
    });

    // ---- pull 策略：用本地 bare 仓库当 origin（不需要网络，命令行语义完全一致）----
    // ⚠ 本机偶发：临时目录里的 bare 仓库会被扫描/短暂占用，push 刚写完 "To <url>" 就失败。
    //   这是只读-幂等的本地操作，失败重试一次比让整轮测试假红好；失败信息要带 stdout
    //   （git push 的进度与结论常常一个在 stderr、一个在 stdout，只打 stderr 会看不出原因）。
    const runGit = async (cwd, args, tries = 2) => {
      let r = null;
      for (let i = 0; i < tries; i++) {
        r = await NATIVE.run(args, { cwd, env: NATIVE.NO_EDIT });
        if (r.ok) return r;
        await new Promise((res) => setTimeout(res, 400));
      }
      assert.ok(false, 'git ' + args.join(' ') + ' 失败: '
        + [(r.stderr || '').trim(), (r.stdout || '').trim(), r.error].filter(Boolean).join(' | ').slice(0, 400));
      return r;
    };
    await okAsync('M4 收尾：pull 策略 —— ff-only 拒绝分叉 / rebase 线性 / merge 建合并提交', async () => {
      const bare = path.join(tmp, 'origin.git');
      fs.mkdirSync(bare);
      await NATIVE.run(['init', '--bare', '--initial-branch=main', bare], { env: NATIVE.NO_EDIT });
      const A = path.join(tmp, 'pull-A');
      fs.mkdirSync(A);
      await G.initRepo(A);
      await G.setUserConfig(A, { name: 'pull', email: 'pull@example.com' });
      fs.writeFileSync(path.join(A, 'a0.txt'), 'base\n');
      await G.commit(A, { message: 'base', files: ['a0.txt'] });
      await runGit(A, ['remote', 'add', 'origin', bare]);
      await runGit(A, ['push', '-u', 'origin', 'main']);
      // B 克隆，往上推一个提交（改 b.txt，避免和 A 的改动冲突）
      const B = path.join(tmp, 'pull-B');
      await runGit(tmp, ['clone', '--branch', 'main', bare, B]);
      await G.setUserConfig(B, { name: 'pull', email: 'pull@example.com' });
      fs.writeFileSync(path.join(B, 'b1.txt'), 'from B\n');
      await G.commit(B, { message: 'B: b1', files: ['b1.txt'] });
      await runGit(B, ['push', 'origin', 'main']);

      // ① A 也提交一个 → 两边分叉 → ff-only 必须明确拒绝（而不是悄悄合并）
      fs.writeFileSync(path.join(A, 'a1.txt'), 'from A\n');
      await G.commit(A, { message: 'A: a1', files: ['a1.txt'] });
      const ff = await G.pullRemote(A, { strategy: 'ff-only' });
      assert.strictEqual(ff.ok, false, '分叉时 ff-only 不该成功');
      assert.ok(ff.code === 'DIVERGED' && /双方都有新提交/.test(ff.error || ''), '拒绝文案和类型要说清原因: ' + ff.error);

      // ② rebase：本地提交重放上去，历史保持线性
      const rb = await G.pullRemote(A, { strategy: 'rebase' });
      assert.ok(rb.ok && !rb.conflict, 'rebase 拉取失败: ' + (rb && rb.error));
      assert.strictEqual(fs.existsSync(path.join(A, 'b1.txt')), true, '远程的 b1.txt 应该进来了');
      const log1 = (await runGit(A, ['log', '--format=%s', 'main'])).stdout;
      assert.ok(!log1.includes('Merge'), 'rebase 不该产生合并提交: ' + log1);

      // ③ merge：再来一轮分叉，这次应建合并提交（冲突留给冲突流程，这里两文件不相交）
      await runGit(B, ['pull', '--quiet', 'origin', 'main']);
      fs.writeFileSync(path.join(B, 'b2.txt'), 'from B 2\n');
      await G.commit(B, { message: 'B: b2', files: ['b2.txt'] });
      await runGit(B, ['push', 'origin', 'main']);
      fs.writeFileSync(path.join(A, 'a2.txt'), 'from A 2\n');
      await G.commit(A, { message: 'A: a2', files: ['a2.txt'] });
      const mg = await G.pullRemote(A, { strategy: 'merge' });
      assert.ok(mg.ok && !mg.conflict, 'merge 拉取失败: ' + (mg && mg.error));
      const log2 = (await runGit(A, ['log', '--format=%s', 'main'])).stdout;
      assert.ok(log2.includes('Merge'), 'merge 策略应产生合并提交: ' + log2);
      assert.strictEqual(fs.existsSync(path.join(A, 'b2.txt')), true, '远程的 b2.txt 应该进来了');

    await okAsync('远程状态：反斜杠 remote 不写坏 config；refs/remotes 不落地时 ahead/behind 与 push 预览仍算得出来', async () => {
      // 🔴 两条都是 2026-09-28 实测踩出来的：
      //   ① addRemote 把 `C:\...` 原样写进 .git/config → git config 的 `\` 是转义符 →
      //      所有原生 git 命令报 `bad config line N`（status/push/merge/钩子全挂）。
      //   ② 本机 git.exe 写不进 refs/remotes/** → fetch 明明成功但 origin/main 不存在 →
      //      ahead/behind 恒为 null、push 预览把已推送的也算进去（还标 first:true）。
      const bare = path.join(tmp, 'ab-bare.git');
      await runGit(tmp, ['init', '--bare', '--initial-branch=main', bare]);
      const A = path.join(tmp, 'ab-A');
      fs.mkdirSync(A);
      await G.initRepo(A);
      await G.setUserConfig(A, { name: 'ab', email: 'ab@example.com' });
      fs.writeFileSync(path.join(A, 'a.txt'), '1\n');
      await G.commit(A, { message: 'c1', files: ['a.txt'] });

      // ① 故意用**反斜杠**（本机原生路径就是这种）→ 应被规范成正斜杠再落盘
      await G.addRemote(A, { name: 'origin', url: bare });
      const urlLine = fs.readFileSync(path.join(A, '.git', 'config'), 'utf8')
        .split('\n').find((l) => /\burl\s*=/.test(l)) || '';
      assert.ok(urlLine.indexOf('\\') < 0, 'config 里不能有未转义的反斜杠（会让原生 git 报 bad config line）: ' + urlLine);
      const st = await runGit(A, ['status', '--porcelain']);
      assert.strictEqual(st.ok, true, '原生 git status 不该被坏 config 打断: ' + (st.stderr || '').trim().split('\n')[0]);

      // ② 同步状态
      await runGit(A, ['push', '-q', '-u', 'origin', 'main']);
      await runGit(A, ['fetch', 'origin']);
      const ab0 = await G.aheadBehind(A);
      assert.strictEqual(ab0.ahead, 0, '同步时 ahead=0: ' + JSON.stringify(ab0));
      assert.strictEqual(ab0.behind, 0, '同步时 behind=0: ' + JSON.stringify(ab0));

      // ③ 本地领先一个 → ahead=1 且 **behind=0**（曾把整段历史数成 behind）
      fs.writeFileSync(path.join(A, 'a.txt'), '2\n');
      await G.commit(A, { message: 'c2', files: ['a.txt'] });
      const ab1 = await G.aheadBehind(A);
      assert.strictEqual(ab1.ahead, 1, '本地领先 1: ' + JSON.stringify(ab1));
      assert.strictEqual(ab1.behind, 0, '不该把整段历史数成 behind: ' + JSON.stringify(ab1));
      const pc = await G.listPushCommits(A);
      assert.strictEqual(pc.count, 1, 'push 预览只该列未推送的那一个: ' + JSON.stringify({ count: pc.count, first: pc.first }));
      assert.strictEqual(pc.first, false, '推过一次了 → 不该再标 first');

      // ④ upstream：config 的 branch.<name>.remote/merge 才是权威来源（不依赖 refs/remotes 落地）
      const br = await G.branches(A);
      assert.strictEqual(br.upstream, 'origin/main', 'upstream 应读得到: ' + JSON.stringify(br.upstream));
      const su = await NATIVE.setUpstream(A, 'origin/main');
      assert.ok(su.ok, 'setUpstream 失败: ' + (su.error || ''));
      const uu = await NATIVE.unsetUpstream(A);
      assert.ok(uu.ok, 'unsetUpstream 失败: ' + (uu.error || ''));
    });

    await okAsync('M5：提交前检查 —— 用户命令按顺序跑、失败即停；hook 走 git 自己跑', async () => {
      const rp = path.join(tmp, 'repo-precommit');
      fs.mkdirSync(rp);
      await G.initRepo(rp);
      await G.setUserConfig(rp, { name: 'pc', email: 'pc@example.com' });
      const norm = (x) => String(x).replace(/\r\n/g, '\n').trim();

      // ① 没有 hook 时不算失败（skipped）
      let r = await NATIVE.precommitRun(rp, { runHooks: true, commands: [] });
      assert.strictEqual(r.ok, true, '没有 hook 不该失败');
      assert.ok(r.results[0].skipped, '标记为跳过: ' + JSON.stringify(r.results[0]));

      // ② 用户命令：成功 → 继续跑下一条；失败 → 立即停（后面的不该被执行）
      r = await NATIVE.precommitRun(rp, { runHooks: false, commands: [
        { name: '第一步', cmd: 'echo one' },
        { name: '第二步', cmd: 'echo two && exit 7' },
        { name: '第三步', cmd: 'echo three' },
      ] });
      assert.strictEqual(r.ok, false, '有命令失败 → 整体不通过');
      assert.strictEqual(r.results.length, 2, '失败即停（第三条没跑）: ' + r.results.map((x) => x.name).join(','));
      assert.ok(norm(r.results[0].out).includes('one'), '第一条的输出拿到了');
      assert.strictEqual(r.results[1].code, 7, '退出码透传: ' + r.results[1].code);

      // ③ 真的写一个 pre-commit 钩子（交给 git 自己跑，Windows 下由 git 找 sh）
      const hookFile = path.join(rp, '.git', 'hooks', 'pre-commit');
      fs.writeFileSync(hookFile, '#!/bin/sh\necho "hook: 检查中"\nexit 1\n');
      r = await NATIVE.precommitRun(rp, { runHooks: true, commands: [{ name: '不该跑', cmd: 'echo nope' }] });
      assert.strictEqual(r.ok, false, 'hook 非 0 → 不通过');
      assert.ok(/hook: 检查中/.test(r.results[0].out), 'hook 输出被捕获: ' + JSON.stringify(r.results[0].out));
      assert.strictEqual(r.results.length, 1, 'hook 失败即停，后面的命令不跑');
      // 钩子改成 0 → 通过
      fs.writeFileSync(hookFile, '#!/bin/sh\nexit 0\n');
      r = await NATIVE.precommitRun(rp, { runHooks: true, commands: [] });
      assert.strictEqual(r.ok, true, 'hook 返回 0 → 通过');
    });

    await okAsync('M5：TODO 扫描 —— 命中带行号，大文件 / 二进制不动', async () => {
      const rp = path.join(tmp, 'repo-todo');
      fs.mkdirSync(rp);
      await G.initRepo(rp);
      fs.writeFileSync(path.join(rp, 'a.js'), 'const x = 1;\n// TODO: 改成配置\n// FIXME 这里有问题\nconst y = 2;\n');
      fs.writeFileSync(path.join(rp, 'b.js'), 'nothing here\n');
      fs.writeFileSync(path.join(rp, 'bin.dat'), Buffer.from([0x00, 0x01, 0x54, 0x4f, 0x44, 0x4f]));
      const r = await NATIVE.scanTodo(rp, ['a.js', 'b.js', 'bin.dat', '不存在.js'], ['TODO', 'FIXME']);
      assert.strictEqual(r.ok, true, r.error);
      assert.strictEqual(r.hits.length, 2, '两个命中: ' + JSON.stringify(r.hits));
      assert.strictEqual(r.hits[0].file, 'a.js');
      assert.strictEqual(r.hits[0].line, 2, '行号要对得上: ' + r.hits[0].line);
      assert.strictEqual(r.hits[0].kind, 'TODO', '关键字识别');
      assert.strictEqual(r.hits[1].line, 3, '第二个命中的行号');
      assert.ok(!r.hits.some((h) => h.file === 'bin.dat'), '含 NUL 的二进制不扫');
      // 关键字可配：只扫 FIXME 时只剩一条
      const r2 = await NATIVE.scanTodo(rp, ['a.js'], ['FIXME']);
      assert.strictEqual(r2.hits.length, 1, '关键字可配: ' + JSON.stringify(r2.hits));
    });

    // ---------- checkout 走原生（2026-09-28）----------
    // 背景：isomorphic-git 不实现 core.autocrlf 归一化，拿工作区磁盘字节直接算 sha1 → autocrlf 仓库里
    // 每个 CRLF 文件都被算成"已修改" → 切换分支抛 CheckoutConflictError 报一串**没动过**的文件
    // （实测本仓 13 个：git-service.js / main.js / renderer/* …），而 `git status` 干干净净。
    await okAsync('checkout：autocrlf 仓库（LF 提交 + CRLF 工作区）能正常切换，真有改动仍被拦', async () => {
      // ① 路由：这条通道必须注册原生实现，否则又退回 isomorphic 的误报路径
      const spec = require('../src/main/git/git-ops').find((s) => s.ch === 'checkout');
      assert.strictEqual(spec.native, 'checkout', 'checkout 必须走原生（isomorphic 认不出 autocrlf）');

      const rp = path.join(tmp, 'repo-checkout-crlf');
      fs.mkdirSync(rp);
      // ⚠ 夹具必须"和真实仓库同构"：**index/HEAD 由原生 git 自己写**。
      //   用 isomorphic 提交的话，index 里记的 stat 是 LF 那份的 size，磁盘换成 CRLF 后对不上 →
      //   连**原生 git 自己**都会保守报"有本地改动"（实测 update-index --refresh 都刷不掉）。
      //   那不是用户遇到的场景：真实仓库的 index 是 git 检出时写的，stat 本来就是 CRLF 那份。
      const g = (args) => NATIVE.run(args, { cwd: rp, env: NATIVE.NO_EDIT });
      await g(['init', '-q', '-b', 'main']);
      await g(['config', 'user.name', 'c']);
      await g(['config', 'user.email', 'c@example.com']);
      await g(['config', 'core.autocrlf', 'true']);
      fs.writeFileSync(path.join(rp, 'a.txt'), 'l1\nl2\n');
      await g(['add', '--', 'a.txt']);
      await g(['commit', '-q', '-m', 'base']);
      await g(['checkout', '-q', '-b', 'feat']);
      fs.writeFileSync(path.join(rp, 'a.txt'), 'l1\nl2\nl3\n');
      await g(['add', '--', 'a.txt']);
      await g(['commit', '-q', '-m', 'feat']);

      // 复现 autocrlf 检出后的真实状态：删掉再从 index 检出 → 磁盘是 CRLF、index 的 stat 由 git 自己记
      fs.unlinkSync(path.join(rp, 'a.txt'));
      await g(['checkout', '--', 'a.txt']);
      const disk = fs.readFileSync(path.join(rp, 'a.txt'), 'utf8');
      assert.ok(disk.includes('\r\n'), '夹具前提：工作区应该是 CRLF: ' + JSON.stringify(disk));
      assert.strictEqual((await g(['status', '--porcelain'])).stdout.trim(), '',
        '夹具前提：这种状态下原生 git 必须认为干净（否则夹具建模错了）');

      // ③ 切换。isomorphic 在这个状态下会抛 CheckoutConflictError 报一串没动过的文件
      const r = await NATIVE.checkout(rp, 'main');
      assert.ok(r.ok, 'CRLF 工作区下切换分支不该失败: ' + (r.error || ''));
      assert.strictEqual((await g(['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim(), 'main', 'HEAD 应指向 main');
      const after = fs.readFileSync(path.join(rp, 'a.txt'), 'utf8').replace(/\r\n/g, '\n');
      assert.strictEqual(after, 'l1\nl2\n', '切换后工作区是 main 那一版: ' + JSON.stringify(after));

      // ④ 反向护栏：真的改了内容必须拦住，且工作区一个字节都不许动（不能为了"能过"就覆盖用户改动）
      fs.writeFileSync(path.join(rp, 'a.txt'), '真改了\n');
      const bad = await NATIVE.checkout(rp, 'feat');
      assert.strictEqual(bad.ok, false, '有未提交改动时必须拒绝切换');
      assert.strictEqual(fs.readFileSync(path.join(rp, 'a.txt'), 'utf8'), '真改了\n', '被拒绝时工作区必须原样');

      // ⑤ 参数注入：`-` 开头的 ref 不能被当选项传下去
      const inj = await NATIVE.checkout(rp, '-f');
      assert.strictEqual(inj.ok, false, '`-f` 这种 ref 必须被白名单挡掉');
    });

      // ④ 同步状态下再拉一次（merge / rebase 都应"无事可做"且成功，不产生空提交）
      const again = await G.pullRemote(A, { strategy: 'rebase' });
      assert.ok(again.ok && !again.conflict, '同步状态 rebase 拉取失败: ' + (again && again.error));
      const again2 = await G.pullRemote(A, { strategy: 'merge' });
      assert.ok(again2.ok && !again2.conflict, '同步状态 merge 拉取失败: ' + (again2 && again2.error));
      // （默认 strategy='ff' 只支持 http(s) 远程 —— 本地 bare 路径 isomorphic 不认，
      //   故不在本用例覆盖；它由下面那条「ff 快进必须真的落盘」用本地 http 服务单独覆盖。）
    });

    // ---------- pull(ff)：快进必须真的落盘（2026-09-30 用户现场）----------
    // 症状：用户在应用里点「拉取（快进）」，提示成功、远端提交也进来了，但工作区文件还是旧的，
    //   提交窗口冒出一屏"更改"（本机实测 10 项：6 个 CRLF 文件 + 被删的文档 + 2 个 LF 文件），
    //   全是 HEAD 与工作区快照的差集，没有一项是用户改的。
    // 根因：isomorphic 的 `git.pull` = `_merge` → `_checkout`。它的快进分支**只写 ref、
    //   不碰工作区**（node_modules/isomorphic-git/index.cjs 的 `_merge`：writeRef 后直接 return），
    //   落盘全靠后面那次 `_checkout`；而那个 checkout 不认 core.autocrlf（见 git-native.js 的
    //   checkout 注释），在「LF 提交 + CRLF 工作区」的仓库里把每个 CRLF 文件都算成"有本地改动"
    //   → 抛 CheckoutConflictError。于是 refs 前进、工作区留在旧版本。
    // 修法：fetch 仍走 isomorphic（应用弹窗里存的凭证只在那条路上认），
    //   落盘那一步交给原生 git —— 它先做行尾归一化再比对，且拒绝发生在移动 ref **之前**。
    await okAsync('pull：ff 快进必须真的落盘（autocrlf 仓库不再"refs 走了、工作区没走"）', async () => {
      const http = require('http');
      const { spawn } = require('child_process');
      // 本地 git http-backend：isomorphic-git 只认 http(s)，用文件路径当 origin 走不到这条路径
      const serveGitHttp = (rootDir, project) => new Promise((resolve) => {
        const server = http.createServer((req, res) => {
          const u = new URL(req.url, 'http://127.0.0.1');
          const cgi = spawn('git', ['http-backend'], {
            env: Object.assign({}, process.env, {
              GIT_PROJECT_ROOT: rootDir, GIT_HTTP_EXPORT_ALL: '1',
              PATH_INFO: u.pathname, QUERY_STRING: u.search.replace(/^\?/, ''),
              REQUEST_METHOD: req.method, CONTENT_TYPE: req.headers['content-type'] || '',
              REMOTE_ADDR: '127.0.0.1', SERVER_PROTOCOL: 'HTTP/1.1',
            }),
          });
          req.pipe(cgi.stdin);
          let buf = Buffer.alloc(0), sent = false;
          cgi.stdout.on('data', (c) => {
            if (sent) return res.write(c);
            buf = Buffer.concat([buf, c]);
            const i = buf.indexOf('\r\n\r\n');
            if (i < 0) return;
            let status = 200;
            for (const line of buf.slice(0, i).toString('utf8').split('\r\n')) {
              const s = line.match(/^Status:\s*(\d+)/i);
              if (s) { status = parseInt(s[1], 10); continue; }
              const h = line.match(/^([^:]+):\s*(.*)$/);
              if (h) res.setHeader(h[1], h[2]);
            }
            sent = true; res.writeHead(status); res.write(buf.slice(i + 4));
          });
          cgi.stdout.on('end', () => res.end());
        });
        server.listen(0, '127.0.0.1', () => resolve({
          url: `http://127.0.0.1:${server.address().port}/${project}`,
          close: () => server.close(),
        }));
      });

      const bare2 = path.join(tmp, 'ff-origin.git');
      fs.mkdirSync(bare2);
      await NATIVE.run(['init', '--bare', '--initial-branch=main', bare2], { env: NATIVE.NO_EDIT });
      const seed = path.join(tmp, 'ff-seed');
      fs.mkdirSync(seed);
      await G.initRepo(seed);
      await G.setUserConfig(seed, { name: 'ff', email: 'ff@example.com' });
      fs.writeFileSync(path.join(seed, 'a.txt'), 'l1\nl2\n');
      fs.writeFileSync(path.join(seed, 'b.txt'), 'keep\n');
      await G.commit(seed, { message: 'base', files: ['a.txt', 'b.txt'] });
      await runGit(seed, ['remote', 'add', 'origin', bare2]);
      await runGit(seed, ['push', '-q', 'origin', 'main']);
      await runGit(bare2, ['update-server-info']);

      // 🔴 夹具的两个关键条件（少一个就复现不出来，实测踩过 —— 第一版夹具两条都不满足，
      //    旧代码照样通过，是条假绿测试）：
      //   ① `core.autocrlf` 只能在**全局**配置里。isomorphic-git 只读仓库**本地** config
      //      （node_modules/isomorphic-git 的 `GitConfigManager`：注释明写"目前只能读写本地 $GIT_DIR/config"），
      //      所以本地一写 autocrlf，它就会自己做归一化、不再误判 —— bug 被"治"没了。
      //      真实机器上它正好只在 ~/.gitconfig（本仓 .git/config 里没有），踩中。
      //   ② 文件的 stat 必须与 index 记录**不一致**。isomorphic 的 `compareStats` 在 stat
      //      吻合时直接信 index 里的 oid（不读盘、不哈希）；只有 stat 对不上才会去读盘重算，
      //      这时才轮到"CRLF 字节 vs LF blob"的误判。真实仓库里文件被编辑器/检出程序写过，
      //      stat 早就变了 —— 所以这条测试必须显式制造一次 stat 失效（删掉再 checkout 恢复）。
      const gcfg = path.join(tmp, 'ff-global-gitconfig');
      fs.writeFileSync(gcfg, '[core]\n\tautocrlf = true\n[user]\n\tname = ff\n\temail = ff@example.com\n');
      const genv = Object.assign({}, NATIVE.NO_EDIT, { GIT_CONFIG_GLOBAL: gcfg });
      const nrun = (cwd, args) => NATIVE.run(args, { cwd, env: genv });

      const srv = await serveGitHttp(tmp, 'ff-origin.git');
      // pullRemote 内部的原生 merge 走 git-native 的 run()，它叠加的是 process.env → 这里临时挂上
      const savedGlobalCfg = process.env.GIT_CONFIG_GLOBAL;
      process.env.GIT_CONFIG_GLOBAL = gcfg;
      try {
        // 本地仓库：与远端同源（从 seed 克隆；走 http 克隆会因 isomorphic 的 fetch 不建本地分支
        // 而变成两条无关历史，实测报 "refusing to merge unrelated histories"），再把 origin 指到 http 服务
        const local = path.join(tmp, 'ff-local');
        await nrun(tmp, ['clone', '-q', '--branch', 'main', seed, local]);
        await nrun(local, ['remote', 'set-url', 'origin', srv.url]);
        const disk0 = fs.readFileSync(path.join(local, 'a.txt'), 'utf8');
        assert.ok(disk0.includes('\r\n'), '夹具前提①：工作区应是 CRLF: ' + JSON.stringify(disk0));
        assert.strictEqual((await nrun(local, ['config', '--local', '--get', 'core.autocrlf'])).stdout.trim(), '',
          '夹具前提①：core.autocrlf 必须**不在**本地配置里（只在全局），否则 isomorphic 会自己归一化');
        assert.strictEqual((await nrun(local, ['status', '--porcelain'])).stdout.trim(), '',
          '夹具前提：拉取前原生 git 必须认为干净（否则夹具建模错了）');

        // 制造 stat 失效：删掉再从 index 恢复（真实仓库里是编辑器/检出写出的新 mtime）
        fs.unlinkSync(path.join(local, 'a.txt'));
        await nrun(local, ['checkout', '--', 'a.txt']);
        // ⚠ 2026-09-29 复测：`unlink + checkout` **已经不足以**让 stat 对不上了 ——
        //   本机（NTFS + 较新 Node）删除后立刻重建的文件，mtime 与 .git/index 的写入时刻
        //   落在**同一毫秒**，于是 isomorphic 的 compareStats 判定"stat 吻合"、直接信 index 里的
        //   oid，根本不去读盘重算 → 前提② 不成立（实测 matrix=[["a.txt",1,1,1]]）。
        //   曾经它成立是因为 checkout 写文件必然晚于 index 落盘；现在这个时序不再可靠。
        //   改成**显式**把 mtime 推后（等价于"编辑器保存过这个文件"），把前提重新钉死。
        const aAbs = path.join(local, 'a.txt');
        const future = new Date(Date.now() + 2000);
        fs.utimesSync(aAbs, future, future);
        const mis = await git.statusMatrix({ fs, dir: local });
        const aRow = mis.find((r) => r[0] === 'a.txt');
        assert.ok(aRow && aRow[2] !== aRow[1],
          '夹具前提②：isomorphic 必须把这份 CRLF 工作区误判成已修改（这正是不落盘的根因），matrix=' + JSON.stringify(aRow));

        // 远端前进：改的正是那个被误判的 CRLF 文件
        fs.writeFileSync(path.join(seed, 'a.txt'), 'l1\nl2\nl3\n');
        await G.commit(seed, { message: 'remote: a.txt +l3', files: ['a.txt'] });
        await runGit(seed, ['push', '-q', 'origin', 'main']);

        const r = await G.pullRemote(local, { strategy: 'ff' });
        assert.ok(r.ok, 'ff 拉取应成功（旧实现会抛 CheckoutConflictError 并把工作区留在旧版本）: ' + (r && r.error));

        // ① 工作区必须真的拿到新内容（旧实现只动 ref，这里会停在 l1\r\nl2\r\n）
        const disk1 = fs.readFileSync(path.join(local, 'a.txt'), 'utf8');
        assert.strictEqual(disk1.replace(/\r\n/g, '\n'), 'l1\nl2\nl3\n',
          'ff 拉取后工作区必须是远端那一版（refs 走了、工作区没走 = 本次修的 bug）: ' + JSON.stringify(disk1));
        // ② 不许留下一屏假改动 —— 这正是用户看到的症状
        const st = await G.status(local);
        assert.deepStrictEqual((st.changed || []).map((c) => c.file), [],
          'ff 拉取后不该有任何"更改": ' + JSON.stringify((st.changed || []).map((c) => [c.file, c.status])));
        assert.strictEqual((await nrun(local, ['status', '--porcelain'])).stdout.trim(), '',
          '原生 git 也应认为干净');
      } finally {
        if (savedGlobalCfg === undefined) delete process.env.GIT_CONFIG_GLOBAL;
        else process.env.GIT_CONFIG_GLOBAL = savedGlobalCfg;
        srv.close();
      }
    });
  }

  // ---------- status：走查失败时重试一次 ----------
  // 真实现场：工作区正被改写（自检里挪夹具目录 / 自动刷新 0 延迟）时矩阵走查会偶发抛
  // InternalError，表现是 changed=[] + tracked=[] —— 提交窗口空列表、文件树状态色全丢、
  // 「只看 Git 文件」把整棵树清空。status 只读幂等 → 必须重试，不能把"读失败"当成"没有变更"。
  // 注入原生状态命令失败；旧 statusMatrix stat 缓存不能作为可信回落。
  await okAsync('status：矩阵走查偶发抛错时重试一次（不把读失败当成没有变更）', async () => {
    const repo = path.join(tmp, 'repo-status-retry');
    fs.mkdirSync(repo);
    assert.ok((await G.initRepo(repo)).ok, '状态重试夹具初始化失败');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
    const setupCommit = await G.commit(repo, { message: 'init', files: ['a.txt'] });
    assert.ok(setupCommit.ok, '状态重试夹具基线提交失败: ' + JSON.stringify(setupCommit));
    fs.writeFileSync(path.join(repo, 'a.txt'), 'a changed\n');
    const NATIVE=require('../src/main/git/git-native'),orig = NATIVE.run;
    let calls = 0;
    NATIVE.run = async (args,options) => {
      if(options.cwd===repo&&args.includes('--porcelain=v2')){calls++;if(calls===1)return {ok:false,error:'fixture EIO',stdout:'',stderr:''};}
      return orig(args,options);
    };
    try {
      const st = await G.status(repo, { force:true });
      assert.strictEqual(st.completeness, 'complete', '重试未完成：' + JSON.stringify(st.errors));
      assert.strictEqual(calls, 2, '应该恰好重试一次，实际调用 ' + calls + ' 次；errors=' + JSON.stringify(st.errors));
      assert.ok(!st.error, '重试成功后不该报错: ' + st.error);
      assert.ok((st.tracked || []).includes('a.txt'), '重试后 tracked 清单应包含 a.txt（被 git 管理的文件）');
      assert.ok((st.changed || []).some((c) => c.file === 'a.txt'), '重试后变更列表应有 a.txt');
    } finally {
      NATIVE.run = orig;
    }
  });

  // ---------- status：普通扫描 vs 独立索引完整核验逐项对拍 ----------
  // legacy 参数仅兼容旧调用，现等价 force；不再进入会漏同秒修改的旧 statusMatrix。
  // 夹具覆盖：干净 / 未暂存修改 / 已暂存修改 / 暂存后又改 / 工作区删除 / git rm / 已暂存新增 /
  // 未跟踪 / 忽略文件 / 忽略目录里的未跟踪文件 / 被忽略目录里的已跟踪文件（照常进列表）
  await okAsync('status：普通扫描与完整核验逐项对拍（状态/tracked/忽略语义）', async () => {
    const repo = path.join(tmp, 'repo-status-parity');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'ignored-dir'), { recursive: true });
    await G.initRepo(repo);
    fs.writeFileSync(path.join(repo, '.gitignore'), 'ignored-dir/\n*.log\n');
    fs.writeFileSync(path.join(repo, 'clean.txt'), 'clean\n');
    fs.writeFileSync(path.join(repo, 'mod.txt'), 'v1\n');
    fs.writeFileSync(path.join(repo, 'stage.txt'), 'v1\n');
    fs.writeFileSync(path.join(repo, 'both.txt'), 'v1\n');
    fs.writeFileSync(path.join(repo, 'del-work.txt'), 'x\n');
    fs.writeFileSync(path.join(repo, 'del-index.txt'), 'x\n');
    fs.writeFileSync(path.join(repo, 'src', 'nested.txt'), 'n\n');
    fs.writeFileSync(path.join(repo, 'ignored-dir', 'tracked-inside.txt'), 'keep\n');
    const baseCommit = await G.commit(repo, {
      message: 'base',
      files: ['.gitignore', 'clean.txt', 'mod.txt', 'stage.txt', 'both.txt', 'del-work.txt', 'del-index.txt', 'src/nested.txt', 'ignored-dir/tracked-inside.txt'],
    });
    assert.ok(baseCommit.ok, '状态对拍夹具的基线提交失败：'+JSON.stringify(baseCommit));
    // 变更一波（原生 git 造出真实的暂存 / 删除状态）
    // ⚠ mod.txt 的新内容故意用不同尺寸：同秒+同尺寸的修改会命中 isomorphic statusMatrix 的
    //   stat 缓存（racy-git 已知缺陷，MEMORY 有记）→ legacy 漏报；快速路径有 racy 规则会抓到。
    //   对拍夹具要避开这个"故意的差异"，其余状态两路径必须完全一致。
    const NATIVE = require('../src/main/git/git-native');
    const g = (args) => NATIVE.run(args, { cwd: repo, env: NATIVE.NO_EDIT });
    fs.writeFileSync(path.join(repo, 'mod.txt'), 'v2-不同长度\n');             // 未暂存修改
    fs.writeFileSync(path.join(repo, 'stage.txt'), 'v2\n');
    await g(['add', '--', 'stage.txt']);                                        // 已暂存修改
    fs.writeFileSync(path.join(repo, 'both.txt'), 'v2\n');
    await g(['add', '--', 'both.txt']);
    fs.writeFileSync(path.join(repo, 'both.txt'), 'v3\n');                      // 暂存后又改
    fs.writeFileSync(path.join(repo, 'staged-new.txt'), 'sn\n');
    await g(['add', '--', 'staged-new.txt']);                                   // 已暂存新增
    fs.unlinkSync(path.join(repo, 'del-work.txt'));                             // 工作区删除
    await g(['rm', '-q', '--', 'del-index.txt']);                               // git rm（index+workdir）
    fs.writeFileSync(path.join(repo, 'added-work.txt'), 'new\n');               // 未跟踪
    fs.writeFileSync(path.join(repo, 'noise.log'), 'log\n');                    // 忽略文件
    fs.writeFileSync(path.join(repo, 'ignored-dir', 'untracked.txt'), 'u\n');   // 忽略目录里的未跟踪文件
    fs.writeFileSync(path.join(repo, 'ignored-dir', 'tracked-inside.txt'), '改动\n'); // 忽略目录里的已跟踪文件有改动 → 必须照常进列表

    const fast = await G.status(repo);
    const legacy = await G.status(repo, { legacy: true });
    const key = (r) => JSON.stringify({
      c: (r.changed || []).map((c) => [String(c.file).replace(/\\/g, '/'), c.status, c.label, !!c.inIndexOnly]),
      t: (r.tracked || []).map((x) => String(x).replace(/\\/g, '/')).sort(),
    });
    assert.strictEqual(key(fast), key(legacy),
      '两条路径输出不一致\nfast  =' + key(fast) + '\nlegacy=' + key(legacy));
    // 关键语义再各断一遍（防止两条路径"一致地错"）
    const stOf = (n) => (fast.changed || []).find((c) => String(c.file).replace(/\\/g, '/') === n);
    assert.strictEqual(stOf('mod.txt').status, 'modified', '未暂存修改');
    assert.strictEqual(stOf('stage.txt').status, '*modified', '已暂存修改');
    assert.strictEqual(stOf('stage.txt').inIndexOnly, true, '已暂存修改 inIndexOnly');
    assert.strictEqual(stOf('both.txt').status, '*modified', '暂存后又改');
    assert.strictEqual(stOf('staged-new.txt').status, 'added', '已暂存新增');
    assert.ok(['added', '*added'].includes(stOf('added-work.txt').status), '未跟踪 = added');
    assert.ok(['deleted', '*deleted'].includes(stOf('del-work.txt').status), '工作区删除');
    assert.ok(['deleted', '*deleted'].includes(stOf('del-index.txt').status), 'git rm');
    assert.ok(stOf('ignored-dir/tracked-inside.txt'), '被忽略目录里的已跟踪文件照常出现');
    assert.ok(!stOf('noise.log'), '忽略文件不进变更列表');
    assert.ok(!stOf('ignored-dir/untracked.txt'), '忽略目录里的未跟踪文件不进变更列表');
    const tracked = new Set(fast.tracked);
    for (const t of ['clean.txt', 'mod.txt', 'src/nested.txt', 'ignored-dir/tracked-inside.txt']) {
      assert.ok(tracked.has(t), 'tracked 应包含 ' + t);
    }
    assert.ok(!tracked.has('added-work.txt') && !tracked.has('noise.log'), 'tracked 不含未跟踪/忽略文件');
  });

  // ---------- 行尾归一化：autocrlf 仓库提交后 index/HEAD 必须是 LF（文档 088） ----------
  // 🔴 修之前：commit() 走 isomorphic 的 git.add，而它只读**本地** .git/config 的 core.autocrlf
  //   → autocrlf 只在全局 ~/.gitconfig 的真实机器上，它读到 undefined、不做归一化，
  //   把工作区的 CRLF 字节原样写进 index/HEAD（实测 ls-files --eol 是 i/crlf，原生 git 是 i/lf）。
  //   这是数据损坏级别：提交进仓库的行尾是错的，协作者/CI 会看到整文件重写。
  // ⚠ 无本机 git 时这条只能跳过 —— 回落实现（isomorphic）**做不到**归一化，属于已知能力差距。
  //   所以断言里带 skip 语义：没 git 就打印跳过，不记 FAIL（否则没装 git 的机器上会假红）。
  {
    const ninfoCrlf = await NATIVE.probe(true);
    if (!ninfoCrlf.available) {
      console.log('  SKIP 行尾归一化：本机没有可用的 git（回落实现不具备 core.autocrlf 归一化能力）');
    } else {
      await okAsync('行尾归一化：autocrlf 仓库（只有全局配置）提交后 index 与 HEAD 都是 LF', async () => {
        const repo = path.join(tmp, 'repo-crlf-commit');
        fs.mkdirSync(repo);
        // 全局配置里才有 autocrlf —— 这正是"isomorphic 看不见"的那个关键条件（见文档 084 夹具说明）
        const gcfg = path.join(tmp, 'crlf-global-gitconfig');
        fs.writeFileSync(gcfg, '[core]\n\tautocrlf = true\n[user]\n\tname = crlf\n\temail = crlf@example.com\n');
        const savedG = process.env.GIT_CONFIG_GLOBAL;
        process.env.GIT_CONFIG_GLOBAL = gcfg;
        try {
          await G.initRepo(repo);
          await G.setUserConfig(repo, { name: 'crlf', email: 'crlf@example.com' });
          fs.writeFileSync(path.join(repo, 'crlf.txt'), 'l1\r\nl2\r\n');
          const r = await G.commit(repo, { message: 'crlf', files: ['crlf.txt'] });
          assert.ok(r.ok, '提交应成功: ' + (r && r.error));

          // ① index 里必须是 LF（`i/lf  w/crlf`）—— 修复前是 `i/crlf  w/crlf`
          const eol = (await NATIVE.run(['ls-files', '--eol'], { cwd: repo, env: NATIVE.NO_EDIT })).stdout;
          assert.ok(/i\/lf\s/.test(eol),
            'index 里应存 LF（i/lf），实际: ' + JSON.stringify(eol.trim()));
          assert.ok(/w\/crlf/.test(eol),
            '工作区仍应是 CRLF（不许顺手改写用户的文件），实际: ' + JSON.stringify(eol.trim()));

          // ② HEAD 里的 blob 不许含 CR —— 这是"提交进仓库的字节"，最要命的一条
          const blob = (await NATIVE.run(['show', 'HEAD:crlf.txt'], { cwd: repo, env: NATIVE.NO_EDIT })).stdout;
          assert.ok(!blob.includes('\r'), 'HEAD blob 不该含 CR，实际: ' + JSON.stringify(blob));

          // ③ 提交后工作区内容**一点没变**（归一化只作用于 index，绝不回写用户文件）
          const disk = fs.readFileSync(path.join(repo, 'crlf.txt'), 'utf8');
          assert.strictEqual(disk, 'l1\r\nl2\r\n', '工作区文件不该被改写: ' + JSON.stringify(disk));

          // ④ 原生 git 认为干净（否则用户会看到"一提交完就一屏假改动"）
          const porcelain = (await NATIVE.run(['status', '--porcelain'], { cwd: repo, env: NATIVE.NO_EDIT })).stdout;
          assert.strictEqual(porcelain.trim(), '', '提交后原生 git 应认为干净: ' + JSON.stringify(porcelain));
        } finally {
          if (savedG === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = savedG;
        }
      });
    }
  }

  // Windows Git object 带只读属性；异步 rm 负责处理属性后删除，不再留下整份回收夹具。
  assert.strictEqual(path.dirname(path.resolve(tmp)), path.resolve(os.tmpdir()));
  assert.ok(path.basename(tmp).startsWith('myide-test-'));
  await fs.promises.rm(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  console.log('');
  console.log('结果: ' + passed + ' 通过, ' + failed + ' 失败');
  process.exit(failed ? 1 : 0);
})();
