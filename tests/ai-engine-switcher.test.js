const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const aiSource = fs.readFileSync(path.join(__dirname, '../renderer/ai-panel.js'), 'utf8');
const settingsSource = fs.readFileSync(path.join(__dirname, '../renderer/settings.js'), 'utf8');
const browserSource = fs.readFileSync(path.join(__dirname, '../renderer/browser.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8');

const tick = () => new Promise(resolve => setImmediate(resolve));

function createFixture(storage = {}) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://engine-switcher.test' });
  const w = dom.window;
  for (const [k, v] of Object.entries(storage)) w.localStorage.setItem(k, v);
  const syncOverlayCalls = [];
  w.App = {
    root: 'C:/fixture/project',
    getPageContext: () => ({ id: 'project', name: '项目', projectContext: true }),
    showAi: () => w.document.getElementById('ai-panel').classList.remove('hidden'),
    getProjects: () => [],
    knownProjects: () => [],
    showTool() {},
    refreshAll() {},
  };
  w.Viewer = { activeTab: null };
  w.MI = { toast() {}, log() {} };
  w.BrowserPanel = { syncOverlay: () => syncOverlayCalls.push(Date.now()) };
  w.Modal = {
    stack: [],
    show(box) { this.stack.push(box); w.document.body.append(box); },
    hide() { const box = this.stack.pop(); box?.remove(); box?.onModalHide?.(); },
    confirm: async () => true,
  };
  w.Shortcuts = { cancelCapture() {}, onChanged: () => () => {} };
  w.myIDE = {
    fs: { readFile: async () => ({ error: 'missing' }), readDir: async () => [], pickFile: async () => '' },
    ai: {
      permissions: async root => ({
        ok: true,
        root,
        config: { permWrite: 'confirm', permRun: 'confirm', codexPermission: 'read-only', antigravityPermission: 'ask', allowPaths: [], denyCmds: [] },
        revision: 0,
      }),
      updatePermissions: async (root, cfg) => ({ ok: true, root, config: cfg, revision: 1 }),
      onPermissionsChanged() {},
      onStopped() {},
      onChunk() {},
      onDone() {},
      onDshEvent() {},
      onCodexEvent() {},
      onAntigravityEvent() {},
      onAntigravityDesktopEvent() {},
      dshOptions: async () => ({ ok: true, configOptions: [] }),
      codexOptions: async () => ({ ok: true, configOptions: [] }),
      codexSessions: async () => ({ ok: true, items: [] }),
      antigravityOptions: async () => ({ ok: true, configOptions: [], capabilities: { send: true, config: true } }),
      antigravitySessions: async () => ({ ok: true, items: [], projects: [] }),
      antigravityDesktopList: async () => ({ ok: true, items: [] }),
      antigravityDesktopWatch: async () => ({ ok: true }),
      antigravityDesktopBridgeStatus: async () => ({ ok: true, installed: false }),
      antigravityLifecycle: async () => ({ ok: true, supported: false }),
      codexLifecycle: async () => ({ ok: true, supported: false }),
      abort: async () => ({ ok: true }),
      finish: async () => ({ ok: true }),
      clearSession: async () => ({ ok: true }),
    },
  };
  w.eval(aiSource);
  w.eval(settingsSource);
  w.AiPanel.init();
  w.App.showAi();
  return { w, doc: w.document, syncOverlayCalls };
}

