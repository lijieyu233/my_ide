// 全局操作动效控制与交互微反馈层（与 styles.css / theme.js / settings.js 解耦，不侵入核心业务逻辑）
const Motion = (() => {
  const KEY = 'myide-motion';
  const LEVELS = ['standard', 'reduced', 'off'];
  const LEVEL_META = {
    standard: {
      label: '标准',
      note: '弹层、面板、指示条与主题切换带克制动效；编辑区正文零干扰。',
    },
    reduced: {
      label: '精简',
      note: '保留温和淡入与状态微反馈，去除位移和缩放过渡。',
    },
    off: {
      label: '关闭',
      note: '关闭全部界面过渡与入场动效，保持瞬时响应。',
    },
  };

  let level = readStored();
  let lastThemeClick = null;
  let lastSetCat = null;
  let tabTimer = 0;
  let msgTimer = 0;
  let toolQueued = false;
  let setNavQueued = false;
  const dirtyTabs = new Set();

  function readStored() {
    try {
      const raw = localStorage.getItem(KEY);
      return LEVELS.includes(raw) ? raw : 'standard';
    } catch {
      return 'standard';
    }
  }

  function prefersReduced() {
    try {
      return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch {
      return false;
    }
  }

  function effectiveLevel() {
    if (level === 'off') return 'off';
    if (level === 'reduced' || prefersReduced()) return 'reduced';
    return 'standard';
  }

  function syncBodyClasses() {
    const body = document.body;
    if (!body) return;
    const eff = effectiveLevel();
    body.classList.remove('motion-standard', 'motion-reduced', 'motion-off');
    body.classList.add('motion-' + eff);
  }

  function refreshMotionCard() {
    const group = document.getElementById('set-motion-group');
    if (!group) return;
    const nextText = (LEVEL_META[level] || LEVEL_META.standard).note;
    const note = group.querySelector('#set-motion-note');
    if (note && note.textContent !== nextText) note.textContent = nextText;
    group.querySelectorAll('.mi-motion-opt[data-motion-level]').forEach((btn) => {
      const active = btn.dataset.motionLevel === level;
      const ariaVal = active ? 'true' : 'false';
      if (btn.classList.contains('active') !== active) {
        btn.classList.toggle('active', active);
      }
      if (btn.getAttribute('aria-checked') !== ariaVal) {
        btn.setAttribute('aria-checked', ariaVal);
      }
    });
  }

  function setLevel(next, persist = true) {
    const resolved = LEVELS.includes(next) ? next : 'standard';
    level = resolved;
    if (persist) {
      try { localStorage.setItem(KEY, resolved); } catch {}
    }
    syncBodyClasses();
    refreshMotionCard();
    scheduleToolIndicator();
    return level;
  }

  function getLevel() {
    return level;
  }

  // ---------- 1. 左侧活动栏与设置导航滑动指示条 ----------
  function setStyleIfChanged(el, prop, val) {
    if (el.style.getPropertyValue(prop) !== val) {
      el.style.setProperty(prop, val);
    }
  }

  function syncToolIndicator() {
    const strip = document.getElementById('tool-strip');
    if (!strip) return;
    const active = strip.querySelector('.tool-btn.active:not(.tool-hidden)');
    if (!active) {
      if (strip.classList.contains('mi-ind-ready')) {
        setStyleIfChanged(strip, '--tool-ind-o', '0');
      }
      return;
    }
    const h = active.offsetHeight;
    if (!h) {
      // jsdom 等无真实几何布局的环境下保留默认静态样式
      return;
    }
    const top = Math.round(active.offsetTop + 9);
    const barH = Math.max(12, Math.round(h - 18));
    setStyleIfChanged(strip, '--tool-ind-y', top + 'px');
    setStyleIfChanged(strip, '--tool-ind-h', barH + 'px');
    setStyleIfChanged(strip, '--tool-ind-o', '1');
    if (!strip.classList.contains('mi-ind-ready')) {
      strip.classList.add('mi-ind-ready');
    }
  }

  function scheduleToolIndicator() {
    if (toolQueued) return;
    toolQueued = true;
    Promise.resolve().then(() => {
      toolQueued = false;
      if (typeof document === 'undefined' || !document) return;
      syncToolIndicator();
    });
  }

  function syncSettingsNavIndicator() {
    const side = document.querySelector('#set-box .set-side');
    if (!side) return;
    const active = side.querySelector('.set-cat.active');
    if (!active || !active.offsetHeight) {
      if (side.classList.contains('mi-ind-ready')) {
        setStyleIfChanged(side, '--set-ind-o', '0');
      }
      return;
    }
    const left = Math.round(active.offsetLeft);
    const top = Math.round(active.offsetTop + 7);
    const barH = Math.max(12, Math.round(active.offsetHeight - 14));
    setStyleIfChanged(side, '--set-ind-x', left + 'px');
    setStyleIfChanged(side, '--set-ind-y', top + 'px');
    setStyleIfChanged(side, '--set-ind-h', barH + 'px');
    setStyleIfChanged(side, '--set-ind-o', '1');
    if (!side.classList.contains('mi-ind-ready')) {
      side.classList.add('mi-ind-ready');
    }
  }

  function scheduleSettingsNavIndicator() {
    if (setNavQueued) return;
    setNavQueued = true;
    Promise.resolve().then(() => {
      setNavQueued = false;
      if (typeof document === 'undefined' || !document) return;
      syncSettingsNavIndicator();
    });
  }

  // ---------- 2. 注入「设置 → 外观」动效偏好卡片 ----------
  function injectMotionSettings() {
    const box = document.getElementById('set-box');
    if (!box || box.dataset.category !== 'font') return false;
    const list = document.getElementById('set-list');
    if (!list) return false;
    if (list.querySelector('#set-motion-group')) {
      refreshMotionCard();
      return true;
    }

    const group = document.createElement('div');
    group.className = 'set-group';
    group.id = 'set-motion-group';

    const head = document.createElement('div');
    head.className = 'set-group-head';
    const title = document.createElement('h3');
    title.className = 'set-group-title';
    title.textContent = '动效与触感';
    head.appendChild(title);

    const card = document.createElement('div');
    card.className = 'set-card';

    const item = document.createElement('div');
    item.className = 'set-item';

    const copy = document.createElement('div');
    copy.className = 'set-item-copy';
    const itemTitle = document.createElement('div');
    itemTitle.className = 'set-toggle-title';
    itemTitle.textContent = '操作动效';
    const itemNote = document.createElement('div');
    itemNote.className = 'set-toggle-note';
    itemNote.id = 'set-motion-note';
    itemNote.textContent = (LEVEL_META[level] || LEVEL_META.standard).note;
    copy.append(itemTitle, itemNote);

    const ctrl = document.createElement('div');
    ctrl.className = 'set-item-ctrl';
    const seg = document.createElement('div');
    seg.className = 'mi-motion-seg';
    seg.setAttribute('role', 'radiogroup');
    seg.setAttribute('aria-label', '操作动效等级');

    for (const key of LEVELS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mi-motion-opt' + (key === level ? ' active' : '');
      btn.dataset.motionLevel = key;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', key === level ? 'true' : 'false');
      btn.textContent = LEVEL_META[key].label;
      btn.onclick = () => { setLevel(key, true); };
      seg.appendChild(btn);
    }

    ctrl.appendChild(seg);
    item.append(copy, ctrl);
    card.appendChild(item);
    group.append(head, card);

    const fontAnchor = list.querySelector('#set-appearance-font');
    const anchorGroup = fontAnchor ? fontAnchor.closest('.set-group') : null;
    if (anchorGroup && anchorGroup.parentElement) {
      anchorGroup.insertAdjacentElement('afterend', group);
    } else {
      const target = list.children[1] || list;
      target.appendChild(group);
    }
    return true;
  }

  function triggerSettingsListSwap() {
    const list = document.getElementById('set-list');
    if (!list || effectiveLevel() === 'off') return;
    list.classList.remove('mi-cat-swap');
    void list.offsetWidth;
    list.classList.add('mi-cat-swap');
  }

  // ---------- 3. 注册 SettingKeys（AI 工作台可读写） ----------
  function registerSettingKeys() {
    if (typeof SettingKeys === 'undefined' || !SettingKeys || typeof SettingKeys.register !== 'function') return;
    SettingKeys.register({
      module: 'motion',
      group: '动效',
      read: () => ({ level: getLevel() }),
      write: (v) => {
        if (v && v.level !== undefined) {
          if (!LEVELS.includes(v.level)) return false;
          setLevel(v.level, true);
        }
        return true;
      },
      keys: {
        'motion.level': {
          type: 'string',
          enum: LEVELS,
          label: '操作动效等级',
          description: 'standard（标准）/ reduced（精简）/ off（关闭）',
          param: 'level',
        },
      },
    });
  }

  // ---------- 4. 主题切换 View Transition 圆形揭幕 ----------
  // 内置浏览器显示网页时由 Electron 原生 WebContentsView 合成在宿主 HTML 之上；
  // 若对根文档跑 startViewTransition，截图层与原生视图交错会导致网页闪烁，此时直切主题。
  function isNativeBrowserViewVisible() {
    const panel = document.getElementById('browser-panel');
    if (panel && !panel.classList.contains('hidden')) {
      const view = document.getElementById('browser-view');
      const empty = document.getElementById('browser-empty');
      if (view && !view.classList.contains('hidden') && (!empty || empty.classList.contains('hidden') || empty.hidden)) {
        return true;
      }
    }
    try {
      const studyState = window.StudyPanel?.getState?.();
      if (studyState?.biliDockMounted) return true;
    } catch {}
    const biliMini = document.getElementById('study-bili-mini-slot');
    if (biliMini && !biliMini.classList.contains('hidden')) return true;
    return false;
  }

  function wrapThemeSet() {
    if (typeof Theme === 'undefined' || !Theme || typeof Theme.set !== 'function') return;
    if (Theme.set.__miMotionWrapped) return;
    const origSet = Theme.set;
    const wrapped = function (...args) {
      const nextId = args[0];
      const sameTheme = typeof Theme.current === 'function' && nextId === Theme.current();
      const canAnimate =
        effectiveLevel() === 'standard' &&
        !sameTheme &&
        !document.hidden &&
        !isNativeBrowserViewVisible() &&
        typeof document.startViewTransition === 'function' &&
        typeof document.documentElement?.animate === 'function';
      if (!canAnimate) {
        return origSet.apply(Theme, args);
      }
      const click = lastThemeClick && (Date.now() - lastThemeClick.ts < 500) ? lastThemeClick : null;
      lastThemeClick = null;
      let result;
      try {
        const vt = document.startViewTransition(() => {
          result = origSet.apply(Theme, args);
        });
        if (vt && vt.ready && typeof vt.ready.then === 'function') {
          vt.ready.then(() => {
            try {
              if (click && Number.isFinite(click.x) && Number.isFinite(click.y)) {
                const x = click.x;
                const y = click.y;
                const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
                document.documentElement.animate(
                  { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
                  {
                    duration: 240,
                    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                    pseudoElement: '::view-transition-new(root)',
                  }
                );
              } else {
                document.documentElement.animate(
                  { opacity: [0, 1] },
                  {
                    duration: 160,
                    easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
                    pseudoElement: '::view-transition-new(root)',
                  }
                );
              }
            } catch {}
          }).catch(() => {});
        }
        return result;
      } catch {
        return origSet.apply(Theme, args);
      }
    };
    wrapped.__miMotionWrapped = true;
    Theme.set = wrapped;
  }

  // ---------- 5. 观察器：Modal 设置注入 / 菜单锚点 / 标签与 AI 微反馈 ----------
  function bindGlobalObservers() {
    // 主题点击坐标捕获（供 View Transition 计算扩散原点）
    document.addEventListener('pointerdown', (e) => {
      const target = e.target && e.target.closest ? e.target.closest('#theme-menu button[data-theme], .theme-opt[data-theme]') : null;
      if (target) {
        lastThemeClick = { x: e.clientX, y: e.clientY, ts: Date.now() };
      }
    }, true);

    // 拖拽分隔条时抑制宽度过渡
    document.addEventListener('mousedown', (e) => {
      const resizer = e.target && e.target.closest
        ? e.target.closest('#sidebar-resizer, #ai-resize, #gl-resizer, .editor-pane-divider, .md-split-divider')
        : null;
      if (resizer && document.body) {
        document.body.classList.add('motion-resizing');
      }
    }, true);

    const clearResizing = () => {
      document.body?.classList.remove('motion-resizing');
    };
    window.addEventListener('mouseup', clearResizing, true);
    window.addEventListener('blur', clearResizing);

    // 代码块 / AI 复制按钮微弹反馈
    document.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest
        ? e.target.closest('.cm-md-copybtn button, .code-copy, .ai-copy')
        : null;
      if (!btn) return;
      const host = btn.closest('.cm-md-copybtn') || btn;
      host.classList.remove('mi-copied');
      void host.offsetWidth;
      host.classList.add('mi-copied');
      setTimeout(() => host.classList.remove('mi-copied'), 1100);
    }, true);

    if (typeof MutationObserver !== 'function') return;

    // 1) 活动栏指示条同步
    const strip = document.getElementById('tool-strip');
    if (strip) {
      const stripObs = new MutationObserver((mutations) => {
        if (typeof document === 'undefined' || !document) return;
        const shouldSync = mutations.some((m) => m.type === 'childList' || m.target !== strip);
        if (shouldSync) scheduleToolIndicator();
      });
      stripObs.observe(strip, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'aria-expanded', 'hidden'],
      });
      window.addEventListener('resize', () => {
        scheduleToolIndicator();
        scheduleSettingsNavIndicator();
      });
    }

    // 2) Modal 栈：监听设置框打开与分类切换（不监听 class，防止自身改 class 引发递归）
    const mask = document.getElementById('modal-mask');
    if (mask) {
      let syncingModal = false;
      const modalObs = new MutationObserver(() => {
        if (typeof document === 'undefined' || !document || syncingModal) return;
        syncingModal = true;
        try {
          const box = document.getElementById('set-box');
          if (!box) {
            lastSetCat = null;
            return;
          }
          const cat = box.dataset.category || null;
          if (cat && cat !== lastSetCat) {
            if (lastSetCat !== null) triggerSettingsListSwap();
            lastSetCat = cat;
          }
          if (cat === 'font') injectMotionSettings();
          scheduleSettingsNavIndicator();
        } finally {
          modalObs.takeRecords();
          syncingModal = false;
        }
      });
      modalObs.observe(mask, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-category'],
      });
    }

    // 3) 右键菜单锚点方向自适应
    const ctxMenu = document.getElementById('ctx-menu');
    if (ctxMenu) {
      const ctxObs = new MutationObserver(() => {
        if (typeof document === 'undefined' || !document || ctxMenu.classList.contains('hidden')) return;
        const rect = ctxMenu.getBoundingClientRect();
        const originX = rect.right > window.innerWidth - 24 && rect.left > window.innerWidth * 0.5 ? 'right' : 'left';
        const originY = rect.bottom > window.innerHeight - 24 && rect.top > window.innerHeight * 0.5 ? 'bottom' : 'top';
        ctxMenu.style.setProperty('--ctx-origin', `${originY} ${originX}`);
      });
      ctxObs.observe(ctxMenu, { attributes: true, attributeFilter: ['class'] });
    }

    // 4) 标签页新开入场与保存微闪（仅针对增量变化，不扰动重绘）
    const tabScroll = document.getElementById('tab-scroll');
    if (tabScroll) {
      let prevTabs = new Set();
      const tabObs = new MutationObserver(() => {
        if (typeof document === 'undefined' || !document) return;
        const tabs = [...tabScroll.querySelectorAll('.tab')];
        const nextTabs = new Set();
        const nextDirty = new Set();
        for (const tabEl of tabs) {
          const select = tabEl.querySelector('.tab-select');
          const id = (select && select.id) || tabEl.dataset.path || '';
          if (!id) continue;
          nextTabs.add(id);
          const state = tabEl.querySelector('.tab-state');
          const isDirty = !!(state && state.textContent && state.textContent.trim() === '●');
          if (isDirty) nextDirty.add(id);

          if (document.body?.classList.contains('motion-ready')) {
            if (!prevTabs.has(id) && prevTabs.size > 0 && tabs.length - prevTabs.size === 1) {
              tabEl.classList.add('mi-tab-enter');
              clearTimeout(tabTimer);
              tabTimer = setTimeout(() => {
                tabScroll.querySelectorAll('.tab.mi-tab-enter').forEach((n) => n.classList.remove('mi-tab-enter'));
              }, 260);
            } else if (dirtyTabs.has(id) && !isDirty) {
              tabEl.classList.remove('mi-saved-flash');
              void tabEl.offsetWidth;
              tabEl.classList.add('mi-saved-flash');
              setTimeout(() => tabEl.classList.remove('mi-saved-flash'), 460);
            }
          }
        }
        prevTabs = nextTabs;
        dirtyTabs.clear();
        for (const id of nextDirty) dirtyTabs.add(id);
        tabObs.takeRecords();
      });
      tabObs.observe(tabScroll, { childList: true });
    }

    // 5) AI 对话流新消息轻滑入（忽略加载历史时批量渲染）
    const aiMsgs = document.getElementById('ai-msgs');
    if (aiMsgs) {
      const aiObs = new MutationObserver((mutations) => {
        if (typeof document === 'undefined' || !document || !document.body?.classList?.contains('motion-ready')) return;
        const addedMsgs = [];
        for (const m of mutations) {
          for (const node of m.addedNodes) {
            if (node.nodeType === 1 && node.classList?.contains('ai-msg')) {
              addedMsgs.push(node);
            }
          }
        }
        if (addedMsgs.length > 0 && addedMsgs.length <= 2) {
          for (const el of addedMsgs) {
            el.classList.add('mi-msg-enter');
          }
          clearTimeout(msgTimer);
          msgTimer = setTimeout(() => {
            aiMsgs.querySelectorAll('.ai-msg.mi-msg-enter').forEach((n) => n.classList.remove('mi-msg-enter'));
          }, 300);
        }
      });
      aiObs.observe(aiMsgs, { childList: true });
    }
  }

  function init() {
    syncBodyClasses();
    registerSettingKeys();
    wrapThemeSet();
    bindGlobalObservers();
    scheduleToolIndicator();

    try {
      const mq = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
      if (mq && typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', syncBodyClasses);
      }
    } catch {}

    const markReady = () => {
      if (typeof document === 'undefined' || !document) return;
      document.body?.classList.add('motion-ready');
      scheduleToolIndicator();
    };
    if (typeof requestAnimationFrame === 'function' && !document.hidden) {
      requestAnimationFrame(() => requestAnimationFrame(markReady));
    } else {
      setTimeout(markReady, 16);
    }
  }

  init();

  return {
    LEVELS,
    getLevel,
    setLevel,
    effectiveLevel,
    syncToolIndicator,
    syncSettingsNavIndicator,
    injectMotionSettings,
    registerSettingKeys,
    wrapThemeSet,
  };
})();

window.Motion = Motion;
