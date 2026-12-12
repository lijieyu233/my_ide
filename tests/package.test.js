// 小型真实asar夹具只证明门槛拒绝遗漏；完整产品的加载由打包运行时走查验证。
const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert/strict');
const asar = require('@electron/asar');
const { checkPackage } = require('../scripts/check-package');

const root = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-package-test-'));
const source = path.join(temp, 'source');
let passed = 0;
function put(name, content = '') {
  const file = path.join(source, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
async function pack(label) {
  const archive = path.join(temp, label + '.asar');
  await asar.createPackage(source, archive);
  return archive;
}
async function test(name, fn) {
  await fn(); passed++; console.log('  ok ' + name);
}

(async () => {
  try {
    // 来自实际生产入口的文件与HTML；不从package.json.build.files构造“必需文件”。
    const production = ['main.js', 'src/main/app/app-instance.js', 'src/main/ai/ai-launch-tools.js', 'src/main/ai/ai-ssh-tools.js', 'src/main/ai/ai-browser-tools.js', 'src/main/ai/ai-browser-page.js', 'src/main/browser/browser-subtitles.js','src/main/dsh/dsh-native.js','src/main/dsh/dsh-native-plugin.cjs', 'src/main/browser/browser-fullscreen.js', 'src/main/files/file-write.js', 'src/main/files/file-replace-win.js', 'src/main/files/text-format.js', 'src/main/files/path-move.js', 'src/main/files/path-jobs.js', 'src/main/files/path-worker.js', 'src/main/files/path-create.js', 'src/main/files/file-create-win.js', 'src/main/files/copy-journal.js', 'src/main/files/file-copy-win.js', 'preload.js', 'src/main/git/git-worker.js', 'src/main/git/git-service.js', 'src/main/git/git-line-diff.js', 'src/main/git/git-status.js','src/main/git/git-index.js','src/main/git/git-hunks.js','src/main/git/git-queue.js','src/main/git/git-native.js',
      'src/main/git/git-ops.js', 'src/main/db/db-service.js', 'src/main/ai/ai-service.js', 'src/main/launch/launch-ops.js', 'src/main/launch/launch-service.js', 'src/main/launch/launch-exit.js', 'src/main/launch/launch-readiness.js'];
    production.push('src/main/files/shield-decrypt.js', 'src/main/files/file-locks.js');
    production.push('src/main/codex/ai-codex.js','src/main/codex/codex-rpc.js','src/main/codex/codex-runtime.js','src/main/codex/codex-history.js','src/main/codex/codex-desktop-state.js','src/main/codex/codex-permissions.js','src/main/codex/codex-media.js');
    production.push('src/main/ai/ai-workbench-tools.js','src/main/db/ai-query-jobs.js','src/main/db/ai-query-worker.js');
    production.push('src/main/search/search-service.js', 'src/main/ai/ai-runs.js', 'src/main/launch/quick-launch-service.js', 'src/main/launch/quick-launch-app.js', 'src/main/ai/ai-tool-contract.js', 'src/main/ai/ai-tool-execution.js', 'src/main/ai/ai-path-lease-win.js');
    production.push('src/main/ai/ai-tool-authority.js', 'src/main/ai/ai-permission-store.js', 'src/main/ai/ai-permission-bridge.js', 'src/main/ai/ai-approval-ui.js', 'src/main/ai/ai-approval-preload.js', 'src/main/browser/html-preview.js', 'src/main/dsh/dsh-runtime.js', 'src/main/dsh/ai-dsh.js', 'src/main/dsh/ai-dsh-rpc.js', 'src/main/dsh/dsh-session-watch.js');
    production.push("src/main/remote/remote-service.js", "src/main/remote/remote-ipc.js", "src/main/remote/remote-local.js");
    // main.js 直接 require 的另五个模块。checkPackage 从 main.js 递归解析 require，
    // 漏掉任何一个都会报「缺少运行时文件」——而这份夹具是手工维护的 production 数组，
    // 之前没跟上 main.js，导致 test:package 在干净 HEAD 上就一直失败（2026-11-06 实测）。
    production.push('src/main/remote/remote-fs.js', 'src/main/remote/remote-ops.js',
      'src/main/clipboard/clipboard-ipc.js', 'src/main/clipboard/clipboard-store.js',
      'src/main/clipboard/cos-upload.js', 'src/main/clipboard/image-fetch.js');
    production.push('src/main/ai/ai-project-tools.js','src/main/ai/ai-owner-router.js','src/main/browser/browser-tab-views.js','src/main/browser/browser-color-scheme.js','src/main/browser/browser-context-menu.js');
    production.push('src/main/browser/tool-shortcuts.js');
    production.push('src/main/reader/reader-notes.js','src/main/reader/reader-workspace.js','src/main/reader/reader-service.js','src/main/reader/reader-worker.js','src/main/files/file-read.js','src/main/browser/browser-interactions.js','src/main/browser/browser-frames.js','src/main/browser/browser-upload.js','src/main/browser/browser-capture.js');
    production.push('src/main/codex/codex-shared-host.js','src/main/codex/codex-desktop-bridge.cs');
    production.push('src/main/browser/browser-proxy.js', 'src/main/codex/codex-questions.js', 'src/main/codex/codex-accounts.js', 'src/main/ai/ai-history-files.js');
    production.push('src/main/antigravity/antigravity-ipc.js', 'src/main/antigravity/ai-antigravity.js',
      'src/main/antigravity/antigravity-permissions.js',
      'src/main/antigravity/antigravity-store.js', 'src/main/antigravity/agy-runtime.js', 'src/main/antigravity/acp-transport.js',
      'src/main/antigravity/antigravity-project-mcp.js',
      'src/main/antigravity/antigravity-shared-host.js',
      'src/main/antigravity/antigravity-cli-watcher.js',
      'src/main/antigravity/antigravity-desktop-reader.js', 'src/main/antigravity/antigravity-desktop-bridge.js');
    production.push('src/main/app/window-toggle.js', 'src/main/browser/browser-favicon.js', 'src/main/files/clipboard-win.js', 'src/main/git/git-ignore.js', 'src/main/study/study-cache.js', 'src/main/study/study-popout.js');
    production.push(
      'src/main/ai/ai-tool-router.js',
      'src/main/ai/ai-compaction.js',
      'src/main/ai/ai-checkpoint.js',
      'src/main/ai/ai-mcp-client.js',
      'src/main/ai/ai-skills-memory.js',
      'src/main/ai/ai-web-tools.js',
      'src/main/ai/ai-shell-jobs.js',
      'src/main/ai/standard-agent-runtime.js'
    );
    for (const file of production) put(file, fs.readFileSync(path.join(root, file)));
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    put('package.json', JSON.stringify({ main: 'main.js', dependencies: pkg.dependencies }));
    put('build/icon.png');
    const html = fs.readFileSync(path.join(root, 'renderer/index.html'), 'utf8');
    put('renderer/index.html', html);
    for (const file of ['renderer/ai-approval.html','renderer/ai-approval.css','renderer/ai-approval.js']) put(file,fs.readFileSync(path.join(root,file)));
    for (const match of html.matchAll(/\b(?:src|href)=['"]([^'"]+)['"]/g)) {
      if (!/^[a-z]+:/.test(match[1])) put('renderer/' + match[1]);
    }
    // 按需预览库不再出现在 HTML 的静态 script 中，发行包仍必须包含真实资源。
    for (const name of ['mermaid', 'mermaid-layout-elk', 'docx-preview', 'xlsx', 'pptx-preview', 'pdf']) put('renderer/vendor/' + name + '.min.js', fs.readFileSync(path.join(root, 'renderer/vendor/' + name + '.min.js')));
    put('renderer/vendor/pdf.worker.min.mjs', fs.readFileSync(path.join(root, 'renderer/vendor/pdf.worker.min.mjs')));
    put('plugins/example.js', 'api.registerRenderer(["test"], () => "");');
    for (const name of Object.keys(pkg.dependencies)) {
      put('node_modules/' + name + '/package.json', '{"main":"index.js"}');
      put('node_modules/' + name + '/index.js');
    }
    const nativeBase = 'node_modules/@koromix/koffi-win32-x64/';
    put(nativeBase + 'package.json', '{"main":"index.js"}');
    put(nativeBase + 'index.js'); put(nativeBase + 'win32_x64/koffi.node');
    put('node_modules/sql.js/dist/sql-wasm.wasm');
    const positive = await pack('complete');
    await test('完整生产资源夹具通过', () => assert(checkPackage(positive).checked > 40));
    await test('阅读Worker遗漏被拒绝',async()=>{const file=path.join(source,'src/main/reader/reader-worker.js'),bytes=fs.readFileSync(file);fs.unlinkSync(file);const broken=await pack('missing-reader-worker');assert.throws(()=>checkPackage(broken),/reader-worker/);fs.writeFileSync(file,bytes);});
    await test('原生依赖架构不符被拒绝', () => assert.throws(() => checkPackage(positive, 'arm64'), /koffi-win32-arm64/));
    await test('asar.unpacked原生载荷丢失被拒绝', async () => {
      const archive = path.join(temp, 'unpacked.asar');
      await asar.createPackageWithOptions(source, archive, { unpack: '**/*.node' });
      assert(checkPackage(archive).checked > 40);
      fs.unlinkSync(path.join(archive + '.unpacked', nativeBase, 'win32_x64/koffi.node'));
      assert.throws(() => checkPackage(archive), /koffi\.node/);
    });

    // 实际删除归档输入文件，确保遗漏不是仅在配置清单里查名字。
    const required = [...production, 'build/icon.png', 'renderer/index.html', 'renderer/ai-approval.html', 'renderer/ai-approval.css', 'renderer/ai-approval.js',
      'renderer/vendor/cm6-bundle.min.js', 'renderer/vendor/mermaid.min.js', 'renderer/vendor/mermaid-layout-elk.min.js', 'renderer/vendor/docx-preview.min.js',
      'renderer/vendor/xlsx.min.js', 'renderer/vendor/pptx-preview.min.js',
      'renderer/vendor/pdf.min.js', 'renderer/vendor/pdf.worker.min.mjs',
      'node_modules/sql.js/dist/sql-wasm.wasm', 'renderer/app.js', 'renderer/session.js', 'renderer/session.css', 'renderer/preview-location.js', 'renderer/preview-location.css', nativeBase + 'index.js', nativeBase + 'win32_x64/koffi.node'];
    for (let i = 0; i < required.length; i++) {
      const file = required[i], bytes = fs.readFileSync(path.join(source, file));
      fs.unlinkSync(path.join(source, file));
      const archive = await pack('missing-' + i);
      await test('删除必需资源被拒绝：' + file, () => assert.throws(() => checkPackage(archive), (e) => e.message.includes(file)));
      put(file, bytes);
    }
    put('src/main/git/git-native.js', fs.readFileSync(path.join(root, 'src/main/git/git-native.js'), 'utf8') + '\nrequire("./future-service");');
    await test('新增传递本地依赖自动成为门槛', async () => {
      const archive = await pack('future');
      assert.throws(() => checkPackage(archive), /future-service\.js/);
    });
    put('src/main/git/git-native.js', fs.readFileSync(path.join(root, 'src/main/git/git-native.js')));
    put('renderer/styles.css', '.icon { background: url("missing-icon.png"); }');
    await test('CSS引用的本地资源遗漏被拒绝', async () => {
      const archive = await pack('css');
      assert.throws(() => checkPackage(archive), /missing-icon/);
    });
    put('renderer/styles.css');
    for (const [i, file] of ['docs/private.md', 'tests/fixture.js', 'scripts/ai-check-model-fixture.js', '.ui-check-trash/secret.txt',
      '.env', 'sample.db', 'launch.json', 'node_modules/electron/package.json', 'node_modules/jsdom/package.json'].entries()) {
      put(file, 'fixture-marker');
      const archive = await pack('forbidden-' + i);
      await test('私人/开发产物被拒绝：' + file, () => assert.throws(() => checkPackage(archive), /禁止打入发行包/));
      fs.unlinkSync(path.join(source, file));
      // 归档包含目录本身；删去本次夹具的空父目录，避免污染后续用例。
      let dir = path.dirname(path.join(source, file));
      while (dir !== source && fs.readdirSync(dir).length === 0) { fs.rmdirSync(dir); dir = path.dirname(dir); }
    }
    fs.unlinkSync(path.join(source, 'node_modules/mysql2/index.js'));
    await test('生产npm入口遗漏被拒绝', async () => {
      const archive = await pack('npm-entry');
      assert.throws(() => checkPackage(archive), /node_modules\/mysql2\/index.js/);
    });
    put('node_modules/mysql2/index.js');
    await test('npm的相对目录main与条件exports入口可校验', async () => {
      put('node_modules/mysql2/package.json', '{"main":"./lib"}');
      put('node_modules/mysql2/lib/index.js');
      put('node_modules/docx-preview/package.json', '{"exports":{".":{"require":"./dist/preview.js","import":"./dist/preview.mjs"}}}');
      put('node_modules/docx-preview/dist/preview.js');
      const archive = await pack('npm-exports');
      assert(checkPackage(archive).checked > 40);
      fs.unlinkSync(path.join(source, 'node_modules/docx-preview/dist/preview.js'));
      const missing = await pack('npm-exports-missing');
      assert.throws(() => checkPackage(missing), /docx-preview\/dist\/preview.js/);
      put('node_modules/mysql2/package.json', '{"main":"index.js"}');
      put('node_modules/docx-preview/package.json', '{"main":"index.js"}');
    });
    fs.unlinkSync(path.join(source, 'plugins/example.js'));
    await test('全部内置插件遗漏被拒绝', async () => {
      const archive = await pack('plugins');
      assert.throws(() => checkPackage(archive), /缺少内置插件/);
    });
    put('plugins/example.js');
    const appOutDir = path.join(temp, 'packaged');
    fs.mkdirSync(path.join(appOutDir, 'resources'), { recursive: true });
    fs.copyFileSync(positive, path.join(appOutDir, 'resources/app.asar'));
    await test('配置中的afterPack检查实际归档', async () => {
      const hook = require(path.resolve(root, pkg.build.afterPack));
      await hook({ appOutDir });
      fs.unlinkSync(path.join(appOutDir, 'resources/app.asar'));
      await assert.rejects(() => hook({ appOutDir }), /找不到/);
    });
  } finally {
    const resolved = path.resolve(temp);
    if (path.dirname(resolved) !== path.resolve(os.tmpdir()) || !path.basename(resolved).startsWith('myide-package-test-')) throw Error('Unsafe cleanup');
    fs.rmSync(resolved, { recursive: true, force: true });
  }
  console.log('结果: ' + passed + ' 通过, 0 失败');
})().catch((e) => { console.error(e); process.exitCode = 1; });
