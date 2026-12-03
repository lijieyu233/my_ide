// tests/git-ignore.test.js —— Git 忽略管理后端单测（动态预设 / 大文件筛查 / 保存 / 移出跟踪 / skip-worktree / 超大文件拦截）
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert/strict');
const Git = require('../src/main/git/git-service');
const gitNative = require('../src/main/git/git-native');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-git-ignore-test-'));
const savedEnv = {};
for (const k of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'XDG_CONFIG_HOME']) savedEnv[k] = process.env[k];
process.env.GIT_CONFIG_GLOBAL = path.join(tmpRoot, 'gitconfig-empty');
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.XDG_CONFIG_HOME = path.join(tmpRoot, 'xdg-empty');
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, '');
let passed = 0;

async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return file;
}

(async () => {
  try {
    await test('动态识别技术栈、噪音项、现存文件类型与大文件筛查', async () => {
      const repo = path.join(tmpRoot, 'proj-electron');
      fs.mkdirSync(repo, { recursive: true });
      await Git.initRepo(repo);
      write(path.join(repo, 'package.json'), JSON.stringify({ name: 'demo', devDependencies: { electron: '^30.0.0' } }));
      write(path.join(repo, '.gitignore'), 'node_modules/\n');
      write(path.join(repo, 'node_modules', 'pkg', 'big.bin'), Buffer.alloc(2 * 1024 * 1024));
      write(path.join(repo, 'out', 'bundle.js'), 'console.log(1)');
      write(path.join(repo, 'smoke.log'), 'hello');
      write(path.join(repo, 'demo.mp4'), Buffer.alloc(2 * 1024 * 1024));
      write(path.join(repo, 'model.onnx'), Buffer.alloc(16));

      const ov = await Git.ignoreOverview(repo, { largeMB: 1 });
      assert.equal(ov.ok, true);
      assert(ov.presets.detected.some((p) => p.id === 'electron'), '应动态识别 Electron / Node 预设');
      assert(ov.presets.detected.some((p) => p.id === '__noise__' && p.items.includes('out/')), '应动态识别工作区未忽略噪音 out/');
      assert(ov.presets.categories.some((c) => c.id === 'cat-media'), '应识别现存音视频类别');
      assert(ov.presets.categories.some((c) => c.id === 'cat-model'), '应识别现存模型权重类别');
      assert.equal(ov.largeFiles.length, 1, '已忽略目录 node_modules 不应混入大文件筛查');
      assert.equal(ov.largeFiles[0].path, 'demo.mp4');
      assert(ov.ignoredItems.some((i) => i.path === 'node_modules/' && i.file === '.gitignore'), '已忽略项应标注规则来源');
    });

    await test('保存 .gitignore 与 .git/info/exclude 并检出已跟踪冲突、支持移出跟踪且保留本地文件', async () => {
      const repo = path.join(tmpRoot, 'proj-tracked');
      fs.mkdirSync(repo, { recursive: true });
      await Git.initRepo(repo);
      const envFile = write(path.join(repo, '.env.local'), 'SECRET=1\n');
      const cfgFile = write(path.join(repo, 'config.json'), '{"port":3000}\n');
      await Git.commit(repo, { files: ['.env.local', 'config.json'], message: 'init', author: { name: 't', email: 't@t.com' } });

      // 写入 .gitignore 与 info/exclude
      const sv = await Git.ignoreSave(repo, { files: { gitignore: '.env.local\n', exclude: '*.tmp\n' } });
      assert.equal(sv.ok, true);
      assert.deepEqual(sv.saved.sort(), ['exclude', 'gitignore']);
      assert.equal(fs.readFileSync(path.join(repo, '.gitignore'), 'utf8'), '.env.local\n');
      assert.equal(fs.readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8'), '*.tmp\n');

      const ov1 = await Git.ignoreOverview(repo);
      assert(ov1.trackedIgnored.some((x) => x.path === '.env.local'), '已跟踪但命中规则的文件必须被检出');

      // 移出跟踪（git rm --cached）：本地文件必须完整保留
      const unt = await Git.ignoreUntrack(repo, ['.env.local']);
      assert.equal(unt.ok, true);
      assert(fs.existsSync(envFile), '移出跟踪不得删除本地文件');
      assert.equal(fs.readFileSync(envFile, 'utf8'), 'SECRET=1\n');

      const ov2 = await Git.ignoreOverview(repo);
      assert(!ov2.trackedIgnored.some((x) => x.path === '.env.local'), '移出跟踪后冲突列表不再包含该文件');

      // skip-worktree（有本机 git 时验证设置与恢复）
      if (ov2.skipSupported) {
        const s1 = await Git.ignoreSkipWorktree(repo, 'config.json', true);
        assert.equal(s1.ok, true);
        const ov3 = await Git.ignoreOverview(repo);
        assert(ov3.skipWorktree.includes('config.json'), '设置 skip-worktree 后应出现在列表中');
        const s2 = await Git.ignoreSkipWorktree(repo, 'config.json', false);
        assert.equal(s2.ok, true);
        const ov4 = await Git.ignoreOverview(repo);
        assert(!ov4.skipWorktree.includes('config.json'), '恢复跟踪后应从 skip-worktree 移除');
        assert(fs.existsSync(cfgFile));
      }
    });

    await test('提交前大文件拦截：超过阈值阻断并列明体积，未超过放行', async () => {
      const repo = path.join(tmpRoot, 'proj-precommit');
      fs.mkdirSync(repo, { recursive: true });
      write(path.join(repo, 'small.txt'), 'ok');
      write(path.join(repo, 'huge.bin'), Buffer.alloc(2 * 1024 * 1024 + 512));

      const blocked = await gitNative.precommitRun(repo, { runHooks: false, commands: [], largeFileMB: 1, files: ['small.txt', 'huge.bin'] });
      assert.equal(blocked.ok, false);
      assert(blocked.results.some((r) => !r.ok && r.out.includes('huge.bin')), '应报告超限文件名');

      const okRes = await gitNative.precommitRun(repo, { runHooks: false, commands: [], largeFileMB: 5, files: ['small.txt', 'huge.bin'] });
      assert.equal(okRes.ok, true);
    });

    console.log('Git 忽略管理：' + passed + ' 通过 / 0 失败');
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }
})();
