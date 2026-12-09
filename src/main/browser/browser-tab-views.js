// 一个标签持有一个网页实例；隐藏只摘视图，关闭才释放实例和页面脚本。
function createService({ createView, getWindow }) {
  const views = new Map(); let activeId = null;
  const isWcAlive = wc => {
    try { return !!(wc && (typeof wc.isDestroyed !== 'function' || !wc.isDestroyed())); } catch { return false; }
  };
  const isViewAlive = view => !!(view && isWcAlive(view.webContents));
  const safeContentView = () => {
    try {
      const win = getWindow?.();
      if (!win || win.isDestroyed?.()) return null;
      return win.contentView || null;
    } catch {
      return null;
    }
  };
  const detach = (view, contentView) => {
    if (!view) return;
    try {
      const target = contentView || safeContentView();
      if (!target) return;
      if (Array.isArray(target.children) && !target.children.includes(view)) return;
      target.removeChildView(view);
    } catch {}
  };
  const detachAll = contentView => {
    try {
      const target = contentView || safeContentView();
      if (!target) return;
      for (const view of views.values()) detach(view, target);
    } catch {}
  };
  const get = id => {
    const view = views.get(id);
    if (!view) return null;
    if (!isViewAlive(view)) {
      detach(view);
      views.delete(id);
      if (activeId === id) activeId = null;
      return null;
    }
    return view;
  };
  const ensure = (id = activeId || 'legacy') => {
    if (typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id)) throw Error('无效的浏览器标签');
    const existing = views.get(id);
    if (existing && !isViewAlive(existing)) {
      detach(existing);
      views.delete(id);
    }
    if (!views.has(id)) views.set(id, createView(id));
    return views.get(id);
  };
  return {
    ensure,
    get,
    detachAll,
    owns: view => { for (const v of views.values()) if (v === view) return true; return false; },
    list: () => {
      const alive = [];
      for (const [id, v] of [...views.entries()]) {
        if (isViewAlive(v)) alive.push(v);
        else { detach(v); views.delete(id); if (activeId === id) activeId = null; }
      }
      return alive;
    },
    get active() { return activeId ? get(activeId) : null; }, get activeId() { return activeId; },
    select(id) { const cur = this.active; if (cur && activeId !== id) detach(cur); activeId = id; return this.active; },
    activate(id) { const cur = this.active; const next = ensure(id); if (cur && cur !== next) detach(cur); activeId = id; return next; },
    remove(id) {
      const view = views.get(id);
      if (!view) return false;
      detach(view);
      views.delete(id);
      if (activeId === id) activeId = null;
      return true;
    },
    close(ids) {
      for (const id of ids) {
        const view = views.get(id);
        if (!view) continue;
        detach(view);
        views.delete(id);
        if (activeId === id) activeId = null;
        try {
          if (isWcAlive(view.webContents)) view.webContents.close();
        } catch {}
      }
    },
    dispose() { this.close([...views.keys()]); },
  };
}
module.exports = { createService };
