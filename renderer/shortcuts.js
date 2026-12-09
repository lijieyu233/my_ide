// shortcuts.js —— 快捷键系统（动作注册表，支持自定义，PyCharm Keymap 简化版）
const Shortcuts = (() => {
  const registry = Object.create(null); // id -> {id, desc, keys[], run}
  const savedKey = Object.create(null); // id -> 用户自定义 combo（未修改则无）
  const custom = id => Object.prototype.hasOwnProperty.call(savedKey, id);
  const keysOf = id => custom(id) ? (Array.isArray(savedKey[id]) ? savedKey[id] : [savedKey[id]]) : registry[id].keys;
  let keyMap = {};     // combo -> id
  let captureCb = null; // 正在等待按键（设置面板修改快捷键时）
  let projectEpoch = 0;
  const listeners = new Set();
  const changed = () => { for (const listener of listeners) { try { listener(); } catch (error) { console.error('[actions]', error); } } };

  const MODS = ['control', 'alt', 'shift', 'meta'];

  // 事件 → 归一化组合串：'ctrl+shift+c'
  function comboOf(e, key = e.key) {
    const parts = [];
    if (e.ctrlKey || e.metaKey) parts.push('ctrl');
    if (e.altKey) parts.push('alt');
    if (e.shiftKey) parts.push('shift');
    let k = (key || '').toLowerCase();
    if (k === ' ') k = 'space';
    if (MODS.includes(k)) return null; // 纯修饰键不算
    if (!k || k.length > 1 && !['tab', 'escape', 'enter', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'backspace', 'delete', 'home', 'end', 'pageup', 'pagedown', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10', 'f11', 'f12'].includes(k)) return null;
    parts.push(k);
    return parts.join('+');
  }

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem('myide-keys') || '{}');
      for (const k of Object.keys(savedKey)) delete savedKey[k];
      if (s && typeof s === 'object' && !Array.isArray(s)) for (const k of Object.keys(s)) {
        if (typeof s[k] === 'string' && s[k] || Array.isArray(s[k]) && s[k].every(v => typeof v === 'string' && v)) savedKey[k] = s[k];
      }
    } catch {}
    rebuild();
  }
  function rebuild() {
    keyMap = {};
    // 新动作的默认键不能盖掉用户已有的绑定；用户之间的旧冲突仍按注册顺序决胜。
    for (const id in registry) if (!custom(id)) {
      for (const combo of registry[id].keys) if (!registry[id].bindingGuard || registry[id].bindingGuard(combo)) keyMap[combo] = id;
    }
    for (const id in registry) if (custom(id)) for (const combo of keysOf(id)) if (!registry[id].bindingGuard || registry[id].bindingGuard(combo)) keyMap[combo] = id;
    changed();
  }

  function register(id, opts) {
    registry[id] = { ...opts, id, desc: opts.desc, label: opts.label || opts.desc, keys: opts.keys || [], aliases: opts.aliases || [], category: opts.category || '工作台' };
    rebuild();
  }
  function syncActions(prefix, actions) {
    if (!prefix || actions.some(action => !action.id.startsWith(prefix))) throw Error('动态动作范围无效');
    for (const id of Object.keys(registry)) if (id.startsWith(prefix)) delete registry[id];
    for (const opts of actions) registry[opts.id] = { ...opts, label: opts.label || opts.desc, keys: opts.keys || [], aliases: opts.aliases || [], category: opts.category || '工作台' };
    rebuild();
  }

  const effectiveKeys = id => registry[id] ? keysOf(id).filter(combo => keyMap[combo] === id) : [];

  // 绑定列表（设置面板用）
  function bindings() {
    return Object.keys(registry).map((id) => ({
      id,
      desc: registry[id].desc,
      combos: [...keysOf(id)], category: registry[id].category, scope: registry[id].scope,
      effectiveCombos: effectiveKeys(id),
      custom: custom(id),
    }));
  }

  // 修改绑定；返回冲突的动作描述（若有）
  function bindingConflicts(id, combos) {
    return Object.keys(registry).filter(other => other !== id && keysOf(other).some(combo => combos.includes(combo))).map(other => ({ id: other, desc: registry[other].desc, scope: registry[other].scope, combos: keysOf(other).filter(combo => combos.includes(combo)) }));
  }
  function updateKeys(next) {
    const bytes = JSON.stringify(next);
    // 先确认本地设置接受新值，失败时不能留下“界面已改键、重启又恢复”的有效映射。
    try { localStorage.setItem('myide-keys', bytes); if (localStorage.getItem('myide-keys') !== bytes) throw Error('未确认读回'); }
    catch (error) { throw Error('快捷键保存失败，原键位保留：' + (error.message || error)); }
    for (const id of Object.keys(savedKey)) delete savedKey[id];
    Object.assign(savedKey, next); rebuild();
  }
  function setBinding(id,combo){return setBindings(id,combo?[combo]:[]);}
  function setBindings(id,combos){
    if(!registry[id])throw Error('动作已移除');
    if(!Array.isArray(combos)||combos.length>10||new Set(combos).size!==combos.length)throw Error('快捷键列表无效');
    for(const combo of combos){const parts=String(combo).split('+'),key=parts.pop(),normalized=comboOf({key,ctrlKey:parts.includes('ctrl'),altKey:parts.includes('alt'),shiftKey:parts.includes('shift')});if(normalized!==combo||combo==='escape'||registry[id].bindingGuard&&!registry[id].bindingGuard(combo))throw Error('此动作请使用有效组合键，Esc用于取消');}
    const conflicts=bindingConflicts(id,combos),next={...savedKey,[id]:combos};
    for(const conflict of conflicts)next[conflict.id]=keysOf(conflict.id).filter(key=>!combos.includes(key));
    updateKeys(next);return conflicts.map(conflict=>conflict.desc).join('、')||null;
  }
  function reset(id) {
    if (!registry[id]) throw Error('动作已移除');
    const next = { ...savedKey }; delete next[id];
    for (const conflict of bindingConflicts(id, registry[id].keys)) next[conflict.id] = keysOf(conflict.id).filter(key => !registry[id].keys.includes(key));
    updateKeys(next);
  }
  function resetAll() {
    updateKeys({});
  }

  // 设置面板：捕获下一次按键
  function captureNext(cb, options = {}) { captureCb = { cb, ...options }; }
  function cancelCapture(owner) { if (!owner || captureCb?.owner === owner) captureCb = null; }
  function isCapturing() { return !!captureCb; }
  const jumpCombo = combo => /^(?:ctrl\+|alt\+)|^f(?:[1-9]|1[0-2])$/.test(combo);
  function markToolJumps(ids) {
    for (const id of ids) if (registry[id]) {
      const action = registry[id];
      if (!action.toolJump) { const enabled = action.isEnabled; action.isEnabled = ctx => ctx.modalDepth ? '请先关闭弹窗' : (enabled?.(ctx) ?? true); }
      action.toolJump = true;
      if (!action.panelToggle) action.bindingGuard = jumpCombo;
    }
    rebuild();
  }

  function context(tab = window.Viewer?.activeTab) {
    const cm = window.Viewer?.cm;
    const selection = tab === window.Viewer?.activeTab && cm?.__tab === tab && cm.view?.dom.isConnected ? cm.view.state.selection : null;
    return { root: window.App?.root || null, projectEpoch, documentId: tab?.id, path: tab?.path || null,
      pathGeneration: tab?.pathGeneration || 0, revision: tab?.editRevision, invoker: document.activeElement,
      selection: selection ? selection.ranges.map(range => ({ anchor: range.anchor, head: range.head })) : null,
      modalDepth: window.Modal?.stack.length || 0 };
  }
  function availability(id, ctx = context()) {
    const action = registry[id];
    if (!action) return { enabled: false, reason: '命令已移除' };
    if (ctx.projectEpoch !== projectEpoch || DocumentPaths.key(ctx.root) !== DocumentPaths.key(window.App?.root))
      return { enabled: false, reason: '项目已改变，请重新打开命令面板' };
    if (ctx.source === 'palette' && ctx.modalDepth) return { enabled: false, reason: '请先关闭下层弹窗再执行命令' };
    if (action.requiresProject && !ctx.root) return { enabled: false, reason: '请先打开一个项目' };
    if (action.requiresDocument) {
      const tab = window.Viewer?.openTabs.find(tab => tab.id === ctx.documentId);
      if (!tab) return { enabled: false, reason: '请先打开一个文件' };
      if (DocumentPaths.key(tab.path) !== DocumentPaths.key(ctx.path) || (tab.pathGeneration || 0) !== ctx.pathGeneration
        || !action.allowBackgroundDocument && window.Viewer.activeTab !== tab)
        return { enabled: false, reason: '文件已改变，请重新打开命令面板' };
      if (action.requiresText && (tab.content == null || tab.mode == null || tab.mode === 'error' || tab.binary || tab.tooLarge))
        return { enabled: false, reason: '当前文件没有可编辑的文本' };
    }
    try {
      const allowed = action.isEnabled?.(ctx) ?? true;
      return allowed === true ? { enabled: true, reason: '' } : { enabled: false, reason: typeof allowed === 'string' ? allowed : '当前不可用' };
    } catch (error) { return { enabled: false, reason: '当前不可用：' + String(error?.message || error) }; }
  }
  function commands(ctx = context()) {
    const keys = new Map(bindings().map(binding => [binding.id, binding.effectiveCombos]));
    return Object.values(registry).filter(action => action.palette).map(action => ({
      id: action.id, label: action.label, category: action.category, aliases: [...action.aliases], combos: [...keys.get(action.id)], ...availability(action.id, ctx),
    }));
  }
  async function execute(id, ctx = context()) {
    const state = availability(id, ctx);
    if (!state.enabled) return { ok: false, disabled: true, error: state.reason };
    const action = registry[id];
    try {
      const result = await action.run(ctx);
      if (result === false || result?.cancelled || result?.errorCode === 'CANCELLED') return { ok: false, cancelled: true };
      if (result?.ok === false || result?.error) throw new Error(result.error || '命令未完成：' + (result.errorCode || action.label));
      return { ok: true, result };
    } catch (error) {
      const message = String(error?.message || error);
      const target = ctx.path || ctx.root;
      changed(); window.MI?.toast(action.label + '失败：' + message + (target ? '\n执行位置：' + target : ''), 'err');
      return { ok: false, error: message };
    }
  }
  function onChanged(listener) { listeners.add(listener); return () => listeners.delete(listener); }
  function describe(id, metadata) { if (registry[id]) { Object.assign(registry[id], metadata, { palette: true }); changed(); } }
  function invalidateContext() { projectEpoch++; window.CommandPalette?.invalidate(); changed(); }

  function codeToKey(code) {
    if (typeof code !== 'string' || !code) return '';
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
    if (/^F(?:[1-9]|1[0-2])$/.test(code)) return code.toLowerCase();
    return ({ Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: '\'', Comma: ',', Period: '.', Slash: '/' })[code] || '';
  }

  let navigationComposing=null;
  const inComposition=e=>!!(e.isComposing||navigationComposing?.isConnected&&navigationComposing.contains(e.target));
  const composing=e=>inComposition(e)||e.keyCode===229;
  document.addEventListener('compositionstart',e=>{navigationComposing=e.target;},true);
  document.addEventListener('compositionend',()=>{navigationComposing=null;},true);
  document.addEventListener('compositioncancel',()=>{navigationComposing=null;},true);
  document.addEventListener('focusout',e=>{if(navigationComposing&&(navigationComposing===e.target||!navigationComposing.isConnected||!navigationComposing.contains(e.relatedTarget)))navigationComposing=null;},true);
  window.addEventListener('blur',()=>{navigationComposing=null;});
  // 工具跳转先于编辑器/终端处理，避免内部 stopPropagation 吞键；其余位置导航仍沿同一注册表判断。
  document.addEventListener('keydown',e=>{
    if(inComposition(e)||captureCb||e.defaultPrevented||e.target.closest?.('.img-lightbox'))return;
    const rawCombo = comboOf(e);
    const hasModOrFn = e.ctrlKey || e.altKey || e.metaKey || /^F(?:[1-9]|1[0-2])$/.test(e.code || '');
    const codeKey = hasModOrFn ? codeToKey(e.code) : '';
    const codeCombo = codeKey ? comboOf(e, codeKey) : null;
    const combo = rawCombo || codeCombo;
    let id = (rawCombo && keyMap[rawCombo]) || (codeCombo && keyMap[codeCombo]) || undefined;
    if (!id && e.code === 'Backquote' && (e.ctrlKey || e.altKey || e.metaKey)) {
      const candidate = keyMap[comboOf(e, '`')];
      if (registry[candidate]?.panelToggle) id = candidate;
    }
    const action = registry[id];
    // Windows 中文输入法常在非组合态下对 Ctrl/Alt 快捷键回报 key='Process' + keyCode=229；
    // 工具跳转与面板开关带修饰键/功能键，只要当前未处于真实组合输入即可靠物理键位触发。
    if (action?.toolJump && (!action.panelToggle || jumpCombo(combo || comboOf(e, '`')))) {
      if (window.Modal?.stack.length || action.panelToggle && document.querySelector('dialog[open]')) return;
      e.preventDefault();e.stopImmediatePropagation();
      if (!action.panelToggle || !e.repeat) execute(id);
      return;
    }
    if(e.keyCode===229)return;
    if(e.target.closest?.('#remote-terminal-panes'))return;
    if (['md-task', 'md-table', 'md-line-up', 'md-line-down'].includes(id)) {
      if (id.startsWith('md-line-') && e.target.closest?.('.cm-md-cell-editor')) return;
      const tab = window.Viewer?.activeTab, cm = window.Viewer?.cm;
      const editorTarget = cm?.__tab === tab && cm.view?.contentDOM.contains(e.target) || tab?.ta === e.target;
      if (editorTarget && !window.Modal?.stack.length && availability(id).enabled) {
        e.preventDefault(); e.stopImmediatePropagation(); execute(id);
      }
      return;
    }
    if(!['navigation-back','navigation-forward'].includes(id)||window.Modal?.stack.length||window.App?.getTool()==='browser')return;
    e.preventDefault();e.stopImmediatePropagation();if(availability(id).enabled)execute(id);
  },true);

  document.addEventListener('keydown', (e) => {
    if (composing(e)) return;
    const combo = comboOf(e);
    // 捕获模式（改快捷键）
    if (captureCb) {
      if (captureCb.valid && !captureCb.valid()) { captureCb = null; }
      else {
      if (combo) {
        e.preventDefault();
        e.stopPropagation();
        const cb = captureCb.cb;
        captureCb = null;
        cb(combo === 'escape' ? null : combo);
      }
      return;
      }
    }
    if (!combo) return;
    // Ctrl+W 作用域修正（2026-10-28）：焦点在剪贴板历史列表时，它的语义是
    // 「删除选中的剪贴板条目」，不是「关闭编辑器标签」。剪贴板面板的 keydown 挂在
    // #clip-list 上（冒泡阶段），而本监听在 document 上——顺序上会先跑，所以必须在
    // 这里主动让位，光靠面板自己 stopPropagation 是拦不住的。
    if (combo === 'ctrl+w') {
      // 焦点在剪贴板列表、或剪贴板面板**正在显示**且有选中行 → 语义是「删除选中的
      // 剪贴板条目」，不是「关闭编辑器标签」。
      //
      // ⚠ 必须含「面板可见」这个前提（2026-10-28 回归）：面板关掉后 DOM 里的
      //   .clip-row.selected 依然在（只是容器隐藏），只查这个选择器会让**任何地方**
      //   按 Ctrl+W 都被当成删剪贴板条目，编辑器标签再也关不掉。
      //   面板可见性以 ClipboardPanel 自己的 visible 标志为准，不看 DOM。
      const panelVisible = !!(window.ClipboardPanel && window.ClipboardPanel.isVisible && window.ClipboardPanel.isVisible());
      if (panelVisible) {
        const ae0 = document.activeElement;
        const inClipList = ae0 && ae0.closest && ae0.closest('#clip-list');
        const clipHasSel = !!document.querySelector('#clip-list .clip-row.selected');
        if (inClipList || clipHasSel) {
          e.preventDefault();
          e.stopPropagation();
          if (window.ClipboardPanel?.deleteSelection) window.ClipboardPanel.deleteSelection();
          return;
        }
      }
    }
    // 文本编辑豁免：仅当输入框可见时（隐藏的弹窗输入框不算正在编辑）
    // CM6 编辑器是 contenteditable 的 div（非 textarea），也要豁免，否则编辑时 Ctrl+C 会触发文件复制
    const ae = document.activeElement;
    const aeVisible = ae && ae.offsetParent !== null;
    const aeEditable = aeVisible && (/^(TEXTAREA|INPUT)$/.test(ae.tagName) || ae.isContentEditable);
    if (['ctrl+c', 'ctrl+v', 'ctrl+x', 'ctrl+a', 'ctrl+z', 'ctrl+y', 'ctrl+shift+z'].includes(combo)) {
      // 只读文本选区豁免：AI 对话 / diff / 预览这类区域没有 focus 概念，鼠标拖选一段字后
      // activeElement 仍是 body（不是 editable）→ 只看 activeElement 的旧逻辑会把 Ctrl+C
      // 交给 copy-files，剪贴板被写成文件树里选中文件的路径：用户明明选了字，粘出来却是路径
      // （2026-09-27 反馈）。判据 = 页面上有非折叠的文本选区。
      // 例外是文件树内部：那里的 Ctrl+C 语义就是「复制文件」（树里选中的是行，不是文字）。
      const sel = window.getSelection && window.getSelection();
      let textSel = !!(sel && !sel.isCollapsed && String(sel).length);
      if (textSel) {
        const an = sel.anchorNode;
        const anEl = an && (an.nodeType === 1 ? an : an.parentElement);
        if (anEl && anEl.closest && anEl.closest('#tree')) textSel = false;
      }
      if (textSel && (combo === 'ctrl+c' || combo === 'ctrl+x')) return; // 交回浏览器原生复制 / 剪切
      if (aeEditable) {
        // 例外：全屏工具面板（浏览器/数据库/依赖图）以 absolute 盖住编辑区，viewer 并未
        // display:none → 残留在 CM6/输入框里的焦点仍「可见」。此时用户操作对象是面板，
        // 豁免会让 Ctrl+Z 落到看不见的编辑器上（用户眼中「撤销无效」）。被盖住则不让位。
        const coveredByTool = ae.closest && ae.closest('#viewer') && ['browser-panel', 'db-panel', 'tasks-dag-panel']
          .some((id) => { const p = document.getElementById(id); return p && !p.classList.contains('hidden'); });
        if (!coveredByTool) return;
      }
    }
    // Esc 关闭弹窗（不参与自定义，防止无法取消）
    // 栈顶面板声明「自管 Esc」（confirm/prompt 有自己的键盘处理）时跳过，避免双关闭错杀下层面板
    if (combo === 'escape' && !/^(TEXTAREA|INPUT)$/.test(document.activeElement.tagName)) {
      const top = Modal.stack && Modal.stack[Modal.stack.length - 1];
      if (!(top && top.dataset && top.dataset.selfEsc === '1')) Modal.hide();
      return;
    }
    if (e.defaultPrevented) return; // textarea 等已自行处理
    const id = keyMap[combo];
    if (!id) return;
    if (registry[id].panelToggle && (e.repeat || window.Modal?.stack.length || e.target.closest?.('.img-lightbox') || document.querySelector('dialog[open]'))) return;
    if (['md-task', 'md-table', 'md-line-up', 'md-line-down'].includes(id)) return; // 仅编辑区捕获，不改动搜索框、其他工具或只读视图。
    e.preventDefault();
    execute(id).then(result => { if (result.disabled) window.MI?.toast(result.error, 'err'); });
  });

  return { register, syncActions, bindings, bindingConflicts, effectiveKeys, defaultsFor: id => [...(registry[id]?.keys || [])], setBinding, setBindings, reset, resetAll, load, captureNext, cancelCapture, isCapturing, markToolJumps, comboOf,
    context, availability, commands, execute, onChanged, describe, invalidateContext };
})();
window.Shortcuts = Shortcuts;

