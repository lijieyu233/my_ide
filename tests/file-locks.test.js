'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const assert = require('assert/strict');
const FileLocks = require('../src/main/files/file-locks');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

(async () => {
  console.log('[文件占用检测测试]');

  await test('路径规范化与非法入参拦截（空路径 / 远程路径 / 不存在）', async () => {
    assert.equal(FileLocks.normalizeTargetInput('  "D:\\foo\\bar.md"  '), 'D:\\foo\\bar.md');
    assert.equal(FileLocks.normalizeTargetInput("'C:\\a.txt'"), 'C:\\a.txt');
    assert.equal(FileLocks.inspectFileLocks('').errorCode, 'EMPTY_PATH');
    assert.equal(FileLocks.inspectFileLocks('remote://host/a.txt').errorCode, 'REMOTE_UNSUPPORTED');
    const missing = FileLocks.inspectFileLocks(path.join(os.tmpdir(), 'myide-missing-' + Date.now() + '.txt'));
    assert.equal(missing.ok, false);
    assert.equal(missing.errorCode, 'ENOENT');
  });

  await test('受保护进程与自身进程禁止结束', async () => {
    const selfRes = await FileLocks.terminateLockProcess(process.pid, 'C:\\a.txt');
    assert.equal(selfRes.ok, false);
    assert.equal(selfRes.errorCode, 'SELF_PROCESS');

    const sysRes = await FileLocks.terminateLockProcess(4, 'C:\\a.txt');
    assert.equal(sysRes.ok, false);
    assert.equal(sysRes.errorCode, 'PROTECTED_PROCESS');

    const customSelf = await FileLocks.terminateLockProcess(99999, 'C:\\a.txt', { selfPids: [99999] });
    assert.equal(customSelf.ok, false);
    assert.equal(customSelf.errorCode, 'SELF_PROCESS');
  });

  if (process.platform === 'win32') {
    await test('Windows 实测：精准检测子进程文件与目录占用，结束进程后确认释放', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-lock-test-'));
      const subDir = path.join(dir, 'nested');
      fs.mkdirSync(subDir, { recursive: true });
      const file = path.join(subDir, 'locked.txt');
      const idleFile = path.join(dir, 'idle.txt');
      fs.writeFileSync(file, 'locked-content');
      fs.writeFileSync(idleFile, 'idle-content');

      const childCode = [
        'const fs = require("fs");',
        'const fd = fs.openSync(process.argv[1], "r+");',
        'process.stdout.write("READY\\n");',
        'setInterval(() => { void fd; }, 5000);',
      ].join(' ');
      const child = cp.spawn(process.execPath, ['-e', childCode, file], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      try {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('子进程未就绪')), 5000);
          child.stdout.once('data', () => { clearTimeout(timer); resolve(); });
          child.once('error', (e) => { clearTimeout(timer); reject(e); });
          child.once('exit', (code) => { clearTimeout(timer); reject(Error('子进程提前退出: ' + code)); });
        });

        // 1. 单文件精准命中（含带引号输入）
        const fileRes = FileLocks.inspectFileLocks('"' + file + '"');
        assert.equal(fileRes.ok, true);
        assert.equal(fileRes.kind, 'file');
        const hit = fileRes.processes.find((p) => p.pid === child.pid);
        assert.ok(hit, '应检测到子进程 PID ' + child.pid + '，实际: ' + JSON.stringify(fileRes.processes));
        assert.equal(hit.role, 'normal');
        assert.equal(hit.killable, true);
        assert.equal(hit.exeName.toLowerCase(), 'node.exe');
        assert.ok(hit.exePath.toLowerCase().endsWith('node.exe'));

        // 2. 文件夹递归检测并精准归属被占用的相对子文件（不包含空闲文件）
        const dirRes = FileLocks.inspectFileLocks(dir);
        assert.equal(dirRes.ok, true);
        assert.equal(dirRes.kind, 'dir');
        assert.equal(dirRes.scannedFiles, 2);
        const dirHit = dirRes.processes.find((p) => p.pid === child.pid);
        assert.ok(dirHit, '目录扫描应聚合到子进程');
        assert.deepEqual(dirHit.files, [path.join('nested', 'locked.txt')]);

        // 3. 结束普通占用进程并重检释放
        const killed = await FileLocks.terminateLockProcess(child.pid, file);
        assert.equal(killed.ok, true);
        const after = FileLocks.inspectFileLocks(file);
        assert.equal(after.ok, true);
        assert.equal(after.processes.some((p) => p.pid === child.pid), false, '结束后不应再检测到该子进程');
      } finally {
        try { child.kill(); } catch {}
        await new Promise((r) => setTimeout(r, 150));
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
      }
    });

    await test('Windows 实测：精准检测子目录 CWD 句柄占用（Restart Manager 盲区）与资源管理器窗口联动', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-dir-lock-test-'));
      const subDir = path.join(dir, '12-10');
      fs.mkdirSync(subDir, { recursive: true });

      // 子进程仅把工作目录停在 subDir，不打开任何文件 —— Restart Manager 查不到，必须靠句柄扫描 + 独占探测命中
      const child = cp.spawn(process.execPath, ['-e', 'process.stdout.write("READY\\n"); setInterval(() => {}, 5000);'], {
        cwd: subDir,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      try {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('子进程未就绪')), 5000);
          child.stdout.once('data', () => { clearTimeout(timer); resolve(); });
          child.once('error', reject);
        });

        const res = FileLocks.inspectFileLocks(dir);
        assert.equal(res.ok, true);
        assert.equal(res.kind, 'dir');
        const hit = res.processes.find((p) => p.pid === child.pid);
        assert.ok(hit, '应通过目录句柄扫描命中驻留子目录 CWD 的进程 PID ' + child.pid);
        assert.ok(hit.files.includes('12-10'), '命中子路径应包含 12-10，实际: ' + JSON.stringify(hit.files));
        assert.ok(res.lockedPaths.some((item) => item.relPath === '12-10'), '独占探测应定位到被占子目录 12-10');

        // inspectFileLocksFull 在探测到目录句柄占用时汇总资源管理器窗口
        const full = await FileLocks.inspectFileLocksFull(dir, {
          _queryExplorerWindows: async () => [{
            hwnd: 123456,
            name: '12-10',
            url: 'file:///' + subDir.replace(/\\/g, '/'),
            path: subDir,
            relPath: '12-10',
          }],
        });
        assert.equal(full.explorerWindows.length, 1);
        assert.equal(full.explorerWindows[0].relPath, '12-10');

        // closeExplorerWindow 校验非法参数并支持关闭窗口
        assert.equal((await FileLocks.closeExplorerWindow(0, 'http://bad')).errorCode, 'INVALID_WINDOW');
        const closed = await FileLocks.closeExplorerWindow(123456, 'file:///D:/test', {
          _closeWindow: async (hwnd, url) => ({ ok: true, hwnd, url, closed: 1 }),
        });
        assert.equal(closed.ok, true);
        assert.equal(closed.closed, 1);

        // 结束驻留子进程后句柄与 lockedPaths 全部释放
        const killed = await FileLocks.terminateLockProcess(child.pid, dir);
        assert.equal(killed.ok, true);
        const after = FileLocks.inspectFileLocks(dir);
        assert.equal(after.processes.some((p) => p.pid === child.pid), false);
        assert.equal(after.lockedPaths.length, 0);
      } finally {
        try { child.kill(); } catch {}
        await new Promise((r) => setTimeout(r, 150));
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
      }
    });
  }

  console.log('结果: ' + passed + ' 通过, 0 失败');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
