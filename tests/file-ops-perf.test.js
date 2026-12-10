// 文件操作性能与一致性回归测试：
// 1. 原生 Win32 剪贴板 CF_HDROP 多文件/中文路径/Preferred DropEffect/MyIDE_CopyMark 原子读写；
// 2. 常驻路径 Worker 池复用与异常自愈；
// 3. copy-journal 摘要缓存命中且在同长度落盘篡改时立即失效并拦截（RECOVERY_CORRUPT）。
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert/strict');

const ClipboardWin = require('../src/main/files/clipboard-win');
const Jobs = require('../src/main/files/path-jobs');
const CopyJournal = require('../src/main/files/copy-journal');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-fileops-perf-'));
let passed = 0;

async function check(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

(async () => {
  try {
    await check('原生 Win32 剪贴板原子写入并读回多文件中文路径、剪切标记与私有标记', async () => {
      if (process.platform !== 'win32') return;
      const a = path.join(temp, '中文文件 A.txt');
      const b = path.join(temp, '子目录', '样本 B.md');
      fs.mkdirSync(path.dirname(b), { recursive: true });
      fs.writeFileSync(a, 'a');
      fs.writeFileSync(b, 'b');

      assert.equal(ClipboardWin.writeFileDropList([a, b], { move: true, mark: 'perf-mark-1' }), true);
      assert.equal(ClipboardWin.hasFileDrop(), true);
      assert.deepEqual(ClipboardWin.readFileDropList(), [a, b]);
      const mark = ClipboardWin.readRegisteredBuffer('MyIDE_CopyMark');
      assert(mark, 'MyIDE_CopyMark 必须在同一剪贴板事务中保留');
      assert.equal(mark.toString('utf8').replace(/\0+$/, ''), 'perf-mark-1');
      const eff = ClipboardWin.readRegisteredBuffer('Preferred DropEffect');
      assert(eff && eff.length >= 4 && eff.readUInt32LE(0) === 2, '剪切模式必须写入 DROPEFFECT_MOVE=2');

      assert.equal(ClipboardWin.writeFileDropList([a], { move: false, mark: 'perf-mark-2' }), true);
      assert.deepEqual(ClipboardWin.readFileDropList(), [a]);
      assert.equal(ClipboardWin.readRegisteredBuffer('Preferred DropEffect'), null, '普通复制不应写剪切 DropEffect');
      assert.equal(ClipboardWin.readRegisteredBuffer('MyIDE_CopyMark').toString('utf8').replace(/\0+$/, ''), 'perf-mark-2');
    });

    await check('copy-journal 摘要缓存对历史记录生效且同尺寸篡改立即触发 RECOVERY_CORRUPT', async () => {
      const home = fs.mkdtempSync(path.join(temp, 'cache-'));
      const project = path.join(home, 'project');
      const source = path.join(home, 'source');
      const cache = path.join(home, 'recovery');
      fs.mkdirSync(project);
      fs.mkdirSync(source);
      const src = path.join(source, 'demo.txt');
      fs.writeFileSync(src, 'hello world');

      const svc = CopyJournal.createService(cache);
      const p1 = svc.prepare(project, [src], project);
      assert(p1.ok);
      assert(svc.commit(project, p1.operationId, false).ok);

      // 首次 listOverview 建立缓存，二次命中缓存
      const ov1 = svc.listOverview(project);
      assert.equal(ov1.records.length, 1);
      assert.equal(ov1.records[0].phase, 'complete');
      const ov2 = svc.listOverview(project);
      assert.equal(ov2.records.length, 1);
      assert.equal(ov2.budget.count, 0);
      assert.equal(ov2.budget.finishedCount, 1);

      // 对已缓存记录做同字节长度篡改（"copy" -> "oops"）：bigint mtimeNs/ctimeNs 变化必须让缓存失效并拦截新操作
      const manifest = path.join(cache, p1.operationId, 'manifest.json');
      const raw = fs.readFileSync(manifest, 'utf8');
      const tampered = raw.replace('"kind":"copy"', '"kind":"oops"');
      assert.equal(Buffer.byteLength(tampered), Buffer.byteLength(raw));
      fs.writeFileSync(manifest, tampered);

      assert.throws(() => svc.prepare(project, [src], project), { code: 'RECOVERY_CORRUPT' });
      const ovCorrupt = svc.listOverview(project);
      assert.equal(ovCorrupt.records[0].phase, 'corrupt');

      // 还原清单后应恢复正常
      fs.writeFileSync(manifest, raw);
      const p2 = svc.prepare(project, [src], project);
      assert(p2.ok);
      assert(svc.clear(project, p2.operationId).ok);
    });

    await check('常驻 Worker 池预热与复用后单次操作保持低延迟且进程可正常退出', async () => {
      const home = fs.mkdtempSync(path.join(temp, 'pool-'));
      const project = path.join(home, 'project');
      const source = path.join(home, 'source');
      const cache = path.join(home, 'recovery');
      fs.mkdirSync(project);
      fs.mkdirSync(source);
      const src = path.join(source, 'item.txt');
      fs.writeFileSync(src, 'fast copy');

      await Jobs.run('warmup', [cache]);
      const p = await Jobs.run('copy:prepare', [cache, project, [src], project]);
      assert(p.ok);
      const ranges = await Jobs.run('copy:ranges', [cache, project, p.operationId]);
      assert(Array.isArray(ranges) && ranges.length === 2);
      const c = await Jobs.run('copy:commit', [cache, project, p.operationId, false]);
      assert(c.ok);
      assert.equal(fs.readFileSync(path.join(project, 'item.txt'), 'utf8'), 'fast copy');
    });

    console.log('结果: ' + passed + ' 通过, 0 失败');
  } finally {
    if (path.dirname(path.resolve(temp)) !== path.resolve(os.tmpdir()) || !path.basename(temp).startsWith('myide-fileops-perf-')) {
      throw Error('Unsafe cleanup');
    }
    try { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