// ---------- 动作注册（全部现有快捷键迁移）----------
function copyActivePath() {
  const t = Viewer.activeTab;
  if (!t) { MI.toast('没有打开的文件', 'err'); return; }
  MI.copyText(t.path);
}

Shortcuts.register('toggle-sidebar', { desc: '收起 / 展开侧栏', keys: ['ctrl+`'], panelToggle: true, run: () => App.toggleSidebar() });
Shortcuts.register('toggle-sidebar-right', { desc: '收起 / 展开右侧栏（AI 面板所在右栏）', keys: ['alt+`'], panelToggle: true, run: () => App.toggleRightSidebar() });
Shortcuts.register('chrome-autohide-top', { desc: '自动收起 / 固定顶部栏', run: () => window.ToolStrip?.autoHide?.toggleTop?.() });
Shortcuts.register('chrome-autohide-left', { desc: '自动收起 / 固定左侧工具条', run: () => window.ToolStrip?.autoHide?.toggleLeft?.() });
Shortcuts.register('chrome-autohide-both', { desc: '自动收起 / 固定顶部与左侧边框', run: () => window.ToolStrip?.autoHide?.toggleBoth?.() });
Shortcuts.register('open-folder', { desc: '打开项目', keys: ['ctrl+o'], run: () => App.openFolder() });
Shortcuts.register('new-project', { desc: '新建项目', run: () => App.createProject() });
Shortcuts.register('quick-open', { desc: '快速打开文件', keys: ['ctrl+p', 'ctrl+shift+n'], run: () => QuickOpen.open() });
Shortcuts.register('search', { desc: '搜索内容', keys: ['ctrl+shift+f'], run: () => Search.open() });
Shortcuts.register('copy-path', { desc: '复制当前文件完整路径', keys: ['ctrl+shift+c'], run: copyActivePath });
// Ctrl+K / Alt+I = 「提交」动作（PyCharm）：打开面板 **并聚焦提交消息框**
// Alt+0 / Ctrl+3 / Ctrl+4 = 只打开提交工具窗口（不抢焦点）
Shortcuts.register('commit', { desc: '提交（打开提交窗口并聚焦提交消息）', keys: ['ctrl+k', 'alt+i'], run: () => {
  App.showTool('git');
  if (window.GitPanel && GitPanel.focusMessage) setTimeout(() => GitPanel.focusMessage(), 0);
} });
// 新建文件 / 文件夹（2026-10-28 用户要求）：Alt+Enter 在文件树当前选中项下新建文件。
// 语义与右键菜单的「新建文件」完全一致 —— 直接复用 Tree.createItemAt，不再写第二套创建逻辑。
// 没有选中项时落到项目根，选中文件时落到它所在目录（与右键行为对齐）。
Shortcuts.register('tree-new-file', { desc: '新建文件（文件树）', keys: ['alt+enter'], run: () => {
  if (!window.Tree || !Tree.createItemAt) return;
  return Tree.createItemAt('file');
} });
Shortcuts.register('tree-new-folder', { desc: '新建文件夹（文件树）', keys: ['alt+shift+enter'], run: () => {
  if (!window.Tree || !Tree.createItemAt) return;
  return Tree.createItemAt('dir');
} });
Shortcuts.register('commit-tool-window', { desc: '提交工具窗口（左侧停靠：上半变更文件树 · 下半提交信息）', keys: ['alt+0', 'ctrl+3', 'ctrl+4'], run: () => App.showTool('git') });
// Ctrl+Shift+K / Alt+P = 提交并推送（PyCharm 默认键位）；Ctrl+Alt+K 保留为兼容别名（旧 tooltip 一直写的是它）
Shortcuts.register('commit-push', { desc: '提交并推送', keys: ['ctrl+shift+k', 'alt+p', 'ctrl+alt+k'], run: () => {
  App.showTool('git');
  if (window.GitPanel && GitPanel.doCommit) return GitPanel.doCommit(true);
} });
// Ctrl+Alt+P = 提交面板：切换分组方式（按目录 ↔ 平铺）—— PyCharm 同款键位
Shortcuts.register('commit-group-by-dir', { desc: '提交面板：切换分组方式（按目录 / 平铺）', keys: ['ctrl+alt+p'], run: () => {
  if (!window.GitPanel || !GitPanel.isOpen()) return;
  App.showTool('git');
  GitPanel.toggleGroupByDir();
} });
Shortcuts.register('editor-split-horizontal', {desc:'编辑区：向右拆分',category:'编辑器',aliases:['split right','分组'],keys:[],requiresDocument:true,run:()=>Viewer.splitEditor('horizontal')});
Shortcuts.register('editor-split-vertical', {desc:'编辑区：向下拆分',category:'编辑器',aliases:['split down'],keys:[],requiresDocument:true,run:()=>Viewer.splitEditor('vertical')});
Shortcuts.register('editor-unsplit', {desc:'编辑区：合并分屏',category:'编辑器',keys:[],run:()=>Viewer.collapsePanes()});
Shortcuts.register('editor-next-pane', {desc:'编辑区：切换编辑组',category:'编辑器',keys:[],run:()=>Viewer.focusPaneByIndex(Viewer.paneState().active===0?1:0)});
Shortcuts.register('editor-fullscreen', {desc:'编辑区：切换全屏',category:'编辑器',aliases:['fullscreen','zen','专注','全屏'],keys:['f11'],palette:true,panelToggle:true,run:()=>App.toggleEditorFullscreen()});
Shortcuts.register('export-md-html', { desc: '导出当前 Markdown 为 HTML', keys: ['ctrl+shift+e'], palette: true, category: '编辑器', run: () => window.MdExport?.exportTab(Viewer.activeTab) });
Shortcuts.register('save', { desc: '保存当前文件', keys: ['ctrl+s'], run: () => Viewer.saveTab(Viewer.openTabs.indexOf(Viewer.activeTab)) });
Shortcuts.register('close-tab', { desc: '关闭当前标签', keys: ['ctrl+w'], run: () => { const t = Viewer.activeTab; if (t) return Viewer.closeTab(Viewer.openTabs.indexOf(t)); } });
Shortcuts.register('next-tab', { desc: '切换到下一个标签', keys: ['ctrl+tab'], run: () => { const n = Viewer.openTabs.length; if (n > 1) { const cur = Viewer.openTabs.indexOf(Viewer.activeTab); Viewer.activate((cur + 1) % n); } } });
// 工具条按钮要能「点」，靠这里注册 + tool-strip.js 的 actions 映射。
// 两边少一处按钮就是死的（剪贴板历史最初只加了 HTML 与 ALL_TOOLS，
// 这两处都漏了，真实点击完全没反应 —— 端到端直接调 showTool 才没暴露）。
for (const [id, name, label] of [['tool-study','study','学习工作台'],['tool-bookshelf','bookshelf','书架'],['tool-remote','remote','远程服务器'],['tool-clipboard','clipboard','剪贴板历史'],['tool-launch','launch','启动面板']]) {
  Shortcuts.register(id,{desc:'工具窗口：'+label,keys:[],palette:true,category:'工作台',run:()=>App.showTool(name)});
}
Shortcuts.register('tool-sessions', { desc: '工具窗口：会话', keys: [], palette: true, category: '工作台', aliases: ['sessions', '会话导航'], run: () => App.showTool('sessions') });
Shortcuts.register('tool-project', { desc: '工具窗口：项目', keys: ['ctrl+1'], run: () => App.showTool('project') });
Shortcuts.register('tool-outline', { desc: '工具窗口：大纲', keys: ['ctrl+2'], run: () => App.showTool('outline') });
Shortcuts.register('git-log', { desc: 'Git 日志窗口', keys: ['alt+9', 'ctrl+5'], run: () => App.showTool('log') });
Shortcuts.register('hide-log', { desc: '关闭 Git 日志窗口', keys: ['shift+escape'], run: () => { if (window.GitLog && GitLog.isOpen()) { if (App.getTool() === 'log') App.switchTool('log'); else GitLog.hide(); } } });
Shortcuts.register('tool-browser', { desc: '工具窗口：内置浏览器', keys: ['ctrl+6'], run: () => App.showTool('browser') });
Shortcuts.register('tool-db', { desc: '工具窗口：数据库（侧栏连接/表 + 右侧数据/SQL）', keys: ['ctrl+7'], run: () => App.showTool('db') });
Shortcuts.register('tool-ai', { desc: '工具窗口：AI 助手（展开 / 收起右侧对话）', keys: ['alt+1', 'ctrl+8'], panelToggle: true, run: () => App.toggleAi() });
// 兼容快捷方式：同样用于展开 / 收起 AI 助手面板
Shortcuts.register('ai-toggle', { desc: '收起 / 展开 AI 助手面板', keys: ['ctrl+shift+a'], panelToggle: true, run: () => App.toggleAi() });
Shortcuts.register('tool-tasks', { desc: '工具窗口：任务（清单 + DAG 依赖图，按项目隔离）', keys: ['ctrl+9'], run: () => App.showTool('tasks') });
// Ctrl+Enter：任务工具打开时快捷创建（侧栏输入框聚焦/图中央原地输入；焦点在输入框时让位）
Shortcuts.register('task-quick-new', { desc: '快捷创建任务（任务工具打开时）', keys: ['ctrl+enter'], run: () => {
  if (!window.Tasks || !window.App || App.getTool() !== 'tasks') return;
  if (window.Modal && Modal.stack && Modal.stack.length) return; // 弹窗自管 Ctrl+Enter
  const ae = document.activeElement;
  const editable = ae && (/^(TEXTAREA|INPUT|SELECT)$/.test(ae.tagName) || ae.isContentEditable);
  if (editable) {
    if (ae.id === 'tasks-new-input') { // 焦点在任务输入框：直接提交
      const v = ae.value.trim();
      if (v) { Tasks.add(v); ae.value = ''; }
    }
    return; // 其他输入框（提交信息/SQL/AI 对话等）不劫持
  }
  Tasks.quickNew();
} });
// 统一撤销 / 重做（5.2）：覆盖改名/状态/优先级/依赖/移动/删除等全部写操作；焦点在输入框时让位给原生编辑
// ★ ctrl+z 不再注册两个动作（后注册的 keyMap 覆盖先注册的，「依赖图里 Ctrl+Z 无效」根因）——
//   task-undo 并入 undo-file 按激活工具分流（同下方 Ctrl+C 的分流模式）
Shortcuts.register('task-redo', { desc: '任务：重做', keys: ['ctrl+shift+z', 'ctrl+y'], run: () => {
  if (!window.Tasks || !Tasks.canRedo) return;
  Tasks.redo();
} });
Shortcuts.register('refresh', { desc: '刷新项目', keys: ['ctrl+r'], run: () => App.refreshAll() });
Shortcuts.register('theme', { desc: '切换主题（深色族 → 浅色族依次循环）', keys: ['ctrl+shift+t'], run: () => { Theme.toggle(); } });
Shortcuts.register('settings', { desc: '打开设置', keys: ['ctrl+alt+s'], run: () => Settings.open() });
Shortcuts.register('help', { desc: '帮助与快捷键速查', keys: ['f1'], run: () => Help.open() });
Shortcuts.register('find', { desc: '编辑器查找', keys: ['ctrl+f'], run: () => Viewer.openFind(false) });
Shortcuts.register('md-mode', { desc: 'Markdown 实时预览 / 源码切换', keys: ['ctrl+e'], category: 'Markdown', run: () => Viewer.toggleMdMode() });
Shortcuts.register('font-inc', { desc: '字号增大（文档编辑区）', keys: ['ctrl+shift++', 'ctrl+shift+='], run: () => Viewer.zoomFont(1) });
Shortcuts.register('font-dec', { desc: '字号减小（文档编辑区）', keys: ['ctrl+shift+_', 'ctrl+shift+-'], run: () => Viewer.zoomFont(-1) });
// 整窗缩放（原 Chromium 菜单加速键已在主进程移除，由此接管）。编辑器内不触发：
// CM6 的 Ctrl+± 是代码折叠（事件已被其消费，defaultPrevented）；焦点在输入框时也让位。
const zoomOK = () => {
  const ae = document.activeElement;
  return !(ae && (/^(TEXTAREA|INPUT)$/.test(ae.tagName) || ae.isContentEditable));
};
Shortcuts.register('win-zoom-in', { desc: '整窗放大（编辑器内为展开折叠块）', keys: ['ctrl+='], run: () => { if (zoomOK() && window.myIDE && myIDE.win && myIDE.win.zoom) myIDE.win.zoom(1); } });
Shortcuts.register('win-zoom-out', { desc: '整窗缩小（编辑器内为折叠代码块）', keys: ['ctrl+-'], run: () => { if (zoomOK() && window.myIDE && myIDE.win && myIDE.win.zoom) myIDE.win.zoom(-1); } });
Shortcuts.register('win-zoom-reset', { desc: '整窗缩放重置', keys: ['ctrl+0'], run: () => { if (window.myIDE && myIDE.win && myIDE.win.zoom) myIDE.win.zoom(0); } });
Shortcuts.register('hunk-next', { desc: '下一个 diff hunk', keys: ['alt+arrowdown'], run: () => { const b = document.querySelector('.df-nav .vt-btn[title="下一个 hunk"]'); if (b) b.click(); } });
Shortcuts.register('hunk-prev', { desc: '上一个 diff hunk', keys: ['alt+arrowup'], run: () => { const b = document.querySelector('.df-nav .vt-btn[title="上一个 hunk"]'); if (b) b.click(); } });
Shortcuts.register('replace', { desc: '编辑器替换', keys: ['ctrl+h'], run: () => Viewer.openFind(true) });
// Ctrl+C 按激活工具分流：任务工具 → 复制选中任务描述（多选逐行标题）；否则 → 复制文件树选中项
Shortcuts.register('copy-files', { desc: '复制选中（任务工具激活时复制任务描述，否则复制选中的文件）', keys: ['ctrl+c'], run: () => {
  if (window.Tasks && window.App && App.getTool() === 'tasks') return Tasks.copySelection();
  return Tree.copySelected();
} });
Shortcuts.register('cut-files', { desc: '剪切选中的文件（粘贴时移动）', keys: ['ctrl+x'], run: () => Tree.cutSelected() });
Shortcuts.register('paste-files', { desc: '粘贴文件到目标位置', keys: ['ctrl+v'], run: () => Tree.pasteTo(Tree.getPasteTarget()) });
Shortcuts.register('undo-file', { desc: '撤销（任务工具激活时撤销任务修改，否则撤销文件操作）', keys: ['ctrl+z'], run: () => {
  // 任务工具激活且有可撤销历史 → 撤任务修改（依赖图里的优先级/状态/位置/删除等）
  if (window.Tasks && window.App && App.getTool() === 'tasks' && Tasks.canUndo) {
    Tasks.undo();
    return;
  }
  return Tree.undo();
} });
// Shift+F6 = 重命名（PyCharm 同款）；Ctrl+Shift+F6 保留为旧键位兼容。
Shortcuts.register('rename-file', { desc: '重命名（目录树选中项 / 当前文件）', keys: ['shift+f6', 'ctrl+shift+f6'], palette: true, category: '文件', aliases: ['rename', '重命名'], run: () => Tree.renameSelected() });

