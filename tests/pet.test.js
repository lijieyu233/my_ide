// tests/pet.test.js —— 桌面玩宠 A+B+C 全套交互、布局、状态联动与命令面板单测
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const readRenderer = (file) => fs.readFileSync(path.join(root, 'renderer', file), 'utf8');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

let passed = 0;

function createFixture(saved = {}, opts = {}) {
  const html = readRenderer('index.html');
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url: 'http://localhost/',
  });
  const w = dom.window;
  const d = w.document;

  Object.defineProperty(w, 'innerWidth', { value: opts.width || 1280, configurable: true, writable: true });
  Object.defineProperty(w, 'innerHeight', { value: opts.height || 800, configurable: true, writable: true });
  Object.defineProperty(w.navigator, 'platform', { value: 'Win32', configurable: true });
  w.matchMedia = (q) => ({
    matches: !!opts.reducedMotion && q.includes('prefers-reduced-motion'),
    media: q,
    addEventListener() {},
    removeEventListener() {},
  });

  for (const [k, v] of Object.entries(saved)) {
    w.localStorage.setItem(k, String(v));
  }

  for (const cssFile of ['styles.css', 'pet.css']) {
    const st = d.createElement('style');
    st.textContent = readRenderer(cssFile);
    d.head.appendChild(st);
  }

  let pickedImage = opts.pickedImage || 'C:\\Users\\demo\\Pictures\\my pet#1.gif';
  let commitResult = { ok: true };
  let aiScript = [];

  w.myIDE = {
    app: {
      onOpenProject() {},
      getVersion: async () => '0.8.5',
    },
    win: {
      minimize() {},
      toggleMaximize() {},
      close() {},
      setFullscreen: async () => ({ ok: true }),
      onFullscreenChanged() {},
      zoom() {},
    },
    fs: {
      openFolder: async () => null,
      getRecent: async () => null,
      setRecent: async () => ({ ok: true }),
      inspectDirectory: async () => ({ ok: true }),
      locateFileProject: async () => ({ ok: false }),
      readDir: async () => [],
      readFile: async () => ({ error: 'not found', errorCode: 'ENOENT' }),
      writeFile: async () => ({ ok: true }),
      mkdir: async () => ({ ok: true }),
      pickImage: async () => pickedImage,
      pickFile: async () => null,
      pickSave: async () => null,
      fileVersion: async () => ({ absent: true }),
      onChanged() {},
      onPathProgress() { return () => {}; },
    },
    clip: { copy() {} },
    git: {
      status: async () => ({ isRepo: true, branch: 'dev', changed: [{ file: 'a.txt', status: 'M', xy: ' M' }], tracked: ['a.txt'], completeness: 'complete', root: 'D:/proj' }),
      opState: async () => ({ state: 'NORMAL' }),
      conflicts: async () => ({ files: [] }),
      listRemotes: async () => ({ remotes: [] }),
      aheadBehind: async () => ({ ahead: 0, behind: 0 }),
      commit: async () => commitResult,
      checkHooks: async () => ({ hasHooks: false }),
      scanTodo: async () => ({ ok: true, hits: [] }),
      precommitRun: async () => ({ ok: true, results: [] }),
    },
    browser: {
      setToolKeys: async () => ({ ok: true }),
      onToolShortcut() {},
      onState() {},
      onCmd() {},
    },
    settings: {
      mirrorReadSync: () => ({ ok: false }),
      mirrorWrite: async () => ({ ok: true }),
      probe: async () => ({ writable: true, mirrorOk: true }),
    },
    ai: {
      chat: async (_cfg, _msgs, _tools, context) => {
        const r = aiScript.length ? aiScript.shift() : { ok: true, text: '完成' };
        return { status: r.error ? 'failed' : 'completed', complete: !r.error, finishReason: r.toolCalls?.length ? 'tool_calls' : 'stop', ...r, context };
      },
      abort: async () => ({ ok: true }),
      finish: async () => ({ ok: true }),
      validateTool: async (_context, call) => {
        try { return { ok: true, call: require('../src/main/ai/ai-tool-contract').validate(JSON.parse(JSON.stringify(call))) }; }
        catch (e) { return { ok: false, error: e.message, errorCode: e.code }; }
      },
      readFile: async () => ({ error: 'not found', errorCode: 'ENOENT' }),
      readDir: async () => [],
      search: async () => ({ results: [] }),
      writeFile: async () => ({ ok: true }),
      run: async () => ({ ok: true, text: 'ok' }),
      onChunk() {},
      onDone() {},
    },
    plugins: {
      onChanged() {},
      loadAll: async () => [],
    },
    log: { write() {} },
  };
  require('./helpers/ai-permission-fixture').install(w);

  const evalFile = (f) => w.eval(readRenderer(f));
  evalFile('settings-store.js');
  evalFile('theme.js');
  evalFile('document-paths.js');
  evalFile('plugin-loader.js');
  evalFile('preview-location.js');
  evalFile('pet.js');
  evalFile('tree.js');
  evalFile('navigation-history.js');
  evalFile('tab-descriptions.js');
  evalFile('closed-tabs.js');
  evalFile('viewer.js');
  evalFile('outline.js');
  evalFile('git-panel.js');
  evalFile('quickopen.js');
  evalFile('search-model.js');
  evalFile('search.js');
  evalFile('session.js');
  evalFile('shortcuts.js');
  evalFile('command-palette.js');
  evalFile('settings.js');
  evalFile('help.js');
  evalFile('tool-strip.js');
  evalFile('ai-panel.js');
  evalFile('app.js');
  w.eval('App.init(); App.gitRefreshDelay = 0;');

  return {
    w,
    d,
    q: (sel) => d.querySelector(sel),
    qa: (sel) => [...d.querySelectorAll(sel)],
    setPickedImage: (p) => { pickedImage = p; },
    setCommitResult: (r) => { commitResult = r; },
    pushAiScript: (item) => { aiScript.push(item); },
    close: () => w.close(),
  };
}

