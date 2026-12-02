// settings.js —— 设置弹窗（C2 极简左导航 + 右画布 + 左文右控 + 渐进披露）
const Settings = (() => {
  let listening = null; // 正在修改的动作 id
  let keysFilter = '', markdownFilter = ''; // 快捷键过滤词
  let activeBox = null;
  const icon = path => `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="${path}"/></svg>`;
  const inlineIcon = (path, size = 12) => `<svg class="ic" style="display:inline-block;width:${size}px;height:${size}px;vertical-align:-2px;margin-right:4px" viewBox="0 0 16 16" aria-hidden="true"><path d="${path}"/></svg>`;
  const CHEV_SVG = '<svg class="ic set-fold-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>';

  const AI_ENGINES = [
    { id: 'standard', name: '普通助手', tag: '自定义 API / 模型' },
    { id: 'dsh', name: 'DeepSeek Harness', tag: '本机原生工具' },
    { id: 'codex', name: 'Codex（原生连接）', tag: '桌面端联动' },
    { id: 'codex-cli', name: 'Codex（CLI）', tag: '独立常驻后台' },
    { id: 'antigravity', name: 'Antigravity（CLI）', tag: '原生会话 · 双向对话' },
    { id: 'antigravity-desktop', name: 'Antigravity（桌面端）', tag: '实时跟看桌面会话' },
  ];

  function cancelListening(box = activeBox) {
    if (!box) return;
    Shortcuts.cancelCapture(box); listening = null;
    if (box.isConnected && ['keys', 'markdown'].includes(box.dataset.category)) {
      box.querySelectorAll('.listening').forEach(button => { button.classList.remove('listening'); button.textContent = '点击改键'; });
    }
  }
  const keysCurrent = box => activeBox === box && box.isConnected && ['keys', 'markdown'].includes(box.dataset.category) && Modal.stack.at(-1) === box;

  function setHint(text = '') {
    const hint = activeBox?.querySelector('#set-hint');
    if (!hint) return;
    hint.textContent = text;
    hint.hidden = !text;
    if (text) hint.setAttribute('role', 'status');
    else hint.removeAttribute('role');
  }

  function keyStatus(text, error = false) {
    if (error) { MI.toast(text, 'err'); return; }
    setHint(text);
  }

  function confirmKeys(title, text) {
    const pending = Modal.confirm(title, text), panel = Modal.stack.at(-1);
    if (panel && panel !== activeBox) { panel.classList.add('set-key-confirm'); panel.querySelector('.m-cancel')?.focus(); }
    return pending;
  }

  function storageDotHtml() {
    const h = window.SettingsStore?.health;
    if (!h) return '<span class="set-dot"></span><span>本地存储正常</span>';
    return h.writable
      ? '<span class="set-dot"></span><span>本地存储正常</span>'
      : '<span class="set-dot err"></span><span>存储只读告警</span>';
  }

  function open(initCat, initialFilter, onClose) {
    cancelListening();
    if (activeBox?.isConnected) {
      if (Modal.stack.at(-1) !== activeBox) { MI.toast('请先关闭上层弹窗', 'err'); return; }
      Modal.hide();
    }
    if (initialFilter !== undefined) keysFilter = initialFilter;
    const box = document.createElement('div');
    activeBox = box; box.dataset.category = 'keys';
    box.id = 'set-box';
    box.innerHTML = `
      <div class="set-body">
        <nav class="set-side" aria-label="设置分类">
          <div class="set-side-head">
            ${icon('M6 2h4l.5 2 1.5 1.5 2 .5v4l-2 .5-1.5 1.5-.5 2H6l-.5-2L4 10.5 2 10V6l2-.5L5.5 4z M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5')}
            <span id="set-heading">设置</span>
          </div>
          <div class="set-side-label">偏好设置</div>
          <button type="button" class="set-cat active" data-cat="keys">${icon('M2 4h12v8H2zM4 6h.1M6.5 6h.1M9 6h.1M11.5 6h.1M4 8h.1M6.5 8h.1M9 8h.1M11.5 8h.1M5 10h6')} 快捷键</button>
          <button type="button" class="set-cat" data-cat="markdown">${icon('M2 3h12v10H2zM4 10V6l2 2 2-2v4m2-2 1.5 2L13 8m-1.5-3v5')} Markdown</button>
          <button type="button" class="set-cat" data-cat="font">${icon('M2 3h8M6 3v10M3.5 13h5M10 7h4m-2-2v8')} 外观</button>
          <button type="button" class="set-cat" data-cat="editor">${icon('M11.2 2.6l2.2 2.2-7 7-2.6.4.4-2.6z')} 编辑器</button>
          <div class="set-side-label set-side-label-gap">工具与系统</div>
          <button type="button" class="set-cat" data-cat="git">${icon('M5 4v8m6-8v3c0 2-6 1-6 3M5 2a1 1 0 1 0 0 2 1 1 0 0 0 0-2m0 10a1 1 0 1 0 0 2 1 1 0 0 0 0-2m6-10a1 1 0 1 0 0 2 1 1 0 0 0 0-2')} Git</button>
          <button type="button" class="set-cat" data-cat="translate">${icon('M2 3h8M6 2v1M4 3c0 4 2 5 5 6M8 3c0 4-2 5-6 6m7 4 2.5-7L14 13m-4-2h3')} 翻译</button>
          <button type="button" class="set-cat" data-cat="ai">${icon('M8 2l1.7 4.3L14 8l-4.3 1.7L8 14l-1.7-4.3L2 8l4.3-1.7z')} AI 助手</button>
          <button type="button" class="set-cat" data-cat="storage">${icon('M3 2h8l2 2v10H3zM5 2v4h5V2M5 14v-4h6v4')} 本地设置</button>
          <div class="set-side-foot" id="set-side-storage">${storageDotHtml()}</div>
        </nav>
        <div class="set-main" id="set-main">
          <div class="set-toolbar">
            <span class="set-title" id="set-title">快捷键</span>
            <span class="set-sub" id="set-sub"></span>
            <span class="spacer"></span>
            <nav class="set-appearance-links" id="set-appearance-links" aria-label="外观页面分区" hidden>
              <button type="button" class="set-anchor-btn" data-target="theme">主题</button>
              <button type="button" class="set-anchor-btn" data-target="font">字号</button>
              <button type="button" class="set-anchor-btn" data-target="background">背景</button>
              <button type="button" class="set-anchor-btn" data-target="pet">玩偶</button>
            </nav>
            <button type="button" class="tb-btn set-ghost-btn" id="set-reset-all">恢复全部默认</button>
            <button type="button" class="x" id="set-x" aria-label="关闭设置">${icon('M4 4l8 8M12 4l-8 8')}</button>
          </div>
          <div id="set-list"></div>
          <div class="set-hint" id="set-hint" hidden></div>
        </div>
      </div>`;
    Modal.show(box);
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'set-heading');
    document.getElementById('set-x').onclick = () => { cancelListening(box); Modal.hide(); };
    document.getElementById('set-reset-all').onclick = async () => {
      cancelListening(box);
      if (!keysCurrent(box)) return;
      if (!await confirmKeys('恢复全部默认快捷键', '清除全部自定义键位并恢复应用默认键位？入口动作默认未绑定。')) return;
      if (!keysCurrent(box)) return;
      try { Shortcuts.resetAll(); renderList(); keyStatus('已恢复全部默认快捷键（本地设置）；磁盘镜像状态见「本地设置」。'); }
      catch (error) { keyStatus(error.message, true); }
    };
    // 分类切换
    const switchCat = (cat) => {
      cancelListening(box); box.dataset.category = cat.dataset.cat;
      $all('.set-cat').forEach((x) => { x.classList.remove('active'); x.removeAttribute('aria-current'); });
      cat.classList.add('active');
      cat.setAttribute('aria-current', 'page');
      box.querySelector('#set-appearance-links').hidden = cat.dataset.cat !== 'font';
      const subEl = box.querySelector('#set-sub');
      if (subEl) subEl.textContent = '';
      setHint('');
      if (cat.dataset.cat === 'keys') renderKeys();
      else if (cat.dataset.cat === 'markdown') renderKeys();
      else if (cat.dataset.cat === 'font') renderAppearance();
      else if (cat.dataset.cat === 'editor') renderEditor();
      else if (cat.dataset.cat === 'git') renderGit();
      else if (cat.dataset.cat === 'translate') renderTranslate();
      else if (cat.dataset.cat === 'ai') renderAi();
      else if (cat.dataset.cat === 'storage') renderStorage();
    };
    const category = initCat === 'theme' ? 'font' : initCat;
    const initialTab = category && box.querySelector('.set-cat[data-cat="' + category + '"]');
    if (initialTab) switchCat(initialTab);
    $all('.set-cat[data-cat]').forEach((cat) => { cat.onclick = () => switchCat(cat); });
    // ↑↓ 在分类间移动（仅设置页为栈顶面板时生效）
    const onKey = (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      if (!box.isConnected || (window.Modal && Modal.stack[Modal.stack.length - 1] !== box)) return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || (t.closest && t.closest('.set-main')))) return;
      e.preventDefault();
      const cats = $all('.set-cat[data-cat]');
      const cur = cats.findIndex((c) => c.classList.contains('active'));
      const next = e.key === 'ArrowDown'
        ? Math.min(cats.length - 1, cur + 1)
        : Math.max(0, cur - 1);
      if (next !== cur) {
        switchCat(cats[next]);
        if (t?.closest?.('.set-side')) cats[next].focus({ preventScroll: true });
      }
    };
    document.addEventListener('keydown', onKey);
    const disposeActions = Shortcuts.onChanged(() => { if (keysCurrent(box)) renderList(); });
    let disposed = false;
    const clean = () => { if (disposed) return; disposed = true; cancelListening(box); box.ownerDocument.removeEventListener('keydown', onKey); disposeActions(); mo.disconnect(); if (activeBox === box) activeBox = null; onClose?.(); };
    box.onModalHide = clean;
    const mo = new MutationObserver(() => {
      if (!box.isConnected) clean();
      else if (!keysCurrent(box) && listening) cancelListening(box);
    });
    mo.observe(document.body, { childList: true, subtree: true });
    if (!initialTab) renderKeys();
    box.querySelector('.set-cat.active')?.setAttribute('aria-current', 'page');
    return box;
  }

  function editShortcut(id, invoker) {
    const binding = Shortcuts.bindings().find(binding => binding.id === id);
    if (!binding) return;
    const box = open('keys', binding.desc, () => { if (invoker?.isConnected) invoker.focus({ preventScroll: true }); });
    if (box && keysCurrent(box)) { startListen(id); box.querySelector('.set-combo')?.focus(); }
  }

  function $all(sel) { return [...document.querySelectorAll(sel)]; }
  function clearKeysFilter() { document.getElementById('set-keys-filter-wrap')?.remove(); document.getElementById('set-keys-filter')?.remove(); }
  function setSub(text) { const el = document.getElementById('set-sub'); if (el) el.textContent = text || ''; }

  // 通用左文右控 Switch 开关行（保持 label.set-toggle + checkbox 语义，无外框重边框）
  function switchRowHtml(id, checked, title, note, extraAttr = '') {
    return `<label class="set-toggle set-switch-row" for="${id}">
      <span class="set-toggle-copy">
        <span class="set-toggle-title">${title}</span>
        ${note ? `<span class="set-toggle-note">${note}</span>` : ''}
      </span>
      <span class="set-sw">
        <input id="${id}" type="checkbox" ${checked ? 'checked' : ''} ${extraAttr}>
        <span class="set-sw-track" aria-hidden="true"></span>
      </span>
    </label>`;
  }

  // ---------- 快捷键视图 ----------
  function renderKeys() {
    const markdown = activeBox?.dataset.category === 'markdown';
    document.getElementById('set-title').textContent = markdown ? 'Markdown 快捷键' : '快捷键';
    setSub('点击按键修改 · Esc 取消');
    setHint('');
    document.getElementById('set-reset-all').classList.toggle('hidden', markdown);
    const list = document.getElementById('set-list');
    if (!document.getElementById('set-keys-filter')) {
      const wrap = document.createElement('div');
      wrap.id = 'set-keys-filter-wrap';
      wrap.className = 'set-search-wrap';
      wrap.innerHTML = icon('M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9M10.5 10.5L14 14');
      const filter = document.createElement('input');
      filter.id = 'set-keys-filter';
      filter.type = 'text';
      filter.placeholder = '搜索动作名称或快捷键…';
      filter.setAttribute('aria-label', '搜索快捷键');
      filter.value = markdown ? markdownFilter : keysFilter;
      filter.addEventListener('input', () => {
        if (activeBox?.dataset.category === 'markdown') markdownFilter = filter.value;
        else keysFilter = filter.value;
        renderList();
      });
      wrap.appendChild(filter);
      list.parentElement.insertBefore(wrap, list);
    }
    document.getElementById('set-keys-filter').value = markdown ? markdownFilter : keysFilter;
    renderList();
  }

  // ---------- 编辑器视图 ----------
  function renderEditor() {
    clearKeysFilter();
    document.getElementById('set-title').textContent = '编辑器';
    setSub('即时生效');
    document.getElementById('set-reset-all').classList.add('hidden');
    setHint('');
    const list = document.getElementById('set-list');
    list.innerHTML = `<section class="set-sec">
      <h3 class="set-section-title">标签页行为</h3>
      ${switchRowHtml('preview-tabs-setting', Viewer.previewEnabled(), '预览标签', '单击文件或按 Enter 快速打开时复用临时标签；双击、开始编辑、保存或固定时自动保留。')}
    </section>`;
    const input = list.querySelector('#preview-tabs-setting');
    input.onchange = () => { Viewer.setPreviewEnabled(input.checked); input.checked = Viewer.previewEnabled(); };
    renderPasteImage(list);
  }

  function renderPasteImage(list) {
    const def = { secretId: '', secretKey: '', bucket: '', region: '', prefix: '', publicBase: '' };
    const current = window.MdPasteImage?.readSetting?.() || { mode: 'project', dir: '', cos: def };
    const cos = current.cos || def;
    const section = document.createElement('section');
    section.className = 'set-sec';
    const MODES = [
      ['project', '项目 assets/'],
      ['assets', '笔记旁 assets/'],
      ['custom', '固定目录'],
      ['cos', '腾讯云 COS'],
    ];
    section.innerHTML = `
      <h3 class="set-section-title">Markdown 粘贴图片</h3>
      <div class="set-row-item">
        <div class="set-row-copy">
          <div class="set-toggle-title">图片保存位置</div>
          <div class="set-toggle-note" id="paste-img-hint"></div>
        </div>
        <div class="set-seg" role="radiogroup" aria-label="粘贴图片的保存位置">
          ${MODES.map(([v, label]) => `
            <label class="set-seg-opt ${current.mode === v ? 'active' : ''}">
              <input type="radio" name="paste-img-mode" value="${v}" ${current.mode === v ? 'checked' : ''}>
              <span>${label}</span>
            </label>`).join('')}
        </div>
      </div>
      <div class="set-subpanel" id="paste-img-dir-row">
        <div class="set-field">
          <label class="m-label" for="paste-img-dir">目标目录</label>
          <div class="set-input-row">
            <input id="paste-img-dir" class="m-input" type="text" placeholder="选择同步盘或固定图片目录…" value="${esc(current.dir || '')}">
            <button type="button" class="tb-btn" id="paste-img-dir-pick">选择目录…</button>
          </div>
        </div>
      </div>
      <div id="paste-img-cos" class="set-subpanel">
        <div class="set-grid-2">
          <div class="set-field"><label class="m-label" for="cos-secret-id">SecretId</label><input id="cos-secret-id" class="m-input" type="text" autocomplete="off" spellcheck="false" value="${esc(cos.secretId || '')}" placeholder="AKID..."></div>
          <div class="set-field"><label class="m-label" for="cos-secret-key">SecretKey</label><input id="cos-secret-key" class="m-input" type="password" autocomplete="off" value="${esc(cos.secretKey || '')}" placeholder="仅保存在本机"></div>
          <div class="set-field"><label class="m-label" for="cos-bucket">Bucket</label><input id="cos-bucket" class="m-input" type="text" autocomplete="off" spellcheck="false" value="${esc(cos.bucket || '')}" placeholder="my-bucket-1250000000"></div>
          <div class="set-field"><label class="m-label" for="cos-region">Region</label><input id="cos-region" class="m-input" type="text" autocomplete="off" spellcheck="false" value="${esc(cos.region || '')}" placeholder="ap-guangzhou"></div>
          <div class="set-field"><label class="m-label" for="cos-prefix">对象前缀（可选）</label><input id="cos-prefix" class="m-input" type="text" autocomplete="off" spellcheck="false" value="${esc(cos.prefix || '')}" placeholder="notes/images"></div>
          <div class="set-field"><label class="m-label" for="cos-public-base">自定义域名（可选）</label><input id="cos-public-base" class="m-input" type="text" autocomplete="off" spellcheck="false" value="${esc(cos.publicBase || '')}" placeholder="https://img.example.com"></div>
        </div>
        <div class="set-note">${inlineIcon('M8 2.2 14 13H2zM8 6.2v3.3M8 11.4h.01', 12)}密钥仅存本机用于主进程签名上传，建议只授予该 Bucket 的 PUT 权限。</div>
        <div class="set-button-row"><button type="button" class="tb-btn" id="cos-test">测试上传</button><span class="set-note" id="cos-test-result" style="margin-top:0"></span></div>
      </div>`;
    list.appendChild(section);

    const dirInput = section.querySelector('#paste-img-dir');
    const dirRow = section.querySelector('#paste-img-dir-row');
    const cosBox = section.querySelector('#paste-img-cos');
    const hint = section.querySelector('#paste-img-hint');
    const cosFields = {
      secretId: section.querySelector('#cos-secret-id'),
      secretKey: section.querySelector('#cos-secret-key'),
      bucket: section.querySelector('#cos-bucket'),
      region: section.querySelector('#cos-region'),
      prefix: section.querySelector('#cos-prefix'),
      publicBase: section.querySelector('#cos-public-base'),
    };
    const modeOf = () => section.querySelector('input[name="paste-img-mode"]:checked')?.value || 'project';
    const cosValue = () => Object.fromEntries(Object.entries(cosFields).map(([k, el]) => [k, el.value.trim()]));

    const refreshHint = () => {
      const mode = modeOf();
      section.querySelectorAll('.set-seg-opt').forEach(opt => opt.classList.toggle('active', opt.querySelector('input').value === mode));
      dirRow.hidden = mode !== 'custom';
      cosBox.hidden = mode !== 'cos';
      if (mode === 'custom') {
        hint.textContent = dirInput.value ? '保存到：' + dirInput.value : '未选目录时按默认位置处理。';
      } else if (mode === 'cos') {
        hint.textContent = '直传腾讯云 COS 并在 Markdown 中插入公网 HTTPS 链接。';
      } else if (mode === 'project') {
        hint.textContent = '项目根目录 assets/（未打开项目时回落到笔记同目录）。';
      } else {
        hint.textContent = '每篇笔记同目录的 assets/，不存在会自动创建。';
      }
    };
    const persist = () => {
      window.MdPasteImage?.writeSetting?.({ mode: modeOf(), dir: dirInput.value.trim(), cos: cosValue() });
      refreshHint();
    };
    for (const radio of section.querySelectorAll('input[name="paste-img-mode"]')) radio.addEventListener('change', persist);
    dirInput.addEventListener('change', persist);
    for (const el of Object.values(cosFields)) el.addEventListener('change', persist);
    section.querySelector('#paste-img-dir-pick').onclick = async () => {
      try {
        const dir = await window.myIDE.fs.openFolder?.();
        if (!dir) return;
        dirInput.value = dir;
        persist();
      } catch (error) { MI.toast('选择目录失败：' + (error?.message || error), 'err'); }
    };
    section.querySelector('#cos-test').onclick = async () => {
      const result = section.querySelector('#cos-test-result');
      const cfg = cosValue();
      result.textContent = '正在测试…';
      result.style.color = '';
      const probe = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      try {
        const r = await window.myIDE.cosUpload?.({ ...cfg, key: (cfg.prefix ? cfg.prefix.replace(/^\/+|\/+$/g, '') + '/' : '') + 'myide-test.png', body: probe, contentType: 'image/png' });
        if (r?.ok) { result.textContent = '上传成功：' + r.url; result.style.color = 'var(--green)'; }
        else throw Error(r?.error || '未知错误');
      } catch (error) {
        result.textContent = '';
        MI.toast('上传测试失败：' + (error?.message || error), 'err');
      }
    };
    refreshHint();
  }

  // ---------- 外观视图 ----------
  function renderAppearance() {
    clearKeysFilter();
    document.getElementById('set-title').textContent = '外观';
    setSub('即时生效');
    setHint('');
    document.getElementById('set-reset-all').classList.add('hidden');
    const list = document.getElementById('set-list');
    const theme = document.createElement('div');
    const options = document.createElement('div');
    list.replaceChildren(theme, options);
    renderTheme(theme);
    renderAppearanceOptions(options);
    list.scrollTop = 0;
    document.getElementById('set-appearance-links').onclick = event => {
      const target = event.target.closest('button[data-target]')?.dataset.target;
      if (!target) return;
      const heading = list.querySelector('#set-appearance-' + target);
      if (!heading) return;
      if (target === 'background') {
        const fold = heading.closest('details');
        if (fold) fold.open = true;
      }
      heading.scrollIntoView?.({ block: 'start' });
      heading.focus({ preventScroll: true });
    };
  }

  function renderAppearanceOptions(list) {
    let size = 13;
    try { size = parseInt(localStorage.getItem('myide-editor-font') || '13', 10) || 13; } catch {}
    const bg = window.Bg ? Bg.get() : { path: '', opacity: 0.15 };
    const bgOp = Math.round(bg.opacity * 100);
    const GRAD_NAMES = { dusk: '暮色', ocean: '深海', forest: '墨绿', ember: '暖霞', galaxy: '星空', blossom: '粉黛' };
    const bgSummary = bg.path && bg.path.indexOf('grad:') !== 0
      ? bg.path.replace(/^.*[\\/]/, '')
      : (bg.path ? '渐变：' + (GRAD_NAMES[bg.path.slice(5)] || bg.path.slice(5)) : '未设置');
    list.innerHTML = `
      <div class="set-sec">
        <h3 class="set-section-title">排版与氛围</h3>
        <div class="set-row-item">
          <div class="set-row-copy">
            <div class="set-toggle-title" id="set-appearance-font" tabindex="-1">编辑区字号</div>
            <div class="set-toggle-note">代码与 Markdown 编辑器基础字号（10–20px）。</div>
          </div>
          <div class="set-row-ctrl">
            <input id="font-size-range" type="range" min="10" max="20" step="1" value="${size}" aria-label="编辑区字号">
            <span class="set-value"><span id="font-size-val">${size}</span> px</span>
            <button type="button" class="tb-btn set-ghost-btn" id="font-reset">默认</button>
          </div>
        </div>
        <div id="set-appearance-pet" tabindex="-1">
          ${switchRowHtml('pet-enable', !!(window.Pet && Pet.isOn()), '桌面玩偶', '在窗口右下角显示互动玩偶，点击可切换形象。')}
        </div>
        <details class="set-fold" id="set-bg-fold" ${bg.path ? 'open' : ''}>
          <summary id="set-appearance-background" tabindex="-1">${CHEV_SVG} 窗口背景图与渐变 <span class="set-fold-meta set-hint-path">${esc(bgSummary)}</span></summary>
          <div class="set-fold-body">
            <div class="set-button-row" style="margin-top:0">
              <button type="button" class="tb-btn primary" id="bg-pick">${icon('M2 3h12v10H2zM2 10l3-3 3 3 2-2 4 4M10 5h.1')} 选择图片…</button>
              <button type="button" class="tb-btn" id="bg-clear">清除</button>
              <span class="spacer"></span>
              <div class="bg-fit-opts">
                <button type="button" class="bg-fit-opt ${bg.fit === 'cover' ? 'sel' : ''}" data-fit="cover" ${bg.path ? '' : 'disabled'} title="缩放至铺满窗口（可能裁切）">铺满</button>
                <button type="button" class="bg-fit-opt ${bg.fit === 'contain' ? 'sel' : ''}" data-fit="contain" ${bg.path ? '' : 'disabled'} title="完整显示图片（可能留边）">完整</button>
                <button type="button" class="bg-fit-opt ${bg.fit === 'tile' ? 'sel' : ''}" data-fit="tile" ${bg.path ? '' : 'disabled'} title="按原图大小平铺">平铺</button>
              </div>
            </div>
            <div class="grad-opts">
              <button type="button" class="grad-opt ${bg.path === 'grad:dusk' ? 'sel' : ''}" data-grad="dusk" title="暮色">暮色</button>
              <button type="button" class="grad-opt ${bg.path === 'grad:ocean' ? 'sel' : ''}" data-grad="ocean" title="深海">深海</button>
              <button type="button" class="grad-opt ${bg.path === 'grad:forest' ? 'sel' : ''}" data-grad="forest" title="墨绿">墨绿</button>
              <button type="button" class="grad-opt ${bg.path === 'grad:ember' ? 'sel' : ''}" data-grad="ember" title="暖霞">暖霞</button>
              <button type="button" class="grad-opt ${bg.path === 'grad:galaxy' ? 'sel' : ''}" data-grad="galaxy" title="星空">星空</button>
              <button type="button" class="grad-opt ${bg.path === 'grad:blossom' ? 'sel' : ''}" data-grad="blossom" title="粉黛">粉黛</button>
            </div>
            <div class="set-grid-2" style="margin-top:12px">
              <div class="set-field">
                <label class="m-label" for="bg-op-range">透明度 <span class="set-value"><span id="bg-op-val">${bgOp}</span>%</span></label>
                <input id="bg-op-range" type="range" min="5" max="50" step="1" value="${bgOp}" ${bg.path ? '' : 'disabled'}>
              </div>
              <div class="set-field">
                <label class="m-label" for="bg-pos-sel">对齐位置（铺满裁切时）</label>
                <select id="bg-pos-sel" ${bg.path ? '' : 'disabled'}>
                  <option value="center" ${bg.pos === 'center' ? 'selected' : ''}>居中</option>
                  <option value="top" ${bg.pos === 'top' ? 'selected' : ''}>顶部居中</option>
                  <option value="bottom" ${bg.pos === 'bottom' ? 'selected' : ''}>底部居中</option>
                  <option value="left" ${bg.pos === 'left' ? 'selected' : ''}>左侧居中</option>
                  <option value="right" ${bg.pos === 'right' ? 'selected' : ''}>右侧居中</option>
                  <option value="top left" ${bg.pos === 'top left' ? 'selected' : ''}>左上</option>
                  <option value="top right" ${bg.pos === 'top right' ? 'selected' : ''}>右上</option>
                  <option value="bottom left" ${bg.pos === 'bottom left' ? 'selected' : ''}>左下</option>
                  <option value="bottom right" ${bg.pos === 'bottom right' ? 'selected' : ''}>右下</option>
                </select>
              </div>
            </div>
          </div>
        </details>
      </div>`;
    const range = document.getElementById('font-size-range');
    range.addEventListener('input', () => {
      const v = parseInt(range.value, 10);
      document.getElementById('font-size-val').textContent = v;
      if (window.Viewer) Viewer.applyFontSize(v);
    });
    document.getElementById('font-reset').onclick = () => {
      range.value = 13;
      document.getElementById('font-size-val').textContent = 13;
      if (window.Viewer) Viewer.applyFontSize(13);
    };
    const opRange = document.getElementById('bg-op-range');
    const refreshPath = () => {
      const cur = window.Bg ? Bg.get() : { path: '' };
      const hint = document.querySelector('.set-hint-path');
      if (hint) {
        if (!cur.path) hint.textContent = '未设置';
        else if (cur.path.indexOf('grad:') === 0) hint.textContent = '渐变：' + (GRAD_NAMES[cur.path.slice(5)] || cur.path.slice(5));
        else hint.textContent = cur.path.replace(/^.*[\\/]/, '');
      }
      opRange.disabled = !cur.path;
      const posSel = document.getElementById('bg-pos-sel');
      if (posSel) posSel.disabled = !cur.path;
      $all('.bg-fit-opt').forEach((b) => { b.disabled = !cur.path; });
    };
    document.getElementById('bg-pick').onclick = async () => {
      const p = await window.myIDE.fs.pickImage();
      if (p) {
        Bg.set(p);
        $all('.grad-opt').forEach((x) => x.classList.remove('sel'));
        refreshPath();
      }
    };
    document.getElementById('bg-clear').onclick = () => {
      Bg.set('');
      opRange.value = 15;
      document.getElementById('bg-op-val').textContent = 15;
      refreshPath();
      $all('.grad-opt').forEach((x) => x.classList.remove('sel'));
    };
    $all('.grad-opt').forEach((b) => {
      b.onclick = () => {
        Bg.set('grad:' + b.dataset.grad);
        $all('.grad-opt').forEach((x) => x.classList.remove('sel'));
        b.classList.add('sel');
        refreshPath();
      };
    });
    opRange.addEventListener('input', () => {
      const v = parseInt(opRange.value, 10);
      document.getElementById('bg-op-val').textContent = v;
      if (window.Bg) Bg.setOpacity(v / 100);
    });
    $all('.bg-fit-opt').forEach((b) => {
      b.onclick = () => {
        if (b.disabled) return;
        Bg.setFit(b.dataset.fit);
        $all('.bg-fit-opt').forEach((x) => x.classList.remove('sel'));
        b.classList.add('sel');
      };
    });
    const posSel = document.getElementById('bg-pos-sel');
    if (posSel) posSel.addEventListener('change', () => { if (!posSel.disabled) Bg.setPos(posSel.value); });
    const petCb = document.getElementById('pet-enable');
    if (petCb && window.Pet) petCb.addEventListener('change', () => { Pet.setPetOn(petCb.checked); });
  }

  function renderTheme(list) {
    if (!list.isConnected) return;
    const colorsOpen = list.querySelector('#set-custom-colors')?.open;
    const custom = Theme.getCustom ? Theme.getCustom() : { accent: Theme.getAccent ? Theme.getAccent() : '' };
    const fields = Theme.getFields ? Theme.getFields() : { accent: { label: '强调色', group: '' } };
    const FALLBACKS = {
      accent: '#4f9cd6', green: '#6aab73', red: '#d16969',
      bg: '#1e1e1e', bgPanel: '#191919', bgHover: '#2a2a2a', bgSelected: '#2d4f6b', bgInput: '#232323', panelStrong: '#202020',
      text: '#b8b8b8', textBright: '#e4e4e4', textDim: '#808080', editorText: '#c8c8c8', codeText: '#e8c98a',
      border: '#101010', borderMid: '#3a3a3a', btnBorder: '#333333',
    };
    const currentColor = key => {
      if (!fields[key]?.css) return custom[key] || FALLBACKS[key] || '#888888';
      const probe = document.createElement('span'); probe.hidden = true;
      probe.style.color = `var(${fields[key].css})`; document.body.append(probe);
      const resolved = getComputedStyle(probe).color; probe.remove();
      const rgb = resolved.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
      const srgb = resolved.match(/^color\(srgb\s+([\d.e+-]+)\s+([\d.e+-]+)\s+([\d.e+-]+)/);
      const channels = rgb ? rgb.slice(1, 4).map(Number) : srgb ? srgb.slice(1, 4).map(v => Number(v) * 255) : null;
      if (!channels) return custom[key] || FALLBACKS[key] || '#888888';
      return '#' + channels.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
    };
    const groups = [];
    for (const k in fields) {
      const g = fields[k].group || '其他';
      if (!groups.some((x) => x.name === g)) groups.push({ name: g, keys: [] });
      groups.find((x) => x.name === g).keys.push(k);
    }
    const colorRows = groups.map((g) => `
      <div class="ct-group">
        <div class="ct-group-title">${g.name}</div>
        ${g.keys.map((k) => `
        <div class="custom-theme-row" data-field="${k}">
          <span class="custom-theme-label">${fields[k].label}</span>
          <span class="custom-theme-ctrl">
            <input class="ct-color" type="color" value="${currentColor(k)}" aria-label="调整${fields[k].label}" title="调整${fields[k].label}">
            <button type="button" class="tb-btn ct-reset" title="此项恢复主题默认" aria-label="恢复${fields[k].label}主题默认"><svg class="ic" style="width:12px;height:12px" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>
          </span>
        </div>`).join('')}
      </div>`).join('');
    list.innerHTML = `
      <div class="set-sec">
        <h3 class="set-section-title" id="set-appearance-theme" tabindex="-1">界面主题</h3>
        <div class="theme-options" role="group" aria-label="界面主题"></div>
        <details class="set-fold" id="set-custom-colors" ${colorsOpen ? 'open' : ''}>
          <summary>${CHEV_SVG} 自定义配色与主题快照 <span class="set-fold-meta">可逐项微调</span></summary>
          <div class="set-fold-body">
            ${colorRows}
            <div class="set-button-row">
              <button type="button" class="tb-btn primary" id="ut-save">${icon('M3 2h8l2 2v10H3zM5 2v4h5V2M5 14v-4h6v4')} 保存为自定义主题</button>
              <button type="button" class="tb-btn" id="custom-theme-reset-all">全部恢复主题默认</button>
            </div>
          </div>
        </details>
      </div>`;
    const grid = list.querySelector('.theme-options');
    for (const choice of Theme.choices()) {
      const card = document.createElement('div'); card.className = 'theme-card';
      const button = document.createElement('button');
      const selected = choice.id === Theme.current();
      button.type = 'button'; button.className = 'theme-opt';
      button.classList.toggle('sel', selected); button.classList.toggle('ut', !!choice.userId);
      if (choice.userId) button.dataset.ut = choice.userId; else button.dataset.th = choice.id;
      button.setAttribute('aria-pressed', String(selected)); button.title = choice.name;
      const label = document.createElement('span'); label.className = 'theme-opt-name'; label.textContent = choice.name;
      button.append(Theme.makeSwatch(choice), label); card.appendChild(button);
      button.onclick = () => {
        if (choice.id === Theme.current()) return;
        const focus = document.activeElement === button;
        Theme.set(choice.id);
        renderTheme(list);
        if (focus) list.querySelector('.theme-opt.sel')?.focus({ preventScroll: true });
      };
      if (choice.userId) {
        const del = document.createElement('button');
        del.type = 'button'; del.className = 'ut-del';
        del.innerHTML = '<svg class="ic" style="width:12px;height:12px" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
        del.title = '删除主题'; del.setAttribute('aria-label', '删除主题「' + choice.name + '」');
        del.onclick = async () => {
          if (!await Modal.confirm('删除主题', '确定删除自定义主题「' + choice.name + '」吗？')) return;
          Theme.removeUserTheme(choice.userId);
          renderTheme(list);
        };
        card.appendChild(del);
      }
      grid.appendChild(card);
    }
    const saveBtn = list.querySelector('#ut-save');
    if (saveBtn) {
      saveBtn.onclick = async () => {
        const nm = await Modal.prompt('保存为自定义主题', '主题名称：', '我的主题');
        if (!nm || !nm.trim()) return;
        const id = Theme.addUserTheme(nm.trim());
        Theme.set('user:' + id);
        renderTheme(list);
      };
    }
    list.querySelectorAll('.custom-theme-row').forEach((row) => {
      const key = row.dataset.field;
      const input = row.querySelector('.ct-color');
      const reset = row.querySelector('.ct-reset');
      input.addEventListener('input', () => Theme.pick(key, input.value));
      reset.onclick = () => { Theme.pick(key, ''); input.value = currentColor(key); };
    });
    const resetAll = list.querySelector('#custom-theme-reset-all');
    if (resetAll) {
      resetAll.onclick = () => {
        Theme.clearCustom();
        list.querySelectorAll('.custom-theme-row').forEach((row) => {
          row.querySelector('.ct-color').value = currentColor(row.dataset.field);
        });
      };
    }
  }

  // ---------- Git 视图 ----------
  const CAP_LABEL = {
    merge: 'Merge', rebase: 'Rebase', stash: 'Git Stash', hooks: 'Hooks',
    partialStaging: 'Hunk staging', credential: 'Credential Helper', worktree: 'Worktree',
  };
  function capChips(caps) {
    return Object.keys(CAP_LABEL).map((k) => '<span class="cap ' + (caps && caps[k] ? 'on' : 'off') + '">'
      + '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="' + (caps && caps[k] ? 'M3.2 8.2 6.5 11.5 12.8 4.8' : 'M4 4l8 8M12 4l-8 8') + '"/></svg>' + CAP_LABEL[k] + '</span>').join('');
  }
  function backendSectionHtml() {
    return `
      <div class="set-sec">
        <div class="set-sec-head">
          <h3 class="set-section-title">原生 Git 后端</h3>
          <button type="button" class="tb-btn" id="git-exe-detect">自动检测</button>
        </div>
        <div id="git-backend-status" class="git-native-status"><span class="dim">检测中…</span></div>
        <details class="set-fold" id="git-exe-fold">
          <summary>${CHEV_SVG} 自定义可执行文件路径 <span class="set-fold-meta" id="git-exe-meta">留空使用 PATH</span></summary>
          <div class="set-fold-body">
            <div class="git-native-row">
              <input id="git-exe" type="text" placeholder="git 可执行文件路径（留空 = 用 PATH 里的 git）" spellcheck="false">
              <button type="button" class="tb-btn" id="git-exe-test">测试路径</button>
              <button type="button" class="tb-btn primary" id="git-exe-save">保存</button>
            </div>
          </div>
        </details>
      </div>`;
  }
  function paintBackend(info) {
    const box = document.getElementById('git-backend-status');
    if (!box || !info) return;
    const g = info.git || {}, caps = info.caps || {}, fb = info.fallback || {};
    const src = g.source === 'configured' ? '手动配置' : (g.source === 'PATH' ? 'PATH' : '自动探测');
    if (g.available) {
      box.innerHTML =
        '<div class="set-status-line"><span class="set-dot"></span><b>Git ' + esc(g.version) + '</b><span class="dim">' + esc(g.exe) + '（' + src + (fb.name ? ' · 回退 ' + esc(fb.name) + (fb.version ? ' ' + esc(fb.version) : '') : '') + '）</span></div>' +
        '<div class="git-native-caps">' + capChips(caps) + '</div>';
    } else {
      box.innerHTML =
        '<div class="set-status-line"><span class="set-dot err"></span><span class="warn">未检测到本机 Git' + (g.error ? '（' + esc(g.error) + '）' : '') + '</span></div>' +
        '<div class="git-native-line dim" style="margin-top:6px">基础 Git 可用（isomorphic-git ' + esc(fb.version || '') + '）；以下高级能力需本机 Git：</div>' +
        '<div class="git-native-caps">' + capChips(caps) + '</div>';
      const fold = document.getElementById('git-exe-fold');
      if (fold) fold.open = true;
    }
    const inp = document.getElementById('git-exe');
    if (inp) inp.value = g.source === 'configured' ? (g.exe || '') : '';
    const meta = document.getElementById('git-exe-meta');
    if (meta) meta.textContent = g.source === 'configured' ? '已自定义路径' : '当前使用 ' + src;
  }
  async function refreshBackend(force) {
    const box = document.getElementById('git-backend-status');
    if (box) box.innerHTML = '<div class="set-status-line"><span class="set-dot warn"></span><span class="dim">检测中…</span></div>';
    let info = null;
    try { info = await window.myIDE.git.backendInfo(!!force); } catch (e) { if (box) box.innerHTML = '<div class="set-status-line"><span class="set-dot err"></span><span class="warn">探测失败：' + esc(String(e && e.message || e)) + '</span></div>'; return null; }
    paintBackend(info);
    return info;
  }

  async function renderGit() {
    clearKeysFilter();
    document.getElementById('set-title').textContent = 'Git';
    setSub('提交作者写入当前仓库 .git/config');
    setHint('');
    document.getElementById('set-reset-all').classList.add('hidden');
    const list = document.getElementById('set-list');
    list.innerHTML = '<div class="git-empty">加载中…</div>';
    const cfg = await window.myIDE.git.getUserConfig(App.root);
    list.innerHTML = (cfg.isRepo ? `
      <div class="set-sec">
        <div class="set-sec-head">
          <h3 class="set-section-title">提交作者</h3>
          <button type="button" class="tb-btn primary" id="git-cfg-save">保存</button>
        </div>
        <div class="set-grid-2">
          <div class="set-field"><label class="m-label" for="git-cfg-name">用户名</label><input id="git-cfg-name" type="text" placeholder="如：zhangsan" value="${esc(cfg.name)}"></div>
          <div class="set-field"><label class="m-label" for="git-cfg-email">邮箱</label><input id="git-cfg-email" type="text" placeholder="如：zhangsan@example.com" value="${esc(cfg.email)}"></div>
        </div>
      </div>` : '<div class="set-sec"><div class="set-status-line"><span class="set-dot warn"></span><span class="dim">当前项目不是 Git 仓库，仓库级作者信息暂不可用。</span></div></div>')
      + backendSectionHtml();

    const saveBtn = document.getElementById('git-cfg-save');
    if (saveBtn) saveBtn.onclick = async () => {
      const name = document.getElementById('git-cfg-name').value.trim();
      const email = document.getElementById('git-cfg-email').value.trim();
      if (!name || !email) { MI.toast('用户名和邮箱不能为空', 'err'); return; }
      const r = await window.myIDE.git.setUserConfig(App.root, { name, email });
      if (!r.ok) MI.toast('保存失败: ' + r.error, 'err');
    };

    document.getElementById('git-exe-detect').onclick = async () => {
      const r = await window.myIDE.git.testGitExe('');
      if (r && r.ok) { await refreshBackend(true); }
      else MI.toast('没找到可用的 git（PATH / 常见安装位置都试过了）', 'err');
    };
    document.getElementById('git-exe-test').onclick = async () => {
      const cand = document.getElementById('git-exe').value.trim();
      const r = await window.myIDE.git.testGitExe(cand);
      const box = document.getElementById('git-backend-status');
      if (r && r.ok) { if (box) box.innerHTML = '<div class="set-status-line"><span class="set-dot"></span><b>' + inlineIcon('M3.2 8.2 6.5 11.5 12.8 4.8', 12) + '可用：Git ' + esc(r.version) + '</b> <span class="dim">' + esc(r.exe) + '</span></div>'; }
      else if (box) box.innerHTML = '<div class="set-status-line"><span class="set-dot err"></span><span class="warn">' + inlineIcon('M4 4l8 8M12 4l-8 8', 12) + '不可用：' + esc((r && r.error) || '未知错误') + '</span></div>';
    };
    document.getElementById('git-exe-save').onclick = async () => {
      const cand = document.getElementById('git-exe').value.trim();
      const info = await window.myIDE.git.setGitExe(cand);
      paintBackend(info);
      if (!(info && info.git && info.git.available)) MI.toast('已保存，但该路径没跑起来', 'err');
    };
    await refreshBackend(false);
  }

  // ---------- 翻译（LLM）视图 ----------
  function renderTranslate() {
    clearKeysFilter();
    document.getElementById('set-title').textContent = '翻译';
    setSub('自动保存 · API Key 仅存本机');
    setHint('');
    document.getElementById('set-reset-all').classList.add('hidden');
    const list = document.getElementById('set-list'), cfg = Translate.getConfig(), profiles = Translate.getProfiles(), presets = Translate.presets();
    let current = profiles.find(p => p.id === cfg.id) || profiles[0], target = cfg.target || '中文';
    if (!current) { current = { id: 'profile-' + Date.now(), name: '翻译服务', provider: 'custom', baseUrl: '', model: '', apiKey: '' }; profiles.push(current); }
    const providerOf = p => p.customProvider ? 'custom' : presets.find(x => x.id === p.provider && x.id !== 'custom')?.id || presets.find(x => x.baseUrl && x.baseUrl.replace(/\/+$/, '') === String(p.baseUrl || '').replace(/\/+$/, ''))?.id || 'custom';
    const option = (value, label) => '<option value="' + esc(value) + '">' + esc(label) + '</option>';
    function read() {
      for (const [key, id] of [['name', 'name'], ['baseUrl', 'url'], ['model', 'model'], ['apiKey', 'key']]) current[key] = document.getElementById('tr-cfg-' + id).value.trim();
      target = document.getElementById('tr-cfg-target').value.trim() || '中文';
      current.providerConfigs = { ...current.providerConfigs, [providerOf(current)]: { name: current.name, baseUrl: current.baseUrl, model: current.model, apiKey: current.apiKey } };
    }
    function persist() {
      try {
        Translate.saveProfiles(profiles, current.id, { target });
        const el = document.getElementById('tr-cfg-result');
        if (el) el.textContent = '已自动保存 · 当前使用：' + (current.name || current.model || '未命名服务');
        return true;
      } catch (error) {
        const el = document.getElementById('tr-cfg-result');
        if (el) el.textContent = '保存失败：' + error.message;
        return false;
      }
    }
    function paint() {
      list.innerHTML = `<div class="set-sec">
        <div class="set-sec-head">
          <h3 class="set-section-title">翻译服务</h3>
          <button type="button" class="tb-btn" id="tr-cfg-test">${icon('M6 2.5v3M10 2.5v3M4 5.5h8v2a4 4 0 0 1-8 0zM8 11.5v2.5')} 测试当前配置</button>
        </div>
        <div class="set-input-row" style="margin-bottom:12px">
          <select id="tr-cfg-profile" aria-label="已保存的配置">${profiles.map(p => option(p.id, p.name || '未命名服务')).join('')}</select>
          <button type="button" class="tb-btn" id="tr-cfg-add">${icon('M8 3.5v9M3.5 8h9')} 新增</button>
          <button type="button" class="tb-btn set-danger-btn" id="tr-cfg-remove" title="删除此配置" aria-label="删除此配置">${icon('M3 4.5h10M6 4.5V3h4v1.5M5 4.5l.6 8.5h4.8l.6-8.5')}</button>
        </div>
        <div class="set-grid-2">
          <div class="set-field"><label class="m-label" for="tr-cfg-name">配置名称</label><input id="tr-cfg-name" value="${esc(current.name || '')}" placeholder="例如：DeepSeek 日常翻译"></div>
          <div class="set-field"><label class="m-label" for="tr-cfg-preset">厂商预设</label><select id="tr-cfg-preset" aria-label="当前配置的厂商">${presets.map(p => option(p.id, p.name)).join('')}</select></div>
          <div class="set-field"><label class="m-label" for="tr-cfg-model">模型名称</label><input id="tr-cfg-model" list="tr-cfg-models" value="${esc(current.model || '')}" spellcheck="false"><datalist id="tr-cfg-models">${(presets.find(p => p.id === providerOf(current))?.models || []).map(m => option(m, m)).join('')}</datalist></div>
          <div class="set-field"><label class="m-label" for="tr-cfg-target">默认目标语言</label><input id="tr-cfg-target" list="tr-cfg-languages" value="${esc(target)}"><datalist id="tr-cfg-languages">${Translate.LANGUAGES.map(l => option(l, l)).join('')}</datalist></div>
        </div>
        <div class="set-field"><label class="m-label" for="tr-cfg-url">服务地址（OpenAI 兼容 Base URL）</label><input id="tr-cfg-url" value="${esc(current.baseUrl || '')}" spellcheck="false"></div>
        <div class="set-field"><label class="m-label" for="tr-cfg-key">API Key <span class="set-field-hint">本地服务可留空</span></label><input id="tr-cfg-key" type="password" autocomplete="off" value="${esc(current.apiKey || '')}" spellcheck="false"></div>
        <button type="button" class="sr-only" id="tr-cfg-save" tabindex="-1" aria-hidden="true">保存全部配置</button>
        <div class="set-note" id="tr-cfg-result" role="status">各厂商地址、模型与 Key 分别保留，修改自动保存。</div>
      </div>`;
      for (const id of ['name', 'url', 'key', 'model', 'target']) document.getElementById('tr-cfg-' + id).addEventListener('input', () => { read(); persist(); });
      document.getElementById('tr-cfg-profile').value = current.id;
      document.getElementById('tr-cfg-preset').value = providerOf(current);
      document.getElementById('tr-cfg-preset').onchange = e => {
        const selected = presets.find(p => p.id === e.target.value); if (!selected) return;
        read(); const old = presets.find(p => p.id === providerOf(current));
        const saved = Object.hasOwn(current.providerConfigs, selected.id) ? current.providerConfigs[selected.id] : null;
        if (saved) Object.assign(current, saved);
        else if (selected.id !== 'custom') {
          if (!current.name || current.name === '原有翻译服务' || current.name === '翻译服务' || current.name === old?.name) current.name = selected.name;
          Object.assign(current, { baseUrl: selected.baseUrl, model: selected.models[0] || '', apiKey: '' });
        }
        Object.assign(current, { provider: selected.id, customProvider: selected.id === 'custom' }); paint();
        persist();
      };
      document.getElementById('tr-cfg-profile').onchange = e => { read(); current = profiles.find(p => p.id === e.target.value); paint(); persist(); };
      document.getElementById('tr-cfg-add').onclick = () => { read(); const p = presets.find(p => p.id === document.getElementById('tr-cfg-preset').value) || { id: 'custom', name: '自定义', baseUrl: '', models: [] }; current = { id: 'profile-' + Date.now() + '-' + Math.random().toString(16).slice(2, 8), name: p.name, provider: p.id, baseUrl: p.baseUrl, model: p.models[0] || '', apiKey: '' }; profiles.push(current); paint(); persist(); };
      document.getElementById('tr-cfg-remove').onclick = async () => { read(); const ok = window.Modal?.confirm ? await Modal.confirm('删除翻译配置', '删除当前翻译配置？') : window.confirm('删除当前翻译配置？'); if (!ok) return; profiles.splice(profiles.indexOf(current), 1); if (!profiles.length) profiles.push({ id: 'profile-' + Date.now(), name: '自定义翻译服务', provider: 'custom', baseUrl: '', model: '', apiKey: '' }); current = profiles[0]; paint(); persist(); };
      document.getElementById('tr-cfg-save').onclick = () => { try { read(); Translate.saveProfiles(profiles, current.id, { target }); paint(); document.getElementById('tr-cfg-result').textContent = '已保存 ' + profiles.length + ' 个配置，当前使用：' + (current.name || '未命名服务'); } catch (error) { MI.toast('保存失败：' + error.message, 'err'); } };
      document.getElementById('tr-cfg-test').onclick = async () => {
        read(); if (!persist()) return; const { providerConfigs, ...testing } = current; const result = document.getElementById('tr-cfg-result'), button = document.getElementById('tr-cfg-test');
        if (!testing.baseUrl || !testing.model) { result.textContent = '请先填写服务地址和模型名称'; return; } button.disabled = true; result.textContent = '正在测试当前配置…';
        let r; try { r = await window.myIDE.llm.chat(testing, [{ role: 'user', content: '回复"OK"两个字母即可' }]); } catch (error) { r = { error: error.message }; }
        if (!result.isConnected) return; button.disabled = false; result.textContent = r && !r.error && r.text ? '连接成功：' + r.text.slice(0, 80) : '连接失败：' + (r?.error || '空响应');
      };
    }
    paint();
  }

  // ---------- AI 助手视图（按引擎渐进披露） ----------
  function renderAi() {
    clearKeysFilter();
    document.getElementById('set-title').textContent = 'AI 助手';
    setHint('');
    document.getElementById('set-reset-all').classList.add('hidden');
    const list = document.getElementById('set-list');
    const cfg = window.AiPanel ? AiPanel.getConfig() : {};
    const provs = (window.AiPanel && AiPanel.PROVIDERS) || [];
    const curProv = (window.AiPanel && AiPanel.providerOf(cfg)) || provs[provs.length - 1];
    const initEngine = ['dsh', 'codex', 'codex-cli', 'antigravity', 'antigravity-desktop'].includes(cfg.engine) ? cfg.engine : 'standard';
    list.innerHTML = `
      <div class="set-sec">
        <div class="set-sec-head"><h3 class="set-section-title">执行模式</h3></div>
        <select id="ai-cfg-engine" class="sr-only" aria-hidden="true" tabindex="-1">
          ${AI_ENGINES.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}
        </select>
        <div class="set-engine-grid" role="radiogroup" aria-label="AI 执行模式">
          ${AI_ENGINES.map(e => `
            <button type="button" class="set-eng-card ${initEngine === e.id ? 'active' : ''}" data-eng="${e.id}" aria-pressed="${initEngine === e.id}">
              <span class="set-eng-name">${esc(e.name)}</span>
              <span class="set-eng-tag">${esc(e.tag)}</span>
            </button>`).join('')}
        </div>
      </div>

      <div id="ai-cfg-antigravity-desktop-note" class="set-sec hidden">
        <div class="set-sec-head"><h3 class="set-section-title">Antigravity 桌面端联动</h3></div>
        <div class="set-status-line">
          <span class="set-dot"></span>
          <span>自动跟看本地 Antigravity 会话记录与产物；点击 AI 面板左下角状态开关可安装或检查联动插件，无需单独配置启动器。</span>
        </div>
      </div>

      <div id="ai-cfg-antigravity-wrap" class="set-sec hidden">
        <div class="set-sec-head">
          <h3 class="set-section-title">Antigravity 连接</h3>
          <div class="set-row-ctrl">
            <button type="button" id="ai-antigravity-detect" class="tb-btn">检查安装</button>
            <button type="button" id="ai-antigravity-connect" class="tb-btn">${icon('M6 2.5v3M10 2.5v3M4 5.5h8v2a4 4 0 0 1-8 0zM8 11.5v2.5')} 连接</button>
            <button type="button" id="ai-antigravity-open-app" class="tb-btn hidden">打开 Antigravity</button>
          </div>
        </div>
        <div class="set-status-line">
          <span class="set-dot"></span>
          <span id="ai-antigravity-status" role="status">连接本机 Antigravity，使用已有登录态，原生操作遵循 Antigravity 权限。</span>
        </div>
        ${switchRowHtml('ai-cfg-antigravity-project-mcp', cfg.antigravityProjectMcpEnabled === true, '项目树（MCP）', '向 Antigravity CLI 提供当前项目只读目录结构。')}
        <details class="set-fold" ${(cfg.antigravityPath || cfg.antigravityProxy) ? 'open' : ''}>
          <summary>${CHEV_SVG} 启动器与代理（高级） <span class="set-fold-meta">${cfg.antigravityProxy ? '已设代理' : '自动查找'}</span></summary>
          <div class="set-fold-body">
            <div class="set-field">
              <label class="m-label" for="ai-cfg-antigravity">Antigravity 启动器 <span class="set-field-hint">留空自动查找 agy.exe</span></label>
              <div class="set-input-row">
                <input id="ai-cfg-antigravity" type="text" value="${esc(cfg.antigravityPath || '')}" placeholder="agy.exe 的绝对路径" spellcheck="false">
                <button type="button" id="ai-antigravity-pick" class="tb-btn">选择启动器</button>
              </div>
            </div>
            <div class="set-field">
              <label class="m-label" for="ai-cfg-antigravity-proxy">Antigravity 代理地址 <span class="set-field-hint">留空跟随系统代理，仅作用于 CLI</span></label>
              <input id="ai-cfg-antigravity-proxy" type="text" value="${esc(cfg.antigravityProxy || '')}" placeholder="例如 http://127.0.0.1:10808" spellcheck="false">
            </div>
          </div>
        </details>
      </div>

      <div id="ai-cfg-dsh-wrap" class="set-sec hidden">
        <div class="set-sec-head">
          <h3 class="set-section-title">DeepSeek Harness</h3>
          <button type="button" id="ai-dsh-detect" class="tb-btn">检查安装</button>
        </div>
        <div class="set-status-line">
          <span class="set-dot"></span>
          <span id="ai-dsh-status" role="status">连接本机 Harness，使用原生会话、工具、Skills 和插件；模型与推理选项由 Harness 返回。</span>
        </div>
        <details class="set-fold" ${cfg.dshPath ? 'open' : ''}>
          <summary>${CHEV_SVG} 启动器路径（高级） <span class="set-fold-meta">${cfg.dshPath ? '已自定义' : '自动查找'}</span></summary>
          <div class="set-fold-body">
            <div class="set-field">
              <label class="m-label" for="ai-cfg-dsh">DSH 启动器（桌面版 dsh.cmd）</label>
              <div class="set-input-row">
                <input id="ai-cfg-dsh" type="text" value="${esc(cfg.dshPath || '')}" placeholder="DeepSeek Harness\\resources\\runtime\\cli\\bin\\dsh.cmd" spellcheck="false">
                <button type="button" id="ai-dsh-pick" class="tb-btn">选择启动器</button>
              </div>
            </div>
          </div>
        </details>
      </div>

      <div id="ai-cfg-codex-wrap" class="set-sec hidden">
        <div class="set-sec-head">
          <h3 class="set-section-title">Codex 连接</h3>
          <button type="button" id="ai-codex-detect" class="tb-btn">检查安装</button>
        </div>
        <div class="set-status-line">
          <span class="set-dot"></span>
          <span id="ai-codex-status" role="status">使用本机 Codex 已有登录态；模型由 Codex 提供，原生权限可在输入框的盾牌菜单设置。</span>
        </div>
        <details class="set-fold" ${(cfg.codexPath || cfg.codexDesktopPath) ? 'open' : ''}>
          <summary>${CHEV_SVG} 启动器与桌面端路径（高级） <span class="set-fold-meta">${(cfg.codexPath || cfg.codexDesktopPath) ? '已自定义' : '自动查找'}</span></summary>
          <div class="set-fold-body">
            <div class="set-field">
              <label class="m-label" for="ai-cfg-codex">Codex CLI 启动器 <span class="set-field-hint">留空自动查找</span></label>
              <div class="set-input-row">
                <input id="ai-cfg-codex" type="text" value="${esc(cfg.codexPath || '')}" placeholder="codex.cmd / codex.exe" spellcheck="false">
                <button type="button" id="ai-codex-pick" class="tb-btn">选择启动器</button>
              </div>
            </div>
            <div class="set-field">
              <label class="m-label" for="ai-cfg-codex-desktop">Codex 桌面端路径（Windows）</label>
              <div class="set-input-row">
                <input id="ai-cfg-codex-desktop" type="text" value="${esc(cfg.codexDesktopPath || '')}" placeholder="桌面应用的 .exe 绝对路径" spellcheck="false">
                <button type="button" id="ai-codex-desktop-pick" class="tb-btn">选择桌面端</button>
              </div>
            </div>
          </div>
        </details>
      </div>

      <div id="ai-cfg-standard-wrap" class="set-sec hidden">
        <div class="set-sec-head"><h3 class="set-section-title">模型与服务</h3></div>
        <div class="set-grid-2">
          <div class="set-field">
            <label class="m-label" for="ai-cfg-prov">服务商</label>
            <select id="ai-cfg-prov">${provs.map((p) => '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>').join('')}</select>
          </div>
          <div class="set-field">
            <label class="m-label" for="ai-cfg-model">模型</label>
            <input id="ai-cfg-model" type="text" list="ai-model-list" placeholder="从下拉选或手动输入" value="${esc(cfg.model || '')}" spellcheck="false">
            <datalist id="ai-model-list"></datalist>
          </div>
        </div>
        <div class="set-field">
          <label class="m-label" for="ai-cfg-key">API Key <span class="set-field-hint">Ollama 等本地服务可留空</span></label>
          <input id="ai-cfg-key" type="password" autocomplete="off" placeholder="sk-…" value="${esc(cfg.apiKey || '')}" spellcheck="false">
        </div>
        <details class="set-fold" id="ai-cfg-adv" ${(cfg.systemPrompt || cfg.inlineComplete || (curProv && curProv.id === 'custom')) ? 'open' : ''}>
          <summary>${CHEV_SVG} 高级选项（服务地址 / 系统提示词 / 行内补全） <span class="set-fold-meta">${cfg.inlineComplete ? '行内补全已开' : '默认'}</span></summary>
          <div class="set-fold-body">
            <div class="set-field">
              <label class="m-label" for="ai-cfg-url">服务地址（Base URL）</label>
              <input id="ai-cfg-url" type="text" placeholder="https://api.openai.com/v1" value="${esc(cfg.baseUrl || '')}" spellcheck="false">
            </div>
            <div class="set-field">
              <label class="m-label" for="ai-cfg-sys">系统提示词（System Prompt）</label>
              <textarea id="ai-cfg-sys" rows="3" placeholder="可选，你是一个编程助手…">${esc(cfg.systemPrompt || '')}</textarea>
            </div>
            ${switchRowHtml('ai-cfg-inline', !!cfg.inlineComplete, '行内补全', '输入停顿后自动生成灰字建议，按 Tab 接受。')}
          </div>
        </details>
      </div>

      <div id="ai-cfg-context-wrap" class="set-sec">
        <div class="set-sec-head"><h3 class="set-section-title">上下文与规则</h3></div>
        ${switchRowHtml('ai-cfg-auto-context', cfg.autoIdeContext === true, '自动附带 IDE 状态和当前文件', '关闭后仅发送你手动 @ 引用或拖拽的附件。')}
        ${switchRowHtml('ai-cfg-inject-rules', cfg.injectMyideRules === true, '附加 MyIDE 操作规则和 MCP 说明', '关闭后不注入内置规则、项目规则或 MCP 说明；已进历史的内容不变，建议新建会话。')}
      </div>

      <div id="ai-cfg-perms-wrap" class="set-sec">
        <div class="set-sec-head">
          <h3 class="set-section-title">MyIDE 工具权限</h3>
          <span class="set-sub-inline">与输入框下方「权限」按钮同步</span>
        </div>
        <div class="set-grid-2">
          <div class="set-field">
            <label class="m-label" for="ai-cfg-permw">文件写入</label>
            <select id="ai-cfg-permw">
              <option value="confirm" ${(!cfg.permWrite || cfg.permWrite === 'confirm') ? 'selected' : ''}>每次确认（默认）</option>
              <option value="auto" ${cfg.permWrite === 'auto' ? 'selected' : ''}>自动应用（保留清空保护）</option>
              <option value="full" ${cfg.permWrite === 'full' ? 'selected' : ''}>完全权限（含清空文件）</option>
              <option value="deny" ${cfg.permWrite === 'deny' ? 'selected' : ''}>禁止写入（只读模式）</option>
            </select>
          </div>
          <div class="set-field">
            <label class="m-label" for="ai-cfg-permr">执行命令</label>
            <select id="ai-cfg-permr">
              <option value="confirm" ${(!cfg.permRun || cfg.permRun === 'confirm') ? 'selected' : ''}>每次弹窗确认（默认）</option>
              <option value="auto" ${cfg.permRun === 'auto' ? 'selected' : ''}>自动执行（拦截危险命令）</option>
              <option value="full" ${cfg.permRun === 'full' ? 'selected' : ''}>完全权限（含危险命令）</option>
              <option value="deny" ${cfg.permRun === 'deny' ? 'selected' : ''}>禁止执行命令</option>
            </select>
          </div>
        </div>
        <details class="set-fold" id="ai-cfg-perms-fold">
          <summary>${CHEV_SVG} 精细规则与已记住授权 <span class="set-fold-meta" id="ai-cfg-perms-meta">白名单 / 命令前缀</span></summary>
          <div class="set-fold-body">
            <div class="set-grid-2">
              <div class="set-field">
                <label class="m-label" for="ai-cfg-allow">写入白名单 <span class="set-field-hint">每行一条，支持 docs/**</span></label>
                <textarea id="ai-cfg-allow" rows="3" placeholder="docs/**&#10;*.md" spellcheck="false">${esc((cfg.allowPaths || []).join('\n'))}</textarea>
              </div>
              <div class="set-field">
                <label class="m-label" for="ai-cfg-deny">需确认的命令前缀 <span class="set-field-hint">完全权限时停用</span></label>
                <textarea id="ai-cfg-deny" rows="3" placeholder="npm publish&#10;docker" spellcheck="false">${esc((cfg.denyCmds || []).join('\n'))}</textarea>
              </div>
            </div>
            <div id="ai-cfg-perms"></div>
          </div>
        </details>
      </div>

      <div class="set-form-actions">
        <button type="button" class="tb-btn primary" id="ai-cfg-save">保存</button>
        <button type="button" class="tb-btn" id="ai-cfg-test">测试连接</button>
        <span class="set-note" id="ai-cfg-save-state" style="margin:0 0 0 6px" role="status"></span>
      </div>`;

    const provSel = document.getElementById('ai-cfg-prov');
    const engineSel = document.getElementById('ai-cfg-engine');
    engineSel.value = initEngine;
    const syncEngine = () => {
      const v = engineSel.value;
      const cur = AI_ENGINES.find(e => e.id === v);
      setSub(cur ? '当前：' + cur.name : '');
      list.querySelectorAll('.set-eng-card').forEach(btn => {
        const on = btn.dataset.eng === v;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', String(on));
      });
      for (const engine of ['dsh', 'codex', 'antigravity']) {
        document.getElementById('ai-cfg-' + engine + '-wrap').classList.toggle('hidden', engine === 'codex' ? !(v === 'codex' || v === 'codex-cli') : v !== engine);
      }
      document.getElementById('ai-cfg-antigravity-desktop-note')?.classList.toggle('hidden', v !== 'antigravity-desktop');
      document.getElementById('ai-cfg-standard-wrap')?.classList.toggle('hidden', v !== 'standard');
      document.getElementById('ai-cfg-context-wrap')?.classList.toggle('hidden', v === 'antigravity-desktop');
      document.getElementById('ai-cfg-perms-wrap')?.classList.toggle('hidden', v === 'antigravity-desktop');
      const testBtn = document.getElementById('ai-cfg-test');
      if (testBtn) testBtn.classList.toggle('hidden', v === 'antigravity-desktop');
    };
    engineSel.onchange = syncEngine;
    list.querySelectorAll('.set-eng-card').forEach(btn => {
      btn.onclick = () => {
        if (engineSel.value === btn.dataset.eng) return;
        engineSel.value = btn.dataset.eng;
        engineSel.dispatchEvent(new Event('change'));
      };
    });
    syncEngine();

    const antigravityConfig = () => ({ ...AiPanel.getConfig(), engine: 'antigravity', antigravityProjectMcpEnabled: document.getElementById('ai-cfg-antigravity-project-mcp').checked, antigravityPath: document.getElementById('ai-cfg-antigravity').value.trim(), antigravityProxy: document.getElementById('ai-cfg-antigravity-proxy').value.trim() });
    document.getElementById('ai-antigravity-pick').onclick = async () => { const file = await window.myIDE.fs.pickFile('选择 Antigravity 启动器', [{ name: 'Antigravity 启动器', extensions: ['exe'] }]); if (file) document.getElementById('ai-cfg-antigravity').value = file; };
    let antigravityConnectedKey = null;
    const checkAntigravity = async (connect = false) => {
      const status = document.getElementById('ai-antigravity-status'), button = document.getElementById(connect ? 'ai-antigravity-connect' : 'ai-antigravity-detect'); if (button.disabled) return; button.disabled = true; status.textContent = connect ? '正在连接 Antigravity…' : '正在检查 Antigravity…';
      try { const config = antigravityConfig(), key = JSON.stringify([config.antigravityPath, config.antigravityProxy, App.root]), target = { engine: 'antigravity', rootId: App.root || '', page: App.getPageContext?.(), ...(connect && antigravityConnectedKey === key ? { reconnect: true } : {}) }; const result = await (connect ? window.myIDE.ai.antigravityConnect(config, target) : window.myIDE.ai.antigravityStatus(config)); if (!connect) document.getElementById('ai-antigravity-open-app').classList.toggle('hidden', result?.desktopAvailable !== true); status.textContent = result?.ok ? [connect ? 'Antigravity 已连接' : '已找到 Antigravity', result.version, result.permission?.label, result.sandbox?.label, result.executionAllowed === false ? '当前页面只读' : ''].filter(Boolean).join(' · ') : result?.error || 'Antigravity 未就绪'; if (result?.ok && connect) { antigravityConnectedKey = key; document.getElementById('ai-antigravity-connect').textContent = '重新连接'; } }
      catch (error) { status.textContent = error.message; } finally { button.disabled = false; }
    };
    document.getElementById('ai-antigravity-open-app').onclick = async () => {
      try {
        const result = await window.myIDE.ai.antigravityOpenApp();
        if (!result?.ok) throw Error(result?.error || '无法打开 Antigravity');
      } catch (error) { MI.toast(error.message, 'err'); }
    };
    document.getElementById('ai-antigravity-detect').onclick = () => checkAntigravity();
    document.getElementById('ai-antigravity-connect').onclick = () => checkAntigravity(true);
    document.getElementById('ai-codex-pick').onclick = async () => { const file = await window.myIDE.fs.pickFile('选择 Codex 启动器', [{ name: 'Codex 启动器', extensions: ['cmd', 'exe', 'ps1'] }]); if (file) document.getElementById('ai-cfg-codex').value = file; };
    document.getElementById('ai-codex-desktop-pick').onclick = async () => {
      const file = await window.myIDE.fs.pickFile('选择 Codex 桌面端', [{ name: '应用程序', extensions: ['exe'] }]);
      if (file) document.getElementById('ai-cfg-codex-desktop').value = file;
    };
    const checkCodex = async () => {
      const status = document.getElementById('ai-codex-status'), button = document.getElementById('ai-codex-detect'); if (button.disabled) return; button.disabled = true; status.textContent = '正在检查本机 Codex…';
      try { const result = await window.myIDE.ai.codexStatus(document.getElementById('ai-cfg-codex').value.trim()); status.textContent = result.ok ? '已找到本机 Codex' + (result.version ? '：' + result.version : '') : result.error || '未找到可用的 Codex'; }
      catch (error) { status.textContent = error.message; } finally { button.disabled = false; }
    };
    document.getElementById('ai-codex-detect').onclick = checkCodex;
    document.getElementById('ai-dsh-pick').onclick = async () => { const file = await window.myIDE.fs.pickFile('选择 DSH 启动器', [{ name: 'DSH 启动器', extensions: ['cmd'] }]); if (file) document.getElementById('ai-cfg-dsh').value = file; };
    document.getElementById('ai-dsh-detect').onclick = async () => { const status = document.getElementById('ai-dsh-status'); status.textContent = '正在检查…'; try { const result = await window.myIDE.ai.dshStatus(document.getElementById('ai-cfg-dsh').value.trim()); status.textContent = result.ok ? '已找到本机 DSH' : result.error; } catch (error) { status.textContent = error.message; } };

    const urlInput = document.getElementById('ai-cfg-url');
    const modelInput = document.getElementById('ai-cfg-model');
    const dl = document.getElementById('ai-model-list');
    const fillProv = (p, keepModel) => {
      if (!keepModel || !urlInput.value) urlInput.value = p.baseUrl || '';
      dl.innerHTML = (p.models || []).map((m) => '<option value="' + esc(m) + '">').join('');
      if (!keepModel && p.models && p.models.length && !p.models.includes(modelInput.value)) modelInput.value = p.models[0];
    };
    provSel.value = curProv ? curProv.id : 'custom';
    fillProv(curProv, true);
    provSel.onchange = () => {
      const p = provs.find((x) => x.id === provSel.value);
      if (p) fillProv(p, false);
    };

    document.getElementById('ai-cfg-save').onclick = async (event) => {
      const button = event.currentTarget; if (button.disabled) return; button.disabled = true;
      const saveState = document.getElementById('ai-cfg-save-state');
      try {
        await AiPanel.setConfig({
          engine: engineSel.value,
          antigravityPath: document.getElementById('ai-cfg-antigravity').value.trim(),
          antigravityProxy: document.getElementById('ai-cfg-antigravity-proxy').value.trim(),
          antigravityProjectMcpEnabled: document.getElementById('ai-cfg-antigravity-project-mcp').checked,
          dshPath: document.getElementById('ai-cfg-dsh').value.trim(),
          codexPath: document.getElementById('ai-cfg-codex').value.trim(),
          codexDesktopPath: document.getElementById('ai-cfg-codex-desktop').value.trim(),
          provider: provSel.value,
          baseUrl: urlInput.value.trim(),
          apiKey: document.getElementById('ai-cfg-key').value.trim(),
          model: modelInput.value.trim(),
          systemPrompt: document.getElementById('ai-cfg-sys').value,
          inlineComplete: document.getElementById('ai-cfg-inline').checked,
          autoIdeContext: document.getElementById('ai-cfg-auto-context').checked,
          injectMyideRules: document.getElementById('ai-cfg-inject-rules').checked,
          permWrite: document.getElementById('ai-cfg-permw').value,
          permRun: document.getElementById('ai-cfg-permr').value,
          allowPaths: document.getElementById('ai-cfg-allow').value.split('\n').map((x) => x.trim()).filter(Boolean),
          denyCmds: document.getElementById('ai-cfg-deny').value.split('\n').map((x) => x.trim()).filter(Boolean),
        });
        if (saveState) { saveState.textContent = '已保存'; setTimeout(() => { if (saveState.isConnected && saveState.textContent === '已保存') saveState.textContent = ''; }, 1800); }
      } catch (error) { MI.toast(error.message || 'AI配置未保存', 'err'); } finally { button.disabled = false; }
    };

    const renderPerms = () => {
      const box = document.getElementById('ai-cfg-perms');
      if (!box || !AiPanel.loadPerms) return;
      const p = AiPanel.loadPerms() || {};
      const items = [];
      const cfg2 = AiPanel.getConfig() || {};
      if (p.write) items.push({ k: 'write', t: '改文件不再询问（本项目）' });
      if (p.run) items.push({ k: 'run', t: '执行任何命令都不再询问（本项目）' });
      for (const c of (p.cmds || [])) items.push({ k: 'cmd:' + c, t: '以「' + c + '」开头的命令不再询问' });
      for (const g of (cfg2.allowPaths || [])) items.push({ k: 'path:' + g, t: '写入路径 ' + g + ' 不询问（改上面白名单框可移除）' });
      const meta = document.getElementById('ai-cfg-perms-meta');
      if (meta) meta.textContent = items.length ? `白名单 / 黑名单 · ${items.length} 条已记住` : '白名单 / 命令前缀';
      box.innerHTML = '<label class="m-label" style="margin-top:10px">已记住的授权（本项目）</label>' +
        (items.length
          ? items.map((it) => '<div class="set-perm-item"><span>' + esc(it.t) + '</span><button type="button" class="tb-btn set-ghost-btn set-danger-btn" data-perm="' + esc(it.k) + '">清除</button></div>').join('')
          : '<div class="set-note" style="margin-top:4px">暂无已记住授权。</div>');
      box.querySelectorAll('[data-perm]').forEach((b) => {
        b.onclick = async () => {
          if (b.disabled) return; b.disabled = true;
          try {
            const k = b.dataset.perm;
            const np = AiPanel.loadPerms() || {};
            if (k.indexOf('path:') === 0) { MI.toast('路径白名单请在上面「写入白名单」框里删除该行后保存', 'err'); return; }
            if (k === 'write') delete np.write;
            else if (k === 'run') delete np.run;
            else if (k.indexOf('cmd:') === 0) np.cmds = (np.cmds || []).filter((x) => x !== k.slice(4));
            await AiPanel.savePerms(np);
            renderPerms();
          } catch (error) { MI.toast(error.message || '清除授权失败', 'err'); } finally { b.disabled = false; }
        };
      });
    };
    renderPerms();

    document.getElementById('ai-cfg-test').onclick = async () => {
      if (engineSel.value === 'antigravity') { await checkAntigravity(true); return; }
      if (engineSel.value === 'codex' || engineSel.value === 'codex-cli') { await checkCodex(); return; }
      if (engineSel.value === 'dsh') { document.getElementById('ai-dsh-detect').click(); return; }
      const c = { baseUrl: urlInput.value.trim(), apiKey: document.getElementById('ai-cfg-key').value.trim(), model: modelInput.value.trim() };
      if (!c.baseUrl || !c.model) { MI.toast('请先填写服务地址和模型名称', 'err'); return; }
      const r = await window.myIDE.ai.chat(c, [{ role: 'user', content: '回复"OK"两个字母即可' }]);
      if (r && r.ok) MI.toast('连接成功：' + (r.text || '').slice(0, 40), 'ok');
      else MI.toast('连接失败：' + ((r && r.error) || '未知错误'), 'err');
    };
  }

  // ---------- 快捷键列表 ----------
  function renderList() {
    const list = document.getElementById('set-list');
    if (!list) return;
    list.innerHTML = '';
    const q = (activeBox?.dataset.category === 'markdown' ? markdownFilter : keysFilter).trim().toLowerCase();
    for (const b of Shortcuts.bindings()) {
      if (activeBox?.dataset.category === 'markdown' && b.category !== 'Markdown') continue;
      if (q && !(b.desc + ' ' + b.id + ' ' + b.combos.join(' ')).toLowerCase().includes(q)) continue;
      const row = document.createElement('div');
      row.className = 'set-row';
      row.dataset.keyAction = b.id;
      const info = document.createElement('div');
      info.className = 'set-info';
      info.innerHTML = `<div class="set-name">${esc(b.desc)}</div><div class="set-desc">${esc(b.scope || b.category || '工作台')}${b.combos.length !== b.effectiveCombos.length ? ' · 配置的键位未全部生效，请重新设置' : ''}</div>`;
      const comboBtn = document.createElement('button');
      comboBtn.type = 'button';
      comboBtn.className = 'set-combo' + (listening === b.id ? ' listening' : '');
      comboBtn.setAttribute('aria-label', `修改「${b.desc}」的快捷键，当前${b.effectiveCombos.join(' 或 ') || '未绑定'}`);
      if (listening === b.id) comboBtn.textContent = '按下新组合键…';
      else if (!b.effectiveCombos.length) { comboBtn.textContent = '未绑定'; comboBtn.classList.add('unbound'); }
      else for (const combo of b.effectiveCombos) {
        const option = document.createElement('span'); option.className = 'set-key-option';
        option.textContent = combo.replace(/\+/g, ' + '); comboBtn.append(option);
      }
      comboBtn.onclick = () => startListen(b.id, comboBtn);
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'set-reset' + (b.custom ? '' : ' hidden');
      resetBtn.textContent = '恢复默认';
      resetBtn.onclick = () => changeKeys(b.id, Shortcuts.defaultsFor(b.id), () => Shortcuts.reset(b.id));
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'set-reset';
      clearBtn.textContent = '取消绑定';
      clearBtn.disabled = !b.combos.length;
      clearBtn.onclick = () => changeKeys(b.id, [], () => Shortcuts.setBinding(b.id, null));
      const actions = document.createElement('div'); actions.className = 'set-actions';
      actions.append(resetBtn, clearBtn);
      row.append(info, actions, comboBtn);
      list.appendChild(row);
    }
    if (!list.children.length) list.innerHTML = '<div class="set-empty"><strong>没有匹配的快捷键</strong><span>试试动作名称，或缩短搜索词。</span></div>';
  }

  // ---------- 本地设置视图 ----------
  function renderStorage() {
    clearKeysFilter();
    document.getElementById('set-title').textContent = '本地设置';
    setSub('存储健康 · 镜像兜底 · 导出导入');
    setHint('');
    document.getElementById('set-reset-all').classList.add('hidden');
    const list = document.getElementById('set-list');
    const S = window.SettingsStore;
    if (!S) {
      list.innerHTML = '<div class="set-sec"><div class="set-status-line"><span class="set-dot err"></span><span class="warn">容错层未加载（settings-store.js）</span></div></div>';
      return;
    }
    const snap = S.snapshot();
    const n = Object.keys(snap).length;
    const heal = S.healResult || {};
    const h = S.health;

    const healLine = heal.reason === 'restored'
      ? '<span class="ok">' + inlineIcon('M3.2 8.2 6.5 11.5 12.8 4.8', 12) + '本次启动从镜像恢复了 ' + heal.healed + ' 项设置</span>'
      : heal.reason === 'intact' ? '<span class="dim">镜像完整（' + (heal.total || 0) + ' 项）</span>'
        : heal.reason === 'no-mirror' ? '<span class="dim">尚未生成镜像（修改设置后自动创建）</span>'
          : '<span class="dim">' + esc(heal.reason || '未知') + '</span>';

    let healthLine = '<div class="set-status-line"><span class="set-dot warn"></span><span class="dim">检测中…</span></div>';
    if (h) {
      healthLine = h.writable
        ? '<div class="set-status-line"><span class="set-dot"></span><span class="ok">本地存储可写</span><span class="dim"> · ' + healLine + '</span><span class="spacer"></span><code>共 ' + n + ' 项</code></div>'
        : '<div class="set-status-line"><span class="set-dot err"></span><span class="warn">本地存储不可写：' + esc(h.error || '目录不可写') + '</span><span class="spacer"></span><code>共 ' + n + ' 项</code></div>'
          + '<div class="set-note">' + (h.mirrorOk === true
            ? '兜底镜像目录可写。请用「立刻写入镜像」确认保存成功，或先导出设置。'
            : '兜底镜像也不可写；改动可能在重启后丢失，请立即导出设置。') + '</div>';
    }

    list.innerHTML = `
      <div class="set-sec st-wide">
        <h3 class="set-section-title">存储健康</h3>
        ${healthLine}
        <div class="st-dim" style="margin-top:8px">
          ${h && h.userData ? '目录：<code>' + esc(h.userData) + '</code>' : ''}
          ${h && h.mirror ? ' · 镜像：<code>' + esc(h.mirror) + '</code>' : ''}
        </div>
      </div>
      <div class="set-sec st-wide">
        <h3 class="set-section-title">备份与迁移</h3>
        <div class="set-row-item">
          <div class="set-row-copy">
            <div class="set-toggle-title">导出 / 导入 JSON</div>
            <div class="set-toggle-note">导出全部 ${n} 项设置用于备份或换机迁移，导入只认设置项不会改动文件。</div>
          </div>
          <div class="set-row-ctrl">
            <button type="button" class="tb-btn primary" id="st-export">${icon('M8 10V2m-3 3 3-3 3 3M3 9v5h10V9')} 导出设置…</button>
            <button type="button" class="tb-btn" id="st-import">${icon('M8 2v8m-3-3 3 3 3-3M3 10v4h10v-4')} 导入设置…</button>
          </div>
        </div>
        <div class="set-row-item">
          <div class="set-row-copy">
            <div class="set-toggle-title">磁盘镜像</div>
            <div class="set-toggle-note">存储不可写时自动用镜像兜底，也可手动刷新或恢复。</div>
          </div>
          <div class="set-row-ctrl">
            <button type="button" class="tb-btn" id="st-mirror-now">${icon('M3 2h8l2 2v10H3zM5 2v4h5V2M5 14v-4h6v4')} 立刻写入镜像</button>
            <button type="button" class="tb-btn" id="st-heal">${icon('M3 6a5 5 0 1 1 0 5M3 2v4h4')} 从镜像恢复</button>
          </div>
        </div>
      </div>`;

    const sideDot = document.getElementById('set-side-storage');
    if (sideDot) sideDot.innerHTML = storageDotHtml();

    const exp = document.getElementById('st-export');
    if (exp) exp.onclick = async () => {
      let json, payload;
      try { payload = S.exportPayload(); json = JSON.stringify(payload, null, 2); }
      catch (error) { MI.toast('导出失败：' + error.message, 'err'); return; }
      const name = 'myide-settings-' + new Date().toISOString().slice(0, 10) + '.json';
      const p = await window.myIDE.fs.pickSave('导出设置', name, [{ name: 'JSON', extensions: ['json'] }]);
      if (!p) return;
      const target = await window.myIDE.fs.fileVersion(p);
      if (!target || !target.version) { MI.toast('导出失败：无法读取目标版本', 'err'); return; }
      if (!target.absent && !await Modal.confirm('覆盖导出目标', '所选文件已经存在，确定用本次设置导出替换吗？')) return;
      const r = await window.myIDE.fs.writeFile(p, json, 'utf8', { expectedVersion: target.version });
      if (!r || !r.ok) MI.toast('导出失败：' + (r?.error || ''), 'err');
    };
    const imp = document.getElementById('st-import');
    if (imp) imp.onclick = async () => {
      const p = await window.myIDE.fs.pickFile('导入设置', [{ name: 'JSON', extensions: ['json'] }]);
      if (!p) return;
      const r = await window.myIDE.fs.readFile(p);
      if (!r || r.content == null) { MI.toast('读取失败', 'err'); return; }
      let obj = null;
      try { obj = JSON.parse(r.content); } catch { MI.toast('不是合法的 JSON 文件', 'err'); return; }
      const cnt = S.applyImport(obj);
      if (!cnt) { MI.toast('文件里没有可导入的设置项', 'err'); return; }
      await S.flushMirror();
      setTimeout(() => location.reload(), 600);
    };
    const mnow = document.getElementById('st-mirror-now');
    if (mnow) mnow.onclick = async () => {
      const r = await S.flushMirror();
      if (r && r.ok) renderStorage();
      else MI.toast('镜像写入失败：' + ((r && r.error) || '未知原因'), 'err');
    };
    const healBtn = document.getElementById('st-heal');
    if (healBtn) healBtn.onclick = () => {
      const r = S.healFromMirror();
      if (r.healed) setTimeout(() => location.reload(), 600);
      else if (r.reason === 'no-mirror') MI.toast('还没有镜像可恢复', 'err');
    };
  }

  async function changeKeys(id, combos, apply) {
    const box = activeBox; cancelListening(box);
    if (!keysCurrent(box)) return;
    const before = JSON.stringify(Shortcuts.bindings()), conflicts = Shortcuts.bindingConflicts(id, combos);
    if (conflicts.length && !await confirmKeys('替换冲突快捷键', esc(combos.join(' / ')) + ' 当前由「' + conflicts.map(c => esc(c.desc + (c.scope ? '（' + c.scope + '）' : ''))).join('」、「') + '」使用。确认后只移除这些动作的冲突键，保留其余键；取消则不改键位。')) { if (keysCurrent(box)) renderList(); return; }
    if (!keysCurrent(box)) return;
    if (before !== JSON.stringify(Shortcuts.bindings())) { renderList(); keyStatus('动作或键位已改变，请重新选择后确认。', true); return; }
    try { apply(); renderList(); keyStatus('已保存有效键位到本地设置；磁盘镜像状态见「本地设置」。'); }
    catch (error) { renderList(); keyStatus(error.message, true); }
  }

  function startListen(id) {
    const box = activeBox; cancelListening(box);
    if (!keysCurrent(box)) return;
    listening = id;
    renderList();
    const label = Shortcuts.bindings().find(b => b.id === id)?.desc;
    keyStatus('正在修改「' + label + '」：按下新组合键，Esc 或取消结束。');
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'tb-btn';
    cancel.textContent = '取消';
    cancel.onclick = () => { cancelListening(box); renderList(); setHint(''); };
    box.querySelector('#set-hint').append(cancel);
    Shortcuts.captureNext((combo) => {
      listening = null;
      if (!keysCurrent(box)) return;
      if (!combo) { renderList(); setHint(''); return; }
      changeKeys(id, [combo], () => Shortcuts.setBinding(id, combo));
    }, { owner: box, valid: () => keysCurrent(box) });
  }

  function esc(s) {
    const d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML;
  }

  return { open, editShortcut };
})();
window.Settings = Settings;