for (const [id, kind, key, desc] of [['md-task', 'task', 'ctrl+l', '创建待办项 / 切换勾选状态'], ['md-table', 'table', 'ctrl+t', '创建表格']]) {
  Shortcuts.register(id, { desc, keys: [key], category: 'Markdown', scope: 'Markdown 编辑区', palette: true,
    requiresDocument: true, requiresText: true, bindingGuard: combo => /^(?:ctrl\+|alt\+)|^f(?:[1-9]|1[0-2])$/.test(combo),
    isEnabled: ctx => Viewer.markdownInsertState(ctx), run: ctx => Viewer.insertMarkdown(kind, ctx) });
}
for (const [id, direction, combo, desc] of [['md-line-up', -1, 'ctrl+shift+arrowup', '整行上移'], ['md-line-down', 1, 'ctrl+shift+arrowdown', '整行下移']]) {
  Shortcuts.register(id, { desc, keys: [combo], category: 'Markdown', scope: 'Markdown 编辑区', palette: true,
    aliases: ['move line', '移动行'], requiresDocument: true, requiresText: true,
    bindingGuard: combo => /^(?:ctrl\+|alt\+)|^f(?:[1-9]|1[0-2])$/.test(combo),
    isEnabled: ctx => Viewer.markdownInsertState(ctx), run: ctx => Viewer.moveMarkdownLines(direction, ctx) });
}
Shortcuts.load();