async function test(name, fn, saved = {}, opts = {}) {
  let f = null;
  try {
    f = createFixture(saved, opts);
    await tick();
    await fn(f);
    passed++;
    console.log('PASS ' + name);
  } finally {
    try { f?.close(); } catch {}
  }
}

(async () => {
  await test('4 套内置角色包（3 套 6 态 WebP + 1 套分层 SVG）、旧键迁移与状态实时换图', async ({ w, q }) => {
    const roles = w.Pet.ROLES;
    assert.equal(roles.length, 4);
    assert.equal(JSON.stringify(roles.map((r) => r.key)), JSON.stringify(['kasumi', 'cat', 'abigail', 'ghost']));
    assert.equal(w.Pet.getState().role, 'kasumi');

    const packDirMap = { kasumi: 'star-guitar', cat: 'pico-cat', abigail: 'abigail' };
    for (const r of roles) {
      w.Pet.setPet(r.key);
      if (r.kind === 'pack') {
        const dirName = packDirMap[r.key];
        for (const m of ['idle', 'happy', 'think', 'approval', 'error', 'sleep']) {
          const diskFile = path.join(root, 'renderer', 'assets', 'pets', dirName, `${m}.webp`);
          assert(fs.existsSync(diskFile), `磁盘贴纸文件存在: ${diskFile}`);
          w.Pet.setMood(m);
          const img = q('#pet-visual img.pet-pack-img');
          assert(img, `${r.key}/${m} 渲染 img.pet-pack-img`);
          assert(img.getAttribute('src').endsWith(`${dirName}/${m}.webp`), `${r.key}/${m} src 正确: ${img.getAttribute('src')}`);
        }
        w.Pet.setMood('petted');
        assert(q('#pet-visual img.pet-pack-img').getAttribute('src').endsWith(`${dirName}/happy.webp`), 'petted 态复用 happy 贴纸');
      } else {
        const svg = q('#pet-visual svg');
        assert(svg, r.key + ' 渲染内联 SVG');
        assert.equal(svg.getAttribute('viewBox'), '0 0 128 128');
        for (const expr of ['expr-idle', 'expr-happy', 'expr-think', 'expr-approval', 'expr-error', 'expr-sleep']) {
          assert(svg.querySelector('.' + expr), `${r.key} 应包含 ${expr}`);
        }
      }
    }
    assert.equal(w.localStorage.getItem('myide-pet'), 'ghost');

    for (const oldKey of ['duck', 'moca', 'dog', 'rabbit']) {
      const legacy = createFixture({ 'myide-pet': oldKey });
      try {
        await tick();
        assert.equal(legacy.w.Pet.getState().role, 'kasumi', `已移除的旧形象 ${oldKey} 自动回退星音`);
      } finally {
        legacy.close();
      }
    }
  });

  await test('左右键交互、三连点摸头彩蛋、独立气泡与边界翻转/关闭隔离', async ({ w, d, q, qa }) => {
    const pet = q('#pet');
    const bubble = q('#pet-bubble');
    const toastWrap = q('#toast-wrap');
    toastWrap.innerHTML = '';

    // 1. 左键单击走 #pet-bubble，不进 #toast-wrap，不弹菜单
    pet.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
    await tick();
    assert(bubble.classList.contains('show'), '单击弹出独立气泡');
    assert.equal(toastWrap.children.length, 0, '气泡绝不写入 #toast-wrap');
    assert(q('#ctx-menu').classList.contains('hidden'), '左键不弹右键菜单');

    // 点击气泡立即关闭
    bubble.click();
    assert(!bubble.classList.contains('show'), '点击气泡立即关闭');

    // 2. 连点 3 次摸头彩蛋
    pet.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    pet.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    pet.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await tick();
    assert.equal(pet.dataset.mood, 'petted');
    assert(q('#pet-badge .fx-heart'), '摸头显示爱心微浮标');

    // 3. 边界翻转：靠近顶部时气泡翻到下方；靠近左边缘时右对齐不溢出
    pet.style.left = '8px';
    pet.style.top = '10px';
    w.Pet.speakBubble('靠边测试台词', 'normal', 2000);
    assert.equal(bubble.dataset.placeY, 'bottom', '近顶边应下翻');
    assert.equal(bubble.dataset.placeX, 'right', '近左边应右对齐');
    assert(parseInt(bubble.style.left, 10) >= 10, '气泡左边界夹在可视区内');
    assert(parseInt(bubble.style.top, 10) >= 42, '气泡顶边界夹在工具栏下');

    // 4. 右键弹出完整菜单
    pet.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 600, clientY: 600 }));
    await tick();
    const menu = q('#ctx-menu');
    assert(!menu.classList.contains('hidden') && menu.classList.contains('pet-ctx-menu'));
    const labels = qa('#ctx-menu .ctx-item').map((el) => el.textContent);
    assert(labels.some((t) => t.includes('星音')) && labels.some((t) => t.includes('阿比盖尔')) && labels.some((t) => t.includes('灵格')));
    assert(labels.some((t) => t.includes('番茄钟')));
    assert(labels.some((t) => t.includes('贴边躲起来')));
    assert(labels.some((t) => t.includes('恢复默认位置')));
    assert(labels.some((t) => t.includes('隐藏桌面玩宠')));
    d.body.click();
    assert(menu.classList.contains('hidden'), '点击菜单外部关闭');
  });

  await test('Pointer 拖拽（>5px 判定）、贴边半隐藏、resize 钳制、AI 面板避让与全屏隐藏', async ({ w, d, q }) => {
    const pet = q('#pet');
    // 自动停靠避让 AI 面板
    w.App.setAiOpen(false);
    await tick();
    const xClosed = parseInt(pet.style.left, 10);
    w.App.showAi();
    await tick();
    const xOpen = parseInt(pet.style.left, 10);
    assert(xOpen < xClosed - 200, `展开 AI 面板应自动左移避让 (${xOpen} < ${xClosed})`);

    // 小于 5px 的轻微抖动不算拖拽，仍视为点击
    pet.dispatchEvent(new w.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: xOpen + 10, clientY: 700 }));
    d.dispatchEvent(new w.MouseEvent('pointermove', { bubbles: true, clientX: xOpen + 12, clientY: 702 }));
    d.dispatchEvent(new w.MouseEvent('pointerup', { bubbles: true, clientX: xOpen + 12, clientY: 702 }));
    await tick();
    assert.equal(w.Pet.getState().manualPos, null, '<= 5px 不应进入自由拖拽模式');
    assert(q('#pet-bubble').classList.contains('show'), '未拖拽松手触发点击说话');

    // 拖拽 > 5px 并拖到左边缘 (<12px) 自动进入半隐藏态
    const startX = parseInt(pet.style.left, 10);
    const startY = parseInt(pet.style.top, 10);
    pet.dispatchEvent(new w.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: startX + 10, clientY: startY + 10 }));
    d.dispatchEvent(new w.MouseEvent('pointermove', { bubbles: true, clientX: startX - 200, clientY: startY - 120 }));
    assert(pet.classList.contains('dragging'), '拖拽过程添加 dragging 类');
    assert(!q('#pet-bubble').classList.contains('show'), '开始拖拽时自动收起气泡');
    d.dispatchEvent(new w.MouseEvent('pointermove', { bubbles: true, clientX: 5, clientY: 240 }));
    d.dispatchEvent(new w.MouseEvent('pointerup', { bubbles: true, clientX: 5, clientY: 240 }));
    await tick();
    assert(!pet.classList.contains('dragging'));
    assert.equal(w.Pet.getState().peek, 'left', '拖到最左侧进入 peek-left');
    assert(pet.classList.contains('peek-left'));
    const savedPos = JSON.parse(w.localStorage.getItem('myide-pet-pos'));
    assert.equal(savedPos.peek, 'left');

    // 单击贴边玩宠恢复探出
    pet.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await tick();
    assert.equal(w.Pet.getState().peek, null, '点击半隐藏玩宠恢复');
    assert(parseInt(pet.style.left, 10) >= 16);

    // 窗口缩小 resize 自动钳制自由坐标到可视区
    pet.dispatchEvent(new w.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 20, clientY: 200 }));
    d.dispatchEvent(new w.MouseEvent('pointermove', { bubbles: true, clientX: 1100, clientY: 680 }));
    d.dispatchEvent(new w.MouseEvent('pointerup', { bubbles: true, clientX: 1100, clientY: 680 }));
    w.innerWidth = 640;
    w.innerHeight = 480;
    w.dispatchEvent(new w.Event('resize'));
    await tick();
    assert(parseInt(pet.style.left, 10) <= 640 - 60 - 6, 'resize 后 X 钳制在窗口内');
    assert(parseInt(pet.style.top, 10) <= 480 - 60 - 28, 'resize 后 Y 钳制在状态栏上方');

    // 重载恢复持久化坐标
    const restored = createFixture({ 'myide-pet-pos': w.localStorage.getItem('myide-pet-pos') });
    try {
      await tick();
      assert(restored.w.Pet.getState().manualPos !== null, '重载恢复手动坐标');
    } finally {
      restored.close();
    }

    // 全屏模式隐藏
    d.body.classList.add('browser-fullscreen');
    assert.equal(w.getComputedStyle(pet).visibility, 'hidden');
    d.body.classList.remove('browser-fullscreen');
    d.body.classList.add('editor-fullscreen');
    assert.equal(w.getComputedStyle(pet).display, 'none');
    d.body.classList.remove('editor-fullscreen');

    // 复位位置
    w.Pet.resetPosition();
    assert.equal(w.Pet.getState().manualPos, null);
    assert.equal(w.localStorage.getItem('myide-pet-pos'), null);
  });

  await test('设置页折叠卡、7 槽位自定义角色包、批量匹配、旧单图迁移、右键双向同步与 SettingsStore 备份', async (f) => {
    const { w, q, qa } = f;
    w.Settings.open('font');
    await tick();
    assert(q('#set-pet-fold'), '设置页出现玩宠折叠卡');
    assert.equal(qa('#set-pet-gallery .pet-card').length, 4, '默认展示 4 张内置角色包卡片');
    assert.equal(qa('#set-pet-states-grid .pet-state-cell').length, 6, '设置页展示当前角色 6 态预览条');
    assert.equal(qa('#set-pet-slot-grid .pet-slot-card').length, 7, '设置页包含 7 个自定义状态槽位');

    // 设置页选角色 + 点击 6 态预览条实时切态 + 改尺寸 + 改透明度 + 改动画档位
    q('#set-pet-gallery [data-pet-role="cat"]').click();
    assert.equal(w.Pet.getState().role, 'cat');
    q('#set-pet-states-grid [data-mood-preview="think"]').click();
    assert.equal(w.Pet.getState().mood, 'think');
    assert(q('#pet-visual img.pet-pack-img').getAttribute('src').endsWith('pico-cat/think.webp'));
    w.Pet.setMood('idle');

    q('#set-pet-size [data-size="76"]').click();
    assert.equal(q('#pet').style.width, '76px');
    const opRange = q('#set-pet-opacity');
    opRange.value = '65';
    opRange.dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.equal(q('#pet').style.opacity, '0.65');
    q('#set-pet-motion [data-motion="breathe"]').click();
    assert.equal(q('#pet').dataset.motion, 'breathe');

    // 导入自定义待机主图（含 # 特殊字符路径安全转义）
    await q('#pet-pick-custom').click();
    await tick();
    assert.equal(w.Pet.getState().role, 'custom');
    const img = q('#pet-visual img.pet-custom-img');
    assert(img && img.src.includes('my%20pet%231.gif'), '自定义路径安全转义 # 和空格: ' + (img && img.src));
    assert(qa('#set-pet-gallery .pet-card').length === 5, '自定义角色包卡片出现在图鉴网格中');
    assert(!q('#pet-clear-custom').disabled);

    // 批量导入与文件名自动归槽 + 缺省槽回退 idle + blink 帧配置 + 单槽清除
    await w.Pet.setCustomPackMeta({ name: '香澄专属包', autoRemoveBg: false });
    const batchRes = await w.Pet.importCustomFiles([
      'C:\\pics\\kasumi_happy.gif',
      'C:\\pics\\kasumi_think.png',
      'C:\\pics\\kasumi_err.png',
      'C:\\pics\\kasumi_blink.png',
    ], { apply: true });
    assert.equal(batchRes.count, 4);
    assert.equal(w.Pet.getState().customPack.name, '香澄专属包');
    assert(w.Pet.getState().customPack.states.happy.endsWith('kasumi_happy.gif'));
    assert(w.Pet.getState().customPack.states.think.endsWith('kasumi_think.png'));
    assert(w.Pet.getState().customPack.states.error.endsWith('kasumi_err.png'));
    assert(w.Pet.getState().customPack.states.blink.endsWith('kasumi_blink.png'));
    // 未配置的 sleep 自动回退 idle
    w.Pet.setMood('sleep');
    assert(q('#pet-visual img.pet-custom-img').src.includes('my%20pet%231.gif'), '未配置槽位自动回退 idle');
    // 已配置的 error 精确显示 error 槽位图
    w.Pet.setMood('error');
    assert(q('#pet-visual img.pet-custom-img').src.includes('kasumi_err.png'), '已配置槽位显示对应贴纸');
    w.Pet.setMood('idle');
    // 单槽清除
    w.Pet.clearCustomPackSlot('think');
    assert.equal(w.Pet.getState().customPack.states.think, undefined);

    // 清空自定义恢复默认星音
    q('#pet-clear-custom').click();
    assert.equal(w.Pet.getState().role, 'kasumi');
    assert(q('#pet-clear-custom').disabled);

    // 兼容迁移旧版 myide-pet-custom-img
    const migrated = createFixture({ 'myide-pet': 'custom', 'myide-pet-custom-img': 'C:\\legacy\\old.png' });
    try {
      await tick();
      assert.equal(migrated.w.Pet.getState().role, 'custom');
      assert.equal(migrated.w.Pet.getState().customPack.states.idle, 'C:\\legacy\\old.png');
    } finally {
      migrated.close();
    }

    // 右键隐藏玩宠 ↔ 设置页开关双向实时同步
    q('#pet').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    const hideBtn = qa('#ctx-menu .ctx-item').find((b) => b.textContent.includes('隐藏桌面玩宠'));
    hideBtn.click();
    await tick();
    assert.equal(w.Pet.isOn(), false);
    assert(q('#pet').classList.contains('hidden-pet'));
    assert.equal(q('#pet-enable').checked, false, '右键隐藏同步取消设置页开关');

    // 设置页重新打开
    q('#pet-enable').checked = true;
    q('#pet-enable').dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.equal(w.Pet.isOn(), true);
    assert(!q('#pet').classList.contains('hidden-pet'));

    // SettingsStore 自动备份覆盖全部 myide-pet* 键
    await w.Pet.setCustomPackSlot('idle', 'C:\\pack\\idle.png', { apply: false });
    const snap = w.SettingsStore.snapshot();
    for (const k of ['myide-pet', 'myide-pet-on', 'myide-pet-size', 'myide-pet-opacity', 'myide-pet-motion', 'myide-pet-custom-pack']) {
      assert(Object.prototype.hasOwnProperty.call(snap, k), 'SettingsStore 应纳入 ' + k);
    }
  });

  await test('IDE 工作流状态联动：AI 思考/审批/完成、报错区分、Git 提交与开关控制', async (f) => {
    const { w, q } = f;
    const pet = q('#pet');

    // AI 运行态 -> think
    w.Pet.onAiState({ state: 'think' });
    assert.equal(pet.dataset.mood, 'think');
    assert(q('#pet-badge .fx-think'), '显示思考中 ··· 浮标');

    // AI 待审批 -> approval，点击玩宠展开 AI 面板
    w.App.setAiOpen(false);
    w.Pet.onAiState({ state: 'approval', label: '等待权限审批' });
    assert.equal(pet.dataset.mood, 'approval');
    assert(q('#pet-badge .fx-approval'), '显示黄色 ! 浮标');
    pet.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    assert(!q('#ai-panel').classList.contains('hidden'), 'approval 态点击玩宠自动展开 AI 面板');

    // AI 完成 -> happy + 独立气泡
    w.Pet.onAiState({ state: 'done' });
    assert.equal(pet.dataset.mood, 'happy');
    assert(q('#pet-bubble').classList.contains('show'));

    // 真实 AiPanel + GitPanel 联动测试
    await w.eval('App.setRoot("D:/proj")');
    await tick(20);
    w.Pet.setMood('idle');
    w.Pet.hideBubble();
    await w.eval('AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m", engine: "standard" })');
    await tick();
    // 1) 发起带 tool_call 的 AI 任务 -> 进入 think -> authorize 弹出等待审批 -> approval -> 批准后完成 -> happy
    f.pushAiScript({ ok: true, text: '', toolCalls: [{ id: 'tc1', name: 'run_command', args: { command: 'echo hi' } }] });
    f.pushAiScript({ ok: true, text: '任务已完成' });
    w.App.showAi();
    await tick();
    const inputEl = q('#ai-input');
    inputEl.value = '跑一下命令';
    q('#ai-send').click();
    for (let i = 0; i < 40 && !w.__approvalUI.query('#accept'); i++) await tick(10);
    assert(w.__approvalUI.query('#accept'), '真实 AI 工具调用弹出审批窗');
    assert.equal(pet.dataset.mood, 'approval', '等待 authorize 审批期间玩宠切为 approval 态');
    pet.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    assert(!q('#ai-panel').classList.contains('hidden'), '点击 approval 态玩宠保持/展开 AI 面板');
    w.__approvalUI.query('#accept').click();
    for (let i = 0; i < 40 && w.eval('AiPanel.__testRun()'); i++) await tick(10);
    await tick(20);
    assert.equal(pet.dataset.mood, 'happy', 'AI 任务完成后玩宠进入 happy 态');
    assert(q('#pet-bubble').classList.contains('show'), 'AI 完成弹出轻气泡');

    // 2) 真实 GitPanel.doCommit 成功后触发 Pet 庆祝
    w.Pet.setMood('idle');
    w.Pet.hideBubble();
    await w.eval('GitPanel.refresh({ force: true })');
    await tick(20);
    q('#commit-msg').value = 'feat: test pet commit';
    const fileChk = q('#cd-files .cf-check');
    if (fileChk && !fileChk.checked) fileChk.click();
    await w.eval('GitPanel.doCommit(false)');
    await tick();
    assert.equal(pet.dataset.mood, 'happy', '真实 Git 提交成功后玩宠开心庆祝');
    assert(q('#pet-bubble').classList.contains('tone-ok'));

    // 关闭 Git 联动开关后不再触发庆祝
    w.Pet.setMood('idle');
    w.Pet.hideBubble();
    w.Pet.updateSettings({ linkGit: false });
    w.Pet.onGitCommit();
    assert.equal(pet.dataset.mood, 'idle');
    assert(!q('#pet-bubble').classList.contains('show'));

    // 报错 toast 区分：type==='err' 进入 error 委屈态且不欢快跳跃
    w.MI.toast('读取失败', 'err');
    assert.equal(pet.dataset.mood, 'error');
    assert(!pet.classList.contains('jumping'), '报错不能欢快跳跃');
    assert(q('#pet-badge .fx-error'));

    // 关闭报错联动开关后不进入 error
    w.Pet.setMood('idle');
    w.Pet.updateSettings({ linkErr: false });
    w.MI.toast('第二次错误', 'err');
    assert.equal(pet.dataset.mood, 'idle');
  });

  await test('Calm UI 动效分级、空闲打盹、窗口失焦暂停与番茄钟倒计时', async ({ w, d, q }) => {
    const pet = q('#pet');

    // 1. 动效 off 禁用跳跃动画类
    w.Pet.updateSettings({ motion: 'off' });
    assert.equal(pet.dataset.motion, 'off');
    assert(!pet.classList.contains('motion-allowed'));
    w.MI.toast('正常提示', 'ok');
    assert(!pet.classList.contains('jumping'), 'off 档位不触发跳跃类');

    // 2. 窗口失焦添加 win-blurred
    w.dispatchEvent(new w.Event('blur'));
    assert(d.body.classList.contains('win-blurred'));
    w.dispatchEvent(new w.Event('focus'));
    assert(!d.body.classList.contains('win-blurred'));

    // 3. 空闲自动打盹
    w.Pet.updateSettings({ motion: 'event', autoSleep: true });
    w.Pet._setSleepDelay(25);
    await tick(60);
    assert.equal(pet.dataset.mood, 'sleep', '超时无操作自动打盹');
    assert(q('#pet-badge .fx-sleep'), '显示 Zzz 浮标');

    // 4. 番茄钟：胶囊倒计时 & 到点护眼气泡
    w.Pet.startPomodoro(1);
    const pill = q('#pet-pomo-pill');
    assert(pill.classList.contains('show') && pill.textContent === '00:01', '显示等宽倒计时胶囊');
    await tick(1150);
    assert(!pill.classList.contains('show'), '到点后隐藏胶囊');
    assert.equal(pet.dataset.mood, 'happy', '番茄钟到点开心提醒');
    assert(q('#pet-bubble').classList.contains('show'), '弹出护眼休息轻气泡');
  });

  await test('命令面板 Shortcuts 动作集成', async ({ w, q }) => {
    const cmds = w.Shortcuts.commands(w.Shortcuts.context());
    for (const id of ['pet-toggle', 'pet-next-role', 'pet-reset-pos', 'pet-size-up', 'pet-size-down', 'pet-size-reset', 'pet-pomodoro', 'pet-peek', 'pet-settings']) {
      assert(cmds.some((c) => c.id === id && c.enabled), '命令面板包含可用命令 ' + id);
    }

    assert.equal(w.Pet.getState().role, 'kasumi');
    await w.Shortcuts.execute('pet-next-role');
    assert.equal(w.Pet.getState().role, 'cat');
    await w.Shortcuts.execute('pet-next-role');
    assert.equal(w.Pet.getState().role, 'abigail');

    await w.Shortcuts.execute('pet-size-up');
    assert.equal(w.Pet.getState().size, 68, '命令面板放大步进 +8px');
    await w.Shortcuts.execute('pet-size-down');
    assert.equal(w.Pet.getState().size, 60, '命令面板缩小步进 -8px');
    await w.Shortcuts.execute('pet-size-up');
    await w.Shortcuts.execute('pet-size-reset');
    assert.equal(w.Pet.getState().size, 60, '命令面板恢复默认 60px');

    await w.Shortcuts.execute('pet-pomodoro');
    assert.equal(w.Pet.getPomodoroState().active, true);
    await w.Shortcuts.execute('pet-pomodoro');
    assert.equal(w.Pet.getPomodoroState().active, false);

    await w.Shortcuts.execute('pet-toggle');
    assert.equal(w.Pet.isOn(), false);
    await w.Shortcuts.execute('pet-toggle');
    assert.equal(w.Pet.isOn(), true);

    await w.Shortcuts.execute('pet-settings');
    assert(q('#set-box') && q('#set-pet-fold')?.open, '命令打开外观设置并展开玩宠折叠卡');
    q('#set-x').click();
  });

  await test('桌面玩宠尺寸自由调节（连续范围、右键菜单实时缩放、Ctrl+滚轮与设置双向同步）', async ({ w, d, q }) => {
    const pet = q('#pet');

    // 1. 任意连续尺寸 + 边界钳制 + localStorage 持久化
    w.Pet.setSize(112);
    assert.equal(w.Pet.getState().size, 112);
    assert.equal(pet.style.width, '112px');
    assert.equal(pet.style.height, '112px');
    assert.equal(w.localStorage.getItem('myide-pet-size'), '112');

    w.Pet.setSize(12);
    assert.equal(w.Pet.getState().size, 36, '低于下限自动钳制到 36px');
    w.Pet.setSize(280);
    assert.equal(w.Pet.getState().size, 160, '高于上限自动钳制到 160px');
    w.Pet.resetSize();
    assert.equal(w.Pet.getState().size, 60);

    // 2. 靠边手动定位时放大自动向内钳制不越界
    pet.dispatchEvent(new w.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 900, clientY: 650 }));
    d.dispatchEvent(new w.MouseEvent('pointermove', { bubbles: true, clientX: 1180, clientY: 730 }));
    d.dispatchEvent(new w.MouseEvent('pointerup', { bubbles: true, clientX: 1180, clientY: 730 }));
    w.Pet.setSize(140);
    assert(parseInt(pet.style.left, 10) <= w.innerWidth - 140, '放大后左坐标不越出右边界');
    assert(parseInt(pet.style.top, 10) <= w.innerHeight - 140 - 28, '放大后顶坐标不越出底栏');
    w.Pet.resetPosition();
    w.Pet.resetSize();

    // 3. 右键菜单内嵌尺寸条：步进、预设、滑块均实时生效且不关闭菜单
    pet.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 600, clientY: 600 }));
    await tick();
    const menu = q('#ctx-menu');
    assert(!menu.classList.contains('hidden'));
    const incBtn = q('#ctx-menu .pet-ctx-size-btn[data-pet-size-step="8"]');
    const decBtn = q('#ctx-menu .pet-ctx-size-btn[data-pet-size-step="-8"]');
    const ctxVal = q('#ctx-menu .pet-ctx-size-val');
    const ctxRange = q('#ctx-menu .pet-ctx-size-range');
    const xlChip = q('#ctx-menu .pet-ctx-size-chip[data-pet-size-preset="108"]');
    assert(incBtn && decBtn && ctxVal && ctxRange && xlChip, '右键菜单包含完整尺寸控件');

    incBtn.click();
    assert(!menu.classList.contains('hidden'), '点击放大不关闭右键菜单');
    assert.equal(w.Pet.getState().size, 68);
    assert.equal(ctxVal.textContent, '68px');

    decBtn.click();
    assert.equal(w.Pet.getState().size, 60);

    xlChip.click();
    assert.equal(w.Pet.getState().size, 108);
    assert.equal(pet.style.width, '108px');
    assert(xlChip.classList.contains('active'));

    ctxRange.value = '92';
    ctxRange.dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.equal(w.Pet.getState().size, 92);
    assert.equal(ctxVal.textContent, '92px');
    d.body.click();
    assert(menu.classList.contains('hidden'));

    // 4. Ctrl+滚轮缩放与普通滚轮不误触
    pet.dispatchEvent(new w.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100, ctrlKey: false }));
    assert.equal(w.Pet.getState().size, 92, '未按 Ctrl/Alt 时普通滚轮不改变尺寸');
    pet.dispatchEvent(new w.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100, ctrlKey: true }));
    assert.equal(w.Pet.getState().size, 100, 'Ctrl+向上滚轮放大 +8px');
    assert(q('#pet-size-pill').classList.contains('show') && q('#pet-size-pill').textContent === '100px', '显示实时像素提示胶囊');
    pet.dispatchEvent(new w.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100, altKey: true }));
    assert.equal(w.Pet.getState().size, 92, 'Alt+向下滚轮缩小 -8px');

    // 5. 键盘快捷键与设置页滑块双向同步
    pet.dispatchEvent(new w.KeyboardEvent('keydown', { bubbles: true, key: '+' }));
    assert.equal(w.Pet.getState().size, 100);
    pet.dispatchEvent(new w.KeyboardEvent('keydown', { bubbles: true, key: '0' }));
    assert.equal(w.Pet.getState().size, 60);

    w.Settings.open('font');
    await tick();
    const setRange = q('#set-pet-size-range');
    const setVal = q('#set-pet-size-val');
    assert(setRange && setVal, '设置页包含连续尺寸滑块与像素读数');
    setRange.value = '124';
    setRange.dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.equal(w.Pet.getState().size, 124);
    assert.equal(pet.style.width, '124px');
    assert.equal(setVal.textContent, '124px');
    q('#set-pet-size [data-size="108"]').click();
    assert.equal(w.Pet.getState().size, 108);
    assert.equal(setRange.value, '108');
    assert.equal(setVal.textContent, '108px');
    q('#set-x').click();
  });

  console.log('桌面玩宠系统 ' + passed + ' 通过 / 0 失败');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
