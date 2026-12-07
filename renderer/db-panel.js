// db-panel.js —— 数据库工具窗口（MySQL / SQLite：连接管理 / 表浏览 / 增删改查 / 分页 / SQL）
// 布局：左侧栏 #panel-db（连接管理 + 表列表），右侧 #db-panel（数据表格 / SQL，Ctrl+5）。
// 可见性由 App 工具切换驱动（TOOLS 含 'db'），侧栏与右侧双区同步显隐。
// 连接配置持久化在 localStorage（myide-db-conns）——本地单机工具，密码随配置存本机。
window.DbPanel = (() => {
  const B = () => window.myIDE && window.myIDE.db;
  let visible = false;
  const ic = (body, extra = '') => '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"' + extra + '>' + body + '</svg>';
  const IC = {
    close: ic('<path d="M4 4l8 8M12 4l-8 8"/>'),
    folder: ic('<path d="M2 4.2A1.2 1.2 0 0 1 3.2 3h3l1.3 1.5h5.3A1.2 1.2 0 0 1 14 5.7v6.1A1.2 1.2 0 0 1 12.8 13H3.2A1.2 1.2 0 0 1 2 11.8z"/>'),
    plus: ic('<path d="M8 3.5v9M3.5 8h9"/>'),
    minus: ic('<path d="M3.5 8h9"/>'),
    imp: ic('<path d="M8 2.5v7M5.5 7L8 9.5 10.5 7M3 11.5v1.5h10v-1.5"/>'),
    exp: ic('<path d="M8 9.5v-7M5.5 5L8 2.5 10.5 5M3 11.5v1.5h10v-1.5"/>'),
    refresh: ic('<path d="M13 8a5 5 0 1 1-1.6-3.7M13 3.2v3.2H9.8"/>'),
    check: ic('<path d="M3.2 8.4l3.2 3.2 6.4-6.8"/>'),
    checkSm: ic('<path d="M3.2 8.4l3.2 3.2 6.4-6.8"/>', ' style="width:12px;height:12px;display:inline-block;vertical-align:-2px"'),
    okDot: ic('<path d="M3.2 8.4l3.2 3.2 6.4-6.8"/>', ' style="width:12px;height:12px;display:inline-block;vertical-align:-2px;color:var(--green)"'),
    errDot: ic('<path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6"/>', ' style="width:12px;height:12px;display:inline-block;vertical-align:-2px;color:var(--red)"'),
    first: ic('<path d="M4 3.5v9M11.5 3.5L6.5 8l5 4.5"/>'),
    prev: ic('<path d="M10 3.5L5.5 8l4.5 4.5"/>'),
    next: ic('<path d="M6 3.5L10.5 8 6 12.5"/>'),
    last: ic('<path d="M12 3.5v9M4.5 3.5L9.5 8l-5 4.5"/>'),
    key: ic('<circle cx="5.5" cy="8" r="2.5"/><path d="M8 8h6M11.5 8v2M13.5 8v2"/>', ' style="width:12px;height:12px;display:inline-block;vertical-align:-2px"'),
    bolt: ic('<path d="M9 2L4.5 9h3.5L7 14l4.5-7H8z"/>'),
    history: ic('<circle cx="8" cy="8" r="5.5"/><path d="M8 4.8V8l2.2 1.4"/>'),
    play: ic('<path d="M5 3.5l7 4.5-7 4.5z"/>'),
    copy: ic('<rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1"/><path d="M10.5 5.5V3.8a.8.8 0 0 0-.8-.8H3.8a.8.8 0 0 0-.8.8v5.9a.8.8 0 0 0 .8.8h1.7"/>'),
    grid: ic('<rect x="2.5" y="2.5" width="4.5" height="4.5" rx=".8"/><rect x="9" y="2.5" width="4.5" height="4.5" rx=".8"/><rect x="2.5" y="9" width="4.5" height="4.5" rx=".8"/><rect x="9" y="9" width="4.5" height="4.5" rx=".8"/>'),
    fit: ic('<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/>'),
    search: ic('<circle cx="7" cy="7" r="4.4"/><path d="M10.4 10.4L14 14"/>'),
    inspect: ic('<rect x="2.2" y="2.6" width="11.6" height="10.8" rx="1.4"/><path d="M9.6 2.6v10.8"/>'),
    braces: ic('<path d="M6 3.2C4.7 3.2 4.4 4 4.4 5v1.6c0 .8-.5 1.4-1.2 1.4.7 0 1.2.6 1.2 1.4V11c0 1 .3 1.8 1.6 1.8M10 3.2c1.3 0 1.6.8 1.6 1.8v1.6c0 .8.5 1.4 1.2 1.4-.7 0-1.2.6-1.2 1.4V11c0 1-.3 1.8-1.6 1.8"/>'),
    bookmark: ic('<path d="M4 2.6h8a.8.8 0 0 1 .8.8v10.2L8 10.6l-4.8 3V3.4a.8.8 0 0 1 .8-.8z"/>'),
    lock: ic('<rect x="3.5" y="7.2" width="9" height="6.2" rx="1.2"/><path d="M5.5 7.2V5.4a2.5 2.5 0 0 1 5 0v1.8"/>'),
    code: ic('<path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5M8.8 3.2l-1.6 9.6"/>'),
  };

  // ---------- 状态 ----------
  let conns = [];        // 已保存的连接配置 [{name,type,host,port,user,password,database,file}]
  let connId = null;     // 当前活动连接（主进程句柄 id）
  let connCfg = null;    // 当前活动连接的配置
  let curTable = null;   // 当前表
  let curCols = [];      // 当前表列 [{name,pk,...}]
  let curPk = [];        // 主键列名（sqlite 无主键时为 ['__rid']）
  let page = 1, pageSize = 50, total = 0;
  let selRows = new Set(); // 选中的行索引（本页内）
  let tab = 'data';      // data | sql
  let sqlText = '';
  let allTables = [];
  let tableFilter = '';
  let internalTablesOpen = false;
  let sortCol = '', sortDir = '';
  let filterCol = '', filterText = '';
  let colWidths = Object.create(null); // table -> { col -> px }
  let lastGridData = null;
  let inspector = { open: false, ri: -1, col: '' };

  const LS_KEY = 'myide-db-conns';
  function loadConns() {
    try { conns = JSON.parse(localStorage.getItem(LS_KEY) || '[]'); } catch { conns = []; }
  }
  function saveConns() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(conns)); } catch {}
  }

  // ---------- IPC 快捷封装 ----------
  async function call(fn, ...args) {
    const b = B();
    if (!b) { MI.toast('数据库服务不可用', 'err'); return null; }
    const r = await b[fn](...args);
    if (!r || !r.ok) { MI.toast('数据库错误：' + ((r && r.error) || '未知'), 'err'); return null; }
    return r.data;
  }

  // ---------- 开关 ----------
  // 可见性由 App 工具切换驱动（switchTool/renderToolStrip）：侧栏 #panel-db 与右侧 #db-panel 同步显隐
  function syncVisible(v) {
    if (visible === v) return;
    visible = v;
    if (v && !connId) renderConnBar();
  }
  function toggle() { App.switchTool('db'); }

  // ---------- 工具条（连接选择 / 状态） ----------
  function dbEmptyHtml(title, sub) {
    return '<div class="db-hint sb-empty"><svg class="ic sb-empty-ic" viewBox="0 0 16 16" aria-hidden="true"><ellipse cx="8" cy="4" rx="5" ry="2"/><path d="M3 4v8c0 1.1 2.24 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.24 2 5 2s5-.9 5-2"/></svg><div class="sb-empty-title">' + title + '</div>' + (sub ? '<div class="sb-empty-sub">' + sub + '</div>' : '') + '</div>';
  }
  function renderConnBar() {
    const sel = document.getElementById('db-conn-select');
    sel.innerHTML = '';
    conns.forEach((c, i) => {
      const o = document.createElement('option');
      o.value = i;
      o.textContent = (connId !== null && c === connCfg ? '● ' : '') + connLabel(c);
      sel.appendChild(o);
    });
    const o = document.createElement('option');
    o.value = 'new';
    o.textContent = '新建连接…';
    sel.appendChild(o);
    const st = document.getElementById('db-status');
    if (connId) {
      st.textContent = (connCfg?.readOnly ? '只读：' : '已连接：') + connLabel(connCfg);
      st.className = 'db-st db-st-on' + (connCfg?.readOnly ? ' db-st-ro' : '');
    } else {
      st.textContent = conns.length ? '未连接' : '尚无保存的连接';
      st.className = 'db-st';
    }
    const panel = document.getElementById('panel-db');
    if (panel) panel.classList.toggle('db-connected', !!connId);
    const btn = document.getElementById('db-connect-btn');
    btn.textContent = connId ? '断开' : '连接';
  }
  function connLabel(c) {
    return c.type === 'sqlite' ? (c.name || c.file) : (c.name || (c.user + '@' + c.host));
  }

  // 解析连接串（postgres:// / mysql:// / sqlite:///）自动填充表单
  function parseConnUri(uri) {
    const raw = String(uri || '').trim();
    if (!raw) return null;
    if (/^sqlite:/i.test(raw)) {
      const file = decodeURIComponent(raw.replace(/^sqlite:\/\//i, '').replace(/^\/([a-zA-Z]:)/, '$1'));
      return { type: 'sqlite', file };
    }
    try {
      const u = new URL(raw);
      const proto = u.protocol.replace(/:$/, '').toLowerCase();
      let type = '';
      if (proto === 'postgres' || proto === 'postgresql') type = 'postgres';
      else if (proto === 'mysql' || proto === 'mysql2') type = 'mysql';
      else return null;
      const sslMode = (u.searchParams.get('sslmode') || u.searchParams.get('ssl') || '').toLowerCase();
      const ssl = ['require', 'verify-ca', 'verify-full', 'true', '1'].includes(sslMode);
      return {
        type,
        host: u.hostname || '127.0.0.1',
        port: Number(u.port) || (type === 'postgres' ? 5432 : 3306),
        user: decodeURIComponent(u.username || ''),
        password: decodeURIComponent(u.password || ''),
        database: decodeURIComponent((u.pathname || '').replace(/^\//, '')),
        ssl,
      };
    } catch {
      return null;
    }
  }

  // ---------- 连接表单（新建 / 编辑：支持连接串解析、SSL、只读保护与测试连接） ----------
  function connForm(idx) {
    const c = idx >= 0 ? { ...conns[idx] } : { type: 'sqlite', name: '', host: '127.0.0.1', port: 3306, user: 'root', password: '', database: '', file: '', ssl: false, readOnly: false, createIfMissing: false };
    const hasEncPwd = typeof c.password === 'string' && c.password.startsWith('enc:');
    const box = document.createElement('div');
    box.className = 'db-conn-form';
    box.innerHTML = `
      <div class="m-head">${idx >= 0 ? '编辑连接' : '新建连接'} <button type="button" class="x" id="dbf-x" aria-label="关闭">${IC.close}</button></div>
      <div class="m-body">
        <label class="m-label">快速导入连接串（可选）</label>
        <div class="dbf-row">
          <input id="dbf-uri" type="text" placeholder="postgres://user:pass@host:5432/db?sslmode=require">
          <button type="button" class="tb-btn" id="dbf-parse-uri" title="解析并自动填充下方字段">解析</button>
        </div>
        <label class="m-label">类型</label>
        <select id="dbf-type">
          <option value="sqlite">SQLite（本地文件）</option>
          <option value="mysql">MySQL</option>
          <option value="postgres">PostgreSQL</option>
        </select>
        <label class="m-label">名称（可选）</label>
        <input id="dbf-name" type="text" placeholder="如：本地笔记库">
        <div id="dbf-sqlite">
          <label class="m-label">数据库文件路径</label>
          <div class="dbf-row">
            <input id="dbf-file" type="text" placeholder="D:\\data\\notes.db">
            <button type="button" class="tb-btn" id="dbf-pick" title="浏览…" aria-label="浏览">${IC.folder}</button>
          </div>
          <label class="dbf-check"><input type="checkbox" id="dbf-create"> 文件不存在时自动新建空库</label>
        </div>
        <div id="dbf-mysql" class="hidden">
          <label class="m-label">主机</label><input id="dbf-host" type="text">
          <label class="m-label">端口</label><input id="dbf-port" type="number">
          <label class="m-label">用户</label><input id="dbf-user" type="text">
          <label class="m-label">密码</label><input id="dbf-pass" type="password" placeholder="${hasEncPwd ? '（已加密保存，留空保持不变）' : ''}">
          <label class="m-label">数据库</label><input id="dbf-db" type="text">
          <label class="dbf-check"><input type="checkbox" id="dbf-ssl"> 启用 SSL / TLS 加密连接</label>
        </div>
        <label class="dbf-check"><input type="checkbox" id="dbf-readonly"> 只读模式（阻止写入/删除，防止误改生产库）</label>
        <div id="dbf-test-msg" class="dbf-test-msg hidden"></div>
      </div>
      <div class="m-foot">
        <button type="button" class="tb-btn" id="dbf-test" style="margin-right:auto">测试连接</button>
        <button class="tb-btn m-cancel" id="dbf-cancel">取消</button>
        <button class="tb-btn m-ok" id="dbf-save">保存并连接</button>
      </div>`;
    Modal.show(box);
    const $ = (s) => box.querySelector(s);
    $('#dbf-type').value = c.type;
    const syncType = () => {
      const t = $('#dbf-type').value;
      $('#dbf-sqlite').classList.toggle('hidden', t !== 'sqlite');
      $('#dbf-mysql').classList.toggle('hidden', !(t === 'mysql' || t === 'postgres'));
      // 切换类型时同步默认端口（用户没改过的情况下）
      const portEl = $('#dbf-port');
      if (t === 'postgres' && (Number(portEl.value) || 0) === 3306) portEl.value = 5432;
      if (t === 'mysql' && (Number(portEl.value) || 0) === 5432) portEl.value = 3306;
    };
    $('#dbf-type').onchange = syncType;
    syncType();
    $('#dbf-name').value = c.name || '';
    $('#dbf-file').value = c.file || '';
    $('#dbf-host').value = c.host || '';
    $('#dbf-port').value = c.port || (c.type === 'postgres' ? 5432 : 3306);
    $('#dbf-user').value = c.user || '';
    $('#dbf-pass').value = hasEncPwd ? '' : (c.password || '');
    $('#dbf-db').value = c.database || '';
    $('#dbf-ssl').checked = !!c.ssl;
    $('#dbf-readonly').checked = !!c.readOnly;
    $('#dbf-create').checked = !!c.createIfMissing;

    const collectCfg = async (forSave) => {
      const rawPwd = $('#dbf-pass').value;
      let password = rawPwd === '' && hasEncPwd ? c.password : rawPwd;
      if (forSave && password && !password.startsWith('enc:') && B() && typeof B().encryptSecret === 'function') {
        try {
          const er = await B().encryptSecret(password);
          if (er && er.ok && er.data) password = er.data;
        } catch {}
      }
      const type = $('#dbf-type').value;
      return {
        ...(c.id ? { id: c.id } : {}),
        type,
        name: $('#dbf-name').value.trim(),
        file: $('#dbf-file').value.trim(),
        host: $('#dbf-host').value.trim(),
        port: Number($('#dbf-port').value) || (type === 'postgres' ? 5432 : 3306),
        user: $('#dbf-user').value.trim(),
        password,
        database: $('#dbf-db').value.trim(),
        ssl: !!$('#dbf-ssl').checked,
        readOnly: !!$('#dbf-readonly').checked,
        createIfMissing: !!$('#dbf-create').checked,
      };
    };

    $('#dbf-parse-uri').onclick = () => {
      const parsed = parseConnUri($('#dbf-uri').value);
      if (!parsed) { MI.toast('无法识别连接串，请检查格式（如 postgres:// 或 mysql://）', 'err'); return; }
      $('#dbf-type').value = parsed.type;
      syncType();
      if (parsed.type === 'sqlite') {
        $('#dbf-file').value = parsed.file || '';
      } else {
        $('#dbf-host').value = parsed.host || '127.0.0.1';
        $('#dbf-port').value = parsed.port || (parsed.type === 'postgres' ? 5432 : 3306);
        $('#dbf-user').value = parsed.user || '';
        $('#dbf-pass').value = parsed.password || '';
        $('#dbf-db').value = parsed.database || '';
        $('#dbf-ssl').checked = !!parsed.ssl;
      }
      MI.toast('已解析连接串并填充表单', 'ok');
    };
    $('#dbf-pick').onclick = async () => {
      const r = await window.myIDE.fs.pickFile('选择 SQLite 数据库文件',
        [{ name: 'SQLite 数据库', extensions: ['db', 'sqlite', 'sqlite3', 'db3'] }, { name: '所有文件', extensions: ['*'] }]);
      if (r) $('#dbf-file').value = r;
    };
    $('#dbf-test').onclick = async () => {
      const cfg = await collectCfg(false);
      const msg = $('#dbf-test-msg');
      msg.className = 'dbf-test-msg';
      msg.textContent = '正在测试连接…';
      if (cfg.type === 'sqlite' && !cfg.file) { msg.className = 'dbf-test-msg err'; msg.textContent = '请先填写 SQLite 文件路径'; return; }
      if ((cfg.type === 'mysql' || cfg.type === 'postgres') && !cfg.database) { msg.className = 'dbf-test-msg err'; msg.textContent = '请先填写数据库名'; return; }
      const b = B();
      if (!b || typeof b.test !== 'function') { msg.className = 'dbf-test-msg err'; msg.textContent = '当前环境不支持测试连接'; return; }
      const r = await b.test(cfg);
      if (r && r.ok) {
        msg.className = 'dbf-test-msg ok';
        msg.textContent = '连接成功 · ' + (r.data?.serverInfo || cfg.type) + '（' + (r.data?.latencyMs ?? 0) + ' ms）';
      } else {
        msg.className = 'dbf-test-msg err';
        msg.textContent = '连接失败：' + ((r && r.error) || '未知错误');
      }
    };
    const done = () => Modal.hide();
    $('#dbf-cancel').onclick = done;
    $('#dbf-x').onclick = done;
    $('#dbf-save').onclick = async () => {
      const cfg = await collectCfg(true);
      if (cfg.type === 'sqlite' && !cfg.file) { MI.toast('请填写 SQLite 文件路径', 'err'); return; }
      if ((cfg.type === 'mysql' || cfg.type === 'postgres') && !cfg.database) { MI.toast('请填写数据库名', 'err'); return; }
      if (!cfg.name) cfg.name = cfg.type === 'sqlite' ? pathBase(cfg.file) : (cfg.user + '@' + cfg.host + '/' + cfg.database);
      // 保存
      if (idx >= 0) conns[idx] = cfg; else conns.push(cfg);
      saveConns();
      done();
      await doConnect(cfg);
    };
  }

  function pathBase(p) {
    return String(p || '').split(/[\\/]/).pop() || 'SQLite';
  }

  // ---------- 连接 / 断开 ----------
  async function doConnect(cfg) {
    if(!cfg.id){cfg.id=crypto.randomUUID();saveConns();}
    const r = await call('connect', cfg);
    if (!r) return;
    connId = r.id;
    connCfg = cfg;
    page = 1; curTable = null; selRows.clear();
    allTables = []; tableFilter = ''; internalTablesOpen = false;
    sortCol = ''; sortDir = ''; filterCol = ''; filterText = '';
    lastGridData = null; inspector = { open: false, ri: -1, col: '' };
    const tf = document.getElementById('db-table-filter');
    if (tf) tf.value = '';
    document.getElementById('db-table-filter-clear')?.classList.add('hidden');
    schema = { tables: [], cols: {} }; // SQL 补全缓存随连接重置
    renderConnBar();
    renderTables();
  }

  async function doDisconnect() {
    if (connId) await call('close', connId);
    connId = null; connCfg = null; curTable = null;
    allTables = []; tableFilter = ''; internalTablesOpen = false;
    sortCol = ''; sortDir = ''; filterCol = ''; filterText = '';
    lastGridData = null; inspector = { open: false, ri: -1, col: '' };
    const tf = document.getElementById('db-table-filter');
    if (tf) tf.value = '';
    document.getElementById('db-table-filter-clear')?.classList.add('hidden');
    schema = { tables: [], cols: {} };
    if (erOnMove) { window.removeEventListener('mousemove', erOnMove); erOnMove = null; }
    if (erOnUp) { window.removeEventListener('mouseup', erOnUp); erOnUp = null; }
    document.getElementById('db-tables').innerHTML = dbEmptyHtml('尚未连接数据库', '连接数据库后此处显示表列表');
    document.getElementById('db-data').innerHTML = '<div class="db-hint">选择左侧表查看数据</div>';
    document.getElementById('db-ddl').innerHTML = '<div class="db-hint">选择左侧表查看结构</div>';
    renderConnBar();
  }

  // ---------- 表列表（支持搜索过滤 + SQLite FTS/内部表自动分组 + 右键菜单） ----------
  const isInternalTable = (name) => /(_fts(_(config|data|docsize|idx|content))?|^sqlite_)/i.test(String(name || ''));

  function showDbCtxMenu(x, y, items) {
    const menu = document.getElementById('ctx-menu');
    if (!menu) return;
    window.App?.resetCtxMenu?.();
    menu.innerHTML = '';
    for (const it of items) {
      if (it.sep) {
        const s = document.createElement('div');
        s.className = 'ctx-sep';
        menu.appendChild(s);
        continue;
      }
      const d = document.createElement('div');
      d.className = 'ctx-item' + (it.danger ? ' danger' : '');
      d.textContent = it.label;
      d.onclick = () => { menu.classList.add('hidden'); it.run(); };
      menu.appendChild(d);
    }
    menu.classList.remove('hidden');
    const mw = menu.offsetWidth || 180, mh = menu.offsetHeight || 160;
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - mw - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - mh - 8)) + 'px';
  }

  function paintTableList() {
    const el = document.getElementById('db-tables');
    if (!el) return;
    el.innerHTML = '';
    if (!allTables.length) {
      el.innerHTML = dbEmptyHtml('数据库中没有表', '可执行 CREATE TABLE 或切换连接');
      return;
    }
    const q = tableFilter.trim().toLowerCase();
    const matched = q ? allTables.filter((t) => t.name.toLowerCase().includes(q)) : allTables;
    if (!matched.length) {
      el.innerHTML = dbEmptyHtml('未找到匹配的数据表', '尝试清空或更换搜索关键词');
      return;
    }
    const biz = [], internal = [];
    for (const t of matched) {
      if (isInternalTable(t.name)) internal.push(t);
      else biz.push(t);
    }
    const makeRow = (t) => {
      const row = document.createElement('div');
      row.className = 'db-table-item' + (t.name === curTable ? ' active' : '');
      row.dataset.table = t.name;
      row.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.4" y="2.6" width="11.2" height="10.8" rx="1.4"/><path d="M2.4 6.2h11.2M6.8 6.2v7.2"/></svg>';
      const nm = document.createElement('span');
      nm.className = 'db-table-name';
      nm.textContent = t.name;
      row.appendChild(nm);
      if (t.approx != null) {
        const cnt = document.createElement('span');
        cnt.className = 'db-table-approx';
        cnt.textContent = String(t.approx);
        row.appendChild(cnt);
      }
      row.title = t.name + (t.approx != null ? '（约 ' + t.approx + ' 行）' : '');
      row.onclick = () => openTable(t.name);
      row.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        showDbCtxMenu(e.clientX, e.clientY, [
          { label: '打开数据', run: () => openTable(t.name) },
          { label: '查看结构 (DDL)', run: () => { curTable = t.name; switchTab('ddl'); } },
          { sep: true },
          { label: '复制表名', run: () => { MI.copyText(t.name); MI.toast('已复制表名 ' + t.name, 'ok'); } },
          { label: '导出为 CSV', run: () => { curTable = t.name; exportCsv('csv'); } },
          { label: '刷新表列表', run: () => renderTables() },
        ]);
      };
      return row;
    };

    const primaryList = biz.length ? biz : internal;
    primaryList.forEach((t) => el.appendChild(makeRow(t)));

    if (biz.length && internal.length) {
      const open = !!q || internalTablesOpen;
      const head = document.createElement('button');
      head.type = 'button';
      head.className = 'db-internal-toggle' + (open ? ' open' : '');
      head.innerHTML = '<span class="db-it-caret">' + (open ? '▾' : '▸') + '</span><span>内部 / 索引表</span><span class="db-it-cnt">' + internal.length + '</span>';
      head.onclick = () => {
        internalTablesOpen = !open;
        paintTableList();
      };
      el.appendChild(head);
      if (open) {
        const grp = document.createElement('div');
        grp.className = 'db-internal-group';
        internal.forEach((t) => grp.appendChild(makeRow(t)));
        el.appendChild(grp);
      }
    }
  }

  async function renderTables() {
    if (!connId) return;
    const el = document.getElementById('db-tables');
    el.innerHTML = dbEmptyHtml('正在加载表列表…');
    const list = await call('tables', connId);
    if (!list) { allTables = []; el.replaceChildren(); return; }
    allTables = list;
    paintTableList();
  }

  // ---------- 打开表（数据页） ----------
  async function openTable(name) {
    curTable = name;
    page = 1;
    sortCol = '';
    sortDir = '';
    filterCol = '';
    filterText = '';
    selRows.clear();
    inspector = { open: false, ri: -1, col: '' };
    switchTab('data');
    document.querySelectorAll('#db-tables .db-table-item').forEach((row) => {
      row.classList.toggle('active', row.dataset.table === name);
    });
    await loadData();
  }

  function currentSelectOpts() {
    const opts = {};
    if (sortCol) { opts.sortCol = sortCol; opts.sortDir = sortDir || 'asc'; }
    if (filterText.trim()) {
      opts.filterText = filterText.trim();
      if (filterCol) opts.filterCol = filterCol;
    }
    return opts;
  }

  async function loadData() {
    if (!connId || !curTable) return;
    const el = document.getElementById('db-data');
    if (!lastGridData || lastGridData.table !== curTable) {
      el.innerHTML = '<div class="db-hint">加载中…</div>';
    }
    const opts = currentSelectOpts();
    const hasOpts = Object.keys(opts).length > 0;
    const r = hasOpts
      ? await call('select', connId, curTable, page, pageSize, opts)
      : await call('select', connId, curTable, page, pageSize);
    if (!r) { el.replaceChildren(); return; }
    curCols = (r.columns || []).filter((c) => c !== '__rid').map((c) => ({ name: c }));
    curPk = r.pk || [];
    total = Number(r.total) || 0;
    lastGridData = { table: curTable, columns: r.columns || [], rows: r.rows || [] };
    if (inspector.open && (inspector.ri < 0 || inspector.ri >= lastGridData.rows.length || !lastGridData.columns.includes(inspector.col))) {
      inspector.ri = lastGridData.rows.length ? 0 : -1;
      inspector.col = curCols[0]?.name || '';
    }
    renderGrid(r);
  }

  function sqlValLiteral(v) {
    if (v === null || v === undefined) return 'NULL';
    if (typeof v === 'number' || typeof v === 'bigint') return String(v);
    return "'" + String(v).replace(/'/g, "''") + "'";
  }

  function rowToInsertSql(table, cols, row) {
    const q = (n) => (connCfg?.type === 'mysql' ? '`' + String(n).replace(/`/g, '``') + '`' : '"' + String(n).replace(/"/g, '""') + '"');
    const cleanCols = cols.filter((c) => c !== '__rid');
    return 'INSERT INTO ' + q(table) + ' (' + cleanCols.map(q).join(', ') + ') VALUES (' + cleanCols.map((c) => sqlValLiteral(row[c])).join(', ') + ');';
  }

  function tryParseJson(v) {
    if (typeof v !== 'string') return null;
    const s = v.trim();
    if (!s || (s[0] !== '{' && s[0] !== '[')) return null;
    try { return JSON.parse(s); } catch { return null; }
  }

  function openInspector(ri, col, focusEditor = false) {
    inspector = { open: true, ri, col };
    if (lastGridData) renderGrid({ columns: lastGridData.columns, rows: lastGridData.rows });
    if (focusEditor) {
      const ta = document.querySelector('#db-data .db-insp-editor');
      if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
    }
  }

  function renderGrid(r) {
    const el = document.getElementById('db-data');
    el.innerHTML = '';
    const visCols = (r.columns || []).filter((c) => c !== '__rid');
    const widths = colWidths[curTable] || (colWidths[curTable] = Object.create(null));

    // 表头信息 + 行操作
    const isRo = !!(connCfg && connCfg.readOnly);
    const head = document.createElement('div');
    head.className = 'db-grid-bar';
    const filterBadge = filterText.trim() ? `<span class="db-active-pill">已筛选</span>` : '';
    const roBadge = isRo ? `<span class="db-ro-pill" title="只读连接已阻止写入">${IC.lock} 只读</span>` : '';
    head.innerHTML = `
      <span class="db-grid-title">${escapeHtml(curTable)}</span>
      <span class="db-grid-sub">${total} 行 · 主键：${escapeHtml(curPk.filter((k) => k !== '__rid').join(', ')) || '（无，按 rowid 定位）'}</span>
      ${roBadge}${filterBadge}
      <span class="spacer"></span>
      <button type="button" class="vt-btn" id="db-add-row" title="插入一行（表单填写）"${isRo ? ' disabled' : ''}>${IC.plus} 行</button>
      <button type="button" class="vt-btn" id="db-del-row" title="删除勾选的行"${isRo ? ' disabled' : ''}>${IC.minus} 行</button>
      <button type="button" class="vt-btn${inspector.open ? ' active' : ''}" id="db-toggle-insp" title="展开/收起右侧长文本与 JSON 值检查器">${IC.inspect} 详情</button>
      <button type="button" class="vt-btn" id="db-import-csv" title="从 CSV 文件导入数据（首行须为表头）"${isRo ? ' disabled' : ''}>${IC.imp} 导入</button>
      <button type="button" class="vt-btn" id="db-export-csv" title="导出当前表全部数据为 CSV（Excel 直开）">${IC.exp} CSV</button>
      <button type="button" class="vt-btn" id="db-export-json" title="导出为 JSON 数组文件">${IC.exp} JSON</button>
      <button type="button" class="vt-btn" id="db-export-sql" title="导出为 SQL INSERT 语句（可重放）">${IC.exp} SQL</button>
      <button type="button" class="vt-btn" id="db-refresh" title="刷新当前页" aria-label="刷新当前页">${IC.refresh}</button>`;
    el.appendChild(head);

    // 快捷筛选栏（按列 / 全列关键词过滤 + 一键重置）
    const fbar = document.createElement('div');
    fbar.className = 'db-filter-bar';
    fbar.innerHTML = `
      <select id="db-filter-col" aria-label="筛选列" title="选择筛选列">
        <option value="">全部列</option>
        ${visCols.map((c) => `<option value="${escapeHtml(c)}" ${c === filterCol ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
      </select>
      <span class="db-filter-input-wrap">
        ${IC.search}
        <input id="db-filter-text" type="text" value="${escapeHtml(filterText)}" placeholder="按关键词筛选当前表…（Enter 查询，Esc 清空）" spellcheck="false" autocomplete="off" aria-label="筛选关键词">
      </span>
      <button type="button" class="vt-btn" id="db-filter-apply">筛选</button>
      ${(filterText.trim() || sortCol) ? '<button type="button" class="vt-btn" id="db-filter-reset" title="清空筛选与排序">重置</button>' : ''}`;
    el.appendChild(fbar);

    // 主体分栏：左侧数据网格 + 右侧可选长文本/JSON 检查器
    const split = document.createElement('div');
    split.className = 'db-data-split';
    const wrap = document.createElement('div');
    wrap.className = 'db-grid-wrap';

    let cbAll = null;
    const syncCbAll = () => {
      if (!cbAll) return;
      const n = r.rows.length;
      cbAll.checked = n > 0 && selRows.size === n;
      cbAll.indeterminate = selRows.size > 0 && selRows.size < n;
    };

    if (!r.rows.length) {
      wrap.innerHTML = filterText.trim()
        ? '<div class="db-hint">当前筛选条件下没有匹配数据（点击上方「重置」查看全部）</div>'
        : '<div class="db-hint">表中没有数据（点击右上「行」插入）</div>';
    } else {
      const table = document.createElement('table');
      table.className = 'db-grid';
      const thead = document.createElement('thead');
      const hr = document.createElement('tr');
      const thCb = document.createElement('th');
      thCb.className = 'db-cb';
      cbAll = document.createElement('input');
      cbAll.type = 'checkbox';
      cbAll.id = 'db-cb-all';
      cbAll.title = '全选 / 取消本页所有行';
      cbAll.setAttribute('aria-label', '全选本页');
      cbAll.onchange = () => {
        selRows.clear();
        if (cbAll.checked) r.rows.forEach((_, i) => selRows.add(i));
        tbody.querySelectorAll('tr').forEach((tr, i) => {
          const on = selRows.has(i);
          tr.classList.toggle('sel', on);
          const c = tr.querySelector('.db-cb input');
          if (c) c.checked = on;
        });
        syncCbAll();
      };
      thCb.appendChild(cbAll);
      hr.appendChild(thCb);

      (r.columns || []).forEach((c) => {
        const th = document.createElement('th');
        th.dataset.col = c;
        if (curPk.includes(c)) th.classList.add('db-pk');
        if (c !== '__rid') th.classList.add('db-sortable');
        if (widths[c]) { th.style.width = widths[c] + 'px'; th.style.maxWidth = widths[c] + 'px'; }
        const label = document.createElement('span');
        label.className = 'db-th-label';
        label.textContent = c;
        th.appendChild(label);
        if (sortCol === c && sortDir) {
          th.dataset.sortDir = sortDir;
          const ind = document.createElement('span');
          ind.className = 'db-sort-ind';
          ind.textContent = sortDir === 'asc' ? '▲' : '▼';
          th.appendChild(ind);
        }
        if (c !== '__rid') {
          th.title = '点击按 ' + c + ' 排序（升序 / 降序 / 取消）；拖动右缘调整列宽';
          th.onclick = (e) => {
            if (e.target.closest('.db-col-resizer')) return;
            if (sortCol !== c) { sortCol = c; sortDir = 'asc'; }
            else if (sortDir === 'asc') { sortDir = 'desc'; }
            else { sortCol = ''; sortDir = ''; }
            page = 1;
            selRows.clear();
            loadData();
          };
          const resizer = document.createElement('span');
          resizer.className = 'db-col-resizer';
          resizer.title = '拖动调整列宽，双击恢复默认';
          resizer.onclick = (e) => e.stopPropagation();
          resizer.ondblclick = (e) => {
            e.stopPropagation();
            delete widths[c];
            renderGrid(r);
          };
          resizer.onmousedown = (e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            const startX = e.clientX;
            const startW = th.getBoundingClientRect().width || 120;
            const colIdx = [...hr.children].indexOf(th);
            resizer.classList.add('dragging');
            document.body.style.cursor = 'col-resize';
            const applyW = (w) => {
              const px = Math.max(56, Math.min(960, Math.round(w)));
              widths[c] = px;
              th.style.width = px + 'px';
              th.style.maxWidth = px + 'px';
              for (const tr of tbody.rows) {
                const cell = tr.cells[colIdx];
                if (cell) { cell.style.width = px + 'px'; cell.style.maxWidth = px + 'px'; }
              }
            };
            const onMove = (ev) => applyW(startW + (ev.clientX - startX));
            const onUp = () => {
              resizer.classList.remove('dragging');
              document.body.style.cursor = '';
              window.removeEventListener('mousemove', onMove);
              window.removeEventListener('mouseup', onUp);
            };
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
          };
          th.appendChild(resizer);
        }
        hr.appendChild(th);
      });
      thead.appendChild(hr);
      table.appendChild(thead);
      const tbody = document.createElement('tbody');
      r.rows.forEach((row, ri) => {
        const tr = document.createElement('tr');
        tr.dataset.ri = ri;
        if (selRows.has(ri)) tr.classList.add('sel');
        const td = document.createElement('td');
        td.className = 'db-cb';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = selRows.has(ri);
        cb.onclick = (e) => {
          e.stopPropagation();
          cb.checked ? selRows.add(ri) : selRows.delete(ri);
          tr.classList.toggle('sel', cb.checked);
          syncCbAll();
        };
        td.appendChild(cb);
        tr.appendChild(td);
        (r.columns || []).forEach((c) => {
          const t = document.createElement('td');
          t.dataset.col = c;
          if (widths[c]) { t.style.width = widths[c] + 'px'; t.style.maxWidth = widths[c] + 'px'; }
          const v = row[c];
          const strVal = v === null || v === undefined ? 'NULL' : String(v);
          t.textContent = strVal;
          if (v === null || v === undefined) t.classList.add('db-null');
          if (inspector.open && inspector.ri === ri && inspector.col === c) t.classList.add('db-cell-active');
          if (c !== '__rid') {
            t.onclick = (e) => {
              e.stopPropagation();
              if (inspector.open) {
                inspector.ri = ri;
                inspector.col = c;
                renderGrid(r);
              } else {
                const on = !selRows.has(ri);
                on ? selRows.add(ri) : selRows.delete(ri);
                tr.classList.toggle('sel', on);
                cb.checked = on;
                syncCbAll();
              }
            };
            t.ondblclick = (e) => {
              e.stopPropagation();
              // 只读模式或长文本 / 多行 / JSON 直接在右侧检查器展开查看/编辑
              if (isRo || (typeof v === 'string' && (v.length > 80 || v.includes('\n') || tryParseJson(v) !== null))) {
                openInspector(ri, c, !isRo);
              } else {
                editCell(t, row, c);
              }
            };
            t.oncontextmenu = (e) => {
              e.preventDefault();
              e.stopPropagation();
              showDbCtxMenu(e.clientX, e.clientY, [
                { label: '查看 / 编辑完整值', run: () => openInspector(ri, c, true) },
                { sep: true },
                { label: '复制单元格值', run: () => { MI.copyText(v === null || v === undefined ? '' : String(v)); MI.toast('已复制单元格值', 'ok'); } },
                { label: '复制整行 (JSON)', run: () => {
                  const clean = {};
                  visCols.forEach((k) => { clean[k] = row[k]; });
                  MI.copyText(JSON.stringify(clean, null, 2));
                  MI.toast('已复制整行 JSON', 'ok');
                } },
                { label: '复制为 INSERT SQL', run: () => { MI.copyText(rowToInsertSql(curTable, r.columns || [], row)); MI.toast('已复制 INSERT 语句', 'ok'); } },
                { sep: true },
                { label: '设为 NULL', danger: true, run: async () => {
                  const pkVals = curPk.map((k) => (k === '__rid' ? row.__rid : row[k]));
                  const res = await call('updateCell', connId, curTable, curPk, pkVals, c, null);
                  if (res) loadData();
                } },
              ]);
            };
          }
          tr.appendChild(t);
        });
        tr.onclick = () => {
          const on = !selRows.has(ri);
          on ? selRows.add(ri) : selRows.delete(ri);
          tr.classList.toggle('sel', on);
          cb.checked = on;
          syncCbAll();
        };
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      wrap.appendChild(table);
      syncCbAll();
    }
    split.appendChild(wrap);

    // 右侧值检查器与多行/JSON 编辑器抽屉
    if (inspector.open) {
      const panel = document.createElement('aside');
      panel.className = 'db-inspector';
      const hasRow = inspector.ri >= 0 && inspector.ri < r.rows.length && inspector.col;
      if (!hasRow) {
        panel.innerHTML = `
          <div class="db-insp-head">
            <strong>单元格详情</strong>
            <button type="button" class="vt-btn db-insp-close" title="关闭详情面板" aria-label="关闭详情面板">${IC.close}</button>
          </div>
          <div class="db-hint">点击左侧任意单元格查看或编辑完整内容</div>`;
        panel.querySelector('.db-insp-close').onclick = () => { inspector.open = false; renderGrid(r); };
      } else {
        const row = r.rows[inspector.ri];
        const col = inspector.col;
        const rawVal = row[col];
        let isNull = rawVal === null || rawVal === undefined;
        const parsedJson = tryParseJson(rawVal);
        const pkSummary = curPk.map((k) => (k === '__rid' ? 'rowid=' + row.__rid : k + '=' + row[k])).join(', ');
        panel.innerHTML = `
          <div class="db-insp-head">
            <span class="db-insp-col" title="${escapeHtml(col)}">${escapeHtml(col)}</span>
            ${pkSummary ? `<span class="db-insp-pk" title="${escapeHtml(pkSummary)}">${escapeHtml(pkSummary)}</span>` : ''}
            ${parsedJson !== null ? '<span class="db-insp-badge">JSON</span>' : ''}
            <button type="button" class="vt-btn db-insp-close" title="关闭详情面板" aria-label="关闭详情面板">${IC.close}</button>
          </div>
          <div class="db-insp-bar">
            ${parsedJson !== null ? `<button type="button" class="vt-btn" id="db-insp-fmt" title="格式化 JSON 文本">${IC.braces} 格式化</button>` : ''}
            <button type="button" class="vt-btn${isNull ? ' active' : ''}" id="db-insp-null" title="切换为 SQL NULL">NULL</button>
            <button type="button" class="vt-btn" id="db-insp-copy" title="复制当前值">${IC.copy} 复制</button>
            <button type="button" class="vt-btn" id="db-insp-copy-row" title="复制整行 JSON">整行</button>
          </div>
          <textarea class="db-insp-editor" spellcheck="false" aria-label="单元格完整内容"></textarea>
          <div class="db-insp-foot">
            <span class="db-insp-meta"></span>
            <button type="button" class="vt-btn" id="db-insp-reset">还原</button>
            <button type="button" class="tb-btn m-ok" id="db-insp-save" title="Ctrl+Enter 保存">保存修改</button>
          </div>`;
        const ta = panel.querySelector('.db-insp-editor');
        const meta = panel.querySelector('.db-insp-meta');
        const nullBtn = panel.querySelector('#db-insp-null');
        const syncMeta = () => {
          meta.textContent = isRo ? '只读模式（仅查看）' : (isNull ? 'NULL' : `${ta.value.length} 字符 · Ctrl+Enter 保存`);
          ta.disabled = isNull;
          ta.readOnly = isRo;
          ta.placeholder = isNull ? '当前值为 NULL（取消上方 NULL 按钮即可输入）' : '输入单元格内容…';
          nullBtn.classList.toggle('active', isNull);
          nullBtn.disabled = isRo;
          panel.querySelector('#db-insp-save').disabled = isRo;
          panel.querySelector('#db-insp-reset').disabled = isRo;
        };
        ta.value = isNull ? '' : String(rawVal);
        syncMeta();
        ta.oninput = syncMeta;
        nullBtn.onclick = () => { isNull = !isNull; syncMeta(); if (!isNull) ta.focus(); };
        const fmtBtn = panel.querySelector('#db-insp-fmt');
        if (fmtBtn) {
          fmtBtn.onclick = () => {
            const p = tryParseJson(ta.value);
            if (p !== null) { ta.value = JSON.stringify(p, null, 2); isNull = false; syncMeta(); }
            else MI.toast('当前内容不是合法 JSON', 'err');
          };
        }
        panel.querySelector('#db-insp-copy').onclick = () => {
          MI.copyText(isNull ? '' : ta.value);
          MI.toast('已复制单元格内容', 'ok');
        };
        panel.querySelector('#db-insp-copy-row').onclick = () => {
          const clean = {};
          visCols.forEach((k) => { clean[k] = row[k]; });
          MI.copyText(JSON.stringify(clean, null, 2));
          MI.toast('已复制整行 JSON', 'ok');
        };
        panel.querySelector('#db-insp-reset').onclick = () => {
          isNull = rawVal === null || rawVal === undefined;
          ta.value = isNull ? '' : String(rawVal);
          syncMeta();
        };
        const doSave = async () => {
          const nextVal = isNull ? null : ta.value;
          const pkVals = curPk.map((k) => (k === '__rid' ? row.__rid : row[k]));
          const res = await call('updateCell', connId, curTable, curPk, pkVals, col, nextVal);
          if (!res) return;
          MI.toast('已更新 ' + col, 'ok');
          await loadData();
        };
        panel.querySelector('#db-insp-save').onclick = doSave;
        ta.onkeydown = (e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); doSave(); }
          if (e.key === 'Escape') { e.preventDefault(); inspector.open = false; renderGrid(r); }
        };
        panel.querySelector('.db-insp-close').onclick = () => { inspector.open = false; renderGrid(r); };
      }
      split.appendChild(panel);
    }
    el.appendChild(split);

    // 分页
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const bar = document.createElement('div');
    bar.className = 'db-pager';
    bar.innerHTML = `
      <button type="button" class="vt-btn" id="db-pg-first" title="首页" aria-label="首页">${IC.first}</button>
      <button type="button" class="vt-btn" id="db-pg-prev" title="上一页" aria-label="上一页">${IC.prev}</button>
      <span class="db-pg-info"><input id="db-pg-num" type="number" min="1" max="${pages}" value="${page}"> / ${pages}</span>
      <button type="button" class="vt-btn" id="db-pg-next" title="下一页" aria-label="下一页">${IC.next}</button>
      <button type="button" class="vt-btn" id="db-pg-last" title="末页" aria-label="末页">${IC.last}</button>
      <select id="db-pg-size" title="每页行数">
        ${[20, 50, 100, 200].map((n) => `<option value="${n}" ${n === pageSize ? 'selected' : ''}>${n} 行/页</option>`).join('')}
      </select>
      <span class="db-pg-total">共 ${total} 行</span>`;
    el.appendChild(bar);

    // 事件绑定
    const applyFilter = () => {
      filterCol = fbar.querySelector('#db-filter-col').value;
      filterText = fbar.querySelector('#db-filter-text').value;
      page = 1;
      selRows.clear();
      loadData();
    };
    fbar.querySelector('#db-filter-apply').onclick = applyFilter;
    fbar.querySelector('#db-filter-col').onchange = () => { if (fbar.querySelector('#db-filter-text').value.trim()) applyFilter(); };
    fbar.querySelector('#db-filter-text').onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); applyFilter(); }
      if (e.key === 'Escape' && (filterText || e.target.value)) {
        e.preventDefault();
        filterCol = ''; filterText = ''; page = 1; selRows.clear(); loadData();
      }
    };
    const resetBtn = fbar.querySelector('#db-filter-reset');
    if (resetBtn) {
      resetBtn.onclick = () => {
        filterCol = ''; filterText = ''; sortCol = ''; sortDir = '';
        page = 1; selRows.clear(); loadData();
      };
    }

    const go = (p) => { page = Math.min(Math.max(1, p), pages); selRows.clear(); loadData(); };
    bar.querySelector('#db-pg-first').onclick = () => go(1);
    bar.querySelector('#db-pg-prev').onclick = () => go(page - 1);
    bar.querySelector('#db-pg-next').onclick = () => go(page + 1);
    bar.querySelector('#db-pg-last').onclick = () => go(pages);
    bar.querySelector('#db-pg-num').onkeydown = (e) => { if (e.key === 'Enter') go(Number(e.target.value) || 1); };
    bar.querySelector('#db-pg-size').onchange = (e) => { pageSize = Number(e.target.value); page = 1; loadData(); };
    head.querySelector('#db-refresh').onclick = () => loadData();
    head.querySelector('#db-del-row').onclick = deleteSelected;
    head.querySelector('#db-add-row').onclick = insertRowForm;
    head.querySelector('#db-toggle-insp').onclick = () => {
      if (inspector.open) {
        inspector.open = false;
        renderGrid(r);
      } else {
        openInspector(r.rows.length ? 0 : -1, visCols[0] || '');
      }
    };
    head.querySelector('#db-export-csv').onclick = () => exportCsv('csv');
    head.querySelector('#db-export-json').onclick = () => exportCsv('json');
    head.querySelector('#db-export-sql').onclick = () => exportCsv('sql');
    head.querySelector('#db-import-csv').onclick = () => importCsv();
  }

  // ---------- 单元格编辑（双击 → input，Enter 提交 / Esc 取消） ----------
  function editCell(td, row, col) {
    if (td.querySelector('input')) return;
    const old = row[col];
    const input = document.createElement('input');
    input.type = 'text';
    input.value = old === null || old === undefined ? '' : String(old);
    input.className = 'db-cell-edit';
    td.textContent = '';
    td.appendChild(input);
    input.focus();
    input.select();
    const cancel = () => { td.textContent = old === null || old === undefined ? 'NULL' : String(old); if (old == null) td.classList.add('db-null'); };
    const commit = async () => {
      let val = input.value;
      if (val === 'NULL') val = null;
      // 主键值数组（定位行）
      const pkVals = curPk.map((k) => (k === '__rid' ? row.__rid : row[k]));
      const r = await call('updateCell', connId, curTable, curPk, pkVals, col, val);
      if (!r) { cancel(); return; }
      loadData();
    };
    input.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); commit(); }
      if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    };
    input.onblur = cancel; // 失焦不提交（防误触丢数据，明确 Enter 才提交）
  }

  // ---------- 删除选中行 ----------
  async function deleteSelected() {
    if (!selRows.size) { MI.toast('先勾选要删除的行', 'err'); return; }
    const ok = await Modal.confirm('删除行', '确定删除选中的 ' + selRows.size + ' 行？\n此操作不可撤销。');
    if (!ok) return;
    // 沿用当前筛选/排序页数据取主键值，避免排序或筛选态下删错行
    const rows = (lastGridData && lastGridData.table === curTable && lastGridData.rows) || [];
    const pkRows = [...selRows]
      .filter((ri) => rows[ri])
      .map((ri) => curPk.map((k) => (k === '__rid' ? rows[ri].__rid : rows[ri][k])));
    if (!pkRows.length) return;
    const res = await call('deleteRows', connId, curTable, curPk, pkRows);
    if (!res) return;
    selRows.clear();
    loadData();
  }

  // ---------- 插入行（表单） ----------
  function insertRowForm() {
    if (!curTable) return;
    const cols = curCols.map((c) => c.name);
    const box = document.createElement('div');
    box.innerHTML = `
      <div class="m-head">插入行 → ${escapeHtml(curTable)} <button type="button" class="x" id="dbi-x" aria-label="关闭"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>
      <div class="m-body">
        <div class="db-insert-hint">留空的字段插入 NULL（自增主键可留空）</div>
        ${cols.map((c) => `
          <label class="m-label">${escapeHtml(c)}${curPk.includes(c) ? ' ' + IC.key : ''}</label>
          <input type="text" data-col="${escapeHtml(c)}" placeholder="">`).join('')}
      </div>
      <div class="m-foot">
        <button class="tb-btn m-cancel" id="dbi-cancel">取消</button>
        <button class="tb-btn m-ok" id="dbi-ok">插入</button>
      </div>`;
    Modal.show(box);
    const done = () => Modal.hide();
    box.querySelector('#dbi-cancel').onclick = done;
    box.querySelector('#dbi-x').onclick = done;
    box.querySelector('#dbi-ok').onclick = async () => {
      const inputs = [...box.querySelectorAll('input[data-col]')];
      const cols2 = [], vals = [];
      inputs.forEach((i) => {
        if (i.value !== '') { cols2.push(i.dataset.col); vals.push(i.value); }
      });
      if (!cols2.length) { MI.toast('至少填写一个字段', 'err'); return; }
      const r = await call('insertRow', connId, curTable, cols2, vals);
      if (!r) return;
      done();
      loadData();
    };
    setTimeout(() => { const f = box.querySelector('input[data-col]'); if (f) f.focus(); }, 50);
  }

  // ---------- SQL 编辑器（CM6：表名/列名自动补全，Ctrl+Enter 运行） ----------
  // Schema 缓存：连接后载表名；列名按表懒加载（补全首次触达某表时才查）
  let schema = { tables: [], cols: {} };
  let sqlCm = null; // CM 编辑器实例（不可用时回退 textarea）
  const SQL_KW = ['SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'CREATE', 'TABLE', 'DROP', 'ALTER', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'ON', 'GROUP', 'BY', 'ORDER', 'HAVING', 'LIMIT', 'OFFSET', 'AS', 'AND', 'OR', 'NOT', 'NULL', 'IS', 'IN', 'LIKE', 'DISTINCT', 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'UNION', 'ALL', 'PRIMARY', 'KEY', 'FOREIGN', 'REFERENCES', 'INDEX', 'VIEW', 'EXISTS', 'BETWEEN', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END'];

  async function ensureSchemaTables() {
    if (!connId || schema.tables.length) return;
    const list = await call('tables', connId);
    if (list) schema.tables = list.map((t) => t.name);
  }
  async function ensureCols(table) {
    if (!connId || schema.cols[table]) return;
    const r = await call('columns', connId, table);
    schema.cols[table] = (r || []).map((c) => c.name);
  }

  // 补全源：FROM/JOIN/INTO 后补表名；tbl. 后补列名；默认关键词+表名+文中已出现表的列
  async function sqlComplete(ctx) {
    await ensureSchemaTables();
    const word = ctx.matchBefore(/[\w.]+/);
    if (!word || (word.from === word.to && !ctx.explicit)) return null;
    const text = word.text;
    const dot = text.lastIndexOf('.');
    const before = ctx.state.doc.sliceString(0, word.from).toUpperCase();
    if (dot >= 0) { // 前缀是表名 → 补列
      const t = text.slice(0, dot).replace(/"/g, '');
      await ensureCols(t);
      return { from: word.from + dot + 1, options: (schema.cols[t] || []).map((c) => ({ label: c, type: 'property' })) };
    }
    if (/\b(FROM|JOIN|INTO|TABLE|UPDATE)\s+$/i.test(before)) {
      return { from: word.from, options: schema.tables.map((t) => ({ label: t, type: 'type' })) };
    }
    const options = SQL_KW.map((k) => ({ label: k, type: 'keyword' }))
      .concat(schema.tables.map((t) => ({ label: t, type: 'type' })));
    const docText = ctx.state.doc.toString();
    for (const t of schema.tables) {
      if (new RegExp('\\b' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(docText)) {
        await ensureCols(t);
        for (const c of schema.cols[t] || []) options.push({ label: c, type: 'property' });
      }
    }
    return { from: word.from, options };
  }

  // ---------- SQL 查询多标签 / 格式化 / 收藏 / 多语句执行 ----------
  const SQL_TABS_KEY = 'myide-db-sql-tabs';
  const SNIP_KEY = 'myide-db-sql-snippets';
  let sqlTabs = [{ id: 'q1', title: '查询 1', sql: '' }];
  let activeSqlTabId = 'q1';
  let sqlTabSeq = 2;

  function loadSqlTabs() {
    try {
      const saved = JSON.parse(localStorage.getItem(SQL_TABS_KEY) || 'null');
      if (Array.isArray(saved) && saved.length) {
        sqlTabs = saved.slice(0, 12).map((t, i) => ({
          id: String(t.id || ('q' + (i + 1))),
          title: String(t.title || ('查询 ' + (i + 1))),
          sql: String(t.sql || ''),
        }));
        activeSqlTabId = sqlTabs[0].id;
        sqlTabSeq = sqlTabs.length + 1;
        sqlText = sqlTabs[0].sql;
        return;
      }
    } catch {}
    sqlTabs = [{ id: 'q1', title: '查询 1', sql: sqlText || '' }];
    activeSqlTabId = 'q1';
    sqlTabSeq = 2;
  }
  function saveSqlTabs() {
    try { localStorage.setItem(SQL_TABS_KEY, JSON.stringify(sqlTabs)); } catch {}
  }
  function activeSqlTab() {
    return sqlTabs.find((t) => t.id === activeSqlTabId) || sqlTabs[0];
  }
  function paintSqlTabBar() {
    const bar = document.getElementById('db-sql-tabs');
    if (!bar) return;
    bar.innerHTML = '';
    for (const t of sqlTabs) {
      const el = document.createElement('div');
      el.className = 'db-sql-tab' + (t.id === activeSqlTabId ? ' active' : '');
      el.dataset.tid = t.id;
      const lbl = document.createElement('span');
      lbl.className = 'db-sql-tab-title';
      lbl.textContent = t.title;
      lbl.title = '双击重命名标签';
      el.appendChild(lbl);
      if (sqlTabs.length > 1) {
        const cls = document.createElement('button');
        cls.type = 'button';
        cls.className = 'db-sql-tab-x';
        cls.title = '关闭标签';
        cls.setAttribute('aria-label', '关闭标签');
        cls.textContent = '×';
        cls.onclick = (e) => {
          e.stopPropagation();
          closeSqlTab(t.id);
        };
        el.appendChild(cls);
      }
      el.onclick = () => selectSqlTab(t.id);
      lbl.ondblclick = (e) => {
        e.stopPropagation();
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'db-sql-tab-rename';
        inp.value = t.title;
        lbl.replaceWith(inp);
        inp.focus();
        inp.select();
        const commit = () => {
          const v = inp.value.trim();
          if (v) { t.title = v.slice(0, 28); saveSqlTabs(); }
          paintSqlTabBar();
        };
        inp.onkeydown = (ev) => {
          ev.stopPropagation();
          if (ev.key === 'Enter') { ev.preventDefault(); commit(); }
          if (ev.key === 'Escape') { ev.preventDefault(); paintSqlTabBar(); }
        };
        inp.onblur = commit;
      };
      bar.appendChild(el);
    }
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.id = 'db-sql-tab-add';
    addBtn.className = 'vt-btn';
    addBtn.title = '新建 SQL 查询标签';
    addBtn.setAttribute('aria-label', '新建 SQL 查询标签');
    addBtn.innerHTML = IC.plus;
    addBtn.onclick = () => addSqlTab('', '');
    bar.appendChild(addBtn);
  }
  function selectSqlTab(tid) {
    const cur = activeSqlTab();
    if (cur) cur.sql = sqlText;
    const next = sqlTabs.find((t) => t.id === tid);
    if (!next) return;
    activeSqlTabId = next.id;
    setSql(next.sql);
    saveSqlTabs();
    paintSqlTabBar();
  }
  function addSqlTab(initialSql = '', title = '') {
    const cur = activeSqlTab();
    if (cur) cur.sql = sqlText;
    const id = 'q' + (sqlTabSeq++) + '_' + Date.now().toString(36).slice(-3);
    const t = { id, title: title || ('查询 ' + (sqlTabs.length + 1)), sql: initialSql };
    sqlTabs.push(t);
    activeSqlTabId = id;
    setSql(initialSql);
    saveSqlTabs();
    paintSqlTabBar();
  }
  function closeSqlTab(tid) {
    if (sqlTabs.length <= 1) return;
    const idx = sqlTabs.findIndex((t) => t.id === tid);
    if (idx < 0) return;
    sqlTabs.splice(idx, 1);
    if (activeSqlTabId === tid) {
      const next = sqlTabs[Math.max(0, idx - 1)];
      activeSqlTabId = next.id;
      setSql(next.sql);
    }
    saveSqlTabs();
    paintSqlTabBar();
  }

  // 零依赖 SQL 格式化器（保护字符串字面量与注释，关键子句自动换行缩进）
  function formatSql(input) {
    const src = String(input || '');
    if (!src.trim()) return '';
    const tokens = [];
    let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (ch === "'" || ch === '"' || ch === '`') {
        const q = ch;
        let j = i + 1;
        while (j < src.length) {
          if (src[j] === '\\') { j += 2; continue; }
          if (src[j] === q) {
            if (src[j + 1] === q) { j += 2; continue; }
            j++; break;
          }
          j++;
        }
        tokens.push({ lit: true, text: src.slice(i, j) });
        i = j;
      } else if (ch === '-' && src[i + 1] === '-') {
        const nl = src.indexOf('\n', i);
        const end = nl < 0 ? src.length : nl;
        tokens.push({ lit: true, text: '\n' + src.slice(i, end).trim() + '\n' });
        i = end;
      } else if (ch === '/' && src[i + 1] === '*') {
        const end = src.indexOf('*/', i + 2);
        const stop = end < 0 ? src.length : end + 2;
        tokens.push({ lit: true, text: src.slice(i, stop) });
        i = stop;
      } else {
        let j = i + 1;
        while (j < src.length && !`'"\``.includes(src[j]) && !(src[j] === '-' && src[j + 1] === '-') && !(src[j] === '/' && src[j + 1] === '*')) j++;
        tokens.push({ lit: false, text: src.slice(i, j) });
        i = j;
      }
    }
    const KW_RE = /\b(select|from|where|left\s+outer\s+join|right\s+outer\s+join|full\s+outer\s+join|left\s+join|right\s+join|inner\s+join|cross\s+join|join|on|group\s+by|order\s+by|having|limit|offset|union\s+all|union|insert\s+into|values|update|set|delete\s+from|create\s+table|drop\s+table|alter\s+table|distinct|as|and|or|not|is\s+not\s+null|is\s+null|in|like|ilike|between|case|when|then|else|end|asc|desc|null)\b/gi;
    const NL_CLAUSES = /\s*\b(FROM|WHERE|LEFT OUTER JOIN|RIGHT OUTER JOIN|FULL OUTER JOIN|LEFT JOIN|RIGHT JOIN|INNER JOIN|CROSS JOIN|JOIN|GROUP BY|ORDER BY|HAVING|LIMIT|OFFSET|UNION ALL|UNION|SET|VALUES)\b/g;
    const out = tokens.map((tk) => {
      if (tk.lit) return tk.text;
      let s = tk.text.replace(/[ \t\r\n]+/g, ' ');
      s = s.replace(KW_RE, (m) => m.replace(/\s+/g, ' ').toUpperCase());
      s = s.replace(NL_CLAUSES, '\n$1');
      s = s.replace(/\s+\b(AND|OR)\b/g, '\n  $1');
      s = s.replace(/;\s*/g, ';\n\n');
      return s;
    }).join('');
    return out.split('\n').map((l) => l.replace(/[ \t]+$/g, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  // 按分号拆多条 SQL（跳过字符串字面量与注释中的分号）
  function splitSqlStatements(sql) {
    const src = String(sql || '');
    const list = [];
    let start = 0;
    let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (ch === "'" || ch === '"' || ch === '`') {
        const q = ch;
        i++;
        while (i < src.length) {
          if (src[i] === '\\') { i += 2; continue; }
          if (src[i] === q) {
            if (src[i + 1] === q) { i += 2; continue; }
            i++; break;
          }
          i++;
        }
      } else if (ch === '-' && src[i + 1] === '-') {
        const nl = src.indexOf('\n', i);
        i = nl < 0 ? src.length : nl + 1;
      } else if (ch === '/' && src[i + 1] === '*') {
        const end = src.indexOf('*/', i + 2);
        i = end < 0 ? src.length : end + 2;
      } else if (ch === ';') {
        const stmt = src.slice(start, i).trim();
        if (stmt) list.push(stmt);
        start = i + 1;
        i++;
      } else {
        i++;
      }
    }
    const tail = src.slice(start).trim();
    if (tail) list.push(tail);
    return list;
  }

  // ---------- 收藏 SQL 片段（localStorage 持久化） ----------
  function loadSnippets() {
    try { return JSON.parse(localStorage.getItem(SNIP_KEY) || '[]'); } catch { return []; }
  }
  function saveSnippets(list) {
    try { localStorage.setItem(SNIP_KEY, JSON.stringify(list.slice(0, 100))); } catch {}
  }
  function openSnippets() {
    const box = document.createElement('div');
    box.id = 'db-snip-box';
    const cur = currentSql();
    const defaultName = cur ? cur.replace(/\s+/g, ' ').slice(0, 28) : '';
    box.innerHTML = `
      <div class="m-head">SQL 收藏片段 <button type="button" class="x" id="dbs-x" aria-label="关闭">${IC.close}</button></div>
      <div class="m-body">
        <div class="db-snip-save-row">
          <input id="dbs-name" type="text" placeholder="片段名称（保存当前 SQL）" value="${escapeHtml(defaultName)}">
          <button type="button" class="tb-btn m-ok" id="dbs-add">收藏当前 SQL</button>
        </div>
        <input id="dbs-search" type="text" placeholder="搜索已收藏片段…" style="margin-top:8px">
        <div id="dbs-list" class="db-snip-list"></div>
      </div>`;
    Modal.show(box);
    box.querySelector('#dbs-x').onclick = () => Modal.hide();
    const paint = () => {
      const q = (box.querySelector('#dbs-search').value || '').trim().toLowerCase();
      const all = loadSnippets();
      const list = q ? all.filter((x) => x.name.toLowerCase().includes(q) || x.sql.toLowerCase().includes(q)) : all;
      const el = box.querySelector('#dbs-list');
      el.innerHTML = '';
      if (!list.length) {
        el.innerHTML = '<div class="db-hint" style="padding:18px 8px">暂无收藏片段</div>';
        return;
      }
      list.forEach((it) => {
        const row = document.createElement('div');
        row.className = 'qh-item db-snip-item';
        const short = it.sql.replace(/\s+/g, ' ').slice(0, 96);
        row.innerHTML = `<span class="db-snip-title">${escapeHtml(it.name)}</span>
          <span class="qh-sql">${escapeHtml(short)}</span>
          <button type="button" class="vt-btn db-snip-newtab" title="在新标签中打开">新标签</button>
          <button type="button" class="vt-btn db-snip-del" title="删除片段" aria-label="删除片段">${IC.close}</button>`;
        row.onclick = () => {
          setSql(it.sql);
          Modal.hide();
          if (tab !== 'sql') switchTab('sql');
        };
        row.querySelector('.db-snip-newtab').onclick = (e) => {
          e.stopPropagation();
          addSqlTab(it.sql, it.name);
          Modal.hide();
          if (tab !== 'sql') switchTab('sql');
        };
        row.querySelector('.db-snip-del').onclick = (e) => {
          e.stopPropagation();
          saveSnippets(loadSnippets().filter((x) => x.id !== it.id));
          paint();
        };
        el.appendChild(row);
      });
    };
    box.querySelector('#dbs-search').oninput = paint;
    box.querySelector('#dbs-add').onclick = () => {
      const sql = currentSql();
      if (!sql) { MI.toast('当前 SQL 为空，无法收藏', 'err'); return; }
      const name = box.querySelector('#dbs-name').value.trim() || sql.replace(/\s+/g, ' ').slice(0, 28);
      const list = loadSnippets();
      list.unshift({ id: 's' + Date.now().toString(36), name, sql, ts: Date.now() });
      saveSnippets(list);
      MI.toast('已收藏 SQL 片段：' + name, 'ok');
      paint();
    };
    paint();
  }

  // ---------- 查询历史（localStorage 持久化，上限 50 条） ----------
  const HIST_KEY = 'myide-db-sql-history';
  function loadHistory() {
    try { return JSON.parse(localStorage.getItem(HIST_KEY) || '[]'); } catch { return []; }
  }
  function saveHistoryEntry(sql, ok) {
    if (!sql) return;
    try {
      const h = loadHistory().filter((x) => x.sql !== sql); // 去重（最新在前）
      h.unshift({ sql, ts: Date.now(), ok: !!ok });
      localStorage.setItem(HIST_KEY, JSON.stringify(h.slice(0, 50)));
    } catch {}
  }

  // 取当前编辑器中的 SQL（选中片段优先）
  function currentSql() {
    if (sqlCm) {
      const sel = sqlCm.getSelection();
      const all = sqlCm.getValue();
      return (sel && sel.from !== sel.to ? all.slice(sel.from, sel.to) : all).trim();
    }
    const ta = document.getElementById('db-sql-input');
    if (!ta) return '';
    return (ta.value.slice(ta.selectionStart, ta.selectionEnd).trim() || ta.value.trim());
  }
  function setSql(text) {
    sqlText = text;
    const t = activeSqlTab();
    if (t) { t.sql = text; saveSqlTabs(); }
    if (sqlCm) sqlCm.setValue(text);
    else { const ta = document.getElementById('db-sql-input'); if (ta) ta.value = text; }
  }

  function openSqlCellDetail(col, val) {
    const parsed = tryParseJson(val);
    const display = val === null || val === undefined ? 'NULL' : (parsed !== null ? JSON.stringify(parsed, null, 2) : String(val));
    const box = document.createElement('div');
    box.className = 'db-cell-modal';
    box.innerHTML = `
      <div class="m-head">${escapeHtml(col)}${parsed !== null ? ' <span class="db-insp-badge">JSON</span>' : ''} <button type="button" class="x" id="dbcm-x" aria-label="关闭">${IC.close}</button></div>
      <div class="m-body"><pre class="db-ddl-pre" style="max-height:380px;margin:0"></pre></div>
      <div class="m-foot">
        <button type="button" class="tb-btn" id="dbcm-copy">${IC.copy} 复制</button>
        <button type="button" class="tb-btn m-ok" id="dbcm-ok">关闭</button>
      </div>`;
    box.querySelector('pre').textContent = display;
    Modal.show(box);
    box.querySelector('#dbcm-x').onclick = () => Modal.hide();
    box.querySelector('#dbcm-ok').onclick = () => Modal.hide();
    box.querySelector('#dbcm-copy').onclick = () => { MI.copyText(display); MI.toast('已复制单元格内容', 'ok'); };
  }

  async function exportQueryResult(r, fmt) {
    const b = B();
    if (!b || typeof b.exportRows !== 'function') { MI.toast('当前环境不支持导出查询结果', 'err'); return; }
    const ext = fmt === 'json' ? 'json' : 'csv';
    const name = fmt === 'json' ? 'JSON 文件' : 'CSV 文件';
    const file = await window.myIDE.fs.pickSave('导出查询结果 (' + ext.toUpperCase() + ')', 'query_result.' + ext,
      [{ name, extensions: [ext] }, { name: '所有文件', extensions: ['*'] }]);
    if (!file) return;
    const res = await call('exportRows', file, ext, r.columns || [], r.rows || [], curTable || 'query_result');
    if (res) MI.toast('已导出 ' + res.rows + ' 行到 ' + res.file, 'ok');
  }

  // 结果表格渲染（runSql / EXPLAIN 共用，含耗时、导出与双击详情）
  function renderRows(out, r, showMeta = false) {
    out.innerHTML = '';
    if (showMeta) {
      const meta = document.createElement('div');
      meta.className = 'db-sql-res-bar';
      const ms = r.elapsedMs != null ? ` · 耗时 ${r.elapsedMs} ms` : '';
      meta.innerHTML = `<span class="db-grid-sub">${r.rows.length} 行${ms}</span>
        <span class="spacer"></span>
        ${r.rows.length ? `<button type="button" class="vt-btn" id="db-res-csv" title="将当前查询结果导出为 CSV">${IC.exp} CSV</button>
        <button type="button" class="vt-btn" id="db-res-json" title="将当前查询结果导出为 JSON">${IC.exp} JSON</button>` : ''}`;
      out.appendChild(meta);
      meta.querySelector('#db-res-csv')?.addEventListener('click', () => exportQueryResult(r, 'csv'));
      meta.querySelector('#db-res-json')?.addEventListener('click', () => exportQueryResult(r, 'json'));
    }
    if (!r.rows.length) {
      const hint = document.createElement('div');
      hint.className = 'db-hint';
      hint.textContent = '无结果行';
      out.appendChild(hint);
      return;
    }
    const table = document.createElement('table');
    table.className = 'db-grid';
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    r.columns.forEach((c) => { const th = document.createElement('th'); th.textContent = c; hr.appendChild(th); });
    thead.appendChild(hr);
    table.appendChild(thead);
    const tbody = document.createElement('tbody');
    r.rows.slice(0, 1000).forEach((row) => {
      const tr = document.createElement('tr');
      r.columns.forEach((c) => {
        const td = document.createElement('td');
        const v = row[c];
        td.textContent = v === null || v === undefined ? 'NULL' : String(v);
        if (v == null) td.classList.add('db-null');
        td.title = '双击查看完整内容';
        td.ondblclick = () => openSqlCellDetail(c, v);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    const wrap = document.createElement('div');
    wrap.className = 'db-grid-wrap';
    wrap.appendChild(table);
    out.appendChild(wrap);
    if (r.rows.length > 1000) {
      const more = document.createElement('div');
      more.className = 'db-hint';
      more.textContent = '（仅显示前 1000 行，共 ' + r.rows.length + ' 行）';
      out.appendChild(more);
    }
  }

  // EXPLAIN 执行计划：SELECT 前加 EXPLAIN，结果表格化显示
  async function runExplain() {
    if (!connId) { MI.toast('先连接数据库', 'err'); return; }
    const sql = currentSql();
    if (!sql) { MI.toast('SQL 为空', 'err'); return; }
    const out = document.getElementById('db-sql-result');
    out.innerHTML = '<div class="db-hint">分析中…</div>';
    const r = await call('explain', connId, sql);
    if (!r) { out.replaceChildren(); return; }
    const bar = document.createElement('div');
    bar.className = 'db-hint';
    bar.style.padding = '4px 10px';
    bar.textContent = '执行计划（' + (connCfg && connCfg.type === 'mysql' ? 'MySQL EXPLAIN' : connCfg && connCfg.type === 'postgres' ? 'PostgreSQL EXPLAIN' : 'SQLite EXPLAIN QUERY PLAN') + '）';
    out.innerHTML = '';
    out.appendChild(bar);
    const grid = document.createElement('div');
    grid.className = 'db-grid-wrap';
    grid.style.borderTop = '1px solid var(--border-mid)';
    out.appendChild(grid);
    renderRows(grid, r);
  }

  // 历史弹窗：点击条目载入编辑器
  function openHistory() {
    const h = loadHistory();
    const box = document.createElement('div');
    box.id = 'br-box';
    Modal.show(box);
    box.innerHTML = `
      <div class="m-head">查询历史 <button type="button" class="x" id="qh-x" aria-label="关闭"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>
      <div class="m-body">
        ${!h.length ? '<div class="db-hint">暂无执行记录（运行 SQL 后自动保存，上限 50 条）</div>' : ''}
        <div id="qh-list" style="max-height:400px;overflow:auto"></div>
        ${h.length ? '<div style="margin-top:8px;text-align:right"><button class="tb-btn" id="qh-clear" style="color:var(--red)">清空历史</button></div>' : ''}
      </div>`;
    const closeBtn = box.querySelector('#qh-x');
    if (closeBtn) closeBtn.onclick = () => Modal.hide();
    const list = box.querySelector('#qh-list');
    h.forEach((it) => {
      const d = document.createElement('div');
      d.className = 'qh-item' + (it.ok ? '' : ' qh-err');
      d.title = '点击载入编辑器';
      const t = new Date(it.ts);
      const p = (n) => String(n).padStart(2, '0');
      const short = it.sql.length > 120 ? it.sql.slice(0, 120) + '…' : it.sql;
      d.innerHTML = `<span class="qh-dot">${it.ok ? IC.okDot : IC.errDot}</span>
        <span class="qh-sql">${escapeHtml(short)}</span>
        <span class="qh-ts">${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}</span>`;
      d.onclick = () => {
        setSql(it.sql);
        Modal.hide();
        if (tab !== 'sql') switchTab('sql');
      };
      list.appendChild(d);
    });
    const clr = box.querySelector('#qh-clear');
    if (clr) clr.onclick = () => { localStorage.removeItem(HIST_KEY); Modal.hide(); };
  }

  function renderSql() {
    const el = document.getElementById('db-sql');
    el.innerHTML = `
      <div id="db-sql-tabs" class="db-sql-tabs"></div>
      <div class="db-sql-bar">
        <span class="db-sql-hint">Ctrl+Enter 运行 · 选中片段仅执行选中部分 · 支持 ; 分隔多语句</span>
        <span class="spacer"></span>
        <button type="button" class="vt-btn" id="db-sql-format" title="格式化 SQL 语句">${IC.code} 格式化</button>
        <button type="button" class="vt-btn" id="db-sql-snippets" title="收藏与复用常用 SQL 片段">${IC.bookmark} 收藏</button>
        <button type="button" class="vt-btn" id="db-sql-explain" title="执行计划（对当前 SELECT 跑 EXPLAIN）">${IC.bolt} EXPLAIN</button>
        <button type="button" class="vt-btn" id="db-sql-history" title="查询历史（最近 50 条，点击载入）">${IC.history} 历史</button>
        <button type="button" class="vt-btn" id="db-sql-run" title="运行 SQL (Ctrl+Enter)">${IC.play} 运行</button>
        <button type="button" class="vt-btn" id="db-sql-clear" title="清空" aria-label="清空">${IC.close}</button>
      </div>
      <div id="db-sql-input-wrap" class="db-sql-input-wrap"></div>
      <div id="db-sql-result" class="db-sql-result"><div class="db-hint">运行 SQL 后结果在此显示</div></div>`;
    paintSqlTabBar();
    const wrap = el.querySelector('#db-sql-input-wrap');
    const syncText = (v) => {
      sqlText = v;
      const t = activeSqlTab();
      if (t) { t.sql = v; saveSqlTabs(); }
    };
    if (window.CodeEditor) {
      sqlCm = CodeEditor.create({
        parent: wrap,
        doc: sqlText || '',
        ext: 'sql',
        completions: sqlComplete,
        onRun: () => runSql(),
        onChange: syncText,
      });
    } else {
      // CM6 未加载时回退 textarea（无补全，功能可用）
      sqlCm = null;
      const ta = document.createElement('textarea');
      ta.id = 'db-sql-input';
      ta.spellcheck = false;
      ta.placeholder = 'SELECT * FROM ...';
      ta.value = sqlText || '';
      ta.addEventListener('input', () => syncText(ta.value));
      ta.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runSql(); }
      });
      wrap.appendChild(ta);
    }
    el.querySelector('#db-sql-run').onclick = runSql;
    el.querySelector('#db-sql-format').onclick = () => {
      const f = formatSql(currentSql() || sqlText);
      if (!f) return;
      setSql(f);
      MI.toast('已格式化 SQL', 'ok');
    };
    el.querySelector('#db-sql-snippets').onclick = openSnippets;
    el.querySelector('#db-sql-explain').onclick = runExplain;
    el.querySelector('#db-sql-history').onclick = openHistory;
    el.querySelector('#db-sql-clear').onclick = () => setSql('');
  }

  function renderMultiResults(out, results) {
    out.innerHTML = '';
    const tabBar = document.createElement('div');
    tabBar.className = 'db-sql-res-tabs';
    const body = document.createElement('div');
    body.className = 'db-sql-res-body';
    let curIdx = results.length - 1;
    const show = (idx) => {
      curIdx = idx;
      tabBar.querySelectorAll('.db-sql-res-tab').forEach((b, i) => b.classList.toggle('active', i === curIdx));
      const item = results[curIdx];
      if (!item) return;
      if (item.error) {
        body.innerHTML = `<div class="db-hint db-err">语句 ${curIdx + 1} 执行失败：${escapeHtml(item.error)}</div>`;
      } else if (item.res.ok === 'write') {
        const ms = item.res.elapsedMs != null ? ` · ${item.res.elapsedMs} ms` : '';
        body.innerHTML = '<div class="db-hint">执行成功' + (item.res.affected != null ? '（影响 ' + item.res.affected + ' 行' + (item.res.insertId ? '，ID=' + item.res.insertId : '') + ms + '）' : '') + '</div>';
      } else {
        renderRows(body, item.res, true);
      }
    };
    results.forEach((it, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'db-sql-res-tab' + (it.error ? ' err' : '');
      const tag = it.error ? '失败' : (it.res.ok === 'write' ? `写 ${it.res.affected ?? 0}` : `${it.res.rows.length} 行`);
      const ms = it.res?.elapsedMs != null ? ` · ${it.res.elapsedMs}ms` : '';
      btn.textContent = `语句 ${i + 1} (${tag}${ms})`;
      btn.title = it.sql;
      btn.onclick = () => show(i);
      tabBar.appendChild(btn);
    });
    out.appendChild(tabBar);
    out.appendChild(body);
    show(curIdx);
  }

  async function runSql() {
    if (!connId) { MI.toast('先连接数据库', 'err'); return; }
    const rawSql = currentSql();
    if (!rawSql) { MI.toast('SQL 为空', 'err'); return; }
    const stmts = splitSqlStatements(rawSql);
    if (!stmts.length) { MI.toast('SQL 为空', 'err'); return; }
    const out = document.getElementById('db-sql-result');
    out.innerHTML = '<div class="db-hint">执行中…</div>';
    if (stmts.length === 1) {
      const r = await call('query', connId, stmts[0], []);
      saveHistoryEntry(rawSql, !!r);
      if (!r) { out.replaceChildren(); return; }
      if (r.ok === 'write') {
        const ms = r.elapsedMs != null ? '，耗时 ' + r.elapsedMs + ' ms' : '';
        out.innerHTML = '<div class="db-hint">执行成功' + (r.affected != null ? '（影响 ' + r.affected + ' 行' + (r.insertId ? '，ID=' + r.insertId : '') + ms + '）' : '') + '</div>';
        return;
      }
      renderRows(out, r, true);
      return;
    }
    const results = [];
    let allOk = true;
    for (const stmt of stmts) {
      const b = B();
      const raw = b ? await b.query(connId, stmt, []) : { ok: false, error: '数据库服务不可用' };
      if (!raw || !raw.ok) {
        allOk = false;
        const errMsg = (raw && raw.error) || '未知错误';
        results.push({ sql: stmt, error: errMsg });
        MI.toast('语句 ' + results.length + ' 错误：' + errMsg, 'err');
        break;
      }
      results.push({ sql: stmt, res: raw.data });
    }
    saveHistoryEntry(rawSql, allOk);
    renderMultiResults(out, results);
  }

  function escapeHtml(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // ---------- 结构标签页（列定义 + 索引 + 外键 + DDL + 模板 SQL 生成） ----------
  async function renderDdl() {
    const el = document.getElementById('db-ddl');
    if (!connId || !curTable) { el.innerHTML = '<div class="db-hint">选择左侧表查看结构</div>'; return; }
    el.innerHTML = '<div class="db-hint">加载中…</div>';
    const b = B();
    const fetchIdx = b && typeof b.indexes === 'function'
      ? b.indexes(connId, curTable).then((r) => (r && r.ok ? r.data : null)).catch(() => null)
      : Promise.resolve(null);
    const [cols, ddl, idxData] = await Promise.all([
      call('columns', connId, curTable),
      call('ddl', connId, curTable),
      fetchIdx,
    ]);
    if (!cols) { el.replaceChildren(); return; }
    const indexes = (idxData && idxData.indexes) || [];
    const fks = (idxData && idxData.foreignKeys) || [];
    el.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'db-grid-bar';
    head.innerHTML = `<span class="db-grid-title">${escapeHtml(curTable)}</span>
      <span class="db-grid-sub">${cols.length} 列 · ${cols.filter((c) => c.pk).length} 个主键列${indexes.length ? ' · ' + indexes.length + ' 索引' : ''}${fks.length ? ' · ' + fks.length + ' 外键' : ''}</span>
      <span class="spacer"></span>
      <button type="button" class="vt-btn" id="db-ddl-gen-select" title="在 SQL 编辑器中生成 SELECT 模板">生成 SELECT</button>
      <button type="button" class="vt-btn" id="db-ddl-gen-insert" title="在 SQL 编辑器中生成 INSERT 模板">生成 INSERT</button>
      <button type="button" class="vt-btn" id="db-ddl-copy" title="复制 CREATE 语句">${IC.copy} 复制 DDL</button>`;
    el.appendChild(head);

    const scroll = document.createElement('div');
    scroll.className = 'db-ddl-scroll';

    const table = document.createElement('table');
    table.className = 'db-grid';
    table.innerHTML = '<thead><tr><th>列名</th><th>类型</th><th>主键</th><th>备注</th></tr></thead>';
    const tbody = document.createElement('tbody');
    cols.forEach((c) => {
      const tr = document.createElement('tr');
      const mk = (v, cls) => { const td = document.createElement('td'); td.textContent = v; if (cls) td.className = cls; tr.appendChild(td); };
      mk(c.name, c.pk ? 'db-pk' : '');
      mk(c.type || '');
      const pkTd = document.createElement('td');
      if (c.pk) pkTd.innerHTML = IC.key + ' 是';
      tr.appendChild(pkTd);
      mk(c.extra || '');
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    const wrap = document.createElement('div');
    wrap.className = 'db-ddl-sec';
    wrap.appendChild(table);
    scroll.appendChild(wrap);

    if (indexes.length) {
      const sec = document.createElement('div');
      sec.className = 'db-ddl-sec';
      sec.innerHTML = `<div class="db-ddl-sec-title">索引 (${indexes.length})</div>`;
      const itbl = document.createElement('table');
      itbl.className = 'db-grid';
      itbl.innerHTML = '<thead><tr><th>索引名</th><th>唯一</th><th>包含列</th></tr></thead>';
      const ibody = document.createElement('tbody');
      indexes.forEach((ix) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td>${escapeHtml(ix.name)}</td><td>${ix.unique ? '<span class="db-insp-badge">UNIQUE</span>' : '否'}</td><td>${escapeHtml((ix.columns || []).join(', '))}</td>`;
        ibody.appendChild(tr);
      });
      itbl.appendChild(ibody);
      sec.appendChild(itbl);
      scroll.appendChild(sec);
    }

    if (fks.length) {
      const sec = document.createElement('div');
      sec.className = 'db-ddl-sec';
      sec.innerHTML = `<div class="db-ddl-sec-title">外键 (${fks.length})</div>`;
      const ftbl = document.createElement('table');
      ftbl.className = 'db-grid';
      ftbl.innerHTML = '<thead><tr><th>本表列</th><th>引用表</th><th>引用列</th></tr></thead>';
      const fbody = document.createElement('tbody');
      fks.forEach((fk) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td>${escapeHtml(fk.column)}</td><td>${escapeHtml(fk.refTable)}</td><td>${escapeHtml(fk.refColumn)}</td>`;
        fbody.appendChild(tr);
      });
      ftbl.appendChild(fbody);
      sec.appendChild(ftbl);
      scroll.appendChild(sec);
    }

    const pre = document.createElement('pre');
    pre.className = 'db-ddl-pre';
    pre.textContent = (ddl && ddl.ddl) || '（无 DDL）';
    scroll.appendChild(pre);
    el.appendChild(scroll);

    const q = (n) => (connCfg?.type === 'mysql' ? '`' + String(n).replace(/`/g, '``') + '`' : '"' + String(n).replace(/"/g, '""') + '"');
    head.querySelector('#db-ddl-gen-select').onclick = () => {
      const sql = 'SELECT ' + cols.map((c) => q(c.name)).join(', ') + '\nFROM ' + q(curTable) + '\nLIMIT 100;';
      addSqlTab(sql, '查 ' + curTable);
      switchTab('sql');
    };
    head.querySelector('#db-ddl-gen-insert').onclick = () => {
      const nonAuto = cols.filter((c) => !(c.pk && /auto_increment|nextval/i.test(c.extra || '')));
      const list = nonAuto.length ? nonAuto : cols;
      const sql = 'INSERT INTO ' + q(curTable) + ' (' + list.map((c) => q(c.name)).join(', ') + ')\nVALUES (' + list.map((c) => ':' + c.name).join(', ') + ');';
      addSqlTab(sql, '插 ' + curTable);
      switchTab('sql');
    };
    head.querySelector('#db-ddl-copy').onclick = () => {
      MI.copyText((ddl && ddl.ddl) || '');
      MI.toast('已复制 DDL', 'ok');
    };
  }

  // ---------- ER 图（PyCharm 式：表节点 + FK 连线 + 拖拽/缩放画布） ----------
  // 节点尺寸：列名 22px 行高、标题栏 26px；列超 12 截断显示「…还有 N 列」
  const ER = {
    W_COL: 170, H_TITLE: 26, H_COL: 20, MAX_COLS: 12, PAD: 60,
    data: null,        // erSchema 结果 {tables, relations}
    pos: {},           // 表名 -> {x,y}（拖拽后更新；布局键持久化）
    scale: 1, pan: { x: 0, y: 0 }, panConnId: null,
    dragging: null,    // {table, dx, dy} 节点拖拽
    panning: null,     // {x,y} 画布平移
    highlight: null,   // hover/选中的表名（高亮其连线）
    hideInternal: true, // 默认隐藏 SQLite FTS 影子表
  };
  let erOnMove = null, erOnUp = null;

  function erKey() {
    if (!connCfg) return null;
    return 'myide-db-er:' + (connCfg.type === 'sqlite'
      ? connCfg.file
      : connCfg.host + ':' + connCfg.port + '/' + connCfg.database);
  }
  function erLoadPos() {
    try { return JSON.parse(localStorage.getItem(erKey()) || '{}'); } catch { return {}; }
  }
  function erSavePos() {
    try { localStorage.setItem(erKey(), JSON.stringify(ER.pos)); } catch {}
  }

  // 自动布局：按 FK 依赖分层（被引用表在上），同层横向网格
  function erAutoLayout() {
    const d = ER.data;
    if (!d) return;
    const depth = {};
    const calc = (name, seen) => {
      if (depth[name] !== undefined) return depth[name];
      if (seen.has(name)) return 0; // 环
      seen.add(name);
      let dep = 0;
      for (const r of d.relations) if (r.from === name) dep = Math.max(dep, calc(r.to, seen) + 1);
      depth[name] = dep;
      return dep;
    };
    d.tables.forEach((t) => calc(t.name, new Set()));
    // 同层排网格
    const layers = {};
    let maxW = 0;
    d.tables.forEach((t) => {
      const l = depth[t.name] || 0;
      (layers[l] = layers[l] || []).push(t);
      maxW = Math.max(maxW, (layers[l] || []).length);
    });
    ER.pos = {};
    const COL_GAP = ER.W_COL + ER.PAD;
    const layerNames = Object.keys(layers).map(Number).sort((a, b) => a - b);
    let y = 0;
    for (const l of layerNames) {
      let layerH = 0;
      layers[l].forEach((t, i) => {
        const h = ER.H_TITLE + Math.min(t.columns.length, ER.MAX_COLS) * ER.H_COL + 10;
        layerH = Math.max(layerH, h);
        ER.pos[t.name] = { x: i * COL_GAP, y };
      });
      y += layerH + ER.PAD;
    }
    erSavePos();
  }

  // 节点实际尺寸
  function erNodeSize(t) {
    return { w: ER.W_COL, h: ER.H_TITLE + Math.min(t.columns.length, ER.MAX_COLS) * ER.H_COL + 10 };
  }
  // 列在节点内的 y 坐标（用于连线锚点）
  function erColY(t, colName) {
    const i = t.columns.findIndex((c) => c.name === colName);
    if (i < 0) return ER.H_TITLE / 2;
    return ER.H_TITLE + Math.min(i, ER.MAX_COLS - 1) * ER.H_COL + ER.H_COL / 2;
  }

  function renderEr() {
    const el = document.getElementById('db-er');
    if (!connId) { el.innerHTML = '<div class="db-hint">先连接数据库，再查看 ER 图</div>'; return; }
    el.innerHTML = '<div class="db-hint">加载 schema 中…</div>';
    call('er', connId).then((d) => {
      if (!d) { el.replaceChildren(); return; }
      ER.data = d;
      const saved = erLoadPos();
      if (!d.tables.length || d.tables.some((t) => !saved[t.name])) erAutoLayout(); // 首次/表结构变化 → 自动布局
      else ER.pos = saved;
      erDraw(el);
    });
  }

  function erVisibleData() {
    const raw = ER.data || { tables: [], relations: [] };
    if (!ER.hideInternal) return raw;
    const biz = raw.tables.filter((t) => !isInternalTable(t.name));
    const tables = biz.length ? biz : raw.tables;
    const names = new Set(tables.map((t) => t.name));
    return { tables, relations: raw.relations.filter((r) => names.has(r.from) && names.has(r.to)) };
  }

  function erDraw(el) {
    const raw = ER.data;
    const d = erVisibleData();
    const internalCount = raw.tables.filter((t) => isInternalTable(t.name)).length;
    el.innerHTML = '';
    // 工具栏
    const bar = document.createElement('div');
    bar.className = 'er-bar';
    bar.innerHTML = `
      <span class="db-grid-sub">${d.tables.length} 张表 · ${d.relations.length} 个外键关系 · 拖动表节点调整布局 · 滚轮缩放</span>
      <span class="spacer"></span>
      ${internalCount ? `<button type="button" class="vt-btn${ER.hideInternal ? ' active' : ''}" id="er-toggle-internal" title="切换是否隐藏内部/FTS 索引表">${ER.hideInternal ? '已隐藏 ' + internalCount + ' 内部表' : '显示内部表'}</button>` : ''}
      <button type="button" class="vt-btn" id="er-export-svg" title="导出 ER 图为 SVG 矢量文件">${IC.exp} SVG</button>
      <button type="button" class="vt-btn" id="er-relayout" title="重新自动布局（清除手动位置）">${IC.grid} 自动布局</button>
      <button type="button" class="vt-btn" id="er-fit" title="缩放到适合窗口">${IC.fit} 适应窗口</button>
      <button type="button" class="vt-btn" id="er-zoom-in" title="放大" aria-label="放大">${IC.plus}</button>
      <button type="button" class="vt-btn" id="er-zoom-out" title="缩小" aria-label="缩小">${IC.minus}</button>
      <button type="button" class="vt-btn" id="er-zoom-reset" title="重置缩放（100%）">1:1</button>`;
    el.appendChild(bar);
    const canvas = document.createElement('div');
    canvas.className = 'er-canvas';
    el.appendChild(canvas);

    const draw = () => {
      canvas.innerHTML = '';
      const NS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('class', 'er-svg');
      svg.style.width = '100%'; svg.style.height = '100%';
      canvas.appendChild(svg);
      const root = document.createElementNS(NS, 'g');
      root.setAttribute('transform', 'translate(' + ER.pan.x + ',' + ER.pan.y + ') scale(' + ER.scale + ')');
      svg.appendChild(root);
      // 连线（画在节点下层）
      for (const r of d.relations) {
        const a = ER.pos[r.from], b = ER.pos[r.to];
        if (!a || !b) continue;
        const ta = d.tables.find((t) => t.name === r.from);
        const y1 = a.y + erColY(ta, r.fromCol);
        const x1 = a.x + ER.W_COL;
        // 从 from 右缘连到 to 左缘；若 to 在左侧则反向
        const toLeft = b.x < a.x;
        const x2 = toLeft ? b.x + ER.W_COL : b.x;
        const y2 = b.y + erColY(d.tables.find((t) => t.name === r.to), r.toCol);
        const mid = (x1 + x2) / 2;
        const line = document.createElementNS(NS, 'path');
        line.setAttribute('d', 'M' + (toLeft ? x2 : x1) + ' ' + (toLeft ? y2 : y1) + ' C ' + mid + ' ' + (toLeft ? y2 : y1) + ', ' + mid + ' ' + (toLeft ? y1 : y2) + ', ' + (toLeft ? x1 : x2) + ' ' + (toLeft ? y1 : y2));
        line.setAttribute('class', 'er-edge' + (ER.highlight === r.from || ER.highlight === r.to ? ' hl' : ''));
        const t = document.createElementNS(NS, 'title');
        t.textContent = r.from + '.' + r.fromCol + ' → ' + r.to + '.' + r.toCol;
        line.appendChild(t);
        root.appendChild(line);
      }
      // 表节点
      for (const t of d.tables) {
        const p = ER.pos[t.name];
        if (!p) continue;
        const { w, h } = erNodeSize(t);
        const g = document.createElementNS(NS, 'g');
        g.setAttribute('transform', 'translate(' + p.x + ',' + p.y + ')');
        g.setAttribute('class', 'er-node' + (ER.highlight === t.name ? ' hl' : ''));
        g.dataset.table = t.name;
        const box = document.createElementNS(NS, 'rect');
        box.setAttribute('width', w); box.setAttribute('height', h);
        box.setAttribute('rx', 4);
        g.appendChild(box);
        const title = document.createElementNS(NS, 'text');
        title.setAttribute('x', 8); title.setAttribute('y', 17);
        title.setAttribute('class', 'er-title');
        title.textContent = t.name;
        g.appendChild(title);
        const n = Math.min(t.columns.length, ER.MAX_COLS);
        for (let i = 0; i < n; i++) {
          const c = t.columns[i];
          const tx = document.createElementNS(NS, 'text');
          tx.setAttribute('x', 8); tx.setAttribute('y', ER.H_TITLE + i * ER.H_COL + 14);
          tx.setAttribute('class', 'er-col' + (c.pk ? ' pk' : ''));
          tx.textContent = (c.pk ? 'PK ' : '') + c.name + '  ' + (c.type || '');
          g.appendChild(tx);
        }
        if (t.columns.length > ER.MAX_COLS) {
          const more = document.createElementNS(NS, 'text');
          more.setAttribute('x', 8); more.setAttribute('y', ER.H_TITLE + n * ER.H_COL + 14);
          more.setAttribute('class', 'er-more');
          more.textContent = '…还有 ' + (t.columns.length - ER.MAX_COLS) + ' 列';
          g.appendChild(more);
        }
        root.appendChild(g);
      }
    };
    draw();

    // ---------- 交互 ----------
    const getSvg = () => canvas.querySelector('svg');

    // 节点拖拽（mousedown 在 g.er-node 上）/ 画布平移（mousedown 在空白）
    canvas.onmousedown = (e) => {
      if (e.button !== 0) return;
      const node = e.target.closest && e.target.closest('g.er-node');
      if (node) {
        const t = node.dataset.table;
        ER.dragging = { table: t, dx: e.clientX, dy: e.clientY, ox: ER.pos[t].x, oy: ER.pos[t].y };
      } else {
        ER.panning = { x: e.clientX, y: e.clientY, px: ER.pan.x, py: ER.pan.y };
      }
      e.preventDefault();
    };
    if (erOnMove) window.removeEventListener('mousemove', erOnMove);
    if (erOnUp) window.removeEventListener('mouseup', erOnUp);
    erOnMove = (e) => {
      if (ER.dragging) {
        const p = ER.pos[ER.dragging.table];
        p.x = ER.dragging.ox + (e.clientX - ER.dragging.dx) / ER.scale;
        p.y = ER.dragging.oy + (e.clientY - ER.dragging.dy) / ER.scale;
        draw();
      } else if (ER.panning) {
        ER.pan.x = ER.panning.px + (e.clientX - ER.panning.x);
        ER.pan.y = ER.panning.py + (e.clientY - ER.panning.y);
        const s = getSvg();
        if (s) s.firstChild.setAttribute('transform', 'translate(' + ER.pan.x + ',' + ER.pan.y + ') scale(' + ER.scale + ')');
      }
    };
    erOnUp = () => {
      if (ER.dragging) { erSavePos(); ER.dragging = null; }
      ER.panning = null;
    };
    window.addEventListener('mousemove', erOnMove);
    window.addEventListener('mouseup', erOnUp);
    // 滚轮缩放（以鼠标为中心）
    canvas.onwheel = (e) => {
      e.preventDefault();
      const k = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const ns = Math.min(3, Math.max(0.2, ER.scale * k));
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      ER.pan.x = mx - (mx - ER.pan.x) * (ns / ER.scale);
      ER.pan.y = my - (my - ER.pan.y) * (ns / ER.scale);
      ER.scale = ns;
      const s = getSvg();
      if (s) s.firstChild.setAttribute('transform', 'translate(' + ER.pan.x + ',' + ER.pan.y + ') scale(' + ER.scale + ')');
    };
    // hover 高亮关联（节点整组 hover）
    canvas.onmouseover = (e) => {
      const node = e.target.closest && e.target.closest('g.er-node');
      const name = node ? node.dataset.table : null;
      if (name !== ER.highlight) { ER.highlight = name; draw(); }
    };
    // 双击表节点 → 跳到该表数据页
    canvas.ondblclick = (e) => {
      const node = e.target.closest && e.target.closest('g.er-node');
      if (!node) return;
      openTable(node.dataset.table);
    };

    bar.querySelector('#er-toggle-internal')?.addEventListener('click', () => {
      ER.hideInternal = !ER.hideInternal;
      erDraw(el);
    });
    bar.querySelector('#er-export-svg')?.addEventListener('click', async () => {
      const svg = getSvg();
      if (!svg) return;
      const clone = svg.cloneNode(true);
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
      style.textContent = '.er-node rect{fill:#1e222a;stroke:#4b5563;stroke-width:1.2}.er-title{fill:#f3f4f6;font:bold 12px sans-serif}.er-col{fill:#cbd5e1;font:11px monospace}.er-col.pk{fill:#60a5fa;font-weight:bold}.er-more{fill:#94a3b8;font:10px sans-serif}.er-edge{fill:none;stroke:#64748b;stroke-width:1.5}';
      clone.insertBefore(style, clone.firstChild);
      const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clone);
      const file = await window.myIDE?.fs?.pickSave?.('导出 ER 图 (SVG)', (connCfg?.name || 'schema') + '-er.svg',
        [{ name: 'SVG 矢量图', extensions: ['svg'] }]);
      if (!file) return;
      const wr = await window.myIDE?.fs?.write?.(file, xml);
      if (wr && wr.ok === false) MI.toast('导出 SVG 失败：' + wr.error, 'err');
      else MI.toast('已导出 ER 图到 ' + file, 'ok');
    });
    bar.querySelector('#er-relayout').onclick = () => { erAutoLayout(); ER.scale = 1; ER.pan = { x: ER.PAD, y: ER.PAD }; draw(); };
    bar.querySelector('#er-zoom-in').onclick = () => { ER.scale = Math.min(3, ER.scale * 1.2); draw(); };
    bar.querySelector('#er-zoom-out').onclick = () => { ER.scale = Math.max(0.2, ER.scale / 1.2); draw(); };
    bar.querySelector('#er-zoom-reset').onclick = () => { ER.scale = 1; ER.pan = { x: ER.PAD, y: ER.PAD }; draw(); };
    bar.querySelector('#er-fit').onclick = () => {
      // 计算内容包围盒，缩放平移到画布内
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const t of d.tables) {
        const p = ER.pos[t.name];
        if (!p) continue;
        const { w, h } = erNodeSize(t);
        minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x + w); maxY = Math.max(maxY, p.y + h);
      }
      if (minX === Infinity) return;
      const rect = canvas.getBoundingClientRect();
      const s = Math.min(2, Math.max(0.2, Math.min((rect.width - 40) / (maxX - minX), (rect.height - 40) / (maxY - minY))));
      ER.scale = s;
      ER.pan = { x: 20 - minX * s, y: 20 - minY * s };
      draw();
    };
    if (ER.panConnId !== connId) {
      ER.panConnId = connId;
      ER.pan = { x: ER.PAD, y: ER.PAD };
    }
    draw();
  }

  // ---------- CSV 导出 / 导入 ----------
  // 导出（fmt: 'csv' | 'json' | 'sql'）：JSON 为数组文件，SQL 为可重放的 INSERT 语句
  async function exportCsv(fmt) {
    if (!connId || !curTable) { MI.toast('先选择一个表', 'err'); return; }
    const FMTS = {
      csv: { ext: 'csv', name: 'CSV 文件', label: 'CSV' },
      json: { ext: 'json', name: 'JSON 文件', label: 'JSON' },
      sql: { ext: 'sql', name: 'SQL 文件', label: 'SQL' },
    };
    const f = FMTS[fmt] || FMTS.csv;
    const file = await window.myIDE.fs.pickSave('导出 ' + f.label, curTable + '.' + f.ext,
      [{ name: f.name, extensions: [f.ext] }, { name: '所有文件', extensions: ['*'] }]);
    if (!file) return;
    const r = await call('exportCsv', connId, curTable, file, fmt);
    if (!r) return;
  }

  async function importCsv() {
    if (!connId || !curTable) { MI.toast('先选择要导入的目标表', 'err'); return; }
    const file = await window.myIDE.fs.pickFile('选择 CSV 文件（首行必须是表头）',
      [{ name: 'CSV 文件', extensions: ['csv', 'txt'] }, { name: '所有文件', extensions: ['*'] }]);
    if (!file) return;
    const okc = await Modal.confirm('导入 CSV', '将「' + file.split(/[\\/]/).pop() + '」的数据追加到表「' + curTable + '」？\n（首行作为列名须与表列匹配，空单元格插入 NULL）');
    if (!okc) return;
    const r = await call('importCsv', connId, curTable, file);
    if (!r) return;
    loadData();
  }

  // ---------- 标签切换 ----------
  function switchTab(t) {
    tab = t;
    document.getElementById('db-tab-data').classList.toggle('active', t === 'data');
    document.getElementById('db-tab-ddl').classList.toggle('active', t === 'ddl');
    document.getElementById('db-tab-er').classList.toggle('active', t === 'er');
    document.getElementById('db-tab-sql').classList.toggle('active', t === 'sql');
    document.getElementById('db-data-wrap').classList.toggle('hidden', t !== 'data');
    document.getElementById('db-ddl').classList.toggle('hidden', t !== 'ddl');
    document.getElementById('db-er').classList.toggle('hidden', t !== 'er');
    document.getElementById('db-sql').classList.toggle('hidden', t !== 'sql');
    if (t === 'sql' && !document.getElementById('db-sql-input-wrap')) renderSql();
    if (t === 'ddl') renderDdl();
    if (t === 'er') renderEr();
  }

  // ---------- 初始化 ----------
  function init() {
    loadConns();
    loadSqlTabs();

    document.getElementById('db-close').onclick = () => App.switchTool('db'); // 已激活 → 收起
    document.getElementById('db-connect-btn').onclick = () => {
      if (connId) { doDisconnect(); return; }
      const sel = document.getElementById('db-conn-select');
      if (sel.value === 'new') { connForm(-1); return; }
      const c = conns[Number(sel.value)];
      if (c) doConnect(c);
      else if (!conns.length) connForm(-1);
    };
    document.getElementById('db-conn-edit').onclick = () => {
      const sel = document.getElementById('db-conn-select');
      if (sel.value === 'new') { connForm(-1); return; }
      const i = Number(sel.value);
      if (conns[i]) connForm(i); else MI.toast('先选择一个连接', 'err');
    };
    document.getElementById('db-conn-del').onclick = async () => {
      const sel = document.getElementById('db-conn-select');
      if (sel.value === 'new') { MI.toast('没有选中要删除的连接', 'err'); return; }
      const i = Number(sel.value);
      if (!conns[i]) return;
      const ok = await Modal.confirm('删除连接', '删除已保存的连接「' + connLabel(conns[i]) + '」？\n（不影响数据库本身）');
      if (!ok) return;
      if (connCfg === conns[i]) doDisconnect();
      conns.splice(i, 1);
      saveConns();
      renderConnBar();
    };
    document.getElementById('db-conn-select').onchange = (e) => {
      if (e.target.value === 'new') connForm(-1);
    };
    document.getElementById('db-tables-refresh').onclick = () => { if (connId) renderTables(); };
    const tfInput = document.getElementById('db-table-filter');
    const tfClear = document.getElementById('db-table-filter-clear');
    if (tfInput) {
      tfInput.oninput = () => {
        tableFilter = tfInput.value;
        tfClear?.classList.toggle('hidden', !tableFilter);
        if (connId) paintTableList();
      };
      tfInput.onkeydown = (e) => {
        if (e.key === 'Escape' && tfInput.value) {
          e.preventDefault();
          tfInput.value = '';
          tableFilter = '';
          tfClear?.classList.add('hidden');
          if (connId) paintTableList();
        }
      };
    }
    if (tfClear) {
      tfClear.onclick = () => {
        if (tfInput) tfInput.value = '';
        tableFilter = '';
        tfClear.classList.add('hidden');
        if (connId) paintTableList();
        tfInput?.focus();
      };
    }
    document.getElementById('db-tab-data').onclick = () => switchTab('data');
    document.getElementById('db-tab-ddl').onclick = () => switchTab('ddl');
    document.getElementById('db-tab-er').onclick = () => switchTab('er');
    document.getElementById('db-tab-sql').onclick = () => switchTab('sql');

    renderConnBar();
    renderSql(); // 预建（保证 Ctrl+Enter 绑定就绪）
    switchTab('data');
  }

  const aiId=(c,i)=>c.id||'legacy-'+i;
  async function aiState(){return {connections:conns.map((c,i)=>{const {password,...publicConfig}=c;return {...publicConfig,id:aiId(c,i),passwordConfigured:!!password};}),active:connCfg?aiId(connCfg,conns.indexOf(connCfg)):null,handle:connId,table:curTable,configurationVersion:await AiWorkbench.stateHash(conns)};}
  async function aiOperate(a){
    const F=AiWorkbench.fail;let i=conns.findIndex((c,i)=>aiId(c,i)===(a.id||a.connection));
    if(a.operation==='save'||a.operation==='delete'){
      if(connCfg&&conns[i]===connCfg)F('DATABASE_CONNECTED','请先断开连接再修改此配置');
      const previous=JSON.stringify(conns);
      if(a.operation==='delete'){if(i<0)F('CONFIG_NOT_FOUND','连接配置不存在');conns.splice(i,1);}
      else{const cfg={...(i<0?{}:conns[i]),...a.config,id:i<0?crypto.randomUUID():aiId(conns[i],i)};if(!cfg.name||!['sqlite','mysql','postgres'].includes(cfg.type))F('INVALID_TOOL_ARGS','连接需要名称和数据库类型');if(i<0)conns.push(cfg);else conns[i]=cfg;}
      try{localStorage.setItem(LS_KEY,JSON.stringify(conns));if(localStorage.getItem(LS_KEY)!==JSON.stringify(conns))throw Error('配置回读不一致');}catch(e){conns=JSON.parse(previous);throw e;}renderConnBar();return {ok:true,committed:true,...await aiState()};
    }
    if(i<0)F('CONFIG_NOT_FOUND','连接配置不存在');
    if(a.operation==='disconnect'){if(connCfg!==conns[i])F('DATABASE_CONNECTION','指定连接当前未激活');const r=await B().close(connId);if(!r.ok)F('DATABASE_CONNECTION',r.error);await doDisconnect();return {ok:true,committed:true,...await aiState()};}
    if(a.operation==='connect'){if(connId&&connCfg===conns[i])return {ok:true,...await aiState()};if(connId)await doDisconnect();if(!conns[i].id){conns[i].id=aiId(conns[i],i);saveConns();}const r=await B().connect(conns[i]);if(!r.ok)F('DATABASE_CONNECTION',r.error);connId=r.data.id;connCfg=conns[i];schema={tables:[],cols:{}};curTable=null;renderConnBar();await renderTables();return {ok:true,committed:true,...await aiState()};}
    if(connCfg!==conns[i]||!connId)F('DATABASE_CONNECTION','请先连接指定配置');
    if(a.table){const r=await B().columns(connId,a.table);if(!r.ok)F('DATABASE_SCHEMA',r.error);return {columns:r.data};}
    const r=await B().tables(connId);if(!r.ok)F('DATABASE_SCHEMA',r.error);return {tables:r.data};
  }
  return {init,toggle,syncVisible,isOpen:()=>visible,aiState,aiOperate};
})();
window.DbPanel = DbPanel;