// 首包接可核对的既有动作；复制/粘贴/外部执行等依赖其他选择身份的动作另按各自合同接入。
const paletteActions = {
  'open-folder': { category: '项目', aliases: ['open project', '打开文件夹'] },
  'new-project': { category: '项目', aliases: ['new project', 'create project'] },
  'quick-open': { category: '项目', aliases: ['go to file', '查找文件'], requiresProject: true },
  search: { category: '项目', aliases: ['search', 'find in files', '项目搜索'], requiresProject: true },
  'git-log': { category: '项目', aliases: ['git log', '提交历史'], requiresProject: true },
  save: { category: '文件', aliases: ['save'], requiresDocument: true, requiresText: true },
  'close-tab': { category: '文件', aliases: ['close file'], requiresDocument: true },
  'tree-new-file': { category: '项目', aliases: ['new file', '新建文件'], requiresProject: true },
  'tree-new-folder': { category: '项目', aliases: ['new folder', '新建文件夹'], requiresProject: true },
  'next-tab': { category: '文件', aliases: ['next tab'], requiresDocument: true, isEnabled: () => Viewer.openTabs.length > 1 || '至少打开两个标签' },
  settings: { category: '工作台', aliases: ['settings', 'keymap', '快捷键设置'] },
  theme: { category: '工作台', aliases: ['toggle theme', '深色', '浅色'] },
  help: { category: '工作台', aliases: ['help', '帮助'] },
  'toggle-sidebar': { category: '工作台', aliases: ['sidebar', '侧栏'] },
  'toggle-sidebar-right': { category: '工作台', aliases: ['right sidebar'] },
  'chrome-autohide-top': { category: '工作台', aliases: ['toolbar', 'titlebar', '顶部', '自动收起'] },
  'chrome-autohide-left': { category: '工作台', aliases: ['toolstrip', '左侧', '工具条', '自动收起'] },
  'chrome-autohide-both': { category: '工作台', aliases: ['autohide', 'immersive', '边框', '自动收起'] },
  'tool-project': { category: '工作台', aliases: ['project', '文件树'], requiresProject: true },
  'tool-outline': { category: '工作台', aliases: ['outline', '标题'], requiresDocument: true, requiresText: true },
  'tool-browser': { category: '工作台', aliases: ['browser', '浏览器'] },
  'tool-db': { category: '工作台', aliases: ['database', 'SQL', '数据库'] },
  'tool-tasks': { category: '工作台', aliases: ['tasks', '任务'], requiresProject: true },
  'tool-ai': { category: '工作台', aliases: ['AI', '对话'] },
};
for (const binding of Shortcuts.bindings()) {
  const metadata = paletteActions[binding.id];
  if (!metadata) continue;
  // 元数据通过注册表自身更新，执行函数不另抄一份。
  Shortcuts.describe(binding.id, metadata);
}
Shortcuts.register('theme-settings', { desc: '主题设置', keys: [], palette: true, category: '工作台', aliases: ['theme', '颜色', '主题配置'], run: () => Settings.open('theme') });
Shortcuts.register('search-panel', { desc: '在侧栏搜索内容', keys: [], palette: true, category: '项目', aliases: ['search panel', '常驻搜索'], requiresProject: true, run: () => Search.showDock() });
Shortcuts.register('tree-new-drawio', { desc: '新建 draw.io 图表', keys: [], palette: true, category: '项目', aliases: ['draw.io', 'diagrams.net', '流程图'], requiresProject: true, run: () => Tree.createItemAt('drawio') });
Shortcuts.register('all-tabs', { desc: '全部打开的标签', keys: [], palette: true, category: '文件', aliases: ['open tabs', '标签列表'], requiresDocument: true, run:ctx=>TabPicker.open(ctx.invoker) });
Shortcuts.register('focus-tabs', { desc: '聚焦文件标签', keys: [], palette: true, category: '文件', aliases: ['focus tabs', '标签栏'], requiresDocument: true, run:()=>Viewer.focusTab() });
Shortcuts.register('reopen-closed-file',{desc:'重新打开关闭的文件',keys:[],palette:true,category:'文件',aliases:['reopen closed','误关','重开文件'],requiresProject:true,
  isEnabled:ctx=>ctx.modalDepth?'请先关闭弹窗':ClosedTabs.state().busy?'关闭的文件正在重新打开':ClosedTabs.state().count>0||'没有可重新打开的关闭文件',run:()=>ClosedTabs.reopen()});
