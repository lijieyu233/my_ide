// settings.js —— 设置弹窗（方案 A：Linear 柔和分组卡片 + 极简 2 档字号 + 居中阅读列 + 渐进披露）
const Settings = (() => {
  let listening = null;
  let keysFilter = '', markdownFilter = '';
  let activeBox = null;

  const icon = path => `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="${path}"/></svg>`;
  const inlineIcon = (path, size = 12) => `<svg class="ic" style="display:inline-block;width:${size}px;height:${size}px;vertical-align:-2px;margin-right:4px" viewBox="0 0 16 16" aria-hidden="true"><path d="${path}"/></svg>`;
  const CHEV_SVG = '<svg class="ic set-fold-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>';
  const CHECK_SVG = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.2 6.5 11.5 12.8 4.8"/></svg>';

  const AI_ENGINES = [
    { id: 'standard', name: '普通助手', badge: 'API', desc: '使用自定义服务商与 API Key 对话和补全' },
    { id: 'dsh', name: 'DeepSeek Harness', badge: '原生', desc: '连接本机 Harness，使用原生会话、工具与 MCP' },
    { id: 'codex', name: 'Codex（原生连接）', badge: '桌面联动', desc: '使用本机 Codex 已有登录态，盾牌菜单控权限' },
    { id: 'codex-cli', name: 'Codex（CLI）', badge: 'CLI', desc: '独立后台常驻 Codex CLI 运行任务' },
    { id: 'antigravity', name: 'Antigravity（CLI）', badge: 'CLI', desc: '连接本机 Antigravity CLI，支持双向原生会话' },
    { id: 'antigravity-desktop', name: 'Antigravity（桌面端）', badge: '跟看', desc: '实时跟看本地桌面端会话记录与产物，无需配置启动器' },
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
    const S = window.SettingsStore;
    const h = S?.health;
    const count = S?.snapshot ? Object.keys(S.snapshot()).length : 0;
    const suffix = count ? ` · ${count} 项` : '';
    if (!h) return `<span class="set-dot"></span><span>本地存储正常${suffix}</span>`;
    return h.writable
      ? `<span class="set-dot"></span><span>本地存储正常${suffix}</span>`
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
            <span class="set-side-logo">${icon('M6 2h4l.5 2 1.5 1.5 2 .5v4l-2 .5-1.5 1.5-.5 2H6l-.5-2L4 10.5 2 10V6l2-.5L5.5 4z M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5')}</span>
            <span id="set-heading">设置</span>
          </div>
          <div class="set-side-label">偏好</div>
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
          <button type="button" class="x set-close-float" id="set-x" aria-label="关闭设置">${icon('M4 4l8 8M12 4l-8 8')}</button>
          <div class="set-scroll" id="set-scroll">
            <div class="set-canvas" id="set-canvas">
              <div class="set-page-head">
                <div class="set-page-head-copy">
                  <h2 class="set-title" id="set-title">快捷键</h2>
                  <p class="set-sub" id="set-sub"></p>
                </div>
                <div class="set-page-head-ops">
                  <nav class="set-appearance-links" id="set-appearance-links" aria-label="外观页面分区" hidden>
                    <button type="button" class="set-anchor-btn" data-target="theme">主题</button>
                    <button type="button" class="set-anchor-btn" data-target="font">字号</button>
                    <button type="button" class="set-anchor-btn" data-target="background">背景</button>
                    <button type="button" class="set-anchor-btn" data-target="pet">玩宠</button>
                  </nav>
                  <button type="button" class="tb-btn set-ghost-btn" id="set-reset-all">恢复全部默认</button>
                </div>
              </div>
              <div id="set-list"></div>
            </div>
          </div>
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

    const switchCat = (cat) => {
      cancelListening(box); box.dataset.category = cat.dataset.cat;
      $all('.set-cat').forEach((x) => { x.classList.remove('active'); x.removeAttribute('aria-current'); });
      cat.classList.add('active');
      cat.setAttribute('aria-current', 'page');
      box.querySelector('#set-appearance-links').hidden = cat.dataset.cat !== 'font';
      setSub('');
      setHint('');
      const scroll = box.querySelector('#set-scroll');
      if (scroll) scroll.scrollTop = 0;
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

    const onKey = (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      if (!box.isConnected || (window.Modal && Modal.stack[Modal.stack.length - 1] !== box)) return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || (t.closest && t.closest('.set-main')))) return;
      e.preventDefault();
      const cats = $all('.set-cat[data-cat]');
      const cur = cats.findIndex((c) => c.classList.contains('active'));
      const next = e.key === 'ArrowDown' ? Math.min(cats.length - 1, cur + 1) : Math.max(0, cur - 1);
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
  function setSub(text) {
    const el = document.getElementById('set-sub');
    if (!el) return;
    el.textContent = text || '';
    el.hidden = !text;
  }

  // 左文右控 Switch 行（卡片内标准一行）
  function switchRowHtml(id, checked, title, note, extraAttr = '') {
    return `<label class="set-item set-toggle set-switch-row" for="${id}">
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
    setSub('点击右侧按键即可改键，Esc 取消');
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
    setSub('标签页行为与 Markdown 截图保存方式');
    document.getElementById('set-reset-all').classList.add('hidden');
    setHint('');
    const list = document.getElementById('set-list');
    list.innerHTML = `<section class="set-group">
      <div class="set-group-head"><h3 class="set-group-title">标签页</h3></div>
      <div class="set-card">
        ${switchRowHtml('preview-tabs-setting', Viewer.previewEnabled(), '预览标签', '单击文件或快速打开时复用临时标签；双击、编辑或固定时自动保留。')}
      </div>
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
    section.className = 'set-group';
    const MODES = [
      ['project', '项目 assets/'],
      ['assets', '笔记旁'],
      ['custom', '固定目录'],
      ['cos', '腾讯云 COS'],
    ];
    section.innerHTML = `
      <div class="set-group-head"><h3 class="set-group-title">Markdown 粘贴图片</h3></div>
      <div class="set-card">
        <div class="set-item">
          <div class="set-item-copy">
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
        <div class="set-card-pad set-subpanel" id="paste-img-dir-row">
          <div class="set-field">
            <label class="m-label" for="paste-img-dir">目标目录</label>
            <div class="set-input-row">
              <input id="paste-img-dir" class="m-input" type="text" placeholder="选择同步盘或固定图片目录…" value="${esc(current.dir || '')}">
              <button type="button" class="tb-btn" id="paste-img-dir-pick">选择目录…</button>
            </div>
          </div>
        </div>
        <div id="paste-img-cos" class="set-card-pad set-subpanel">
          <div class="set-grid-2">
            <div class="set-field"><label class="m-label" for="cos-secret-id">SecretId</label><input id="cos-secret-id" class="m-input" type="text" autocomplete="off" spellcheck="false" value="${esc(cos.secretId || '')}" placeholder="AKID..."></div>
            <div class="set-field"><label class="m-label" for="cos-secret-key">SecretKey</label><input id="cos-secret-key" class="m-input" type="password" autocomplete="off" value="${esc(cos.secretKey || '')}" placeholder="仅存本机"></div>
            <div class="set-field"><label class="m-label" for="cos-bucket">Bucket</label><input id="cos-bucket" class="m-input" type="text" autocomplete="off" spellcheck="false" value="${esc(cos.bucket || '')}" placeholder="my-bucket-1250000000"></div>
            <div class="set-field"><label class="m-label" for="cos-region">Region</label><input id="cos-region" class="m-input" type="text" autocomplete="off" spellcheck="false" value="${esc(cos.region || '')}" placeholder="ap-guangzhou"></div>
            <div class="set-field"><label class="m-label" for="cos-prefix">对象前缀（可选）</label><input id="cos-prefix" class="m-input" type="text" autocomplete="off" spellcheck="false" value="${esc(cos.prefix || '')}" placeholder="notes/images"></div>
            <div class="set-field"><label class="m-label" for="cos-public-base">自定义域名（可选）</label><input id="cos-public-base" class="m-input" type="text" autocomplete="off" spellcheck="false" value="${esc(cos.publicBase || '')}" placeholder="https://img.example.com"></div>
          </div>
          <div class="set-note">${inlineIcon('M8 2.2 14 13H2zM8 6.2v3.3M8 11.4h.01', 12)}密钥仅存本机，建议只授予该 Bucket 的 PUT 权限。</div>
          <div class="set-button-row"><button type="button" class="tb-btn" id="cos-test">测试上传</button><span class="set-note" id="cos-test-result" style="margin:0"></span></div>
        </div>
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
      if (mode === 'custom') hint.textContent = dirInput.value ? '保存到：' + dirInput.value : '未选目录时按默认位置处理。';
      else if (mode === 'cos') hint.textContent = '直传腾讯云 COS 并在 Markdown 中插入公网 HTTPS 链接。';
      else if (mode === 'project') hint.textContent = '项目根目录 assets/（未打开项目时回落到笔记同目录）。';
      else hint.textContent = '每篇笔记同目录的 assets/，不存在会自动创建。';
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

  // ---------- 外观视图（迷你 IDE 主题预览卡 + 极简字号步进器） ----------
  function renderAppearance() {
    clearKeysFilter();
    document.getElementById('set-title').textContent = '外观';
    setSub('所有视觉调整即时生效并自动保存');
    setHint('');
    document.getElementById('set-reset-all').classList.add('hidden');
    const list = document.getElementById('set-list');
    const theme = document.createElement('div');
    const options = document.createElement('div');
    list.replaceChildren(theme, options);
    renderTheme(theme);
    renderAppearanceOptions(options);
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
      <div class="set-group">
        <div class="set-group-head"><h3 class="set-group-title">排版与细节</h3></div>
        <div class="set-card">
          <div class="set-item">
            <div class="set-item-copy">
              <div class="set-toggle-title" id="set-appearance-font" tabindex="-1">编辑区字号</div>
              <div class="set-toggle-note">点击中间数值可恢复默认 13px。</div>
            </div>
            <div class="set-item-ctrl">
              <input id="font-size-range" class="sr-only" type="range" min="10" max="20" step="1" value="${size}" tabindex="-1" aria-hidden="true">
              <div class="set-stepper" role="group" aria-label="编辑区字号">
                <button type="button" class="st-step" id="font-dec" ${size <= 10 ? 'disabled' : ''} aria-label="减小字号">${icon('M3.5 8h9')}</button>
                <button type="button" class="st-val" id="font-reset" title="点击恢复默认 13px"><span id="font-size-val">${size}</span>px</button>
                <button type="button" class="st-step" id="font-inc" ${size >= 20 ? 'disabled' : ''} aria-label="增大字号">${icon('M8 3.5v9M3.5 8h9')}</button>
              </div>
            </div>
          </div>
          <div id="set-appearance-pet" tabindex="-1">
            ${switchRowHtml('pet-enable', !!(window.Pet && Pet.isOn()), '桌面玩宠', '低打扰工作伙伴：支持多状态 Pico 贴纸、GIF 角色包、连点摸头、拖拽挪位与工作流联动。')}
            <details class="set-fold" id="set-pet-fold">
              <summary id="set-pet-summary">${CHEV_SVG} 玩宠形象与联动设置 <span class="set-fold-meta" id="set-pet-fold-meta">星音 · 中 60px · 仅响应事件</span></summary>
              <div class="set-fold-body">
                <div class="pet-gallery" id="set-pet-gallery" role="group" aria-label="选择桌面玩宠角色包"></div>
                <div class="pet-states-strip" id="set-pet-states-strip">
                  <div class="pet-states-head">
                    <span id="set-pet-states-title">当前角色状态预览（点击实时切换）</span>
                    <span class="set-fold-meta" id="set-pet-mood-tag">idle</span>
                  </div>
                  <div class="pet-states-grid" id="set-pet-states-grid"></div>
                </div>
                <div class="pet-set-rows">
                  <div class="pet-set-row pet-set-row-size">
                    <div class="set-item-copy">
                      <div class="set-toggle-title">尺寸</div>
                      <div class="set-toggle-note">支持 36–160px 自由缩放，也可右键玩宠或按住 Ctrl + 滚轮实时调节。</div>
                    </div>
                    <div class="pet-size-controls">
                      <div class="set-seg" id="set-pet-size" role="radiogroup" aria-label="玩宠尺寸预设">
                        <button type="button" class="set-seg-opt" data-size="48"><span>小</span></button>
                        <button type="button" class="set-seg-opt" data-size="60"><span>中</span></button>
                        <button type="button" class="set-seg-opt" data-size="76"><span>大</span></button>
                        <button type="button" class="set-seg-opt" data-size="108"><span>超大</span></button>
                      </div>
                      <div class="pet-range-wrap">
                        <input type="range" id="set-pet-size-range" min="36" max="160" step="2" value="60" aria-label="桌面玩宠尺寸滑块">
                        <span class="pet-range-val" id="set-pet-size-val">60px</span>
                      </div>
                    </div>
                  </div>
                  <div class="pet-set-row">
                    <div class="set-item-copy">
                      <div class="set-toggle-title">透明度</div>
                      <div class="set-toggle-note">专注读长文档时可适当调低透明度减少存在感。</div>
                    </div>
                    <div class="pet-range-wrap">
                      <input type="range" id="set-pet-opacity" min="40" max="100" step="5" value="100" aria-label="桌面玩宠透明度">
                      <span class="pet-range-val" id="set-pet-opacity-val">100%</span>
                    </div>
                  </div>
                  <div class="pet-set-row">
                    <div class="set-item-copy">
                      <div class="set-toggle-title">动效档位（Calm UI）</div>
                      <div class="set-toggle-note">推荐「仅响应事件」，待机静止偶发眨眼，不打断代码视线。</div>
                    </div>
                    <div class="set-seg" id="set-pet-motion" role="radiogroup" aria-label="玩宠动效档位">
                      <button type="button" class="set-seg-opt" data-motion="off"><span>关闭动画</span></button>
                      <button type="button" class="set-seg-opt" data-motion="event"><span>仅响应事件</span></button>
                      <button type="button" class="set-seg-opt" data-motion="breathe"><span>常驻轻呼吸</span></button>
                    </div>
                  </div>
                </div>
                <div class="pet-sub-toggles">
                  <label class="pet-sub-chip" for="set-pet-link-ai">
                    <span>AI 状态与审批提醒</span>
                    <span class="set-sw"><input id="set-pet-link-ai" type="checkbox" checked><span class="set-sw-track" aria-hidden="true"></span></span>
                  </label>
                  <label class="pet-sub-chip" for="set-pet-link-err">
                    <span>报错委屈反馈</span>
                    <span class="set-sw"><input id="set-pet-link-err" type="checkbox" checked><span class="set-sw-track" aria-hidden="true"></span></span>
                  </label>
                  <label class="pet-sub-chip" for="set-pet-link-git">
                    <span>Git 提交庆祝</span>
                    <span class="set-sw"><input id="set-pet-link-git" type="checkbox" checked><span class="set-sw-track" aria-hidden="true"></span></span>
                  </label>
                  <label class="pet-sub-chip" for="set-pet-auto-sleep">
                    <span>空闲自动打盹</span>
                    <span class="set-sw"><input id="set-pet-auto-sleep" type="checkbox" checked><span class="set-sw-track" aria-hidden="true"></span></span>
                  </label>
                </div>
                <details class="pet-pack-fold" id="set-pet-pack-fold">
                  <summary id="set-pet-pack-summary">${CHEV_SVG} 自配多状态图片 / GIF 角色包 <span class="set-fold-meta" id="set-pet-pack-meta">未配置</span></summary>
                  <div class="pet-pack-fold-body">
                    <div class="pet-pack-meta-row">
                      <label class="pet-pack-name-label" for="set-pet-pack-name">
                        <span>包名称</span>
                        <input type="text" class="pet-pack-name-input" id="set-pet-pack-name" value="自定义角色包" maxlength="24">
                      </label>
                      <label class="pet-pack-autobg-label" for="set-pet-pack-autobg">
                        <input type="checkbox" id="set-pet-pack-autobg" checked>
                        <span>静态图自动去纯白底（GIF 保留动画）</span>
                      </label>
                    </div>
                    <div class="pet-pack-batch-drop" id="set-pet-batch-drop">
                      <div class="pet-pack-batch-copy">
                        <div class="pet-pack-batch-title">一次拖入多张表情包 / GIF，按文件名自动归槽</div>
                        <div class="pet-pack-batch-sub">支持含 idle / happy / think / wait / err / sleep / blink 关键词，或拖进下方指定槽位</div>
                      </div>
                      <input type="file" id="set-pet-batch-input" accept="image/*,.svg,.webp,.gif" multiple hidden>
                      <button type="button" class="tb-btn" id="set-pet-batch-pick">批量选图…</button>
                    </div>
                    <div class="pet-slot-grid" id="set-pet-slot-grid"></div>
                    <div class="set-button-row">
                      <button type="button" class="tb-btn primary" id="set-pet-pack-apply" disabled>应用自定义包为当前玩宠</button>
                    </div>
                  </div>
                </details>
                <div class="pet-custom-path" id="set-pet-custom-path" hidden></div>
                <div class="set-button-row">
                  <button type="button" class="tb-btn primary" id="pet-pick-custom">导入待机主图 / GIF…</button>
                  <button type="button" class="tb-btn" id="pet-clear-custom" disabled>清空自定义包</button>
                  <span class="spacer"></span>
                  <button type="button" class="tb-btn" id="pet-reset-pos">重置默认位置</button>
                </div>
              </div>
            </details>
          </div>
          <details class="set-fold" id="set-bg-fold" ${bg.path ? 'open' : ''}>
            <summary id="set-appearance-background" tabindex="-1">${CHEV_SVG} 窗口背景图与渐变 <span class="set-fold-meta set-hint-path">${esc(bgSummary)}</span></summary>
            <div class="set-fold-body">
              <div class="set-button-row" style="margin-top:0">
                <button type="button" class="tb-btn primary" id="bg-pick">${icon('M2 3h12v10H2zM2 10l3-3 3 3 2-2 4 4M10 5h.1')} 选择图片…</button>
                <button type="button" class="tb-btn" id="bg-clear">清除</button>
                <span class="spacer"></span>
                <div class="bg-fit-opts">
                  <button type="button" class="bg-fit-opt ${bg.fit === 'cover' ? 'sel' : ''}" data-fit="cover" ${bg.path ? '' : 'disabled'} title="缩放至铺满窗口">铺满</button>
                  <button type="button" class="bg-fit-opt ${bg.fit === 'contain' ? 'sel' : ''}" data-fit="contain" ${bg.path ? '' : 'disabled'} title="完整显示图片">完整</button>
                  <button type="button" class="bg-fit-opt ${bg.fit === 'tile' ? 'sel' : ''}" data-fit="tile" ${bg.path ? '' : 'disabled'} title="按原图平铺">平铺</button>
                </div>
              </div>
              <div class="grad-opts">
                <button type="button" class="grad-opt ${bg.path === 'grad:dusk' ? 'sel' : ''}" data-grad="dusk">暮色</button>
                <button type="button" class="grad-opt ${bg.path === 'grad:ocean' ? 'sel' : ''}" data-grad="ocean">深海</button>
                <button type="button" class="grad-opt ${bg.path === 'grad:forest' ? 'sel' : ''}" data-grad="forest">墨绿</button>
                <button type="button" class="grad-opt ${bg.path === 'grad:ember' ? 'sel' : ''}" data-grad="ember">暖霞</button>
                <button type="button" class="grad-opt ${bg.path === 'grad:galaxy' ? 'sel' : ''}" data-grad="galaxy">星空</button>
                <button type="button" class="grad-opt ${bg.path === 'grad:blossom' ? 'sel' : ''}" data-grad="blossom">粉黛</button>
              </div>
              <div class="set-grid-2" style="margin-top:12px">
                <div class="set-field">
                  <label class="m-label" for="bg-op-range">透明度 <span class="set-mono-plain"><span id="bg-op-val">${bgOp}</span>%</span></label>
                  <input id="bg-op-range" type="range" min="5" max="50" step="1" value="${bgOp}" ${bg.path ? '' : 'disabled'}>
                </div>
                <div class="set-field">
                  <label class="m-label" for="bg-pos-sel">对齐位置</label>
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
        </div>
      </div>`;

    const range = document.getElementById('font-size-range');
    const decBtn = document.getElementById('font-dec');
    const incBtn = document.getElementById('font-inc');
    const valSpan = document.getElementById('font-size-val');
    const applyFont = (v) => {
      const clamped = Math.max(10, Math.min(20, parseInt(v, 10) || 13));
      size = clamped;
      range.value = clamped;
      valSpan.textContent = clamped;
      decBtn.disabled = clamped <= 10;
      incBtn.disabled = clamped >= 20;
      if (window.Viewer) Viewer.applyFontSize(clamped);
    };
    range.addEventListener('input', () => applyFont(range.value));
    decBtn.onclick = () => applyFont(size - 1);
    incBtn.onclick = () => applyFont(size + 1);
    document.getElementById('font-reset').onclick = () => applyFont(13);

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
      if (p) { Bg.set(p); $all('.grad-opt').forEach((x) => x.classList.remove('sel')); refreshPath(); }
    };
    document.getElementById('bg-clear').onclick = () => {
      Bg.set(''); opRange.value = 15; document.getElementById('bg-op-val').textContent = 15;
      refreshPath(); $all('.grad-opt').forEach((x) => x.classList.remove('sel'));
    };
    $all('.grad-opt').forEach((b) => {
      b.onclick = () => { Bg.set('grad:' + b.dataset.grad); $all('.grad-opt').forEach((x) => x.classList.remove('sel')); b.classList.add('sel'); refreshPath(); };
    });
    opRange.addEventListener('input', () => {
      const v = parseInt(opRange.value, 10);
      document.getElementById('bg-op-val').textContent = v;
      if (window.Bg) Bg.setOpacity(v / 100);
    });
    $all('.bg-fit-opt').forEach((b) => {
      b.onclick = () => { if (b.disabled) return; Bg.setFit(b.dataset.fit); $all('.bg-fit-opt').forEach((x) => x.classList.remove('sel')); b.classList.add('sel'); };
    });
    const posSel = document.getElementById('bg-pos-sel');
    if (posSel) posSel.addEventListener('change', () => { if (!posSel.disabled) Bg.setPos(posSel.value); });
    bindPetAppearance(list);
  }

  function bindPetAppearance(container) {
    const petCb = document.getElementById('pet-enable');
    if (!window.Pet) return;
    const section = document.getElementById('set-appearance-pet');
    const gallery = document.getElementById('set-pet-gallery');
    const statesGrid = document.getElementById('set-pet-states-grid');
    const statesTitle = document.getElementById('set-pet-states-title');
    const moodTag = document.getElementById('set-pet-mood-tag');
    const summaryMeta = document.getElementById('set-pet-fold-meta');
    const sizeGroup = document.getElementById('set-pet-size');
    const sizeRange = document.getElementById('set-pet-size-range');
    const sizeVal = document.getElementById('set-pet-size-val');
    const motionGroup = document.getElementById('set-pet-motion');
    const opRange = document.getElementById('set-pet-opacity');
    const opVal = document.getElementById('set-pet-opacity-val');
    const linkAi = document.getElementById('set-pet-link-ai');
    const linkErr = document.getElementById('set-pet-link-err');
    const linkGit = document.getElementById('set-pet-link-git');
    const autoSleep = document.getElementById('set-pet-auto-sleep');
    const packMeta = document.getElementById('set-pet-pack-meta');
    const packNameInput = document.getElementById('set-pet-pack-name');
    const packAutoBg = document.getElementById('set-pet-pack-autobg');
    const batchDrop = document.getElementById('set-pet-batch-drop');
    const batchInput = document.getElementById('set-pet-batch-input');
    const batchPickBtn = document.getElementById('set-pet-batch-pick');
    const slotGrid = document.getElementById('set-pet-slot-grid');
    const packApplyBtn = document.getElementById('set-pet-pack-apply');
    const customPathEl = document.getElementById('set-pet-custom-path');
    const pickBtn = document.getElementById('pet-pick-custom');
    const clearBtn = document.getElementById('pet-clear-custom');
    const resetPosBtn = document.getElementById('pet-reset-pos');

    const sizeNames = { 48: '小 48px', 60: '中 60px', 76: '大 76px', 108: '超大 108px' };
    const motionNames = { off: '关闭动画', event: '仅响应事件', breathe: '常驻轻呼吸' };
    const moodLabels = { idle: '待机', happy: '开心', think: '思考', approval: '待审批', error: '报错', sleep: '打盹' };

    const renderGallery = (st) => {
      if (!gallery) return;
      gallery.replaceChildren();
      for (const r of Pet.ROLES || []) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pet-card' + (st.role === r.key ? ' sel' : '');
        btn.dataset.petRole = r.key;
        btn.setAttribute('aria-pressed', String(st.role === r.key));
        const thumb = document.createElement('div');
        thumb.className = 'pet-card-thumb';
        if (r.kind === 'pack') {
          const vis = Pet.resolveVisualForMood?.(r.key, 'idle');
          const img = document.createElement('img');
          img.alt = r.name;
          img.src = vis?.src || '';
          thumb.appendChild(img);
        } else {
          thumb.innerHTML = r.svg || '';
        }
        const nm = document.createElement('div');
        nm.className = 'pet-card-name';
        nm.textContent = r.name;
        const tag = document.createElement('div');
        tag.className = 'pet-card-tag';
        tag.textContent = r.tag;
        btn.append(thumb, nm, tag);
        btn.onclick = () => Pet.setPet(r.key);
        gallery.appendChild(btn);
      }

      const cp = st.customPack || {};
      if (cp.count > 0 || st.customImg) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pet-card' + (st.role === 'custom' ? ' sel' : '');
        btn.dataset.petRole = 'custom';
        btn.setAttribute('aria-pressed', String(st.role === 'custom'));
        const thumb = document.createElement('div');
        thumb.className = 'pet-card-thumb';
        const img = document.createElement('img');
        img.alt = cp.name || '自定义角色包';
        const vis = Pet.resolveVisualForMood?.('custom', 'idle');
        img.src = vis?.src || (Pet.toLocalImageSrc ? Pet.toLocalImageSrc(st.customImg) : st.customImg);
        thumb.appendChild(img);
        const nm = document.createElement('div');
        nm.className = 'pet-card-name';
        nm.textContent = cp.name || '自定义';
        const tag = document.createElement('div');
        tag.className = 'pet-card-tag';
        tag.textContent = `已配 ${cp.count || 1} 态`;
        btn.append(thumb, nm, tag);
        btn.onclick = () => Pet.setPet('custom');
        gallery.appendChild(btn);
      }
    };

    const renderStatesStrip = (st) => {
      if (!statesGrid) return;
      statesGrid.replaceChildren();
      if (statesTitle) statesTitle.textContent = `${st.roleName || '当前角色'} · 六态预览（点击实时切换）`;
      if (moodTag) moodTag.textContent = st.mood || 'idle';
      for (const m of Pet.PREVIEW_MOODS || ['idle', 'happy', 'think', 'approval', 'error', 'sleep']) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'pet-state-cell' + (st.mood === m ? ' active' : '');
        cell.dataset.moodPreview = m;
        const vis = Pet.resolveVisualForMood?.(st.role, m, false);
        if (vis?.type === 'svg') {
          const wrap = document.createElement('span');
          wrap.innerHTML = vis.svg;
          const svgEl = wrap.firstElementChild;
          if (svgEl) cell.appendChild(svgEl);
        } else if (vis?.src) {
          const img = document.createElement('img');
          img.alt = moodLabels[m] || m;
          img.src = vis.src;
          cell.appendChild(img);
        }
        const lbl = document.createElement('span');
        lbl.textContent = moodLabels[m] || m;
        cell.appendChild(lbl);
        cell.onclick = () => {
          Pet.setMood?.(m, {
            jump: m === 'happy',
            tone: m === 'approval' ? 'approval' : m === 'error' ? 'error' : 'normal',
          });
        };
        statesGrid.appendChild(cell);
      }
    };

    const renderSlotGrid = (st) => {
      if (!slotGrid) return;
      slotGrid.replaceChildren();
      const cp = st.customPack || { states: {} };
      const slots = cp.states || {};
      for (const def of Pet.SLOT_DEFS || []) {
        const rawSrc = slots[def.key] || '';
        const card = document.createElement('div');
        card.className = 'pet-slot-card' + (rawSrc ? ' filled' : '');
        card.dataset.slotKey = def.key;

        const preview = document.createElement('div');
        preview.className = 'pet-slot-preview';
        preview.title = '点击选择或拖入图片 / GIF';
        if (rawSrc) {
          const img = document.createElement('img');
          img.alt = def.label;
          img.src = Pet.toLocalImageSrc ? Pet.toLocalImageSrc(rawSrc) : rawSrc;
          preview.appendChild(img);
        } else {
          const empty = document.createElement('span');
          empty.className = 'pet-slot-empty';
          empty.textContent = '拖入图片 / GIF';
          preview.appendChild(empty);
        }

        const title = document.createElement('div');
        title.className = 'pet-slot-title';
        title.textContent = def.label;
        const desc = document.createElement('div');
        desc.className = 'pet-slot-desc';
        desc.textContent = def.desc;

        const actions = document.createElement('div');
        actions.className = 'pet-slot-actions';
        const pickSlotBtn = document.createElement('button');
        pickSlotBtn.type = 'button';
        pickSlotBtn.className = 'pet-slot-mini';
        pickSlotBtn.dataset.slotPick = def.key;
        pickSlotBtn.textContent = '选图';
        actions.appendChild(pickSlotBtn);

        if (rawSrc) {
          const clrSlotBtn = document.createElement('button');
          clrSlotBtn.type = 'button';
          clrSlotBtn.className = 'pet-slot-mini';
          clrSlotBtn.dataset.slotClear = def.key;
          clrSlotBtn.textContent = '清除';
          clrSlotBtn.onclick = (ev) => {
            ev.stopPropagation();
            Pet.clearCustomPackSlot?.(def.key);
          };
          actions.appendChild(clrSlotBtn);
        }

        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = 'image/*,.svg,.webp,.gif';
        fileInput.hidden = true;
        fileInput.onchange = (ev) => {
          const files = ev.target.files;
          if (files?.length) void Pet.importCustomFiles?.(files, { targetSlot: def.key, apply: false });
          fileInput.value = '';
        };

        const openSlotPicker = () => {
          if (window.myIDE?.fs?.pickImage) {
            void Pet.pickCustomImage?.(def.key, { apply: false });
          } else {
            fileInput.click();
          }
        };
        preview.onclick = openSlotPicker;
        pickSlotBtn.onclick = openSlotPicker;

        card.addEventListener('dragover', (ev) => { ev.preventDefault(); card.classList.add('dragover'); });
        card.addEventListener('dragleave', () => card.classList.remove('dragover'));
        card.addEventListener('drop', (ev) => {
          ev.preventDefault();
          card.classList.remove('dragover');
          const files = ev.dataTransfer?.files;
          if (files?.length) void Pet.importCustomFiles?.(files, { targetSlot: def.key, apply: false });
        });

        card.append(preview, title, desc, actions, fileInput);
        slotGrid.appendChild(card);
      }
    };

    const syncPetUi = () => {
      const st = Pet.getState ? Pet.getState() : {
        enabled: Pet.isOn(), role: 'kasumi', roleName: '星音', size: 60, opacity: 100, motion: 'event',
        linkAi: true, linkErr: true, linkGit: true, autoSleep: true, customImg: '',
        customPack: { name: '自定义角色包', autoRemoveBg: true, states: {}, count: 0 }, mood: 'idle',
      };
      const cp = st.customPack || { name: '自定义角色包', autoRemoveBg: true, states: {}, count: 0 };
      if (petCb) petCb.checked = !!st.enabled;
      if (summaryMeta) {
        const roleName = st.role === 'custom' ? (cp.name || '自定义') : (st.roleName || '星音');
        summaryMeta.textContent = `${roleName} · ${sizeNames[st.size] || st.size + 'px'} · ${motionNames[st.motion] || st.motion}`;
      }
      renderGallery(st);
      renderStatesStrip(st);
      renderSlotGrid(st);
      sizeGroup?.querySelectorAll('.set-seg-opt').forEach((b) => {
        const sel = Number(b.dataset.size) === st.size;
        b.classList.toggle('active', sel);
        b.setAttribute('aria-checked', String(sel));
      });
      if (sizeRange) sizeRange.value = String(st.size);
      if (sizeVal) sizeVal.textContent = st.size + 'px';
      motionGroup?.querySelectorAll('.set-seg-opt').forEach((b) => {
        const sel = b.dataset.motion === st.motion;
        b.classList.toggle('active', sel);
        b.setAttribute('aria-checked', String(sel));
      });
      if (opRange) opRange.value = String(st.opacity);
      if (opVal) opVal.textContent = st.opacity + '%';
      if (linkAi) linkAi.checked = !!st.linkAi;
      if (linkErr) linkErr.checked = !!st.linkErr;
      if (linkGit) linkGit.checked = !!st.linkGit;
      if (autoSleep) autoSleep.checked = !!st.autoSleep;

      const hasCustom = cp.count > 0 || !!st.customImg;
      if (packMeta) packMeta.textContent = hasCustom ? `${cp.name} · 已配 ${cp.count || 1} 态` : '未配置';
      if (packNameInput && document.activeElement !== packNameInput) packNameInput.value = cp.name || '自定义角色包';
      if (packAutoBg) packAutoBg.checked = cp.autoRemoveBg !== false;
      if (packApplyBtn) packApplyBtn.disabled = !hasCustom;
      if (clearBtn) clearBtn.disabled = !hasCustom;
      if (customPathEl) {
        const idlePath = cp.states?.idle || st.customImg || '';
        const isData = idlePath.startsWith('data:');
        customPathEl.hidden = !hasCustom;
        customPathEl.textContent = hasCustom
          ? (isData ? `当前自定义包「${cp.name}」已载入 ${cp.count} 个状态图` : '当前自定义待机图：' + idlePath)
          : '';
        customPathEl.title = isData ? '' : idlePath;
      }
    };

    if (petCb) petCb.addEventListener('change', () => { Pet.setPetOn(petCb.checked); });
    sizeGroup?.querySelectorAll('.set-seg-opt').forEach((b) => {
      b.onclick = () => Pet.updateSettings?.({ size: Number(b.dataset.size) });
    });
    if (sizeRange) {
      sizeRange.addEventListener('input', () => {
        const v = parseInt(sizeRange.value, 10) || 60;
        if (sizeVal) sizeVal.textContent = v + 'px';
        Pet.updateSettings?.({ size: v });
      });
    }
    motionGroup?.querySelectorAll('.set-seg-opt').forEach((b) => {
      b.onclick = () => Pet.updateSettings?.({ motion: b.dataset.motion });
    });
    if (opRange) {
      opRange.addEventListener('input', () => {
        const v = parseInt(opRange.value, 10) || 100;
        if (opVal) opVal.textContent = v + '%';
        Pet.updateSettings?.({ opacity: v });
      });
    }
    if (linkAi) linkAi.addEventListener('change', () => Pet.updateSettings?.({ linkAi: linkAi.checked }));
    if (linkErr) linkErr.addEventListener('change', () => Pet.updateSettings?.({ linkErr: linkErr.checked }));
    if (linkGit) linkGit.addEventListener('change', () => Pet.updateSettings?.({ linkGit: linkGit.checked }));
    if (autoSleep) autoSleep.addEventListener('change', () => Pet.updateSettings?.({ autoSleep: autoSleep.checked }));
    if (packNameInput) {
      packNameInput.addEventListener('change', () => Pet.setCustomPackMeta?.({ name: packNameInput.value }));
    }
    if (packAutoBg) {
      packAutoBg.addEventListener('change', () => Pet.setCustomPackMeta?.({ autoRemoveBg: packAutoBg.checked }));
    }
    if (batchDrop) {
      batchDrop.addEventListener('dragover', (ev) => { ev.preventDefault(); batchDrop.classList.add('dragover'); });
      batchDrop.addEventListener('dragleave', () => batchDrop.classList.remove('dragover'));
      batchDrop.addEventListener('drop', (ev) => {
        ev.preventDefault();
        batchDrop.classList.remove('dragover');
        if (ev.dataTransfer?.files?.length) void Pet.importCustomFiles?.(ev.dataTransfer.files, { apply: false });
      });
    }
    if (batchPickBtn && batchInput) {
      batchPickBtn.onclick = () => batchInput.click();
      batchInput.onchange = () => {
        if (batchInput.files?.length) void Pet.importCustomFiles?.(batchInput.files, { apply: false });
        batchInput.value = '';
      };
    }
    if (packApplyBtn) {
      packApplyBtn.onclick = () => {
        if (packNameInput) Pet.setCustomPackMeta?.({ name: packNameInput.value });
        Pet.setPet?.('custom');
      };
    }
    if (pickBtn) pickBtn.onclick = () => { void Pet.pickCustomImage?.('idle', { apply: true }); };
    if (clearBtn) clearBtn.onclick = () => { Pet.clearCustomPack?.(); };
    if (resetPosBtn) resetPosBtn.onclick = () => { Pet.resetPosition?.(); };

    syncPetUi();
    const anchor = section || container;
    let offPet = null;
    offPet = Pet.onStateChange?.(() => {
      if (!anchor || !anchor.isConnected) {
        offPet?.();
        return;
      }
      syncPetUi();
    });
  }

  function makeMiniIdePreview(choice) {
    const preview = document.createElement('div');
    preview.className = 'set-mini-ide';
    preview.dataset.themeBase = choice.base || choice.id;
    preview.setAttribute('aria-hidden', 'true');
    const c = choice.colors || {};
    for (const [prop, val] of [['--m-bg', c.bg], ['--m-side', c.bgPanel], ['--m-ac', c.accent], ['--m-dim', c.textDim]]) {
      if (typeof val === 'string' && /^#[0-9a-f]{3,8}$/i.test(val)) preview.style.setProperty(prop, val);
    }
    preview.innerHTML = '<div class="mini-top"><i></i><i></i><i></i></div>'
      + '<div class="mini-body"><div class="mini-side"><span class="on"></span><span></span><span></span></div>'
      + '<div class="mini-ed"><div class="mini-line ac"></div><div class="mini-line w7"></div><div class="mini-line w4"></div></div></div>';
    return preview;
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
      <div class="set-group">
        <div class="set-group-head">
          <h3 class="set-group-title" id="set-appearance-theme" tabindex="-1">界面主题</h3>
          <span class="set-group-note">四档明度分层预览</span>
        </div>
        <div class="theme-options" role="group" aria-label="界面主题"></div>
        <div class="set-card" style="margin-top:10px">
          <details class="set-fold set-fold-first" id="set-custom-colors" ${colorsOpen ? 'open' : ''}>
            <summary>${CHEV_SVG} 自定义配色与主题快照 <span class="set-fold-meta">可逐项微调</span></summary>
            <div class="set-fold-body">
              ${colorRows}
              <div class="set-button-row">
                <button type="button" class="tb-btn primary" id="ut-save">${icon('M3 2h8l2 2v10H3zM5 2v4h5V2M5 14v-4h6v4')} 保存为自定义主题</button>
                <button type="button" class="tb-btn" id="custom-theme-reset-all">全部恢复主题默认</button>
              </div>
            </div>
          </details>
        </div>
      </div>`;
    const grid = list.querySelector('.theme-options');
    const allChoices = Theme.choices();
    const byId = new Map(allChoices.map((c) => [c.id, c]));
    const appendCard = (choice) => {
      const card = document.createElement('div'); card.className = 'theme-card';
      const button = document.createElement('button');
      const selected = choice.id === Theme.current();
      button.type = 'button'; button.className = 'theme-opt';
      button.classList.toggle('sel', selected); button.classList.toggle('ut', !!choice.userId);
      if (choice.userId) button.dataset.ut = choice.userId; else button.dataset.th = choice.id;
      button.setAttribute('aria-pressed', String(selected)); button.title = choice.name;
      const foot = document.createElement('span'); foot.className = 'theme-opt-foot';
      const label = document.createElement('span'); label.className = 'theme-opt-name'; label.textContent = choice.name;
      const check = document.createElement('span'); check.className = 'theme-opt-check'; check.innerHTML = CHECK_SVG;
      foot.append(label, check);
      button.append(makeMiniIdePreview(choice), foot);
      card.appendChild(button);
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
        del.innerHTML = '<svg class="ic" style="width:11px;height:11px" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
        del.title = '删除主题'; del.setAttribute('aria-label', '删除主题「' + choice.name + '」');
        del.onclick = async () => {
          if (!await Modal.confirm('删除主题', '确定删除自定义主题「' + choice.name + '」吗？')) return;
          Theme.removeUserTheme(choice.userId);
          renderTheme(list);
        };
        card.appendChild(del);
      }
      grid.appendChild(card);
    };
    const themeGroups = Array.isArray(Theme.GROUPS) ? Theme.GROUPS : [{ id: 'builtin', label: '内置主题', ids: Theme.ORDER }];
    for (const grp of themeGroups) {
      const items = grp.ids.map((id) => byId.get(id)).filter(Boolean);
      if (!items.length) continue;
      const hd = document.createElement('div');
      hd.className = 'theme-group-hd';
      hd.textContent = grp.label;
      grid.appendChild(hd);
      items.forEach(appendCard);
    }
    const userChoices = allChoices.filter((c) => !!c.userId);
    if (userChoices.length) {
      const hd = document.createElement('div');
      hd.className = 'theme-group-hd';
      hd.textContent = '自定义主题';
      grid.appendChild(hd);
      userChoices.forEach(appendCard);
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
      <div class="set-group">
        <div class="set-group-head">
          <h3 class="set-group-title">原生 Git 后端</h3>
          <button type="button" class="tb-btn set-ghost-btn set-btn-sm" id="git-exe-detect">重新检测</button>
        </div>
        <div class="set-card">
          <div class="set-card-pad">
            <div id="git-backend-status" class="git-native-status"><span class="dim">检测中…</span></div>
          </div>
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
        </div>
      </div>`;
  }
  function paintBackend(info) {
    const box = document.getElementById('git-backend-status');
    if (!box || !info) return;
    const g = info.git || {}, caps = info.caps || {}, fb = info.fallback || {};
    const src = g.source === 'configured' ? '手动配置' : (g.source === 'PATH' ? 'PATH' : '自动探测');
    if (g.available) {
      box.innerHTML =
        '<div class="set-inline-status"><span class="set-dot"></span><b>Git ' + esc(g.version) + '</b><span class="dim">' + esc(g.exe) + '（' + src + (fb.name ? ' · 回退 ' + esc(fb.name) + (fb.version ? ' ' + esc(fb.version) : '') : '') + '）</span></div>' +
        '<div class="git-native-caps">' + capChips(caps) + '</div>';
    } else {
      box.innerHTML =
        '<div class="set-inline-status"><span class="set-dot err"></span><span class="warn">未检测到本机 Git' + (g.error ? '（' + esc(g.error) + '）' : '') + '</span></div>' +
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
    if (box) box.innerHTML = '<div class="set-inline-status"><span class="set-dot warn"></span><span class="dim">检测中…</span></div>';
    let info = null;
    try { info = await window.myIDE.git.backendInfo(!!force); } catch (e) { if (box) box.innerHTML = '<div class="set-inline-status"><span class="set-dot err"></span><span class="warn">探测失败：' + esc(String(e && e.message || e)) + '</span></div>'; return null; }
    paintBackend(info);
    return info;
  }

  async function renderGit() {
    clearKeysFilter();
    document.getElementById('set-title').textContent = 'Git';
    setSub('仓库提交作者与本机原生 Git 能力');
    setHint('');
    document.getElementById('set-reset-all').classList.add('hidden');
    const list = document.getElementById('set-list');
    list.innerHTML = '<div class="git-empty">加载中…</div>';
    const cfg = await window.myIDE.git.getUserConfig(App.root);
    list.innerHTML = (cfg.isRepo ? `
      <div class="set-group">
        <div class="set-group-head">
          <h3 class="set-group-title">提交作者（当前仓库）</h3>
          <button type="button" class="tb-btn primary set-btn-sm" id="git-cfg-save">保存</button>
        </div>
        <div class="set-card">
          <div class="set-card-pad">
            <div class="set-grid-2">
              <div class="set-field"><label class="m-label" for="git-cfg-name">用户名</label><input id="git-cfg-name" type="text" placeholder="如：zhangsan" value="${esc(cfg.name)}"></div>
              <div class="set-field"><label class="m-label" for="git-cfg-email">邮箱</label><input id="git-cfg-email" type="text" placeholder="如：zhangsan@example.com" value="${esc(cfg.email)}"></div>
            </div>
          </div>
        </div>
      </div>` : '<div class="set-group"><div class="set-card"><div class="set-card-pad"><div class="set-inline-status"><span class="set-dot warn"></span><span class="dim">当前项目不是 Git 仓库，仓库级作者信息暂不可用。</span></div></div></div></div>')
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
      if (r && r.ok) await refreshBackend(true);
      else MI.toast('没找到可用的 git（PATH / 常见安装位置都试过了）', 'err');
    };
    document.getElementById('git-exe-test').onclick = async () => {
      const cand = document.getElementById('git-exe').value.trim();
      const r = await window.myIDE.git.testGitExe(cand);
      const box = document.getElementById('git-backend-status');
      if (r && r.ok) { if (box) box.innerHTML = '<div class="set-inline-status"><span class="set-dot"></span><b>' + inlineIcon('M3.2 8.2 6.5 11.5 12.8 4.8', 12) + '可用：Git ' + esc(r.version) + '</b> <span class="dim">' + esc(r.exe) + '</span></div>'; }
      else if (box) box.innerHTML = '<div class="set-inline-status"><span class="set-dot err"></span><span class="warn">' + inlineIcon('M4 4l8 8M12 4l-8 8', 12) + '不可用：' + esc((r && r.error) || '未知错误') + '</span></div>';
    };
    document.getElementById('git-exe-save').onclick = async () => {
      const cand = document.getElementById('git-exe').value.trim();
      const info = await window.myIDE.git.setGitExe(cand);
      paintBackend(info);
      if (!(info && info.git && info.git.available)) MI.toast('已保存，但该路径没跑起来', 'err');
    };
    await refreshBackend(false);
  }

  // ---------- 翻译视图 ----------
  function renderTranslate() {
    clearKeysFilter();
    document.getElementById('set-title').textContent = '翻译';
    setSub('修改即时自动保存 · API Key 仅存本机');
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
      list.innerHTML = `<div class="set-group">
        <div class="set-group-head">
          <h3 class="set-group-title">翻译服务</h3>
          <button type="button" class="tb-btn set-btn-sm" id="tr-cfg-test">${icon('M6 2.5v3M10 2.5v3M4 5.5h8v2a4 4 0 0 1-8 0zM8 11.5v2.5')} 测试当前配置</button>
        </div>
        <div class="set-card">
          <div class="set-card-pad">
            <div class="set-input-row" style="margin-bottom:14px">
              <select id="tr-cfg-profile" aria-label="已保存的配置">${profiles.map(p => option(p.id, p.name || '未命名服务')).join('')}</select>
              <button type="button" class="tb-btn" id="tr-cfg-add">${icon('M8 3.5v9M3.5 8h9')} 新增</button>
              <button type="button" class="tb-btn set-ghost-btn set-danger-btn" id="tr-cfg-remove" title="删除此配置" aria-label="删除此配置">${icon('M3 4.5h10M6 4.5V3h4v1.5M5 4.5l.6 8.5h4.8l.6-8.5')}</button>
            </div>
            <div class="set-grid-2" style="margin-bottom:12px">
              <div class="set-field"><label class="m-label" for="tr-cfg-name">配置名称</label><input id="tr-cfg-name" value="${esc(current.name || '')}" placeholder="例如：DeepSeek 日常翻译"></div>
              <div class="set-field"><label class="m-label" for="tr-cfg-preset">厂商预设</label><select id="tr-cfg-preset" aria-label="当前配置的厂商">${presets.map(p => option(p.id, p.name)).join('')}</select></div>
              <div class="set-field"><label class="m-label" for="tr-cfg-model">模型名称</label><input id="tr-cfg-model" list="tr-cfg-models" value="${esc(current.model || '')}" spellcheck="false"><datalist id="tr-cfg-models">${(presets.find(p => p.id === providerOf(current))?.models || []).map(m => option(m, m)).join('')}</datalist></div>
              <div class="set-field"><label class="m-label" for="tr-cfg-target">默认目标语言</label><input id="tr-cfg-target" list="tr-cfg-languages" value="${esc(target)}"><datalist id="tr-cfg-languages">${Translate.LANGUAGES.map(l => option(l, l)).join('')}</datalist></div>
            </div>
            <div class="set-field"><label class="m-label" for="tr-cfg-url">服务地址（Base URL）</label><input id="tr-cfg-url" value="${esc(current.baseUrl || '')}" spellcheck="false"></div>
            <div class="set-field"><label class="m-label" for="tr-cfg-key">API Key <span class="set-field-hint">本地服务可留空</span></label><input id="tr-cfg-key" type="password" autocomplete="off" value="${esc(current.apiKey || '')}" spellcheck="false"></div>
            <button type="button" class="sr-only" id="tr-cfg-save" tabindex="-1" aria-hidden="true">保存全部配置</button>
            <div class="set-note" id="tr-cfg-result" role="status">各厂商地址、模型与 Key 分别保留，修改自动保存。</div>
          </div>
        </div>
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

  // ---------- AI 助手视图（Hero 主卡 + 胶囊直切 + 分组微面卡片） ----------
  function renderAi() {
    clearKeysFilter();
    document.getElementById('set-title').textContent = 'AI 助手';
    setSub('选择执行引擎，按需展开对应连接与权限配置');
    setHint('');
    document.getElementById('set-reset-all').classList.add('hidden');
    const list = document.getElementById('set-list');
    const cfg = window.AiPanel ? AiPanel.getConfig() : {};
    const provs = (window.AiPanel && AiPanel.PROVIDERS) || [];
    const curProv = (window.AiPanel && AiPanel.providerOf(cfg)) || provs[provs.length - 1];
    const initEngine = ['dsh', 'codex', 'codex-cli', 'antigravity', 'antigravity-desktop'].includes(cfg.engine) ? cfg.engine : 'standard';
    const initMeta = AI_ENGINES.find(e => e.id === initEngine) || AI_ENGINES[0];

    list.innerHTML = `
      <div class="set-group">
        <select id="ai-cfg-engine" class="sr-only" aria-hidden="true" tabindex="-1">
          ${AI_ENGINES.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}
        </select>
        <div class="set-hero-eng">
          <div class="set-hero-top">
            <div class="set-hero-icon">${icon('M8 2l1.7 4.3L14 8l-4.3 1.7L8 14l-1.7-4.3L2 8l4.3-1.7z')}</div>
            <div class="set-hero-meta">
              <div class="set-hero-name">
                <span id="ai-hero-name">${esc(initMeta.name)}</span>
                <span class="set-badge-live" id="ai-hero-badge"><span class="set-dot"></span>${esc(initMeta.badge)}</span>
              </div>
              <div class="set-hero-desc" id="ai-hero-desc">${esc(initMeta.desc)}</div>
            </div>
            <button type="button" class="tb-btn" id="ai-cfg-test">测试连接</button>
          </div>
          <div class="set-eng-pills" role="radiogroup" aria-label="AI 执行模式">
            ${AI_ENGINES.map(e => `<button type="button" class="set-eng-pill ${initEngine === e.id ? 'active' : ''}" data-eng="${e.id}" aria-pressed="${initEngine === e.id}">${esc(e.name)}</button>`).join('')}
          </div>
          <details class="set-eng-vis-fold" id="ai-cfg-visible-fold">
            <summary>${CHEV_SVG} <span>顶部快捷栏显示</span><span class="set-fold-meta" id="ai-cfg-visible-meta"></span></summary>
            <div class="set-eng-vis-body">
              <div class="set-eng-vis-chips" id="ai-cfg-visible-chips" role="group" aria-label="顶部快捷栏显示的执行模式"></div>
              <div class="set-eng-vis-note">勾选 2–3 个时，AI 面板顶部自动切换为一键分段按钮；勾选 4 个及以上显示为下拉列表。</div>
            </div>
          </details>
        </div>
      </div>

      <div id="ai-cfg-antigravity-desktop-note" class="set-group hidden">
        <div class="set-card">
          <div class="set-card-pad">
            <div class="set-inline-status"><span class="set-dot"></span><span>桌面端模式自动跟看本地 Antigravity 会话记录与产物；点击 AI 面板左下角状态开关可安装或检查联动插件，无需单独配置启动器。</span></div>
          </div>
        </div>
      </div>

      <div id="ai-cfg-antigravity-wrap" class="set-group hidden">
        <div class="set-group-head">
          <h3 class="set-group-title">连接与能力</h3>
          <div class="set-item-ctrl">
            <button type="button" id="ai-antigravity-detect" class="tb-btn set-ghost-btn set-btn-sm">检查安装</button>
            <button type="button" id="ai-antigravity-connect" class="tb-btn set-btn-sm">${icon('M6 2.5v3M10 2.5v3M4 5.5h8v2a4 4 0 0 1-8 0zM8 11.5v2.5')} 连接</button>
            <button type="button" id="ai-antigravity-open-app" class="tb-btn set-btn-sm hidden">打开 Antigravity</button>
          </div>
        </div>
        <div class="set-card">
          <div class="set-card-pad">
            <div class="set-inline-status"><span class="set-dot"></span><span id="ai-antigravity-status" role="status">连接本机 Antigravity，使用已有登录态，原生操作遵循 Antigravity 权限。</span></div>
          </div>
          ${switchRowHtml('ai-cfg-antigravity-project-mcp', cfg.antigravityProjectMcpEnabled === true, '项目树（MCP）', '向 Antigravity CLI 提供当前工程只读目录结构。')}
          <details class="set-fold" ${(cfg.antigravityPath || cfg.antigravityProxy) ? 'open' : ''}>
            <summary>${CHEV_SVG} 启动器路径与代理（高级） <span class="set-fold-meta">${cfg.antigravityProxy ? esc(cfg.antigravityProxy) : '自动查找'}</span></summary>
            <div class="set-fold-body">
              <div class="set-field">
                <label class="m-label" for="ai-cfg-antigravity">Antigravity 启动器 <span class="set-field-hint">留空自动查找 agy.exe</span></label>
                <div class="set-input-row">
                  <input id="ai-cfg-antigravity" type="text" value="${esc(cfg.antigravityPath || '')}" placeholder="agy.exe 的绝对路径" spellcheck="false">
                  <button type="button" id="ai-antigravity-pick" class="tb-btn">浏览…</button>
                </div>
              </div>
              <div class="set-field">
                <label class="m-label" for="ai-cfg-antigravity-proxy">代理地址 <span class="set-field-hint">留空跟随系统代理，仅作用于 CLI</span></label>
                <input id="ai-cfg-antigravity-proxy" type="text" value="${esc(cfg.antigravityProxy || '')}" placeholder="例如 http://127.0.0.1:10808" spellcheck="false">
              </div>
            </div>
          </details>
        </div>
      </div>

      <div id="ai-cfg-dsh-wrap" class="set-group hidden">
        <div class="set-group-head">
          <h3 class="set-group-title">DeepSeek Harness</h3>
          <button type="button" id="ai-dsh-detect" class="tb-btn set-ghost-btn set-btn-sm">检查安装</button>
        </div>
        <div class="set-card">
          <div class="set-card-pad">
            <div class="set-inline-status"><span class="set-dot"></span><span id="ai-dsh-status" role="status">连接本机 Harness，使用原生会话、工具、Skills 和插件；模型与推理选项由 Harness 返回。</span></div>
          </div>
          <details class="set-fold" ${cfg.dshPath ? 'open' : ''}>
            <summary>${CHEV_SVG} 启动器路径（高级） <span class="set-fold-meta">${cfg.dshPath ? '已自定义' : '自动查找'}</span></summary>
            <div class="set-fold-body">
              <div class="set-field">
                <label class="m-label" for="ai-cfg-dsh">DSH 启动器（dsh.cmd）</label>
                <div class="set-input-row">
                  <input id="ai-cfg-dsh" type="text" value="${esc(cfg.dshPath || '')}" placeholder="DeepSeek Harness\\resources\\runtime\\cli\\bin\\dsh.cmd" spellcheck="false">
                  <button type="button" id="ai-dsh-pick" class="tb-btn">浏览…</button>
                </div>
              </div>
            </div>
          </details>
        </div>
      </div>

      <div id="ai-cfg-codex-wrap" class="set-group hidden">
        <div class="set-group-head">
          <h3 class="set-group-title">Codex 连接</h3>
          <button type="button" id="ai-codex-detect" class="tb-btn set-ghost-btn set-btn-sm">检查安装</button>
        </div>
        <div class="set-card">
          <div class="set-card-pad">
            <div class="set-inline-status"><span class="set-dot"></span><span id="ai-codex-status" role="status">使用本机 Codex 已有登录态；模型由 Codex 提供，原生权限可在输入框的盾牌菜单设置。</span></div>
          </div>
          <details class="set-fold" ${(cfg.codexPath || cfg.codexDesktopPath) ? 'open' : ''}>
            <summary>${CHEV_SVG} 启动器与桌面端路径（高级） <span class="set-fold-meta">${(cfg.codexPath || cfg.codexDesktopPath) ? '已自定义' : '自动查找'}</span></summary>
            <div class="set-fold-body">
              <div class="set-field">
                <label class="m-label" for="ai-cfg-codex">Codex CLI 启动器 <span class="set-field-hint">留空自动查找</span></label>
                <div class="set-input-row">
                  <input id="ai-cfg-codex" type="text" value="${esc(cfg.codexPath || '')}" placeholder="codex.cmd / codex.exe" spellcheck="false">
                  <button type="button" id="ai-codex-pick" class="tb-btn">浏览…</button>
                </div>
              </div>
              <div class="set-field">
                <label class="m-label" for="ai-cfg-codex-desktop">Codex 桌面端路径（Windows）</label>
                <div class="set-input-row">
                  <input id="ai-cfg-codex-desktop" type="text" value="${esc(cfg.codexDesktopPath || '')}" placeholder="桌面应用的 .exe 绝对路径" spellcheck="false">
                  <button type="button" id="ai-codex-desktop-pick" class="tb-btn">浏览…</button>
                </div>
              </div>
            </div>
          </details>
        </div>
      </div>

      <div id="ai-cfg-standard-wrap" class="set-group hidden">
        <div class="set-group-head"><h3 class="set-group-title">模型与服务</h3></div>
        <div class="set-card">
          <div class="set-card-pad">
            <div class="set-grid-2" style="margin-bottom:12px">
              <div class="set-field">
                <label class="m-label" for="ai-cfg-prov">服务商</label>
                <select id="ai-cfg-prov">${provs.map((p) => '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>').join('')}</select>
              </div>
              <div class="set-field">
                <label class="m-label" for="ai-cfg-standard-protocol">接口协议</label>
                <select id="ai-cfg-standard-protocol">
                  <option value="auto" ${(!cfg.protocol || cfg.protocol === 'auto') ? 'selected' : ''}>自动识别</option>
                  <option value="openai" ${cfg.protocol === 'openai' ? 'selected' : ''}>OpenAI 兼容</option>
                  <option value="anthropic" ${cfg.protocol === 'anthropic' ? 'selected' : ''}>Anthropic Messages</option>
                </select>
              </div>
            </div>
            <div class="set-field" style="margin-bottom:12px">
              <label class="m-label" for="ai-cfg-model">模型 <span class="set-field-hint" id="ai-cfg-model-meta"></span></label>
              <div class="set-input-row">
                <input id="ai-cfg-model" type="text" list="ai-model-list" placeholder="从下拉选或手动输入" value="${esc(cfg.model || '')}" spellcheck="false">
                <button type="button" class="tb-btn" id="ai-cfg-fetch-models">拉取模型</button>
              </div>
              <datalist id="ai-model-list"></datalist>
            </div>
            <div class="set-field">
              <label class="m-label" for="ai-cfg-key">API Key <span class="set-field-hint">Ollama 等本地服务可留空</span></label>
              <input id="ai-cfg-key" type="password" autocomplete="off" placeholder="sk-…" value="${esc(cfg.apiKey || '')}" spellcheck="false">
            </div>
          </div>
          <details class="set-fold" id="ai-cfg-adv" ${(cfg.systemPrompt || cfg.inlineComplete || cfg.customContextWindow || (curProv && curProv.id === 'custom')) ? 'open' : ''}>
            <summary>${CHEV_SVG} 高级选项（Base URL / 轮次 / 窗口 / 系统提示词） <span class="set-fold-meta">${esc((Number(cfg.maxRounds) || 30) + ' 轮' + (cfg.inlineComplete ? ' · 行内补全已开' : ''))}</span></summary>
            <div class="set-fold-body">
              <div class="set-field">
                <label class="m-label" for="ai-cfg-url">服务地址（Base URL）</label>
                <input id="ai-cfg-url" type="text" placeholder="https://api.openai.com/v1" value="${esc(cfg.baseUrl || '')}" spellcheck="false">
              </div>
              <div class="set-grid-2" style="margin-bottom:12px">
                <div class="set-field">
                  <label class="m-label" for="ai-cfg-standard-maxrounds">最大自主轮次 <span class="set-field-hint">5–100</span></label>
                  <input id="ai-cfg-standard-maxrounds" type="number" min="5" max="100" step="1" value="${esc(Number(cfg.maxRounds) || 30)}">
                </div>
                <div class="set-field">
                  <label class="m-label" for="ai-cfg-standard-ctxwindow">自定义上下文窗口 <span class="set-field-hint">留空自动检测</span></label>
                  <input id="ai-cfg-standard-ctxwindow" type="number" min="4096" step="1024" placeholder="例如 128000" value="${esc(cfg.customContextWindow || '')}">
                </div>
              </div>
              <div class="set-field">
                <label class="m-label" for="ai-cfg-sys">系统提示词（System Prompt）</label>
                <textarea id="ai-cfg-sys" rows="3" placeholder="可选，补充编码偏好与输出规范…">${esc(cfg.systemPrompt || '')}</textarea>
              </div>
              <div class="set-fold-switch">
                ${switchRowHtml('ai-cfg-inline', !!cfg.inlineComplete, '编辑器行内补全', '输入停顿后自动生成灰字建议，按 Tab 接受。')}
              </div>
            </div>
          </details>
          <details class="set-fold" id="ai-std-mcp-fold">
            <summary>${CHEV_SVG} MCP 服务器 <span class="set-fold-meta" id="ai-std-mcp-meta">外部工具扩展</span></summary>
            <div class="set-fold-body">
              <div class="set-note" style="margin:0 0 8px">自动同步 Antigravity / Claude / Codex / 项目 .mcp.json 中的 MCP，也可在此追加本地服务。</div>
              <div id="ai-std-mcp-list"></div>
              <div class="ai-std-subform">
                <div class="set-grid-2" style="margin-bottom:8px">
                  <div class="set-field" style="margin:0">
                    <label class="m-label" for="ai-std-mcp-name">名称</label>
                    <input id="ai-std-mcp-name" type="text" placeholder="例如 github 或 docs" spellcheck="false">
                  </div>
                  <div class="set-field" style="margin:0">
                    <label class="m-label" for="ai-std-mcp-transport">传输类型</label>
                    <select id="ai-std-mcp-transport">
                      <option value="stdio">stdio（本地命令）</option>
                      <option value="http">http（远程端点）</option>
                    </select>
                  </div>
                </div>
                <div id="ai-std-mcp-stdio-fields" class="set-grid-2" style="margin-bottom:8px">
                  <div class="set-field" style="margin:0">
                    <label class="m-label" for="ai-std-mcp-cmd">命令</label>
                    <input id="ai-std-mcp-cmd" type="text" placeholder="例如 npx 或 node" spellcheck="false">
                  </div>
                  <div class="set-field" style="margin:0">
                    <label class="m-label" for="ai-std-mcp-args">参数 <span class="set-field-hint">空格分隔</span></label>
                    <input id="ai-std-mcp-args" type="text" placeholder="-y @modelcontextprotocol/server-filesystem ." spellcheck="false">
                  </div>
                </div>
                <div id="ai-std-mcp-http-fields" class="set-field hidden" style="margin-bottom:8px">
                  <label class="m-label" for="ai-std-mcp-url">服务 URL</label>
                  <input id="ai-std-mcp-url" type="text" placeholder="http://127.0.0.1:8080/mcp" spellcheck="false">
                </div>
                <div class="set-button-row" style="margin-top:4px">
                  <button type="button" class="tb-btn primary set-btn-sm" id="ai-std-mcp-add">添加并保存</button>
                  <button type="button" class="tb-btn set-ghost-btn set-btn-sm" id="ai-std-mcp-refresh">刷新状态</button>
                </div>
              </div>
            </div>
          </details>
          <details class="set-fold" id="ai-std-skills-fold">
            <summary>${CHEV_SVG} 项目 Skills 与规则 <span class="set-fold-meta" id="ai-std-skills-meta">按需加载</span></summary>
            <div class="set-fold-body">
              <div class="set-button-row" style="margin:0 0 8px;flex-wrap:nowrap;align-items:center">
                <span class="set-note" style="margin:0;flex:1;min-width:0">自动同步本机已安装的 Skills（Antigravity / Agents / Claude / Codex）与项目/全局规则，无需重复配置。</span>
                <button type="button" class="tb-btn set-ghost-btn set-btn-sm" id="ai-std-skills-refresh" style="flex:none">刷新</button>
              </div>
              <div id="ai-std-skills-list"></div>
            </div>
          </details>
          <details class="set-fold" id="ai-std-memory-fold">
            <summary>${CHEV_SVG} 本地长期记忆 <span class="set-fold-meta" id="ai-std-memory-meta">当前项目</span></summary>
            <div class="set-fold-body">
              <div id="ai-std-memory-list"></div>
              <div class="ai-std-subform">
                <div class="set-field" style="margin-bottom:8px">
                  <label class="m-label" for="ai-std-mem-title">记忆标题</label>
                  <input id="ai-std-mem-title" type="text" placeholder="例如：代码风格偏好 / 接口规范" spellcheck="false">
                </div>
                <div class="set-field" style="margin-bottom:8px">
                  <label class="m-label" for="ai-std-mem-content">记忆内容</label>
                  <textarea id="ai-std-mem-content" rows="2" placeholder="记录希望助手在本项目持续记住的事实或约定（请勿保存密钥）…"></textarea>
                </div>
                <div class="set-button-row" style="margin-top:4px">
                  <button type="button" class="tb-btn primary set-btn-sm" id="ai-std-mem-add">添加记忆</button>
                </div>
              </div>
            </div>
          </details>
        </div>
      </div>

      <div id="ai-cfg-context-wrap" class="set-group">
        <div class="set-group-head"><h3 class="set-group-title">上下文与规则</h3></div>
        <div class="set-card">
          ${switchRowHtml('ai-cfg-auto-context', cfg.autoIdeContext === true, '自动附带当前文件与页面状态', '关闭后仅发送你手动 @ 引用或拖拽的附件。')}
          ${switchRowHtml('ai-cfg-inject-rules', cfg.injectMyideRules !== false, '附加 KiraKira 操作规则与项目规范', '默认开启；关闭后不注入项目规则文件或内置协作规范。')}
        </div>
      </div>

      <div id="ai-cfg-perms-wrap" class="set-group">
        <div class="set-group-head">
          <h3 class="set-group-title">KiraKira 工具权限</h3>
          <span class="set-group-note">与快捷权限浮层统一档位联动（同步生效于普通助手、Codex 与 Antigravity）</span>
        </div>
        <div class="set-card">
          <div class="set-item">
            <div class="set-item-copy"><div class="set-toggle-title">文件写入</div><div class="set-toggle-note">AI 修改本地源码或文档时的确认策略。</div></div>
            <select id="ai-cfg-permw" class="set-select-compact">
              <option value="confirm" ${(!cfg.permWrite || cfg.permWrite === 'confirm') ? 'selected' : ''}>每次确认（默认）</option>
              <option value="auto" ${cfg.permWrite === 'auto' ? 'selected' : ''}>自动应用（保清空防护）</option>
              <option value="full" ${cfg.permWrite === 'full' ? 'selected' : ''}>完全权限</option>
              <option value="deny" ${cfg.permWrite === 'deny' ? 'selected' : ''}>禁止写入（只读）</option>
            </select>
          </div>
          <div class="set-item">
            <div class="set-item-copy"><div class="set-toggle-title">执行命令</div><div class="set-toggle-note">运行终端命令前的拦截级别。</div></div>
            <select id="ai-cfg-permr" class="set-select-compact">
              <option value="confirm" ${(!cfg.permRun || cfg.permRun === 'confirm') ? 'selected' : ''}>每次确认（默认）</option>
              <option value="auto" ${cfg.permRun === 'auto' ? 'selected' : ''}>自动执行（拦危险命令）</option>
              <option value="full" ${cfg.permRun === 'full' ? 'selected' : ''}>完全权限</option>
              <option value="deny" ${cfg.permRun === 'deny' ? 'selected' : ''}>禁止执行</option>
            </select>
          </div>
          <details class="set-fold" id="ai-cfg-perms-fold">
            <summary>${CHEV_SVG} 白名单、命令黑名单与已记住授权 <span class="set-fold-meta" id="ai-cfg-perms-meta">精细规则</span></summary>
            <div class="set-fold-body">
              <div class="set-grid-2">
                <div class="set-field">
                  <label class="m-label" for="ai-cfg-allow">写入白名单 <span class="set-field-hint">每行一条 glob</span></label>
                  <textarea id="ai-cfg-allow" rows="3" placeholder="docs/**&#10;*.md" spellcheck="false">${esc((cfg.allowPaths || []).join('\n'))}</textarea>
                </div>
                <div class="set-field">
                  <label class="m-label" for="ai-cfg-deny">需确认命令前缀 <span class="set-field-hint">完全权限时停用</span></label>
                  <textarea id="ai-cfg-deny" rows="3" placeholder="npm publish&#10;docker" spellcheck="false">${esc((cfg.denyCmds || []).join('\n'))}</textarea>
                </div>
              </div>
              <div id="ai-cfg-perms"></div>
            </div>
          </details>
        </div>
      </div>

      <div class="set-form-actions">
        <button type="button" class="tb-btn primary" id="ai-cfg-save">保存更改</button>
        <span class="set-note" id="ai-cfg-save-state" style="margin:0 0 0 6px" role="status"></span>
      </div>`;

    const provSel = document.getElementById('ai-cfg-prov');
    const engineSel = document.getElementById('ai-cfg-engine');
    engineSel.value = initEngine;
    const syncEngine = () => {
      const v = engineSel.value;
      const meta = AI_ENGINES.find(e => e.id === v) || AI_ENGINES[0];
      const hn = document.getElementById('ai-hero-name'); if (hn) hn.textContent = meta.name;
      const hb = document.getElementById('ai-hero-badge'); if (hb) hb.innerHTML = `<span class="set-dot"></span>${esc(meta.badge)}`;
      const hd = document.getElementById('ai-hero-desc'); if (hd) hd.textContent = meta.desc;
      list.querySelectorAll('.set-eng-pill').forEach(btn => {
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
      if (testBtn) {
        testBtn.classList.toggle('hidden', v === 'antigravity-desktop');
        testBtn.textContent = v === 'standard' ? '测试连接' : (v === 'antigravity' ? '连接' : '检查安装');
      }
    };
    engineSel.onchange = syncEngine;
    list.querySelectorAll('.set-eng-pill').forEach(btn => {
      btn.onclick = () => {
        if (engineSel.value === btn.dataset.eng) return;
        engineSel.value = btn.dataset.eng;
        engineSel.dispatchEvent(new Event('change'));
      };
    });
    const renderVisibleConfig = () => {
      const chipsEl = document.getElementById('ai-cfg-visible-chips');
      const metaEl = document.getElementById('ai-cfg-visible-meta');
      if (!chipsEl || !metaEl) return;
      const visibleIds = window.AiPanel?.getVisibleEngines?.() || AI_ENGINES.map(e => e.id);
      const modeText = visibleIds.length <= 1 ? '精简单项' : (visibleIds.length <= 3 ? '快捷分段切换' : '下拉列表');
      metaEl.textContent = `已显示 ${visibleIds.length}/${AI_ENGINES.length} · ${modeText}`;
      chipsEl.innerHTML = AI_ENGINES.map(e => {
        const on = visibleIds.includes(e.id);
        const locked = on && visibleIds.length <= 1;
        return `<button type="button" class="set-eng-vis-chip${on ? ' is-on' : ''}${locked ? ' is-locked' : ''}" role="checkbox" aria-checked="${on}" ${locked ? 'aria-disabled="true"' : ''} data-vis-eng="${e.id}" title="${locked ? '至少保留 1 个执行模式' : esc(e.desc)}"><span class="set-eng-vis-chk" aria-hidden="true">${on ? CHECK_SVG : ''}</span><span>${esc(e.name)}</span></button>`;
      }).join('');
      chipsEl.querySelectorAll('.set-eng-vis-chip').forEach(btn => {
        btn.onclick = () => {
          const id = btn.dataset.visEng;
          const curVis = window.AiPanel?.getVisibleEngines?.() || AI_ENGINES.map(e => e.id);
          let next;
          if (curVis.includes(id)) {
            if (curVis.length <= 1) return;
            next = curVis.filter(x => x !== id);
          } else {
            next = [...curVis, id];
          }
          window.AiPanel?.setVisibleEngines?.(next, { switchIfHidden: false });
          renderVisibleConfig();
        };
      });
    };
    renderVisibleConfig();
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
      try { const result = await window.myIDE.ai.antigravityOpenApp(); if (!result?.ok) throw Error(result?.error || '无法打开 Antigravity'); }
      catch (error) { MI.toast(error.message, 'err'); }
    };
    document.getElementById('ai-antigravity-detect').onclick = () => checkAntigravity();
    document.getElementById('ai-antigravity-connect').onclick = () => checkAntigravity(true);
    document.getElementById('ai-codex-pick').onclick = async () => { const file = await window.myIDE.fs.pickFile('选择 Codex 启动器', [{ name: 'Codex 启动器', extensions: ['cmd', 'exe', 'ps1'] }]); if (file) document.getElementById('ai-cfg-codex').value = file; };
    document.getElementById('ai-codex-desktop-pick').onclick = async () => { const file = await window.myIDE.fs.pickFile('选择 Codex 桌面端', [{ name: '应用程序', extensions: ['exe'] }]); if (file) document.getElementById('ai-cfg-codex-desktop').value = file; };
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
    const protocolSel = document.getElementById('ai-cfg-standard-protocol');
    const maxRoundsInput = document.getElementById('ai-cfg-standard-maxrounds');
    const ctxWindowInput = document.getElementById('ai-cfg-standard-ctxwindow');
    const modelMetaEl = document.getElementById('ai-cfg-model-meta');
    const dl = document.getElementById('ai-model-list');
    const fillProv = (p, keepModel) => {
      if (!keepModel || !urlInput.value) urlInput.value = p.baseUrl || '';
      dl.innerHTML = (p.models || []).map((m) => '<option value="' + esc(m) + '">').join('');
      if (!keepModel && p.models && p.models.length && !p.models.includes(modelInput.value)) modelInput.value = p.models[0];
    };
    provSel.value = curProv ? curProv.id : 'custom';
    fillProv(curProv, true);
    provSel.onchange = () => { const p = provs.find((x) => x.id === provSel.value); if (p) fillProv(p, false); void refreshModelMetaHint(); };

    const stdApi = window.myIDE?.ai?.standard;
    const fmtWinK = (n) => (Number(n) >= 1000 ? Math.round(Number(n) / 1000) + 'K' : String(n || ''));
    const refreshModelMetaHint = async () => {
      if (!modelMetaEl || typeof stdApi?.modelMeta !== 'function') return;
      const m = modelInput.value.trim();
      if (!m) { modelMetaEl.textContent = ''; return; }
      try {
        const customWin = Number(ctxWindowInput?.value || '') || undefined;
        const meta = await stdApi.modelMeta({
          model: m,
          protocol: protocolSel?.value || 'auto',
          baseUrl: urlInput.value.trim(),
          customContextWindow: customWin,
        }, customWin);
        if (!modelMetaEl.isConnected || !meta?.ok) return;
        const parts = [];
        if (meta.contextWindow) parts.push('窗口 ' + fmtWinK(meta.contextWindow));
        if (meta.supportsReasoning) parts.push('支持推理');
        if (meta.protocol) parts.push(meta.protocol === 'anthropic' ? 'Anthropic' : 'OpenAI');
        modelMetaEl.textContent = parts.join(' · ');
      } catch {}
    };
    modelInput.addEventListener('change', () => { void refreshModelMetaHint(); });
    protocolSel?.addEventListener('change', () => { void refreshModelMetaHint(); });
    ctxWindowInput?.addEventListener('change', () => { void refreshModelMetaHint(); });
    void refreshModelMetaHint();

    const fetchModelsBtn = document.getElementById('ai-cfg-fetch-models');
    if (fetchModelsBtn) fetchModelsBtn.onclick = async () => {
      if (typeof stdApi?.models !== 'function') { MI.toast('当前环境暂不支持拉取模型列表', 'err'); return; }
      const draft = {
        baseUrl: urlInput.value.trim(),
        apiKey: document.getElementById('ai-cfg-key').value.trim(),
        protocol: protocolSel?.value || 'auto',
        model: modelInput.value.trim(),
      };
      if (!draft.baseUrl) { MI.toast('请先在高级选项中填写服务地址（Base URL）', 'err'); return; }
      fetchModelsBtn.disabled = true;
      fetchModelsBtn.textContent = '拉取中…';
      try {
        const res = await stdApi.models(draft);
        if (!res?.ok) throw Error(res?.error || '拉取模型失败');
        const list2 = Array.isArray(res.models) ? res.models : [];
        const ids = list2.map(item => (typeof item === 'string' ? item : (item?.id || item?.name || ''))).filter(Boolean);
        dl.innerHTML = ids.map(id => '<option value="' + esc(id) + '">').join('');
        if (ids.length && !modelInput.value.trim()) modelInput.value = ids[0];
        if (modelMetaEl) modelMetaEl.textContent = '已拉取 ' + ids.length + ' 个模型';
        void refreshModelMetaHint();
      } catch (err) {
        MI.toast('拉取模型失败：' + (err?.message || err), 'err');
      } finally {
        if (fetchModelsBtn.isConnected) { fetchModelsBtn.disabled = false; fetchModelsBtn.textContent = '拉取模型'; }
      }
    };

    // ---------- 普通助手扩展能力：MCP / Skills 与规则 / 本地长期记忆 ----------
    const mcpTransportSel = document.getElementById('ai-std-mcp-transport');
    const syncMcpForm = () => {
      const isHttp = mcpTransportSel?.value === 'http';
      document.getElementById('ai-std-mcp-stdio-fields')?.classList.toggle('hidden', isHttp);
      document.getElementById('ai-std-mcp-http-fields')?.classList.toggle('hidden', !isHttp);
    };
    mcpTransportSel?.addEventListener('change', syncMcpForm);
    syncMcpForm();

    const MCP_SOURCE_LABELS = {
      antigravity: '同步 · Antigravity',
      claude: '同步 · Claude',
      codex: '同步 · Codex',
      project: '项目 .mcp.json',
      'project-mcp': '项目 .mcp.json',
      cursor: '同步 · Cursor',
    };
    const isExternalMcp = (item) => {
      if (!item) return false;
      if (item.readonly === true) return true;
      const src = String(item.source || '').trim().toLowerCase();
      return !!src && !['local', 'kirakira', 'user', 'myide'].includes(src);
    };
    const mcpSourceLabel = (item) => {
      const src = String(item?.source || '').trim().toLowerCase();
      if (!src || ['local', 'kirakira', 'user', 'myide'].includes(src)) return item?.readonly ? '同步 · 外部' : '';
      return MCP_SOURCE_LABELS[src] || ('同步 · ' + String(item.source));
    };

    const renderMcpList = async () => {
      const box = document.getElementById('ai-std-mcp-list');
      const meta = document.getElementById('ai-std-mcp-meta');
      if (!box) return;
      if (!stdApi?.mcp?.status) {
        box.innerHTML = '<div class="set-note" style="margin:0 0 8px">当前环境暂未启用 MCP 管理通道。</div>';
        return;
      }
      try {
        const [stRes, cfgRes] = await Promise.all([stdApi.mcp.status(), stdApi.mcp.getConfig()]);
        if (!box.isConnected) return;
        const servers = Array.isArray(stRes?.servers) ? stRes.servers : [];
        const configured = Array.isArray(cfgRes?.config?.servers) ? cfgRes.config.servers : [];
        const disabledExternalIds = Array.isArray(cfgRes?.config?.disabledExternalIds) ? cfgRes.config.disabledExternalIds : [];
        const connectedCount = servers.filter(s => s.status === 'connected').length;
        const syncedCount = servers.filter(s => isExternalMcp(s)).length;
        if (meta) {
          if (!servers.length) meta.textContent = '未配置';
          else meta.textContent = syncedCount
            ? `${connectedCount}/${servers.length} 已连接 · ${syncedCount} 项同步`
            : `${connectedCount}/${servers.length} 已连接`;
        }
        if (!servers.length) {
          box.innerHTML = '<div class="set-note" style="margin:0 0 8px">尚未配置或同步到 MCP 服务器。</div>';
          return;
        }
        box.innerHTML = servers.map(s => {
          const online = s.status === 'connected';
          const cfgItem = configured.find(x => x.id === s.id);
          const external = isExternalMcp(s) || isExternalMcp(cfgItem);
          const enabled = external ? (s.enabled !== false && !disabledExternalIds.includes(s.id)) : (s.enabled !== false);
          const badge = esc((s.transport || cfgItem?.transport || 'stdio').toUpperCase());
          const srcLabel = mcpSourceLabel(s) || mcpSourceLabel(cfgItem);
          const srcTag = srcLabel ? `<span class="ai-std-ext-tag is-sync" title="${esc(s.sourcePath || cfgItem?.sourcePath || srcLabel)}">${esc(srcLabel)}</span>` : '';
          const transportType = s.transport || cfgItem?.transport || 'stdio';
          const endpoint = transportType === 'http'
            ? (s.url || cfgItem?.url || '')
            : [s.command || cfgItem?.command, ...((s.args || cfgItem?.args) || [])].filter(Boolean).join(' ');
          const statusPrefix = !enabled ? '已停用' : (online ? '已连接' : '未连接');
          const subDetail = !enabled
            ? (endpoint || '已停用，不会自动连接')
            : (online
              ? `${s.toolsCount || 0} 个可用工具`
              : ((s.error || s.lastError) ? String(s.error || s.lastError).slice(0, 60) : (endpoint || '等待连接')));
          const opsHtml = external
            ? (enabled
              ? `<button type="button" class="tb-btn set-btn-sm" data-mcp-op="${online ? 'disconnect' : 'connect'}">${online ? '断开' : '连接'}</button>
                 <button type="button" class="tb-btn set-ghost-btn set-btn-sm" data-mcp-op="disable-external">停用</button>`
              : `<button type="button" class="tb-btn set-btn-sm" data-mcp-op="enable-external">启用</button>`)
            : `<button type="button" class="tb-btn set-btn-sm" data-mcp-op="${online ? 'disconnect' : 'connect'}">${online ? '断开' : '连接'}</button>
               <button type="button" class="tb-btn set-ghost-btn set-danger-btn set-btn-sm" data-mcp-op="delete">删除</button>`;
          return `<div class="ai-std-ext-row${enabled ? '' : ' is-disabled'}" data-mcp-id="${esc(s.id)}" data-mcp-external="${external ? '1' : '0'}">
            <span class="set-dot${online && enabled ? '' : ' muted'}" aria-hidden="true"></span>
            <div class="ai-std-ext-copy">
              <div class="ai-std-ext-title">${esc(s.name || s.id)} <span class="ai-std-ext-tag">${badge}</span>${srcTag}</div>
              <div class="ai-std-ext-sub">${statusPrefix} · ${esc(subDetail)}</div>
            </div>
            <div class="ai-std-ext-ops">${opsHtml}</div>
          </div>`;
        }).join('');
        box.querySelectorAll('[data-mcp-op]').forEach(btn => {
          btn.onclick = async () => {
            const id = btn.closest('[data-mcp-id]')?.dataset.mcpId;
            const op = btn.dataset.mcpOp;
            if (!id) return;
            btn.disabled = true;
            try {
              if (op === 'connect') {
                const r = await stdApi.mcp.connect(id);
                if (r?.ok === false) MI.toast('连接 MCP 失败：' + (r.error || '未知错误'), 'err');
              } else if (op === 'disconnect') {
                await stdApi.mcp.disconnect(id);
              } else if (op === 'disable-external') {
                await stdApi.mcp.disconnect(id).catch(() => {});
                const localServers = configured.filter(x => !isExternalMcp(x));
                const nextDisabled = [...new Set([...disabledExternalIds, id])];
                const r = await stdApi.mcp.saveConfig({ servers: localServers, disabledExternalIds: nextDisabled });
                if (r?.ok === false) MI.toast('停用外部 MCP 失败：' + (r.error || '未知错误'), 'err');
              } else if (op === 'enable-external') {
                const localServers = configured.filter(x => !isExternalMcp(x));
                const nextDisabled = disabledExternalIds.filter(x => x !== id);
                const r = await stdApi.mcp.saveConfig({ servers: localServers, disabledExternalIds: nextDisabled });
                if (r?.ok === false) MI.toast('启用外部 MCP 失败：' + (r.error || '未知错误'), 'err');
              } else if (op === 'delete') {
                await stdApi.mcp.disconnect(id).catch(() => {});
                const nextServers = configured.filter(x => !isExternalMcp(x) && x.id !== id);
                const payload = disabledExternalIds.length
                  ? { servers: nextServers, disabledExternalIds }
                  : { servers: nextServers };
                const r = await stdApi.mcp.saveConfig(payload);
                if (r?.ok === false) MI.toast('删除 MCP 失败：' + (r.error || '未知错误'), 'err');
              }
              await renderMcpList();
            } catch (err) {
              MI.toast('MCP 操作失败：' + (err?.message || err), 'err');
            } finally {
              if (btn.isConnected) btn.disabled = false;
            }
          };
        });
      } catch (err) {
        if (box.isConnected) box.innerHTML = '<div class="set-note" style="margin:0 0 8px">读取 MCP 状态失败：' + esc(err?.message || err) + '</div>';
      }
    };
    document.getElementById('ai-std-mcp-refresh')?.addEventListener('click', () => { void renderMcpList(); });
    document.getElementById('ai-std-mcp-add')?.addEventListener('click', async (event) => {
      if (!stdApi?.mcp?.saveConfig) { MI.toast('当前环境暂不支持 MCP 管理', 'err'); return; }
      const btn = event.currentTarget;
      const nameVal = document.getElementById('ai-std-mcp-name').value.trim();
      const transport = mcpTransportSel?.value || 'stdio';
      const cmdVal = document.getElementById('ai-std-mcp-cmd').value.trim();
      const argsRaw = document.getElementById('ai-std-mcp-args').value.trim();
      const urlVal = document.getElementById('ai-std-mcp-url').value.trim();
      if (!nameVal) { MI.toast('请填写 MCP 服务器名称', 'err'); return; }
      if (transport === 'stdio' && !cmdVal) { MI.toast('请填写启动命令', 'err'); return; }
      if (transport === 'http' && !urlVal) { MI.toast('请填写服务 URL', 'err'); return; }
      const slug = nameVal.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || ('mcp-' + Date.now().toString(36));
      const newSrv = transport === 'http'
        ? { id: slug, name: nameVal, transport: 'http', url: urlVal, enabled: true }
        : { id: slug, name: nameVal, transport: 'stdio', command: cmdVal, args: argsRaw ? argsRaw.split(/\s+/).filter(Boolean) : [], enabled: true };
      btn.disabled = true;
      try {
        const cur = await stdApi.mcp.getConfig();
        const curDisabled = Array.isArray(cur?.config?.disabledExternalIds) ? cur.config.disabledExternalIds : [];
        const existing = Array.isArray(cur?.config?.servers) ? cur.config.servers.filter(s => !isExternalMcp(s) && s.id !== slug) : [];
        const payload = curDisabled.length
          ? { servers: [...existing, newSrv], disabledExternalIds: curDisabled }
          : { servers: [...existing, newSrv] };
        const saved = await stdApi.mcp.saveConfig(payload);
        if (saved?.ok === false) throw Error(saved.error || '保存 MCP 配置失败');
        document.getElementById('ai-std-mcp-name').value = '';
        document.getElementById('ai-std-mcp-cmd').value = '';
        document.getElementById('ai-std-mcp-args').value = '';
        document.getElementById('ai-std-mcp-url').value = '';
        await renderMcpList();
      } catch (err) {
        MI.toast('添加 MCP 失败：' + (err?.message || err), 'err');
      } finally {
        if (btn.isConnected) btn.disabled = false;
      }
    });

    const SKILL_SOURCE_LABELS = {
      antigravity: 'Antigravity',
      'antigravity-builtin': 'Antigravity',
      agents: 'Agents',
      claude: 'Claude',
      codex: 'Codex',
      'project-agents': '项目 · Agents',
      'project-claude': '项目 · Claude',
      'project-gemini': '项目 · Gemini',
      project: '项目',
      global: '全局',
      myide: '全局',
      kirakira: '全局',
    };
    const skillSourceInfo = (item) => {
      const raw = String(item?.source || '').trim().toLowerCase();
      if (raw) {
        const synced = !['project', 'global', 'local', 'myide', 'kirakira'].includes(raw);
        return { label: SKILL_SOURCE_LABELS[raw] || String(item.source), synced };
      }
      return { label: item?.scope === 'project' ? '项目' : '全局', synced: false };
    };
    const renderSkillsList = async () => {
      const box = document.getElementById('ai-std-skills-list');
      const meta = document.getElementById('ai-std-skills-meta');
      if (!box) return;
      if (!stdApi?.skills?.list) {
        box.innerHTML = '<div class="set-note" style="margin:0">当前环境暂未启用 Skills 扫描。</div>';
        return;
      }
      try {
        const root = (window.App && App.root) || '';
        const res = await stdApi.skills.list(root);
        if (!box.isConnected) return;
        const skills = Array.isArray(res?.skills) ? res.skills : [];
        const ruleSources = Array.isArray(res?.rules?.sources) ? res.rules.sources : [];
        if (meta) meta.textContent = `${skills.length} 个 Skill · ${ruleSources.length} 条规则`;
        let out = '';
        if (ruleSources.length) {
          out += '<div class="ai-std-ext-sec">已命中的项目与全局规则</div>';
          out += ruleSources.map(src => {
            const label = typeof src === 'string' ? src : (src.relPath || src.path || String(src));
            const hasMeta = typeof src === 'object' && src && (src.source || src.scope);
            const info = hasMeta ? skillSourceInfo(src) : null;
            const tagHtml = info ? ` <span class="ai-std-ext-tag${info.synced ? ' is-sync' : ''}">${esc(info.label)}</span>` : '';
            return `<div class="ai-std-ext-row"><span class="set-dot" aria-hidden="true"></span><div class="ai-std-ext-copy"><div class="ai-std-ext-title">${esc(label)}${tagHtml}</div></div></div>`;
          }).join('');
        }
        out += '<div class="ai-std-ext-sec">已发现的 Skills</div>';
        if (!skills.length) {
          out += '<div class="set-note" style="margin:4px 0 0">未在项目或本机同步目录发现 SKILL.md 文件。</div>';
        } else {
          out += skills.map(s => {
            const info = skillSourceInfo(s);
            return `<div class="ai-std-ext-row" data-skill-name="${esc(s.name)}" data-skill-source="${esc(s.source || s.scope || '')}">
            <div class="ai-std-ext-copy">
              <div class="ai-std-ext-title">${esc(s.name)} <span class="ai-std-ext-tag${info.synced ? ' is-sync' : ''}">${esc(info.label)}</span></div>
              <div class="ai-std-ext-sub" title="${esc(s.path || '')}">${esc(s.description || s.path || '无描述')}</div>
            </div>
          </div>`;
          }).join('');
        }
        box.innerHTML = out;
      } catch (err) {
        if (box.isConnected) box.innerHTML = '<div class="set-note" style="margin:0">扫描 Skills 失败：' + esc(err?.message || err) + '</div>';
      }
    };
    document.getElementById('ai-std-skills-refresh')?.addEventListener('click', () => { void renderSkillsList(); });

    const renderMemoryList = async () => {
      const box = document.getElementById('ai-std-memory-list');
      const meta = document.getElementById('ai-std-memory-meta');
      if (!box) return;
      const root = (window.App && App.root) || '';
      if (!stdApi?.memory?.list) {
        box.innerHTML = '<div class="set-note" style="margin:0 0 8px">当前环境暂未启用本地长期记忆。</div>';
        return;
      }
      if (!root) {
        if (meta) meta.textContent = '未打开项目';
        box.innerHTML = '<div class="set-note" style="margin:0 0 8px">请先打开一个项目工作区以查看或保存项目记忆。</div>';
        return;
      }
      try {
        const res = await stdApi.memory.list(root);
        if (!box.isConnected) return;
        const items = Array.isArray(res?.items) ? res.items : [];
        if (meta) meta.textContent = items.length ? `${items.length} 条记忆` : '暂无记忆';
        if (!items.length) {
          box.innerHTML = '<div class="set-note" style="margin:0 0 8px">当前项目暂无本地长期记忆。</div>';
          return;
        }
        box.innerHTML = items.map(it => `<div class="ai-std-ext-row" data-mem-id="${esc(it.id)}">
          <div class="ai-std-ext-copy">
            <div class="ai-std-ext-title">${esc(it.title || '未命名记忆')}</div>
            <div class="ai-std-ext-sub">${esc(it.content || '')}</div>
          </div>
          <div class="ai-std-ext-ops">
            <button type="button" class="tb-btn set-ghost-btn set-danger-btn set-btn-sm" data-mem-del="1">删除</button>
          </div>
        </div>`).join('');
        box.querySelectorAll('[data-mem-del]').forEach(btn => {
          btn.onclick = async () => {
            const id = btn.closest('[data-mem-id]')?.dataset.memId;
            if (!id) return;
            btn.disabled = true;
            try {
              const r = await stdApi.memory.remove(root, id);
              if (r?.ok === false) MI.toast('删除记忆失败：' + (r.error || '未知错误'), 'err');
              await renderMemoryList();
            } catch (err) {
              MI.toast('删除记忆失败：' + (err?.message || err), 'err');
            } finally {
              if (btn.isConnected) btn.disabled = false;
            }
          };
        });
      } catch (err) {
        if (box.isConnected) box.innerHTML = '<div class="set-note" style="margin:0 0 8px">读取项目记忆失败：' + esc(err?.message || err) + '</div>';
      }
    };
    document.getElementById('ai-std-mem-add')?.addEventListener('click', async (event) => {
      const root = (window.App && App.root) || '';
      if (!stdApi?.memory?.add) { MI.toast('当前环境暂不支持本地长期记忆', 'err'); return; }
      if (!root) { MI.toast('请先打开项目工作区', 'err'); return; }
      const titleEl = document.getElementById('ai-std-mem-title');
      const contentEl = document.getElementById('ai-std-mem-content');
      const title = titleEl.value.trim();
      const content = contentEl.value.trim();
      if (!title && !content) { MI.toast('请填写记忆标题或内容', 'err'); return; }
      const btn = event.currentTarget;
      btn.disabled = true;
      try {
        const res = await stdApi.memory.add(root, { title, content });
        if (res?.ok === false) throw Error(res.error || '保存记忆失败');
        titleEl.value = '';
        contentEl.value = '';
        await renderMemoryList();
      } catch (err) {
        MI.toast('添加记忆失败：' + (err?.message || err), 'err');
      } finally {
        if (btn.isConnected) btn.disabled = false;
      }
    });
    void renderMcpList();
    void renderSkillsList();
    void renderMemoryList();

    document.getElementById('ai-cfg-save').onclick = async (event) => {
      const button = event.currentTarget; if (button.disabled) return; button.disabled = true;
      const saveState = document.getElementById('ai-cfg-save-state');
      try {
        const rawRounds = parseInt(maxRoundsInput?.value || '30', 10);
        const maxRounds = Number.isFinite(rawRounds) ? Math.max(5, Math.min(100, rawRounds)) : 30;
        const rawWin = parseInt(ctxWindowInput?.value || '', 10);
        const customContextWindow = Number.isFinite(rawWin) && rawWin >= 4096 ? rawWin : '';
        await AiPanel.setConfig({
          engine: engineSel.value,
          antigravityPath: document.getElementById('ai-cfg-antigravity').value.trim(),
          antigravityProxy: document.getElementById('ai-cfg-antigravity-proxy').value.trim(),
          antigravityProjectMcpEnabled: document.getElementById('ai-cfg-antigravity-project-mcp').checked,
          dshPath: document.getElementById('ai-cfg-dsh').value.trim(),
          codexPath: document.getElementById('ai-cfg-codex').value.trim(),
          codexDesktopPath: document.getElementById('ai-cfg-codex-desktop').value.trim(),
          provider: provSel.value,
          protocol: protocolSel?.value || 'auto',
          baseUrl: urlInput.value.trim(),
          apiKey: document.getElementById('ai-cfg-key').value.trim(),
          model: modelInput.value.trim(),
          maxRounds,
          customContextWindow,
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
      if (meta) meta.textContent = items.length ? `${items.length} 条已记住` : '精细规则';
      box.innerHTML = '<label class="m-label" style="margin-top:10px">已记住的授权（本项目）</label>' +
        (items.length
          ? items.map((it) => '<div class="set-perm-item"><span>' + esc(it.t) + '</span><button type="button" class="tb-btn set-ghost-btn set-danger-btn set-btn-sm" data-perm="' + esc(it.k) + '">清除</button></div>').join('')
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

  // ---------- 快捷键列表（装进分组卡片） ----------
  function renderList() {
    const list = document.getElementById('set-list');
    if (!list) return;
    list.innerHTML = '';
    const q = (activeBox?.dataset.category === 'markdown' ? markdownFilter : keysFilter).trim().toLowerCase();
    const card = document.createElement('div');
    card.className = 'set-card set-keys-card';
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
      card.appendChild(row);
    }
    if (card.children.length) list.appendChild(card);
    else list.innerHTML = '<div class="set-empty"><strong>没有匹配的快捷键</strong><span>试试动作名称，或缩短搜索词。</span></div>';
  }

  // ---------- 本地设置视图 ----------
  function renderStorage() {
    clearKeysFilter();
    document.getElementById('set-title').textContent = '本地设置';
    setSub('存储健康检测、磁盘镜像兜底与 JSON 迁移');
    setHint('');
    document.getElementById('set-reset-all').classList.add('hidden');
    const list = document.getElementById('set-list');
    const S = window.SettingsStore;
    if (!S) {
      list.innerHTML = '<div class="set-group"><div class="set-card"><div class="set-card-pad"><div class="set-inline-status"><span class="set-dot err"></span><span class="warn">容错层未加载（settings-store.js）</span></div></div></div></div>';
      return;
    }
    const snap = S.snapshot();
    const n = Object.keys(snap).length;
    const heal = S.healResult || {};
    const h = S.health;

    const healText = heal.reason === 'restored'
      ? `本次启动从镜像恢复了 ${heal.healed} 项`
      : heal.reason === 'intact' ? `镜像完整（${heal.total || 0} 项）`
        : heal.reason === 'no-mirror' ? '尚未生成镜像'
          : esc(heal.reason || '未知');

    let statusTitle = '检测中…', statusDot = 'warn', statusExtra = '';
    if (h) {
      if (h.writable) {
        statusDot = '';
        statusTitle = `本地存储可写 · ${healText}`;
      } else {
        statusDot = 'err';
        statusTitle = `本地存储不可写：${esc(h.error || '目录不可写')}`;
        statusExtra = `<div class="set-note" style="margin-top:4px">${h.mirrorOk === true
          ? '兜底镜像目录可写。请用「立刻写入镜像」确认保存成功，或先导出设置。'
          : '兜底镜像也不可写；改动可能在重启后丢失，请立即导出设置。'}</div>`;
      }
    }

    list.innerHTML = `
      <div class="set-group">
        <div class="set-card">
          <div class="set-item">
            <div class="set-item-copy">
              <div class="set-toggle-title set-inline-status"><span class="set-dot ${statusDot}"></span><span>${statusTitle}</span></div>
              <div class="set-toggle-note">${h && h.userData ? esc(h.userData) : ''}${h && h.mirror ? ' · 镜像：' + esc(h.mirror) : ''}</div>
              ${statusExtra}
            </div>
            <span class="set-mono-plain">共 ${n} 项</span>
          </div>
          <div class="set-item">
            <div class="set-item-copy">
              <div class="set-toggle-title">导出 / 导入 JSON</div>
              <div class="set-toggle-note">备份或换机迁移全部 ${n} 项设置，导入不会改动工程文件。</div>
            </div>
            <div class="set-item-ctrl">
              <button type="button" class="tb-btn primary" id="st-export">${icon('M8 10V2m-3 3 3-3 3 3M3 9v5h10V9')} 导出设置…</button>
              <button type="button" class="tb-btn" id="st-import">${icon('M8 2v8m-3-3 3 3 3-3M3 10v4h10v-4')} 导入设置…</button>
            </div>
          </div>
          <div class="set-item">
            <div class="set-item-copy">
              <div class="set-toggle-title">磁盘镜像</div>
              <div class="set-toggle-note">存储不可写时自动用镜像兜底，也可手动刷新或恢复。</div>
            </div>
            <div class="set-item-ctrl">
              <button type="button" class="tb-btn" id="st-mirror-now">${icon('M3 2h8l2 2v10H3zM5 2v4h5V2M5 14v-4h6v4')} 立刻写入镜像</button>
              <button type="button" class="tb-btn" id="st-heal">${icon('M3 6a5 5 0 1 1 0 5M3 2v4h4')} 从镜像恢复</button>
            </div>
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
