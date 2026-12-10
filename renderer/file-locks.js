// file-locks.js —— 文件占用检测弹窗（方案 A：Spotlight 极简清单 + 原地二次确认结束进程）
const FileLocks = (() => {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const IC = {
    close: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6"/></svg>',
    file: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 2.2h4.4l3.2 3.2v8.4H4.2z"/><path d="M8.6 2.2v3.2h3.2"/></svg>',
    folder: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 5V3.5h4l1.5 1.5H14v7.5H2z"/></svg>',
    refresh: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.3-3.3M13 2.8v2.7h-2.7"/></svg>',
    locate: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M7 4H6L4.5 2.5H2v11h12V9M8 8l5.5-5.5M9.5 2.5h4v4"/></svg>',
    copy: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.4"/><path d="M3.5 10.5h-.5a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v.5"/></svg>',
    check: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.5l3.1 3.1 6.5-6.8"/></svg>',
    stop: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.6"/><path d="M5.6 5.6l4.8 4.8"/></svg>',
  };

  let box = null;
  let seq = 0;
  let state = null;

  function isBusyError(result) {
    if (!result) return false;
    const code = String(result.errorCode || result.code || '').toUpperCase();
    const win32 = Number(result.win32Code || 0);
    const msg = String(result.error || result.message || '');
    if (['EBUSY', 'EPERM', 'REMOVE_PENDING', 'LOCKED'].includes(code)) return true;
    if (win32 === 32 || win32 === 33) return true;
    if ((code === 'EACCES' || win32 === 5) && !/只读/.test(msg)) return true;
    return /EBUSY|被占用|占用句柄|正被.*占用|无法访问.*另一进程|being used by another process|(?:Win32\s*|[（(])(?:5|32|33)(?:[）)])/i.test(msg);
  }

  function defaultTargetPath() {
    const sel = window.Tree?.getSelection?.();
    if (Array.isArray(sel) && sel.length && !/^remote:\/\//i.test(sel[0])) return sel[0];
    const tabPath = window.Viewer?.activeTab?.path;
    if (tabPath && !/^remote:\/\//i.test(tabPath)) return tabPath;
    if (window.App?.root && !/^remote:\/\//i.test(window.App.root)) return window.App.root;
    return '';
  }

  function close() {
    if (!box) return;
    const target = box;
    box = null;
    state = null;
    seq++;
    if (window.Modal && Modal.stack[Modal.stack.length - 1] === target) Modal.hide();
    else target.remove();
  }

  function buildSummaryText() {
    if (!state || !state.result || !state.result.ok) return state?.path || '';
    const r = state.result;
    const procs = r.processes || [];
    const wins = r.explorerWindows || [];
    const locked = r.lockedPaths || [];
    const lines = [`目标路径：${r.targetPath}`];
    if (!procs.length && !wins.length && !locked.length) {
      lines.push('占用状态：当前未被用户态进程占用');
      return lines.join('\n');
    }
    if (wins.length) {
      lines.push(`资源管理器打开的文件夹窗口（${wins.length}）：`);
      for (const w of wins) {
        lines.push(`- ${w.name} — ${w.path}`);
      }
    }
    if (procs.length) {
      lines.push(`占用进程（${procs.length}）：`);
      for (const p of procs) {
        const tag = p.role === 'self' ? ' [本窗口]' : p.role === 'system' ? ' [系统保护]' : '';
        lines.push(`- ${p.appName} (${p.exeName} · PID ${p.pid})${tag}${p.exePath ? ' — ' + p.exePath : ''}`);
        if (r.kind === 'dir' && p.files?.length) {
          lines.push('  路径：' + p.files.join(', '));
        }
      }
    }
    if (!procs.length && !wins.length && locked.length) {
      lines.push(`检测到未识别进程的句柄占用（${locked.length} 处）：`);
      for (const item of locked) lines.push(`- ${item.path} (Win32 ${item.win32Code})`);
    }
    return lines.join('\n');
  }

  function renderBody() {
    if (!box || !state) return;
    const pathIc = box.querySelector('#fl-path-ic');
    const refreshBtn = box.querySelector('#fl-refresh');
    const summaryEl = box.querySelector('#fl-summary');
    const listEl = box.querySelector('#fl-list');
    const tipEl = box.querySelector('#fl-tip');
    const copyBtn = box.querySelector('#fl-copy');

    const res = state.result;
    const kind = res?.kind || 'file';
    if (pathIc) pathIc.innerHTML = kind === 'dir' ? IC.folder : IC.file;
    if (refreshBtn) {
      refreshBtn.disabled = state.loading;
      const svg = refreshBtn.querySelector('svg');
      if (svg) svg.classList.toggle('fl-spin', state.loading);
    }

    if (state.loading) {
      summaryEl.innerHTML = '<span class="fl-dot fl-dot-busy"></span><span>正在检测占用进程…</span><span class="fl-ms">Restart Manager</span>';
      listEl.innerHTML = '<div class="fl-empty"><div class="fl-empty-title">正在扫描文件句柄…</div><div class="fl-empty-sub">文件夹包含大量文件时将按批次快速筛查</div></div>';
      tipEl.textContent = '检测中，请稍候';
      copyBtn.disabled = true;
      return;
    }

    if (!res) {
      summaryEl.innerHTML = '<span class="fl-dot fl-dot-idle"></span><span>输入或拖入本地文件 / 文件夹路径后按回车检测</span><span class="fl-ms">Restart Manager</span>';
      listEl.innerHTML = '<div class="fl-empty"><div class="fl-empty-title">准备就绪</div><div class="fl-empty-sub">支持直接粘贴 Windows 路径（含引号会自动清理）或将文件拖到输入框中</div></div>';
      tipEl.textContent = '按 Enter 开始检测';
      copyBtn.disabled = true;
      return;
    }

    if (!res.ok) {
      summaryEl.innerHTML = `<span class="fl-dot fl-dot-err"></span><span>检测未完成</span><span class="fl-ms">${esc(res.errorCode || '')}</span>`;
      listEl.innerHTML = `<div class="fl-empty"><div class="fl-empty-title">${esc(res.error || '无法检测占用')}</div><div class="fl-empty-sub">请确认路径存在且为本机磁盘路径后重试</div></div>`;
      tipEl.textContent = '可修改上方路径后重新检测';
      copyBtn.disabled = true;
      return;
    }

    const procs = res.processes || [];
    const wins = res.explorerWindows || [];
    const locked = res.lockedPaths || [];
    const count = procs.length;
    const totalBlockers = count + wins.length;
    const hasUnidentifiedLock = totalBlockers === 0 && locked.length > 0;
    copyBtn.disabled = false;
    const extraMeta = res.kind === 'dir'
      ? ` · 已扫 ${res.scannedFiles} 个文件${res.truncated ? '（已达上限）' : ''}`
      : '';
    const engineName = res.kind === 'dir' ? 'Restart Manager + 句柄扫描' : 'Restart Manager';
    let summaryText;
    if (totalBlockers > 0) {
      const parts = [];
      if (wins.length) parts.push(`<strong>${wins.length} 个文件夹窗口</strong>`);
      if (count) parts.push(`<strong>${count} 个进程</strong>`);
      summaryText = `发现 ${parts.join('、')} 正在占用`;
    } else if (hasUnidentifiedLock) {
      summaryText = `检测到 <strong>${locked.length} 处句柄占用</strong>（持有进程权限受限）`;
    } else {
      summaryText = '<strong>未发现占用</strong>，文件已释放';
    }
    summaryEl.innerHTML = `
      <span class="fl-dot ${totalBlockers || hasUnidentifiedLock ? 'fl-dot-warn' : 'fl-dot-ok'}"></span>
      <span>${summaryText}</span>
      <span class="fl-ms">${engineName} · ${res.durationMs || 0}ms${extraMeta}</span>`;
    tipEl.textContent = totalBlockers
      ? (wins.length && !count ? '关闭对应的资源管理器窗口后会自动重检确认释放' : '处理占用项后会自动重检确认释放')
      : (hasUnidentifiedLock ? '可先关闭可能打开此目录的管理员终端或杀软/加密软件后重检' : '可直接返回原操作重试');

    if (!totalBlockers) {
      if (hasUnidentifiedLock) {
        const itemsHtml = locked.slice(0, 12).map((item) => `<div>${esc(item.relPath || item.path)}</div>`).join('');
        const moreHtml = locked.length > 12 ? `<div>… 其余 ${locked.length - 12} 处</div>` : '';
        listEl.innerHTML = `
          <div class="fl-empty">
            <div class="fl-empty-ic is-warn">${IC.stop}</div>
            <div class="fl-empty-title">以下目录/文件仍被高权限或系统进程持有句柄</div>
            <div class="fl-empty-sub">当前用户权限无法枚举该进程 PID（常见原因：管理员终端工作目录、杀软 / 加密驱动内核句柄或系统索引服务）。</div>
            <div class="fl-subfiles fl-locked-list">${itemsHtml}${moreHtml}</div>
          </div>`;
        return;
      }
      listEl.innerHTML = `
        <div class="fl-empty">
          <div class="fl-empty-ic">${IC.check}</div>
          <div class="fl-empty-title">当前未被用户态进程占用</div>
          <div class="fl-empty-sub">文件可正常读写、重命名或删除。若系统仍报占用，可能是杀软 / 加密驱动等高权限服务持有内核句柄。</div>
        </div>`;
      return;
    }

    listEl.replaceChildren();
    for (const w of wins) {
      const row = document.createElement('div');
      row.className = 'fl-row';
      row.dataset.explorerHwnd = String(w.hwnd);
      const winKey = `${w.hwnd}|${w.url}`;
      const top = document.createElement('div');
      top.className = 'fl-row-top';
      top.innerHTML = `
        <span class="fl-dot fl-dot-warn"></span>
        <span class="fl-app" title="Windows 资源管理器">Windows 资源管理器</span>
        <span class="fl-exe" title="${esc(w.path)}">explorer.exe · ${esc(w.name)}</span>
        <span class="fl-tag fl-tag-exp">文件夹窗口</span>`;
      const acts = document.createElement('div');
      acts.className = 'fl-row-acts';
      if (state.closingWindow === winKey) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'fl-btn fl-btn-ghost';
        b.disabled = true;
        b.textContent = '关闭中…';
        acts.appendChild(b);
      } else {
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'fl-btn fl-btn-danger';
        closeBtn.dataset.action = 'close-explorer';
        closeBtn.title = '仅关闭这个打开了该目录的文件夹窗口（不影响桌面和其他窗口）';
        closeBtn.innerHTML = IC.close + '<span>关闭窗口</span>';
        closeBtn.onclick = () => executeCloseExplorer(w);
        acts.appendChild(closeBtn);
      }
      top.appendChild(acts);
      row.appendChild(top);
      const sub = document.createElement('div');
      sub.className = 'fl-row-sub';
      const pathSpan = document.createElement('span');
      pathSpan.className = 'fl-proc-path';
      pathSpan.textContent = '正打开目录：' + (w.relPath && w.relPath !== w.path ? w.relPath + '（' + w.path + '）' : w.path);
      pathSpan.title = w.path;
      sub.appendChild(pathSpan);
      row.appendChild(sub);
      listEl.appendChild(row);
    }
    for (const p of procs) {
      const row = document.createElement('div');
      row.className = 'fl-row';
      row.dataset.pid = String(p.pid);

      const top = document.createElement('div');
      top.className = 'fl-row-top';
      const dotCls = p.role === 'self' ? 'fl-dot-self' : p.role === 'system' ? 'fl-dot-sys' : 'fl-dot-warn';
      const tagHtml = p.role === 'self'
        ? '<span class="fl-tag fl-tag-self">本窗口</span>'
        : p.role === 'system'
          ? '<span class="fl-tag fl-tag-sys">系统保护</span>'
          : '';
      top.innerHTML = `
        <span class="fl-dot ${dotCls}"></span>
        <span class="fl-app" title="${esc(p.appName)}">${esc(p.appName)}</span>
        <span class="fl-exe" title="${esc(p.exeName)} · PID ${p.pid}">${esc(p.exeName)} · PID ${p.pid}</span>
        ${tagHtml}`;

      const acts = document.createElement('div');
      acts.className = 'fl-row-acts';

      if (p.exePath && window.myIDE?.shell?.showInFolder) {
        const locBtn = document.createElement('button');
        locBtn.type = 'button';
        locBtn.className = 'fl-ic-btn';
        locBtn.title = '在资源管理器中定位程序：' + p.exePath;
        locBtn.setAttribute('aria-label', '定位进程可执行文件');
        locBtn.innerHTML = IC.locate;
        locBtn.onclick = () => window.myIDE.shell.showInFolder(p.exePath);
        acts.appendChild(locBtn);
      }

      if (p.role === 'self') {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'fl-btn fl-btn-ghost';
        b.disabled = true;
        b.title = '当前 KiraKira 自身持有，请先关闭对应标签页';
        b.textContent = '需关标签';
        acts.appendChild(b);
      } else if (!p.killable) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'fl-btn fl-btn-ghost';
        b.disabled = true;
        b.title = '系统关键进程或服务受保护，禁止直接结束';
        b.textContent = '受保护';
        acts.appendChild(b);
      } else if (state.killingPid === p.pid) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'fl-btn fl-btn-ghost';
        b.disabled = true;
        b.textContent = '结束中…';
        acts.appendChild(b);
      } else if (state.confirmPid === p.pid) {
        const okBtn = document.createElement('button');
        okBtn.type = 'button';
        okBtn.className = 'fl-btn fl-btn-danger-solid';
        okBtn.dataset.action = 'confirm-kill';
        okBtn.textContent = '确认结束';
        okBtn.onclick = () => executeKill(p.pid);
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'fl-btn fl-btn-ghost';
        cancelBtn.dataset.action = 'cancel-kill';
        cancelBtn.textContent = '取消';
        cancelBtn.onclick = () => { state.confirmPid = null; renderBody(); };
        acts.append(okBtn, cancelBtn);
      } else {
        const killBtn = document.createElement('button');
        killBtn.type = 'button';
        killBtn.className = 'fl-btn fl-btn-danger';
        killBtn.dataset.action = 'ask-kill';
        killBtn.title = '结束该进程以释放文件句柄';
        killBtn.innerHTML = IC.stop + '<span>结束</span>';
        killBtn.onclick = () => { state.confirmPid = p.pid; renderBody(); };
        acts.appendChild(killBtn);
      }
      top.appendChild(acts);
      row.appendChild(top);

      const sub = document.createElement('div');
      sub.className = 'fl-row-sub';
      const pathSpan = document.createElement('span');
      pathSpan.className = 'fl-proc-path';
      pathSpan.textContent = p.exePath || (p.serviceName ? '系统服务：' + p.serviceName : '路径受权限限制未返回');
      pathSpan.title = pathSpan.textContent;
      sub.appendChild(pathSpan);

      const showSubFiles = res.kind === 'dir' && Array.isArray(p.files) && p.files.length > 0;
      if (showSubFiles) {
        const isOpen = state.expandedPids.has(p.pid);
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'fl-files-toggle';
        toggle.textContent = `占用 ${p.files.length} 个文件 ${isOpen ? '▴' : '▾'}`;
        toggle.onclick = () => {
          if (state.expandedPids.has(p.pid)) state.expandedPids.delete(p.pid);
          else state.expandedPids.add(p.pid);
          renderBody();
        };
        sub.appendChild(toggle);
      }
      row.appendChild(sub);

      if (showSubFiles && state.expandedPids.has(p.pid)) {
        const filesBox = document.createElement('div');
        filesBox.className = 'fl-subfiles';
        for (const f of p.files.slice(0, 50)) {
          const line = document.createElement('div');
          line.textContent = f;
          filesBox.appendChild(line);
        }
        if (p.files.length > 50) {
          const more = document.createElement('div');
          more.textContent = `… 其余 ${p.files.length - 50} 个文件`;
          filesBox.appendChild(more);
        }
        row.appendChild(filesBox);
      }

      listEl.appendChild(row);
    }
  }

  async function runCheck(targetPath) {
    if (!box || !state) return;
    const raw = String(targetPath != null ? targetPath : box.querySelector('#fl-input')?.value || '').trim();
    state.path = raw;
    state.confirmPid = null;
    if (!raw) {
      state.loading = false;
      state.result = null;
      renderBody();
      return;
    }
    const mySeq = ++seq;
    state.loading = true;
    renderBody();
    let result;
    try {
      if (!window.myIDE?.fs?.checkLocks) {
        result = { ok: false, errorCode: 'UNAVAILABLE', error: '当前运行环境不支持文件占用检测' };
      } else {
        result = await window.myIDE.fs.checkLocks(raw);
      }
    } catch (e) {
      result = { ok: false, errorCode: 'IPC_ERROR', error: String(e?.message || e) };
    }
    if (mySeq !== seq || !box || !state) return;
    state.loading = false;
    state.result = result;
    if (result?.ok && result.targetPath) {
      state.path = result.targetPath;
      const input = box.querySelector('#fl-input');
      if (input && document.activeElement !== input) input.value = result.targetPath;
      if (result.kind === 'dir' && result.processes?.length === 1) {
        state.expandedPids.add(result.processes[0].pid);
      }
    }
    renderBody();
  }

  async function executeCloseExplorer(win) {
    if (!box || !state || state.closingWindow) return;
    const winKey = `${win.hwnd}|${win.url}`;
    state.closingWindow = winKey;
    renderBody();
    let res;
    try {
      res = await window.myIDE?.fs?.closeExplorerWindow?.(win.hwnd, win.url);
    } catch (e) {
      res = { ok: false, error: String(e?.message || e) };
    }
    if (!box || !state) return;
    state.closingWindow = null;
    if (!res?.ok) {
      MI.toast(res?.error || '未能关闭该资源管理器窗口', 'err');
      renderBody();
      return;
    }
    await runCheck(state.path);
  }

  async function executeKill(pid) {
    if (!box || !state || state.killingPid) return;
    state.killingPid = pid;
    state.confirmPid = null;
    renderBody();
    let res;
    try {
      res = await window.myIDE?.fs?.killLockProcess?.(pid, state.path);
    } catch (e) {
      res = { ok: false, error: String(e?.message || e) };
    }
    if (!box || !state) return;
    state.killingPid = null;
    if (!res?.ok) {
      MI.toast(res?.error || '未能结束该进程', 'err');
      renderBody();
      return;
    }
    await runCheck(state.path);
  }

  function open(initialPath) {
    close();
    const target = String(initialPath != null ? initialPath : defaultTargetPath()).trim();
    state = {
      path: target,
      loading: false,
      result: null,
      confirmPid: null,
      killingPid: null,
      closingWindow: null,
      expandedPids: new Set(),
    };
    box = document.createElement('div');
    box.className = 'modal-panel fl-box';
    box.id = 'file-locks-modal';
    box.dataset.selfEsc = '1';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', '文件占用检测');
    box.innerHTML = `
      <div class="fl-head">
        <h3>文件占用检测</h3>
        <button type="button" class="fl-ic-btn fl-x" id="fl-x" aria-label="关闭" title="关闭（Esc）">${IC.close}</button>
      </div>
      <div class="fl-path-bar" id="fl-path-bar">
        <span class="fl-path-ic" id="fl-path-ic">${IC.file}</span>
        <input type="text" id="fl-input" spellcheck="false" placeholder="输入、粘贴或拖入本地文件 / 文件夹路径…" value="${esc(target)}" aria-label="检测路径">
        <button type="button" class="fl-btn fl-btn-ghost" id="fl-refresh" title="重新检测（Enter）">${IC.refresh}<span>重检</span></button>
      </div>
      <div class="fl-summary" id="fl-summary"></div>
      <div class="fl-list" id="fl-list"></div>
      <div class="fl-foot">
        <span class="fl-tip" id="fl-tip"></span>
        <button type="button" class="fl-btn fl-btn-ghost" id="fl-copy" disabled>${IC.copy}<span>复制摘要</span></button>
        <button type="button" class="fl-btn" id="fl-close">关闭</button>
      </div>`;
    Modal.show(box);

    const input = box.querySelector('#fl-input');
    const pathBar = box.querySelector('#fl-path-bar');
    const refreshBtn = box.querySelector('#fl-refresh');
    const copyBtn = box.querySelector('#fl-copy');

    box.querySelector('#fl-x').onclick = close;
    box.querySelector('#fl-close').onclick = close;
    refreshBtn.onclick = () => runCheck(input.value);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); runCheck(input.value); }
    });
    // 支持把资源管理器里的文件直接拖到路径框检测
    pathBar.addEventListener('dragover', (e) => { e.preventDefault(); pathBar.classList.add('is-drop'); });
    pathBar.addEventListener('dragleave', () => pathBar.classList.remove('is-drop'));
    pathBar.addEventListener('drop', (e) => {
      e.preventDefault();
      pathBar.classList.remove('is-drop');
      const file = e.dataTransfer?.files?.[0];
      const dropped = file && window.myIDE?.fs?.pathOfDroppedFile ? window.myIDE.fs.pathOfDroppedFile(file) : (file?.path || '');
      if (dropped) {
        input.value = dropped;
        runCheck(dropped);
      }
    });

    copyBtn.onclick = async () => {
      const text = buildSummaryText();
      if (!text) return;
      try { await MI.copyText(text); } catch { return; }
      copyBtn.classList.add('is-ok');
      copyBtn.innerHTML = IC.check + '<span>已复制</span>';
      setTimeout(() => {
        if (!copyBtn.isConnected) return;
        copyBtn.classList.remove('is-ok');
        copyBtn.innerHTML = IC.copy + '<span>复制摘要</span>';
      }, 1200);
    };

    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (state?.confirmPid != null) { state.confirmPid = null; renderBody(); return; }
        close();
      }
    });

    renderBody();
    if (target) runCheck(target);
    else input.focus();
  }

  // 注册到命令面板（Ctrl+Shift+P → 输入「占用 / lock」即可排查任意本机路径）
  if (window.Shortcuts && typeof Shortcuts.register === 'function') {
    Shortcuts.register('check-file-locks', {
      desc: '检测文件占用',
      label: '检测文件占用',
      category: '文件',
      palette: true,
      aliases: ['占用', '锁定', '句柄', 'lock', 'who locks', '进程'],
      keys: [],
      run: () => open(),
    });
  }

  return { open, close, isBusyError };
})();
window.FileLocks = FileLocks;