for(const [id,pinned,label] of [['pin-tab',true,'固定标签'],['unpin-tab',false,'取消固定标签']])Shortcuts.register(id,{desc:label,keys:[],palette:true,category:'文件',aliases:[pinned?'pin tab':'unpin tab'],requiresDocument:true,allowBackgroundDocument:true,
  isEnabled:ctx=>{if(ctx.modalDepth)return '请先关闭弹窗';const tab=Viewer.openTabs.find(tab=>tab.id===ctx.documentId);return !!tab?.pinned!==pinned|| (pinned?'标签已固定':'标签未固定');},run:ctx=>Viewer.setPinned(Viewer.openTabs.find(tab=>tab.id===ctx.documentId),pinned)});
Shortcuts.register('close-unpinned-tabs',{desc:'关闭未固定标签',keys:[],palette:true,category:'文件',aliases:['close unpinned'],requiresProject:true,isEnabled:ctx=>ctx.modalDepth?'请先关闭弹窗':Viewer.openTabs.some(tab=>!tab.pinned)||'没有未固定的标签',run:()=>Viewer.closeUnpinned()});
Shortcuts.register('keep-tab',{desc:'保留标签',keys:[],palette:true,category:'文件',aliases:['keep tab','保留临时预览'],requiresDocument:true,allowBackgroundDocument:true,isEnabled:ctx=>ctx.modalDepth?'请先关闭弹窗':Viewer.openTabs.find(tab=>tab.id===ctx.documentId)?.retention==='preview'||'标签已经保留',run:ctx=>Viewer.keepTab(Viewer.openTabs.find(tab=>tab.id===ctx.documentId))});
Shortcuts.register('toggle-preview-tabs',{desc:'切换预览标签',keys:[],palette:true,category:'工作台',aliases:['preview tabs','临时浏览'],isEnabled:ctx=>ctx.modalDepth?'请先关闭弹窗':true,run:()=>Viewer.setPreviewEnabled(!Viewer.previewEnabled())});
for(const [id,direction,label,combo] of [['navigation-back','back','返回','alt+arrowleft'],['navigation-forward','forward','前进','alt+arrowright']]){
  Shortcuts.register(id,{desc:label,keys:[combo],palette:true,category:'文件',aliases:[direction,'位置导航'],requiresProject:true,
    isEnabled:ctx=>ctx.modalDepth?'请先关闭弹窗':App.getTool()==='browser'?'请先回到编辑区':NavigationHistory.state().busy?'位置导航正在进行':NavigationHistory.state()[direction]>0||'没有可'+label+'的位置',
    run:ctx=>NavigationHistory.travel(direction,ctx.invoker)});
}
Shortcuts.register('file-history', { desc: '显示文件历史', keys: [], palette: true, category: '文件', aliases: ['file history', 'history', '文件版本'],
  requiresProject: true, requiresDocument: true, allowBackgroundDocument: true,
  isEnabled: ctx => DocumentPaths.contains(ctx.root, ctx.path) || '当前文件不在此项目内', run: ctx => GitLog.showFileHistory(ctx.path) });
