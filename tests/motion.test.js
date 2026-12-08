const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('PASS ' + name);
}

function createFixture({ saved = {}, reducedMedia = false, withViewTransition = false } = {}) {
  const html = read('renderer/index.html');
  const dom = new JSDOM(html, {
    url: 'https://motion.test',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;
  for (const [k, v] of Object.entries(saved)) w.localStorage.setItem(k, v);

  w.matchMedia = (q) => ({
    matches: /prefers-reduced-motion:\s*reduce/.test(q) ? reducedMedia : false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  });

  w.myIDE = {
    clip: { copy: () => true },
    fs: { pickImage: async () => '' },
    plugins: { loadAll: async () => [], onChanged: () => {} },
    browser: { setToolKeys: async () => ({ ok: true }), onToolShortcut: () => {} },
  };
  w.DocumentPaths = { key: (v) => v || null };
  w.Viewer = {
    openTabs: [],
    activeTab: null,
    applyFontSize: () => {},
    getTabLineMode: () => 'wrap',
  };
  w.App = {
    root: 'D:/project',
    tool: 'project',
    showTool() {},
    getTool() { return this.tool; },
  };
  w.Modal = {
    stack: [],
    show(box) {
      const mask = d.getElementById('modal-mask');
      mask.classList.remove('hidden');
      box.classList.add('modal-panel');
      mask.appendChild(box);
      this.stack.push(box);
    },
    hide() {
      const top = this.stack.pop();
      top?.remove();
      if (!this.stack.length) d.getElementById('modal-mask').classList.add('hidden');
      top?.onModalHide?.();
    },
    confirm: async () => true,
    prompt: async () => null,
  };

  let vtCalls = 0;
  let animCalls = 0;
  if (withViewTransition) {
    d.startViewTransition = (cb) => {
      vtCalls++;
      cb();
      return { ready: Promise.resolve() };
    };
    d.documentElement.animate = () => {
      animCalls++;
      return {};
    };
  }

  for (const file of [
    'renderer/theme.js',
    'renderer/plugin-loader.js',
    'renderer/shortcuts.js',
    'renderer/settings.js',
    'renderer/ai-settings-registry.js',
    'renderer/motion.js',
  ]) {
    w.eval(read(file));
  }

  return {
    w,
    d,
    getVtCalls: () => vtCalls,
    getAnimCalls: () => animCalls,
    close: () => w.close(),
  };
}

(async () => {
  await test('motion.css 包含完整 Motion Token、7 大家族联动与三档降级规则', async () => {
    const css = read('renderer/motion.css');
    assert(!css.startsWith('%TSD-Header'), '不应含绿盾密文头');
    assert(!css.includes('\uFFFD'), '不应含损坏字节');
    for (const token of [
      '--dur-instant',
      '--dur-fast',
      '--dur-normal',
      '--dur-slow',
      '--ease-out',
      '--ease-spring',
      '--motion-press-scale',
    ]) {
      assert(css.includes(token), '缺少变量 ' + token);
    }
    for (const styleCls of [
      'body.style-jelly',
      'body.style-pop',
      'body.style-pixel',
      'body.style-construct',
      'body.style-impress',
      'body.style-atom',
      'body.style-cyber',
    ]) {
      assert(css.includes(styleCls), '缺少风格联动 ' + styleCls);
    }
    assert(css.includes('body.motion-reduced'));
    assert(css.includes('body.motion-off'));
    assert(css.includes('@media (prefers-reduced-motion: reduce)'));
    assert(css.includes('::view-transition-new(root)'));

    const html = read('renderer/index.html');
    assert(html.indexOf('styles.css') < html.indexOf('motion.css'), 'motion.css 应在 styles.css 之后引入');
    assert(html.indexOf('app.js') < html.indexOf('motion.js'), 'motion.js 应在 app.js 之后引入');
  });

  await test('Motion 档位切换、非法值回退与系统减弱动效自动降级', async () => {
    const f1 = createFixture();
    try {
      const { w, d } = f1;
      assert.equal(w.Motion.getLevel(), 'standard');
      assert.equal(w.Motion.effectiveLevel(), 'standard');
      assert(d.body.classList.contains('motion-standard'));

      w.Motion.setLevel('reduced');
      assert.equal(w.localStorage.getItem('myide-motion'), 'reduced');
      assert(d.body.classList.contains('motion-reduced'));
      assert(!d.body.classList.contains('motion-standard'));

      w.Motion.setLevel('off');
      assert.equal(w.localStorage.getItem('myide-motion'), 'off');
      assert(d.body.classList.contains('motion-off'));

      w.Motion.setLevel('invalid-value');
      assert.equal(w.Motion.getLevel(), 'standard');
      assert(d.body.classList.contains('motion-standard'));

      await tick(60);
      assert(d.body.classList.contains('motion-ready'));
    } finally {
      f1.close();
    }

    const f2 = createFixture({ reducedMedia: true });
    try {
      assert.equal(f2.w.Motion.getLevel(), 'standard');
      assert.equal(f2.w.Motion.effectiveLevel(), 'reduced');
      assert(f2.d.body.classList.contains('motion-reduced'));
    } finally {
      f2.close();
    }
  });

  await test('SettingKeys 注册 motion.level 并支持校验读写', async () => {
    const f = createFixture();
    try {
      const { w } = f;
      const keys = w.SettingKeys.list('motion');
      assert.equal(keys.length, 1);
      assert.equal(keys[0].key, 'motion.level');
      const readRes = w.SettingKeys.readValues(['motion.level']);
      assert.equal(readRes['motion.level'].type, 'string');
      assert.equal(readRes['motion.level'].value, 'standard');

      const okRes = w.SettingKeys.writeValues({ 'motion.level': 'reduced' });
      assert.equal(okRes['motion.level'].value, 'reduced');
      assert.equal(w.Motion.getLevel(), 'reduced');

      assert.throws(
        () => w.SettingKeys.writeValues({ 'motion.level': 'turbo' }),
        /只能是/
      );
      assert.equal(w.Motion.getLevel(), 'reduced');
    } finally {
      f.close();
    }
  });

  await test('设置→外观自动注入动效分段卡片并支持交互切换', async () => {
    const f = createFixture();
    try {
      const { w, d } = f;
      w.Settings.open('font');
      await tick(20);
      const group = d.getElementById('set-motion-group');
      assert(group, '应自动注入 #set-motion-group');
      const opts = [...group.querySelectorAll('.mi-motion-opt[data-motion-level]')];
      assert.equal(opts.length, 3);
      assert.equal(opts[0].getAttribute('aria-checked'), 'true');

      opts[1].click();
      assert.equal(w.Motion.getLevel(), 'reduced');
      assert.equal(opts[1].getAttribute('aria-checked'), 'true');
      assert.equal(opts[0].getAttribute('aria-checked'), 'false');

      // 切到其他分类再切回外观，仍应存在且状态同步
      d.querySelector('.set-cat[data-cat="keys"]').click();
      await tick(20);
      assert(!d.getElementById('set-motion-group'));
      d.querySelector('.set-cat[data-cat="font"]').click();
      await tick(20);
      const group2 = d.getElementById('set-motion-group');
      assert(group2);
      assert.equal(
        group2.querySelector('.mi-motion-opt[data-motion-level="reduced"]').getAttribute('aria-checked'),
        'true'
      );
      w.Modal.hide();
    } finally {
      f.close();
    }
  });

  await test('活动栏滑动指示条不增子节点，拖拽分隔条正确切换 motion-resizing', async () => {
    const f = createFixture();
    try {
      const { w, d } = f;
      const strip = d.getElementById('tool-strip');
      const childCountBefore = strip.children.length;
      const activeBtn = d.getElementById('tool-project');
      activeBtn.classList.add('active');
      Object.defineProperty(activeBtn, 'offsetTop', { value: 44, configurable: true });
      Object.defineProperty(activeBtn, 'offsetHeight', { value: 36, configurable: true });

      w.Motion.syncToolIndicator();
      assert.equal(strip.children.length, childCountBefore, '绝不能向 #tool-strip 插入额外子元素');
      assert(strip.classList.contains('mi-ind-ready'));
      assert.equal(strip.style.getPropertyValue('--tool-ind-y'), '53px');
      assert.equal(strip.style.getPropertyValue('--tool-ind-h'), '18px');
      assert.equal(strip.style.getPropertyValue('--tool-ind-o'), '1');

      const resizer = d.getElementById('sidebar-resizer');
      resizer.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true }));
      assert(d.body.classList.contains('motion-resizing'));
      w.dispatchEvent(new w.MouseEvent('mouseup', { bubbles: true }));
      assert(!d.body.classList.contains('motion-resizing'));
    } finally {
      f.close();
    }
  });

  await test('Theme.set 支持 View Transition 并在 motion-off 时降级直切', async () => {
    const f = createFixture({ withViewTransition: true });
    try {
      const { w, d } = f;
      const btn = d.createElement('button');
      btn.className = 'theme-opt';
      btn.dataset.theme = 'antigravity';
      d.body.appendChild(btn);
      btn.dispatchEvent(new w.Event('pointerdown', { bubbles: true }));

      w.Theme.set('antigravity');
      await tick(10);
      assert.equal(w.Theme.current(), 'antigravity');
      assert.equal(f.getVtCalls(), 1);
      assert.equal(f.getAnimCalls(), 1);

      w.Motion.setLevel('off');
      w.Theme.set('codex');
      await tick(10);
      assert.equal(w.Theme.current(), 'codex');
      assert.equal(f.getVtCalls(), 1, 'motion-off 下应直接同步切主题，不触发 View Transition');

      // 内置浏览器显示网页时跳过 root View Transition，避免与原生 WebContentsView 交错闪烁
      w.Motion.setLevel('standard');
      const bwPanel = d.getElementById('browser-panel');
      const bwView = d.getElementById('browser-view');
      const bwEmpty = d.getElementById('browser-empty');
      bwPanel.classList.remove('hidden');
      bwView.classList.remove('hidden');
      if (bwEmpty) bwEmpty.classList.add('hidden');
      w.Theme.set('antigravity');
      await tick(10);
      assert.equal(w.Theme.current(), 'antigravity');
      assert.equal(f.getVtCalls(), 1, '内置浏览器显示网页时应直切主题，不触发 View Transition');
    } finally {
      f.close();
    }
  });

  await test('MI.toast 退场使用 .toast-out 并按档位清理 DOM', async () => {
    const f = createFixture();
    try {
      const { w, d } = f;
      w.Motion.setLevel('off');
      const wrap = d.getElementById('toast-wrap');
      const origSetTimeout = w.setTimeout;
      const delays = [];
      const cbs = [];
      w.setTimeout = (fn, ms) => {
        delays.push(ms);
        cbs.push(fn);
        return origSetTimeout(() => {}, 0);
      };
      const toast = w.MI.toast('测试通知', 'ok');
      assert(toast);
      assert.equal(wrap.children.length, 1);
      assert.deepEqual(delays, [2200, 2220]);
      cbs[0]();
      assert(toast.classList.contains('toast-out'));
      cbs[1]();
      assert.equal(wrap.children.length, 0);
    } finally {
      f.close();
    }
  });

  console.log(`ALL ${passed} motion tests passed`);
})().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
