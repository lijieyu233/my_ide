// app.js —— 应用入口：工具栏、工具窗口（PyCharm 式）、弹窗（Modal）、状态管理
const App = (() => {
  let root = null;
  let devRoot = null;
  let spaceMode = 'dev'; // 'dev' | 'study' | 'bookshelf'
  let studyRoot = '';
  let studyInitialized = false;
  let lastDevSnapshot = { root: null, activeTool: 'project', sideTool: 'project', sideCollapsed: false };
  const DEV_SPACE_TOOLS = new Set(['project', 'git', 'outline', 'sessions', 'launch', 'db', 'remote', 'log']);
  // 书架空间内允许打开「大纲/目录」（书籍章节与书签），其余开发工具自动切回开发空间
  const BOOKSHELF_DEV_TOOLS = new Set(['project', 'git', 'sessions', 'launch', 'db', 'remote', 'log']);
  let syncActionButtonsRef = null;

  // ---------- Modal（面板栈：支持设置页内再弹 confirm/prompt） ----------
  function resetCtxMenu(extraClass = '') {
    const menu = document.getElementById('ctx-menu');
    if (!menu) return null;
    // 清空重建菜单期间保持 hidden，避免 MutationObserver 在定位前按旧坐标/0高度抢跑 syncOverlay
    menu.className = extraClass ? extraClass + ' hidden' : 'hidden';
    menu.replaceChildren();
    delete menu.dataset.toolOwner;
    menu.removeAttribute('role');
    menu.removeAttribute('aria-label');
    return menu;
  }
  const mask = document.getElementById('modal-mask');
  const Modal = {
    stack: [],
    show(box) {
      box.modalOrigin=document.activeElement;
      mask.classList.remove('hidden');
      box.classList.add('modal-panel');
      mask.appendChild(box);
      Modal.stack.push(box);
      window.BrowserPanel?.syncOverlay?.();
    },
    hide() {
      const top = Modal.stack.pop();
      if (top) top.remove();
      if (!Modal.stack.length) mask.classList.add('hidden');
      // 拥有键盘/焦点资源的面板也可能被外部关闭；由面板释放，避免遗留监听。
      top?.onModalHide?.();
      window.BrowserPanel?.syncOverlay?.();
    },
    confirm(title, text, opts = {}) {
      return new Promise((resolve) => {
        const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const IC = {
          close: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
          trash: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.8 4.4h10.4M6 4.4V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.4M4.4 4.4l.7 8.4a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.7-8.4"/></svg>',
          warn: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.4 1.8 13.2h12.4z"/><path d="M8 6.4v3.4"/><circle cx="8" cy="11.6" r=".6" fill="currentColor" stroke="none"/></svg>',
          info: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.6"/><path d="M8 7.3v3.5"/><circle cx="8" cy="5.1" r=".6" fill="currentColor" stroke="none"/></svg>',
          file: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.4h5.2L12.6 5.8v7.8H4z"/><path d="M9.2 2.4v3.4h3.4"/></svg>',
          folder: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.4 4.2h4l1.3 1.4h5.9v6.6a1 1 0 0 1-1 1h-9.2a1 1 0 0 1-1-1z"/></svg>',
          undo: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 7.5a4.2 4.2 0 1 1 1.2 3"/><path d="M4 4.2v3.3h3.3"/></svg>',
        };
        const titleStr = String(title ?? '');
        const o = (opts && typeof opts === 'object') ? opts : {};
        const inferredTone = /删除|清空|回滚|丢弃|移除|强推|放弃|销毁|重置|清除|终止/.test(titleStr)
          ? 'danger'
          : (/覆盖|回收站|未保存|冲突|预算/.test(titleStr) ? 'warn' : 'info');
        const tone = o.tone || inferredTone;
        const iconKey = o.icon || (/删除|回收站|清空|清理|移除/.test(titleStr) ? 'trash' : (tone === 'warn' || tone === 'danger' ? 'warn' : 'info'));
        const isDanger = o.danger != null ? !!o.danger : tone === 'danger';
        const okText = o.okText || '确定';
        const cancelText = o.cancelText || '取消';
        const parts = [];
        if (Array.isArray(o.targets) && o.targets.length) {
          const shown = o.targets.slice(0, 5);
          const extra = Math.max(0, Number.isFinite(o.moreCount) ? o.moreCount : (o.targets.length - shown.length));
          const rows = shown.map((t) => {
            const item = typeof t === 'string' ? { name: t, title: t, isDir: /\/$/.test(t) } : (t || {});
            const nm = String(item.name ?? '');
            const tip = String(item.title ?? nm);
            const ic = item.isDir ? IC.folder : IC.file;
            return `<div class="nm-target-row">${ic}<span class="nm-target-name" title="${esc(tip)}">${esc(nm)}</span></div>`;
          }).join('');
          const moreHtml = extra > 0 ? `<div class="nm-target-more">及另外 ${extra} 项</div>` : '';
          parts.push(`<div class="nm-targets">${rows}${moreHtml}</div>`);
        }
        if (text != null && text !== '') {
          parts.push(`<div class="nm-text">${text}</div>`);
        }
        if (o.warn) {
          parts.push(`<div class="nm-warn-banner">${IC.warn}<span>${esc(o.warn)}</span></div>`);
        }
        if (o.hint) {
          const hintHtml = esc(o.hint).replace(/Ctrl\+Z/g, '<kbd>Ctrl+Z</kbd>');
          parts.push(`<div class="nm-hint">${IC.undo}<span>${hintHtml}</span></div>`);
        }
        const box = document.createElement('div');
        box.classList.add('modal-compact', 'modal-confirm');
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');
        box.innerHTML = `
          <div class="m-head nm-top">
            <span class="nm-icon ${esc(tone)}">${IC[iconKey] || IC.info}</span>
            <div class="nm-head-tx">
              <div class="nm-title">${titleStr}</div>
              ${o.subtitle ? `<div class="nm-sub">${esc(o.subtitle)}</div>` : ''}
            </div>
            <button type="button" class="x nm-close" id="cf-x" aria-label="关闭" title="关闭 (Esc)">${IC.close}</button>
          </div>
          ${parts.length ? `<div class="m-body nm-body">${parts.join('')}</div>` : ''}
          <div class="m-foot nm-foot">
            <button type="button" class="tb-btn m-cancel nm-btn ghost" id="cf-no">${esc(cancelText)}</button>
            <button type="button" class="tb-btn m-ok nm-btn ${isDanger ? 'danger m-danger' : 'primary'}" id="cf-yes">${esc(okText)}</button>
          </div>`;
        Modal.show(box);
        box.dataset.selfEsc = '1'; // 自管键盘 Esc（shortcuts.js 全局 Esc 会跳过此面板）
        // 幂等 done：按钮/键盘/点遮罩任一路径触发一次后，其余入口全部失效
        let settled = false;
        const onKey = (e) => {
          // 非栈顶（上面还盖着其他面板，如 prompt）不响应，避免错杀
          if (Modal.stack[Modal.stack.length - 1] !== box) return;
          // 焦点在输入框时不劫持 Enter（输入框自身的提交优先）
          const ae = document.activeElement;
          if (ae && /^(TEXTAREA|INPUT)$/.test(ae.tagName)) return;
          if (e.key === 'Enter') { e.preventDefault(); finish(true); }
          else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
        };
        const onMask = (e) => {
          // 点击弹窗内部（按钮/正文）冒泡到 mask 时不能消耗监听——
          // 旧版 { once: true } 被冒泡消耗后「点遮罩取消」永久失效（无法取消根因）
          if (e.target === mask) finish(false);
        };
        const finish = (v) => {
          if (settled) return;
          settled = true;
          document.removeEventListener('keydown', onKey);
          mask.removeEventListener('click', onMask);
          // 无论本面板是否还在栈顶（可能被外部流程动过栈），都确保自身被移除
          const i = Modal.stack.indexOf(box);
          if (i >= 0) Modal.stack.splice(i, 1);
          box.remove();
          if (!Modal.stack.length) mask.classList.add('hidden');
          if (box.modalOrigin?.isConnected && !box.modalOrigin.closest('.hidden,[hidden]')) box.modalOrigin.focus({ preventScroll: true });
          resolve(v);
        };
        document.addEventListener('keydown', onKey);
        mask.addEventListener('click', onMask);
        box.querySelector('#cf-yes').onclick = () => finish(true);
        box.querySelector('#cf-no').onclick = () => finish(false);
        box.querySelector('#cf-x').onclick = () => finish(false);
      });
    },
    prompt(title, label, value, { splitExtension = false, placeholder = '' } = {}) {
      return new Promise((resolve) => {
        const box = document.createElement('div');
        box.classList.add('modal-compact');
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');
        const name = String(value ?? '');
        const dot = name.lastIndexOf('.');
        const hasSuffix = splitExtension && dot > 0 && dot < name.length - 1;
        box.innerHTML = `
          <div class="m-head">${title} <button type="button" class="x" id="pf-x" aria-label="关闭"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>
          <div class="m-body${splitExtension ? ' m-file-name' : ''}">
            <div>
              <label for="pf-input" class="m-label">${splitExtension ? '文件名' : label}</label>
              <input id="pf-input" class="m-prompt-input" type="text">
            </div>
            ${splitExtension ? '<div><label for="pf-extension" class="m-label">后缀</label><input id="pf-extension" class="m-prompt-input" type="text"></div>' : ''}
          </div>
          <div class="m-foot">
            <button class="tb-btn m-cancel" id="pf-no">取消</button>
            <button class="tb-btn m-ok" id="pf-yes">确定</button>
          </div>`;
        Modal.show(box);
        const input = box.querySelector('#pf-input');
        const suffix = box.querySelector('#pf-extension');
        if (placeholder) input.placeholder = String(placeholder);
        input.value = hasSuffix ? name.slice(0, dot) : name;
        if (suffix) {
          suffix.value = hasSuffix ? name.slice(dot + 1) : '';
          suffix.addEventListener('focus', () => suffix.select());
          input.required = true;
        }
        const focusInput = () => {
          if (Modal.stack.at(-1) !== box) return;
          input.focus();
          input.select();
        };
        if (splitExtension) focusInput();
        else setTimeout(focusInput, 50);
        let settled = false;
        const done = (result) => {
          if (settled || Modal.stack.at(-1) !== box) return;
          settled = true;
          Modal.hide();
          resolve(result);
        };
        box.onModalHide = () => {
          if (!settled) { settled = true; resolve(null); }
          if (box.modalOrigin?.isConnected && !box.modalOrigin.closest('.hidden,[hidden]')) box.modalOrigin.focus({ preventScroll: true });
        };
        const submit = () => {
          if (!suffix) { done(input.value); return; }
          if (!input.reportValidity()) return;
          const extension = suffix.value.trim().replace(/^\./, '');
          done(input.value + (extension ? '.' + extension : ''));
        };
        box.querySelector('#pf-yes').onclick = submit;
        box.querySelector('#pf-no').onclick = () => done(null);
        box.querySelector('#pf-x').onclick = () => done(null);
        box.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 ||
              (event.target !== input && event.target !== suffix)) return;
          event.preventDefault();
          event.stopPropagation();
          submit();
        });
      });
    },
  };
  window.Modal = Modal;
  let modalCompositionTarget=null;
  document.addEventListener('compositionstart',event=>{modalCompositionTarget=event.target;},true);
  document.addEventListener('compositionend',()=>{modalCompositionTarget=null;},true);
  // 从输入框、下拉框和按钮出发都走同一个取消入口；捕获阶段消费一次，防止连带关闭下层。
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||event.isComposing||event.keyCode===229||event.defaultPrevented||event.target===modalCompositionTarget)return;
    const top=Modal.stack.at(-1);if(!top||document.querySelector('dialog[open]')||window.Shortcuts?.isCapturing())return;
    event.preventDefault();event.stopImmediatePropagation();if(event.repeat)return;
    const menu=document.getElementById('ctx-menu');
    if(menu&&!menu.classList.contains('hidden')){menu.classList.add('hidden');document.getElementById('ctx-submenu')?.classList.add('hidden');return;}
    // 点击既有取消/关闭按钮才能结算confirm、prompt等Promise，单纯移除DOM会留下悬挂操作。
    if(typeof top.onModalCancel==='function')top.onModalCancel();
    else{
      const cancel=top.querySelector('.m-cancel:not(:disabled), [data-cancel]:not(:disabled), .m-head .x, [id$="-cancel"]:not(:disabled), [aria-label="关闭"]:not(:disabled)');
      if(cancel)cancel.click();else Modal.hide();
    }
    if(!top.isConnected&&!top.onModalHide&&top.modalOrigin?.isConnected&&!top.modalOrigin.closest('.hidden,[hidden]'))top.modalOrigin.focus();
  },true);

  // ---------- 工具窗口（PyCharm 式：互斥单选 + AI 右侧独立停靠）----------
  // activeTool：project/outline/git/tasks/db/browser/log 七选一（null=全收起）
  // sideTool：browser/log 激活期间侧栏保留的面板（project/outline/git/tasks 四选一）
  // aiOpen：AI 右侧面板独立开关——不与左侧任何工具互斥（可边看项目树边对话）
  const ALL_TOOLS = ['project', 'sessions', 'outline', 'git', 'launch', 'db', 'remote', 'clipboard', 'browser', 'study', 'log', 'quick-launch', 'bookshelf'];
  const SIDE_TOOLS = ['project', 'sessions', 'outline', 'git', 'launch', 'study', 'bookshelf'];
  // 纯侧边栏工具（只弹出左侧 #sidebar，不占用主编辑区；在主区开着浏览器/剪贴板/Git 日志等时点击它们不会挤掉主区工具）
  const PURE_SIDE_TOOLS = ['project', 'sessions', 'outline', 'git', 'study'];
  // 只在主编辑区弹出、不占用左侧 #sidebar 的工具（与侧栏工具激活显示及切换均互不冲突）
  const MAIN_ONLY_TOOLS = ['clipboard', 'browser', 'log', 'quick-launch', 'bookshelf'];
  const DUAL_TOOLS = ['launch', 'db', 'remote'];
  const SIDE_PANELS = ['project', 'sessions', 'outline', 'git', 'launch', 'study', 'db', 'remote', 'bookshelf'];
  let activeTool = 'project';
  let sideTool = 'project';
  let sideCollapsed = false; // 侧栏面板是否收起（project/outline 再点收起时置位）
  let aiOpen = false;        // AI 右侧面板是否展开（全局记忆，不按项目）
  let browserAiOpen = false; // 浏览器空间 AI 右侧面板独立开关（默认收起，不污染全局 aiOpen）
  let browserReturn = null;
  let editorCollapsed = false;

  // 主区工具窗口的实际开/关（browser/log 各自管理内部状态与按钮高亮）
  function applyToolChange(prev, next, skipSame = false) {
    if (skipSame && prev === next) return;
    if(prev==='bookshelf')window.Bookshelf?.hide();
    if(next==='bookshelf')window.Bookshelf?.show();
    if (prev === 'quick-launch') window.QuickLaunch?.hide();
    if (next === 'quick-launch') window.QuickLaunch?.show();
    if (prev === 'browser' && window.BrowserPanel) BrowserPanel.hide();
    if (prev === 'log' && window.GitLog && GitLog.isOpen()) GitLog.hide();
    if (next === 'browser' && window.BrowserPanel) {
      if (spaceMode !== 'browser') BrowserPanel.setTabScope?.('dev');
      BrowserPanel.show();
    }
    if (next === 'log' && window.GitLog) GitLog.open();
  }

  function setToolState(next, { preserveSidebar = false } = {}) {
    const prev = activeTool;
    if (next === 'browser' && prev !== 'browser') {
      browserReturn = { tool: prev, sideTool, sideCollapsed };
      editorCollapsed = false;
    }
    activeTool = next;
    if (SIDE_TOOLS.includes(next)) sideTool = next;
    // 只在主编辑区弹出的工具（浏览器/书架/剪贴板/Git 日志/快速启动）不占用左侧主侧栏 #sidebar，不强行展开或重设侧栏折叠态
    if (!MAIN_ONLY_TOOLS.includes(next) && !preserveSidebar) sideCollapsed = false;
    if (prev !== next) applyToolChange(prev, next);
    renderToolStrip();
    saveToolState();
  }

  function isMainToolActuallyOpen(t) {
    if (t === 'browser') return !window.BrowserPanel || BrowserPanel.visible;
    if (t === 'log') return !window.GitLog || GitLog.isOpen();
    return true;
  }
  function isMainOnlyActive() {
    return MAIN_ONLY_TOOLS.includes(activeTool) && isMainToolActuallyOpen(activeTool);
  }
  function exitBrowserOverlayModes() {
    if (activeTool !== 'browser') return;
    if (window.BrowserPanel?.fullscreen || document.body.classList.contains('browser-fullscreen')) {
      window.BrowserPanel?.setFullscreen?.(false);
    }
    if (window.BrowserPanel?.immersive) {
      window.BrowserPanel.setImmersive(false);
    }
  }
  function syncBrowserReturnSidebar() {
    if (activeTool !== 'browser' || !browserReturn) return;
    browserReturn.sideTool = sideTool;
    browserReturn.sideCollapsed = sideCollapsed;
    browserReturn.tool = sideCollapsed ? null : sideTool;
  }

  function switchTool(name) {
    if (!ALL_TOOLS.includes(name)) return;
    if (name === 'bookshelf') {
      if (spaceMode !== 'bookshelf') { void enterBookshelfSpace(); return; }
      if (window.ReadingSpace?.isActive?.()) {
        window.ReadingSpace.showShelf();
        renderToolStrip();
        return;
      }
      if (document.body.classList.contains('sidebar-collapsed')) toggleSidebar(false);
      sideTool = 'bookshelf';
      sideCollapsed = false;
      if (activeTool !== 'bookshelf') {
        setToolState('bookshelf', { preserveSidebar: true });
      } else {
        renderToolStrip();
      }
      return;
    }
    if (name === 'outline' && spaceMode === 'bookshelf' && window.ReadingSpace?.isActive?.()) {
      window.ReadingSpace.showOutline();
      return;
    }
    if (name === 'study') {
      if (spaceMode !== 'study') { void enterStudySpace(); return; }
      const wasCollapsed = document.body.classList.contains('sidebar-collapsed');
      if (MAIN_ONLY_TOOLS.includes(activeTool) && !isMainToolActuallyOpen(activeTool)) activeTool = null;
      if (isMainOnlyActive()) {
        exitBrowserOverlayModes();
        if (wasCollapsed) toggleSidebar(false);
        if (!wasCollapsed && !sideCollapsed && sideTool === 'study') sideCollapsed = true;
        else { sideTool = 'study'; sideCollapsed = false; }
        syncBrowserReturnSidebar();
        renderToolStrip();
        return;
      }
      if (wasCollapsed) toggleSidebar(false);
      if (sideCollapsed || sideTool !== 'study' || activeTool !== 'study') setToolState('study');
      return;
    }
    if (spaceMode === 'study' && DEV_SPACE_TOOLS.has(name)) {
      void leaveStudySpace({ targetTool: name });
      return;
    }
    if (spaceMode === 'bookshelf' && BOOKSHELF_DEV_TOOLS.has(name)) {
      void leaveBookshelfSpace({ targetTool: name });
      return;
    }
    const mainOnly = MAIN_ONLY_TOOLS.includes(name);
    const pureSide = PURE_SIDE_TOOLS.includes(name);
    const wasCollapsed = document.body.classList.contains('sidebar-collapsed');
    // 若主区工具被模块直接 hide()，先清掉陈旧的 activeTool，避免状态脱节
    if (MAIN_ONLY_TOOLS.includes(activeTool) && !isMainToolActuallyOpen(activeTool)) activeTool = null;
    // 主编辑区开着仅占主区的工具（浏览器/剪贴板/Git 日志/书架/快速启动）时，
    // 点击纯侧边栏工具（项目/会话/大纲/搜索/提交/学习）只控制左侧边栏弹出/切换/收起，
    // 不挤掉主编辑区工具；等用户点击具体文件（backToEditor）时再把主编辑区切回编辑器。
    if (pureSide && isMainOnlyActive()) {
      exitBrowserOverlayModes();
      const collapsedNow = document.body.classList.contains('sidebar-collapsed');
      if (collapsedNow) toggleSidebar(false);
      if (!collapsedNow && !sideCollapsed && sideTool === name) {
        sideCollapsed = true;
      } else {
        sideTool = name;
        sideCollapsed = false;
      }
      syncBrowserReturnSidebar();
      renderToolStrip();
      saveToolState();
      if (name === 'outline' && !sideCollapsed) Outline.refresh(Viewer.activeTab);
      return;
    }
    // 主区已回到编辑器（activeTool === null）且侧栏正显示该纯侧栏工具时，再点一次直接收起侧栏
    if (pureSide && activeTool === null && !wasCollapsed && !sideCollapsed && sideTool === name) {
      sideCollapsed = true;
      renderToolStrip();
      saveToolState();
      return;
    }
    // 侧栏整体收起（⏴）时点击占用侧栏的工具项：先展开侧栏，本次点击只做展开不做收起切换；
    // 只占主编辑区的工具独立运行，不强占或强行展开左侧主侧栏。
    const mainActuallyOpen = isMainToolActuallyOpen(name);
    if (wasCollapsed && !mainOnly) toggleSidebar(false);
    if (activeTool === name && mainActuallyOpen && (!wasCollapsed || mainOnly)) { // 再点一次收起（PyCharm 行为）
      if (name === 'browser') { closeBrowser(); return; }
      if (SIDE_TOOLS.includes(name)) sideCollapsed = true;
      else sideCollapsed = false;
      activeTool = null;
      applyToolChange(name, null);
      renderToolStrip();
      saveToolState();
    } else {
      const wasSame = activeTool === name;
      setToolState(name);
      if (wasSame && !mainActuallyOpen) applyToolChange(null, name);
    }
  }
  function getSidePanelTool() {
    const sidebarTool = activeTool === 'browser' ? (browserReturn?.tool ?? sideTool) : activeTool;
    return ['db', 'remote'].includes(sidebarTool) ? sidebarTool : sideTool;
  }
  function isSidePanelVisible(name) {
    return !sideCollapsed && !document.body.classList.contains('sidebar-collapsed') && getSidePanelTool() === name;
  }
  function isSessionsSidebarActive() {
    return isSidePanelVisible('sessions');
  }
  // 非切换语义：快捷键始终「显示」该工具窗口（PyCharm Alt+N 习惯，不因已激活而收起）
  function showTool(name, { preserveSidebar = false, auto = false } = {}) {
    if (!ALL_TOOLS.includes(name)) return;
    if (name === 'bookshelf') {
      if (spaceMode !== 'bookshelf') { void enterBookshelfSpace(); return; }
      if (window.ReadingSpace?.isActive?.()) {
        window.ReadingSpace.showShelf();
        renderToolStrip();
        return;
      }
      if (document.body.classList.contains('sidebar-collapsed')) toggleSidebar(false);
      sideTool = 'bookshelf';
      sideCollapsed = false;
      if (activeTool !== 'bookshelf') {
        setToolState('bookshelf', { preserveSidebar: true });
      } else {
        renderToolStrip();
      }
      return;
    }
    if (name === 'outline' && spaceMode === 'bookshelf' && window.ReadingSpace?.isActive?.()) {
      window.ReadingSpace.showOutline();
      return;
    }
    if (name === 'study') {
      if (spaceMode !== 'study') { void enterStudySpace(); return; }
      if (MAIN_ONLY_TOOLS.includes(activeTool) && !isMainToolActuallyOpen(activeTool)) activeTool = null;
      if (isMainOnlyActive()) {
        exitBrowserOverlayModes();
        if (!preserveSidebar && document.body.classList.contains('sidebar-collapsed')) toggleSidebar(false);
        sideTool = 'study';
        if (!preserveSidebar) sideCollapsed = false;
        syncBrowserReturnSidebar();
        renderToolStrip();
        return;
      }
      if (!preserveSidebar && document.body.classList.contains('sidebar-collapsed')) toggleSidebar(false);
      if (activeTool !== 'study' || (!preserveSidebar && sideCollapsed)) setToolState('study', { preserveSidebar });
      return;
    }
    if (auto && spaceMode !== 'dev') return;
    if (spaceMode === 'study' && DEV_SPACE_TOOLS.has(name)) {
      void leaveStudySpace({ targetTool: name });
      return;
    }
    if (spaceMode === 'bookshelf' && BOOKSHELF_DEV_TOOLS.has(name)) {
      void leaveBookshelfSpace({ targetTool: name });
      return;
    }
    const keepSessions = auto && name !== 'sessions' && isSessionsSidebarActive();
    if (keepSessions && name !== 'browser') return;
    if (MAIN_ONLY_TOOLS.includes(activeTool) && !isMainToolActuallyOpen(activeTool)) activeTool = null;
    const mainOnly = MAIN_ONLY_TOOLS.includes(name);
    const pureSide = PURE_SIDE_TOOLS.includes(name);
    if (pureSide && isMainOnlyActive()) {
      exitBrowserOverlayModes();
      if (!preserveSidebar && document.body.classList.contains('sidebar-collapsed')) toggleSidebar(false);
      sideTool = name;
      if (!preserveSidebar) sideCollapsed = false;
      syncBrowserReturnSidebar();
      renderToolStrip();
      saveToolState();
      if (name === 'outline' && !sideCollapsed) Outline.refresh(Viewer.activeTab);
      return;
    }
    preserveSidebar = name === 'browser' && (preserveSidebar || keepSessions);
    if (!preserveSidebar && !mainOnly && document.body.classList.contains('sidebar-collapsed')) toggleSidebar(false);
    if (activeTool !== name || (!preserveSidebar && !mainOnly && sideCollapsed)) setToolState(name, { preserveSidebar });
    if (name === 'browser') {
      if (window.BrowserPanel && !BrowserPanel.visible) BrowserPanel.show();
      setEditorCollapsed(false);
    }
    if (name === 'log' && window.GitLog && !GitLog.isOpen()) GitLog.open();
  }
  function hideSideTool(name) {
    if(!SIDE_TOOLS.includes(name)||sideTool!==name)return;
    sideCollapsed=true;if(activeTool===name)activeTool=null;renderToolStrip();saveToolState();
  }

  function closeBrowser() {
    if (activeTool !== 'browser') return;
    const previous = browserReturn || { tool: null, sideTool, sideCollapsed: false };
    browserReturn = null;
    setToolState(previous.tool, { preserveSidebar: true });
    sideTool = previous.sideTool;
    sideCollapsed = previous.sideCollapsed;
    renderToolStrip(); saveToolState();
  }

  // ---------- AI 右侧面板（独立停靠，不参与左侧互斥） ----------
  function setAiOpen(v) {
    const next = !!v;
    if (spaceMode === 'browser') {
      browserAiOpen = next;
      renderToolStrip();
      window.BrowserPanel?.syncBounds?.();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => window.BrowserPanel?.syncBounds?.());
      }
      return;
    }
    aiOpen = next;
    try { localStorage.setItem('myide-ai-open', aiOpen ? '1' : '0'); } catch {}
    renderToolStrip();
  }
  function isRightSidebarCollapsed() {
    return document.body.classList.contains('rsb-collapsed');
  }
  function isAiVisible() {
    const open = spaceMode === 'browser' ? browserAiOpen : aiOpen;
    return open && !isRightSidebarCollapsed();
  }

  function toggleAi() {
    if (isAiVisible()) setAiOpen(false);
    else showAi();
  }
  function showAi() {
    if (isAiVisible()) return;
    // 浏览器处于页内全屏（隐藏了左右栏）时显式开启 AI，先退出页内全屏以免退出时反关 AI。
    if (activeTool === 'browser' && window.BrowserPanel?.immersive) {
      window.BrowserPanel.setImmersive(false);
    }
    // 右侧栏收起时保留了 AI 的打开状态，显式打开要同时解除收起。
    if (isRightSidebarCollapsed()) setRightSidebarCollapsed(false);
    setAiOpen(true);
  }

  // 打开文件/显示编辑区内容时，占据主区的工具窗口让位（PyCharm 式：编辑器优先）
  function backToEditor() {
    if (spaceMode === 'bookshelf' || spaceMode === 'browser') return;
    setEditorCollapsed(false);
    if (activeTool === 'browser' || activeTool === 'log' || activeTool === 'quick-launch' || activeTool === 'bookshelf' || activeTool === 'remote' || activeTool === 'clipboard') {
      applyToolChange(activeTool, null);
      activeTool = spaceMode === 'study' ? 'study' : null;
      renderToolStrip();
      saveToolState();
    }
  }

  // ---------- 工具窗口状态按项目记忆（不同项目各自记住侧栏/主区工具） ----------
  const TOOL_STATE_PREFIX = 'myide-tool-state:';
  function saveToolState() {
    if (!root || spaceMode !== 'dev') return;
    try { localStorage.setItem(TOOL_STATE_PREFIX + root, JSON.stringify({ activeTool, sideTool })); } catch {}
  }
  function restoreToolState(sessionSidebar) {
    browserReturn = null; // 跨项目恢复不能携带上一项目的来源页面。
    if (!root) return;
    let st = null;
    try { st = JSON.parse(localStorage.getItem(TOOL_STATE_PREFIX + root) || 'null'); } catch {}
    const keepSessions = sessionSidebar?.selected === true;
    const at = keepSessions ? 'sessions' : st && ALL_TOOLS.includes(st.activeTool) &&
      (!sessionSidebar || st.activeTool !== 'sessions') ? st.activeTool
      : (st && st.activeTool === null ? null : 'project');
    sideTool = keepSessions ? 'sessions' : st && SIDE_TOOLS.includes(st.sideTool) &&
      (!sessionSidebar || st.sideTool !== 'sessions') ? st.sideTool : 'project';
    const prev = activeTool;
    activeTool = at;
    sideCollapsed = keepSessions && sessionSidebar.collapsed;
    // AI 右侧面板独立记忆（全局）
    if (!sessionSidebar) try { aiOpen = localStorage.getItem('myide-ai-open') === '1'; } catch {}
    applyToolChange(prev, at, true);
    renderToolStrip();
  }

  let lastAiVisibility;
  let lastProjectPanelVisible = false;
  let lastLaunchPanelVisible = false;
  function renderToolStrip() {
    const sidebarTool = activeTool === 'browser' ? (browserReturn?.tool ?? sideTool) : activeTool;
    // 侧栏面板：db/remote 激活时显示对应侧栏；只占主编辑区的工具（browser/clipboard/log/bookshelf/quick-launch）保留原左侧栏面板
    let sidePanel = sideTool;
    if (['db', 'remote'].includes(sidebarTool)) sidePanel = sidebarTool;
    const sidebarVisible = !sideCollapsed && !document.body.classList.contains('sidebar-collapsed');
    const activeSideTool = sidebarVisible && SIDE_PANELS.includes(sidePanel) ? sidePanel : null;
    // 弹出侧边栏与只弹出主编辑区的按钮各自按真实可见态激活，互不顶掉彼此高亮；AI 面板在右侧独立处理。
    for (const t of ALL_TOOLS) {
      const b = document.getElementById('tool-' + t);
      if (!b) continue;
      if (spaceMode === 'bookshelf') {
        const isBk = t === 'bookshelf';
        b.classList.toggle('active', isBk);
        b.classList.toggle('tool-side-active', isBk);
        b.classList.toggle('tool-main-active', isBk);
        continue;
      }
      const isMainOnly = MAIN_ONLY_TOOLS.includes(t);
      const isDual = DUAL_TOOLS.includes(t);
      const isSideActive = (t === 'bookshelf' ? spaceMode === 'bookshelf' && activeSideTool === 'bookshelf' : !isMainOnly && activeSideTool === t);
      const isMainActive = isMainOnly && activeTool === t;
      const isActive = isMainOnly ? (isMainActive || isSideActive) : (isDual ? (activeTool === t || isSideActive) : isSideActive);
      b.classList.toggle('active', isActive);
      b.classList.toggle('tool-side-active', isSideActive);
      b.classList.toggle('tool-main-active', isMainActive);
    }
    document.getElementById('tool-bookshelf')?.setAttribute('aria-pressed', String(spaceMode === 'bookshelf' || activeTool === 'bookshelf'));
    document.getElementById('tool-sessions')?.setAttribute('aria-pressed', String(spaceMode !== 'bookshelf' && sidebarTool === 'sessions' && sidebarVisible));
    // 每个工具窗口独占侧栏。曾把大纲挂在项目树下面做成上下分栏，
    // 用户反馈"下面的大纲去掉"→ 已撤（大纲仍是独立工具窗口，见 #panel-outline）。
    for (const t of SIDE_PANELS) {
      const p = document.getElementById('panel-' + t);
      if (!p) continue;
      if (spaceMode === 'bookshelf' && t === 'bookshelf') { p.classList.remove('hidden'); continue; }
      p.classList.toggle('hidden', sideCollapsed || sidePanel !== t);
    }
    const hasSidePanel = sidebarVisible && SIDE_PANELS.some((t) => {
      const p = document.getElementById('panel-' + t);
      return sidePanel === t && !!p && !p.classList.contains('hidden');
    });
    document.body.classList.toggle('side-panel-empty', !hasSidePanel);
    syncSidebarScrollHint();
    const studyHostSpaceAllowed = spaceMode !== 'bookshelf' && spaceMode !== 'browser';
    window.StudyPanel?.syncVisible?.(studyHostSpaceAllowed && !sideCollapsed && sidePanel === 'study' && !document.body.classList.contains('sidebar-collapsed'));
    window.Bookshelf?.syncSidebarVisible?.(!sideCollapsed && sidePanel === 'bookshelf' && !document.body.classList.contains('sidebar-collapsed'));
    const projectPanelVisible = !sideCollapsed && sidePanel === 'project' && !document.body.classList.contains('sidebar-collapsed');
    if (projectPanelVisible && !lastProjectPanelVisible) requestAnimationFrame(() => window.Tree?.scrollSelectedIntoView?.());
    lastProjectPanelVisible = projectPanelVisible;
    const launchPanelVisible = !sideCollapsed && sidePanel === 'launch' && !document.body.classList.contains('sidebar-collapsed');
    if (launchPanelVisible && !lastLaunchPanelVisible) window.LaunchPanel?.refresh?.();
    lastLaunchPanelVisible = launchPanelVisible;
    window.AiPanel?.syncSessionSidebar?.(!sideCollapsed && sidePanel === 'sessions' && !document.body.classList.contains('sidebar-collapsed'));
    window.GitPanel?.syncVisible?.(!sideCollapsed && sidePanel==='git' && !document.body.classList.contains('sidebar-collapsed'));
    // 数据库工具是「侧栏 + 右侧数据区」双区联动：激活时右侧显示数据/SQL，切换走则隐藏
    const dbContent = document.getElementById('db-panel');
    if (dbContent) dbContent.classList.toggle('hidden', activeTool !== 'db');
    document.getElementById('remote-main')?.classList.toggle('hidden', activeTool !== 'remote');
    document.getElementById('clipboard-main')?.classList.toggle('hidden', activeTool !== 'clipboard');
    window.ClipboardPanel?.syncVisible?.(activeTool === 'clipboard');
    window.RemotePanel?.syncVisible(activeTool === 'remote');
    // 启动面板同款双区联动：侧栏选条目，右侧主区看详情/日志
    const launchMain = document.getElementById('launch-main');
    if (launchMain) launchMain.classList.toggle('hidden', activeTool !== 'launch');
    if (window.DbPanel) DbPanel.syncVisible(activeTool === 'db');
    // AI 助手右侧停靠面板：独立开关，不影响左侧任何工具；右侧栏整体收起（Alt+`）时隐藏
    const aiVisible = isAiVisible();
    const aiBtn = document.getElementById('tool-ai');
    if (aiBtn) {
      aiBtn.classList.toggle('active', aiVisible);
      aiBtn.setAttribute('aria-expanded', String(aiVisible));
    }
    const aiEl = document.getElementById('ai-panel');
    if (aiEl) aiEl.classList.toggle('hidden', !aiVisible);
    syncEditorLayout();
    try { window.Pet?.syncLayout?.(); } catch {}
    if (window.AiPanel && lastAiVisibility !== aiVisible) {
      lastAiVisibility = aiVisible;
      AiPanel.syncVisible(aiVisible);
    }
    // browser / log 面板显隐由 applyToolChange 调用模块 show/hide 完成
    if (activeTool === 'outline') {
      Outline.refresh(Viewer.activeTab);
    }
    window.AiPanel?.onPageChange?.();
    window.Viewer?.refreshSelectionStatus?.();
    if (activeTool !== 'browser' && window.BrowserPanel?.visible) window.BrowserPanel.hide();
  }

  // ---------- 工具窗口字号（侧栏面板 / 提交对话框 / Git 日志共用 --tool-font）----------
  // 调节控件统一收在状态栏最左侧（#sb-tool-font）；此前每个面板标题栏各挂一对 A−/A+，
  // 既占地方又让人以为各面板字号是独立的 —— 实际一直是同一个变量。
  // 迁移：老版本目录树另有 myide-tree-font 键，未设过统一值时沿用树的值。
  let toolFont = (() => {
    const clamp = (v) => Math.min(18, Math.max(11, v || 13));
    try {
      const cur = parseInt(localStorage.getItem('myide-tool-font') || '', 10);
      if (cur) return clamp(cur);
      return clamp(parseInt(localStorage.getItem('myide-tree-font') || '', 10));
    } catch { return 13; }
  })();
  function applyToolFont() {
    document.documentElement.style.setProperty('--tool-font', toolFont + 'px');
    const tfVal = document.getElementById('sb-tf-val');
    if (tfVal) tfVal.textContent = String(toolFont);
    // 目录树行高按字号折算，且行内写了 fontSize，CSS 变量管不到 → 显式下发
    if (window.Tree && Tree.setFontPx) Tree.setFontPx(toolFont);
  }
  function stepToolFont(d) {
    toolFont = Math.min(18, Math.max(11, toolFont + d));
    try { localStorage.setItem('myide-tool-font', String(toolFont)); } catch {}
    applyToolFont();
  }
  document.addEventListener('click', (e) => {
    const t = e.target.closest('#sb-tf-dec, #sb-tf-inc');
    if (!t) return;
    stepToolFont(t.id === 'sb-tf-inc' ? 1 : -1);
  });
  applyToolFont();

  // ---------- 侧栏整体收起 / 展开 ----------
  function toggleSidebar(force) {
    const manual = typeof force !== 'boolean';
    const collapsed = manual ? !sideCollapsed && !document.body.classList.contains('sidebar-collapsed') : force;
    if (manual && !collapsed) sideCollapsed = false;
    document.body.classList.toggle('sidebar-collapsed', collapsed);
    renderToolStrip();
  }

  // ---------- 右侧栏整体收起 / 展开（AI 面板所在右栏，Alt+`） ----------
  function setRightSidebarCollapsed(collapsed) {
    document.body.classList.toggle('rsb-collapsed', collapsed);
  }

  function toggleRightSidebar(force) {
    const curAiOpen = spaceMode === 'browser' ? browserAiOpen : aiOpen;
    if (typeof force !== 'boolean' && !curAiOpen) {
      showAi();
      return;
    }
    setRightSidebarCollapsed(typeof force === 'boolean' ? force : !isRightSidebarCollapsed());
    renderToolStrip();
  }

  const EDITOR_COLLAPSE_SVG_IN = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.2"/><path d="M5.5 3v10M10.5 3v10M6.8 6.6 8 8l-1.2 1.4M9.2 6.6 8 8l1.2 1.4"/></svg>';
  const EDITOR_COLLAPSE_SVG_OUT = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.2"/><path d="M5.5 3v10M10.5 3v10M7.8 6.6 6.6 8l1.2 1.4M8.2 6.6 9.4 8l-1.2 1.4"/></svg>';

  function syncEditorLayout() {
    const body = document.body;
    const left = !sideCollapsed && !body.classList.contains('sidebar-collapsed') && !body.classList.contains('side-panel-empty');
    const right = isAiVisible();
    for (const [id, expanded, label] of [['tool-sidebar', left, '左侧栏'], ['tool-sidebar-r', right, '右侧栏']]) {
      const button = document.getElementById(id);
      if (!button) continue;
      button.classList.toggle('collapsed', !expanded);
      button.setAttribute('aria-expanded', String(expanded));
      button.setAttribute('aria-label', (expanded ? '收起' : '展开') + label);
    }
    const wasCollapsed = body.classList.contains('editor-collapsed');
    // Git 日志（log）仅占 #content 底部 42%，上方仍为编辑区，允许与编辑区一起收起。
    const centerTool = ['db', 'remote', 'clipboard', 'launch', 'quick-launch', 'bookshelf'].includes(activeTool);
    const canCollapse = (left || right) && !centerTool;
    if (!canCollapse) editorCollapsed = false;
    body.classList.toggle('editor-collapsed', editorCollapsed);
    body.classList.toggle('editor-sidebars-split', editorCollapsed && left && right);
    body.classList.toggle('editor-left-empty', editorCollapsed && !left);
    if (activeTool === 'browser' && wasCollapsed !== editorCollapsed) window.BrowserPanel?.syncEditorVisibility?.();
    const button = document.getElementById('btn-editor-collapse');
    if (button) {
      button.disabled = !canCollapse;
      button.classList.toggle('active', editorCollapsed);
      button.setAttribute('aria-expanded', String(!editorCollapsed));
      const label = !canCollapse
        ? (centerTool ? '当前工具面板占用主区，暂不支持收起编辑区' : '需先展开左侧栏或 AI 面板才能收起编辑区')
        : (editorCollapsed ? '展开编辑区' : '收起编辑区');
      button.title = label;
      button.setAttribute('aria-label', label);
      const wantSvg = editorCollapsed ? EDITOR_COLLAPSE_SVG_OUT : EDITOR_COLLAPSE_SVG_IN;
      if (button.dataset.collapseIcon !== (editorCollapsed ? 'out' : 'in')) {
        button.dataset.collapseIcon = editorCollapsed ? 'out' : 'in';
        button.innerHTML = wantSvg;
      }
    }
    window.ToolStrip?.syncPanelTitles?.();
  }

  function setEditorCollapsed(collapsed) {
    if (editorCollapsed === collapsed) return;
    editorCollapsed = collapsed;
    syncEditorLayout();
  }

  // ---------- 编辑区全屏（统一编辑栏按钮 / 默认 F11）----------
  // 临时隐藏顶栏、左右侧栏、工具条与状态栏，保留编辑区标签栏与「退出全屏」按钮；
  // 不改动用户保存的侧栏/AI 展开状态，退出时原样恢复，并同步主进程原生全屏。
  let editorFullscreen = false;
  function formatShortcutKeys(id, fallback) {
    const keys = window.Shortcuts?.effectiveKeys?.(id);
    const list = keys && keys.length ? keys : (fallback || []);
    return list.map((k) => k.split('+').map((p) => (/^f\d+$/i.test(p) ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1))).join('+')).join(' / ');
  }
  function syncEditorFullscreenButtons() {
    const label = editorFullscreen ? '退出编辑区全屏' : '编辑区全屏';
    const keyHint = formatShortcutKeys('editor-fullscreen', []);
    const title = label + (keyHint ? ' (' + keyHint + ')' : '');
    const svg = window.EditorPanes?.icon?.(editorFullscreen ? 'fullscreenExit' : 'fullscreen') ||
      (editorFullscreen
        ? '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6h4V2m8 4h-4V2M6 14v-4H2m8 4v-4h4"/></svg>'
        : '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2H2v4m8-4h4v4M2 10v4h4m8-4v4h-4"/></svg>');
    for (const btn of document.querySelectorAll('.editor-fullscreen-btn')) {
      btn.classList.toggle('active', editorFullscreen);
      btn.setAttribute('aria-pressed', String(editorFullscreen));
      btn.setAttribute('aria-label', label);
      btn.title = title;
      if (svg) btn.innerHTML = svg;
    }
  }
  function setEditorFullscreen(enabled, opts = {}) {
    const next = !!enabled;
    if (next && !editorFullscreen) {
      if (window.BrowserPanel?.fullscreen) window.BrowserPanel.setFullscreen(false);
      setEditorCollapsed(false);
      const independent = ['db', 'remote', 'clipboard', 'launch', 'log', 'quick-launch', 'bookshelf', 'browser'].includes(activeTool);
      if (independent) backToEditor();
    }
    const changed = editorFullscreen !== next;
    editorFullscreen = next;
    document.body.classList.toggle('editor-fullscreen', editorFullscreen);
    syncEditorFullscreenButtons();
    if (!opts.fromMain && !opts.skipNative && window.myIDE?.win?.setFullscreen) {
      Promise.resolve(window.myIDE.win.setFullscreen(editorFullscreen)).then((res) => {
        if (res?.error && editorFullscreen === next) {
          editorFullscreen = false;
          document.body.classList.remove('editor-fullscreen');
          syncEditorFullscreenButtons();
          window.MI?.toast?.('切换全屏失败：' + res.error, 'err');
        }
      }).catch(() => {});
    }
    if (changed) {
      requestAnimationFrame(() => {
        try { window.Viewer?.cm?.view?.requestMeasure?.(); } catch {}
        try { window.dispatchEvent(new Event('resize')); } catch {}
      });
    }
    return editorFullscreen;
  }
  function toggleEditorFullscreen() { return setEditorFullscreen(!editorFullscreen); }
  function isEditorFullscreen() { return editorFullscreen; }
  if (window.myIDE?.win?.onFullscreenChanged) {
    window.myIDE.win.onFullscreenChanged((fs) => {
      if (!fs && editorFullscreen) setEditorFullscreen(false, { fromMain: true });
    });
  }
  if (window.Shortcuts?.onChanged) Shortcuts.onChanged(syncEditorFullscreenButtons);

  function getTool() { return activeTool; }
  // 独立工具主区会遮住编辑器；侧栏搜索/大纲仍属于项目工作区。
  function getPageContext() {
    const names = { project:'项目', sessions:'会话', outline:'大纲', git:'Git',
      launch:'服务进程', study:'学习工作台', db:'数据库', remote:'远程服务器', browser:'内置浏览器', log:'Git 日志', 'quick-launch':'快速启动',bookshelf:'书架' };
    const independent = ['launch','db','remote','clipboard','browser','quick-launch','bookshelf'].includes(activeTool);
    if (spaceMode === 'bookshelf' && window.ReadingSpace?.isActive?.()) {
      const rsTab = window.ReadingSpace.activeTab();
      if (rsTab) {
        return {
          id: 'reader',
          name: '阅读器',
          tool: 'bookshelf',
          toolName: '独立阅读空间',
          projectContext: false,
          spaceMode: 'bookshelf',
          bookshelfActive: true,
          reader: { title: rsTab.readerInfo?.title || rsTab.title || rsTab.name, kind: rsTab.isPdf ? 'pdf' : (rsTab.readerInfo?.kind || null) },
        };
      }
      return {
        id: 'bookshelf',
        name: '书架',
        tool: 'bookshelf',
        toolName: '独立阅读空间',
        projectContext: false,
        spaceMode: 'bookshelf',
        bookshelfActive: true,
      };
    }
    const book=window.Viewer?.activeTab;
    if(!independent&&book?.reader){
      const readerPage={id:'reader',name:'阅读器',tool:activeTool||'project',toolName:'阅读目录',projectContext:false,reader:{title:book.readerInfo?.title||book.name,kind:book.readerInfo?.kind||null}};
      if(spaceMode==='bookshelf'){readerPage.spaceMode='bookshelf';readerPage.bookshelfActive=true;}
      return readerPage;
    }
    const projectContext = !!root && !independent;
    const id = independent ? activeTool : projectContext ? 'project' : 'welcome';
    const page = { id, name: independent ? names[activeTool] : projectContext ? '项目' : '欢迎页',
      tool: activeTool || 'project', toolName: names[activeTool] || '项目', projectContext };
    if (spaceMode === 'study') {
      page.spaceMode = 'study';
      page.studyActive = true;
    } else if (spaceMode === 'bookshelf') {
      page.spaceMode = 'bookshelf';
      page.bookshelfActive = true;
    }
    if (projectContext) {
      page.projectRoot = root;
      const tab = window.Viewer?.activeTab;
      if (tab && !tab.dir) page.activeFile = tab.path;
    }
    if (id === 'remote') page.remote = window.RemotePanel?.getPageContext?.() || null;
    if (id === 'browser') page.browser = {url:window.BrowserPanel?.url||'',title:window.BrowserPanel?.title||''};
    return page;
  }
  // 非切换语义：直接设置（会话恢复用）
  function setTool(name) {
    if (!ALL_TOOLS.includes(name)) return;
    if (spaceMode === 'study' && DEV_SPACE_TOOLS.has(name)) return;
    if (spaceMode === 'bookshelf' && BOOKSHELF_DEV_TOOLS.has(name)) return;
    setToolState(name);
  }

  // ---------- 状态栏（合并式更新：各模块只更新自己负责的字段）----------
  let sbState = {};
  // ---------- 文件类型图标（内联 SVG + One Dark 语义色）----------
  // 为什么不用 emoji（📝📄🌐📊）——这是"看着乱"的一个大源头：
  // emoji 由字体渲染，**不同字号的宽度、基线、颜色都不一致**，一列文件扫下来参差不齐。
  // 参照 PyCharm：彩色矢量图标 + 按类型分形状，才能一眼分辨"这是什么文件"。
  const FT_SVG = {
    md: ['#7c9cf5', '<path d="M4.4 2.2h4.2l3 3v8.6H4.4z"/><path d="M8.6 2.2v3h3"/><path d="M6.2 8.4h3.6M6.2 10.6h3.6"/>'],
    json: ['#d9a441', '<path d="M6.4 2.6c-1.3 0-1.7.7-1.7 1.6v1.7c0 .9-.5 1.4-1.4 1.6.9.2 1.4.7 1.4 1.6v1.7c0 .9.4 1.6 1.7 1.6"/><path d="M9.6 2.6c1.3 0 1.7.7 1.7 1.6v1.7c0 .9.5 1.4 1.4 1.6-.9.2-1.4.7-1.4 1.6v1.7c0 .9-.4 1.6-1.7 1.6"/>'],
    code: ['#e5c07b', '<path d="M6 5.4L2.6 8 6 10.6M10 5.4L13.4 8 10 10.6"/>'],
    css: ['#61afef', '<path d="M6.6 3.2L4.8 12.8M11.2 3.2L9.4 12.8M3.4 6.4h9.2M3 9.6h9.2"/>'],
    html: ['#e06c75', '<path d="M4.6 4.4L2 8l2.6 3.6M11.4 4.4L14 8l-2.6 3.6M9.4 3.2L6.6 12.8"/>'],
    img: ['#98c379', '<rect x="2.2" y="3.2" width="11.6" height="9.6" rx="1.4"/><circle cx="5.8" cy="6.4" r="1.1"/><path d="M3 11.6l3.2-3 2.4 2.2 1.8-1.6 2.4 2.4"/>'],
    video: ['#e08fb0', '<rect x="2.2" y="3.6" width="8.6" height="8.8" rx="1.4"/><path d="M10.8 7.1l3-1.7v5.2l-3-1.7"/>'],
    audio: ['#c9a227', '<path d="M6.2 11.4V4.8l5.6-1.2v6.4"/><circle cx="4.6" cy="11.8" r="1.7"/><circle cx="10.2" cy="10.4" r="1.7"/>'],
    data: ['#56b6c2', '<rect x="2.4" y="3" width="11.2" height="10" rx="1.3"/><path d="M2.4 6.4h11.2M6.6 6.4V13"/>'],
    zip: ['#c678dd', '<rect x="4.4" y="2.2" width="7.2" height="11.6" rx="1.2"/><path d="M8 3.6v2.2M8 7.2v2.2"/>'],
    apk: ['#7ec699', '<path d="M5.4 4.6l-1.2-1.8M10.6 4.6l1.2-1.8M4.2 8.2a3.8 3.8 0 0 1 7.6 0v3.4a1.2 1.2 0 0 1-1.2 1.2H5.4a1.2 1.2 0 0 1-1.2-1.2zM4.2 8.2h7.6"/><circle cx="6.5" cy="6.5" r=".55" fill="currentColor" stroke="none"/><circle cx="9.5" cy="6.5" r=".55" fill="currentColor" stroke="none"/>'],
    exe: ['#61afef', '<rect x="2.4" y="3" width="11.2" height="10" rx="1.5"/><path d="M2.4 6h11.2M6.6 8.3l2.6 1.5-2.6 1.5z"/>'],
    doc: ['#5b9bd5', '<path d="M4.2 2.2h4.6l3 3v8.6H4.2z"/><path d="M8.8 2.2v3h3M5.8 7.8h4.4M5.8 9.9h4.4M5.8 11.9h2.8"/>'],
    pdf: ['#e06c75', '<path d="M4.2 2.2h4.6l3 3v8.6H4.2z"/><path d="M8.8 2.2v3h3M5.8 10.6c1-2.4 2.1-3.8 2.4-3.8.5 0 .6 2.6 2 3.4-.9-.1-2.8.1-4.4.4z"/>'],
    ppt: ['#d19a66', '<rect x="2.4" y="3.2" width="11.2" height="8" rx="1.3"/><path d="M8 11.2v2.4M5.6 13.6h4.8M6.2 7.2h3.6"/>'],
    db: ['#e5c07b', '<ellipse cx="8" cy="4.4" rx="4.4" ry="1.8"/><path d="M3.6 4.4v7.2c0 1 2 1.8 4.4 1.8s4.4-.8 4.4-1.8V4.4M3.6 8c0 1 2 1.8 4.4 1.8s4.4-.8 4.4-1.8"/>'],
    book: ['#b392f0', '<path d="M3.6 3.2h7.6a1.2 1.2 0 0 1 1.2 1.2v8.4H4.8a1.2 1.2 0 0 0-1.2 1.2z"/><path d="M3.6 11.6h8.8M6 5.8h4"/>'],
    file: ['', '<path d="M4.4 2.3h4.2l3 3v8.4H4.4z"/><path d="M8.6 2.3v3h3"/>'],
  };
  function ftIcon(name) {
    const ext = String(name || '').split('.').pop().toLowerCase();
    let k = 'file';
    if (['md', 'markdown'].includes(ext)) k = 'md';
    else if (['json', 'yaml', 'yml', 'toml', 'xml', 'ini', 'env'].includes(ext)) k = 'json';
    else if (['html', 'htm', 'vue', 'svelte'].includes(ext)) k = 'html';
    else if (['css', 'scss', 'less'].includes(ext)) k = 'css';
    else if (['js', 'mjs', 'cjs', 'ts', 'jsx', 'tsx', 'py', 'java', 'kt', 'swift', 'dart', 'c', 'cpp', 'h', 'go', 'rs', 'php', 'rb', 'lua', 'sh', 'bat', 'cmd', 'ps1'].includes(ext)) k = 'code';
    else if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico', 'bmp'].includes(ext)) k = 'img';
    // 音视频原本落进通用文档图标，和 .mp4 能直接播放的事实不符（用户指出「这里应该显示视频的图标」）。
    else if (['mp4', 'webm', 'ogv', 'm4v', 'mkv', 'mov', 'avi', 'wmv', 'flv'].includes(ext)) k = 'video';
    else if (['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus', 'wma'].includes(ext)) k = 'audio';
    else if (['csv', 'xlsx', 'xls'].includes(ext)) k = 'data';
    else if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz'].includes(ext)) k = 'zip';
    else if (['apk', 'aab'].includes(ext)) k = 'apk';
    else if (['exe', 'msi', 'lnk', 'url', 'appref-ms'].includes(ext)) k = 'exe';
    else if (['docx', 'doc', 'rtf', 'odt'].includes(ext)) k = 'doc';
    else if (ext === 'pdf') k = 'pdf';
    else if (['pptx', 'ppt'].includes(ext)) k = 'ppt';
    else if (['db', 'sqlite', 'sqlite3', 'sql'].includes(ext)) k = 'db';
    else if (['epub', 'cbz', 'cbr', 'mobi', 'azw3'].includes(ext)) k = 'book';
    const pair = FT_SVG[k];
    return '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"'
      + (pair[0] ? ' style="color:' + pair[0] + '"' : '') + '>' + pair[1] + '</svg>';
  }
  // 目录折叠三角：用描边 SVG 而不是 ▶ / ▼ 字符（字符在不同字号下会变粗变笨重）
  function dirIcon(open) {
    return '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="'
      + (open ? 'M4.6 6.4L8 9.8l3.4-3.4' : 'M6.4 4.6L9.8 8l-3.4 3.4') + '"/></svg>';
  }

  // 文件名「中段省略」：按显示宽度算（中文 2 / 半角 1），保留头部 + 扩展名。
  // 为什么不用 CSS 的末尾省略：像「开发文档-060-界面信息层整治-状态栏图标与路径.md」这类名字，
  // 辨识信息在**两头**（编号前缀 + 扩展名），末尾省略会把 060/059/057 这些唯一区分点全砍掉 ——
  // 一排 tab / 一列树全长得一模一样，这才是"看着乱"的真正原因。
  function fitName(name, max) {
    const s = String(name || '');
    const cw = (ch) => (ch.charCodeAt(0) > 0x2e80 ? 2 : 1);
    const dw = (x) => { let n = 0; for (const ch of x) n += cw(ch); return n; };
    if (dw(s) <= max) return s;
    const dot = s.lastIndexOf('.');
    const hasExt = dot > 0 && s.length - dot <= 9;      // .md / .markdown / .json
    const ext = hasExt ? s.slice(dot) : '';
    const body = hasExt ? s.slice(0, dot) : s;
    const room = Math.max(4, max - dw(ext) - 1);        // 1 = 省略号
    let out = '', used = 0;
    for (const ch of body) {
      const w = cw(ch);
      if (used + w > room) break;
      out += ch; used += w;
    }
    return out + '…' + ext;
  }

  // 下拉箭头（内联 SVG）：'▾' 在部分字体下也不稳，统一走 SVG
  // 「全部项目」入口的图标：叠层（= 多个项目）
  const PROJ_LIST_IC = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">'
    + '<path d="M8 2.3l5.5 2.7L8 7.7 2.5 5z"/>'
    + '<path d="M2.5 8.1L8 10.8l5.5-2.7"/>'
    + '<path d="M2.5 11.1L8 13.8l5.5-2.7"/></svg>';
  const PROJ_IC = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.8 4h4l1.2 1.6h7.2v6.9a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z"/></svg>';
  const CARET_DOWN = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.4 6.4L8 10l3.6-3.6"/></svg>';

  // 分支图标（内联 SVG，避免字符字形的平台差异）
  const BRANCH_IC = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="4.6" cy="4" r="1.6"/><circle cx="4.6" cy="12" r="1.6"/><circle cx="11.4" cy="7.4" r="1.6"/><path d="M4.6 5.6v4.8M6.2 5.2h3.4a1.8 1.8 0 0 1 1.8 1.8v.4"/></svg>';

  /**
   * 字节数 → 人能一眼读的大小。
   * 用 1024 进制（Windows 资源管理器同口径），小于 1KB 直接给 B。
   * 保留 1 位小数，但整数时不带 .0（"2 KB" 比 "2.0 KB" 干净）。
   */
  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '';
    if (bytes < 1024) return bytes + ' B';
    const units = ['KB', 'MB', 'GB', 'TB'];
    let value = bytes / 1024, i = 0;
    while (value >= 1024 && i < units.length - 1) { value /= 1024; i++; }
    const text = value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
    return text + ' ' + units[i];
  }

  function updateStatusbar(info = {}) {
    // 切换文件时只清光标与选区。**不清 bytes**：文件大小由 refreshFileSize 异步 stat 后
    // 单独写入，若在这里一并清掉，renderView 的 file 更新会把刚拿到的大小抹掉。
    if (info.file !== undefined && info.file !== sbState.file) {
      sbState.pos = undefined; sbState.selectedChars = 0;
    }
    // 但新文件的 bytes 必须重置，否则会短暂沿用上一个文件的旧值；
    // 传 null 表示「已知未知」，undefined 表示「本次不改」。
    if (info.bytes === null) { sbState.bytes = undefined; sbState.sizeNote = ''; delete info.bytes; }
    sbState = Object.assign(sbState, info);
    const el = document.getElementById('sb-info');
    if (!el) return;
    // 分支 → 独立可点击元素（PyCharm 右下角习惯）
    // ⚠ 用内联 SVG，不用字符 '⎇'：Windows 默认字体没有这个字形，会 fallback 成 '⌥' 之类
    //   完全不相干的符号（用户看到的「⌥ generation-driven」就是这么来的）
    const brEl = document.getElementById('sb-branch');
    if (brEl) {
      brEl.textContent = '';
      if (sbState.branch) {
        brEl.insertAdjacentHTML('afterbegin', BRANCH_IC);
        const nm = document.createElement('span');
        nm.className = 'sb-br-nm';
        nm.textContent = sbState.branch;
        brEl.appendChild(nm);
        if (sbState.changed||sbState.gitStatusError) {
          const ch = document.createElement('span');
          ch.className = 'sb-chg';
          ch.textContent = sbState.gitStatusError?'状态未完成':sbState.changed + ' 处修改';
          brEl.appendChild(ch);
        }
      } else if (sbState.noRepo) {
        brEl.textContent = '非 Git 仓库';
      }
      brEl.title = sbState.branch ? '点击切换分支' : '';
      brEl.classList.toggle('clickable', !!sbState.branch);
    }
    // 状态栏信息：光标位置放最前（看得最勤），组间用统一的细竖线分隔。
    // 旧版是「4 个空格」连接 → 「50 行    行 1，列 1」糊成一片，分不清哪是哪。
    // 用 DOM 构造而不是拼 HTML 字符串：app.js 里没有转义工具，拼字符串等于给将来埋个坑
    el.textContent = '';
    const pushI = (txt, strong, tip) => {
      if (el.childNodes.length) el.insertAdjacentHTML('beforeend', '<i class="sb-d"></i>');
      const sp = document.createElement(strong ? 'b' : 'span');
      if (tip) sp.title = tip;
      sp.textContent = txt;
      el.appendChild(sp);
    };
    if (sbState.pos) pushI(sbState.pos, true, '光标位置（行:列）');
    if (sbState.selectedChars > 0) pushI('选中 ' + sbState.selectedChars + ' 个字符', false, '包含空格和换行；编辑模式按选中的源文本统计');
    if (sbState.lines) pushI(sbState.lines + ' 行', false, '当前文件总行数');
    // 文件大小（2026-10-28）：截图里用户圈的就是这块，原来只有行数/编码。
    // bytes 未知时不显示（新文件未保存、远程虚拟路径读不到 stat）。
    if (typeof sbState.bytes === 'number' && sbState.bytes >= 0) {
      pushI(formatBytes(sbState.bytes), false, '文件在磁盘上的大小' + (sbState.sizeNote ? '（' + sbState.sizeNote + '）' : ''));
    }
    if (sbState.encoding) {
      if (el.childNodes.length) el.insertAdjacentHTML('beforeend', '<i class="sb-d"></i>');
      const button = document.createElement('button');
      button.className = 'sb-encoding'; button.textContent = sbState.encoding;
      button.title = '文件编码：重新打开或以指定编码保存'; button.disabled = !sbState.encodingEnabled;
      button.onclick = () => Viewer.showEncoding(); el.appendChild(button);
    }
    if (sbState.eol) pushI(sbState.eol, false, '换行符');
  }

  // 版本号（状态栏最左显示 —— 一眼确认实际运行的版本，避免旧 exe 误判）
  (function showVersion() {
    const el = document.getElementById('sb-ver');
    if (el && window.myIDE && myIDE.app) {
      myIDE.app.getVersion().then((v) => { el.textContent = 'v' + v; }).catch(() => {});
    }
  })();

  // ---------- 多项目（顶部项目栏）、独立学习空间与独立书架空间 ----------
  const STUDY_PROJECTS_KEY = 'myide-study-projects:v1';
  const STUDY_RECENT_KEY = 'myide-study-recent:v1';
  const STUDY_ACTIVE_ROOT_KEY = 'myide-study-active-root:v1';
  const BOOKSHELF_LIBS_KEY = 'myide-bookshelf-libraries:v1';
  const BOOKSHELF_RECENT_KEY = 'myide-bookshelf-recent:v1';
  let projects = []; // [{path}]
  let studyProjects = []; // [{path}]
  let bookshelfLibraries = []; // [{path}]
  let projDragPath = null; // 项目栏拖拽排序：dragstart 记录（dragover 中 getData 不可用）

  function loadProjects() {
    // 防御：历史 bug 曾把 {path:{path:...}} 嵌套对象写入存储，坏条目直接剔除
    try {
      projects = JSON.parse(localStorage.getItem('myide-projects') || '[]')
        .filter((x) => x && typeof x.path === 'string' && x.path);
    } catch { projects = []; }
  }
  function saveProjects() {
    try { localStorage.setItem('myide-projects', JSON.stringify(projects)); } catch {}
  }
  function addProject(p) {
    if (!projects.some((x) => x.path === p)) {
      projects.push({ path: p });
      saveProjects();
      renderProjectBar();
    }
  }
  function loadStudyProjects() {
    try {
      studyProjects = JSON.parse(localStorage.getItem(STUDY_PROJECTS_KEY) || '[]')
        .filter((x) => x && typeof x.path === 'string' && x.path);
    } catch { studyProjects = []; }
  }
  function saveStudyProjects() {
    try { localStorage.setItem(STUDY_PROJECTS_KEY, JSON.stringify(studyProjects)); } catch {}
  }
  function addStudyProject(p) {
    if (!p) return;
    if (!studyProjects.some((x) => projectPathKey(x.path) === projectPathKey(p))) {
      studyProjects.push({ path: p });
      saveStudyProjects();
      if (spaceMode === 'study') renderProjectBar();
    }
  }
  function loadStudyActiveRoot() {
    try { return String(localStorage.getItem(STUDY_ACTIVE_ROOT_KEY) || '').trim(); }
    catch { return ''; }
  }
  function saveStudyActiveRoot(p) {
    try { localStorage.setItem(STUDY_ACTIVE_ROOT_KEY, p ? String(p) : ''); } catch {}
  }
  function recentStudyProjects() {
    try {
      const saved = JSON.parse(localStorage.getItem(STUDY_RECENT_KEY) || '[]');
      return Array.isArray(saved) ? [...new Set(saved.filter((p) => typeof p === 'string' && p))] : [];
    } catch { return []; }
  }
  function pushStudyRecent(p) {
    if (!p) return;
    try {
      const key = projectPathKey(p);
      const r = recentStudyProjects().filter((x) => projectPathKey(x) !== key);
      r.unshift(p);
      localStorage.setItem(STUDY_RECENT_KEY, JSON.stringify(r.slice(0, 8)));
    } catch {}
  }
  function knownStudyProjects() {
    const opened = studyProjects.map((p) => p.path);
    return dedupeProjectPaths([...recentStudyProjects(), ...opened], opened);
  }
  function getProjects() {
    if (spaceMode === 'study') return studyProjects.slice();
    if (spaceMode === 'bookshelf') return bookshelfLibraries.slice();
    return projects.slice();
  }
  function getStudyProjects() { return studyProjects.slice(); }
  function loadBookshelfLibraries() {
    try {
      bookshelfLibraries = JSON.parse(localStorage.getItem(BOOKSHELF_LIBS_KEY) || '[]')
        .filter((x) => x && typeof x.path === 'string' && x.path);
    } catch { bookshelfLibraries = []; }
    const active = getBookshelfRoot();
    if (active && !bookshelfLibraries.some((x) => projectPathKey(x.path) === projectPathKey(active))) {
      bookshelfLibraries.push({ path: active });
      saveBookshelfLibraries();
    }
  }
  function saveBookshelfLibraries() {
    try { localStorage.setItem(BOOKSHELF_LIBS_KEY, JSON.stringify(bookshelfLibraries)); } catch {}
  }
  function getBookshelfRoot() {
    try {
      const fromReader = window.Reader?.getCustomLibraryRoot?.();
      if (fromReader) return String(fromReader).trim();
      return String(localStorage.getItem('myide-bookshelf-root') || '').trim();
    } catch { return ''; }
  }
  function addBookshelfLibrary(p) {
    if (!p) return;
    if (!bookshelfLibraries.some((x) => projectPathKey(x.path) === projectPathKey(p))) {
      bookshelfLibraries.push({ path: p });
      saveBookshelfLibraries();
      if (spaceMode === 'bookshelf') renderProjectBar();
    }
  }
  function recentBookshelfLibraries() {
    try {
      const saved = JSON.parse(localStorage.getItem(BOOKSHELF_RECENT_KEY) || '[]');
      return Array.isArray(saved) ? [...new Set(saved.filter((p) => typeof p === 'string' && p))] : [];
    } catch { return []; }
  }
  function pushBookshelfRecent(p) {
    if (!p) return;
    try {
      const key = projectPathKey(p);
      const r = recentBookshelfLibraries().filter((x) => projectPathKey(x) !== key);
      r.unshift(p);
      localStorage.setItem(BOOKSHELF_RECENT_KEY, JSON.stringify(r.slice(0, 8)));
    } catch {}
  }
  function knownBookshelfLibraries() {
    const opened = bookshelfLibraries.map((p) => p.path);
    const active = getBookshelfRoot();
    return dedupeProjectPaths([...(active ? [active] : []), ...recentBookshelfLibraries(), ...opened], opened);
  }
  function getBookshelfLibraries() { return bookshelfLibraries.slice(); }

  // 最近打开历史（独立于 projects：关掉全部项目后空状态仍可一键重开）
  // 注意：键不能叫 myide-recent —— viewer.js 已用它存最近文件（{path,ts} 对象数组）
  const RECENT_PROJ_KEY = 'myide-recent-projects';
  function recentProjects() {
    try { const saved = JSON.parse(localStorage.getItem(RECENT_PROJ_KEY) || '[]'); return Array.isArray(saved) ? [...new Set(saved.filter(p => typeof p === 'string' && p))] : []; }
    catch { return []; }
  }
  const projectPathKey = value => String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLocaleLowerCase();
  function dedupeProjectPaths(paths, preferred = []) {
    const preferredByKey = new Map();
    for (const item of preferred) {
      const key = projectPathKey(item);
      if (key && !preferredByKey.has(key)) preferredByKey.set(key, item);
    }
    const result = [];
    const seen = new Set();
    for (const item of paths) {
      const key = projectPathKey(item);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      result.push(preferredByKey.get(key) || item);
    }
    return result;
  }
  function knownDevProjects() {
    const opened = projects.map(p => p.path);
    return dedupeProjectPaths([...recentProjects(), ...opened], opened);
  }
  function knownProjects() {
    if (spaceMode === 'study') return knownStudyProjects();
    if (spaceMode === 'bookshelf') return knownBookshelfLibraries();
    return knownDevProjects();
  }
  function projectLabel(p, paths = knownProjects()) {
    const parts = value => String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').split('/');
    const uniquePaths = dedupeProjectPaths(paths.includes(p) ? paths : [p, ...paths], [p]);
    const name = parts(p).at(-1) || p;
    const peers = uniquePaths.filter(other => (parts(other).at(-1) || other).toLocaleLowerCase() === name.toLocaleLowerCase());
    if (peers.length < 2) return name;
    const parent = parts(p).slice(0, -1);
    for (let depth = 1; depth <= parent.length; depth++) {
      const suffix = parent.slice(-depth).join('/');
      if (peers.every(other => projectPathKey(other) === projectPathKey(p) || parts(other).slice(0, -1).slice(-depth).join('/').toLocaleLowerCase() !== suffix.toLocaleLowerCase())) return name + ' · ' + suffix;
    }
    return name + ' · ' + p;
  }
  function pushRecent(p) {
    if (!p) return;
    try {
      let r = recentProjects().filter(x => x !== p);
      r.unshift(p);
      localStorage.setItem(RECENT_PROJ_KEY, JSON.stringify(r.slice(0, 8)));
    } catch {}
  }

  // 空状态：最近打开的项目（纵向列表：名字亮 + 父路径暗，最多 6 条，其余走「还有 N 个」下拉）
  const EMPTY_RECENT_MAX = 6;
  const EMPTY_FOLDER_IC = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.8 4h4l1.2 1.6h7.2v6.9a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z"/></svg>';
  const EMPTY_GO_IC = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.8 10.2 8 6 12.2"/></svg>';
  const EMPTY_DROP_IC = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.2 11.8V4.2h4l1.2 1.5h6.4v6.1a1 1 0 0 1-1 1H3.2a1 1 0 0 1-1-1z"/><path d="M8 7.5v3.2M6.4 9.1 8 10.7l1.6-1.6"/></svg>';
  const EMPTY_VIDEO_IC = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3.2" width="12" height="9.6" rx="1.6"/><path d="M6.8 6.2 10.4 8 6.8 9.8z"/></svg>';
  function renderEmptyRecent() {
    const box = document.getElementById('empty-recent');
    if (!box) return;
    box.innerHTML = '';
    const isStudy = spaceMode === 'study';
    const card = box.closest('.empty-card');
    if (card) card.dataset.space = isStudy ? 'study' : 'dev';
    const pill = document.getElementById('empty-space-pill');
    if (pill) pill.textContent = isStudy ? '学习空间' : '开发空间';
    const ctaLabel = document.querySelector('#btn-open2 .empty-cta-label');
    if (ctaLabel) ctaLabel.textContent = isStudy ? '打开目录' : '打开项目';
    const secLabel = document.querySelector('#btn-empty-new .empty-sec-label');
    if (secLabel) secLabel.textContent = isStudy ? '新建目录' : '新建项目';
    // 项目栏的顺序由用户拖动决定；不能让这个顺序冒充最近访问的先后。
    const shown = isStudy ? knownStudyProjects() : knownDevProjects();
    const openMenu = (anchorEl) => {
      const anchor = anchorEl || document.querySelector('#project-bar .proj-btn');
      if (anchor) showProjMenu(anchor, true);
    };
    // 标题行 + 右侧「全部 N」
    const head = document.createElement('div');
    head.className = 'empty-list-head';
    const t = document.createElement('span');
    t.textContent = '最近';
    const line = document.createElement('span');
    line.className = 'empty-list-line';
    head.appendChild(t);
    head.appendChild(line);
    if (shown.length > EMPTY_RECENT_MAX) {
      const all = document.createElement('button');
      all.type = 'button';
      all.className = 'empty-list-all';
      all.textContent = '全部 ' + shown.length;
      all.title = isStudy ? '查看已添加 / 最近打开的学习目录' : '查看已打开 / 最近打开的全部项目';
      all.onclick = event => { event.stopPropagation(); openMenu(all); };
      head.appendChild(all);
    }
    box.appendChild(head);
    if (!shown.length) {
      const none = document.createElement('div');
      none.className = 'empty-list-none';
      none.innerHTML =
        `<span class="empty-none-ic" aria-hidden="true">${isStudy ? EMPTY_VIDEO_IC : EMPTY_DROP_IC}</span>` +
        `<span class="empty-none-tx"><span class="empty-none-title">暂无最近记录</span></span>`;
      box.appendChild(none);
      return;
    }
    const list = document.createElement('div');
    list.className = 'empty-list';
    for (const pr of shown.slice(0, EMPTY_RECENT_MAX)) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'empty-item' + (pr === root ? ' active' : '');
      row.title = pr;
      const ic = document.createElement('span');
      ic.className = 'empty-item-ic';
      ic.setAttribute('aria-hidden', 'true');
      ic.innerHTML = EMPTY_FOLDER_IC; // 图标由常量控制，无用户输入拼接
      const nm = document.createElement('span');
      nm.className = 'empty-item-name';
      nm.textContent = projectLabel(pr, shown);
      const dir = document.createElement('span');
      dir.className = 'empty-item-dir';
      dir.textContent = pr.replace(/[\\/][^\\/]*$/, '') || pr; // 父目录（超长自动省略）
      const go = document.createElement('span');
      go.className = 'empty-item-go';
      go.setAttribute('aria-hidden', 'true');
      go.innerHTML = EMPTY_GO_IC;
      row.appendChild(ic);
      row.appendChild(nm);
      row.appendChild(dir);
      row.appendChild(go);
      row.onclick = () => (isStudy ? openStudyProject(pr) : openProject(pr));
      list.appendChild(row);
    }
    box.appendChild(list);
    if (shown.length > EMPTY_RECENT_MAX) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'empty-more';
      more.textContent = '还有 ' + (shown.length - EMPTY_RECENT_MAX) + ' 个…';
      more.onclick = event => { event.stopPropagation(); openMenu(more); };
      box.appendChild(more);
    }
  }

  // 点击进入检索，移入只展示；悬停不能把正在编辑的焦点抢走。
  let projMenuTimer = null, projMenuState = null;
  const projectMenuCurrent = state => !!state && projMenuState === state && state.input.isConnected && state.menu.contains(state.input) && !state.menu.classList.contains('hidden');
  function closeProjMenuNow(restore = false) {
    clearTimeout(projMenuTimer);
    const state = projMenuState; projMenuState = null;
    state?.cleanup?.();
    if (!state?.input.isConnected) return;
    state.menu.classList.add('hidden'); state.menu.classList.remove('project-picker');
    if (restore) (state.anchor.isConnected ? state.anchor : document.querySelector('.proj-all') || document.getElementById('btn-open')).focus();
  }
  function showProjMenu(anchor, focusInput = false, onOpened) {
    clearTimeout(projMenuTimer);
    if (projectMenuCurrent(projMenuState)) { if (focusInput) projMenuState.input.focus(); return; }
    projMenuState?.cleanup?.(); projMenuState = null;
    const isStudy = spaceMode === 'study';
    const isBookshelf = spaceMode === 'bookshelf';
    const menu = document.getElementById('ctx-menu'); menu.replaceChildren(); menu.classList.add('project-picker');
    const input = document.createElement('input'); input.id = 'project-filter'; input.type = 'search';
    input.placeholder = isStudy ? '搜索学习目录或路径…' : isBookshelf ? '搜索书库目录或路径…' : '搜索项目或路径…';
    input.setAttribute('aria-label', isStudy ? '搜索全部学习目录' : isBookshelf ? '搜索全部书库目录' : '搜索全部项目');
    const search = document.createElement('div'); search.className = 'project-picker-search';
    search.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5l3 3"/></svg>'; search.append(input);
    const status = document.createElement('p'); status.className = 'project-picker-status'; status.setAttribute('role', 'status');
    const setStatus = (text, { visible = false, error = false } = {}) => {
      status.textContent = text;
      status.classList.toggle('is-visible', visible);
      status.classList.toggle('is-error', error);
    };
    const list = document.createElement('div'); list.className = 'project-picker-list';
    const state = { menu, input, anchor, status, list, selected: null, paths: [], composing: false, busy: false };
    projMenuState = state; menu.append(search, status, list);
    const footer = document.createElement('div'); footer.className = 'project-picker-footer'; menu.append(footer);
    const actions = document.createElement('div'); actions.className = 'project-picker-actions'; footer.append(actions);
    const ACTION_ICONS = {
      open: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 12.5V4h4l1.2 1.6H13V8M2 12.5l2.3-5h10l-2.1 5z"/></svg>',
      create: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.8 4h4l1.2 1.6h7.2v6.9a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z"/><path d="M8 8.2v3.4M6.3 9.9h3.4"/></svg>',
      copy: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="8" height="8" rx="1.2"/><path d="M10.8 3.2H3.8a1 1 0 0 0-1 1v7"/></svg>',
      explorer: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5L7.5 8.5"/><path d="M12.5 9v4a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h4"/></svg>',
      close: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6"/></svg>',
    };
    const action = (label, run, icon = '', extraClass = '') => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'project-picker-action' + (extraClass ? ' ' + extraClass : '');
      if (icon) button.innerHTML = icon;
      const text = document.createElement('span');
      text.textContent = label;
      button.append(text);
      button.onclick = run;
      actions.append(button);
    };
    if (isStudy) {
      action('打开学习目录…', async () => { closeProjMenuNow(); if (await openStudyFolder()) onOpened?.(); }, ACTION_ICONS.open, 'primary');
      action('新建学习目录…', async () => { closeProjMenuNow(true); if (await createStudyProject()) onOpened?.(); }, ACTION_ICONS.create);
    } else if (isBookshelf) {
      action('添加书库目录…', async () => { closeProjMenuNow(); if (await openBookshelfFolder()) onOpened?.(); }, ACTION_ICONS.open, 'primary');
    } else {
      action('打开项目…', async () => { closeProjMenuNow(); if (await openFolder()) onOpened?.(); }, ACTION_ICONS.open, 'primary');
      action('新建项目…', async () => { closeProjMenuNow(true); if (await createProject()) onOpened?.(); }, ACTION_ICONS.create);
    }
    function markSelection(scroll = false) {
      for (const button of list.querySelectorAll('[data-project-open]')) {
        const selected = button.dataset.projectOpen === state.selected;
        button.classList.toggle('sel', selected);
        if (selected && scroll) button.closest('.project-picker-row')?.scrollIntoView?.({ block: 'nearest' });
      }
    }
    async function accept(p) {
      if (!projectMenuCurrent(state) || state.busy || !state.paths.includes(p)) return;
      const query = input.value;
      state.busy = true; setStatus('正在打开：' + p, { visible: true });
      // 项目按钮保留Tab与焦点；原生disabled会在失败时把当前键盘位置丢到body。
      list.querySelectorAll('button').forEach(button => { if (button.dataset.projectOpen) button.setAttribute('aria-disabled', 'true'); else button.disabled = true; });
      let failureMessage = '';
      try {
        const opened = await (isStudy ? openStudyProject(p) : isBookshelf ? openBookshelfLibrary(p) : openProject(p));
        if (!projectMenuCurrent(state)) return;
        if (opened) {
          closeProjMenuNow();
          if (onOpened) onOpened();
          else document.querySelector('#project-bar .proj-btn.active')?.focus();
        } else {
          failureMessage = isStudy ? '未切换学习目录：原目录和标签已保留' : isBookshelf ? '未切换书库目录：原书库已保留' : '未切换项目：原项目和标签已保留';
        }
      } catch { failureMessage = isStudy ? '未切换学习目录：原目录和标签已保留' : isBookshelf ? '未切换书库目录：原书库已保留' : '未切换项目：原项目和标签已保留'; /* 项目队列已经汇报错误。 */ }
      finally {
        state.busy = false;
        if (projectMenuCurrent(state)) {
          if (input.value !== query) render();
          else {
            if (failureMessage) setStatus(failureMessage, { visible: true, error: true });
            else setStatus(projectResultCount(query, state.paths.length));
            list.querySelectorAll('button').forEach(button => { button.removeAttribute('aria-disabled'); button.disabled = false; });
          }
        }
      }
    }
    function projectResultCount(query, count) {
      const noun = isStudy ? '个学习目录' : isBookshelf ? '个书库目录' : '个项目';
      return query.trim() ? count + ' 个匹配项' : count + ' ' + noun + ' · 按名称或路径搜索';
    }
    function makeRowAction(icon, label, title, onClick, extraClass = '') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'project-picker-icon-btn' + (extraClass ? ' ' + extraClass : '');
      btn.title = title;
      btn.setAttribute('aria-label', title);
      btn.innerHTML = icon;
      const sr = document.createElement('span');
      sr.className = 'sr-only';
      sr.textContent = label;
      btn.append(sr);
      btn.onclick = event => { event.stopPropagation(); onClick(); };
      return btn;
    }
    function render() {
      if (state.busy) return;
      list.replaceChildren(); const needle = input.value.trim().toLocaleLowerCase().replace(/\\/g, '/');
      const curList = isStudy ? studyProjects : isBookshelf ? bookshelfLibraries : projects;
      const all = isStudy ? knownStudyProjects() : isBookshelf ? knownBookshelfLibraries() : knownDevProjects();
      const curRoot = isBookshelf ? getBookshelfRoot() : root;
      const opened = curList.map(p => p.path), openedKeys = new Set(opened.map(projectPathKey)), rootKey = projectPathKey(curRoot);
      const matched = all.filter(p => !needle || p.toLocaleLowerCase().replace(/\\/g, '/').includes(needle));
      state.paths = [...opened.filter(p => matched.includes(p)), ...matched.filter(p => !openedKeys.has(projectPathKey(p)))];
      if (!state.paths.includes(state.selected)) state.selected = state.paths[0] || null;
      setStatus(projectResultCount(needle, matched.length));
      const appendRows = (paths, isRecentGroup = false) => {
        for (const p of paths) {
          const isOpened = openedKeys.has(projectPathKey(p)), isCurrent = !!rootKey && projectPathKey(p) === rootKey;
          const label = projectLabel(p, all);
          const row = document.createElement('div');
          row.className = 'project-picker-row' + (isCurrent ? ' current' : '') + (isRecentGroup ? ' recent' : '');
          row.title = p;
          const button = document.createElement('button'); button.type = 'button'; button.className = 'ctx-item proj-item'; button.title = p; button.dataset.projectOpen = p;
          const dotSlot = document.createElement('span'); dotSlot.className = 'project-picker-dot-slot'; dotSlot.setAttribute('aria-hidden', 'true');
          if (isCurrent) { const dot = document.createElement('span'); dot.className = 'project-picker-dot'; dotSlot.append(dot); }
          const name = document.createElement('span'); name.className = 'proj-item-nm'; name.textContent = label;
          button.append(dotSlot, name); button.onclick = () => accept(p); button.onfocus = () => { state.selected = p; markSelection(); };
          const rowActions = document.createElement('span'); rowActions.className = 'project-picker-row-actions';
          rowActions.append(
            makeRowAction(ACTION_ICONS.copy, '复制路径', '复制路径：' + p, async () => {
              try {
                await navigator.clipboard.writeText(p);
                if (projectMenuCurrent(state)) setStatus('已复制路径：' + label, { visible: true });
              } catch {
                if (projectMenuCurrent(state)) {
                  setStatus('复制路径失败：' + p, { visible: true, error: true });
                  MI.toast('复制路径失败：' + p, 'err');
                }
              }
            }),
            makeRowAction(ACTION_ICONS.explorer, '在资源管理器中显示', '在资源管理器中显示：' + p, () => window.myIDE.shell.showInFolder(p))
          );
          if (isOpened) {
            const closeLabel = isStudy ? '移除学习目录' : isBookshelf ? '移除书库' : '关闭项目';
            rowActions.append(makeRowAction(ACTION_ICONS.close, closeLabel, closeLabel + '：' + label, () => {
              closeProjMenuNow();
              if (isStudy) removeStudyProject(p);
              else if (isBookshelf) removeBookshelfLibrary(p);
              else removeProject(p);
            }, 'proj-item-x'));
          }
          row.append(button, rowActions);
          list.append(row);
        }
      };
      const openedPaths = state.paths.filter(p => openedKeys.has(projectPathKey(p)));
      const recentList = state.paths.filter(p => !openedKeys.has(projectPathKey(p)));
      appendRows(openedPaths, false);
      if (recentList.length) {
        if (openedPaths.length) {
          const divider = document.createElement('div');
          divider.className = 'project-picker-divider';
          divider.textContent = '最近';
          list.append(divider);
        }
        appendRows(recentList, true);
      }
      if (!matched.length) {
        const empty = document.createElement('p'); empty.className = 'project-picker-empty'; empty.textContent = needle ? '没有匹配项目' : (isStudy ? '暂无学习目录，可先打开或新建文件夹。' : '暂无项目，可先打开文件夹。');
        const clear = document.createElement('button'); clear.type = 'button'; clear.textContent = '清空搜索';
        // 清空会移除当前按钮；树的共享菜单外部点击监听不能将这个旧目标误判为外部。
        clear.onclick = event => { event.stopPropagation(); input.value = ''; render(); input.focus(); }; empty.append(clear); list.append(empty);
      }
      markSelection();
    }
    input.oninput = render;
    input.addEventListener('compositionstart', () => { state.composing = true; });
    input.addEventListener('compositionend', () => { state.composing = false; render(); });
    // 在菜单内消费导航与取消；不能让全局Escape再关闭底层工作台面板。
    const onKey = event => {
      if (!projectMenuCurrent(state)) { menu.removeEventListener('keydown', onKey); return; }
      if (state.composing || event.isComposing || event.keyCode === 229) { if (event.key === 'Enter' || event.key === 'Escape') event.stopPropagation(); return; }
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); closeProjMenuNow(true); return; }
      if ((event.target === input || event.target.matches('[data-project-open]')) && ['ArrowDown','ArrowUp','Enter'].includes(event.key)) {
        event.preventDefault(); event.stopImmediatePropagation(); if (state.busy) return;
        if (event.key === 'Enter') { if (state.selected) accept(state.selected); return; }
        let index = state.paths.indexOf(state.selected);
        index = Math.max(0, Math.min(state.paths.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
        state.selected = state.paths[index] || null; markSelection(true);
        setStatus(state.selected ? '已选择：' + state.selected + '；按 Enter 打开' : '没有匹配项目');
        const selected = [...list.querySelectorAll('[data-project-open]')].find(button => button.dataset.projectOpen === state.selected);
        if (event.target !== input) selected?.focus();
        selected?.scrollIntoView?.({ block: 'nearest' });
      }
    };
    menu.addEventListener('keydown', onKey);
    const observer = new MutationObserver(() => { if (!input.isConnected) { if (projMenuState === state) { projMenuState = null; menu.classList.remove('project-picker'); } state.cleanup(); } });
    state.cleanup = () => { menu.removeEventListener('keydown', onKey); observer.disconnect(); };
    observer.observe(menu, { childList: true });
    menu.classList.remove('hidden'); render();
    const r = anchor.getBoundingClientRect(), box = menu.getBoundingClientRect();
    menu.style.left = Math.max(6, Math.min(r.left, window.innerWidth - box.width - 6)) + 'px';
    menu.style.top = Math.max(6, Math.min(r.bottom + 2, window.innerHeight - box.height - 6)) + 'px';
    if (focusInput) input.focus();
  }
  function hideProjMenu() {
    clearTimeout(projMenuTimer);
    const state = projMenuState;
    projMenuTimer = setTimeout(() => { if (projectMenuCurrent(state) && !state.menu.contains(document.activeElement)) closeProjMenuNow(); }, 200);
  }
  {
    const menu = document.getElementById('ctx-menu');
    if (menu) {
      menu.addEventListener('mouseenter', () => clearTimeout(projMenuTimer));
      menu.addEventListener('mouseleave', hideProjMenu);
    }
    document.addEventListener('mousedown', e => {
      const state = projMenuState;
      if (projectMenuCurrent(state) && !state.menu.contains(e.target) && !state.anchor.contains(e.target)) closeProjMenuNow();
    });
  }

  // 关闭项目（菜单里的 ✕ 共用一份实现）
  function removeProject(prPath) {
    projectIntent++;
    return queueProjectChange(async () => {
      if (prPath === root) {
        const next = projects.find((p) => p.path !== prPath);
        if (next && !await projectAvailable(next.path)) return false;
        if (!await saveBeforeLeaving()) return false;
        if (next && !await projectAvailable(next.path)) return false;
        if(!saveProjectState())return false;
        const sessionSidebar = { selected: getSidePanelTool() === 'sessions', collapsed: sideCollapsed };
        window.AiPanel?.beforeProjectChange?.(next?.path || '');
        Viewer.closeAll();
        if (next) await activateProject(next.path, sessionSidebar);
        else {
          devRoot = null;
          root = null;
          if(window.Bookshelf?.visible)Bookshelf.refresh();
          if (activeTool === 'browser') backToEditor();
          window.BrowserPanel?.setProject?.(null);
          window.StudyPanel?.onProjectChange?.(null);
          Viewer.syncEmptyState?.();
          MI.activeRoot = null;
          Tree.setRoot(null);
          NavigationHistory.reset(null);
          GitPanel.rootDir = null;
          if (window.GitLog) GitLog.setRoot(null);
          GitPanel.refresh();
          window.AiPanel?.onEditorProjectChange?.();
          await rememberActiveProject(null);
        }
      }
      projects = projects.filter((p) => p.path !== prPath);
      saveProjects();
      renderProjectBar();
      window.AiPanel?.onProjectsChange?.();
      renderEmptyRecent();
      return true;
    });
  }

  // ---------- 项目栏：平铺的项目按钮 + 「全部项目」入口 ----------
  // 为什么平铺、而不是收成一个「当前项目 ▾」：这排按钮的用途就是**一眼看到、一下点过去**。
  // 收成一个当前项目名之后，"我是谁"留下了、"切到别处"的能力没了 —— 那是砍功能换整洁。
  // 项目多了横向滚动（滚轮 / 右端淡出提示），顺序可拖拽调整。
  const SPACE_META = {
    dev: {
      label: '开发空间',
      openLabel: '打开项目目录…',
      icon: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5M9 3l-2 10"/></svg>',
    },
    bookshelf: {
      label: '阅读空间',
      openLabel: '添加本地书库目录…',
      icon: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5C5.8 2.1 3.5 2 1.5 2.8v10C3.6 12 5.8 12.2 8 13.5c2.2-1.3 4.4-1.5 6.5-.7v-10C12.5 2 10.2 2.1 8 3.5zM8 3.5v10"/></svg>',
    },
    study: {
      label: '学习空间',
      openLabel: '打开学习目录…',
      icon: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.8" width="12" height="10.4" rx="1.6"/><path d="M6.4 5.7l4.2 2.3-4.2 2.3z"/></svg>',
    },
    browser: {
      label: '浏览器空间',
      openLabel: '新建标签页',
      openIcon: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>',
      icon: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.6"/><path d="M2.4 8h11.2M8 2.4c1.8 2 1.8 9.2 0 11.2M8 2.4c-1.8 2-1.8 9.2 0 11.2"/></svg>',
    },
  };

  let browserReturnSpace = null;

  function closeSpaceMenu() {
    const menu = document.getElementById('space-switcher-menu');
    const btn = document.getElementById('btn-space-switcher');
    if (menu) menu.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
    window.ToolStrip?.autoHide?.checkTop?.();
    window.BrowserPanel?.syncOverlay?.();
  }

  function switchSpace(target) {
    closeSpaceMenu();
    if (target === 'bookshelf') return enterBookshelfSpace();
    if (target === 'study') return enterStudySpace();
    if (target === 'browser') return enterBrowserSpace({ fromSpace: null });
    if (target === 'dev') {
      if (spaceMode === 'browser') return leaveBrowserSpace({ targetSpace: 'dev' });
      if (spaceMode === 'bookshelf') return leaveBookshelfSpace({ forceDev: true });
      if (spaceMode === 'study') return leaveStudySpace();
      return Promise.resolve(true);
    }
    return Promise.resolve(false);
  }

  function syncSpaceChrome() {
    const isStudy = spaceMode === 'study';
    const isBookshelf = spaceMode === 'bookshelf';
    const isBrowser = spaceMode === 'browser';
    const inSpace = isStudy || isBookshelf || isBrowser;
    const badge = document.getElementById('space-mode-badge');
    if (badge) {
      badge.hidden = !inSpace;
      badge.textContent = isBookshelf ? '阅读空间' : isBrowser ? '浏览器空间' : '学习空间';
    }
    const leaveBtn = document.getElementById('btn-leave-study');
    if (leaveBtn) leaveBtn.hidden = !inSpace;
    const bar = document.getElementById('project-bar');
    if (bar) bar.title = isStudy ? '已打开的学习目录，点击切换' : isBookshelf ? '已添加的书库目录，点击切换' : '已打开的项目，点击切换';
    const meta = SPACE_META[spaceMode] || SPACE_META.dev;
    const swIc = document.getElementById('space-sw-ic');
    const swLbl = document.getElementById('space-sw-label');
    const swOpenIc = document.getElementById('space-sw-open-ic');
    const swOpenLbl = document.getElementById('space-sw-open-label');
    if (swIc) swIc.innerHTML = meta.icon;
    if (swLbl) swLbl.textContent = meta.label;
    if (swOpenIc) {
      swOpenIc.innerHTML = meta.openIcon || '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 12.5V4h4l1.2 1.6H13V8M2 12.5l2.3-5h10l-2.1 5z"/></svg>';
    }
    if (swOpenLbl) swOpenLbl.textContent = meta.openLabel;
    document.querySelectorAll('#space-switcher-menu [data-switch-space]').forEach((item) => {
      const on = item.dataset.switchSpace === spaceMode;
      item.classList.toggle('active', on);
      item.setAttribute('aria-checked', String(on));
    });
    document.querySelectorAll('#sb-space-dock [data-switch-space]').forEach((btn) => {
      const on = btn.dataset.switchSpace === spaceMode;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', String(on));
    });
    const retBtn = document.getElementById('bw-return-space');
    if (retBtn) {
      const showRet = isBrowser && !!browserReturnSpace && browserReturnSpace !== 'browser';
      retBtn.hidden = !showRet;
      if (showRet) {
        const retLbl = browserReturnSpace === 'study' ? '← 返回学习' : browserReturnSpace === 'bookshelf' ? '← 返回阅读' : '← 返回开发';
        retBtn.textContent = retLbl;
        retBtn.title = '一键返回上一个空间';
      }
    }
    syncActionButtonsRef?.();
  }

  function renderProjectBar() {
    syncSpaceChrome();
    const bar = document.getElementById('project-bar');
    if (!bar) return;
    const wrap = bar.parentElement; // #project-bar-wrap
    bar.innerHTML = '';
    // 「全部项目」入口（图标 + 数量）：平铺只看得到"已打开"的项目，
    // "最近打开过但已经不在列表里"的只能靠它找回 —— 两个入口分工不同，不是重复按钮。
    if (wrap) {
      const stale = wrap.querySelector('.proj-all');
      if (stale) stale.remove();
    }
    if (spaceMode === 'study') {
      const knownStudy = knownStudyProjects();
      if (wrap && (studyProjects.length > 0 || knownStudy.length > 0)) {
        const all = document.createElement('button');
        all.type = 'button';
        all.className = 'proj-all';
        all.innerHTML = PROJ_LIST_IC + '<span class="proj-all-n">' + studyProjects.length + '</span>';
        const curName = root ? (root.split(/[\\/]/).pop() || root) : '未选目录';
        all.title = '全部学习目录（已添加 ' + studyProjects.length + ' 个，当前：' + curName + '）\n点击或移入：快速切换 / 重新打开最近学习目录';
        all.onmouseenter = () => showProjMenu(all);
        all.onmouseleave = hideProjMenu;
        all.setAttribute('aria-label', '全部学习目录：搜索与切换');
        all.onclick = (e) => { e.stopPropagation(); showProjMenu(all, true); };
        wrap.insertBefore(all, bar);
      }
      for (const pr of studyProjects) {
        const btn = document.createElement('button');
        const isAct = !!root && projectPathKey(pr.path) === projectPathKey(root);
        btn.className = 'proj-btn' + (isAct ? ' active' : '');
        btn.title = pr.path;
        btn.dataset.path = pr.path;
        const nm = document.createElement('span');
        nm.textContent = projectLabel(pr.path, knownStudy);
        btn.appendChild(nm);
        const x = document.createElement('span');
        x.className = 'proj-close';
        x.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>';
        x.setAttribute('aria-label', '移除学习目录');
        x.title = '移除学习目录';
        x.onclick = (e) => { e.stopPropagation(); void removeStudyProject(pr.path); };
        btn.appendChild(x);
        btn.onclick = () => { void openStudyProject(pr.path); };
        btn.oncontextmenu = (e) => {
          e.preventDefault();
          e.stopPropagation();
          closeProjMenuNow();
          const menu = document.getElementById('ctx-menu');
          menu.innerHTML = '';
          const mk = (label, fn, danger) => {
            const d = document.createElement('div');
            d.className = 'ctx-item' + (danger ? ' danger' : '');
            d.textContent = label;
            d.onclick = () => { menu.classList.add('hidden'); fn(); };
            menu.appendChild(d);
          };
          if (!isAct) mk('📂 打开此学习目录', () => { void openStudyProject(pr.path); });
          mk('📋 复制完整路径', () => { navigator.clipboard.writeText(pr.path); });
          mk('🗂 在资源管理器中显示', () => window.myIDE.shell.showInFolder(pr.path));
          mk('✕ 从学习栏移除' + (isAct ? '（当前）' : ''), () => { void removeStudyProject(pr.path); }, true);
          menu.classList.remove('hidden');
          const mw = menu.offsetWidth, mh = menu.offsetHeight;
          menu.style.left = Math.min(e.clientX, window.innerWidth - mw - 8) + 'px';
          menu.style.top = Math.min(e.clientY, window.innerHeight - mh - 8) + 'px';
        };
        bar.appendChild(btn);
      }
      const noneBtn = document.createElement('button');
      noneBtn.type = 'button';
      noneBtn.className = 'proj-btn study-none-btn' + (!root ? ' active' : '');
      noneBtn.title = '仅看视频（不绑定本地学习目录）';
      noneBtn.textContent = '未选目录（仅视频）';
      noneBtn.onclick = () => { void clearStudyProject(); };
      bar.appendChild(noneBtn);

      const newBtn = document.createElement('button');
      newBtn.type = 'button';
      newBtn.className = 'proj-btn study-create-btn';
      newBtn.title = '新建学习目录';
      newBtn.textContent = '+ 新建';
      newBtn.onclick = () => { void createStudyProject(); };
      bar.appendChild(newBtn);

      const act = bar.querySelector('.proj-btn.active');
      if (act) {
        const br = bar.getBoundingClientRect();
        const ar = act.getBoundingClientRect();
        const relLeft = ar.left - br.left;
        const overflowRight = relLeft + ar.width - bar.clientWidth;
        if (relLeft < -1) bar.scrollLeft = Math.max(0, bar.scrollLeft + relLeft);
        else if (overflowRight > 1) bar.scrollLeft += overflowRight;
      }
      updateProjBarOverflow();
      return;
    }
    if (spaceMode === 'bookshelf') {
      const knownLibs = knownBookshelfLibraries();
      const activeLib = getBookshelfRoot();
      if (wrap && (bookshelfLibraries.length > 0 || knownLibs.length > 0)) {
        const all = document.createElement('button');
        all.type = 'button';
        all.className = 'proj-all';
        all.innerHTML = PROJ_LIST_IC + '<span class="proj-all-n">' + bookshelfLibraries.length + '</span>';
        const curName = activeLib ? (activeLib.split(/[\\/]/).pop() || activeLib) : '未选书库';
        all.title = '全部书库目录（已添加 ' + bookshelfLibraries.length + ' 个，当前：' + curName + '）\n点击或移入：快速切换书库';
        all.onmouseenter = () => showProjMenu(all);
        all.onmouseleave = hideProjMenu;
        all.setAttribute('aria-label', '全部书库目录：搜索与切换');
        all.onclick = (e) => { e.stopPropagation(); showProjMenu(all, true); };
        wrap.insertBefore(all, bar);
      }
      for (const lib of bookshelfLibraries) {
        const btn = document.createElement('button');
        const isAct = !!activeLib && projectPathKey(lib.path) === projectPathKey(activeLib);
        btn.className = 'proj-btn' + (isAct ? ' active' : '');
        btn.title = lib.path;
        btn.dataset.path = lib.path;
        const nm = document.createElement('span');
        nm.textContent = projectLabel(lib.path, knownLibs);
        btn.appendChild(nm);
        const x = document.createElement('span');
        x.className = 'proj-close';
        x.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>';
        x.setAttribute('aria-label', '移除书库');
        x.title = '从书库栏移除（不删文件）';
        x.onclick = (e) => { e.stopPropagation(); void removeBookshelfLibrary(lib.path); };
        btn.appendChild(x);
        btn.onclick = () => { void openBookshelfLibrary(lib.path); };
        btn.oncontextmenu = (e) => {
          e.preventDefault();
          e.stopPropagation();
          closeProjMenuNow();
          const menu = document.getElementById('ctx-menu');
          menu.innerHTML = '';
          const mk = (label, fn, danger) => {
            const d = document.createElement('div');
            d.className = 'ctx-item' + (danger ? ' danger' : '');
            d.textContent = label;
            d.onclick = () => { menu.classList.add('hidden'); fn(); };
            menu.appendChild(d);
          };
          if (!isAct) mk('📂 切换到此书库', () => { void openBookshelfLibrary(lib.path); });
          mk('📋 复制完整路径', () => { navigator.clipboard.writeText(lib.path); });
          mk('🗂 在资源管理器中显示', () => window.myIDE.shell.showInFolder(lib.path));
          mk('✕ 从书库栏移除' + (isAct ? '（当前）' : ''), () => { void removeBookshelfLibrary(lib.path); }, true);
          menu.classList.remove('hidden');
          const mw = menu.offsetWidth, mh = menu.offsetHeight;
          menu.style.left = Math.min(e.clientX, window.innerWidth - mw - 8) + 'px';
          menu.style.top = Math.min(e.clientY, window.innerHeight - mh - 8) + 'px';
        };
        bar.appendChild(btn);
      }
      const addLibBtn = document.createElement('button');
      addLibBtn.type = 'button';
      addLibBtn.className = 'proj-btn study-create-btn';
      addLibBtn.title = '添加或切换书库文件夹';
      addLibBtn.textContent = '+ 添加书库';
      addLibBtn.onclick = () => { void openBookshelfFolder(); };
      bar.appendChild(addLibBtn);

      const act = bar.querySelector('.proj-btn.active');
      if (act) {
        const br = bar.getBoundingClientRect();
        const ar = act.getBoundingClientRect();
        const relLeft = ar.left - br.left;
        const overflowRight = relLeft + ar.width - bar.clientWidth;
        if (relLeft < -1) bar.scrollLeft = Math.max(0, bar.scrollLeft + relLeft);
        else if (overflowRight > 1) bar.scrollLeft += overflowRight;
      }
      updateProjBarOverflow();
      return;
    }
    if (!projects.length || !wrap) { updateProjBarOverflow(); return; }
    const all = document.createElement('button');
    all.type = 'button';
    all.className = 'proj-all';
    all.innerHTML = PROJ_LIST_IC + '<span class="proj-all-n">' + projects.length + '</span>';
    const curName = root ? (root.split(/[\\/]/).pop() || root) : '未打开';
    all.title = '全部项目（已打开 ' + projects.length + ' 个，当前：' + curName + '）\n'
      + '点击或移入：快速切换 / 重新打开之前的项目';
    // hover 自动弹出（不知道可以点也能发现），点一下也开
    all.onmouseenter = () => showProjMenu(all);
    all.onmouseleave = hideProjMenu;
    all.setAttribute('aria-label', '全部项目：搜索与切换');
    all.onclick = (e) => { e.stopPropagation(); showProjMenu(all, true); };
    wrap.insertBefore(all, bar);

    for (const pr of projects) {
      const btn = document.createElement('button');
      btn.className = 'proj-btn' + (pr.path === root ? ' active' : '');
      btn.title = pr.path;
      btn.draggable = true;
      btn.dataset.path = pr.path;
      const nm = document.createElement('span');
      nm.textContent = projectLabel(pr.path);
      btn.appendChild(nm);
      // ✕ 关闭项目（右键菜单保留完整动作）
      const x = document.createElement('span');
      x.className = 'proj-close';
      x.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>';
      x.setAttribute('aria-label', '移除项目');
      x.title = '移除项目';
      const doRemove = () => removeProject(pr.path);
      x.onclick = (e) => { e.stopPropagation(); doRemove(); };
      btn.appendChild(x);
      btn.onclick = () => openProject(pr.path);
      // 右键弹菜单（不再是直接关闭 —— 误触右键曾把项目一个个删光）
      btn.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeProjMenuNow();
        const menu = document.getElementById('ctx-menu');
        menu.innerHTML = '';
        const mk = (label, fn, danger) => {
          const d = document.createElement('div');
          d.className = 'ctx-item' + (danger ? ' danger' : '');
          d.textContent = label;
          d.onclick = () => { menu.classList.add('hidden'); fn(); };
          menu.appendChild(d);
        };
        if (pr.path !== root) mk('📂 打开此项目', () => openProject(pr.path));
        mk('📋 复制完整路径', () => {
          navigator.clipboard.writeText(pr.path);
        });
        mk('🗂 在资源管理器中显示', () => window.myIDE.shell.showInFolder(pr.path));
        mk('✕ 关闭项目' + (pr.path === root ? '（当前）' : ''), () => doRemove(), true);
        menu.classList.remove('hidden');
        const mw = menu.offsetWidth, mh = menu.offsetHeight;
        menu.style.left = Math.min(e.clientX, window.innerWidth - mw - 8) + 'px';
        menu.style.top = Math.min(e.clientY, window.innerHeight - mh - 8) + 'px';
      };
      // 拖拽排序（PyCharm 项目栏习惯；dragover 中 getData 恒为空 → 用模块级变量记录源）
      btn.addEventListener('dragstart', (e) => {
        projDragPath = pr.path;
        try { e.dataTransfer.setData('text/proj-path', pr.path); } catch {}
        e.dataTransfer.effectAllowed = 'move';
        btn.classList.add('dragging');
      });
      btn.addEventListener('dragover', (e) => {
        e.preventDefault();
        const src = projDragPath;
        if (!src || src === pr.path) return;
        const srcEl = [...bar.querySelectorAll('.proj-btn')].find((b) => b.dataset.path === src);
        if (!srcEl || srcEl === btn) return;
        const r = btn.getBoundingClientRect();
        bar.insertBefore(srcEl, e.clientX < r.left + r.width / 2 ? btn : btn.nextSibling);
      });
      // 顺序固化放 dragend（必然触发）：曾放在 drop 里，拖到空白处释放不触发 drop
      // → DOM 已变而 projects 未变，切换项目重渲染时排序弹回原样
      btn.addEventListener('dragend', () => {
        btn.classList.remove('dragging');
        projDragPath = null;
        const order = [...bar.querySelectorAll('.proj-btn')].map((b) => b.dataset.path).filter(Boolean);
        if (order.length !== projects.length) return; // 防御：DOM 与数据不一致时不写
        if (projects.every((p, i) => order[i] === p.path)) return; // 顺序未变
        projects.sort((a, b) => order.indexOf(a.path) - order.indexOf(b.path));
        saveProjects();
        renderProjectBar();
      });
      bar.appendChild(btn);
    }
    // 渲染后把当前项目按钮滚入可视区：新开项目在末尾，曾被截断看不到、点不到 ✕
    // ⚠ 必须用 getBoundingClientRect 差值算「相对滚动容器」的位置：
    //   offsetLeft 是相对 offsetParent（这里是 body）的坐标，直接拿来跟 scrollLeft 比较会把
    //   工具栏左侧（打开项目按钮 + 全部项目入口）的宽度算进去 → 滚到错误位置，当前项目反而被藏起来
    const act = bar.querySelector('.proj-btn.active');
    if (act) {
      const br = bar.getBoundingClientRect();
      const ar = act.getBoundingClientRect();
      const relLeft = ar.left - br.left;              // 相对可视区左边缘
      const overflowRight = relLeft + ar.width - bar.clientWidth;
      if (relLeft < -1) bar.scrollLeft = Math.max(0, bar.scrollLeft + relLeft); // 左侧被滚出去了 → 拉回来
      else if (overflowRight > 1) bar.scrollLeft += overflowRight;              // 右侧被截断 → 顶到可见
    }
    updateProjBarOverflow();
  }

  // 项目栏溢出提示：右侧显示淡出，提示「后面还有项目」（配合滚轮横向滚动）
  function updateProjBarOverflow() {
    const bar = document.getElementById('project-bar');
    if (!bar) return;
    const hiddenRight = bar.scrollWidth - bar.clientWidth - bar.scrollLeft > 1;
    bar.classList.toggle('scroll-r', bar.scrollWidth > bar.clientWidth + 1 && hiddenRight);
  }
  let projectChangeQueue = Promise.resolve();
  let projectIntent = 0;
  function queueProjectChange(fn) {
    // 双击不同项目时，后一请求必须等前一项目的保存与恢复完成，不能交错 closeAll。
    const pending = projectChangeQueue.then(fn);
    projectChangeQueue = pending.catch((e) => {
      MI.toast('项目操作失败: ' + String((e && e.message) || e), 'err');
    });
    return pending;
  }

  async function saveBeforeLeaving() {
    try{await window.Reader?.sync?.();}catch(error){MI.toast("阅读记录尚未保存："+error.message,"err");return false;}
    const result = await Viewer.saveAllDirty();
    if (result.ok) return true;
    MI.toast('当前项目仍有未保存的修改，已保留标签；请按 Ctrl+S 保存成功后重试', 'err');
    return false;
  }
  function saveProjectState() {
    const browserSaved=window.BrowserPanel?.saveTabs?.(true);
    if(browserSaved?.ok===false)return false;
    const result=Session.saveNow();
    if (result?.ok === false) {
      if (!result.notified) MI.toast('项目状态未保存，已保留当前标签和页面；请重试后再切换', 'err');
      return false;
    }
    return true;
  }

  function notifyMainSpace(nextSpace) {
    try { void window.myIDE?.app?.setSpace?.(nextSpace); } catch {}
  }

  function openProject(p, refreshCurrent = false) {
    projectIntent++;
    return queueProjectChange(async () => {
      if (spaceMode === 'dev' && p === root && !refreshCurrent) return true;
      if (!await projectAvailable(p)) return false;
      const wasOtherSpace = spaceMode !== 'dev';
      const wasStudy = spaceMode === 'study';
      const prevTool = activeTool;
      if (wasOtherSpace) {
        if (wasStudy) {
          try { if (window.StudyPanel?.getState?.().centerStageMode) await window.StudyPanel.setCenterStageMode(false); } catch {}
          try { window.StudyPanel?.syncVisible?.(false, { force: true }); } catch {}
          try { await window.StudyPanel?.pauseIfNotPopout?.(); } catch {}
          try { await window.StudyPanel?.flushPersistence?.(); } catch {}
          Viewer.swapWorkspace?.('dev');
          root = devRoot;
          MI.activeRoot = devRoot;
        }
        if (spaceMode === 'bookshelf') {
          try { await window.Reader?.sync?.(); } catch {}
          if (window.ReadingSpace) window.ReadingSpace.leave();
          else window.Bookshelf?.hide?.();
        }
        if (spaceMode === 'browser') {
          browserReturnSpace = null;
          if (window.BrowserPanel?.visible) BrowserPanel.hide();
          window.BrowserPanel?.setTabScope?.('dev');
        }
        spaceMode = 'dev';
        delete document.body.dataset.appSpace;
        notifyMainSpace('dev');
        browserReturn = null;
        if (prevTool === 'browser' && window.BrowserPanel?.visible) BrowserPanel.hide();
      }
      if (p === devRoot && !refreshCurrent && wasOtherSpace) {
        renderProjectBar();
        renderToolStrip();
        renderEmptyRecent();
        return true;
      }
      if (!await saveBeforeLeaving()) return false;
      // 保存可能等待很久；目录在这期间失效时，仍不能先清空旧标签。
      if (!await projectAvailable(p)) return false;
      if (root && !saveProjectState()) return false; // 保存失败时保留当前视图，不能先关标签再离开。
      const sessionSidebar = !wasOtherSpace && (root || sideTool === 'sessions')
        ? { selected: getSidePanelTool() === 'sessions', collapsed: sideCollapsed }
        : null;
      window.AiPanel?.beforeProjectChange?.(p);
      if (p !== devRoot || refreshCurrent) Viewer.closeAll();
      await activateProject(p, sessionSidebar, { skipStudySync: true });
      return true;
    });
  }

  async function applyStudyRoot(nextPath, { reloadSession = true, reloadStudy = true } = {}) {
    const clean = nextPath ? String(nextPath) : '';
    studyRoot = clean;
    studyInitialized = true;
    saveStudyActiveRoot(clean);
    root = clean || null;
    MI.activeRoot = root;
    window.BrowserPanel?.setProject?.(root);
    Viewer.syncEmptyState?.();
    window.Shortcuts?.invalidateContext?.();
    if (window.MdEditor?.invalidateWikiIndex) MdEditor.invalidateWikiIndex();

    if (root) {
      addStudyProject(root);
      pushStudyRecent(root);
      if (reloadSession) await Session.restore();
      activeTool = isMainOnlyActive() ? activeTool : 'study';
      sideTool = 'study';
      sideCollapsed = false;
      try { await window.myIDE.fs.watch?.(root); } catch {}
    } else {
      activeTool = isMainOnlyActive() ? activeTool : 'study';
      sideTool = 'study';
      sideCollapsed = false;
    }
    renderToolStrip();
    if (reloadStudy) await window.StudyPanel?.onStudyScopeChange?.(root || '');
    window.StudyPanel?.refreshDirCard?.();
    renderProjectBar();
    renderToolStrip();
    renderEmptyRecent();
    requestAnimationFrame(() => window.StudyPanel?.syncDockBounds?.());
  }

  // 零侵入独立学习空间：进入/离开不关闭开发代码标签、不覆盖开发目录、不触发 Tree/Git 重建、不打断右侧 AI 对话
  function enterStudySpace() {
    projectIntent++;
    return queueProjectChange(async () => {
      if (spaceMode === 'study') {
        if (document.body.classList.contains('sidebar-collapsed')) toggleSidebar(false);
        sideTool = 'study';
        sideCollapsed = false;
        if (!isMainOnlyActive()) activeTool = 'study';
        window.StudyPanel?.refreshDirCard?.();
        renderProjectBar();
        renderToolStrip();
        return true;
      }
      if (spaceMode === 'dev') {
        lastDevSnapshot = {
          root: devRoot,
          activeTool,
          sideTool,
          sideCollapsed,
        };
      } else if (spaceMode === 'browser') {
        browserReturnSpace = null;
      } else if (spaceMode === 'bookshelf') {
        try { await window.Reader?.sync?.(); } catch {}
        if (window.ReadingSpace) window.ReadingSpace.leave();
        else window.Bookshelf?.hide?.();
        if (bookshelfReturnSnap.prevSpace === 'dev') {
          lastDevSnapshot = {
            root: devRoot,
            activeTool: bookshelfReturnSnap.activeTool,
            sideTool: bookshelfReturnSnap.sideTool,
            sideCollapsed: bookshelfReturnSnap.sideCollapsed,
          };
        }
      }
      if (window.BrowserPanel?.visible) BrowserPanel.hide();
      window.BrowserPanel?.setTabScope?.('dev');
      const prevTool = activeTool;
      Viewer.swapWorkspace?.('study');
      if (prevTool && prevTool !== 'study') applyToolChange(prevTool, 'study');
      spaceMode = 'study';
      document.body.dataset.appSpace = 'study';
      notifyMainSpace('study');
      if (document.body.classList.contains('sidebar-collapsed')) {
        document.body.classList.remove('sidebar-collapsed');
      }
      browserReturn = null;
      activeTool = 'study';
      sideTool = 'study';
      sideCollapsed = false;

      if (!studyInitialized) {
        let nextStudyRoot = loadStudyActiveRoot();
        if (nextStudyRoot) {
          try {
            const check = await window.myIDE.fs.inspectDirectory(nextStudyRoot);
            if (!check?.ok) nextStudyRoot = '';
          } catch { nextStudyRoot = ''; }
        }
        await applyStudyRoot(nextStudyRoot, { reloadSession: !!nextStudyRoot, reloadStudy: true });
      } else {
        root = studyRoot || null;
        MI.activeRoot = root;
        Viewer.syncEmptyState?.();
        window.Shortcuts?.invalidateContext?.();
        window.StudyPanel?.refreshDirCard?.();
        renderProjectBar();
        renderToolStrip();
        renderEmptyRecent();
        requestAnimationFrame(() => window.StudyPanel?.syncDockBounds?.());
      }
      return true;
    });
  }

  function leaveStudySpace({ targetTool = null } = {}) {
    projectIntent++;
    return queueProjectChange(async () => {
      if (spaceMode !== 'study') {
        if (targetTool) showTool(targetTool);
        return true;
      }
      try { if (window.StudyPanel?.getState?.().centerStageMode) await window.StudyPanel.setCenterStageMode(false); } catch {}
      try { window.StudyPanel?.syncVisible?.(false, { force: true }); } catch {}
      try { await window.StudyPanel?.pauseIfNotPopout?.(); } catch {}
      try { await window.StudyPanel?.flushPersistence?.(); } catch {}
      const prevTool = activeTool;
      if (prevTool && prevTool !== 'study') applyToolChange(prevTool, null);

      Viewer.swapWorkspace?.('dev');
      spaceMode = 'dev';
      delete document.body.dataset.appSpace;
      notifyMainSpace('dev');
      browserReturn = null;
      root = devRoot;
      MI.activeRoot = devRoot;
      Viewer.syncEmptyState?.();
      window.Shortcuts?.invalidateContext?.();

      if (targetTool) {
        showTool(targetTool);
      } else {
        const snapTool = lastDevSnapshot.activeTool;
        const snapSide = lastDevSnapshot.sideTool || 'project';
        if (snapTool && ALL_TOOLS.includes(snapTool) && snapTool !== 'study' && snapTool !== 'bookshelf') {
          activeTool = snapTool;
          sideTool = SIDE_TOOLS.includes(snapSide) && snapSide !== 'study' && snapSide !== 'bookshelf' ? snapSide : 'project';
          sideCollapsed = !!lastDevSnapshot.sideCollapsed;
        } else {
          activeTool = 'project';
          sideTool = 'project';
          sideCollapsed = false;
        }
        applyToolChange(null, activeTool, true);
        renderToolStrip();
      }
      renderProjectBar();
      renderEmptyRecent();
      return true;
    });
  }

  let bookshelfReturnSnap = { prevSpace: 'dev', activeTool: 'project', sideTool: 'project', sideCollapsed: false };

  // 方案 A：零侵入独立阅读空间——进入/离开完全不销毁开发项目、不关代码标签、不重置右侧 AI 对话
  function enterBookshelfSpace() {
    if (spaceMode === 'bookshelf') {
      notifyMainSpace('bookshelf');
      if (window.ReadingSpace?.isActive?.()) {
        window.ReadingSpace.showShelf();
      }
      renderToolStrip();
      return Promise.resolve(true);
    }
    bookshelfReturnSnap = {
      prevSpace: spaceMode === 'browser' ? 'dev' : spaceMode,
      activeTool,
      sideTool,
      sideCollapsed,
    };
    if (spaceMode === 'browser') {
      browserReturnSpace = null;
    }
    if (spaceMode === 'study') {
      try { void window.StudyPanel?.pauseIfNotPopout?.(); } catch {}
      try { void window.StudyPanel?.flushPersistence?.(); } catch {}
    }
    // 无论从开发/学习/浏览器哪个空间切入阅读空间，第一时间强制卸载所有原生 WebContentsView，杜绝左上黑块或中栏残留
    try { if (window.StudyPanel?.getState?.().centerStageMode) void window.StudyPanel.setCenterStageMode(false); } catch {}
    try { window.StudyPanel?.syncVisible?.(false, { force: true }); } catch {}
    if (window.BrowserPanel?.visible) BrowserPanel.hide();
    window.BrowserPanel?.setTabScope?.('dev');
    activeTool = 'bookshelf';
    spaceMode = 'bookshelf';
    document.body.dataset.appSpace = 'bookshelf';
    notifyMainSpace('bookshelf');
    loadBookshelfLibraries();
    window.Shortcuts?.invalidateContext?.();
    if (window.ReadingSpace) window.ReadingSpace.enter();
    else window.Bookshelf?.show?.();
    syncSpaceChrome();
    renderToolStrip();
    return Promise.resolve(true);
  }

  let browserSpaceSnap = { prevSpace: 'dev', activeTool: 'project', sideTool: 'project', sideCollapsed: false };

  // 零侵入第 4 独立空间：浏览器空间（全局独立标签存储，进入/退出不关开发与学习标签、不打断 AI 对话）
  function enterBrowserSpace({ fromSpace = null } = {}) {
    if (spaceMode === 'browser') {
      notifyMainSpace('browser');
      if (fromSpace && fromSpace !== 'browser') browserReturnSpace = fromSpace;
      if (window.BrowserPanel) {
        BrowserPanel.setTabScope?.('browser');
        if (!BrowserPanel.visible) BrowserPanel.show();
      }
      syncSpaceChrome();
      return Promise.resolve(true);
    }
    const prev = spaceMode;
    if (prev === 'bookshelf') {
      try { void window.Reader?.sync?.(); } catch {}
      if (window.ReadingSpace) window.ReadingSpace.leave();
      else window.Bookshelf?.hide?.();
    } else if (prev === 'study') {
      try { void window.StudyPanel?.pauseIfNotPopout?.(); } catch {}
      try { void window.StudyPanel?.flushPersistence?.(); } catch {}
    } else if (prev === 'dev') {
      lastDevSnapshot = { root: devRoot, activeTool, sideTool, sideCollapsed };
    }
    try { if (window.StudyPanel?.getState?.().centerStageMode) void window.StudyPanel.setCenterStageMode(false); } catch {}
    try { window.StudyPanel?.syncVisible?.(false, { force: true }); } catch {}
    browserSpaceSnap = { prevSpace: prev, activeTool, sideTool, sideCollapsed };
    browserReturnSpace = fromSpace !== undefined ? fromSpace : null;
    spaceMode = 'browser';
    browserAiOpen = false;
    document.body.dataset.appSpace = 'browser';
    notifyMainSpace('browser');
    if (editorCollapsed) setEditorCollapsed(false);
    activeTool = 'browser';
    window.Shortcuts?.invalidateContext?.();
    if (window.BrowserPanel) {
      BrowserPanel.setTabScope?.('browser');
      BrowserPanel.show();
    }
    syncSpaceChrome();
    renderToolStrip();
    return Promise.resolve(true);
  }

  async function leaveBrowserSpace({ targetSpace = null } = {}) {
    if (spaceMode !== 'browser') return true;
    const dest = targetSpace || browserReturnSpace || browserSpaceSnap.prevSpace || 'dev';
    browserReturnSpace = null;
    if (window.BrowserPanel?.visible) BrowserPanel.hide();
    window.BrowserPanel?.setTabScope?.('dev');
    if (dest === 'bookshelf') {
      return enterBookshelfSpace();
    }
    if (dest === 'study') {
      return enterStudySpace();
    }
    // 返回开发空间：若离开浏览器前 Viewer 处于学习工作区，切回开发工作区
    if (window.Viewer?.getWorkspaceKey?.() === 'study') {
      Viewer.swapWorkspace?.('dev');
    }
    spaceMode = 'dev';
    delete document.body.dataset.appSpace;
    notifyMainSpace('dev');
    root = devRoot;
    MI.activeRoot = devRoot;
    activeTool = lastDevSnapshot.activeTool && lastDevSnapshot.activeTool !== 'browser' ? lastDevSnapshot.activeTool : 'project';
    sideTool = lastDevSnapshot.sideTool && SIDE_TOOLS.includes(lastDevSnapshot.sideTool) && lastDevSnapshot.sideTool !== 'study' && lastDevSnapshot.sideTool !== 'bookshelf' ? lastDevSnapshot.sideTool : 'project';
    sideCollapsed = !!lastDevSnapshot.sideCollapsed;
    Viewer.syncEmptyState?.();
    window.Shortcuts?.invalidateContext?.();
    applyToolChange(null, activeTool, true);
    syncSpaceChrome();
    renderProjectBar();
    renderToolStrip();
    renderEmptyRecent();
    return true;
  }

  function returnFromBrowserSpace() {
    return leaveBrowserSpace({ targetSpace: browserReturnSpace || browserSpaceSnap.prevSpace || 'dev' });
  }

  async function leaveBookshelfSpace({ targetTool = null, forceDev = false } = {}) {
    if (spaceMode !== 'bookshelf') {
      if (targetTool) showTool(targetTool);
      return true;
    }
    try { await window.Reader?.sync?.(); } catch {}
    if (window.ReadingSpace) window.ReadingSpace.leave();
    else window.Bookshelf?.hide?.();

    const cameFromStudy = bookshelfReturnSnap.prevSpace === 'study';
    if (cameFromStudy && (forceDev || targetTool)) {
      spaceMode = 'study';
      document.body.dataset.appSpace = 'study';
      notifyMainSpace('study');
      return leaveStudySpace({ targetTool });
    }
    const restoreStudy = !forceDev && !targetTool && cameFromStudy;
    spaceMode = restoreStudy ? 'study' : 'dev';
    if (restoreStudy) document.body.dataset.appSpace = 'study';
    else delete document.body.dataset.appSpace;
    notifyMainSpace(spaceMode);

    if (targetTool) {
      activeTool = bookshelfReturnSnap.activeTool;
      sideTool = bookshelfReturnSnap.sideTool;
      sideCollapsed = bookshelfReturnSnap.sideCollapsed;
      showTool(targetTool);
    } else {
      activeTool = bookshelfReturnSnap.activeTool;
      sideTool = bookshelfReturnSnap.sideTool;
      sideCollapsed = bookshelfReturnSnap.sideCollapsed;
    }
    syncSpaceChrome();
    renderProjectBar();
    renderToolStrip();
    window.Shortcuts?.invalidateContext?.();
    return true;
  }

  async function openBookshelfLibrary(p) {
    if (!p) return false;
    if (!await projectAvailable(p)) return false;
    addBookshelfLibrary(p);
    pushBookshelfRecent(p);
    try { window.Reader?.setLibraryRoot?.(p); } catch {
      try { localStorage.setItem('myide-bookshelf-root', p); } catch {}
    }
    if (spaceMode !== 'bookshelf') {
      await enterBookshelfSpace();
    } else if (window.ReadingSpace?.isActive?.()) {
      window.ReadingSpace.showShelf();
    }
    window.ReadingSpace?.refreshLibraries?.();
    await window.Bookshelf?.onLibraryChanged?.(p);
    return true;
  }

  async function openBookshelfFolder() {
    const p = await window.myIDE.fs.openFolder();
    return p ? openBookshelfLibrary(p) : false;
  }

  async function removeBookshelfLibrary(libPath) {
    const targetKey = projectPathKey(libPath);
    bookshelfLibraries = bookshelfLibraries.filter((x) => projectPathKey(x.path) !== targetKey);
    saveBookshelfLibraries();
    const active = getBookshelfRoot();
    if (active && projectPathKey(active) === targetKey) {
      const next = bookshelfLibraries[0]?.path || '';
      try { window.Reader?.setLibraryRoot?.(next); } catch {
        try { if (next) localStorage.setItem('myide-bookshelf-root', next); else localStorage.removeItem('myide-bookshelf-root'); } catch {}
      }
      if (spaceMode === 'bookshelf') await window.Bookshelf?.onLibraryChanged?.(next);
    }
    window.ReadingSpace?.refreshLibraries?.();
    return true;
  }

  function openStudyProject(p, refreshCurrent = false) {
    if (!p) return Promise.resolve(false);
    projectIntent++;
    return queueProjectChange(async () => {
      if (spaceMode === 'study' && projectPathKey(p) === projectPathKey(root) && !refreshCurrent) return true;
      if (!await projectAvailable(p)) return false;
      const wasStudy = spaceMode === 'study';
      if (wasStudy) {
        if (!await saveBeforeLeaving()) return false;
        if (!await projectAvailable(p)) return false;
        if (root && !saveProjectState()) return false;
        Viewer.closeAll();
      } else {
        if (spaceMode === 'dev') {
          lastDevSnapshot = { root: devRoot, activeTool, sideTool, sideCollapsed };
        } else if (spaceMode === 'browser') {
          browserReturnSpace = null;
        } else if (spaceMode === 'bookshelf') {
          try { await window.Reader?.sync?.(); } catch {}
          if (window.ReadingSpace) window.ReadingSpace.leave();
          else window.Bookshelf?.hide?.();
        }
        if (window.BrowserPanel?.visible) BrowserPanel.hide();
        window.BrowserPanel?.setTabScope?.('dev');
        Viewer.swapWorkspace?.('study');
        const prevTool = activeTool;
        if (prevTool && prevTool !== 'study') applyToolChange(prevTool, 'study');
        spaceMode = 'study';
        document.body.dataset.appSpace = 'study';
        notifyMainSpace('study');
        if (document.body.classList.contains('sidebar-collapsed')) {
          document.body.classList.remove('sidebar-collapsed');
        }
        browserReturn = null;
        if (studyInitialized && projectPathKey(p) !== projectPathKey(studyRoot)) {
          Viewer.closeAll();
        }
      }
      await applyStudyRoot(p, { reloadSession: true, reloadStudy: true });
      return true;
    });
  }

  function clearStudyProject() {
    projectIntent++;
    return queueProjectChange(async () => {
      if (spaceMode !== 'study') return false;
      if (!root) return true;
      if (!await saveBeforeLeaving()) return false;
      if (!saveProjectState()) return false;
      Viewer.closeAll();
      await applyStudyRoot('', { reloadSession: false, reloadStudy: true });
      return true;
    });
  }

  function removeStudyProject(prPath) {
    projectIntent++;
    return queueProjectChange(async () => {
      const targetKey = projectPathKey(prPath);
      const remaining = studyProjects.filter((p) => projectPathKey(p.path) !== targetKey);
      if (root && projectPathKey(root) === targetKey) {
        const next = remaining[0] || null;
        if (next && !await projectAvailable(next.path)) return false;
        if (!await saveBeforeLeaving()) return false;
        if (next && !await projectAvailable(next.path)) return false;
        if (!saveProjectState()) return false;
        Viewer.closeAll();
        studyProjects = remaining;
        saveStudyProjects();
        await applyStudyRoot(next ? next.path : '', { reloadSession: !!next, reloadStudy: true });
        return true;
      }
      studyProjects = remaining;
      saveStudyProjects();
      window.StudyPanel?.refreshDirCard?.();
      if (spaceMode === 'study') renderProjectBar();
      renderEmptyRecent();
      return true;
    });
  }

  async function openStudyFolder() {
    const p = await window.myIDE.fs.openFolder();
    return p ? openStudyProject(p) : false;
  }

  let creatingStudyProject = false;
  async function createStudyProject() {
    if (creatingStudyProject) return false;
    creatingStudyProject = true;
    try {
      const parent = await window.myIDE.fs.openFolder('new-study-parent');
      if (!parent) return false;
      const name = (await Modal.prompt('新建学习目录', '目录名称', ''))?.trim();
      if (!name) return false;

      const create = () => window.myIDE.fs.createItem(parent, parent, name, 'dir');
      const result = await (window.PathProgress ? PathProgress.track(create) : create());
      if (!result?.ok) {
        throw Error((result?.error || '无法创建目录') +
          (result?.pendingPath ? '；临时项已保留：' + result.pendingPath : ''));
      }
      try {
        if (await openStudyProject(result.path)) return true;
      } catch {}
      MI.toast('学习目录已创建于 ' + result.path, 'ok');
    } catch (error) {
      MI.toast('新建学习目录失败：' + (error?.message || error), 'err');
    } finally {
      creatingStudyProject = false;
    }
    return false;
  }

  // ---------- 打开文件夹 ----------
  async function openFolder() {
    if (spaceMode === 'study') return openStudyFolder();
    if (spaceMode === 'bookshelf') return openBookshelfFolder();
    const p = await window.myIDE.fs.openFolder();
    return p ? openProject(p) : false;
  }

  let creatingProject = false;
  async function createProject() {
    if (spaceMode === 'study') return createStudyProject();
    if (creatingProject) return false;
    creatingProject = true;
    try {
      const parent = await window.myIDE.fs.openFolder('new-project-parent');
      if (!parent) return false;
      const name = (await Modal.prompt('新建项目', '项目名称', ''))?.trim();
      if (!name) return false;

      const create = () => window.myIDE.fs.createItem(parent, parent, name, 'dir');
      const result = await (window.PathProgress ? PathProgress.track(create) : create());
      if (!result?.ok) {
        throw Error((result?.error || '无法创建目录') +
          (result?.pendingPath ? '；临时项已保留：' + result.pendingPath : ''));
      }
      try {
        if (await openProject(result.path)) return true;
      } catch {
        // 切换队列已显示失败原因，目录仍可从「打开项目」进入。
      }
      MI.toast('项目已创建于 ' + result.path + '，仍停留在当前项目', 'ok');
    } catch (error) {
      MI.toast('新建项目失败：' + (error?.message || error), 'err');
    } finally {
      creatingProject = false;
    }
    return false;
  }

  async function projectAvailable(p) {
    try { const result = await window.myIDE.fs.inspectDirectory(p); if (result?.ok) return true; MI.toast('未打开项目：' + (result?.error || '项目位置不可用') + '；当前内容已保留', 'err'); }
    catch (error) { MI.toast('未打开项目：' + error.message + '；当前内容已保留', 'err'); }
    return false;
  }
  async function rememberActiveProject(p) {
    try { const result = await window.myIDE.fs.setRecent(p); if (!result?.ok) throw Error(result?.error || '上次项目记录未保存'); }
    catch (error) { MI.toast(error.message + '；下次启动的项目可能未更新', 'err'); }
  }
  // 内部显式setRoot也用于刷新当前项目；保留刷新语义，但仍先保护正文和检查目录。
  function setRoot(p) { return openProject(p, true); }
  async function activateProject(p, sessionSidebar, { skipStudySync = false } = {}) {
    const t0 = performance.now();
    devRoot = p;
    root = p;
    window.Bookshelf?.projectChanged?.();
    window.BrowserPanel?.setProject?.(p);
    if (!skipStudySync) window.StudyPanel?.onProjectChange?.(p);
    Viewer.syncEmptyState?.();
    MI.activeRoot = p;
    MI.log('INFO', 'app', '打开项目: ' + p);
    Tree.setRoot(p);
    GitPanel.rootDir = p;
    if (window.GitLog) GitLog.setRoot(p);
    QuickOpen.invalidate(true);
    NavigationHistory.reset(p);
    window.Shortcuts?.invalidateContext();
    if (window.MdEditor && MdEditor.invalidateWikiIndex) MdEditor.invalidateWikiIndex();
    // 大项目打开后延迟再触发 Git 全量扫描，避免与首屏文件树抢占
    clearTimeout(gitScanTimer);
    gitScanTimer = setTimeout(() => { GitPanel.refresh(); }, gitRefreshDelay);
    addProject(p);
    renderProjectBar();
    renderEmptyRecent();
    await Session.restore();
    restoreToolState(sessionSidebar);
    window.AiPanel?.onEditorProjectChange?.();
    // 选择目录和预检都不算激活；原项目的保存/恢复流程结束后才更新成功记录。
    pushRecent(p);
    renderEmptyRecent();
    await rememberActiveProject(p);
    // 只记录实际激活耗时；延后 1500ms 再取时钟会把定时器和后台任务也误算进项目切换。
    const ms = performance.now() - t0;
    if (ms > 800) MI.log('PERF', 'app.setRoot', ms.toFixed(0) + 'ms ' + p);
  }

  // ---------- 刷新 ----------
  async function refreshAll() {
    if (spaceMode === 'bookshelf') {
      await window.Bookshelf?.rescan?.();
      return;
    }
    if (!root) return;
    if (spaceMode === 'study') {
      await window.StudyPanel?.refreshFileTree?.();
      QuickOpen.invalidate();
      if (window.MdEditor && MdEditor.invalidateWikiIndex) MdEditor.invalidateWikiIndex();
      return;
    }
    Tree.refresh();
    QuickOpen.invalidate();
    if (window.MdEditor && MdEditor.invalidateWikiIndex) MdEditor.invalidateWikiIndex();
    await GitPanel.refresh({force:true});
    if (activeTool === 'outline') Outline.refresh(Viewer.activeTab);
  }
  // 保存后刷新 Git 状态：500ms 防抖，连续保存只刷一次
  let gitRefreshTimer = null;
  function refreshGit() {
    if (!root) return;
    clearTimeout(gitRefreshTimer);
    gitRefreshTimer = setTimeout(() => { GitPanel.refresh(); }, 500);
  }
  // 项目切换/打开后的 Git 扫描延迟（大项目打开不卡首屏；测试置 0）
  let gitRefreshDelay = 800;
  let gitScanTimer = null;
  async function refreshOutline(tab) {
    window.StudyPanel?.onActiveFileChange?.(tab);
    if (activeTool === 'outline') await Outline.refresh(tab);
  }

  const WORKBENCH_LAYOUT_KEY = 'myide-workbench-layout:v1';
  const WORKBENCH_LAYOUTS = ['default', 'ai-center', 'files-left', 'study-right'];
  let workbenchLayout = 'default';
  function getWorkbenchLayout() { return workbenchLayout; }
  function setWorkbenchLayout(next, { persist = true } = {}) {
    const target = WORKBENCH_LAYOUTS.includes(next) ? next : 'default';
    workbenchLayout = target;
    if (target === 'default') delete document.body.dataset.workbenchLayout;
    else document.body.dataset.workbenchLayout = target;
    if (persist) {
      try { localStorage.setItem(WORKBENCH_LAYOUT_KEY, target); } catch {}
    }
    requestAnimationFrame(() => {
      window.BrowserPanel?.syncOverlay?.();
      window.StudyPanel?.syncDockBounds?.();
    });
    return workbenchLayout;
  }

  // ---------- 布局尺寸的唯一来源 ----------
  // 这里只定义初始/双击恢复宽度；用户拖动不受固定上下限或编辑区保留宽度约束。
  const LAYOUT = {
    sidebar: { def: 340 },
    ai: { def: 380 },
  };
  function resizeColumn(id, requested) {
    if (!Number.isFinite(requested)) return;
    const target = document.getElementById(id), other = document.getElementById(id === 'sidebar' ? 'ai-panel' : 'sidebar');
    if (!target) return;
    if (editorCollapsed) {
      if (id !== 'sidebar' || !document.body.classList.contains('editor-sidebars-split')) return;
      const total = target.getBoundingClientRect().width + other.getBoundingClientRect().width;
      if (total <= 0) return;
      const left = Math.max(0, Math.min(requested, total));
      const main = document.getElementById('main');
      // 收起时拖动只改左右比例，普通布局仍使用各自保存的宽度。
      main.style.setProperty('--editor-sidebar-left', String(left));
      main.style.setProperty('--editor-sidebar-right', String(total - left));
      return;
    }
    // 窗口缩小后 flex 会按比例收缩。开始拖动时以当前实际宽度为准，避免旧的宽度偏好让分隔线偏离鼠标。
    if (other && getComputedStyle(other).display !== 'none') other.style.width = other.getBoundingClientRect().width + 'px';
    const mainEl = document.getElementById('main');
    const mainStyle = mainEl ? getComputedStyle(mainEl) : null;
    const mainPad = (parseFloat(mainStyle?.paddingLeft) || 0) + (parseFloat(mainStyle?.paddingRight) || 0);
    const aiEl = document.getElementById('ai-panel');
    const aiStyle = aiEl && getComputedStyle(aiEl).display !== 'none' ? getComputedStyle(aiEl) : null;
    const aiGap = aiStyle ? ((parseFloat(aiStyle.marginLeft) || 0) + (parseFloat(aiStyle.marginRight) || 0)) : 0;
    const fixed = ['tool-strip', 'sidebar-resizer'].reduce((sum, key) => sum + (document.getElementById(key)?.getBoundingClientRect().width || 0), 0) + mainPad + aiGap;
    const available = (mainEl?.clientWidth || window.innerWidth) - fixed - (other?.getBoundingClientRect().width || 0);
    target.style.width = Math.max(0, Math.min(requested, available)) + 'px';
  }
  function saveColumnWidths() {
    if (editorCollapsed) return;
    for (const [id, key] of [['sidebar', 'myide-sidebar-width:v2'], ['ai-panel', 'myide-ai-width:v2']]) {
      const el = document.getElementById(id), width = parseFloat(el?.style.width);
      if (el && getComputedStyle(el).display !== 'none' && Number.isFinite(width)) {
        try { localStorage.setItem(key, String(width)); } catch {}
      }
    }
  }

  // ---------- 目录区宽度拖拽调整（持久化；覆盖层捕获事件保证跨 iframe/视频流畅）----------
  // 沿用已有键，保留用户已选的宽度，包括新允许的 0px 和超出旧范围的宽度。
  const SIDEBAR_KEY = 'myide-sidebar-width:v2';
  function initSidebarResizer() {
    const sidebar = document.getElementById('sidebar');
    const resizer = document.getElementById('sidebar-resizer');
    if (!sidebar || !resizer) return;
    try {
      const saved = parseFloat(localStorage.getItem(SIDEBAR_KEY) ?? '');
      if (Number.isFinite(saved) && saved >= 0) sidebar.style.width = saved + 'px';
    } catch {}
    // 双击分隔线恢复默认宽度（VS Code / PyCharm 同款习惯：拖歪了有个确定性的退路）
    resizer.addEventListener('dblclick', () => {
      if (editorCollapsed) {
        const main = document.getElementById('main');
        main.style.removeProperty('--editor-sidebar-left');
        main.style.removeProperty('--editor-sidebar-right');
        return;
      }
      sidebar.style.width = LAYOUT.sidebar.def + 'px';
      try { localStorage.setItem(SIDEBAR_KEY, String(LAYOUT.sidebar.def)); } catch {}
    });
    resizer.addEventListener('mousedown', (e) => {
      e.preventDefault();
      resizer.classList.add('dragging');
      const overlay = document.createElement('div');
      overlay.className = 'resize-drag-overlay';
      overlay.style.cssText = 'position:fixed;inset:0;z-index:99999;cursor:col-resize;';
      document.body.appendChild(overlay);
      window.BrowserPanel?.syncOverlay?.();
      const rect = sidebar.getBoundingClientRect();
      const sidebarOnRight = ['files-left', 'study-right'].includes(workbenchLayout);
      // 拖动过程只改样式；localStorage 是同步磁盘 IO，放 mousemove 里会掉帧卡顿
      const apply = (x) => resizeColumn('sidebar', sidebarOnRight ? (rect.right - x) : (x - rect.left));
      const onMove = (ev) => apply(ev.clientX);
      const onUp = () => {
        overlay.remove();
        window.BrowserPanel?.syncOverlay?.();
        window.StudyPanel?.syncDockBounds?.();
        resizer.classList.remove('dragging');
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        saveColumnWidths();
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  }

  // ---------- 悬浮岛屿：滚动显线（内容滚入头部下方才浮现发丝线与轻投影） ----------
  const SIDEBAR_SCROLL_SEL = '#tree, #outline, #cd-files, #db-tables, #launch-body, #remote-profiles, .ai-hist-rows';
  function syncSidebarScrollHint() {
    const sidebar = document.getElementById('sidebar');
    if (!sidebar) return;
    const panel = [...sidebar.children].find((el) => !el.classList.contains('hidden'));
    const scroller = panel?.querySelector(SIDEBAR_SCROLL_SEL);
    sidebar.classList.toggle('is-scrolled', !!(scroller && scroller.scrollTop > 4));
  }
  function initIslandScrollHints() {
    const sidebar = document.getElementById('sidebar');
    if (sidebar) {
      sidebar.addEventListener('scroll', (e) => {
        const t = e.target;
        if (!t || t.matches?.('textarea, input, select')) return;
        sidebar.classList.toggle('is-scrolled', t.scrollTop > 4);
      }, { capture: true, passive: true });
      syncSidebarScrollHint();
    }
    const viewer = document.getElementById('viewer');
    const tabbar = document.getElementById('tabbar');
    if (viewer && tabbar) {
      const syncViewer = () => {
        const scroller = viewer.querySelector('.cm-scroller, .md-view, textarea.editor, .editor-pane-view') || viewer;
        tabbar.classList.toggle('is-scrolled', !!(scroller && scroller.scrollTop > 4));
      };
      viewer.addEventListener('scroll', (e) => {
        const t = e.target;
        if (!t || t.scrollHeight <= t.clientHeight) return;
        tabbar.classList.toggle('is-scrolled', t.scrollTop > 4);
      }, { capture: true, passive: true });
      document.getElementById('tab-scroll')?.addEventListener('click', () => requestAnimationFrame(syncViewer), { passive: true });
    }
    const aiMsgs = document.getElementById('ai-msgs');
    const aiHead = document.querySelector('#ai-panel .ai-panel-header');
    if (aiMsgs && aiHead) {
      const syncAi = () => aiHead.classList.toggle('is-scrolled', aiMsgs.scrollTop > 4);
      aiMsgs.addEventListener('scroll', syncAi, { passive: true });
      syncAi();
    }
  }

  // ---------- 初始化 ----------
  let inited = false;
  function init() {
    if (inited) return; // 幂等：DOMContentLoaded 与手动调用只生效一次
    inited = true;
    window.myIDE.app?.onOpenProject?.(project => openProject(project));
    NavigationHistory.init({capture:Viewer.captureLocation,restore:(saved,isCurrent,origin,source)=>Viewer.navigateTo({saved},{isCurrent,origin,source})});
    document.getElementById('btn-open').onclick = openFolder;
    document.getElementById('btn-open2').onclick = openFolder;
    const emptyNewBtn = document.getElementById('btn-empty-new');
    if (emptyNewBtn) emptyNewBtn.onclick = createProject;
    // 自绘标题栏窗口控制
    const winMinBtn = document.getElementById('win-min');
    const winMaxBtn = document.getElementById('win-max');
    const winCloseBtn = document.getElementById('win-close');
    const WIN_MAX_SVG = '<svg class="ic win-ic" viewBox="0 0 12 12" aria-hidden="true"><rect x="2.2" y="2.2" width="7.6" height="7.6" rx="0.6"/></svg>';
    const WIN_RESTORE_SVG = '<svg class="ic win-ic" viewBox="0 0 12 12" aria-hidden="true"><rect x="1.8" y="3.8" width="6.4" height="6.4" rx="0.6"/><path d="M3.8 3.8V2.4a.6.6 0 0 1 .6-.6h5.2a.6.6 0 0 1 .6.6v5.2a.6.6 0 0 1-.6.6H8.2"/></svg>';
    function syncWinMaxButton(st) {
      if (!winMaxBtn) return;
      const expanded = !!(st?.maximized || st?.fullscreen);
      const label = expanded ? '还原窗口' : '最大化';
      winMaxBtn.innerHTML = expanded ? WIN_RESTORE_SVG : WIN_MAX_SVG;
      winMaxBtn.title = label;
      winMaxBtn.setAttribute('aria-label', label);
    }
    if (winMinBtn) winMinBtn.onclick = () => { try { window.myIDE.win.minimize(); } catch {} };
    if (winMaxBtn) winMaxBtn.onclick = () => { try { window.myIDE.win.toggleMaximize(); } catch {} };
    if (winCloseBtn) winCloseBtn.onclick = () => { try { window.myIDE.win.close(); } catch {} };
    syncWinMaxButton({ maximized: false, fullscreen: false });
    window.myIDE.win?.onStateChanged?.(syncWinMaxButton);
    Promise.resolve(window.myIDE.win?.getState?.()).then((st) => {
      if (st && typeof st === 'object') syncWinMaxButton(st);
    }).catch(() => {});
    // HTML 预览 iframe 内的按键转发（沙箱 iframe 抢焦点导致 Ctrl+1/2/3 等快捷键失效）
    window.addEventListener('message', (e) => {
      const d = e.data;
      if (!d || d.__myideKey !== 1) return;
      if (![...document.querySelectorAll('.editor-pane-view iframe.html-frame, #viewer iframe.html-frame')].some(frame=>frame.contentWindow===e.source)) return;
      document.dispatchEvent(new KeyboardEvent('keydown', {
        key: d.key, code: d.code, repeat: !!d.repeat, isComposing: !!d.isComposing,
        ctrlKey: !!d.ctrlKey, shiftKey: !!d.shiftKey, altKey: !!d.altKey, metaKey: !!d.metaKey,
        bubbles: true, cancelable: true,
      }));
    });
    const actionButtons = { 'btn-open': 'open-folder', 'btn-open2': 'open-folder',
      'btn-settings': 'settings' };
    const syncActionButtons = () => {
      const bindings = new Map(Shortcuts.bindings().map(binding => [binding.id, binding]));
      for (const [buttonId, actionId] of Object.entries(actionButtons)) {
        const button = document.getElementById(buttonId), binding = bindings.get(actionId);
        if (button && binding) {
          const isOpenBtn = actionId === 'open-folder';
          const desc = (isOpenBtn && spaceMode === 'study') ? '打开学习目录'
            : (isOpenBtn && spaceMode === 'bookshelf') ? '打开书库目录'
              : binding.desc;
          button.title = desc + '（' + (binding.effectiveCombos.length ? binding.effectiveCombos.join(' / ') : '未设置快捷键') + '）';
          if (isOpenBtn) button.setAttribute('aria-label', spaceMode === 'study' ? '打开学习目录' : spaceMode === 'bookshelf' ? '打开书库目录' : '打开项目');
        }
      }
    };
    syncActionButtonsRef = syncActionButtons;
    const leaveStudyBtn = document.getElementById('btn-leave-study');
    if (leaveStudyBtn) leaveStudyBtn.onclick = () => {
      if (spaceMode === 'bookshelf') { void leaveBookshelfSpace({ forceDev: true }); return; }
      void leaveStudySpace();
    };
    const swBtn = document.getElementById('btn-space-switcher');
    const swMenu = document.getElementById('space-switcher-menu');
    if (swBtn && swMenu) {
      swBtn.onclick = (e) => {
        e.stopPropagation();
        const willOpen = swMenu.hidden;
        swMenu.hidden = !willOpen;
        swBtn.setAttribute('aria-expanded', String(willOpen));
        window.BrowserPanel?.syncOverlay?.();
      };
      swMenu.querySelectorAll('[data-switch-space]').forEach((item) => {
        item.onclick = () => { void switchSpace(item.dataset.switchSpace); };
      });
      const swOpen = document.getElementById('space-sw-open');
      if (swOpen) {
        swOpen.onclick = () => {
          closeSpaceMenu();
          if (spaceMode === 'bookshelf') void openBookshelfFolder();
          else if (spaceMode === 'study') void openStudyFolder();
          else if (spaceMode === 'browser') window.BrowserPanel?.newTab?.();
          else void openFolder();
        };
      }
      document.addEventListener('pointerdown', (e) => {
        if (!swMenu.hidden && !swMenu.contains(e.target) && !swBtn.contains(e.target)) closeSpaceMenu();
      }, true);
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !swMenu.hidden) { e.preventDefault(); closeSpaceMenu(); swBtn.focus(); }
      });
    }
    document.querySelectorAll('#sb-space-dock [data-switch-space]').forEach((btn) => {
      btn.onclick = () => { void switchSpace(btn.dataset.switchSpace); };
    });
    syncSpaceChrome();
    for (const [buttonId, actionId] of Object.entries(actionButtons)) document.getElementById(buttonId).onclick = () => {
      Shortcuts.execute(actionId).then(result => { if (result.disabled) MI.toast(result.error, 'err'); });
    };
    Shortcuts.onChanged(syncActionButtons); syncActionButtons();
    Theme.initPicker(document.getElementById('btn-theme'));
    // 状态栏字号控件：− / + 调整文档区字号
    const fDec = document.getElementById('sb-font-dec');
    const fInc = document.getElementById('sb-font-inc');
    if (fDec && fInc) {
      fDec.onclick = () => Viewer.zoomFont(-1);
      fInc.onclick = () => Viewer.zoomFont(1);
    }
    const fontToggle = document.getElementById('sb-font-toggle');
    const statusBar = document.getElementById('statusbar');
    if (fontToggle && statusBar) {
      const setFontsOpen = (open) => {
        statusBar.classList.toggle('sb-fonts-open', open);
        fontToggle.setAttribute('aria-expanded', String(open));
        window.BrowserPanel?.syncOverlay?.();
      };
      fontToggle.onclick = (e) => {
        e.stopPropagation();
        setFontsOpen(!statusBar.classList.contains('sb-fonts-open'));
      };
      document.addEventListener('pointerdown', (e) => {
        if (statusBar.classList.contains('sb-fonts-open') && !statusBar.contains(e.target)) setFontsOpen(false);
      });
    }
    Viewer.syncFontLabel();
    applyToolFont(); // 侧栏字号：脚本在 body 末尾、DOM 已就绪，这里再同步一次数值显示
    document.getElementById('tool-sessions').onclick = () => switchTool('sessions');
    document.getElementById('tool-project').onclick = () => switchTool('project');
    document.getElementById('tool-outline').onclick = () => switchTool('outline');
    document.getElementById('tool-git').onclick = () => switchTool('git');
    document.getElementById('tool-bookshelf').onclick = () => switchTool('bookshelf');
    if (window.GitLog) document.getElementById('tool-log').onclick = () => switchTool('log');
    if (window.BrowserPanel) { BrowserPanel.init(); document.getElementById('tool-browser').onclick = () => switchTool('browser'); }
    loadStudyProjects();
    studyRoot = loadStudyActiveRoot();
    if (window.StudyPanel) { StudyPanel.init(); const sb = document.getElementById('tool-study'); if (sb) sb.onclick = () => switchTool('study'); }
    if (window.DbPanel) { DbPanel.init(); document.getElementById('tool-db').onclick = () => switchTool('db'); }
    if (window.RemotePanel) { RemotePanel.init(); document.getElementById('tool-remote').onclick = () => switchTool('remote'); }
    // 剪贴板历史：按钮的 onclick 都在这里逐个绑定，漏一行按钮就点不动。
    // （我最初只加了 HTML + ALL_TOOLS，这里和 shortcuts/tool-strip 都漏了，
    //   真实点击完全没反应 —— 端到端补上「真实鼠标点击」这一步才抓出来。）
    if (window.ClipboardPanel) { document.getElementById('tool-clipboard').onclick = () => switchTool('clipboard'); }
    if (window.LaunchPanel) { LaunchPanel.init(); document.getElementById('tool-launch').onclick = () => switchTool('launch'); }
    if (window.QuickLaunch) { QuickLaunch.init(); document.getElementById('tool-quick-launch').onclick = () => switchTool('quick-launch'); }
    if (window.AiPanel) {
      AiPanel.init();
      document.getElementById('tool-ai').onclick = () => toggleAi();
      const aiClose = document.getElementById('ai-close');
      if (aiClose) aiClose.onclick = () => setAiOpen(false);
    }
    document.getElementById('btn-editor-collapse')?.addEventListener('click', () => setEditorCollapsed(!editorCollapsed));
    document.getElementById('tool-sidebar').onclick = () => toggleSidebar();
    document.getElementById('tool-sidebar-r').onclick = () => toggleRightSidebar();
    // 长任务进度浮层（删除/复制/恢复）已在 path-progress.js 加载时自行订阅，这里只兜一次
    // （attach 幂等），确保插件晚于脚本注入 myIDE.fs 时也能挂上。
    window.PathProgress?.attach?.();
    window.ToolStrip?.init();
    document.getElementById('sb-branch').onclick = () => { if (root) GitPanel.openBranchDialog(); };
    document.getElementById('tree-collapse').onclick = () => Tree.collapseAll();
    document.getElementById('tree-expand').onclick = () => Tree.expandAll();
    initSidebarResizer();
    initIslandScrollHints();
    try { setWorkbenchLayout(localStorage.getItem(WORKBENCH_LAYOUT_KEY) || 'default', { persist: false }); } catch {}
    // 项目栏滚轮横向滚动：项目过多时末尾按钮被截断，垂直滚轮直接转横向
    //（仅横向溢出且本次无 deltaX 时拦截，不影响触控板原生横滚）
    const pbar = document.getElementById('project-bar');
    pbar.addEventListener('wheel', (e) => {
      if (!e.deltaX && pbar.scrollWidth > pbar.clientWidth) {
        e.preventDefault();
        pbar.scrollLeft += e.deltaY;
      }
    }, { passive: false });
    pbar.addEventListener('scroll', updateProjBarOverflow, { passive: true });
    window.addEventListener('resize', updateProjBarOverflow);
    // 插件热重载：plugins/ 目录变更自动重载
    window.myIDE.plugins.onChanged(() => {
      MI.loadPlugins();
    });

    loadProjects();
    loadBookshelfLibraries();
    renderProjectBar();
    renderEmptyRecent(); // 启动即无项目时，空状态的「最近项目」列表也要有内容
    try { aiOpen = localStorage.getItem('myide-ai-open') === '1'; } catch {}
    renderToolStrip();
    // 首次启动（从未打开过项目）内容区必须显示启动页：空状态的可见性由 renderView 统一维护
    if (window.Viewer && Viewer.renderActive) Viewer.renderActive();
    const startupIntent = projectIntent;
    MI.loadPlugins().then(async () => {
      const last = await window.myIDE.fs.getRecent();
      if (last && !root && spaceMode === 'dev' && projectIntent === startupIntent) await setRoot(last);
    });
  }

  return {
    init, openFolder, createProject, setRoot, openProject, removeProject, refreshAll, refreshGit, refreshOutline,
    openStudyFolder, createStudyProject, openStudyProject, removeStudyProject, clearStudyProject, enterStudySpace, leaveStudySpace,
    openBookshelfFolder, openBookshelfLibrary, removeBookshelfLibrary, enterBookshelfSpace, leaveBookshelfSpace, getBookshelfLibraries, getBookshelfRoot,
    enterBrowserSpace, leaveBrowserSpace, returnFromBrowserSpace, switchSpace,
    getSpaceMode: () => spaceMode, getStudyRoot: () => studyRoot, getStudyProjects, getLastDevRoot: () => lastDevSnapshot.root,
    switchTool, showTool, hideSideTool, closeBrowser, getTool, isSidePanelVisible, getPageContext, setTool, backToEditor, setEditorCollapsed, setEditorFullscreen, toggleEditorFullscreen, isEditorFullscreen, syncEditorFullscreenButtons, updateStatusbar, getProjects, knownProjects, toggleSidebar, toggleRightSidebar, showAi, toggleAi, setAiOpen, renderToolStrip, showProjMenu, resetCtxMenu, openProject, LAYOUT, WORKBENCH_LAYOUTS, getWorkbenchLayout, setWorkbenchLayout, resizeColumn, saveColumnWidths,
    get root() { return root; },
    fitName, ftIcon, dirIcon,
    get gitRefreshDelay() { return gitRefreshDelay; },
    set gitRefreshDelay(v) { gitRefreshDelay = v; },
  };
})();
window.App = App;

document.addEventListener('DOMContentLoaded', () => App.init());