Shortcuts.register('pet-toggle', { desc: '桌面玩宠：显示 / 隐藏', keys: [], palette: true, category: '工作台', aliases: ['pet', 'toggle pet', '桌面玩宠', '隐藏玩宠', '显示玩宠'],
  isEnabled: () => !!window.Pet || '桌面玩宠未加载', run: () => window.Pet.toggleOn() });
Shortcuts.register('pet-next-role', { desc: '桌面玩宠：切换形象', keys: [], palette: true, category: '工作台', aliases: ['pet role', 'switch pet', '切换玩宠', '换形象'],
  isEnabled: () => !!window.Pet || '桌面玩宠未加载', run: () => window.Pet.nextRole() });
Shortcuts.register('pet-reset-pos', { desc: '桌面玩宠：重置默认位置', keys: [], palette: true, category: '工作台', aliases: ['pet reset', '复位玩宠', '重置位置'],
  isEnabled: () => !!window.Pet || '桌面玩宠未加载', run: () => window.Pet.resetPosition() });
Shortcuts.register('pet-size-up', { desc: '桌面玩宠：放大尺寸', keys: [], palette: true, category: '工作台', aliases: ['pet larger', 'pet zoom in', '放大玩宠', '调大宠物'],
  isEnabled: () => !!window.Pet || '桌面玩宠未加载', run: () => window.Pet.adjustSize(window.Pet.SIZE_STEP || 8, { showHud: true }) });
