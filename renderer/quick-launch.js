const QuickLaunch = (() => {
  const api = () => window.myIDE?.quickLaunch;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const q = id => document.getElementById(id);
  const copy = value => JSON.parse(JSON.stringify(value));
  const uid = () => 'q' + crypto.randomUUID().replace(/-/g, '');
  const typeNames = { app: '应用 / 快捷方式', file: '文件', folder: '文件夹', web: '网页' };
  const supportsOptions = (type, target) => type === 'app' && /\.(exe|com)$/i.test(target);
  const describe = e => e.target + (e.args?.length ? '\n参数：' + e.args.map(arg => JSON.stringify(arg)).join(' · ') : '') + (e.cwd ? '\n工作目录：' + e.cwd : '');
  const paths = { app: '<rect x="2" y="2" width="12" height="12" rx="2"/><path d="M2 6h12M6 6v8"/>',
    file: '<path d="M4 2h5l3 3v9H4zM9 2v3h3M6 8h4M6 11h4"/>',
    folder: '<path d="M2 4h4l2 2h6v7H2z"/>', web: '<circle cx="8" cy="8" r="6"/><ellipse cx="8" cy="8" rx="2.5" ry="6"/><path d="M2 8h12"/>' };
  const svg = type => '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">' + paths[type] + '</svg>';
  const WEB_TONES = ['accent', 'green', 'yellow', 'purple', 'cyan'];
  function webBadge(e) {
    let label = '';
    const trimmed = String(e.name || '').trim();
    const ascii = trimmed.match(/[A-Za-z0-9]/);
    if (trimmed) label = ascii && /^[A-Za-z0-9]/.test(trimmed) ? ascii[0].toUpperCase() : [...trimmed][0];
    else {
      try { label = new URL(e.target).hostname.replace(/^www\./, '')[0]?.toUpperCase() || 'W'; } catch { label = 'W'; }
    }
    let hash = 0;
    for (const ch of String(e.target || e.name || '')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    const tone = WEB_TONES[hash % WEB_TONES.length];
    return '<span class="ql-web-badge ql-tone-' + tone + '" aria-hidden="true">' + esc(label) + '</span>';
  }
  function shortSubtitle(e) {
    if (e.type === 'web') {
      try {
        const u = new URL(e.target);
        const p = u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '');
        return u.host.replace(/^www\./, '') + p;
      } catch { return e.target; }
    }
    const clean = String(e.target || '').replace(/[\\/]+$/, '');
    const parts = clean.split(/[\\/]/).filter(Boolean);
    if (e.type === 'folder') return parts.slice(-2).join('\\') || clean;
    const base = parts.at(-1) || clean;
    return e.args?.length ? base + ' ' + e.args.join(' ') : base;
  }
  let config = null, version = null, loading = false, saving = false, managing = false, generation = 0;
  let loadError = '', query = '', activeGroup = '', composing = false, dragId = null, inited = false, dialog = null, confirming = false;
  let kbIdx = -1, iconLoading = false, iconRefresh = false;
  const opening = new Set(), iconCache = new Map();
  const actionPrefix = 'quick-launch-entry-';
  const bindingGuard = combo => /^(ctrl|alt)\+/.test(combo) || /^f([1-9]|1[0-2])$/.test(combo);
  const blockedByModal = ctx => {
    const stack = window.Modal?.stack || [];
    return document.querySelector('dialog[open]') || stack.length && !(ctx?.source === 'palette' && !ctx.modalDepth && stack.length === 1 && stack[0].id === 'command-box');
  };
  function canLaunch(id, ctx) {
    if (dialog || blockedByModal(ctx)) return '请先关闭弹窗';
    if (loading || saving || confirming) return '快速启动正在读取或保存';
    if (loadError || !config) return '请先打开快速启动并重新加载配置';
    return !opening.has(id) || '入口正在打开';
  }
  function syncActions() {
    window.Shortcuts?.syncActions(actionPrefix, (config?.entries || []).map(e => ({
      id: actionPrefix + e.id, desc: '快速启动：' + e.name, category: '快速启动', keys: [], palette: true,
      scope: (config.groups.find(g => g.id === e.groupId)?.name || '') + ' · ' + typeNames[e.type] + ' · ' + describe(e).replace(/\n/g, ' · '),
      aliases: [e.target, ...(e.args || []), e.cwd || '', config.groups.find(g => g.id === e.groupId)?.name || ''],
      bindingGuard, isEnabled: ctx => canLaunch(e.id, ctx), run: ctx => open(e.id, ctx),
    })));
  }
  function message(text, error = false) {
    const state = q('ql-status');
    state.textContent = error ? '' : text;
    if (error) MI.toast(text, 'err');
  }
  function focus(key) {
    const target = [...q('quick-launch-main').querySelectorAll('[data-focus]')].find(el => el.dataset.focus === key);
    // 删除搜索结果后，原来的相邻入口可能被过滤；给键盘一个仍可到达的落点。
    (target || (q('ql-add').disabled ? q('ql-reload') : q('ql-add')))?.focus();
  }
  function filtered() {
    const needle = query.toLocaleLowerCase();
    return (config?.entries || []).filter(e => {
      if (!needle && activeGroup && e.groupId !== activeGroup) return false;
      return !needle || (e.name + '\n' + describe(e)).toLocaleLowerCase().includes(needle);
    });
  }
  function orderedVisible() {
    const list = filtered();
    if (!config) return list;
    const out = [];
    for (const g of config.groups) {
      if (!query && activeGroup && g.id !== activeGroup) continue;
      for (const e of list) if (e.groupId === g.id) out.push(e);
    }
    return out;
  }
  function syncKbHighlight(scrollIntoView = false) {
    const cards = [...(q('ql-groups')?.querySelectorAll('.ql-card') || [])];
    cards.forEach((c, idx) => c.classList.toggle('ql-kb-sel', idx === kbIdx));
    if (scrollIntoView && kbIdx >= 0 && cards[kbIdx]) cards[kbIdx].scrollIntoView?.({ block: 'nearest' });
  }
  function openInInternalBrowser(entry) {
    if (!entry || entry.type !== 'web') return;
    window.App?.showTool?.('browser');
    window.BrowserPanel?.newTab?.(entry.target, entry.name);
  }
  function openEntryMenu(id, x, y) {
    const e = config?.entries.find(item => item.id === id);
    const menu = document.getElementById('ctx-menu');
    if (!e || !menu) return;
    window.App?.resetCtxMenu?.();
    const closeMenu = () => {
      menu.classList.add('hidden');
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('keydown', onEsc, true);
    };
    const onOutside = ev => { if (!menu.contains(ev.target)) closeMenu(); };
    const onEsc = ev => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeMenu(); } };
    const addItem = (label, fn, opts = {}) => {
      const btn = document.createElement('div');
      btn.className = 'ctx-item' + (opts.danger ? ' danger' : '');
      btn.textContent = label;
      btn.onclick = () => { closeMenu(); fn(); };
      menu.appendChild(btn);
    };
    const addSep = () => {
      const sep = document.createElement('div');
      sep.className = 'ctx-sep';
      menu.appendChild(sep);
    };
    addItem(e.type === 'web' ? '🌐 在系统浏览器中打开' : '▶ 打开 / 启动', () => open(e.id));
    if (e.type === 'web' && window.BrowserPanel?.newTab) {
      addItem('🧭 在内置浏览器中打开', () => openInInternalBrowser(e));
    }
    if (e.type !== 'web' && api()?.reveal) {
      addItem('📂 打开所在文件夹', async () => {
        const r = await api().reveal(e.target);
        if (!r?.ok) message(r?.error || '无法打开所在目录', true);
      });
    }
    addItem(e.type === 'web' ? '📋 复制网址' : '📋 复制目标路径', async () => {
      try {
        if (!window.MI?.copyText) throw Error('剪贴板不可用');
        if (await window.MI.copyText(e.target) !== true) throw Error('剪贴板未确认成功');
        message('已复制：' + e.target);
      } catch { message('复制失败', true); }
    });
    addItem('⌨️ 设置快捷键', () => {
      if (!dialog && !saving && !confirming) window.Settings?.open('keys', e.name);
    });
    addSep();
    addItem('✏️ 编辑入口', () => edit(e.id));
    addItem('🗑 删除入口', () => remove(e.id), { danger: true });
    menu.classList.remove('hidden');
    const mw = menu.offsetWidth || 180, mh = menu.offsetHeight || 220;
    menu.style.left = Math.max(6, Math.min(x, window.innerWidth - mw - 8)) + 'px';
    menu.style.top = Math.max(6, Math.min(y, window.innerHeight - mh - 8)) + 'px';
    setTimeout(() => {
      if (!menu.classList.contains('hidden')) {
        document.addEventListener('pointerdown', onOutside, true);
        document.addEventListener('keydown', onEsc, true);
      }
    }, 0);
  }
  function renderFilterBar() {
    const bar = q('ql-filter-bar');
    if (!bar) return;
    if (!config || config.groups.length <= 1 || query) {
      bar.hidden = true;
      bar.replaceChildren();
      return;
    }
    if (activeGroup && !config.groups.some(g => g.id === activeGroup)) activeGroup = '';
    bar.hidden = false;
    const total = config.entries.length;
    bar.innerHTML = '<button type="button" class="ql-filter-pill' + (!activeGroup ? ' active' : '') + '" data-group-filter=""><span>全部</span><span class="ql-filter-n">' + total + '</span></button>'
      + config.groups.map(g => {
        const count = config.entries.filter(e => e.groupId === g.id).length;
        return '<button type="button" class="ql-filter-pill' + (activeGroup === g.id ? ' active' : '') + '" data-group-filter="' + esc(g.id) + '"><span>' + esc(g.name) + '</span><span class="ql-filter-n">' + count + '</span></button>';
      }).join('');
  }
  function render() {
    const root = q('quick-launch-main');
    if (!root) return;
    const focused = root.contains(document.activeElement) ? document.activeElement.dataset.focus : '';
    q('ql-add').disabled = loading || saving || confirming || !config || !!loadError;
    q('ql-group-add').disabled = q('ql-add').disabled;
    q('ql-manage').disabled = q('ql-add').disabled;
    q('ql-import').disabled = q('ql-add').disabled;
    q('ql-export').disabled = q('ql-add').disabled;
    q('ql-keys').disabled = saving || confirming;
    q('ql-reload').disabled = loading || saving || confirming;
    q('ql-manage').textContent = managing ? '完成管理' : '管理';
    q('ql-manage').setAttribute('aria-pressed', String(managing));
    q('ql-count').textContent = config ? config.entries.length + ' 个入口' : '';
    q('ql-search').disabled = loading || !config;
    if (q('ql-search-clear')) q('ql-search-clear').hidden = !query;
    root.classList.toggle('is-managing', managing);
    const visible = orderedVisible();
    if (kbIdx >= visible.length) kbIdx = visible.length - 1;
    const keys = new Map((window.Shortcuts?.bindings() || []).map(b => [b.id, b.effectiveCombos]));
    const panelKeys = keys.get('tool-quick-launch') || [];
    if (q('tool-quick-launch')) q('tool-quick-launch').title = '快速启动：应用、文件夹与网页' + (panelKeys.length ? '（' + panelKeys.join(' / ') + '）' : '（未设置快捷键）');
    q('ql-results').textContent = query ? visible.length + ' 个匹配；清空搜索后可排序' : managing ? '管理模式：拖动卡片或使用前移 / 后移整理；删除只移除入口配置' : '';
    renderFilterBar();
    const disabled = loading || saving || confirming || !!loadError;
    q('ql-groups').setAttribute('aria-busy', String(loading || saving));
    q('ql-groups').innerHTML = config ? config.groups.map((g, gi) => {
      if (!query && activeGroup && g.id !== activeGroup) return '';
      const items = visible.filter(e => e.groupId === g.id);
      if (query && !items.length) return '';
      return '<section class="ql-group' + (items.length ? '' : ' is-empty') + '" data-group="' + esc(g.id) + '"><div class="ql-group-head"><h2>' + esc(g.name) + '</h2><span>' + items.length + '</span>'
        + '<button type="button" class="ql-group-add" data-action="add" data-id="' + esc(g.id) + '" aria-label="' + esc('添加入口到分组：' + g.name) + '"' + (disabled ? ' disabled' : '') + '><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg><span>添加入口</span></button>'
        + (managing ? '<div class="ql-group-actions">' + button('group-rename', g.id, '改名', disabled)
          + button('group-up', g.id, '前移', disabled || !!query || gi === 0) + button('group-down', g.id, '后移', disabled || !!query || gi === config.groups.length - 1)
          + button('group-delete', g.id, '删除分组', disabled, '至少保留一个分组；非空分组请先迁移入口') + '</div>' : '')
        + '</div><div class="ql-cards">' + items.map(e => {
          const peers = config.entries.filter(x => x.groupId === e.groupId), index = peers.findIndex(x => x.id === e.id);
          const keyText = (keys.get(actionPrefix + e.id) || []).join(' / ');
          const iconHtml = e.type === 'web' ? webBadge(e) : svg(e.type);
          return '<article class="ql-card" data-entry="' + esc(e.id) + '" draggable="' + (managing && !query && !disabled) + '">'
            + (managing ? '<span class="ql-grip" title="' + (query ? '清空搜索后可拖动排序' : '拖动卡片到其他卡片前或分组末尾') + '"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 4h1M10 4h1M5 8h1M10 8h1M5 12h1M10 12h1"/></svg></span>'
              : '<button type="button" class="ql-card-menu" data-action="menu" data-id="' + esc(e.id) + '" tabindex="-1" title="更多操作（右键卡片同样可用）" aria-label="' + esc('更多操作：' + e.name) + '"' + (disabled ? ' disabled' : '') + '><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle class="fill" cx="3.5" cy="8" r="1.1"/><circle class="fill" cx="8" cy="8" r="1.1"/><circle class="fill" cx="12.5" cy="8" r="1.1"/></svg></button>')
            + '<button class="ql-open" data-action="open" data-id="' + esc(e.id) + '" data-focus="open:' + esc(e.id) + '" aria-label="' + esc('打开：' + e.name + ' · ' + typeNames[e.type]) + '" aria-disabled="' + String(opening.has(e.id) || disabled) + '" title="' + esc(e.name + '\n' + describe(e) + '\n快捷键：' + (keyText || '未绑定')) + '"' + (disabled ? ' disabled' : '') + '>'
            + '<span class="ql-icon" data-icon="' + esc(e.id) + '">' + iconHtml + '</span><span class="ql-name">' + esc(e.name) + '</span><span class="ql-type">' + esc(opening.has(e.id) ? '正在打开…' : shortSubtitle(e)) + '</span>' + (keyText ? '<span class="ql-key">' + esc(keyText) + '</span>' : '') + '</button>'
            + (managing ? '<div class="ql-card-actions">' + button('edit', e.id, '编辑', disabled) + button('delete', e.id, '删除', disabled)
              + button('up', e.id, '前移', disabled || !!query || index === 0) + button('down', e.id, '后移', disabled || !!query || index === peers.length - 1) + '</div>' : '') + '</article>';
        }).join('') + (items.length ? '' : '<div class="ql-empty">' + svg('folder') + '<strong>还没有入口</strong><span>把常用应用、文件夹或网页放在这里，也可直接拖入文件</span></div>') + '</div></section>';
    }).join('') : '<p class="ql-empty">' + (loading ? '正在加载快速启动…' : '配置不可用，请重新加载。') + '</p>';
    if (config && query && !visible.length) q('ql-groups').innerHTML = '<div class="ql-empty"><p>没有匹配入口</p><button data-action="clear">清空搜索</button></div>';
    syncKbHighlight(false);
    if (focused) focus(focused);
    loadIcons();
  }
  function button(action, id, label, disabled, title = '') {
    const item = (action.startsWith('group-') ? config.groups : config.entries).find(item => item.id === id);
    return '<button data-action="' + action + '" data-id="' + esc(id) + '" data-focus="' + action + ':' + esc(id) + '" aria-label="' + esc(label + (item ? '：' + item.name : '')) + '"' + (disabled ? ' disabled' : '') + (title ? ' title="' + esc(title) + '"' : '') + '>' + label + '</button>';
  }
  async function loadIcons() {
    if (!api()?.icon || !config) return;
    if (iconLoading) { iconRefresh = true; return; }
    iconLoading = true; iconRefresh = false;
    const epoch = generation;
    const entries = filtered().filter(e => e.type !== 'web');
    // 系统图标采集有成本；限制四个在途请求，缓存最多128项，不随每次键入重新排队。
    let cursor = 0;
    const worker = async () => {
      while (cursor < entries.length && epoch === generation) {
        const e = entries[cursor++], key = e.type + ':' + e.target;
        if (!iconCache.has(key)) {
          if (iconCache.size >= 128) iconCache.delete(iconCache.keys().next().value);
          iconCache.set(key, Promise.resolve(api().icon(e.id, e.target)).catch(() => ({ data: '' })));
        }
        const r = await iconCache.get(key);
        if (epoch !== generation || !r?.data?.startsWith('data:image/png;base64,')) continue;
        const slot = [...q('ql-groups').querySelectorAll('[data-icon]')].find(el => el.dataset.icon === e.id);
        if (slot && config.entries.some(x => x.id === e.id && x.target === e.target)) {
          const img = document.createElement('img'); img.src = r.data; img.alt = ''; slot.replaceChildren(img);
        }
      }
    };
    try { await Promise.all(Array.from({ length: 4 }, worker)); }
    finally { iconLoading = false; if (iconRefresh) { iconRefresh = false; loadIcons(); } }
  }
  async function load() {
    if (saving || confirming || dialog) return;
    const epoch = ++generation;
    loading = true; render();
    try {
      const r = await api().load();
      if (epoch !== generation) return;
      if (!r?.ok) throw Error((r?.error || '读取失败') + (r?.file ? '\n配置位置：' + r.file : ''));
      config = r.config; version = r.version; loadError = ''; iconCache.clear();
      syncActions();
      message('配置位置：' + r.file);
    } catch (err) {
      if (epoch !== generation) return;
      loadError = err.message; message('加载失败：' + loadError + '\n已保留原配置，请修复后重新加载。', true);
      syncActions();
    } finally {
      if (epoch === generation) { loading = false; render(); }
    }
  }
  async function commit(request, focusKey = '') {
    if (loading || saving || loadError || !config) return false;
    saving = true; render();
    try {
      const r = await request();
      if (!r?.ok) {
        if (r?.errorCode === 'VERSION_CONFLICT') loadError = r.error;
        const err = Error(r?.error || '服务未确认保存成功'); err.existingId = r?.existingId; throw err;
      }
      config = r.config; version = r.version; generation++; iconCache.clear();
      syncActions();
      message(r.imported !== undefined ? '已导入 ' + r.imported + ' 个入口，新增 ' + r.addedGroups + ' 个分组' : '已保存'); return true;
    } catch (err) {
      message('保存失败：' + err.message + (loadError ? '；取消编辑并重新加载后再修改。' : '；原配置与草稿已保留。'), true);
      if (dialog) {
        const locate = dialog.querySelector('[data-locate]');
        if (locate) { locate.hidden = !err.existingId; locate.dataset.locate = err.existingId || ''; }
      }
      return false;
    } finally { saving = false; render(); if (focusKey) focus(focusKey); }
  }
  const save = (next, focusKey = '') => commit(() => api().save(next, version), focusKey);
  async function open(id, ctx) {
    if (opening.has(id)) return { ok: false, cancelled: true };
    const allowed = canLaunch(id, ctx);
    if (allowed !== true) return { ok: false, disabled: true, error: allowed };
    // 原生disabled会把异步打开中的焦点退到body；保留可读卡片，用aria-disabled及同一打开闸防重复激活。
    opening.add(id); render();
    try {
      const r = await api().open(id, version);
      if (r?.errorCode === 'VERSION_CONFLICT') { loadError = r.error; syncActions(); }
      if (!r?.ok) throw Error(r?.error || '系统未确认打开请求');
      message('已交给系统打开：' + (config?.entries.find(e => e.id === id)?.name || '入口'));
      return r;
    } catch (err) {
      const error = err.message + '；可重试或在管理中编辑目标。';
      if (ctx) message('');
      else message('打开失败：' + error, true);
      return { ok: false, error };
    }
    finally { opening.delete(id); render(); }
  }
  function closeDialog() {
    if (!dialog || saving) return;
    const restore = dialog.__restore;
    dialog.__cleanup?.();
    dialog.close?.(); dialog.remove(); dialog = null;
    if (restore?.isConnected && restore.matches('button,input,select,textarea,[tabindex]')) restore.focus();
    else if (restore?.dataset.focus) focus(restore.dataset.focus);
    else q('ql-add').focus();
  }
  function makeDialog(title, content, submit) {
    if (dialog || loading || saving || confirming || loadError) return;
    const restore = document.activeElement;
    dialog = document.createElement('dialog'); dialog.className = 'ql-dialog';
    dialog.setAttribute('aria-label', title);
    dialog.__restore = restore;
    dialog.innerHTML = '<form><div class="ql-dialog-head"><h2>' + title + '</h2><button type="button" class="x" data-close aria-label="关闭"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div><fieldset>' + content + '</fieldset><div class="ql-dialog-foot"><button type="button" data-locate hidden>定位已有入口</button><button type="button" data-cancel>取消</button><button type="submit" class="ql-primary">保存</button></div></form>';
    document.body.append(dialog);
    dialog.querySelector('[data-cancel]').onclick = closeDialog;
    dialog.querySelector('[data-close]').onclick = closeDialog;
    dialog.addEventListener('cancel', ev => { ev.preventDefault(); closeDialog(); });
    // 原生dialog自管提交/取消，不能让工作台的全局按键同时消费Enter/Escape。
    dialog.addEventListener('keydown', ev => { ev.stopPropagation(); });
    dialog.querySelector('form').onsubmit = async ev => {
      ev.preventDefault(); if (saving || loadError) return;
      const current = dialog, data = Object.fromEntries(new FormData(current.querySelector('form')));
      current.querySelector('fieldset').disabled = true;
      current.querySelector('[type="submit"]').disabled = true;
      current.querySelector('[data-cancel]').disabled = true;
      current.querySelector('[data-close]').disabled = true;
      try { if (await submit(data)) closeDialog(); }
      finally { if (current.isConnected) { current.querySelector('fieldset').disabled = false; current.querySelector('[type="submit"]').disabled = !!loadError || !!current.__submitDisabled?.(); current.querySelector('[data-cancel]').disabled = false; current.querySelector('[data-close]').disabled = false; } }
    };
    if (dialog.showModal) dialog.showModal(); else dialog.setAttribute('open', '');
    dialog.querySelector('input, select')?.focus();
  }
  function importEntries() {
    let plan = null;
    const initial = '<label>导入来源<select name="kind"><option value="config">快速启动配置文件</option><option value="apps">多个应用 / 快捷方式</option></select></label>'
      + '<label data-import-group hidden>添加到分组<select name="groupId">' + config.groups.map(g => '<option value="' + esc(g.id) + '">' + esc(g.name) + '</option>').join('') + '</select></label>'
      + '<p class="ql-dialog-hint">主动选择文件；不会扫描桌面或开始菜单。配置按分组名称合并，重复目标跳过，原入口与顺序保留。</p>';
    makeDialog('导入入口', initial, async data => {
      if (plan) {
        const selected = [...dialog.querySelectorAll('[data-import-entry]:checked')].map(el => el.value);
        return commit(() => api().applyImport(plan.token, selected));
      }
      const current = dialog;
      saving = true; render();
      try {
        const r = await api().previewImport(data.kind, data.groupId);
        if (!r?.ok) throw Error(r?.error || '未能读取导入文件');
        if (r.canceled) return false;
        plan = r; current.classList.add('ql-import-dialog');
        const ready = r.entries.filter(e => e.status === 'ready').length;
        current.querySelector('fieldset').innerHTML = '<p class="ql-dialog-hint">' + ready + ' 个可导入，' + r.entries.filter(e => e.status === 'duplicate').length + ' 个重复，' + r.entries.filter(e => e.status === 'error').length + ' 个不可用；还可添加 ' + r.availableSlots + ' 个入口。</p>'
          + '<p class="ql-dialog-hint">同名分组沿用已有分组。新分组按所选入口创建，源配置中的新空分组也会保留。</p>'
          + (r.emptyGroups.length ? '<p class="ql-dialog-hint">新增空分组：' + r.emptyGroups.map(g => esc(g.name)).join('、') + '</p>' : '')
          + '<div class="ql-import-list">' + r.entries.map(e => '<label class="ql-import-row"><input type="checkbox" data-import-entry value="' + esc(e.id) + '"' + (e.status === 'ready' ? ' checked' : ' disabled') + '><span><strong>' + esc(e.name) + '</strong><span>' + esc(typeNames[e.type] + ' · ' + e.groupName) + '</span><span class="ql-import-target">' + esc(describe(e)) + '</span><span>' + esc(e.error || '可导入') + '</span></span></label>').join('') + '</div>'
          + '<p data-import-summary class="ql-dialog-hint"></p><button type="button" data-import-reset>重新选择</button>';
        current.querySelector('[type="submit"]').textContent = '确认导入';
        const summary = () => {
          const count = current.querySelectorAll('[data-import-entry]:checked').length;
          current.querySelector('[data-import-summary]').textContent = '将添加 ' + count + ' 个入口；未勾选、重复和不可用的入口不会导入。';
          current.querySelector('[type="submit"]').disabled = count > r.availableSlots || !count && !r.emptyGroups.length;
        };
        current.__submitDisabled = () => {
          const count = current.querySelectorAll('[data-import-entry]:checked').length;
          return count > r.availableSlots || !count && !r.emptyGroups.length;
        };
        current.querySelector('.ql-import-list').onchange = summary; summary();
        current.querySelector('[data-import-reset]').onclick = () => {
          api().cancelImport(plan.token).catch(() => {}); plan = null;
          current.__submitDisabled = null; current.classList.remove('ql-import-dialog');
          current.querySelector('fieldset').innerHTML = initial; prepare();
          current.querySelector('[type="submit"]').textContent = '选择并预览'; current.querySelector('[type="submit"]').disabled = !!loadError;
          current.querySelector('select').focus();
        };
      } catch (err) { if (dialog === current) message(err.message, true); }
      finally { saving = false; render(); }
      return false;
    });
    if (!dialog) return;
    const current = dialog;
    const prepare = () => { current.querySelector('[name="kind"]').onchange = ev => { current.querySelector('[data-import-group]').hidden = ev.target.value !== 'apps'; }; };
    prepare(); current.querySelector('[type="submit"]').textContent = '选择并预览';
    current.__cleanup = () => { if (plan) api().cancelImport(plan.token).catch(() => {}); };
  }
  async function exportEntries() {
    if (loading || saving || confirming || dialog || loadError || !config) return;
    saving = true; render();
    try {
      const r = await api().export();
      if (!r?.ok) throw Error(r?.error || '未确认导出成功');
      if (!r.canceled) message('已导出 ' + r.exported + ' 个入口：' + r.file);
    } catch (err) { message('导出失败：' + err.message + '；当前配置未改变。', true); }
    finally { saving = false; render(); q('ql-export').focus(); }
  }
  function edit(id, groupId, prefill = null) {
    if (!config) return;
    const e = config.entries.find(x => x.id === id);
    const seed = e || prefill || {};
    makeDialog(e ? '编辑入口' : '添加入口',
      '<label>名称<input name="name" required maxlength="100" value="' + esc(seed.name || '') + '"></label>'
      + '<label>类型<select name="type">' + Object.entries(typeNames).map(([type, name]) => '<option value="' + type + '"' + (type === seed.type ? ' selected' : '') + '>' + name + '</option>').join('') + '</select></label>'
      + '<label>目标<div class="ql-input-row"><input name="target" required value="' + esc(seed.target || '') + '" placeholder="绝对路径或完整 HTTP(S) 地址"><button type="button" data-pick>选择目标</button></div></label>'
      + '<div data-app-options hidden><p>应用参数</p><div data-args></div><button type="button" data-arg-add>添加参数</button><p class="ql-dialog-hint">每行是一个参数；空格和引号原样传入，留空表示空参数。最多256项、合计8192字符。</p><label>工作目录（可选）<div class="ql-input-row"><input name="cwd" value="' + esc(seed.cwd || '') + '" placeholder="带参数时默认应用所在文件夹"><button type="button" data-cwd-pick>选择工作目录</button></div></label></div>'
      + '<p class="ql-dialog-hint">参数与工作目录支持 exe/com。快捷方式请在自身属性中设置；网页在系统默认浏览器打开（中键可在内置浏览器打开）。</p><p class="ql-dialog-hint" data-summary></p>'
      + '<label>分组<select name="groupId">' + config.groups.map(g => '<option value="' + esc(g.id) + '"' + (g.id === (e?.groupId || groupId || activeGroup) ? ' selected' : '') + '>' + esc(g.name) + '</option>').join('') + '</select></label>',
      async data => {
        const next = copy(config), item = { id: e?.id || uid(), ...data, name: data.name.trim() };
        delete item.cwd;
        if (supportsOptions(data.type, data.target)) {
          const args = [...dialog.querySelectorAll('[data-app-arg]')].map(input => input.value);
          if (args.length) item.args = args;
          if (data.cwd) item.cwd = data.cwd;
        }
        if (e) next.entries[next.entries.findIndex(x => x.id === id)] = item; else next.entries.push(item);
        return save(next, 'open:' + item.id);
      });
    if (!dialog) return;
    const current = dialog, form = current.querySelector('form'), pick = current.querySelector('[data-pick]');
    current.classList.add('ql-entry-dialog');
    const argsRoot = current.querySelector('[data-args]'), addArg = current.querySelector('[data-arg-add]');
    const appendArg = value => {
      const row = document.createElement('div'); row.className = 'ql-arg-row';
      row.innerHTML = '<input data-app-arg aria-label="应用参数" value="' + esc(value) + '"><button type="button" aria-label="删除此参数">删除</button>';
      row.querySelector('button').onclick = () => { row.remove(); addArg.disabled = false; syncType(); addArg.focus(); };
      row.querySelector('input').oninput = () => syncType();
      argsRoot.append(row); addArg.disabled = argsRoot.children.length >= 256;
      return row.querySelector('input');
    };
    for (const arg of e?.args || []) appendArg(arg);
    addArg.onclick = () => { if (argsRoot.children.length < 256) { appendArg('').focus(); syncType(); } };
    const syncType = () => {
      pick.hidden = form.elements.type.value === 'web';
      const enabled = supportsOptions(form.elements.type.value, form.elements.target.value);
      current.querySelector('[data-app-options]').hidden = !enabled;
      form.elements.cwd.disabled = !enabled;
      current.querySelector('[data-summary]').textContent = '将打开：' + typeNames[form.elements.type.value] + ' · ' + describe({ target: form.elements.target.value || '尚未选择目标', args: enabled ? [...argsRoot.querySelectorAll('input')].map(input => input.value) : [], cwd: enabled ? form.elements.cwd.value : '' });
    };
    form.elements.cwd.oninput = syncType;
    form.elements.type.onchange = syncType; form.elements.target.oninput = syncType; syncType();
    pick.onclick = async () => {
      if (saving) return;
      pick.disabled = true;
      try {
        const kind = form.elements.type.value, r = await api().pick(kind);
        if (dialog !== current || kind !== form.elements.type.value) return;
        if (r?.error) message(r.error, true);
        if (r?.target) {
          form.elements.target.value = r.target;
          if (!form.elements.name.value.trim()) form.elements.name.value = [...r.name].slice(0, 100).join('');
          syncType();
        }
      } catch (err) { if (dialog === current) message(err.message, true); }
      finally { if (dialog === current) pick.disabled = false; }
    };
    current.querySelector('[data-cwd-pick]').onclick = async ev => {
      const button = ev.currentTarget; button.disabled = true;
      try {
        const r = await api().pick('folder');
        if (dialog !== current || !supportsOptions(form.elements.type.value, form.elements.target.value)) return;
        if (r?.error) message(r.error, true);
        if (r?.target) { form.elements.cwd.value = r.target; syncType(); }
      } catch (err) { if (dialog === current) message(err.message, true); }
      finally { if (dialog === current) button.disabled = false; }
    };
    current.querySelector('[data-locate]').onclick = () => {
      const existing = current.querySelector('[data-locate]').dataset.locate;
      closeDialog(); query = ''; activeGroup = ''; q('ql-search').value = ''; render(); focus('open:' + existing);
    };
  }
  function editGroup(id) {
    const group = config?.groups.find(g => g.id === id);
    makeDialog(group ? '分组改名' : '添加分组', '<label>分组名称<input name="name" required maxlength="60" value="' + esc(group?.name || '') + '"></label>', async data => {
      const next = copy(config);
      if (group) next.groups.find(g => g.id === id).name = data.name.trim();
      else next.groups.push({ id: uid(), name: data.name.trim() });
      return save(next);
    });
  }
  async function remove(id, group = false) {
    if (loading || saving || confirming || dialog || loadError) return;
    const item = group ? config.groups.find(g => g.id === id) : config.entries.find(e => e.id === id);
    if (!item) return;
    if (group && (config.groups.length === 1 || config.entries.some(e => e.groupId === id))) {
      message('删除分组前请迁移或删除其中入口，并至少保留一个分组。', true); return;
    }
    const revision = version;
    confirming = true; render();
    let accepted;
    try { accepted = await window.Modal.confirm(group ? '删除分组' : '删除入口', '删除「' + esc(item.name) + '」？只删除入口配置，不删除目标文件或卸载应用。'); }
    finally { confirming = false; render(); }
    if (!accepted || saving || loadError || version !== revision) return;
    const next = copy(config), index = next.entries.findIndex(e => e.id === id);
    if (group) {
      next.groups = next.groups.filter(g => g.id !== id);
      if (activeGroup === id) activeGroup = '';
    } else next.entries = next.entries.filter(e => e.id !== id);
    await save(next, next.entries[Math.min(index, next.entries.length - 1)] ? 'open:' + next.entries[Math.min(index, next.entries.length - 1)].id : 'add');
  }
  async function move(id, groupId, beforeId) {
    if (query || loading || saving || confirming || loadError) return;
    const next = copy(config), e = next.entries.find(x => x.id === id);
    if (!e || !next.groups.some(g => g.id === groupId) || id === beforeId) return;
    if (beforeId && !next.entries.some(x => x.id === beforeId && x.groupId === groupId)) return;
    next.entries = next.entries.filter(x => x.id !== id); e.groupId = groupId;
    let index = beforeId ? next.entries.findIndex(x => x.id === beforeId) : -1;
    if (index < 0) index = next.entries.length;
    next.entries.splice(index, 0, e); await save(next, 'open:' + id);
  }
  async function action(action, id) {
    if (action === 'open') return open(id);
    if (action === 'clear') { query = ''; kbIdx = -1; q('ql-search').value = ''; render(); q('ql-search').focus(); return; }
    if (loading || saving || confirming || loadError || !config) return;
    if (action === 'add') return edit(null, id);
    if (action === 'edit') return edit(id);
    if (action === 'delete') return remove(id);
    if (action === 'group-rename') return editGroup(id);
    if (action === 'group-delete') return remove(id, true);
    if (query) { message('请清空搜索后调整顺序。'); return; }
    if (action === 'up' || action === 'down') {
      const e = config.entries.find(x => x.id === id), peers = config.entries.filter(x => x.groupId === e.groupId), i = peers.findIndex(x => x.id === id);
      if (action === 'up' && i > 0) return move(id, e.groupId, peers[i - 1].id);
      if (action === 'down' && i < peers.length - 1) {
        const next = copy(config), a = next.entries.findIndex(x => x.id === id), b = next.entries.findIndex(x => x.id === peers[i + 1].id);
        [next.entries[a], next.entries[b]] = [next.entries[b], next.entries[a]]; return save(next, 'open:' + id);
      }
    }
    if (action === 'group-up' || action === 'group-down') {
      const next = copy(config), i = next.groups.findIndex(g => g.id === id), j = i + (action === 'group-up' ? -1 : 1);
      if (j >= 0 && j < next.groups.length) { [next.groups[i], next.groups[j]] = [next.groups[j], next.groups[i]]; await save(next, action + ':' + id); }
    }
  }
  function inferDropPrefill(file) {
    const target = window.myIDE?.fs?.pathOfDroppedFile?.(file) || file?.path || '';
    if (!target) return null;
    const isApp = /\.(exe|com|lnk|bat|cmd)$/i.test(target);
    const hasExt = /\.[a-z0-9]{1,8}$/i.test(target);
    const type = isApp ? 'app' : (hasExt ? 'file' : 'folder');
    const clean = target.replace(/[\\/]+$/, '');
    const base = clean.split(/[\\/]/).pop() || clean;
    const name = type === 'folder' ? base : base.replace(/\.[^.]+$/, '');
    return { name: [...name].slice(0, 100).join(''), type, target };
  }
  function init() {
    if (inited) return;
    inited = true;
    const root = document.createElement('section'); root.id = 'quick-launch-main'; root.className = 'hidden'; root.setAttribute('aria-label', '快速启动');
    root.innerHTML = '<header class="ql-head">'
      + '<div class="ql-head-left"><h1>快速启动</h1><span id="ql-count"></span></div>'
      + '<div class="ql-search-wrap"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5l3 3"/></svg><input id="ql-search" type="search" placeholder="搜索名称、路径或网页…（/ 聚焦 · ↑↓ 选择 · ↵ 启动）" aria-label="搜索快速启动入口"><button type="button" id="ql-search-clear" class="ql-search-clear" tabindex="-1" aria-label="清空搜索" hidden><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg></button></div>'
      + '<div class="ql-head-actions"><button id="ql-add" data-focus="add" class="ql-primary" title="添加入口" aria-label="添加入口"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg><span>添加入口</span></button><button id="ql-back"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8H3m4-4L3 8l4 4"/></svg><span>返回编辑器</span></button></div>'
      + '</header>'
      + '<div class="ql-sub-bar"><div id="ql-filter-bar" class="ql-filter-bar" hidden></div><div class="ql-toolbar"><button id="ql-manage" aria-pressed="false">管理</button><button id="ql-group-add">添加分组</button><span class="ql-toolbar-sep" aria-hidden="true"></span><button id="ql-import">导入</button><button id="ql-export">导出</button><button id="ql-keys">快捷键</button><button id="ql-reload">重新加载</button></div></div>'
      + '<p id="ql-results" class="ql-results"></p><div id="ql-groups"></div><p id="ql-status" role="status" aria-live="polite"></p>';
    q('content').append(root);
    q('ql-back').onclick = () => { window.App.backToEditor(); q('tool-quick-launch')?.focus(); };
    q('ql-add').onclick = () => edit(); q('ql-group-add').onclick = () => editGroup(); q('ql-reload').onclick = load;
    q('ql-import').onclick = importEntries; q('ql-export').onclick = exportEntries;
    q('ql-keys').onclick = () => { if (!dialog && !saving && !confirming) window.Settings?.open('keys', '快速启动'); };
    q('ql-manage').onclick = () => { managing = !managing; render(); q('ql-manage').focus(); };
    q('ql-search-clear').onclick = () => action('clear');
    q('ql-filter-bar').onclick = ev => {
      const btn = ev.target.closest('[data-group-filter]');
      if (!btn) return;
      const g = btn.dataset.groupFilter;
      activeGroup = activeGroup === g ? '' : g;
      kbIdx = -1; render();
    };
    q('ql-search').oninput = ev => { query = ev.target.value; kbIdx = -1; render(); };
    q('ql-search').addEventListener('compositionstart', () => { composing = true; });
    q('ql-search').addEventListener('compositionend', () => { composing = false; });
    q('ql-search').onkeydown = ev => {
      if (composing || ev.isComposing || ev.keyCode === 229) return;
      const list = orderedVisible();
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        if (!list.length) return;
        ev.preventDefault();
        kbIdx = ev.key === 'ArrowDown' ? (kbIdx + 1) % list.length : (kbIdx <= 0 ? list.length - 1 : kbIdx - 1);
        syncKbHighlight(true);
        return;
      }
      if (ev.key === 'Enter') { ev.preventDefault(); const e = (kbIdx >= 0 && list[kbIdx]) || list[0]; if (e) open(e.id); }
      if (ev.key === 'Escape') { ev.preventDefault(); action('clear'); }
    };
    root.addEventListener('keydown', ev => {
      if (ev.key === '/' && !dialog && !blockedByModal() && !ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.target.matches('input,textarea,select')) {
        ev.preventDefault();
        q('ql-search').focus();
      }
    });
    q('ql-groups').onclick = ev => {
      const b = ev.target.closest('[data-action]');
      if (!b || b.disabled || b.getAttribute('aria-disabled') === 'true') return;
      if (b.dataset.action === 'menu') {
        ev.stopPropagation();
        const r = b.getBoundingClientRect();
        openEntryMenu(b.dataset.id, r.right, r.bottom + 4);
        return;
      }
      action(b.dataset.action, b.dataset.id);
    };
    q('ql-groups').addEventListener('contextmenu', ev => {
      const card = ev.target.closest('.ql-card[data-entry]');
      if (!card || loading || saving || confirming || loadError) return;
      ev.preventDefault(); ev.stopPropagation();
      openEntryMenu(card.dataset.entry, ev.clientX, ev.clientY);
    });
    q('ql-groups').addEventListener('auxclick', ev => {
      if (ev.button !== 1) return;
      const openBtn = ev.target.closest('.ql-open[data-id]');
      if (!openBtn || openBtn.disabled || openBtn.getAttribute('aria-disabled') === 'true') return;
      const e = config?.entries.find(item => item.id === openBtn.dataset.id);
      if (e?.type === 'web') { ev.preventDefault(); openInInternalBrowser(e); }
    });
    q('ql-groups').addEventListener('dragstart', ev => {
      const card = ev.target.closest('[data-entry]');
      if (!card || !managing || query || loading || saving || confirming || loadError) { ev.preventDefault(); return; }
      dragId = card.dataset.entry; ev.dataTransfer.setData('text/plain', dragId); ev.dataTransfer.effectAllowed = 'move';
    });
    const clearDrop = () => q('ql-groups').querySelectorAll('.ql-drop').forEach(el => el.classList.remove('ql-drop'));
    q('ql-groups').addEventListener('dragover', ev => {
      if (dragId) {
        const target = ev.target.closest('[data-entry], [data-group]');
        if (target && !query && !loading && !saving && !confirming && !loadError) { ev.preventDefault(); clearDrop(); target.classList.add('ql-drop'); ev.dataTransfer.dropEffect = 'move'; }
        return;
      }
      if (ev.dataTransfer?.types && [...ev.dataTransfer.types].includes('Files') && !loading && !saving && !confirming && !loadError && !dialog) {
        const group = ev.target.closest('[data-group]');
        if (group) { ev.preventDefault(); clearDrop(); group.classList.add('ql-drop'); ev.dataTransfer.dropEffect = 'copy'; }
      }
    });
    q('ql-groups').addEventListener('drop', ev => {
      clearDrop();
      if (dragId) {
        ev.preventDefault();
        const group = ev.target.closest('[data-group]'), card = ev.target.closest('[data-entry]'), id = dragId;
        dragId = null; if (id && group && !query && !saving) move(id, group.dataset.group, card?.dataset.entry);
        return;
      }
      const files = ev.dataTransfer?.files;
      if (files?.length && !loading && !saving && !confirming && !loadError && !dialog) {
        const group = ev.target.closest('[data-group]');
        const prefill = inferDropPrefill(files[0]);
        if (prefill) { ev.preventDefault(); edit(null, group?.dataset.group || config?.groups[0]?.id, prefill); }
      }
    });
    q('ql-groups').addEventListener('dragend', () => { dragId = null; clearDrop(); });
    window.Shortcuts?.onChanged(render);
    // 只读加载使已保存入口的应用内键位在重启后直接可用，不自动打开任何入口。
    if (api()) load();
  }
  function show() { init(); q('quick-launch-main').classList.remove('hidden'); if (!config && !loading) load(); q('ql-search').focus(); }
  function hide() { q('quick-launch-main')?.classList.add('hidden'); }
  return { init, show, hide, reload: load, canShow: ctx => !blockedByModal(ctx) || '请先关闭弹窗' };
})();
window.QuickLaunch = QuickLaunch;
window.Shortcuts?.register('tool-quick-launch', { desc: '打开快速启动', keys: [], palette: true, category: '快速启动',
  aliases: ['quick launch', '应用', '常用入口'], bindingGuard: combo => /^(ctrl|alt)\+/.test(combo) || /^f([1-9]|1[0-2])$/.test(combo),
  isEnabled: ctx => QuickLaunch.canShow(ctx),
  run: () => window.App.showTool('quick-launch') });
