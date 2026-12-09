'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const root = path.join(__dirname, '..');
const P = 'C:/project', key = 'myide-session:' + P;
const tick = () => new Promise(r => setTimeout(r, 0));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const plain = v => JSON.parse(JSON.stringify(v));

function fixture(saved) {
  const dom = new JSDOM('<!doctype html><body><footer id="statusbar"></footer></body>', { url: 'http://localhost/', runScripts: 'dangerously' });
  const w = dom.window, calls = [], notices = [];
  if (saved !== undefined) w.localStorage.setItem(key, typeof saved === 'string' ? saved : JSON.stringify(saved));
  w.DocumentPaths = require('../renderer/document-paths.js');
  w.App = { root: P, tool: 'project', getTool() { return this.tool; }, setTool(t) { this.tool = t; calls.push(['tool', t]); } };
  w.MI = { toast(m) { notices.push(m); }, async copyText(t) { calls.push(['copy', t]); } };
  w.Modal = { stack: [], show(box) { this.stack.push(box); w.document.body.append(box); }, hide() { const b = this.stack.pop(); b?.onModalHide?.(); b?.remove(); }, async confirm() { return true; } };
  w.Tree = { expanded: [], getExpandedPaths() { return this.expanded; }, setExpandedPaths(list) { this.expanded = [...list]; calls.push(['expanded', list]); }, select(p) { calls.push(['select', p]); } };
  w.Viewer = {
    openTabs: [], activeTab: null, cm: null,
    batchTabs(fn) { return fn(); },
    addLazyTab(p, o) { this.openTabs.push({ path: p, lazy: true, content: null, mode: null, scrollTop: o.scrollTop, restoreLine: o.line, pinned: !!o.pinned, retention: o.preview ? 'preview' : 'regular', reader: !!o.reader }); },
    activate(i) { const t = this.openTabs[i]; this.activeTab = t; t.lazy = false; t.mode = 'edit'; calls.push(['activate', t.path]); },
    revealLine(l) { calls.push(['line', l]); },
  };
  w.eval(fs.readFileSync(path.join(root, 'renderer/session.js'), 'utf8'));
  return { w, calls, notices, read: () => w.localStorage.getItem(key), close: () => dom.window.close() };
}