Shortcuts.register('pet-size-down', { desc: '桌面玩宠：缩小尺寸', keys: [], palette: true, category: '工作台', aliases: ['pet smaller', 'pet zoom out', '缩小玩宠', '调小宠物'],
  isEnabled: () => !!window.Pet || '桌面玩宠未加载', run: () => window.Pet.adjustSize(-(window.Pet.SIZE_STEP || 8), { showHud: true }) });
Shortcuts.register('pet-size-reset', { desc: '桌面玩宠：恢复默认尺寸 (60px)', keys: [], palette: true, category: '工作台', aliases: ['pet reset size', '重置玩宠大小', '恢复默认大小'],
  isEnabled: () => !!window.Pet || '桌面玩宠未加载', run: () => window.Pet.resetSize({ showHud: true }) });
Shortcuts.register('pet-pomodoro', { desc: '桌面玩宠：开启 / 停止番茄钟 (25 分钟)', keys: [], palette: true, category: '工作台', aliases: ['pomodoro', '番茄钟', '专注计时'],
  isEnabled: () => !!window.Pet || '桌面玩宠未加载', run: () => window.Pet.togglePomodoro() });
Shortcuts.register('pet-peek', { desc: '桌面玩宠：贴边隐藏 / 探出', keys: [], palette: true, category: '工作台', aliases: ['pet peek', '贴边躲起来'],
  isEnabled: () => !!window.Pet || '桌面玩宠未加载', run: () => window.Pet.togglePeek() });
