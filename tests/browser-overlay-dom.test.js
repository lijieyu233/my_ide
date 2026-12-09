const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { createService } = require('../src/main/browser/browser-tab-views');
const { createService: createToolShortcuts } = require('../src/main/browser/tool-shortcuts');

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
let passed = 0;

function fixture(options = {}) {
  const dom = new JSDOM(fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8'), {
    url: 'https://overlay.test',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;
  const calls = [];
  let activeTool = options.initialTool ?? 'browser';
  let collapsed = false;

  w.MI = { toast() {} };
  w.Theme = { current: () => 'crimson', isLight: () => false };
  w.App = {
    root: null,
    getTool: () => activeTool,
    showTool(name) {
      if (activeTool === 'browser' && name !== 'browser') w.BrowserPanel.hide();
      activeTool = name;
      if (name === 'browser') w.BrowserPanel.show();
    },
    switchTool(name) { this.showTool(name); },
    closeBrowser() { this.showTool('project'); },
    setEditorCollapsed(next) {
      collapsed = !!next;
      d.body.classList.toggle('editor-collapsed', collapsed);
      if (activeTool === 'browser') w.BrowserPanel.syncEditorVisibility();
    },
    toggleSidebar(next) { d.body.classList.toggle('sidebar-collapsed', next); },
    toggleRightSidebar(next) { d.body.classList.toggle('rsb-collapsed', next); },
    isEditorFullscreen: () => false,
    setEditorFullscreen() {},
  };
  w.Modal = {
    stack: [],
    show(box) {
      const mask = d.getElementById('modal-mask');
      mask.classList.remove('hidden');
      mask.append(box);
      this.stack.push(box);
    },
    hide() {
      this.stack.pop()?.remove();
      if (!this.stack.length) d.getElementById('modal-mask').classList.add('hidden');
    },
    prompt: async () => '名称',
    confirm: async () => true,
  };
  w.myIDE = {
    browser: {
      viewOpen: async (url, id, bounds) => {
        calls.push({ op: 'open', url, id, bounds: bounds || null });
        return { ok: true };
      },
      viewHide: async (opts) => {
        calls.push({ op: 'hide', snapshot: !!opts?.snapshot });
        return { ok: true, image: opts?.snapshot ? 'data:image/png;base64,AA==' : null };
      },
      viewBounds: rect => calls.push({ op: 'bounds', rect }),
      viewNav: async command => calls.push({ op: 'nav', command }),
      closeTabs: async ids => calls.push({ op: 'close', ids }),
      selectTab: async id => calls.push({ op: 'select', id }),
      setColorScheme: async mode => { calls.push({ op: 'colorScheme', mode }); return { ok: true }; },
      onState(cb) { w.__browserState = cb; },
      onCmd: cb => { w.__browserCmd = cb; },
      onNewTab() {},
    },
  };

  w.eval(fs.readFileSync(path.join(__dirname, '../renderer/browser-tabs.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(__dirname, '../renderer/browser.js'), 'utf8'));
  w.BrowserPanel.init();

  const viewEl = d.getElementById('browser-view');
  const setViewRect = rect => {
    Object.defineProperty(viewEl, 'getBoundingClientRect', {
      value: () => ({ x: 0, y: 0, left: 0, top: 0, right: rect.width || 0, bottom: rect.height || 0, width: 0, height: 0, ...rect }),
      configurable: true,
    });
  };
  if (options.viewRect !== false) {
    setViewRect(options.viewRect || { x: 240, y: 72, left: 240, top: 72, right: 1200, bottom: 820, width: 960, height: 748 });
  }

  return {
    w,
    d,
    calls,
    setTool: name => { activeTool = name; },
    setViewRect,
    q: sel => d.querySelector(sel),
    close() { w.BrowserPanel.hide(); w.close(); },
  };
}

async function test(name, fn) {
  fn();
  passed++;
  console.log('ok ' + name);
}

async function testDom(name, fn, options) {
  const f = fixture(options);
  try {
    await fn(f);
    passed++;
    console.log('ok ' + name);
  } finally {
    f.close();
  }
}

(async () => {
  await test('browserTabViews.detachAll() 一次性摘除多个遗留挂载视图并忽略已脱离视图', () => {
    const removed = [];
    const cv = {
      children: [],
      removeChildView(v) {
        removed.push(v.id);
        this.children = this.children.filter(item => item !== v);
      },
    };
    const externalOverlay = { id: 'approval-view' };
    const service = createService({
      getWindow: () => ({ contentView: cv }),
      createView: id => ({ id, webContents: { isDestroyed: () => false, close() {} } }),
    });
    const a = service.activate('tab-a');
    const b = service.activate('tab-b');
    const c = service.activate('tab-c');
    // 模拟 bwView 失配导致池内多个视图及审批视图同时挂在 contentView 中
    cv.children.push(a, b, c, externalOverlay);
    assert.equal(service.owns(a), true);
    assert.equal(service.owns(externalOverlay), false);

    service.detachAll(cv);
    assert.deepEqual(removed.sort(), ['tab-a', 'tab-b', 'tab-c']);
    assert.deepEqual(cv.children, [externalOverlay], '仅摘除浏览器池内视图，不误伤审批视图');

    // 再次调用 detachAll：已脱离视图应静默忽略，不抛错且不重复 removeChildView
    const before = removed.length;
    service.detachAll(cv);
    assert.equal(removed.length, before);
  });

  await test('tool-shortcuts 白名单包含 tool-ai 与 ai-toggle 且支持物理键位回退', () => {
    const service = createToolShortcuts();
    const res = service.set([
      { id: 'tool-ai', combos: ['ctrl+alt+a'] },
      { id: 'ai-toggle', combos: ['alt+1', 'ctrl+shift+a'] },
    ]);
    assert.equal(res.ok, true);
    assert.equal(service.match({ type: 'keyDown', key: 'a', control: true, alt: true }), 'tool-ai');
    assert.equal(service.match({ type: 'keyDown', key: '1', alt: true }), 'ai-toggle');
    assert.equal(service.match({ type: 'keyDown', key: 'Process', code: 'Digit1', alt: true }), 'ai-toggle');
    assert.equal(service.match({ type: 'keyDown', key: 'Process', code: 'KeyA', control: true, shift: true }), 'ai-toggle');
    assert.equal(service.match({ type: 'keyDown', key: 'Process', code: 'KeyA', control: true, alt: true }), 'tool-ai');
  });

  await testDom('切走工具、切回编辑器、零尺寸与折叠状态均摘除视图并阻止 go()/presentTab() 挂载', async f => {
    const { w, calls, setTool, setViewRect } = f;
    w.BrowserPanel.show();
    w.BrowserPanel.go('https://first.test');
    await tick();

    const firstOpen = calls.find(c => c.op === 'open');
    assert(firstOpen, '正常状态允许挂载');
    assert.deepEqual(JSON.parse(JSON.stringify(firstOpen.bounds)), { x: 240, y: 72, width: 960, height: 748 }, 'viewOpen 提前携带 #browser-view 矩形');

    // 1. 切到其他工具（即使 visible 状态未同步清零，App.getTool() !== browser 也禁止挂载）
    calls.length = 0;
    setTool('project');
    w.BrowserPanel.go('https://blocked-by-tool.test');
    w.BrowserPanel.newTab('https://blocked-tab.test');
    await tick();
    assert.equal(calls.filter(c => c.op === 'open').length, 0, '非浏览器工具期间禁止 viewOpen');
    assert(calls.some(c => c.op === 'hide' && c.snapshot === false), '检测到非浏览器工具时立即 0ms hide');

    // 2. 切回编辑器（BrowserPanel.hide）后，go() / newTab() 只更新状态，绝不挂回前景
    setTool('browser');
    w.BrowserPanel.show();
    calls.length = 0;
    w.App.showTool('project');
    assert(calls.some(c => c.op === 'hide' && c.snapshot === false), '切走浏览器触发非快照 hide');
    calls.length = 0;
    w.BrowserPanel.go('https://after-hide.test');
    w.BrowserPanel.newTab('https://after-hide-2.test');
    await tick();
    assert.equal(calls.filter(c => c.op === 'open').length, 0, '面板隐藏后 go()/presentTab() 禁止 viewOpen');

    // 3. 切回浏览器时自动挂载最新待访问页，且零宽/零高矩形禁止挂载
    w.App.showTool('browser');
    await tick();
    assert.equal(calls.filter(c => c.op === 'open').length, 1);
    assert.equal(calls.find(c => c.op === 'open').url, 'https://after-hide-2.test');

    calls.length = 0;
    setViewRect({ x: 0, y: 0, width: 0, height: 0 });
    w.BrowserPanel.go('https://zero-rect.test');
    await tick();
    assert.equal(calls.filter(c => c.op === 'open').length, 0, '零尺寸容器禁止 viewOpen');
    assert(calls.some(c => c.op === 'hide' && c.snapshot === false), '零尺寸时摘除已挂载视图');
  });

  await testDom('Modal、<dialog open>、#theme-menu、.resize-drag-overlay 等浮层均隐藏并阻止挂载穿透', async f => {
    const { w, d, calls, q } = f;
    w.BrowserPanel.show();
    w.BrowserPanel.go('https://base.test');
    await tick();

    const scenarios = [
      {
        name: '设置 Modal (#modal-mask)',
        open() {
          const box = d.createElement('div');
          box.id = 'set-box';
          w.Modal.show(box);
        },
        close() { w.Modal.hide(); },
      },
      {
        name: '<dialog open>',
        open() {
          const dlg = d.createElement('dialog');
          dlg.setAttribute('open', '');
          d.body.append(dlg);
          this._el = dlg;
        },
        close() { this._el.remove(); },
      },
      {
        name: '#theme-menu',
        open() {
          let menu = q('#theme-menu');
          if (!menu) {
            menu = d.createElement('div');
            menu.id = 'theme-menu';
            menu.hidden = true;
            d.body.append(menu);
          }
          menu.hidden = false;
        },
        close() { q('#theme-menu').hidden = true; },
      },
      {
        name: '.resize-drag-overlay',
        open() {
          const ov = d.createElement('div');
          ov.className = 'resize-drag-overlay';
          d.body.append(ov);
          this._el = ov;
        },
        close() { this._el.remove(); },
      },
      {
        name: '.git-float-menu',
        open() {
          const el = d.createElement('div');
          el.className = 'git-float-menu';
          d.body.append(el);
          this._el = el;
        },
        close() { this._el.remove(); },
      },
      {
        name: '#statusbar.sb-fonts-open',
        open() { q('#statusbar').classList.add('sb-fonts-open'); },
        close() { q('#statusbar').classList.remove('sb-fonts-open'); },
      },
      {
        name: '.ai-reading-pop',
        open() {
          const el = d.createElement('div');
          el.className = 'ai-reading-pop';
          q('#ai-panel').append(el);
          this._el = el;
        },
        close() { this._el.remove(); },
      },
    ];

    for (let i = 0; i < scenarios.length; i++) {
      const sc = scenarios[i];
      calls.length = 0;
      sc.open();
      await tick();
      assert(calls.some(c => c.op === 'hide'), sc.name + ' 打开时触发 viewHide');

      const hidesAtOpen = calls.length;
      const targetUrl = 'https://blocked-' + i + '.test';
      w.BrowserPanel.go(targetUrl);
      w.BrowserPanel.newTab('https://blocked-tab-' + i + '.test');
      await tick();
      assert.equal(calls.slice(hidesAtOpen).filter(c => c.op === 'open').length, 0, sc.name + ' 打开期间 go()/presentTab() 不得调用 viewOpen');

      calls.length = 0;
      sc.close();
      await tick();
      const opens = calls.filter(c => c.op === 'open');
      assert.equal(opens.length, 1, sc.name + ' 关闭后应立即恢复挂载，实际 ' + opens.length);
      assert.equal(opens[0].url, 'https://blocked-tab-' + i + '.test', sc.name + ' 关闭后加载最新目标地址');
    }
  });

  await testDom('浮层已开着时切入浏览器，关闭浮层后能正确恢复显示（不黑屏）', async f => {
    const { w, d, calls, q } = f;
    // 先把一个网页存进活动标签并隐藏浏览器面板
    w.BrowserPanel.show();
    w.BrowserPanel.go('https://saved.test');
    await tick();
    w.App.showTool('project');
    await tick();

    // 在非浏览器页打开一个浮层（例如 #theme-menu 和 <dialog open> 依次测试）
    calls.length = 0;
    let menu = q('#theme-menu');
    if (!menu) { menu = d.createElement('div'); menu.id = 'theme-menu'; menu.hidden = true; d.body.append(menu); }
    menu.hidden = false;
    w.App.showTool('browser');
    await tick();
    assert.equal(calls.filter(c => c.op === 'open').length, 0, '带浮层切入浏览器时不立即挂载');

    // 关闭浮层 → 必须恢复挂载，不能因为 presentTab 漏置 overlayHid 而黑屏
    menu.hidden = true;
    await tick();
    assert.equal(calls.filter(c => c.op === 'open').length, 1, '关闭浮层后恢复显示（不黑屏）');

    // 再测在浮层打开状态下切换标签（activateTab / presentTab）
    const firstId = w.BrowserPanel.activeTabId;
    w.BrowserPanel.newTab('https://second-tab.test');
    const secondId = w.BrowserPanel.activeTabId;
    await tick();

    const dlg = d.createElement('dialog');
    dlg.setAttribute('open', '');
    d.body.append(dlg);
    await tick();

    calls.length = 0;
    w.BrowserPanel.activateTab(firstId);
    await tick();
    assert.equal(calls.filter(c => c.op === 'open').length, 0, '浮层开着切标签也不挂载');
    dlg.remove();
    await tick();
    assert.equal(calls.filter(c => c.op === 'open').length, 1, '关闭浮层后恢复显示切换后的标签');
    assert.equal(w.BrowserPanel.activeTabId, firstId);
    assert.notEqual(firstId, secondId);
  });

  await testDom('地址栏下拉选中/回车关闭 #bw-dd 并正常导航，F10 折叠态忽略，reveal 只挂载一次', async f => {
    const { w, d, calls, q } = f;
    w.BrowserPanel.show();
    w.BrowserPanel.addHistory('https://hist.test', '历史页');
    await tick();

    // 模拟输入触发 #bw-dd 展开，然后按回车导航
    const input = q('#bw-url');
    input.value = 'hist';
    input.dispatchEvent(new w.Event('input', { bubbles: true }));
    await tick();
    assert(!q('#bw-dd').classList.contains('hidden'), '输入触发下拉建议');

    calls.length = 0;
    input.value = 'https://enter-from-dd.test';
    input.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await tick();
    assert(q('#bw-dd').classList.contains('hidden'), '回车后关闭下拉');
    assert.equal(calls.filter(c => c.op === 'open').length, 1, '从下拉回车仍正常挂载一次');

    // editor-collapsed 状态下按 F10 不得把已隐藏的编辑区拉出
    w.App.setEditorCollapsed(true);
    await tick();
    assert(d.body.classList.contains('editor-collapsed'));
    d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F10', bubbles: true, cancelable: true }));
    assert(d.body.classList.contains('editor-collapsed'), 'F10 在折叠态被忽略');
    assert.equal(w.BrowserPanel.immersive, false);
    w.__browserCmd?.('immersive');
    assert.equal(w.BrowserPanel.immersive, false, '转发的 immersive 命令在折叠态同样忽略');
    w.App.setEditorCollapsed(false);

    // aiOperation('reveal') 不连续触发 3 次 viewOpen
    w.App.showTool('project');
    w.App.setEditorCollapsed(true);
    calls.length = 0;
    w.BrowserPanel.aiOperation('reveal', { url: 'https://reveal.test' });
    await tick();
    assert.equal(calls.filter(c => c.op === 'open').length, 1, 'reveal 只挂载一次 viewOpen');
  });

  await testDom('renderEmpty() 收藏胶囊升级为 badge+title+host，最近访问行含 .be-row-ic SVG 图标', async f => {
    const { w, q } = f;
    w.BrowserPanel.addHistory('https://example.org/docs', '文档示例');
    w.BrowserPanel.show();
    await tick();

    const chips = [...q('#be-favs').querySelectorAll('.be-chip')];
    assert(chips.length >= 5, '收藏胶囊存在');
    const gh = chips.find(c => c.querySelector('.be-chip-title')?.textContent === 'GitHub');
    assert(gh, '包含 .be-chip-title 为 GitHub 的紧凑卡片');
    assert.equal(gh.querySelector('.be-chip-badge')?.textContent, 'G', '首字母微徽章');
    assert.equal(gh.querySelector('.be-chip-host')?.textContent, 'github.com', '副域名展示');

    const rows = [...q('#be-history').querySelectorAll('.be-row')];
    assert.equal(rows.length, 1, '最近访问渲染 1 条');
    assert(rows[0].querySelector('.be-row-ic svg.ic'), '最近访问行左侧含内联 SVG 图标');
    assert.equal(rows[0].querySelector('.be-nm')?.textContent, '文档示例');
    assert.equal(rows[0].querySelector('.be-host')?.textContent, 'example.org');

    // 点击仍可正常导航
    rows[0].click();
    await tick();
    assert.equal(w.BrowserPanel.url, 'https://example.org/docs');
  });

  await testDom('主题菜单不与网页重叠时不摘除视图；重叠关闭时保留快照直至 viewOpen 落地防闪烁', async f => {
    const { w, d, q, calls, setViewRect } = f;
    w.BrowserPanel.show();
    w.BrowserPanel.go('https://example.com');
    await tick();
    const viewEl = q('#browser-view');
    setViewRect({ left: 200, top: 70, right: 900, bottom: 700, width: 700, height: 630 });

    let menu = q('#theme-menu');
    if (!menu) { menu = d.createElement('div'); menu.id = 'theme-menu'; menu.hidden = true; d.body.append(menu); }

    // 1. 主题菜单落在右侧 AI 面板上方（left=960 > right=900），与网页零重叠 → 不触发 viewHide
    menu.getBoundingClientRect = () => ({ left: 960, top: 42, right: 1180, bottom: 360, width: 220, height: 318 });
    calls.length = 0;
    menu.hidden = false;
    await tick();
    assert.equal(calls.filter(c => c.op === 'hide').length, 0, '不与网页重叠的主题菜单不摘除原生视图');
    menu.hidden = true;
    await tick();

    // 2. 主题菜单与网页重叠 → 摘除并贴快照；关闭后直到 viewOpen resolve 前都保留快照桥接
    menu.getBoundingClientRect = () => ({ left: 680, top: 42, right: 900, bottom: 360, width: 220, height: 318 });
    const origHide = w.myIDE.browser.viewHide;
    const origOpen = w.myIDE.browser.viewOpen;
    w.myIDE.browser.viewHide = async (opts) => {
      calls.push({ op: 'hide', opts });
      return { ok: true, image: 'data:image/png;base64,iVBORw0KGgo=' };
    };
    let resolveOpen;
    w.myIDE.browser.viewOpen = (url, tabId, bounds) => {
      calls.push({ op: 'open', url, tabId, bounds });
      return new Promise(r => { resolveOpen = () => r({ ok: true }); });
    };
    try {
      menu.hidden = false;
      await tick(); await tick();
      assert(viewEl.querySelector('.bw-overlay-snapshot'), '重叠期间显示网页快照');
      menu.hidden = true;
      await tick();
      assert(viewEl.querySelector('.bw-overlay-snapshot'), 'viewOpen 完成前保持快照不出现空白闪烁');
      resolveOpen();
      await tick(); await new Promise(r => setTimeout(r, 35));
      assert(!viewEl.querySelector('.bw-overlay-snapshot'), 'viewOpen 落地一帧后清理桥接快照');
    } finally {
      w.myIDE.browser.viewHide = origHide;
      w.myIDE.browser.viewOpen = origOpen;
    }
  });

  await testDom('垂直标签栏展开/收起及全屏状态实时同步原生 viewBounds', async f => {
    const { w, d, calls, setViewRect, q } = f;
    w.BrowserPanel.show();
    w.BrowserPanel.go('https://vtabs-bounds.test');
    await tick();

    calls.length = 0;
    setViewRect({ x: 240, y: 72, left: 240, top: 72, right: 1200, bottom: 820, width: 960, height: 748 });
    q('#bw-vtabs-toggle').click();
    assert.equal(w.BrowserPanel.vtabsExpanded, true, '点击展开垂直标签栏');
    setViewRect({ x: 436, y: 72, left: 436, top: 72, right: 1200, bottom: 820, width: 764, height: 748 });
    // 展开动作应立即同步一次 viewBounds，保证原生视口紧贴 236px 垂直标签栏右侧
    await new Promise(r => setTimeout(r, 40));
    const expandedBounds = calls.filter(c => c.op === 'bounds').map(c => JSON.parse(JSON.stringify(c.rect)));
    assert(expandedBounds.length >= 1, '展开垂直标签栏触发 viewBounds 同步');
    assert.deepEqual(expandedBounds.at(-1), { x: 436, y: 72, width: 764, height: 748 }, 'WebContentsView 边界紧贴展开后标签栏右侧');

    // 收起折回 40px 时也实时同步
    calls.length = 0;
    setViewRect({ x: 240, y: 72, left: 240, top: 72, right: 1200, bottom: 820, width: 960, height: 748 });
    q('#bw-vtabs-toggle').click();
    assert.equal(w.BrowserPanel.vtabsExpanded, false, '点击收起垂直标签栏');
    await new Promise(r => setTimeout(r, 40));
    const collapsedBounds = calls.filter(c => c.op === 'bounds').map(c => JSON.parse(JSON.stringify(c.rect)));
    assert(collapsedBounds.length >= 1, '收起垂直标签栏触发 viewBounds 同步');
    assert.deepEqual(collapsedBounds.at(-1), { x: 240, y: 72, width: 960, height: 748 }, '收起后边界紧贴 40px 图标条右侧');

    // 切入页内全屏（immersive）同步刷新 bounds
    calls.length = 0;
    setViewRect({ x: 0, y: 72, left: 0, top: 72, right: 1200, bottom: 820, width: 1200, height: 748 });
    q('#bw-immersive').click();
    assert(d.body.classList.contains('browser-immersive'));
    await new Promise(r => setTimeout(r, 40));
    assert.deepEqual(JSON.parse(JSON.stringify(calls.filter(c => c.op === 'bounds').at(-1)?.rect)), { x: 0, y: 72, width: 1200, height: 748 }, '页内全屏同步铺满');
  });

  await testDom('非重叠局部浮层（左侧栏右键/右侧AI气泡/状态栏/顶部自动滑出栏）绝不摘除浏览器；移动进入视口立即摘除', async f => {
    const { w, d, q, calls, setViewRect } = f;
    w.BrowserPanel.show();
    w.BrowserPanel.go('https://no-flash.test');
    await tick();
    setViewRect({ x: 380, y: 72, left: 380, top: 72, right: 1520, bottom: 840, width: 1140, height: 768 });

    const mockRect = (el, r) => Object.defineProperty(el, 'getBoundingClientRect', { value: () => r, configurable: true });
    const ctx = q('#ctx-menu');
    mockRect(ctx, { left: 100, top: 180, right: 280, bottom: 360, width: 180, height: 180 });
    const sb = q('#statusbar');
    mockRect(sb, { left: 0, top: 850, right: 1920, bottom: 876, width: 1920, height: 26 });
    const dshPop = q('#ai-dsh-popover');
    if (dshPop) mockRect(dshPop, { left: 1560, top: 90, right: 1880, bottom: 260, width: 320, height: 170 });
    const tb = q('#toolbar');
    mockRect(tb, { left: 0, top: 0, right: 1920, bottom: 36, width: 1920, height: 36 });

    calls.length = 0;
    // 1. 左侧会话/项目栏右键菜单（与浏览器零重叠）
    ctx.classList.remove('hidden');
    await tick();
    assert.equal(calls.filter(c => c.op === 'hide').length, 0, '左侧栏右键菜单不触发 viewHide');

    // 2. 右键菜单从左侧栏直接挪到浏览器区域（不先隐藏只改 style.left）→ 立即摘除
    mockRect(ctx, { left: 500, top: 180, right: 680, bottom: 360, width: 180, height: 180 });
    ctx.style.left = '500px';
    await tick();
    assert(calls.some(c => c.op === 'hide'), '右键菜单移入网页区域后立即触发 viewHide');

    // 挪回左侧栏或关闭 → 恢复挂载
    calls.length = 0;
    ctx.classList.add('hidden');
    await tick();
    assert.equal(calls.filter(c => c.op === 'open').length, 1, '关闭重叠右键菜单后恢复挂载');

    // 3. 右侧 AI 浮层、状态栏字号、左侧 Git 浮层、顶栏自动滑出（均不重叠）→ 零 viewHide
    calls.length = 0;
    sb.classList.add('sb-fonts-open');
    const aiPop = d.createElement('div');
    aiPop.className = 'ai-reading-pop';
    mockRect(aiPop, { left: 1560, top: 80, right: 1860, bottom: 280, width: 300, height: 200 });
    q('#ai-panel').append(aiPop);
    const gitMenu = d.createElement('div');
    gitMenu.className = 'git-float-menu';
    mockRect(gitMenu, { left: 40, top: 120, right: 260, bottom: 300, width: 220, height: 180 });
    d.body.append(gitMenu);
    if (dshPop) { dshPop.hidden = false; dshPop.style.display = 'block'; }
    d.body.classList.add('chrome-autohide-top', 'chrome-peek-top');
    w.BrowserPanel.syncOverlay();
    await tick();
    assert.equal(calls.filter(c => c.op === 'hide').length, 0, '所有非重叠局部浮层均不触发 viewHide');
    sb.classList.remove('sb-fonts-open');
    aiPop.remove();
    gitMenu.remove();
    if (dshPop) { dshPop.style.display = ''; dshPop.hidden = true; }
    d.body.classList.remove('chrome-autohide-top', 'chrome-peek-top');
  });

  await testDom('两阶段无闪烁摘除（先贴快照再摘 view）、空闲态不闪进度条、重复 bounds 去重', async f => {
    const { w, d, q, calls, setViewRect } = f;
    w.BrowserPanel.show();
    w.BrowserPanel.go('https://two-phase.test');
    await tick();
    setViewRect({ x: 300, y: 72, left: 300, top: 72, right: 1200, bottom: 800, width: 900, height: 728 });
    const viewEl = q('#browser-view');

    // 1. 重复 resize 且 rect 未变 → 仅发一次 viewBounds（去重）
    calls.length = 0;
    w.dispatchEvent(new w.Event('resize'));
    w.dispatchEvent(new w.Event('resize'));
    w.dispatchEvent(new w.Event('resize'));
    await tick();
    assert.equal(calls.filter(c => c.op === 'bounds').length, 1, '相同矩形连续 syncBounds 自动去重');

    // 2. 空闲态收到 loading:false 回推不触发 100% 进度条闪烁
    const prog = q('#bw-prog');
    prog.style.width = '0';
    w.BrowserPanel.onState({ tabId: w.BrowserPanel.activeTabId, url: 'https://two-phase.test', title: 'Test', loading: false, canBack: false, canFwd: false });
    assert.equal(prog.style.width, '0px', '空闲态重挂回推不闪进度条');

    // 3. 两阶段 deferDetach：阶段1返回 { detached: false, image } → 先挂载快照 img 再调阶段2 viewHide({ snapshot: false })
    const hideCalls = [];
    const origHide = w.myIDE.browser.viewHide;
    w.myIDE.browser.viewHide = async (opts) => {
      hideCalls.push({ opts, hasSnapshotInDom: !!viewEl.querySelector('.bw-overlay-snapshot') });
      if (opts?.snapshot && opts?.deferDetach) {
        return { ok: true, image: 'data:image/png;base64,iVBORw0KGgo=', detached: false };
      }
      return { ok: true, image: null, detached: true };
    };
    try {
      const box = d.createElement('div');
      w.Modal.show(box);
      await tick();
      await new Promise(r => setTimeout(r, 40));
      assert.equal(hideCalls.length, 2, '两阶段摘除依次执行快照捕获与最终摘除');
      assert.equal(hideCalls[0].opts.snapshot, true);
      assert.equal(hideCalls[0].opts.deferDetach, true);
      assert.equal(hideCalls[1].opts.snapshot, false);
      assert.equal(hideCalls[1].hasSnapshotInDom, true, '阶段2摘除 WebContentsView 时快照已贴入 DOM 背景');
      w.Modal.hide();
      await tick();
    } finally {
      w.myIDE.browser.viewHide = origHide;
    }
  });

  await testDom('主题菜单在右侧面板空间足够时自动向右避让浏览器视口，避免摘除网页', async f => {
    const { w, d, q, setViewRect } = f;
    w.eval(fs.readFileSync(path.join(__dirname, '../renderer/theme.js'), 'utf8'));
    Object.defineProperty(w, 'innerWidth', { value: 1920, configurable: true });
    w.BrowserPanel.show();
    w.BrowserPanel.go('https://theme-dodge.test');
    await tick();
    setViewRect({ x: 380, y: 72, left: 380, top: 72, right: 1535, bottom: 900, width: 1155, height: 828 });
    const trigger = q('#btn-theme');
    Object.defineProperty(trigger, 'getBoundingClientRect', {
      value: () => ({ left: 1595, top: 4, right: 1630, bottom: 32, width: 35, height: 28 }),
      configurable: true,
    });
    w.Theme.initPicker(trigger);
    trigger.click();
    const menu = q('#theme-menu');
    assert.equal(menu.hidden, false, '点击主题按钮打开菜单');
    assert.equal(menu.style.right, 'auto', '避让模式下切换为左锚定');
    assert(parseFloat(menu.style.left) >= 1539, '主题菜单完全落在浏览器视口右侧（零重叠）: left=' + menu.style.left);
    trigger.click();
  });

  await testDom('主题切换同一帧合并防连环闪：同色系互切不刷 color-scheme，浅深切换只下发一次，重叠关闭双帧后撤快照', async f => {
    const { w, d, q, calls, setViewRect } = f;
    w.eval(fs.readFileSync(path.join(__dirname, '../renderer/theme.js'), 'utf8'));
    w.eval(fs.readFileSync(path.join(__dirname, '../renderer/motion.js'), 'utf8'));
    let vtCalls = 0;
    d.startViewTransition = cb => { vtCalls++; cb(); return { ready: Promise.resolve() }; };
    d.documentElement.animate = () => ({});

    w.BrowserPanel.show();
    w.BrowserPanel.go('https://theme-flash-fix.test');
    await tick();
    const viewEl = q('#browser-view');
    setViewRect({ x: 240, y: 72, left: 240, top: 72, right: 1200, bottom: 820, width: 960, height: 748 });

    // 让主题菜单与浏览器视口重叠，触发截图保护流程
    Object.defineProperty(w, 'innerWidth', { value: 1220, configurable: true });
    const trigger = q('#btn-theme');
    Object.defineProperty(trigger, 'getBoundingClientRect', {
      value: () => ({ left: 1020, top: 4, right: 1046, bottom: 30, width: 26, height: 26 }),
      configurable: true,
    });
    w.Theme.initPicker(trigger);

    let resolveOpen;
    const origHide = w.myIDE.browser.viewHide;
    const origOpen = w.myIDE.browser.viewOpen;
    w.myIDE.browser.viewHide = async opts => {
      calls.push({ op: 'hide', snapshot: !!opts?.snapshot, deferDetach: !!opts?.deferDetach });
      return { ok: true, image: opts?.snapshot ? 'data:image/png;base64,iVBORw0KGgo=' : null, detached: !opts?.deferDetach };
    };
    w.myIDE.browser.viewOpen = (url, tabId, bounds) => {
      calls.push({ op: 'open', url, tabId, bounds });
      return new Promise(r => { resolveOpen = () => r({ ok: true }); });
    };

    try {
      // 1. 打开主题菜单：先定位再显示，贴快照遮挡原生视图
      trigger.click();
      const menu = q('#theme-menu');
      assert.equal(menu.hidden, false, '主题菜单已打开');
      await tick(); await tick();
      assert(viewEl.querySelector('.bw-overlay-snapshot'), '菜单与浏览器重叠期间贴上网页快照');

      // 2. 从深色 codex 切换到同为深色的 cyber-nightcity（带风格切换 style-cyber）：
      //    - 同为深色绝不发 browser:color-scheme
      //    - 同一帧合并 close + body.className，只触发 1 次 viewOpen
      //    - 原生浏览器可见期间不触发根文档 startViewTransition
      calls.length = 0;
      menu.querySelector('[data-theme="cyber-nightcity"]').click();
      assert.equal(menu.hidden, true, '点击主题项后菜单立即关闭');
      assert.equal(w.Theme.current(), 'cyber-nightcity');
      assert.equal(vtCalls, 0, '内置浏览器可见时禁止根文档 startViewTransition');
      assert.equal(calls.filter(c => c.op === 'colorScheme').length, 0, '同为深色主题互切绝不下发 color-scheme');
      await tick();
      assert.equal(calls.filter(c => c.op === 'open').length, 1, '同帧合并仅触发 1 次 viewOpen');
      assert(viewEl.querySelector('.bw-overlay-snapshot'), 'viewOpen 未完成前保留桥接快照');
      resolveOpen();
      await tick(); await new Promise(r => setTimeout(r, 40));
      assert(!viewEl.querySelector('.bw-overlay-snapshot'), 'viewOpen 落地后撤除桥接快照');

      // 3. 切到浅色主题 jelly-light（仅在深浅确实变化时下发 1 次 colorScheme）
      w.localStorage.removeItem('myide-browser-darkmode');
      calls.length = 0;
      trigger.click();
      await tick(); await tick();
      menu.querySelector('[data-theme="jelly-light"]').click();
      assert.equal(calls.filter(c => c.op === 'colorScheme').length, 1, '深色切浅色仅下发 1 次 color-scheme');
      assert.equal(calls.filter(c => c.op === 'colorScheme')[0].mode, 'light');
      await tick();
      resolveOpen();
      await tick(); await new Promise(r => setTimeout(r, 40));

      // 4. 同为浅色主题互切（jelly-light -> pop-warhol）：不再重复下发 color-scheme
      calls.length = 0;
      trigger.click();
      await tick(); await tick();
      menu.querySelector('[data-theme="pop-warhol"]').click();
      assert.equal(calls.filter(c => c.op === 'colorScheme').length, 0, '同为浅色主题互切绝不下发 color-scheme');
      await tick();
      resolveOpen();
      await tick(); await new Promise(r => setTimeout(r, 40));
    } finally {
      w.myIDE.browser.viewHide = origHide;
      w.myIDE.browser.viewOpen = origOpen;
    }
  });

  await testDom('新增漏网弹层(#toolbar-more-pop/.ai-ctx-pop/.ai-at-pop/#tree-hide-menu)按几何精确让位，全屏 chrome-peek 不误拆及崩溃恢复闭环', async f => {
    const { w, d, q, calls, setViewRect } = f;
    w.BrowserPanel.show();
    w.BrowserPanel.go('https://hardened.test');
    await tick();
    setViewRect({ x: 300, y: 72, left: 300, top: 72, right: 1200, bottom: 820, width: 900, height: 748 });
    const mockRect = (el, r) => Object.defineProperty(el, 'getBoundingClientRect', { value: () => r, configurable: true });

    // 1. 非重叠区的 #toolbar-more-pop / .ai-ctx-pop / .ai-at-pop / #tree-hide-menu 绝不触发 viewHide
    const hideMenu = q('#tree-hide-menu');
    mockRect(hideMenu, { left: 60, top: 100, right: 260, bottom: 240, width: 200, height: 140 });
    const morePop = d.createElement('div');
    morePop.id = 'toolbar-more-pop';
    morePop.hidden = true;
    d.body.append(morePop);
    mockRect(morePop, { left: 1250, top: 40, right: 1450, bottom: 200, width: 200, height: 160 });
    const aiCtxPop = d.createElement('div');
    aiCtxPop.className = 'ai-ctx-pop';
    mockRect(aiCtxPop, { left: 1260, top: 300, right: 1520, bottom: 500, width: 260, height: 200 });

    calls.length = 0;
    hideMenu.hidden = false;
    morePop.hidden = false;
    q('#ai-panel').append(aiCtxPop);
    d.body.classList.add('browser-fullscreen', 'chrome-autohide-top', 'chrome-peek-top');
    await tick();
    assert.equal(calls.filter(c => c.op === 'hide').length, 0, '非重叠区浮层与全屏 chrome-peek 绝不误拆浏览器');

    // 2. 当 #toolbar-more-pop 移入浏览器区域时立即摘除，关闭后恢复挂载
    d.body.classList.remove('browser-fullscreen', 'chrome-autohide-top', 'chrome-peek-top');
    hideMenu.hidden = true;
    aiCtxPop.remove();
    mockRect(morePop, { left: 500, top: 120, right: 700, bottom: 300, width: 200, height: 180 });
    morePop.style.left = '500px';
    await tick();
    assert(calls.some(c => c.op === 'hide'), '#toolbar-more-pop 重叠网页时立即摘除');
    calls.length = 0;
    morePop.remove();
    await tick();
    assert.equal(calls.filter(c => c.op === 'open').length, 1, '关闭 #toolbar-more-pop 后恢复挂载');

    // 3. 网页渲染进程崩溃（render-process-gone）后显示恢复提示，点重试立即重挂恢复
    const tid = w.BrowserPanel.activeTabId;
    w.__browserState({ tabId: tid, err: '网页进程意外终止（crashed）', failedUrl: 'https://hardened.test', crashed: true });
    await tick();
    assert(!q('#browser-error').classList.contains('hidden'), '崩溃后显示错误恢复页');
    assert(q('#browser-error .be-sub').textContent.includes('网页进程意外终止'), '展示明确进程崩溃提示');
    calls.length = 0;
    q('#bw-err-retry').click();
    await tick();
    assert.equal(calls.filter(c => c.op === 'open').length, 1, '点击重试触发 viewOpen 恢复网页');
  });

  console.log('浏览器遮挡与新标签页 DOM ' + passed + ' 通过 / 0 失败');
})().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
