// 会话是位置记录：遇到已删文件或旧格式自动静默跳过并按最新状态自愈；
// 恢复在途不写空快照，真遇损坏 JSON 时在后台静默留一份备份，不在状态栏常驻打扰。
const Session = (() => {
  // 会话按项目隔离：每个项目记住自己的标签
  const KEY = (root = App.root) => 'myide-session:' + (root || '');
  const CURRENT_KEY = root => 'myide-session-current:' + root;
  const BACKUP_PREFIX = root => 'myide-session-backup:' + root + ':';
  const reports = new Map();
  let timer = null, sequence = 0, restoring = null;
  const tools = new Set(['project','outline','git','launch','db','browser','log','quick-launch','bookshelf','study']);
  const pathKey = p => DocumentPaths.key(p);
  function validPath(p, root) {
    return !!root && typeof p === 'string' && p.length > 0 && p.length <= 4096 && !/[\0\r\n]/.test(p)
      && /^(?:[a-z]:[\\/]|[\\/])/i.test(p) && !p.split(/[\\/]/).some(x => x === '.' || x === '..')
      && DocumentPaths.contains(root, p);
  }
  const current = run => restoring === run && App.root === run.root && sequence === run.sequence;

  function silentBackupCorrupt(root, raw) {
    if (!root || !raw) return null;
    try {
      const prefix = BACKUP_PREFIX(root);
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith(prefix) && localStorage.getItem(k) === raw) return k;
      }
      const key = prefix + Date.now() + '-' + (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2));
      localStorage.setItem(key, raw);
      return key;
    } catch { return null; }
  }

  function capture(root) {
    const rootPrefix = root;
    const tabs = Viewer.openTabs
      .filter((t) => !t.dirty && validPath(t.path, rootPrefix))
      .map((t) => {
        let line = null;
        try {
          const cmState = Viewer.editorFor?.(t)?.view.state || t === Viewer.activeTab && Viewer.cm?.view?.state || t.cmState;
          if (cmState && cmState.selection) {
            line = cmState.doc.lineAt(cmState.selection.main.head).number;
          }
        } catch {}
        return { p: t.path, s: Number.isFinite(t.scrollTop) && t.scrollTop >= 0 ? t.scrollTop : 0, l: line, ...(t.dir?{dir:true}:{}), ...(t.reader?{reader:true}:{}),...(t.pinned?{f:true}:{}),...(t.retention==='preview'?{preview:true}:{}) };
      });
    const active = Viewer.activeTab;
    return {
      tabs,
      active: active && tabs.some(t => pathKey(t.p) === pathKey(active.path)) ? active.path : null,
      tool: App.getTool(),
      editorLayout: Viewer.paneState?.() ? {...Viewer.paneState(),panes:Viewer.paneState().panes.map(pane=>({path:tabs.some(t=>pathKey(t.p)===pathKey(pane.path))?pane.path:null,tabs:(pane.tabs||[]).filter(p=>tabs.some(t=>pathKey(t.p)===pathKey(p)))}))} : undefined,
      expanded: window.Tree ? Tree.getExpandedPaths().filter(p => validPath(p, root)) : [],
    };
  }

  function publish(root, state, expected) {
    if (!root || App.root !== root) return { ok: false, stale: true };
    if (restoring?.root === root) return { ok: false, protected: true };
    try {
      if (expected !== undefined && localStorage.getItem(KEY(root)) !== expected) {
        return { ok: false, stale: true };
      }
      localStorage.setItem(KEY(root), JSON.stringify(state));
      try { localStorage.removeItem(CURRENT_KEY(root)); } catch {}
      const report = reports.get(root);
      if (report) { report.blocked = false; report.status = 'ready'; }
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  // 保存（viewer.renderTabs 每次标签变化都会调用，400ms 防抖）
  function save() {
    clearTimeout(timer);
    const root = App.root;
    if (!root || restoring?.root === root) return;
    try {
      const state = capture(root), expected = localStorage.getItem(KEY(root));
      timer = setTimeout(() => publish(root, state, expected), 400);
    } catch {}
  }

  // 立即保存（切换项目前调用，防止旧项目会话丢失）
  function saveNow() {
    clearTimeout(timer);
    if (!App.root) return { ok: true };
    if (restoring?.root === App.root) return { ok: false, protected: true };
    try { return publish(App.root, capture(App.root), localStorage.getItem(KEY())); }
    catch (error) { return { ok: false, error: error.message }; }
  }

  async function restore() {
    clearTimeout(timer);
    document.getElementById('session-recovery-status')?.remove();
    const run = { root: App.root, sequence: ++sequence };
    const report = { raw: null, entries: [], errors: [], blocked: false, status: 'restoring', backups: [] };
    restoring = run; reports.set(run.root, report);
    const fail = (part, error) => report.errors.push({ part, error: String(error?.message || error) });
    try { await restoreInto(run, report, fail); } catch (error) {
      fail('读取会话', error);
      const backupKey = silentBackupCorrupt(run.root, report.raw);
      if (backupKey) { report.backups.push(backupKey); report.backupKey = backupKey; }
    } finally {
      if (current(run)) {
        report.blocked = false;
        report.status = report.status === 'empty' ? 'empty' : 'ready';
        restoring = null;
      } else {
        report.status = 'stale';
        if (restoring === run) restoring = null;
      }
    }
    return JSON.parse(JSON.stringify({ root: run.root, entries: report.entries, errors: report.errors, blocked: report.blocked, status: report.status }));
  }

  async function restoreInto(run, report, fail) {
    const root = run.root;
    report.raw = localStorage.getItem(KEY(root));
    report.currentRaw = localStorage.getItem(CURRENT_KEY(root));
    if (!report.raw && !report.currentRaw) { report.status = 'empty'; return; }
    let source = report.raw;
    if (report.currentRaw) {
      try {
        const saved = JSON.parse(report.currentRaw);
        if (saved && saved.base === report.raw && saved.state && typeof saved.state === 'object' && !Array.isArray(saved.state)) {
          source = JSON.stringify(saved.state);
        }
      } catch {
        try { localStorage.removeItem(CURRENT_KEY(root)); } catch {}
      }
    }
    const state = JSON.parse(source);
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw Error('会话格式无效');
    const list = state.tabs === undefined ? [] : state.tabs, seen = new Set();
    if (!Array.isArray(list)) fail('标签列表', '标签列表格式无效');
    const add = (it, part) => {
      if (!current(run)) return;
      const item = typeof it === 'string' ? { p: it } : it;
      if (!item || !validPath(item.p, root) || pathKey(item.p) === pathKey(root)) { fail(part, '文件路径无效或不属于当前项目'); return; }
      if (seen.has(pathKey(item.p))) return; seen.add(pathKey(item.p));
      let scroll = item.s ?? 0, line = item.l ?? null;
      if (!Number.isFinite(scroll) || scroll < 0) { fail(part, '滚动位置无效，按默认位置恢复'); scroll = 0; }
      if (line !== null && (!Number.isSafeInteger(line) || line < 1)) { fail(part, '行号无效，按默认位置恢复'); line = null; }
      const entry = { path: item.p, status: 'pending' }; report.entries.push(entry);
      try {
        const existing = Viewer.openTabs.find(t => pathKey(t.path) === pathKey(item.p));
        if (existing?.dirty) { entry.status = 'loaded'; entry.error = '保留当前未保存正文与位置'; return; }
        Viewer.addLazyTab(item.p, { scrollTop: scroll, line, pinned: item.f === true, preview: item.preview === true, reader: item.reader === true, dir: item.dir === true });
        const tab = Viewer.openTabs.find(t => pathKey(t.path) === pathKey(item.p));
        if (!tab) throw Error('标签正被关闭或迁移，可稍后重试');
        updateEntry(entry, tab);
      } catch (error) { entry.status = 'failed'; entry.error = error.message; }
    };
    if (Array.isArray(list)) Viewer.batchTabs(() => list.forEach((it, i) => add(it, '标签 ' + (i + 1))));
    if (!current(run)) return;
    let target = null;
    if (state.active != null) {
      if (validPath(state.active, root) && pathKey(state.active) !== pathKey(root)) {
        if (!seen.has(pathKey(state.active))) add(state.active, '活动标签');
        target = Viewer.openTabs.find(t => pathKey(t.path) === pathKey(state.active));
      } else fail('活动标签', '活动文件路径无效或不属于当前项目');
    } else if (report.entries.length) target = Viewer.openTabs.find(t => pathKey(t.path) === pathKey(report.entries[0].path));
    if (target) {
      try { Viewer.activate(Viewer.openTabs.indexOf(target), { history: false }); if (target.loadPromise) await target.loadPromise; }
      catch (error) { fail('活动标签', error); }
      if (!current(run) || localStorage.getItem(KEY(root)) !== report.raw || localStorage.getItem(CURRENT_KEY(root)) !== report.currentRaw) {
        if (current(run)) fail('记录版本', '恢复期间记录已变化');
        return;
      }
      const entry = report.entries.find(e => pathKey(e.path) === pathKey(target.path));
      if (entry) updateEntry(entry, target);
      if (Viewer.activeTab === target && !target.dirty && !target.error && target.restoreLine) { Viewer.revealLine(target.restoreLine); delete target.restoreLine; }
    }
    if (!current(run)) return;
    if (state.editorLayout?.orientation && Viewer.restorePanes) {
      try { await Viewer.restorePanes(state.editorLayout); } catch (error) { fail('编辑分屏', error); }
    }
    if (state.expanded !== undefined) {
      if (!Array.isArray(state.expanded)) fail('目录展开', '目录展开记录格式无效');
      else {
        const expanded = state.expanded.filter(p => validPath(p, root));
        if (expanded.length !== state.expanded.length) fail('目录展开', '已跳过无效或其他项目的目录');
        try { if (window.Tree) Tree.setExpandedPaths(expanded); } catch (error) { fail('目录展开', error); }
      }
    }
    if (target && Viewer.activeTab === target) window.Tree?.select?.(target.path, 'file');
    if (state.tool != null) { if (!tools.has(state.tool)) fail('工具窗口', '工具名称无效'); else try { App.setTool(state.tool); } catch (error) { fail('工具窗口', error); } }
  }

  function updateEntry(entry, tab) {
    entry.status = tab?.error || tab?.mode === 'error' ? 'failed' : tab?.lazy || tab?.mode == null ? 'pending' : 'loaded';
    if (entry.status === 'failed') entry.error = tab?.error || '文件无法读取';
  }

  function getRestoreReport(root = App.root) {
    const report = reports.get(root);
    return report ? JSON.parse(JSON.stringify({ root, entries: report.entries, errors: report.errors, blocked: report.blocked, status: report.status })) : null;
  }

  function showRestoreReport() { /* 状态栏常驻恢复弹窗入口已取消，改为静默自愈 */ }

  function pathsMoved(from, to) {
    // 未激活项目也有已存标签，不能只更新当前 Session 后等下一次打开旧路径失败。
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith('myide-session:')) continue;
      try {
        const state = JSON.parse(localStorage.getItem(key));
        if (!state || typeof state !== 'object') continue;
        if (Array.isArray(state.tabs)) state.tabs = state.tabs.map(t => typeof t === 'string' ? DocumentPaths.map(t, from, to) : { ...t, p: DocumentPaths.map(t.p, from, to) });
        if (state.active) state.active = DocumentPaths.map(state.active, from, to);
        if (Array.isArray(state.expanded)) state.expanded = state.expanded.map(p => DocumentPaths.map(p, from, to));
        if (state.editorLayout?.panes) state.editorLayout.panes = state.editorLayout.panes.map(pane => ({ ...pane, path: pane.path ? DocumentPaths.map(pane.path, from, to) : null, tabs: (pane.tabs || []).map(p => DocumentPaths.map(p, from, to)) }));
        localStorage.setItem(key, JSON.stringify(state));
      } catch {}
    }
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith('myide-session-current:')) continue;
      try {
        const saved = JSON.parse(localStorage.getItem(key)), state = saved?.state;
        if (!state) continue;
        if (Array.isArray(state.tabs)) state.tabs = state.tabs.map(t => typeof t === 'string' ? DocumentPaths.map(t, from, to) : { ...t, p: DocumentPaths.map(t.p, from, to) });
        if (state.active) state.active = DocumentPaths.map(state.active, from, to);
        if (Array.isArray(state.expanded)) state.expanded = state.expanded.map(p => DocumentPaths.map(p, from, to));
        localStorage.setItem(key, JSON.stringify(saved));
      } catch {}
    }
    save();
  }

  return { save, saveNow, restore, pathsMoved, getRestoreReport, showRestoreReport };
})();
window.Session = Session;