Shortcuts.register('pet-settings', { desc: '桌面玩宠：外观与联动设置', keys: [], palette: true, category: '工作台', aliases: ['pet settings', '玩宠设置'],
  isEnabled: () => !!(window.Pet && window.Settings) || '桌面玩宠设置未加载', run: () => window.Pet.openSettings() });
Shortcuts.register('study-ask-segment', { desc: '学习工作台：携带当前视频片段追问 AI', keys: [], palette: true, category: '工作台', aliases: ['study ask', '问这一段', '学习追问'],
  isEnabled: () => !!window.StudyPanel || '学习工作台未加载', run: () => { App.showTool('study'); window.StudyPanel.askAi('explain'); } });
Shortcuts.register('study-capture-frame', { desc: '学习工作台：截取当前视频帧插入笔记', keys: [], palette: true, category: '工作台', aliases: ['study frame', '视频截帧', '截帧插笔记'],
  isEnabled: () => !!window.StudyPanel || '学习工作台未加载', run: () => { App.showTool('study'); window.StudyPanel.insertFrameIntoNotes(); } });
Shortcuts.register('study-import-video', { desc: '学习工作台：导入本地学习视频', keys: [], palette: true, category: '工作台', aliases: ['study video', '导入视频', '本地视频'],
  isEnabled: () => !!window.StudyPanel || '学习工作台未加载', run: () => { App.showTool('study'); window.StudyPanel.importLocalVideo(); } });
Shortcuts.register('command-palette', { desc: '查找命令', keys: ['ctrl+shift+p'], run: () => CommandPalette.open() });
