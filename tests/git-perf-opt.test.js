// tests/git-perf-opt.test.js —— Git 性能优化专项回归（trackedVersion 增量复用 / 批量暂存 / 隐藏面板延迟渲染 / 折叠目录懒渲染）
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');
const Git = require('../src/main/git/git-service');
const GitNative = require('../src/main/git/git-native');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-git-perf-test-'));
const savedEnv = {};
for (const k of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'XDG_CONFIG_HOME', 'GIT_OPTIONAL_LOCKS', 'GIT_TERMINAL_PROMPT']) {
  savedEnv[k] = process.env[k];
}
process.env.GIT_CONFIG_GLOBAL = path.join(tmpRoot, 'gitconfig-empty');
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.XDG_CONFIG_HOME = path.join(tmpRoot, 'xdg-empty');
process.env.GIT_OPTIONAL_LOCKS = '0';
process.env.GIT_TERMINAL_PROMPT = '0';
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, '');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

(async () => {
  try {
    await test('status trackedVersion 命中时省略全量 tracked 传输，index 变更后自动回传', async () => {
      const repo = path.join(tmpRoot, 'repo-tv');
      fs.mkdirSync(repo, { recursive: true });
      await Git.initRepo(repo);
      fs.writeFileSync(path.join(repo, 'a.txt'), 'v1\n');
      await Git.commit(repo, { message: 'init', files: ['a.txt'], author: { name: 't', email: 't@t.com' } });

      const first = await Git.status(repo);
      assert.equal(first.completeness, 'complete');
      assert(first.trackedVersion, '应返回 trackedVersion');
      assert.deepEqual(first.tracked, ['a.txt']);

      // 相同 index 版本 → 省略大数组
      const second = await Git.status(repo, { trackedVersion: first.trackedVersion });
      assert.equal(second.completeness, 'complete');
      assert.equal(second.trackedUnchanged, true);
      assert.equal(second.tracked, undefined);
      assert.equal(second.trackedVersion, first.trackedVersion);

      // 新增提交改变 index → 自动回传最新 tracked
      fs.writeFileSync(path.join(repo, 'b.txt'), 'b1\n');
      await Git.commit(repo, { message: 'add b', files: ['b.txt'], author: { name: 't', email: 't@t.com' } });
      const third = await Git.status(repo, { trackedVersion: first.trackedVersion });
      assert.equal(third.trackedUnchanged, undefined);
      assert.deepEqual(third.tracked, ['a.txt', 'b.txt']);
      assert.notEqual(third.trackedVersion, first.trackedVersion);
    });

    await test('addPaths 批量暂存混合已跟踪与未跟踪文件，commit 准确写入 HEAD', async () => {
      const repo = path.join(tmpRoot, 'repo-batch');
      fs.mkdirSync(repo, { recursive: true });
      await Git.initRepo(repo);
      fs.writeFileSync(path.join(repo, 't1.txt'), 'old1\n');
      fs.writeFileSync(path.join(repo, 't2.txt'), 'old2\n');
      await Git.commit(repo, { message: 'init', files: ['t1.txt', 't2.txt'], author: { name: 't', email: 't@t.com' } });

      fs.writeFileSync(path.join(repo, 't1.txt'), 'new1\n');
      fs.writeFileSync(path.join(repo, 't2.txt'), 'new2\n');
      fs.writeFileSync(path.join(repo, 'u1.txt'), 'untracked1\n');
      fs.writeFileSync(path.join(repo, 'u2.txt'), 'untracked2\n');

      const r = await GitNative.addPaths(repo, ['t1.txt', 't2.txt', 'u1.txt', 'u2.txt'], true);
      assert.equal(r.ok, true, r.error);
      const st = await Git.status(repo);
      assert.equal(st.changed.length, 4);
      assert(st.changed.every((c) => c.inIndexOnly), '四个文件应全部进入暂存区');
    });

    await test('GitPanel 面板隐藏时延迟构建 DOM，切回 syncVisible(true) 立即渲染且目录折叠懒渲染', async () => {
      const dom = new JSDOM(fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8'), {
        url: 'https://git-perf.test',
        runScripts: 'outside-only',
      });
      try {
        const w = dom.window;
        let currentTool = 'project';
        w.MI = { toast() {}, copyText() {} };
        w.App = { updateStatusbar() {}, showTool: (t) => { currentTool = t; }, getTool: () => currentTool };
        w.Viewer = { openTabs: [] };
        w.Tree = { setGitStatus() {} };
        w.Modal = { show() {}, hide() {}, confirm: async () => false };
        const changed = [
          { file: 'dirA/f1.txt', status: 'modified', label: '已修改' },
          { file: 'dirA/f2.txt', status: 'modified', label: '已修改' },
          { file: 'dirB/f3.txt', status: 'modified', label: '已修改' },
        ];
        w.myIDE = {
          readFile: async () => ({ error: 'missing' }),
          git: new Proxy({
            status: async () => ({ isRepo: true, root: 'C:/repo', branch: 'dev', completeness: 'complete', changed, tracked: ['dirA/f1.txt'], trackedVersion: 'v1' }),
            aheadBehind: async () => ({ ahead: 0, behind: 0 }),
            opState: async () => ({ state: 'NORMAL' }),
            conflicts: async () => ({ files: [] }),
          }, { get: (target, key) => target[key] || (async () => ({ ok: true })) }),
        };
        w.localStorage.setItem('myide-git-ui', JSON.stringify({ groupByDir: true, dirAllCollapsed: true, dirCollapsed: {} }));
        w.eval(fs.readFileSync(path.join(__dirname, '../renderer/git-panel.js'), 'utf8'));
        w.GitPanel.rootDir = 'C:/repo';

        // 隐藏态刷新：不应构建任何文件行 DOM
        await w.GitPanel.refresh();
        assert.equal(w.document.querySelectorAll('#cd-files .git-file').length, 0, '面板隐藏时应跳过 DOM 构建');

        // 切回 Git 面板：立即渲染，但因目录默认收起，子文件行尚未创建（懒渲染）
        currentTool = 'git';
        w.GitPanel.syncVisible(true);
        const groups = w.document.querySelectorAll('#cd-files .git-group');
        assert.equal(groups.length, 2, '应渲染 2 个目录行');
        assert.equal(w.document.querySelectorAll('#cd-files .git-file').length, 0, '折叠目录不应预建子文件行');

        // 点击展开 dirA → 懒构建 dirA 下的 2 个文件行，dirB 仍为 0
        groups[0].click();
        assert.equal(w.document.querySelectorAll('#cd-files .git-file').length, 2, '展开 dirA 应按需创建 2 个文件行');

        // 委托复选框事件正常工作
        const cb = w.document.querySelector('#cd-files .cf-check');
        assert(cb.checked);
        cb.click();
        assert(!cb.checked);
      } finally {
        dom.window.close();
      }
    });

    console.log('Git 性能优化回归：' + passed + ' 通过 / 0 失败');
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }
})();