async function viewerFixture(saved) {
  const dom = new JSDOM(fs.readFileSync(path.join(root, 'renderer/index.html'), 'utf8'), { url: 'https://fixture.test', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, calls = [], notices = [], renders = [], reads = [];
  await tick();
  Object.defineProperty(w.navigator, 'platform', { value: 'Win32' });
  if (saved !== undefined) w.localStorage.setItem(key, typeof saved === 'string' ? saved : JSON.stringify(saved));
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  w.Range.prototype.getClientRects = () => [];
  w.Range.prototype.getBoundingClientRect = () => rect;
  w.App = { root: P, getTool: () => 'project', setTool: t => calls.push(['tool', t]), ftIcon: () => '<svg></svg>', updateStatusbar() {}, refreshOutline() {} };
  w.Tree = { getExpandedPaths: () => [], setExpandedPaths: p => calls.push(['expanded', p]), select: p => calls.push(['select', p]) };
  w.MI = { toast: s => notices.push(s) };
  w.Modal = { stack: [] };
  w.Shortcuts = { bindings: () => [], onChanged() {}, invalidateContext() {} };
  w.TabPicker = { refresh: () => renders.push([...w.document.querySelectorAll('#tab-scroll .tab')].map(row => row.dataset.path)) };
  const bridge = { readFile: async p => { reads.push(p); return { content: 'line one\nline two\nline three', encoding: 'utf8' }; }, onChanged() {} };
  w.myIDE = { fs: bridge };
  for (const file of ['vendor/cm6-bundle.min.js', 'text-lines.js', 'code-editor.js', 'document-paths.js', 'tab-descriptions.js', 'viewer.js', 'session.js']) {
    w.eval(fs.readFileSync(path.join(root, 'renderer', file), 'utf8'));
  }
  return { w, calls, notices, renders, reads, bridge, read: () => w.localStorage.getItem(key), close: () => { w.Viewer.cm?.destroy(); w.close(); } };
}

(async () => {
  let passed = 0;
  async function test(name, saved, fn, make = fixture) {
    const f = await make(saved);
    try { await fn(f); passed++; console.log('ok ' + name); } finally { f.close(); }
  }

  await test('状态栏不再注入常驻恢复按钮，遇到缺失文件/无效项静默跳过并按最新状态正常保存', { tabs: [{}, P + '/missing.md', { p: P + '/b', s: 22, l: 3, f: true }], active: P + '/b', expanded: [P + '/dir'], tool: 'outline' }, async f => {
    const r = await f.w.Session.restore();
    assert.equal(r.status, 'ready');
    assert.equal(r.blocked, false);
    assert.equal(f.w.document.getElementById('session-recovery-status'), null, '状态栏不出现常驻恢复按钮');
    assert.equal(r.entries.length, 2);
    assert.equal(r.entries[0].status, 'pending');
    assert.equal(r.entries[1].status, 'loaded');
    assert(f.calls.some(c => c[0] === 'line' && c[1] === 3));
    assert(f.calls.some(c => c[0] === 'tool' && c[1] === 'outline'));
    assert(f.calls.some(c => c[0] === 'expanded'));
    // 下次保存直接干净自愈覆盖，不冻结
    assert.equal(f.w.Session.saveNow().ok, true);
    assert.deepEqual(JSON.parse(f.read()).tabs.map(t => t.p), [P + '/missing.md', P + '/b']);
  });

  await test('坏 JSON 静默后台备份一次后自动自愈，不弹窗、不挂状态栏按钮、不阻塞后续保存', '{broken', async f => {
    const r = await f.w.Session.restore();
    assert.equal(r.blocked, false);
    assert.equal(r.errors.length, 1);
    assert.equal(f.w.document.getElementById('session-recovery-status'), null);
    assert.equal(f.notices.length, 0, '损坏会话不弹错误 toast 打扰用户');
    const backups = Object.keys(f.w.localStorage).filter(k => k.startsWith('myide-session-backup:'));
    assert.equal(backups.length, 1);
    assert.equal(f.w.localStorage.getItem(backups[0]), '{broken');
    // 后续打开新文件可以直接保存，不再锁死
    f.w.Viewer.openTabs = [{ path: P + '/fresh.md', mode: 'edit' }];
    f.w.Viewer.activeTab = f.w.Viewer.openTabs[0];
    assert.equal(f.w.Session.saveNow().ok, true);
    assert.deepEqual(JSON.parse(f.read()).tabs.map(t => t.p), [P + '/fresh.md']);
  });

  await test('兼容旧版旁存快照 myide-session-current 并在下次保存时自动合并清理', '{broken', async f => {
    f.w.localStorage.setItem('myide-session-current:' + P, JSON.stringify({ base: '{broken', state: { tabs: [P + '/migrated.md'], active: P + '/migrated.md' } }));
    await f.w.Session.restore();
    assert.equal(f.w.Viewer.activeTab.path, P + '/migrated.md');
    assert.equal(f.w.Session.saveNow().ok, true);
    assert.equal(f.w.localStorage.getItem('myide-session-current:' + P), null, '合并后清理旧旁存键');
    assert.deepEqual(JSON.parse(f.read()).tabs.map(t => t.p), [P + '/migrated.md']);
  });

  await test('拒绝邻居项目、相对路径、点段、NUL 和无效展开，合法项继续恢复', { tabs: ['C:/project2/a', 'relative', P + '/../other/a', P + '/nul\0', P + '/valid'], active: 'C:/project2/a', expanded: [P + '/dir', 'C:/project2/dir'], tool: 'outline' }, async f => {
    const r = await f.w.Session.restore();
    assert.deepEqual(plain(f.w.Viewer.openTabs.map(t => t.path)), [P + '/valid']);
    assert(r.errors.length >= 6);
    assert.deepEqual(plain(f.calls.find(c => c[0] === 'expanded')[1]), [P + '/dir']);
    assert(!f.calls.some(c => c[0] === 'activate'));
  });

  await test('路径大小写/分隔符重复只登记一次，旧路径数组与活动文件在列表外均兼容', { tabs: [P + '/a', 'c:\\PROJECT\\a', P + '/b'], active: P + '/c' }, async f => {
    const r = await f.w.Session.restore();
    assert.equal(r.status, 'ready');
    assert.deepEqual(plain(f.w.Viewer.openTabs.map(t => t.path)), [P + '/a', P + '/b', P + '/c']);
    assert.equal(f.w.Viewer.activeTab.path, P + '/c');
  });

  await test('读取失败不阻断目录与工具恢复，未知旧工具名静默跳过', { tabs: [P + '/a', P + '/b'], active: P + '/a', expanded: [P + '/dir'], tool: 'unknown-old-tool' }, async f => {
    f.w.Viewer.activate = function (i) { this.activeTab = this.openTabs[i]; this.activeTab.error = 'ENOENT'; this.activeTab.mode = 'error'; };
    const r = await f.w.Session.restore();
    assert.equal(r.blocked, false);
    assert.equal(r.entries[0].status, 'failed');
    assert.equal(f.w.Viewer.openTabs.length, 2);
    assert(f.calls.some(c => c[0] === 'expanded'));
    assert(!f.calls.some(c => c[0] === 'tool'));
  });

  await test('旧项目加载迟到不污染新项目，恢复在途不覆盖原记录', { tabs: [{ p: P + '/a', l: 8 }], active: P + '/a', expanded: [P + '/dir'], tool: 'outline' }, async f => {
    const gate = deferred(), activate = f.w.Viewer.activate, raw = f.read();
    f.w.Viewer.activate = function (i) { activate.call(this, i); this.activeTab.loadPromise = gate.promise; };
    const pending = f.w.Session.restore();
    await tick();
    assert.equal(f.w.Session.saveNow().protected, true, '恢复在途禁止写空快照覆盖原记录');
    assert.equal(f.read(), raw);
    f.w.App.root = 'C:/other';
    gate.resolve();
    const r = await pending;
    assert.equal(r.status, 'stale');
    assert(!f.calls.some(c => ['line', 'tool', 'expanded'].includes(c[0])));
    assert.equal(f.w.localStorage.getItem('myide-session:C:/other'), null);
  });

  await test('保存过滤跨项目和 dirty 未保存标签，保留 preview 与行号', { tabs: [] }, async f => {
    const a = { path: P + '/a', mode: 'edit' }, b = { path: 'C:/project2/b' }, c = { path: P + '/c', dirty: true }, d = { path: P + '/d', retention: 'preview' };
    f.w.Viewer.openTabs = [a, b, c, d]; f.w.Viewer.activeTab = a;
    f.w.Viewer.cm = { view: { state: { selection: { main: { head: 7 } }, doc: { lineAt: () => ({ number: 4 }) } } } };
    assert(f.w.Session.saveNow().ok);
    const s = JSON.parse(f.read());
    assert.deepEqual(s.tabs.map(t => t.p), [P + '/a', P + '/d']);
    assert.equal(s.tabs[1].preview, true);
    assert.equal(s.tabs[0].l, 4);
    assert.equal(s.active, P + '/a');
  });

  const manyTabs = Array.from({ length: 86 }, (_, i) => ({ p: P + '/docs/file-' + i + '.js', s: i * 7, l: i % 4 + 1, ...(i % 13 === 0 ? { f: true } : {}), ...(i === 85 ? { preview: true } : {}), ...(i === 80 ? { reader: true } : {}) }));
  await test('真实 Viewer 恢复 86 标签只提交 3 次并保留 dirty 未保存正文，单条失败静默跳过', { tabs: manyTabs, active: manyTabs[85].p, tool: 'outline' }, async f => {
    const { w } = f, dirtySpec = manyTabs[0];
    w.Viewer.addLazyTab(dirtySpec.p);
    const dirty = w.Viewer.openTabs[0];
    Object.assign(dirty, { dirty: true, lazy: false, mode: 'edit', content: 'UNSAVED', scrollTop: 731, restoreLine: 9 });
    const before = { ...dirty }, add = w.Viewer.addLazyTab;
    w.Viewer.addLazyTab = (p, opts) => { if (p === manyTabs[10].p) throw Error('registration injected'); return add(p, opts); };
    f.bridge.readFile = async p => { f.reads.push(p); return { error: 'read injected' }; };
    f.renders.length = 0;
    const report = await w.Session.restore();
    assert.equal(f.renders.length, 3);
    assert.equal(w.Viewer.openTabs.length, 85);
    assert.equal(w.Viewer.openTabs.find(t => t.path === dirtySpec.p), dirty);
    assert.deepEqual({ ...dirty }, before);
    assert.equal(report.blocked, false);
    assert.equal(w.document.getElementById('session-recovery-status'), null);
    assert.deepEqual(f.reads, [manyTabs[85].p]);
    assert(f.calls.some(c => c[0] === 'tool' && c[1] === 'outline'));
    assert(w.Session.saveNow().ok);
    assert(!JSON.parse(f.read()).tabs.some(t => t.p === dirty.path));
  }, viewerFixture);

  console.log('会话恢复：' + passed + ' 通过 / 0 失败');
})().catch(e => { console.error(e.stack); process.exitCode = 1; });
