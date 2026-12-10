const fs = require('fs'), path = require('path'), assert = require('assert/strict'), { JSDOM } = require('jsdom');
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
let passed = 0;
function fixture() {
  const dom = new JSDOM(fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8'), { url: 'https://git.test', runScripts: 'outside-only' });
  const w = dom.window, notices = [], calls = [];
  w.MI = { toast: text => notices.push(text), copyText() {} };
  w.App = { updateStatusbar() {}, showTool: tool => calls.push(tool), getTool: () => 'git' };
  w.Viewer = { openTabs: [] }; w.Tree = { setGitStatus() {} };
  w.Modal = { show: box => { w.document.querySelector('#br-box')?.remove(); w.document.body.append(box); }, hide() {}, confirm: async () => false };
  w.myIDE = { readFile: async () => ({ error: 'missing' }), git: new Proxy({
    status: async () => ({ isRepo: true, root: 'C:/repo', branch: 'dev', completeness: 'complete', changed: [{ file: 'src/a.txt', status: 'modified' }] }),
    aheadBehind: async () => ({ ahead: 0, behind: 0 }), opState: async () => ({ state: 'NORMAL' }), conflicts: async () => ({ files: [] }),
    listRemotes: async () => ({ remotes: [{ name: 'origin', url: 'https://user:secret@git.test/repo.git', branches: [] }] })
  }, { get: (target, key) => target[key] || (async () => ({ ok: true })) }) };
  w.eval(fs.readFileSync(path.join(__dirname, '../renderer/git-panel.js'), 'utf8')); w.GitPanel.rootDir = 'C:/repo';
  return { w, notices, calls, q: selector => w.document.querySelector(selector) };
}
async function test(name, run) {
  const f = fixture(); try { await f.w.GitPanel.refresh(); await run(f); passed++; console.log('ok ' + name); } finally { f.w.close(); }
}
(async () => {
  await test('菜单展开收起、直出历史显示选项放弃改动及刷新实际执行', async ({ w, q, calls }) => {
    const choose = async label => { q('#cd-tools-more').click(); const item = [...w.document.querySelectorAll('#git-float-menu .ctx-item')].find(x => x.textContent === label); assert(item, label); item.click(); await tick(); };
    await choose('收起全部'); assert([...w.document.querySelectorAll('.git-sec-body')].every(x => x.style.display === 'none'));
    await choose('展开全部'); assert([...w.document.querySelectorAll('.git-sec-body')].some(x => x.style.display !== 'none'));
    q('#cd-log').click(); assert(calls.includes('log')); q('#cd-view-opts').click(); assert(q('#git-float-menu').textContent.includes('分组'));
    let confirmed = false, discarded = false;
    w.Modal.confirm = async () => { confirmed = true; return false; }; w.myIDE.git.discardFiles = async () => { discarded = true; return { ok: 1, failed: [] }; };
    q('#cd-discard').click(); assert(confirmed); assert(!discarded);
    await choose('搁置改动'); assert(q('#sv-box'));
    q('#cd-tools-more').click(); const menu = q('#git-float-menu'); menu.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); assert(!q('#git-float-menu'));
    q('#cd-tools-more').click(); const oldItem = [...w.document.querySelectorAll('#git-float-menu .ctx-item')].find(x => x.textContent === '搁置改动');
    q('#sv-box')?.remove(); w.GitPanel.rootDir = 'C:/other'; oldItem.click(); assert(!q('#sv-box')); assert(!q('#git-float-menu')); w.GitPanel.rootDir = 'C:/repo'; await w.GitPanel.refresh();
    let refreshed = false; w.myIDE.git.status = async () => { refreshed = true; return { isRepo: true, changed: [], completeness: 'complete' }; }; await q('#cd-refresh').onclick(); assert(refreshed);
  });
  await test('差异读取勾选文件并展示正文，异常有反馈且恢复按钮', async ({ w, q, notices }) => {
    const cb = q('.cf-check'); cb.checked = true; cb.dispatchEvent(new w.Event('change', { bubbles: true }));
    let read = false; w.myIDE.git.diffUnstaged = async (root, file) => { assert.equal(root, 'C:/repo'); assert.equal(file, 'src/a.txt'); read = true; return { file, oldText: '旧正文', newText: '新正文', hunks: [{ oldStart: 1, newStart: 1, rows: [{ type: 'del', aNum: 1, aText: '旧正文' }, { type: 'add', bNum: 1, bText: '新正文' }] }] }; };
    await q('#cd-diff').onclick(); assert(read); assert(q('.diff-wrap').textContent.includes('旧正文')); assert(q('.diff-wrap').textContent.includes('新正文'));
    w.myIDE.git.diffUnstaged = async () => { throw Error('网络 https://user:secret@host/repo'); }; await q('#cd-diff').onclick(); assert(notices.some(t => t.includes('差异读取失败'))); assert(!notices.join().includes('secret')); assert(!q('#cd-diff').disabled); assert(!q('#cd-diff').hasAttribute('aria-busy'));
  });
  await test('远程地址遮蔽密码，跨主机切换保留草稿与已保存认证', async ({ w, q }) => {
    await q('#cd-remote').onclick(); assert(!q('#br-box').textContent.includes('secret')); assert(q('#rm-auth-summary').textContent.includes('地址或系统')); assert(!q('#rm-auth').open); assert(q('#rm-add-form').hidden);
    q('.rm-config').click(); assert(q('#rm-auth').open); assert(q('#rm-credentials').hidden);
    assert.match(q('#rm-auth-note').textContent, /地址已带凭证/);
    w.myIDE.git.checkRemote = async () => ({ ok: true, authSource: 'url' });
    await q('#rm-check').onclick();
    assert.match(q('#rm-check-result').textContent, /仓库地址中的凭证/);
    w.myIDE.git.checkRemote = async () => ({ ok: true, authSource: 'anonymous' });
    await q('#rm-check').onclick();
    assert.match(q('#rm-check-result').textContent, /本次未使用凭证/);
    q('#rm-edit-auth').click(); assert(!q('#rm-credentials').hidden);
    q('#rm-user').value = 'alice'; q('#rm-pass').value = 'draft-one';
    const host = h => { q('#rm-host').value = h; q('#rm-host').dispatchEvent(new w.Event('change')); };
    host('other.test'); q('#rm-user').value = 'bob'; q('#rm-pass').value = 'draft-two'; host('git.test'); assert.equal(q('#rm-pass').value, 'draft-one');
    q('#rm-auth-form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true })); host('other.test'); assert.equal(q('#rm-pass').value, 'draft-two'); host('git.test'); assert.equal(q('#rm-user').value, 'alice'); assert(q('#rm-auth-note').textContent.includes('已保存'));
    assert.equal(JSON.parse(w.localStorage.getItem('myide-git-auth-map'))['git.test'].password, 'draft-one');
  });
  await test('添加与移除调用正确仓库，切项目后旧弹窗失效', async ({ w, q }) => {
    let remotes = [{ name: 'origin', url: 'https://git.test/repo', branches: [] }], added = 0, removed = 0;
    w.myIDE.git.listRemotes = async () => ({ remotes });
    w.myIDE.git.addRemote = async (root, r) => { assert.equal(root, 'C:/repo'); added++; remotes = [...remotes, { ...r, branches: [] }]; return { ok: true }; };
    w.myIDE.git.removeRemote = async (root, name) => { assert.equal(root, 'C:/repo'); removed++; remotes = remotes.filter(r => r.name !== name); return { ok: true }; };
    await q('#cd-remote').onclick(); q('#rm-toggle-add').click(); q('#rm-name').value = 'backup'; q('#rm-url').value = 'https://backup.test/repo'; await q('#rm-add-form').onsubmit({ preventDefault() {} }); assert.equal(added, 1); assert.equal(w.document.querySelectorAll('.rm-item').length, 2);
    w.Modal.confirm = async () => true; await w.document.querySelectorAll('.rm-del')[1].onclick(); assert.equal(removed, 1); assert.equal(w.document.querySelectorAll('.rm-item').length, 1);
    w.GitPanel.rootDir = 'C:/other'; await q('.rm-del').onclick(); assert.equal(removed, 1); await q('#rm-add-form').onsubmit({ preventDefault() {} }); assert.equal(added, 1);
  });
  await test('保存失败不报告成功，删除确认期间切项目不执行', async ({ w, q, notices }) => {
    await q('#cd-remote').onclick(); q('#rm-user').value = 'user'; w.Storage.prototype.setItem = () => { throw Error('disk full'); }; q('#rm-auth-form').dispatchEvent(new w.Event('submit', { cancelable: true })); assert(notices.some(t => t.includes('保存失败'))); assert(!notices.some(t => t.startsWith('已保存')));
    let removed = false; w.myIDE.git.removeRemote = async () => { removed = true; return { ok: true }; }; w.Modal.confirm = async () => { w.GitPanel.rootDir = 'C:/other'; return true; }; await q('.rm-del').onclick(); assert(!removed);
  });
  await test('推送认证失败打开对应仓库，保存后验证连接，重试回到同一目标的预览', async ({ w, q }) => {
    w.myIDE.git.listRemotes = async () => ({ remotes: [
      { name: 'origin', url: 'https://origin.test/project.git' },
      { name: 'mirror', url: 'https://mirror.test:3000/project.git' }
    ] });
    let pushes = 0;
    w.myIDE.git.push = async () => {
      pushes++;
      return { ok: false, code: 'AUTH', remote: 'mirror', branch: 'dev', error: '认证失败' };
    };
    await w.GitPanel.doPush(true, { remote: 'mirror' });
    const notice = q('#cd-sync-status');
    assert(notice.textContent.includes('mirror/dev'));
    await notice.querySelector('button').onclick();
    assert.equal(q('#rm-host').value, 'mirror.test:3000');
    assert.equal(q('#rm-auth').closest('.rm-item').dataset.remote, 'mirror');
    assert(q('#rm-auth').open);
    assert(!q('#rm-credentials').hidden);
    q('#rm-user').value = 'alice';
    q('#rm-pass').value = 'test-token';
    q('#rm-auth-form').dispatchEvent(new w.Event('submit', { cancelable: true }));
    assert.equal(q('[data-remote="mirror"] .rm-cred').textContent, '已保存凭证');
    w.myIDE.git.checkRemote = async (root, args) => {
      assert.equal(root, 'C:/repo');
      assert.equal(args.name, 'mirror');
      assert.equal(args.auth['mirror.test:3000'].password, 'test-token');
      return { ok: true, authSource: 'myide' };
    };
    await q('#rm-check').onclick();
    assert.match(q('#rm-check-result').textContent, /本次携带KiraKira 保存的凭证/);
    w.myIDE.git.listPushCommits = async (root, remote) => {
      assert.equal(root, 'C:/repo');
      assert.equal(remote, 'mirror');
      return { ok: true, remote, branch: 'dev', count: 1, commits: [] };
    };
    const retry = [...notice.querySelectorAll('button')].find(button => button.textContent === '重试推送');
    await retry.onclick();
    assert(q('#pp-box').textContent.includes('mirror/dev'));
    assert.equal(pushes, 1);
  });
  await test('编辑已有仓库地址时保留远程名并提交旧地址，新增同名不会覆盖', async ({ w, q }) => {
    const original = 'https://user:secret@git.test/repo.git';
    let writes = 0;
    w.myIDE.git.addRemote = async (root, options) => {
      writes++;
      assert.equal(root, 'C:/repo');
      assert.equal(options.name, 'origin');
      assert.equal(options.previousUrl, original);
      assert.equal(options.url, 'https://git.test/new.git');
      return { ok: true };
    };
    await w.GitPanel.openRemoteDialog();
    q('#rm-toggle-add').click();
    q('#rm-name').value = 'origin';
    q('#rm-url').value = 'https://git.test/new.git';
    await q('#rm-add-form').onsubmit({ preventDefault() {} });
    assert.equal(writes, 0);
    q('.rm-edit').click();
    assert(q('#rm-name').readOnly);
    assert.equal(q('#rm-url').value, 'https://git.test/repo.git');
    q('#rm-url').value = 'https://git.test/new.git';
    await q('#rm-add-form').onsubmit({ preventDefault() {} });
    assert.equal(writes, 1);
    await w.GitPanel.refresh();
  });
  await test('远程仓库支持一键迁出 URL 内嵌凭证与 4 步连接体检一键修复', async ({ w, q }) => {
    let remotes = [{ name: 'origin', url: 'http://reed:pass123@134.175.67.86:3000/reed/work-docs.git', branches: [] }];
    let migrated = null, proxyFixed = null, lockCleared = 0;
    w.myIDE.git.listRemotes = async () => ({ remotes });
    w.myIDE.git.addRemote = async (_root, cfg) => {
      migrated = cfg;
      remotes = [{ name: cfg.name, url: cfg.url, branches: [] }];
      return { ok: true };
    };
    w.myIDE.git.clearIndexLock = async () => { lockCleared++; return { ok: true, removed: true }; };
    w.myIDE.git.setHostDirectProxy = async (_root, cfg) => { proxyFixed = cfg; return { ok: true, origin: cfg.url }; };
    w.myIDE.git.diagnoseRemote = async (_root, opts) => ({
      ok: true,
      env: { branch: 'main', upstream: 'origin/main', host: '134.175.67.86:3000', origin: 'http://134.175.67.86:3000', userName: 'reed', userEmail: 'reed@test', proxy: 'http://127.0.0.1:7890', indexLock: { exists: true, ageMs: 60000 }, opState: 'NORMAL' },
      steps: opts?.probe ? [
        { id: 'repo', state: 'err', code: 'INDEX_LOCK', title: '1. 发现残留锁文件', desc: '阻塞提交' },
        { id: 'network', state: 'err', code: 'PROXY_UNREACHABLE', title: '2. 代理不可达', desc: '无法连接代理' },
      ] : [],
    });
    await w.GitPanel.openRemoteDialog();
    await tick();
    const migBtn = q('.rm-migrate-btn');
    assert(migBtn, '地址内嵌凭证时展示一键迁出按钮');
    await migBtn.onclick();
    await tick();
    assert.equal(migrated.url, 'http://134.175.67.86:3000/reed/work-docs.git', '迁出后清理地址内明文凭证');
    assert.equal(JSON.parse(w.localStorage.getItem('myide-git-auth-map'))['134.175.67.86:3000'].username, 'reed', '同时保存到 MyIDE 安全凭证');
    await q('#rm-run-diag').onclick();
    await tick();
    const fixes = [...w.document.querySelectorAll('.rm-step-fix')];
    assert.equal(fixes.length, 2, '体检渲染每步对应的修复按钮');
    await fixes[0].onclick();
    assert.equal(lockCleared, 1, '点击清理锁文件调用 clearIndexLock');
    await fixes[1].onclick();
    assert.equal(proxyFixed.url, 'http://134.175.67.86:3000', '点击设为直连调用 setHostDirectProxy');
  });
  await test('提交分节支持可拖拽手风琴分栏：收起自动贴底、多节展开可拖高度并持久化与双击均分', async ({ w, q }) => {
    w.myIDE.git.status = async () => ({
      isRepo: true, root: 'C:/repo', branch: 'dev', completeness: 'complete',
      changed: [
        { file: 'src/a.txt', status: 'modified' },
        { file: 'docs/u1.md', status: 'added' },
        { file: 'docs/u2.md', status: 'added' },
      ],
    });
    await w.GitPanel.refresh({ force: true });
    await tick();
    const list = q('#commit-list');
    assert(list.classList.contains('has-split-secs'), '启用手风琴分栏布局');
    const secChanges = list.querySelector('.git-sec-wrap[data-sec-key="changes"]');
    const secUntracked = list.querySelector('.git-sec-wrap[data-sec-key="untracked"]');
    assert(secChanges && secUntracked, '存在更改与未跟踪两个分节');

    // 两节都展开时，中间出现可拖拽分割线
    let sash = list.querySelector('.git-sec-sash.resizable');
    assert(sash && sash.getAttribute('role') === 'separator', '双节展开时分割线可拖拽');

    // 模拟布局高度后拖拽分割线：更改拉高、未跟踪变窄并持久化权重
    secChanges.getBoundingClientRect = () => ({ height: 200 });
    secUntracked.getBoundingClientRect = () => ({ height: 200 });
    sash.dispatchEvent(new w.MouseEvent('mousedown', { button: 0, clientY: 200, bubbles: true, cancelable: true }));
    w.dispatchEvent(new w.MouseEvent('mousemove', { clientY: 280, bubbles: true }));
    w.dispatchEvent(new w.MouseEvent('mouseup', { clientY: 280, bubbles: true }));
    const saved = JSON.parse(w.localStorage.getItem('myide-git-sec-weights') || '{}');
    assert(saved.changes > saved.untracked, '向下拖拽后更改权重高于未跟踪: ' + JSON.stringify(saved));

    // 双击分割线恢复均分
    sash.dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
    const resetSaved = JSON.parse(w.localStorage.getItem('myide-git-sec-weights') || '{}');
    assert.equal(resetSaved.changes, 1, '双击恢复更改权重均分');
    assert.equal(resetSaved.untracked, 1, '双击恢复未跟踪权重均分');

    // 收起未跟踪后，未跟踪贴底（flex: 0 0 auto），仅剩更改吃满空间且分割线不可拖
    secUntracked.querySelector('.git-sec-title').click();
    await tick();
    assert(secUntracked.classList.contains('is-collapsed'), '点击标题收起未跟踪');
    assert.equal(secUntracked.style.flex, '0 0 auto', '收起分节只占标题行高度贴底');
    assert(!list.querySelector('.git-sec-sash.resizable'), '仅单节展开时隐藏可拖拽手柄');
  });
  console.log('Git操作入口 ' + passed + ' 通过 / 0 失败');
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