(async () => {
  // 1) 默认 6 个引擎渲染自定义下拉按钮与自定义弹出列表，并同步隐藏 #ai-engine
  {
    const { w, doc, syncOverlayCalls } = createFixture();
    try {
      const sw = doc.getElementById('ai-engine-switcher');
      const sel = doc.getElementById('ai-engine');
      assert.equal(sw.dataset.mode, 'dropdown');
      assert(sel.classList.contains('sr-only'), '原生 select 应视觉隐藏并保留 DOM 兼容');
      assert.equal(doc.querySelector('#ai-engine-trigger .ai-engine-trigger-label').textContent, '普通助手');

      doc.getElementById('ai-engine-trigger').click();
      const pop = doc.querySelector('.ai-engine-pop');
      assert(pop, '点击下拉触发器应打开自定义弹出层');
      assert.equal(pop.dataset.view, 'pick');
      assert.equal(pop.querySelectorAll('.ai-engine-opt').length, 6);
      assert(syncOverlayCalls.length >= 1, '打开弹层应通知 BrowserPanel.syncOverlay');

      pop.querySelector('.ai-engine-opt[data-engine="antigravity"]').click();
      await tick();
      assert.equal(doc.querySelector('.ai-engine-pop'), null, '选中后应关闭弹层');
      assert.equal(w.AiPanel.getConfig().engine, 'antigravity');
      assert.equal(sel.value, 'antigravity');
      assert.equal(doc.querySelector('#ai-engine-trigger .ai-engine-trigger-label').textContent, 'Antigravity（CLI）');
      console.log('  ok 默认 6 引擎使用自定义下拉弹层切换并同步 #ai-engine');
    } finally { w.close(); }
  }

  // 2) 配置为 2–3 个显示引擎后自动切换为顶部快捷分段栏，支持一键直切 + 智能短标签区分同名变体 + 持久化
  {
    const { w, doc } = createFixture();
    try {
      const sw = doc.getElementById('ai-engine-switcher');
      doc.getElementById('ai-engine-cfg-btn').click();
      const pop = doc.querySelector('.ai-engine-pop');
      assert.equal(pop.dataset.view, 'config');
      // 取消勾选 standard / dsh / codex-cli / antigravity-desktop，仅留 codex + antigravity
      for (const id of ['standard', 'dsh', 'codex-cli', 'antigravity-desktop']) {
        pop.querySelector(`.ai-engine-cfg-item[data-toggle-engine="${id}"]`).click();
      }
      await tick();
      assert.deepEqual([...w.AiPanel.getVisibleEngines()], ['codex', 'antigravity']);
      assert.deepEqual(JSON.parse(w.localStorage.getItem('myide-ai-visible-engines')), ['codex', 'antigravity']);
      assert.equal(sw.dataset.mode, 'segmented', '2 个引擎应自动切换为快捷分段按钮');
      const segs = [...sw.querySelectorAll('.ai-engine-seg-btn')];
      assert.deepEqual(segs.map(b => b.dataset.engine), ['codex', 'antigravity']);
      assert.deepEqual(segs.map(b => b.textContent), ['Codex', 'Antigravity']);
      // 取消勾选原激活项 standard 后，应自动切到第一个可见引擎 codex
      assert.equal(w.AiPanel.getConfig().engine, 'codex');
      assert(segs[0].classList.contains('is-active'));

      // 一键点击第二个分段直接切换，不需展开下拉
      segs[1].click();
      await tick();
      assert.equal(w.AiPanel.getConfig().engine, 'antigravity');
      assert.equal(doc.getElementById('ai-engine').value, 'antigravity');
      assert(sw.querySelector('.ai-engine-seg-btn[data-engine="antigravity"]').classList.contains('is-active'));

      // 同家族变体同时显示时自动区分标签
      w.AiPanel.setVisibleEngines(['codex', 'codex-cli']);
      await tick();
      assert.deepEqual([...sw.querySelectorAll('.ai-engine-seg-btn')].map(b => b.textContent), ['Codex 原生', 'Codex CLI']);

      w.AiPanel.setVisibleEngines(['antigravity', 'antigravity-desktop']);
      await tick();
      assert.deepEqual([...sw.querySelectorAll('.ai-engine-seg-btn')].map(b => b.textContent), ['AGY CLI', 'AGY 桌面']);

      // 3 个引擎保持紧凑分段栏
      w.AiPanel.setVisibleEngines(['standard', 'codex', 'antigravity']);
      await tick();
      assert.equal(sw.dataset.mode, 'segmented');
      assert.deepEqual([...sw.querySelectorAll('.ai-engine-seg-btn')].map(b => b.textContent), ['普通', 'Codex', 'AGY']);
      console.log('  ok 2–3 个可见引擎自动切换一键分段栏、智能短标签与 localStorage 持久化');
    } finally { w.close(); }
  }

  // 3) 至少保留 1 个引擎 + 单引擎精简模式 + 全选恢复 + 临时激活隐藏引擎不覆盖用户配置
  {
    const { w, doc } = createFixture({
      'myide-ai-visible-engines': JSON.stringify(['antigravity']),
      'myide-ai-cfg': JSON.stringify({ engine: 'antigravity' }),
    });
    try {
      const sw = doc.getElementById('ai-engine-switcher');
      assert.equal(sw.dataset.mode, 'single');
      assert.equal(w.AiPanel.setVisibleEngines([]), false, '不得清空全部可见引擎');
      assert.deepEqual([...w.AiPanel.getVisibleEngines()], ['antigravity']);

      // 单项点击直接打开配置弹层，且最后 1 项锁定不可取消
      doc.getElementById('ai-engine-trigger').click();
      const pop = doc.querySelector('.ai-engine-pop');
      assert.equal(pop.dataset.view, 'config');
      const onlyRow = pop.querySelector('.ai-engine-cfg-item[data-toggle-engine="antigravity"]');
      assert(onlyRow.classList.contains('is-locked'));
      onlyRow.click();
      assert.deepEqual([...w.AiPanel.getVisibleEngines()], ['antigravity']);

      // 程序切换到一个未勾选的引擎：顶部临时展示激活项，但不破坏保存的可见配置
      await w.AiPanel.setConfig({ engine: 'dsh' });
      assert.deepEqual([...w.AiPanel.getVisibleEngines()], ['antigravity']);
      assert.equal(sw.dataset.mode, 'segmented');
      assert(sw.querySelector('.ai-engine-seg-btn[data-engine="dsh"].is-active.is-temp'));

      // 全选恢复全部 6 个并回到下拉模式
      pop.querySelector('#ai-engine-select-all').click();
      await tick();
      assert.equal(w.AiPanel.getVisibleEngines().length, 6);
      assert.equal(sw.dataset.mode, 'dropdown');
      console.log('  ok 至少保留 1 项守卫、单引擎精简模式、临时激活项与全选恢复通过');
    } finally { w.close(); }
  }

  // 4) 设置页 AI 面板中的「顶部快捷栏显示」与 AiPanel 实时同步 + 浏览器遮挡白名单登记
  {
    const { w, doc } = createFixture();
    try {
      w.Settings.open('ai');
      const chips = doc.querySelectorAll('#ai-cfg-visible-chips .set-eng-vis-chip');
      assert.equal(chips.length, 6);
      for (const id of ['standard', 'dsh', 'codex-cli', 'antigravity-desktop']) {
        doc.querySelector(`#ai-cfg-visible-chips .set-eng-vis-chip[data-vis-eng="${id}"]`).click();
      }
      assert.deepEqual([...w.AiPanel.getVisibleEngines()], ['codex', 'antigravity']);
      assert.match(doc.getElementById('ai-cfg-visible-meta').textContent, /已显示 2\/6 · 快捷分段切换/);
      assert.equal(doc.getElementById('ai-engine-switcher').dataset.mode, 'segmented');
      assert(browserSource.includes('.ai-engine-pop:not([hidden]):not(.hidden)'), 'browser.js 必须登记 .ai-engine-pop 几何遮挡保护');
      console.log('  ok 设置页显示项配置双向同步与浏览器浮层保护登记通过');
    } finally { w.close(); }
  }

  console.log('AI 执行模式自适应切换器测试：全部 4 组通过');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
