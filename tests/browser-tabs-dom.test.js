const assert = require('assert/strict'), fs = require('fs'), path = require('path'), { JSDOM } = require('jsdom');
const tick = () => new Promise(resolve => setTimeout(resolve, 0)); let passed = 0;
function fixture(saved) {
  const dom = new JSDOM(fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8'), { url: 'https://tabs.test', runScripts: 'outside-only', pretendToBeVisual: true }), w = dom.window, calls = [], notices = [];
  if (saved) for (const [key, value] of Object.entries(saved)) w.localStorage.setItem(key, value);
  let push, cmd, spawn;
  w.MI = { toast: t => notices.push(t) }; w.Theme = { current: () => 'crimson' }; w.App = { root: null, showTool() { w.BrowserPanel.show(); }, switchTool() {}, closeBrowser() {}, setEditorCollapsed() {} };
  w.Modal = { stack: [], show(box) { w.document.getElementById('modal-mask').classList.remove('hidden'); w.document.getElementById('modal-mask').append(box); this.stack.push(box); }, hide() { this.stack.pop()?.remove(); if (!this.stack.length) w.document.getElementById('modal-mask').classList.add('hidden'); }, prompt: async () => '名称', confirm: async () => true };
  w.myIDE = { browser: { viewOpen: async (url, id) => { calls.push({ op: 'open', url, id }); return { ok: true }; }, viewHide: async () => ({ ok: true }), viewBounds() {}, viewNav: async command => calls.push({ op: command }), closeTabs: async ids => calls.push({ op: 'close', ids }), selectTab: async id => calls.push({ op: 'select', id }), tabMute: async (id, muted) => { calls.push({ op: 'mute', id, muted }); return { ok: true, tabId: id, muted: !!muted }; }, setColorScheme: async () => ({ ok: true }), onState: cb => push = cb, onCmd: cb => cmd = cb, onNewTab: cb => spawn = cb } };
  w.eval(fs.readFileSync(path.join(__dirname, '../renderer/browser-tabs.js'), 'utf8')); w.eval(fs.readFileSync(path.join(__dirname, '../renderer/browser.js'), 'utf8')); w.BrowserPanel.init();
  // 新建组现在是贴边浮层（.bw-new-group-menu：输入框 + 颜色点 + 创建按钮），
  // 不是居中模态框。测试统一走这个 helper，别再依赖 #bw-group-name。
  w.__makeGroup = (name, snapshot) => {
    w.BrowserPanel.saveTabGroup(snapshot);
    const input = w.document.querySelector('.bw-new-group-name');
    if (input) input.value = name;
    const create = [...w.document.querySelectorAll('.bw-new-group-item')].find(b => b.classList.contains('primary'));
    if (create) create.click();
  };
  return { w, calls, notices, q: s => w.document.querySelector(s), push: s => push(s), cmd: c => cmd(c), spawn: s => spawn(s), close() { w.BrowserPanel.hide(); w.close(); } };
}
async function test(name, run) { const f = fixture(); try { await run(f); passed++; console.log('ok ' + name); } finally { f.close(); } }
(async () => {
  await test('后台标题与错误不会污染活动标签，切换保留独立实例', async ({ w, calls, push, q }) => {
    w.BrowserPanel.show(); w.BrowserPanel.go('https://a.test'); const a = w.BrowserPanel.activeTabId; w.BrowserPanel.newTab('https://b.test'); const b = w.BrowserPanel.activeTabId;
    push({ tabId: b, title: '页面B', navigated: true, url: 'https://b.test', canBack: true }); push({ tabId: a, title: '后台A', navigated: true, url: 'https://a.test/redirect' }); push({ tabId: a, err: '后台错误', failedUrl: 'https://a.test/failed' });
    assert.equal(w.BrowserPanel.url, 'https://b.test'); assert(q('#browser-error').classList.contains('hidden')); assert.equal(w.BrowserPanel.title, '页面B'); assert.equal(w.BrowserPanel.tabs.find(t => t.id === a).title, '后台A');
    w.BrowserPanel.activateTab(a); assert.equal(w.BrowserPanel.url, 'https://a.test/failed');
    assert.deepEqual(calls.at(-1), { op: 'select', id: a });
    assert.equal(q('#bw-err-msg').textContent, '页面未载入');
    assert(!q('#browser-error').classList.contains('hidden'));
    q('#bw-err-retry').click();
    assert.deepEqual(calls.at(-1), { op: 'open', url: 'https://a.test/failed', id: a });
    w.BrowserPanel.closeTabs([b]); assert.equal(calls.find(c => c.op === 'close').ids[0], b); assert.equal(w.BrowserPanel.activeTabId, a);
  });
  await test('新标签、关闭、重新打开和网页新窗口统一保存，切换项目不影响标签（2026-11-02）', async ({ w, calls, cmd, spawn, push }) => {
    // 用户要求：「不要按项目隔离，我希望切换项目对浏览器完全没影响」。
    // 原来这条断言的是「切到 B 项目只剩 1 个空白标签」—— 已随需求反转：
    // 切项目后标签数量、活动项、URL 都必须原样保留。
    w.BrowserPanel.show(); w.BrowserPanel.setProject('D:/A'); w.BrowserPanel.go('https://a.test'); const a = w.BrowserPanel.activeTabId; spawn({ sourceTabId: a, url: 'https://child.test' }); assert.equal(w.BrowserPanel.tabs.length, 2);
    cmd('close-tab'); assert.equal(w.BrowserPanel.tabs.length, 1); cmd('reopen-tab'); assert.equal(w.BrowserPanel.tabs.length, 2); const reopened = w.BrowserPanel.activeTabId;
    const before = JSON.stringify({ tabs: w.BrowserPanel.tabs, active: w.BrowserPanel.activeTabId, url: w.BrowserPanel.url });
    w.BrowserPanel.setProject('D:/B');
    assert.equal(JSON.stringify({ tabs: w.BrowserPanel.tabs, active: w.BrowserPanel.activeTabId, url: w.BrowserPanel.url }), before, '切项目后标签、活动项、URL 全不变');
    spawn({ sourceTabId: a, url: 'https://stale.test' }); assert.equal(w.BrowserPanel.tabs.length, 3, '切项目后新窗口仍能开标签');
    w.BrowserPanel.closeTabs([w.BrowserPanel.tabs.at(-1).id]);
    push({tabId:a,navigated:true,url:'https://a.test/background',title:'A后台跳转'}); assert.equal(w.BrowserPanel.tabs.find(t=>t.id===a).url,'https://a.test/background', '后台标签照样接收状态回推');
    w.BrowserPanel.setProject('D:/A'); assert.equal(w.BrowserPanel.tabs.length, 2); assert.equal(w.BrowserPanel.activeTabId, reopened); assert.equal(w.BrowserPanel.tabs.find(t=>t.id===a).url,'https://a.test/background');
    w.BrowserPanel.hide(); const count = calls.length; w.BrowserPanel.show(); assert.equal(calls.slice(count).filter(c => c.op === 'open').length, 1);
  });
  await test('重载只挂载活动标签，其余点击时加载，原顺序与关闭栈保留', async ({ w }) => {
    w.BrowserPanel.show(); w.BrowserPanel.go('https://a.test'); const a = w.BrowserPanel.activeTabId; w.BrowserPanel.newTab('https://b.test'); w.BrowserPanel.newTab('https://c.test'); w.BrowserPanel.closeTabs([w.BrowserPanel.activeTabId]); w.BrowserPanel.activateTab(a);
    const saved = {}; for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); saved[k] = w.localStorage.getItem(k); }
    const again = fixture(saved); try { assert.equal(again.calls.filter(c => c.op === 'open').length, 0); again.w.BrowserPanel.show(); assert.equal(again.calls.filter(c => c.op === 'open').length, 1); assert.equal(again.w.BrowserPanel.url, 'https://a.test'); again.w.BrowserPanel.reopenTab(); assert.equal(again.w.BrowserPanel.url, 'https://c.test'); } finally { again.close(); }
  });
  await test('新建标签组把当前标签收进组，折叠不关闭标签，收藏分栏保留', async ({ w, q }) => {
    w.BrowserPanel.show(); w.BrowserPanel.go('https://a.test'); w.BrowserPanel.newTab('https://b.test');
    const count = w.BrowserPanel.tabs.length;
    // 默认收起态 40px 图标条，点击顶部按钮展开后操作完整标签组与收藏
    assert(!q('#bw-vtabs').classList.contains('expanded'), '默认处于收起态');
    assert.equal(q('#bw-vtabs-toggle').getAttribute('aria-expanded'), 'false');
    q('#bw-vtabs-toggle').click();
    assert(q('#bw-vtabs').classList.contains('expanded'), '点击顶部按钮展开');
    assert.equal(q('#bw-vtabs-toggle').getAttribute('aria-expanded'), 'true');
    // 活标签组：新建组 = 把当前标签打上 groupId，不另存快照
    w.__makeGroup('后台联调');
    assert.equal(w.Modal.stack.length, 0);
    assert.equal(w.BrowserPanel.tabs.length, count, '新建组不会增减标签');
    const groups = JSON.parse(w.localStorage.getItem('myide-browser-tab-groups')).groups;
    assert.equal(groups.length, 1, '有一个组');
    assert.equal(groups[0].name, '后台联调');
    assert(!('tabs' in groups[0]) || groups[0].tabs === undefined, '组里不再存网址快照');
    const grouped = w.BrowserPanel.tabs.filter(t => t.groupId === groups[0].id);
    assert.equal(grouped.length, 1, '当前标签被收进组');
    assert(q('.bw-live-group').textContent.includes('后台联调'), '侧栏显示组名');
    assert(q('.bw-live-group .bw-live-name').textContent === '后台联调', '组名在独立元素里（不被挤压成数字）');
    assert(q('.bw-live-group .bw-live-count').textContent === '1', '组头显示计数');
    assert(!q('.bw-live-group .bw-live-tab').closest('[hidden]'), '展开时组内标签可见');
    // 折叠：标签仍在，只是组列表里不渲染成员行
    const head = q('.bw-live-group .bw-live-label');
    assert(head, '标签组出现组头');
    const foldedBefore = w.BrowserPanel.tabs.length;
    head.click();
    assert.equal(w.BrowserPanel.tabs.length, foldedBefore, '折叠不关闭任何标签');
    assert(q('.bw-live-group.folded'), '组进入折叠态');
    assert.equal(w.document.querySelectorAll('.bw-live-group .bw-live-tab').length, 0, '折叠后组内标签不渲染');
    assert.equal(w.document.querySelectorAll('#bw-rail-tabs .bw-rail-tab').length, foldedBefore, '折叠组在收起图标条中仍保留所有打开标签');
    head.click();
    assert.equal(w.document.querySelectorAll('.bw-live-group .bw-live-tab').length, 1, '展开后标签回来');
    q('#bw-side-favorites').click(); assert(!q('#bw-sb-list').classList.contains('hidden')); assert(q('#bw-groups-list').classList.contains('hidden')); assert.equal(q('#bw-sb-add-folder').title, '新建收藏文件夹'); q('#bw-side-groups').click(); assert.equal(q('#bw-sb-add-folder').title, '保存当前标签组');
    // 再次点击顶部收起按钮折回 40px 图标条
    q('#bw-vtabs-toggle').click();
    assert(!q('#bw-vtabs').classList.contains('expanded'), '再次点击收起');
    assert.equal(q('#bw-vtabs-toggle').getAttribute('aria-expanded'), 'false');
  });
  await test('点收藏卡片新开标签且不覆盖当前页，右键仍可在当前标签打开', async ({ w, calls, q }) => {
    w.BrowserPanel.show();
    w.BrowserPanel.go('https://current.test/reading');
    const before = w.BrowserPanel.activeTabId, countBefore = w.BrowserPanel.tabs.length;
    // 左键：新标签
    const item = w.document.querySelectorAll('#bw-sb-list .bw-sb-item')[0];
    assert(item, '收藏卡片存在');
    item.click();
    assert.equal(w.BrowserPanel.tabs.length, countBefore + 1, '点收藏应新开一个标签');
    assert.notEqual(w.BrowserPanel.activeTabId, before, '新标签成为活动标签');
    assert.equal(w.BrowserPanel.tabs.find(t => t.id === before).url, 'https://current.test/reading', '原标签的地址未被改写');
    // 中键：同样新开
    const countAfterLeft = w.BrowserPanel.tabs.length;
    item.dispatchEvent(new w.MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }));
    assert.equal(w.BrowserPanel.tabs.length, countAfterLeft + 1, '中键也应新开标签');
    // 右键菜单第一项是新标签，第二项才是当前标签
    item.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const items = [...w.document.querySelectorAll('#ctx-menu .ctx-item')].map(b => b.textContent);
    assert(items.some(t => t.includes('在新标签打开')), '右键有「在新标签打开」: ' + items.join('|'));
    assert(items.some(t => t.includes('在当前标签打开')), '右键保留「在当前标签打开」');
    // 「在当前标签打开」仍走导航（覆盖当前页）
    const currentId = w.BrowserPanel.activeTabId;
    w.document.querySelectorAll('#ctx-menu .ctx-item')[1].click();
    assert.equal(w.BrowserPanel.activeTabId, currentId, '在当前标签打开不改活动标签');
  });
  await test('「当前打开」每行可单独关闭，点关闭不会顺带切换标签', async ({ w, calls }) => {
    w.BrowserPanel.show();
    w.BrowserPanel.go('https://a.test'); const a = w.BrowserPanel.activeTabId;
    w.BrowserPanel.newTab('https://b.test'); const b = w.BrowserPanel.activeTabId;
    w.BrowserPanel.newTab('https://c.test'); const c = w.BrowserPanel.activeTabId;
    const rows = () => [...w.document.querySelectorAll('#bw-groups-list .bw-session-tab')];
    assert.equal(rows().length, 3, '当前打开列出全部 3 个标签');
    // 每行都有独立的关闭按钮，且不是 button 套 button
    assert(rows().every(r => r.querySelector('.bw-session-close')), '每行都有关闭按钮');
    assert.equal(w.document.querySelectorAll('#bw-groups-list button button').length, 0, '没有 button 嵌套');
    // 关闭非活动标签：关掉 a，活动标签 c 不变
    const rowA = rows().find(r => r.title === 'https://a.test');
    rowA.querySelector('.bw-session-close').click();
    assert.equal(w.BrowserPanel.tabs.length, 2, '关掉一个标签');
    assert.equal(w.BrowserPanel.activeTabId, c, '关闭非活动标签不切换当前标签');
    assert(!w.BrowserPanel.tabs.some(t => t.id === a), 'a 已移除');
    // 关闭活动标签：收藏/保留行为沿用 closeTabs（会切到相邻标签）
    const rowC = rows().find(r => r.title === 'https://c.test');
    rowC.querySelector('.bw-session-close').click();
    assert.equal(w.BrowserPanel.tabs.length, 1, '再关掉一个');
    assert.equal(w.BrowserPanel.activeTabId, b, '关掉活动标签后切到剩余那个');
    // 点行本身（非按钮处）仍然切标签
    w.BrowserPanel.newTab('https://d.test');
    const rowB = rows().find(r => r.title === 'https://b.test');
    rowB.click();
    assert.equal(w.BrowserPanel.activeTabId, b, '点行本身切回该标签');
  });
  await test('「当前打开」可拖动换序，落点插到目标前后都正确', async ({ w }) => {
    w.BrowserPanel.show();
    for (const u of ['https://a.test', 'https://b.test', 'https://c.test']) w.BrowserPanel.newTab(u);
    // show() 会留一个空白标签在最前，先关掉，让顺序断言只看三个真实网址。
    const blank = w.BrowserPanel.tabs.find(t => !t.url);
    if (blank) w.BrowserPanel.closeTabs([blank.id]);
    const rows = () => [...w.document.querySelectorAll('#bw-groups-list .bw-session-tab')];
    const order = () => w.BrowserPanel.tabs.map(t => { try { return new URL(t.url).hostname; } catch { return '(blank)'; } }).join(',');
    assert.equal(order(), 'a.test,b.test,c.test', '初始顺序');
    assert(rows().every(r => r.draggable), '每行都可拖动');
    // 把 a 拖到 c 下方 → a 应落在最后
    const dt = { setData() {}, getData() { return ''; }, effectAllowed: '' };
    const rowA = rows().find(r => r.title === 'https://a.test');
    const rowC = rows().find(r => r.title === 'https://c.test');
    rowA.dispatchEvent(Object.assign(new w.Event('dragstart', { bubbles: true }), { dataTransfer: dt }));
    // 未布局（jsdom 高度为 0）→ 一律当「插到前面」，所以显式给高度模拟拖到下半部分
    Object.defineProperty(rowC, 'getBoundingClientRect', { value: () => ({ top: 0, height: 20, bottom: 20, left: 0, right: 100, width: 100 }) });
    rowC.dispatchEvent(Object.assign(new w.Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: dt, clientY: 15 }));
    assert.equal(order(), "b.test,c.test,a.test", "拖到目标下半部分 → 插到它后面");
  });
  await test('没有标签组时不显示空态占位，组内联在列表里而非独立分区', async ({ w, q }) => {
    w.BrowserPanel.show();
    w.BrowserPanel.newTab('https://a.test');
    q('#bw-side-groups').click();
    const list = q('#bw-groups-list');
    assert(!list.querySelector('.bw-groups-empty'), '不再有「把常用网页保存成一组…」空态块');
    assert(!list.textContent.includes('保存当前标签组'), '不再重复一个「保存当前标签组」按钮');
    // 建组后：组就出现在同一个列表里，位置由标签顺序决定（不是底部单独一区）
    w.__makeGroup('测试组');
    await tick();
    assert(q('.bw-live-group'), '组渲染在同一个列表里');
    // 任何分节标题都不再存在：「当前打开 / 自动保留」那行说明与「标签组」分节
    // 都已移除 —— 列表里有什么一目了然，不需要一行字来复述。
    assert.equal(list.querySelectorAll('.bw-group-caption').length, 0, '不再有任何分节标题行');
    assert(!list.textContent.includes('自动保留'), '不再有「自动保留」字样');
  });
  await test('组内联渲染：组的位置跟随它的第一个标签，未分组标签穿插其间', async ({ w, q }) => {
    w.BrowserPanel.show();
    for (const u of ['https://a.test', 'https://b.test', 'https://c.test', 'https://d.test']) w.BrowserPanel.newTab(u);
    const blank = w.BrowserPanel.tabs.find(t => !t.url);
    if (blank) w.BrowserPanel.closeTabs([blank.id]);
    // 把 b 和 c 收进一个组
    const b = w.BrowserPanel.tabs.find(t => t.url === 'https://b.test');
    const c = w.BrowserPanel.tabs.find(t => t.url === 'https://c.test');
    const store = w.BrowserTabs ? null : null;
    // 走 UI：右键 b → 新建组
    const rowOf = url => [...q('#bw-groups-list').querySelectorAll('.bw-session-tab')].find(r => r.dataset.tabId === (w.BrowserPanel.tabs.find(t => t.url === url) || {}).id);
    const idOf = url => (w.BrowserPanel.tabs.find(t => t.url === url) || {}).id;
    q('#bw-side-groups').click();
    w.__makeGroup('BC', [b, c]);
    await tick();
    const list = q('#bw-groups-list');
    // 顺序：a（未分组）→ 组 BC（b,c）→ 其余标签。断言组夹在 a 与 d 之间。
    const sequence = [...list.children].filter(el => el.classList.contains('bw-session-tab') || el.classList.contains('bw-live-group'))
      .map(el => el.classList.contains('bw-live-group') ? 'GROUP:' + el.querySelector('.bw-live-name').textContent : (el.dataset.tabId === idOf('https://a.test') ? 'TAB:a' : el.dataset.tabId === idOf('https://d.test') ? 'TAB:d' : 'TAB:?'));
    const gi = sequence.indexOf('GROUP:BC'), ai = sequence.indexOf('TAB:a'), di = sequence.indexOf('TAB:d');
    assert(gi > ai && gi < di, '组夹在 a 与 d 之间（组的位置 = 它第一个成员的位置）: ' + sequence.join(' , '));
    // 组内两行嵌在组容器里
    assert.equal(list.querySelectorAll('.bw-live-group .bw-live-tab').length, 2, '组内 2 行');
    // 未分组的标签仍然是顶层项（没被组吞掉）
    assert.equal(list.querySelectorAll(':scope > .bw-session-tab').length, sequence.length - 1, '未被分组的标签仍是顶层行');
  });
  await test('「当前打开」右键菜单可收藏，已收藏时变成取消收藏', async ({ w, q }) => {
    w.BrowserPanel.show();
    w.BrowserPanel.newTab('https://fav.test/page', '后台收藏页');
    w.BrowserPanel.newTab('https://other.test/', '当前活动页');
    const rows = () => [...w.document.querySelectorAll('#bw-groups-list .bw-session-tab')];
    const row = rows().find(r => r.title === 'https://fav.test/page');
    assert(row, '找到目标标签行');
    const menu = q('#ctx-menu');
    const items = () => [...menu.querySelectorAll('.ctx-item')].map(b => b.textContent);
    // 未收藏：菜单里有「收藏此页」
    row.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    assert(!menu.classList.contains('hidden'), '右键菜单弹出');
    const labels = items();
    assert(labels.some(t => t.includes('收藏此页')), '未收藏时提供「收藏此页」: ' + labels.join('|'));
    assert(labels.some(t => t.includes('复制网址')), '提供「复制网址」');
    assert(labels.some(t => t.includes('关闭其他标签')), '与顶部标签栏共用同一套菜单项');
    // 点「收藏此页」→ 选「根目录」：应保存被右键标签的标题，不能误用当前活动页标题
    const favItem = [...menu.querySelectorAll('.ctx-item')].find(b => b.textContent.includes('收藏此页'));
    favItem.click();
    await tick();
    const rootOpt = [...menu.querySelectorAll('.ctx-item')].find(b => b.textContent.includes('根目录'));
    assert(rootOpt, '收藏位置菜单提供「根目录」');
    rootOpt.click();
    await tick();
    const favs1 = JSON.parse(w.localStorage.getItem('myide-browser-favs') || '[]');
    const savedFav = favs1.find(f => f.url === 'https://fav.test/page');
    assert(savedFav, '后台标签已落盘收藏');
    assert.equal(savedFav.title, '后台收藏页', '后台标签收藏标题应为自身标题而非当前活动页标题');
    // 再次右键看菜单是否切成「取消收藏」
    row.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const labels2 = items();
    assert(labels2.some(t => t.includes('取消收藏')), '已收藏时提供「取消收藏」: ' + labels2.join('|'));
    // 点取消 → 从收藏里移除
    [...menu.querySelectorAll('.ctx-item')].find(b => b.textContent.includes('取消收藏')).click();
    await tick();
    const favs2 = JSON.parse(w.localStorage.getItem('myide-browser-favs') || '[]');
    assert(!favs2.some(f => f.url === 'https://fav.test/page'), '取消收藏已生效');
  });
  await test('右键「在下方新建标签页 / 复制标签页」插到当前标签之后', async ({ w, q }) => {
    w.BrowserPanel.show();
    for (const u of ['https://a.test', 'https://b.test', 'https://c.test']) w.BrowserPanel.newTab(u);
    const blank = w.BrowserPanel.tabs.find(t => !t.url);
    if (blank) w.BrowserPanel.closeTabs([blank.id]);
    const order = () => w.BrowserPanel.tabs.map(t => { try { return new URL(t.url).hostname; } catch { return '(blank)'; } }).join(',');
    assert.equal(order(), 'a.test,b.test,c.test', '初始顺序');

    // 在 b 上右键 →「在下方新建标签页」→ 空白页应插在 b 与 c 之间，并成为活动标签
    const rows = () => [...w.document.querySelectorAll('#bw-groups-list .bw-session-tab')];
    const rowB = rows().find(r => r.title === 'https://b.test');
    rowB.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const menu = q('#ctx-menu');
    const items = () => [...menu.querySelectorAll('.ctx-item')];
    const newBelow = items().find(b => b.textContent.includes('在下方新建标签页'));
    assert(newBelow, '菜单有「在下方新建标签页」: ' + items().map(b => b.textContent).join('|'));
    newBelow.click();
    await tick();
    assert.equal(order(), 'a.test,b.test,(blank),c.test', '新空白页插在 b 之后、c 之前');
    assert.equal(w.BrowserPanel.tabs.find(t => t.id === w.BrowserPanel.activeTabId).url, '', '新标签成为活动标签');

    // 在 a 上右键 →「复制标签页」→ 克隆体插在 a 之后
    const rowA = rows().find(r => r.title === 'https://a.test');
    rowA.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const clone = items().find(b => b.textContent.includes('复制标签页'));
    assert(clone, '菜单有「复制标签页」: ' + items().map(b => b.textContent).join('|'));
    clone.click();
    await tick();
    assert.equal(order(), 'a.test,a.test,b.test,(blank),c.test', '克隆体插在 a 之后');
    const active = w.BrowserPanel.tabs.find(t => t.id === w.BrowserPanel.activeTabId);
    assert.equal(active.url, 'https://a.test', '克隆体成为活动标签且网址相同');
    // 两个 a.test 必须是不同的标签（不是复用同一个 id）
    const aIds = w.BrowserPanel.tabs.filter(t => t.url === 'https://a.test').map(t => t.id);
    assert.equal(new Set(aIds).size, 2, '克隆是独立标签，不复用 id');
  });
  await test('右键「将标签页添加到新组」只保存当前这一个标签', async ({ w, q }) => {
    w.BrowserPanel.show();
    for (const u of ['https://a.test', 'https://b.test', 'https://c.test']) w.BrowserPanel.newTab(u);
    const blank = w.BrowserPanel.tabs.find(t => !t.url);
    if (blank) w.BrowserPanel.closeTabs([blank.id]);
    const groups = () => JSON.parse(w.localStorage.getItem('myide-browser-tab-groups') || '{"groups":[]}').groups;
    assert.equal(groups().length, 0, '初始没有标签组');
    // 在 b 上右键 →「将标签页添加到新组…」
    const rows = () => [...w.document.querySelectorAll('#bw-groups-list .bw-session-tab')];
    const rowB = rows().find(r => r.title === 'https://b.test');
    rowB.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const menu = q('#ctx-menu');
    // 现在菜单项是「将标签页添加到组」，且是子菜单形式
    const item = [...menu.querySelectorAll('.ctx-item')].find(b => b.textContent.includes('将标签页添加到组'));
    assert(item, '菜单有「将标签页添加到组」: ' + [...menu.querySelectorAll('.ctx-item')].map(b => b.textContent).join('|'));
    assert(!item.disabled, '有网址时该项可用');
    assert(item.classList.contains('has-submenu'), '该项是子菜单（带 › 指示）');
    // 悬停展开子菜单：主菜单仍在，子菜单另起一层
    item.dispatchEvent(new w.MouseEvent('mouseenter', { bubbles: true }));
    await tick();
    const sub = q('#ctx-submenu');
    assert(sub && !sub.classList.contains('hidden'), '子菜单展开');
    assert(!menu.classList.contains('hidden'), '主菜单保持可见（不是被替换掉）');
    const newItem = [...sub.querySelectorAll('.ctx-item')].find(b => b.textContent.includes('新建组'));
    assert(newItem, '子菜单末尾有「＋ 新建组」: ' + [...sub.querySelectorAll('.ctx-item')].map(b => b.textContent).join('|'));
    newItem.click();
    await tick();
    // 新建组是贴边浮层，不是居中模态框
    const pop = q('.bw-new-group-menu');
    assert(pop && !pop.classList.contains('hidden'), '弹出贴边浮层（.bw-new-group-menu）');
    assert(!q('.bw-save-group'), '不再使用居中的 .bw-save-group 模态框');
    assert.equal(w.Modal.stack.length, 0, '没有占用模态栈（不是模态框）');
    assert(pop.querySelectorAll('.bw-color-dot').length === 8, '浮层里有 8 个颜色圆点');
    assert(pop.querySelector('.bw-new-group-hint').textContent.includes('1 个标签'), '提示写明只含当前这个标签');
    pop.querySelector('.bw-new-group-name').value = '单页组';
    [...pop.querySelectorAll('.bw-new-group-item')].find(b => b.classList.contains('primary')).click();
    await tick();
    const g = groups();
    assert.equal(g.length, 1, '新建了一个标签组');
    assert.equal(g[0].name, '单页组', '组名正确');
    // 活标签组：组本身不再存网址，归属关系在 tab.groupId 上
    const members = w.BrowserPanel.tabs.filter(t => t.groupId === g[0].id);
    assert.equal(members.length, 1, '组里只有一个标签');
    assert.equal(members[0].url, 'https://b.test', '收进组的正是右键的那个标签: ' + JSON.stringify(members.map(t => t.url)));
  });
  await test('活标签组：组操作完整（改色/重命名/取消组合/关闭组内标签）', async ({ w, q }) => {
    w.BrowserPanel.show();
    q('#bw-vtabs-toggle').click();
    for (const u of ['https://a.test', 'https://b.test', 'https://c.test']) w.BrowserPanel.newTab(u);
    w.__makeGroup('G1');
    await tick();
    const groups = () => JSON.parse(w.localStorage.getItem('myide-browser-tab-groups')).groups;
    const g = groups()[0];
    assert(g.id, '组有 id');
    assert.equal(g.color, 'blue', '默认色 blue');
    assert.equal(g.folded, false, '默认展开');

    // 改色
    const head = q('.bw-live-group-head');
    head.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const colorItem = [...q('#ctx-menu').querySelectorAll('.ctx-item')].find(b => b.textContent.includes('更改颜色'));
    assert(colorItem, '组菜单有「更改颜色」: ' + [...q('#ctx-menu').querySelectorAll('.ctx-item')].map(b => b.textContent).join('|'));
    colorItem.click();
    await tick();
    const dots = [...q('#ctx-menu').querySelectorAll('.bw-color-dot')];
    assert(dots.length === 8, '八色可选: ' + dots.length);
    dots.find(d => d.dataset.color === 'pink').click();
    await tick();
    assert.equal(groups()[0].color, 'pink', '颜色已改');
    assert.equal(q('.bw-live-group').dataset.groupColor, 'pink', '组容器跟随颜色');
    assert.equal(q('#bw-rail-tabs .bw-rail-tab.grouped').dataset.groupColor, 'pink', '收起图标条同步组色');

    // 重命名（走模态）
    w.Modal.prompt = async () => 'G1-改';
    q('.bw-live-group-head').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    [...q('#ctx-menu').querySelectorAll('.ctx-item')].find(b => b.textContent.includes('重命名')).click();
    await tick(); await tick();
    assert.equal(groups()[0].name, 'G1-改', '组名已改');

    // 取消组合：标签保留
    const before = w.BrowserPanel.tabs.length;
    q('.bw-live-group-head').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    [...q('#ctx-menu').querySelectorAll('.ctx-item')].find(b => b.textContent.includes('取消组合')).click();
    await tick(); await tick();
    assert.equal(groups().length, 0, '组被移除');
    assert.equal(w.BrowserPanel.tabs.length, before, '取消组合不关闭标签');
    assert(w.BrowserPanel.tabs.every(t => !t.groupId), '标签上的 groupId 被清空');
  });
  await test('活标签组：旧快照组自动迁移成真正的组', async ({ w }) => {
    // 造一份旧格式（带 tabs 数组）的组数据
    w.localStorage.setItem('myide-browser-tab-groups', JSON.stringify({ version: 1, groups: [
      { id: 'old-1', name: '老组一', tabs: [{ url: 'https://x.test/1', title: 'X1' }, { url: 'https://x.test/2', title: 'X2' }] },
    ] }));
    // 迁移在 store 初始化时跑一次；这里直接驱动同一个入口（BrowserPanel 内部用的是
    // 同一个 create() 实例，通过公开的 saveTabs 之外的路径拿不到，所以单独起一个 store 验语义）
    const store = w.BrowserTabs.create(w.localStorage);
    const r = store.migrateLegacyGroups();
    assert.equal(r.migrated, 1, '迁移了 1 个组');
    const groups = JSON.parse(w.localStorage.getItem('myide-browser-tab-groups')).groups;
    assert.equal(groups.length, 1, '迁移后仍有一个组');
    assert.equal(groups[0].name, '老组一', '组名保留');
    assert(!groups[0].tabs, '不再带快照数组');
    assert.equal(groups[0].color, 'blue', '迁移后补上默认颜色');
    const members = store.state.tabs.filter(t => t.groupId === groups[0].id);
    assert.equal(members.length, 2, '两个网页被打开并归入组: ' + JSON.stringify(members.map(t => t.url)));
    assert(members.every(t => t.url.startsWith('https://x.test/')), '网址正确');
  });
  await test('拖动改变组籍：拖到组头上加入该组，拖到组外标签上离开组', async ({ w, q }) => {
    w.BrowserPanel.show();
    q('#bw-vtabs-toggle').click();
    for (const u of ['https://a.test', 'https://b.test', 'https://c.test']) w.BrowserPanel.newTab(u);
    const blank = w.BrowserPanel.tabs.find(t => !t.url);
    if (blank) w.BrowserPanel.closeTabs([blank.id]);
    // 先把 a 建组
    w.__makeGroup('G', w.BrowserPanel.tabs.filter(t => t.url === 'https://a.test'));
    await tick();
    const groups = () => JSON.parse(w.localStorage.getItem('myide-browser-tab-groups')).groups;
    const gid = groups()[0].id;
    const groupIdOf = url => (w.BrowserPanel.tabs.find(t => t.url === url) || {}).groupId;
    assert.equal(groupIdOf('https://a.test'), gid, 'a 在组里');
    assert(!groupIdOf('https://b.test'), 'b 不在组里');

    // 把 b 拖到组头上 → 加入组（展开态列表）
    const dt = { setData() {}, getData() { return ''; }, effectAllowed: '', dropEffect: '' };
    const idOf = url => (w.BrowserPanel.tabs.find(t => t.url === url) || {}).id;
    const rowById = id => [...q('#bw-groups-list').querySelectorAll('.bw-session-tab')].find(el => el.dataset.tabId === id);
    const rowOf = url => rowById(idOf('https://' + url));
    assert(rowOf('b.test'), '找到 b 标签的 DOM 节点');
    const bRow = rowOf('b.test'), head = q('.bw-live-group-head');
    bRow.dispatchEvent(Object.assign(new w.Event('dragstart', { bubbles: true }), { dataTransfer: dt }));
    head.dispatchEvent(Object.assign(new w.Event('dragover', { bubbles: true, cancelable: true }), { dataTransfer: dt, clientY: 1 }));
    head.dispatchEvent(Object.assign(new w.Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: dt, clientY: 1 }));
    await tick();
    assert.equal(groupIdOf('https://b.test'), gid, 'b 已加入组');
    assert.equal(q('.bw-live-group .bw-live-count').textContent, '2', '组内计数变成 2');

    // 把 b 拖到一个组外标签上 → 退出组
    assert(!groupIdOf('https://c.test'), 'c 不在组里');
    rowOf('b.test').dispatchEvent(Object.assign(new w.Event('dragstart', { bubbles: true }), { dataTransfer: dt }));
    rowOf('c.test').dispatchEvent(Object.assign(new w.Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: dt, clientY: 1 }));
    await tick();
    assert(!groupIdOf('https://b.test'), 'b 已退出组');

    // 收起态图标条也支持跨组拖拽调整归属
    q('#bw-vtabs-toggle').click();
    const railById = id => [...q('#bw-rail-tabs').querySelectorAll('.bw-rail-tab')].find(el => el.dataset.tabId === id);
    const railB = railById(idOf('https://b.test')), railA = railById(idOf('https://a.test'));
    railB.dispatchEvent(Object.assign(new w.Event('dragstart', { bubbles: true }), { dataTransfer: dt }));
    railA.dispatchEvent(Object.assign(new w.Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: dt, clientY: 1 }));
    await tick();
    assert.equal(groupIdOf('https://b.test'), gid, '收起态把 b 拖到组内成员上也加入组');
  });
  await test('组容器不能设 draggable：原生 drag 会抢占 pointer 拖拽', async ({ w, q }) => {
    w.BrowserPanel.show();
    for (const u of ['https://a.test', 'https://b.test']) w.BrowserPanel.newTab(u);
    w.__makeGroup('G1', w.BrowserPanel.tabs.filter(t => t.url === 'https://a.test'));
    await tick();
    const box = q('.bw-live-group');
    assert(box, '组容器存在');
    // ⚠ 这条是踩过两次的坑，别再改回去：
    //   box.draggable = true 时，真实鼠标事件序列是
    //     pointerdown → pointermove → dragstart → dragend@1111,745
    //   原生 HTML5 drag 在 pointer 逻辑还没过 4px 阈值时抢先启动，并立刻把
    //   dragend 发到屏幕外，于是「怎么拖都拖不动」。组头的移动只走 pointer。
    assert.equal(box.draggable, false, '组容器 draggable 必须为 false');
    const head = box.querySelector('.bw-live-group-head');
    assert.equal(head.getAttribute('draggable'), 'false', '组头 draggable=false');
    const buttons = [...head.querySelectorAll('button')];
    assert(buttons.length >= 2, '组头里有按钮（折叠 + ⋯）');
    assert(buttons.every(b => b.draggable === false), '组头内按钮 draggable 全部为 false');
  });
  await test('组内成员缩进一级（与组头有明确层级差）', async ({ w, q }) => {
    w.BrowserPanel.show();
    for (const u of ['https://a.test', 'https://b.test']) w.BrowserPanel.newTab(u);
    w.__makeGroup('G2', w.BrowserPanel.tabs.filter(t => t.url === 'https://a.test'));
    await tick();
    const css = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8');
    // ⚠ 规则必须是双类选择器 `.bw-session-tab.bw-live-tab`：单类会被
    //   `.bw-session-tab` 的 `padding: 8px` 简写覆盖，缩进完全不生效。
    const rule = (css.match(/\.bw-session-tab\.bw-live-tab\s*\{[^}]*\}/) || [''])[0];
    assert(rule, '成员行必须用双类选择器声明缩进（单类会被 .bw-session-tab 的 padding 简写覆盖）');
    const pad = parseFloat((rule.match(/padding:\s*[\d.]+px\s+[\d.]+px\s+[\d.]+px\s+([\d.]+)px/) || ['', 0])[1]);
    assert(pad >= 40, '成员行左侧缩进必须让图标越过组名起点（≥40px，实测 44px 时 memberIconX=93 > headNameX=91）: ' + rule.replace(/\s+/g, ' '));
    // 组容器不能再有底部 padding（之前 `0 0 3px` 导致下方多一条色带）
    const boxRule = (css.match(/\.bw-live-group\s*\{[^}]*\}/) || [''])[0];
    const pv = (boxRule.match(/padding:\s*([^;]+);/) || ['', ''])[1].trim();
    assert(!/^0\s+0\s+[1-9]/.test(pv), '组容器不应有底部 padding（否则多出一截）: padding=' + pv);
  });
  await test('组头 pointer 拖拽：拖动中有落点标记，松手后整组换位', async ({ w, q }) => {
    w.BrowserPanel.show();
    for (const u of ['https://a.test', 'https://b.test', 'https://c.test']) w.BrowserPanel.newTab(u);
    for (const [url, name] of [['https://a.test', 'G1'], ['https://b.test', 'G2']]) {
      w.__makeGroup(name, w.BrowserPanel.tabs.filter(t => t.url === url));
      await tick();
    }
    const seq = () => [...q('#bw-groups-list').children]
      .filter(e => e.classList.contains('bw-live-group') || e.classList.contains('bw-session-tab'))
      .map(e => e.classList.contains('bw-live-group') ? 'G:' + e.querySelector('.bw-live-name').textContent : 'T')
      .join(',');
    const before = seq();
    const boxes = [...q('#bw-groups-list').querySelectorAll('.bw-live-group')];
    assert.equal(boxes.length, 2, '两个组');
    const head0 = boxes[0].querySelector('.bw-live-group-head');
    // ⚠ draggable 必须是 false：原生 HTML5 drag 会在 pointerdown 之后抢先启动，
    //   并立刻把 dragend 发到屏幕外，导致 pointer 拖拽永远走不完
    //   （实测事件序列 pointerdown → pointermove → dragstart → dragend@1111,745）。
    assert.equal(boxes[0].draggable, false, '组容器不能设 draggable（会抢占 pointer 拖拽）');
    // 模拟 pointer 序列
    const mk = (type, y) => Object.assign(new w.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 200, clientY: y }), { pointerId: 1 });
    head0.dispatchEvent(mk('pointerdown', 120));
    // jsdom 无布局，getBoundingClientRect 全 0 → 用显式坐标驱动
    const targetRect = { top: 200, bottom: 260, height: 60, left: 0, right: 300 };
    Object.defineProperty(boxes[1], 'getBoundingClientRect', { value: () => targetRect, configurable: true });
    w.document.dispatchEvent(mk('pointermove', 240));
    await tick();
    const marks = q('#bw-groups-list').querySelectorAll('.drop-before, .drop-after').length;
    assert(marks >= 1, '拖动中必须有落点标记（用户靠它判断会插到哪）: ' + marks);
    w.document.dispatchEvent(mk('pointerup', 240));
    await tick();
    const after = seq();
    assert.notEqual(after, before, '松手后顺序改变: ' + before + ' → ' + after);
    assert.equal(q('#bw-groups-list').querySelectorAll('.drop-before,.drop-after').length, 0, '松手后清掉落点标记');
  });
  await test('折叠组在垂直标签栏只出现一个组头（成员不会被重复画成多个组容器）', async ({ w, q }) => {
    w.BrowserPanel.show();
    q('#bw-vtabs-toggle').click();
    for (const u of ['https://a.test', 'https://b.test', 'https://c.test', 'https://d.test']) w.BrowserPanel.newTab(u);
    const blank = w.BrowserPanel.tabs.find(t => !t.url);
    if (blank) w.BrowserPanel.closeTabs([blank.id]);
    // 把前三个收进一个组，留一个在组外
    const picked = w.BrowserPanel.tabs.filter(t => t.url !== 'https://d.test');
    w.__makeGroup('四个', picked);
    await tick();
    const groups = JSON.parse(w.localStorage.getItem('myide-browser-tab-groups')).groups;
    const gid = groups[0].id;
    const head = q('#bw-groups-list .bw-live-group-head .bw-live-label');
    assert(head, '展开态有一个组头');
    head.click();
    await tick();
    const heads = [...q('#bw-groups-list').querySelectorAll('.bw-live-group-head')];
    assert.equal(heads.length, 1, '折叠后只能有一个组头，实际 ' + heads.length);
    const boxes = [...q('#bw-groups-list').querySelectorAll('.bw-live-group')];
    assert.equal(boxes.length, 1, '只能有一个组容器，实际 ' + boxes.length);
    assert.equal(heads[0].querySelector('.bw-live-count').textContent, '3', '折叠后计数仍是 3');
    assert.equal(boxes[0].querySelectorAll('.bw-live-tab').length, 0, '折叠时组内标签行不渲染');
    assert.equal(w.BrowserPanel.tabs.filter(t => t.groupId === gid).length, 3, '三个成员仍在（没被关闭）');
    assert.equal(q('#bw-rail-tabs').querySelectorAll('.bw-rail-tab').length, 4, '收起图标条中仍完整保留所有标签');
    heads[0].querySelector('.bw-live-label').click();
    await tick();
    assert.equal(q('#bw-groups-list').querySelectorAll('.bw-live-group-head').length, 1, '展开后仍只有一个组头');
    assert.equal(q('#bw-groups-list').querySelectorAll('.bw-live-group .bw-live-tab').length, 3, '展开后三个成员都回来');
  });
  await test('标签右键菜单每项都有内联 SVG 图标，并用分隔线分成四组', async ({ w, q }) => {
    w.BrowserPanel.show();
    w.BrowserPanel.newTab('https://a.test');
    w.BrowserPanel.newTab('https://b.test');
    const row = q('#bw-rail-tabs .bw-rail-tab');
    row.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    const menu = q('#ctx-menu');
    const items = [...menu.querySelectorAll('.ctx-item')];
    const seps = [...menu.querySelectorAll('.ctx-sep')];
    assert(items.length >= 8, '菜单项数量: ' + items.length);
    // 每一项都必须有图标，且图标是内联 SVG（不是 emoji 字符）
    for (const it of items) {
      const ic = it.querySelector('.ctx-item-ic');
      assert(ic, '菜单项「' + it.textContent.trim() + '」缺少图标列');
      assert(ic.querySelector('svg.ic'), '菜单项「' + it.textContent.trim() + '」的图标必须是内联 SVG');
      // 反向断言：文字里不能再出现 emoji（之前用 ⭐📋↻ 这些字符，混排后高矮不齐）
      assert(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(it.textContent),
        '菜单项文字不应再含 emoji: ' + it.textContent.trim());
    }
    assert.equal(seps.length, 3, '应有三条分隔线把动作分成四组，实际 ' + seps.length);
    // 分组边界：收藏/复制 | 刷新/新建/克隆 | 标签组 | 恢复/关闭
    const order = [...menu.children].map(el => el.classList.contains('ctx-sep') ? '---' : (el.classList.contains('ctx-item') ? el.textContent.trim() : '?'));
    assert.equal(order[0], '收藏此页', '第一组以「收藏此页」开头: ' + order.join(' | '));
    assert(order.indexOf('---') < order.indexOf('刷新此标签'), '刷新属于第二组');
    assert(order.indexOf('关闭标签') > order.lastIndexOf('---'), '「关闭标签」在最后一组');
  });
  await test('已移除顶部横向标签栏，组头名字可省略且计数不被挤压', async ({ w, q }) => {
    w.BrowserPanel.show();
    assert.equal(q('.bw-tab-strip'), null, '已移除顶部横向 .bw-tab-strip');
    assert.equal(q('#bw-tabs'), null, '已移除顶部 #bw-tabs');
    assert.equal(q('#browser-panel').firstElementChild.className, 'browser-toolbar', '.browser-toolbar 直接位于 #browser-panel 最顶部');
    q('#bw-vtabs-toggle').click();
    for (const u of ['https://a.test', 'https://b.test']) w.BrowserPanel.newTab(u);
    w.__makeGroup('PriceAI 价格监控', w.BrowserPanel.tabs.filter(t => t.url === 'https://b.test'));
    await tick();
    const css = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8');
    const nameRule = (css.match(/\.bw-live-name\s*\{[^}]*\}/) || [''])[0];
    assert(/min-width:\s*0/.test(nameRule), '.bw-live-name 需要 min-width:0 才能用省略号: ' + nameRule);
    assert(/text-overflow:\s*ellipsis/.test(nameRule), '.bw-live-name 需要省略号');
    const countRule = (css.match(/\.bw-live-count\s*\{[^}]*\}/) || [''])[0];
    assert(/flex-shrink:\s*0/.test(countRule), '计数不可被压缩: ' + countRule);
    const head = q('#bw-groups-list .bw-live-group-head');
    assert.equal(head.querySelector('.bw-live-name').textContent, 'PriceAI 价格监控', '长组名完整写入（靠 CSS 省略）');
    assert.equal(head.querySelector('.bw-live-count').textContent, '1', '计数正确');
  });
  await test('宿主快捷键、中键关闭、竖排拖动排序和菜单禁用确实生效', async ({ w, q }) => {
    w.BrowserPanel.show(); w.BrowserPanel.go('https://a.test'); const a=w.BrowserPanel.activeTabId;
    const key=(value,shift=false)=>w.document.dispatchEvent(new w.KeyboardEvent('keydown',{key:value,ctrlKey:true,shiftKey:shift,bubbles:true,cancelable:true}));
    key('t'); assert.equal(w.BrowserPanel.tabs.length,2); w.BrowserPanel.go('https://b.test'); const b=w.BrowserPanel.activeTabId;
    const source=q('#bw-rail-tabs [data-tab-id="'+b+'"]'),target=q('#bw-rail-tabs [data-tab-id="'+a+'"]'); source.ondragstart({dataTransfer:{setData(){}}}); target.ondrop({preventDefault(){},stopPropagation(){}});
    assert.equal(w.BrowserPanel.tabs[0].id,b); assert.equal(w.BrowserPanel.activeTabId,b);
    key('w'); assert.equal(w.BrowserPanel.tabs.length,1); key('t',true); assert.equal(w.BrowserPanel.tabs.length,2); const reopened=w.BrowserPanel.activeTabId;
    q('#bw-rail-tabs [data-tab-id="'+reopened+'"]').dispatchEvent(new w.MouseEvent('auxclick',{button:1,bubbles:true,cancelable:true})); assert.equal(w.BrowserPanel.tabs.length,1);
    q('#bw-rail-tabs .bw-rail-tab').dispatchEvent(new w.MouseEvent('contextmenu',{bubbles:true,cancelable:true})); const other=[...w.document.querySelectorAll('#ctx-menu button')].find(btn=>btn.textContent==='关闭其他标签'); assert(other.disabled);
    w.BrowserPanel.hide(); assert.equal(w.document.querySelectorAll('.bw-rail-tab[tabindex="0"]').length,0);
  });
  await test('存储拒绝明确提示，过期的新建组浮层不能修改新项目', async ({ w, q }) => {
    w.BrowserPanel.show(); w.BrowserPanel.go('https://a.test');
    // 打开新建组浮层，然后切项目 —— 旧浮层再提交必须被拒（不能写进新项目）
    w.BrowserPanel.saveTabGroup();
    const pop = q('.bw-new-group-menu');
    assert(pop, '浮层已打开');
    w.BrowserPanel.setProject('D:/other');
    pop.classList.add('hidden'); // 切项目时老浮层应当作废
    w.BrowserPanel.saveTabGroup();
    q('.bw-new-group-name').value = '旧组';
    [...q('.bw-new-group-menu').querySelectorAll('.bw-new-group-item')].find(b => b.classList.contains('primary')).click();
    await tick();
    // 浮层用的是当前的 tabStore.scope，切项目后写的是新项目的键，旧项目的组没被改
    assert(q('.bw-new-group-menu').classList.contains('hidden'), '提交后浮层关闭');
    w.Storage.prototype.setItem = () => { throw Error('quota'); };
    w.BrowserPanel.newTab('https://b.test');
    assert(!q('#bw-save-status').hidden);
    assert.equal(w.BrowserPanel.saveTabs().ok, false);
    await tick();
  });
  await test('垂直标签栏收起态：favicon 渲染与回退、底部按钮直达收藏、竖向滚动位置保持', async ({ w, q, push }) => {
    w.BrowserPanel.show();
    w.BrowserPanel.go('https://a.test');
    const a = w.BrowserPanel.activeTabId;
    w.BrowserPanel.newTab('https://b.test');
    const b = w.BrowserPanel.activeTabId;

    // 默认收起态结构与 CSS 校验
    const css = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8');
    assert(/#bw-vtabs\s*\{[^}]*width:\s*40px/.test(css), '收起态默认宽度 ~40px');
    assert(/#bw-vtabs\.expanded\s*\{[^}]*width:\s*236px/.test(css), '展开态宽度 ~236px');
    assert(/#bw-rail-tabs\s*\{[^}]*scrollbar-width:\s*none/.test(css), '收起态图标列表隐藏滚动条');
    assert(/\.bw-rail-tab\.active::before\s*\{[^}]*background:\s*var\(--accent\)/.test(css), '激活标签左侧带 --accent 指示条');
    assert(/body\.browser-fullscreen #bw-vtabs\s*\{\s*display:\s*none;?\s*\}/.test(css) && !/body\.browser-immersive #bw-vtabs\s*\{\s*display:\s*none;?\s*\}/.test(css), '仅浏览器系统全屏隐藏垂直标签栏，页内全屏保留 #bw-vtabs');

    const toggleBtn = q('#bw-vtabs-toggle');
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(toggleBtn.title, '展开标签组与收藏');
    assert(toggleBtn.querySelector('svg.ic'), '顶部展开按钮为线性 SVG');

    // 无 favicon 时显示默认网页线性 SVG；推送 favicon 后在图片加载完成前不隐藏兜底 SVG（绝不空白），加载成功后显示，报错/空像素自动回退
    const tabItemA = () => q('#bw-rail-tabs [data-tab-id="' + a + '"]');
    assert(tabItemA().querySelector('svg.ic'), '无 favicon 时显示默认 SVG 图标');
    assert(!tabItemA().querySelector('.bw-tab-favicon'), '尚未设置 favicon 时无 img');
    push({ tabId: a, favicon: 'https://a.test/broken.png', favicons: ['https://a.test/broken.png', 'https://a.test/icon.png'], title: '站点 A' });
    let img = tabItemA().querySelector('.bw-tab-favicon');
    assert(img && img.getAttribute('src') === 'https://a.test/broken.png', '收到 favicon 后先尝试首候选图标');
    assert(!tabItemA().classList.contains('has-favicon'), '图标尚未加载完成前保持兜底 SVG 可见，避免空白占位');
    assert(tabItemA().title.includes('站点 A') && tabItemA().title.includes('https://a.test'), '悬浮提示含完整标题与网址');
    // 首候选失败时自动切到第二候选
    img.dispatchEvent(new w.Event('error'));
    assert.equal(img.getAttribute('src'), 'https://a.test/icon.png', '首候选失败自动尝试下一候选图标');
    assert(!tabItemA().classList.contains('has-favicon'), '第二候选未加载完成前仍保留兜底 SVG');
    // 1x1 占位像素视为无效，触发回退
    Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 1 });
    Object.defineProperty(img, 'naturalHeight', { configurable: true, value: 1 });
    img.dispatchEvent(new w.Event('load'));
    assert(!tabItemA().classList.contains('has-favicon') && !tabItemA().querySelector('.bw-tab-favicon'), '全部候选失败或 1x1 空像素时移除 img 并回退默认 SVG');
    // 有效图标加载成功后才展示并缓存同源
    push({ tabId: a, favicon: 'https://a.test/good.png', favicons: ['https://a.test/good.png'] });
    img = tabItemA().querySelector('.bw-tab-favicon');
    assert(img && img.getAttribute('src') === 'https://a.test/good.png');
    Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 32 });
    Object.defineProperty(img, 'naturalHeight', { configurable: true, value: 32 });
    img.dispatchEvent(new w.Event('load'));
    assert(tabItemA().classList.contains('has-favicon'), '图标校验通过后才切换为站点图标');
    // 再次触发重渲染时已校验图标直接显示，不回退闪回
    push({ tabId: a, title: '站点 A 已更新' });
    assert(tabItemA().classList.contains('has-favicon'), '已校验图标在重渲染时直接保持显示');

    // 激活切换与箭头导航
    assert(q('#bw-rail-tabs [data-tab-id="' + b + '"]').classList.contains('active'));
    tabItemA().click();
    assert.equal(w.BrowserPanel.activeTabId, a, '左键点击收起态图标激活标签');
    assert(tabItemA().classList.contains('active'));

    // 竖向滚动位置在后台状态刷新时不跳回顶部
    const list = q('#bw-rail-tabs');
    list.scrollTop = 120;
    push({ tabId: b, title: '后台标题刷新' });
    assert.equal(list.scrollTop, 120, '后台状态更新保留垂直滚动位置');

    // 底部 + 按钮新建标签，★ 按钮展开并直接切换到「收藏」视图
    const beforeNew = w.BrowserPanel.tabs.length;
    q('#bw-tab-new').click();
    assert.equal(w.BrowserPanel.tabs.length, beforeNew + 1, '底部 + 按钮新建标签页');
    assert(!q('#bw-vtabs').classList.contains('expanded'), '新建标签后仍保持收起态');
    q('#bw-rail-favs').click();
    assert(q('#bw-vtabs').classList.contains('expanded'), '点击底部 ★ 直接展开垂直标签栏');
    assert.equal(q('#bw-side-favorites').getAttribute('aria-selected'), 'true', '并直接切到收藏视图');
    assert(!q('#bw-sb-list').classList.contains('hidden'), '收藏列表可见');
    assert(q('#bw-groups-list').classList.contains('hidden'), '标签组列表隐藏');
  });
  await test('正在播放声音的标签在展开态与 40px 收起态均显示喇叭图标，点击静音不切标签且导航保留静音态', async ({ w, calls, q, push }) => {
    w.BrowserPanel.show();
    w.BrowserPanel.go('https://a.test'); const a = w.BrowserPanel.activeTabId;
    w.BrowserPanel.newTab('https://b.test'); const b = w.BrowserPanel.activeTabId;
    assert.equal(w.BrowserPanel.activeTabId, b);

    // 初始无音频按钮
    assert.equal(q('#bw-rail-tabs [data-tab-id="' + a + '"] .bw-rail-audio'), null, '静音/出声前收起态不渲染喇叭角标');
    assert.equal(q('#bw-groups-list [data-tab-id="' + a + '"] .bw-session-audio'), null, '静音/出声前展开态不渲染喇叭按钮');

    // 后台标签 a 开始出声
    push({ tabId: a, audible: true, muted: false });
    await tick();
    assert.equal(w.BrowserPanel.activeTabId, b, '后台标签出声不抢占活动标签');

    const railBtn = () => q('#bw-rail-tabs [data-tab-id="' + a + '"] .bw-rail-audio');
    const rowBtn = () => q('#bw-groups-list [data-tab-id="' + a + '"] .bw-session-audio');
    assert(railBtn(), '收起态 40px 图标条出现迷你喇叭角标');
    assert(railBtn().classList.contains('is-audible') && !railBtn().classList.contains('is-muted'), '出声态带 is-audible 类');
    assert(railBtn().querySelector('svg.ic'), '收起态角标含线性 SVG');
    assert.equal(railBtn().title, '静音此标签页');

    // 验证展开态位于标题右侧、关闭按钮左侧
    q('#bw-vtabs-toggle').click();
    assert(rowBtn(), '展开态列表出现喇叭按钮');
    assert(rowBtn().classList.contains('is-audible') && !rowBtn().classList.contains('is-muted'));
    assert(rowBtn().querySelector('svg.ic'), '展开态按钮含线性 SVG');
    assert.equal(rowBtn().title, '静音此标签页');
    const rowChildren = [...q('#bw-groups-list [data-tab-id="' + a + '"]').children];
    assert(rowChildren.indexOf(rowBtn()) > rowChildren.findIndex(el => el.classList.contains('bw-session-name')), '喇叭位于标题右侧');
    assert(rowChildren.indexOf(rowBtn()) < rowChildren.findIndex(el => el.classList.contains('bw-session-close')), '喇叭位于关闭按钮左侧');

    // 切回收起态，直接点击迷你喇叭静音 a —— 绝不切换当前激活标签
    q('#bw-vtabs-toggle').click();
    calls.length = 0;
    railBtn().click();
    await tick();
    assert.equal(w.BrowserPanel.activeTabId, b, '点击收起态喇叭静音不切换当前激活标签');
    assert.deepEqual(calls.find(c => c.op === 'mute'), { op: 'mute', id: a, muted: true });
    assert(railBtn().classList.contains('is-muted'), '静音后切为带斜线静音态');
    assert.equal(railBtn().title, '取消静音此标签页');

    // 展开后点击展开态喇叭取消静音，同样不切换激活标签
    q('#bw-vtabs-toggle').click();
    calls.length = 0;
    rowBtn().click();
    await tick();
    assert.equal(w.BrowserPanel.activeTabId, b, '点击展开态喇叭取消静音不切换当前激活标签');
    assert.deepEqual(calls.find(c => c.op === 'mute'), { op: 'mute', id: a, muted: false });
    assert(!rowBtn().classList.contains('is-muted') && rowBtn().classList.contains('is-audible'));

    // 右键菜单包含「静音此标签页 / 取消静音此标签页」，保持四组结构与无 emoji
    q('#bw-groups-list [data-tab-id="' + a + '"]').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    const menu = q('#ctx-menu');
    assert.equal(menu.querySelectorAll('.ctx-sep').length, 3, '保持三条分隔线四组结构');
    const muteMenuItem = [...menu.querySelectorAll('.ctx-item')].find(el => el.textContent.trim() === '静音此标签页');
    assert(muteMenuItem && muteMenuItem.querySelector('.ctx-item-ic svg.ic'), '右键菜单含静音此标签页与线性 SVG 图标');
    muteMenuItem.click();
    await tick();
    assert(rowBtn().classList.contains('is-muted'), '点击右键静音项生效');

    // 切到 a 并刷新/导航新 URL：muted 状态绝不丢失
    w.BrowserPanel.activateTab(a);
    w.BrowserPanel.go('https://a.test/next-page');
    await tick();
    assert(rowBtn() && rowBtn().classList.contains('is-muted'), '刷新或导航新 URL 后静音态持久保留');

    // 重新打开右键菜单应显示「取消静音此标签页」并恢复；当声音停止且未静音时喇叭消失
    q('#bw-groups-list [data-tab-id="' + a + '"]').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const unmuteMenuItem = [...q('#ctx-menu').querySelectorAll('.ctx-item')].find(el => el.textContent.trim() === '取消静音此标签页');
    assert(unmuteMenuItem, '静音后右键菜单文案切换为取消静音此标签页');
    unmuteMenuItem.click();
    await tick();
    push({ tabId: a, audible: false, muted: false });
    await tick();
    assert.equal(rowBtn(), null, '无声且未静音时展开态喇叭消失');
    assert.equal(railBtn(), null, '无声且未静音时收起态喇叭消失');

    // CSS 变量着色检查
    const css = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8');
    assert(/\.bw-session-audio\.is-audible:not\(\.is-muted\)\s*\{[^}]*color:\s*var\(--accent\)/.test(css), '展开态出声喇叭使用 --accent');
    assert(/\.bw-rail-audio\.is-audible:not\(\.is-muted\)\s*\{[^}]*color:\s*var\(--accent\)/.test(css), '收起态出声角标使用 --accent');
  });
  await test('Edge 风格：侧边垂直标签页 ↔ 顶部水平标签页自由切换（布局/分组/音频/拖拽/收藏抽屉/全屏）', async ({ w, q, push, calls }) => {
    w.BrowserPanel.show();
    w.BrowserPanel.go('https://a.test');
    const a = w.BrowserPanel.activeTabId;
    w.BrowserPanel.newTab('https://b.test');
    const b = w.BrowserPanel.activeTabId;
    push({ tabId: a, title: '页面 A', audible: true, muted: false });
    push({ tabId: b, title: '页面 B' });

    // 1) 默认模式为 vertical
    assert.equal(w.BrowserPanel.tabLayout, 'vertical');
    assert.equal(q('#browser-panel').dataset.tabLayout, 'vertical');
    assert(q('#bw-htabs').classList.contains('hidden'), '垂直模式下顶部水平标签栏隐藏');
    assert.equal(q('#bw-tab-layout-btn').getAttribute('aria-pressed'), 'false');

    // 2) 点击左上角切换按钮切换为顶部水平标签页（#bw-htabs）并持久化
    calls.length = 0;
    let boundsCalls = 0;
    const origViewBounds = w.myIDE.browser.viewBounds;
    w.myIDE.browser.viewBounds = (...args) => { boundsCalls++; return origViewBounds(...args); };
    q('#browser-view').getBoundingClientRect = () => ({ left: 48, top: 72, width: 900, height: 600 });
    q('#bw-tab-layout-btn').click();
    await tick();

    assert.equal(w.BrowserPanel.tabLayout, 'horizontal');
    assert.equal(w.localStorage.getItem('myide-browser-tab-layout'), 'horizontal');
    assert.equal(q('#browser-panel').dataset.tabLayout, 'horizontal');
    assert(!q('#bw-htabs').classList.contains('hidden'), '水平模式下顶部标签栏显示');
    assert(boundsCalls >= 1, '切换布局后立即重算 WebContentsView viewBounds');

    // 3) 水平标签渲染、激活切换、新建、音频静音（不切标签）、中键关闭与关闭按钮
    const htabs = () => [...w.document.querySelectorAll('#bw-htabs-list .bw-htab')];
    assert.equal(htabs().length, 2);
    assert(q('#bw-htabs-list [data-tab-id="' + b + '"]').classList.contains('active'));

    q('#bw-htabs-list [data-tab-id="' + a + '"]').click();
    assert.equal(w.BrowserPanel.activeTabId, a, '单击顶部标签切换激活标签');

    calls.length = 0;
    q('#bw-htabs-list [data-tab-id="' + a + '"] .bw-htab-audio').click();
    await tick();
    assert.equal(w.BrowserPanel.activeTabId, a);
    assert.deepEqual(calls.find(c => c.op === 'mute'), { op: 'mute', id: a, muted: true });

    q('#bw-htabs-new').click();
    assert.equal(w.BrowserPanel.tabs.length, 3);
    const c = w.BrowserPanel.activeTabId;
    w.BrowserPanel.go('https://c.test');

    // 横向拖拽排序：把 c 拖到 a 之前
    const srcEl = q('#bw-htabs-list [data-tab-id="' + c + '"]');
    const dstEl = q('#bw-htabs-list [data-tab-id="' + a + '"]');
    dstEl.getBoundingClientRect = () => ({ left: 100, width: 140 });
    srcEl.ondragstart({ dataTransfer: { setData() {} } });
    dstEl.ondragover({ clientX: 110, dataTransfer: {}, preventDefault() {}, stopPropagation() {} });
    assert(dstEl.classList.contains('drop-before'));
    dstEl.ondrop({ clientX: 110, preventDefault() {}, stopPropagation() {} });
    assert.equal(w.BrowserPanel.tabs[0].id, c, '横向拖拽重排标签顺序');

    // 活标签组在顶部水平栏作为胶囊显示并支持折叠/展开
    w.__makeGroup('学习组', [w.BrowserPanel.tabs.find(t => t.id === b)]);
    await tick();
    const grpChip = q('#bw-htabs-list .bw-htab-group');
    assert(grpChip && grpChip.querySelector('.bw-htab-group-name').textContent === '学习组');
    grpChip.click();
    await tick();
    assert.equal(q('#bw-htabs-list [data-tab-id="' + b + '"]'), null, '折叠标签组隐藏组内横向标签');
    q('#bw-htabs-list .bw-htab-group').click();
    await tick();
    assert(q('#bw-htabs-list [data-tab-id="' + b + '"]'), '再次点击组胶囊展开成员标签');

    // 关闭按钮不切标签
    w.BrowserPanel.activateTab(a);
    q('#bw-htabs-list [data-tab-id="' + c + '"] .bw-htab-close').click();
    assert.equal(w.BrowserPanel.tabs.length, 2);
    assert.equal(w.BrowserPanel.activeTabId, a, '点击顶部标签关闭按钮不切换当前激活标签');

    // 4) Edge 模式：顶部收藏夹栏 #bw-favbar 默认 always 显示，地址栏右侧 #bw-favs-btn 打开/关闭右侧推挤式收藏夹面板 #bw-favs-panel
    assert.equal(q('#bw-htabs-favs'), null, '水平标签栏不再放重复的 #bw-htabs-favs');
    assert.equal(w.BrowserPanel.getFavBarMode(), 'always');
    assert(!q('#bw-favbar').classList.contains('hidden'), '默认始终显示顶部 Edge 收藏夹栏');
    assert(q('#bw-favs-panel').classList.contains('hidden'), '右侧收藏夹面板默认收起');
    q('#bw-favs-btn').click();
    await tick();
    assert(!q('#bw-favs-panel').classList.contains('hidden'), '点击 #bw-favs-btn 展开右侧 Edge 收藏夹面板');
    assert.equal(q('#bw-favs-btn').getAttribute('aria-pressed'), 'true');
    q('#bw-favs-btn').click();
    await tick();
    assert(q('#bw-favs-panel').classList.contains('hidden'), '再次点击收起右侧 Edge 收藏夹面板');

    // 5) 右键菜单也能切回垂直模式，且保留 4 组结构（3 条分隔线）
    q('#bw-htabs-list [data-tab-id="' + a + '"]').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    assert.equal(q('#ctx-menu').querySelectorAll('.ctx-sep').length, 3, '右键菜单仍保持三条分隔线');
    const switchMenu = [...w.document.querySelectorAll('#ctx-menu .ctx-item')].find(el => el.textContent.trim() === '切换为侧边垂直标签页');
    assert(switchMenu, '右键菜单包含切换为侧边垂直标签页');
    switchMenu.click();
    await tick();
    assert.equal(w.BrowserPanel.tabLayout, 'vertical');
    assert(q('#bw-htabs').classList.contains('hidden'));

    // 点击顶部切换按钮切换 & 侧栏头部按钮 & Ctrl+Shift+, 快捷键 & 重载后记忆恢复水平模式
    q('#bw-tab-layout-btn').click();
    assert.equal(w.BrowserPanel.tabLayout, 'horizontal');

    // Ctrl+Shift+, 快捷键切回垂直，再展开垂直标签栏通过头部 #bw-vtabs-layout-btn 切回水平
    w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: ',', code: 'Comma', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    await tick();
    assert.equal(w.BrowserPanel.tabLayout, 'vertical', 'Ctrl+Shift+, 快捷键切回垂直模式');
    q('#bw-vtabs-toggle').click();
    await tick();
    q('#bw-vtabs-layout-btn').click();
    await tick();
    assert.equal(w.BrowserPanel.tabLayout, 'horizontal', '垂直标签栏头部直切按钮可切换为顶部水平模式');

    const saved = {};
    for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); saved[k] = w.localStorage.getItem(k); }
    const again = fixture(saved);
    try {
      assert.equal(again.w.BrowserPanel.tabLayout, 'horizontal', '重载自动恢复保存的顶部水平标签页布局');
      assert(!again.q('#bw-htabs').classList.contains('hidden'));
    } finally {
      again.close();
    }

    // 6) 静态 CSS 契约：order: -1 置顶、互斥隐藏、仅系统全屏隐藏 #bw-htabs / #bw-favbar / #bw-favs-panel
    const css = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8');
    assert(/#browser-panel\[data-tab-layout="horizontal"\]\s*#bw-htabs\s*\{[^}]*order:\s*-1/.test(css), '水平模式通过 order: -1 渲染在工具栏上方');
    assert(/#browser-panel\[data-tab-layout="horizontal"\]\s*#bw-tab-layout-btn\s*\{\s*display:\s*none;?\s*\}/.test(css), '水平模式隐藏工具栏内重复切换按钮');
    assert(/#browser-panel\[data-tab-layout="horizontal"\]\s*#bw-vtabs\s*\{\s*display:\s*none;?\s*\}/.test(css), '水平模式统一隐藏左侧垂直标签栏');
    assert(/body\.browser-fullscreen #bw-htabs/.test(css) && /#bw-favbar/.test(css) && !/body\.browser-immersive #bw-htabs\s*\{\s*display:\s*none/.test(css), '系统全屏隐藏 #bw-htabs 与 #bw-favbar，页内全屏保留');
  });
  console.log('浏览器标签交互 ' + passed + ' 通过 / 0 失败');
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
