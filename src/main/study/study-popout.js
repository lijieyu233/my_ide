// src/main/study/study-popout.js —— 学习工作台独立无边框置顶播放器窗口管理（B站 WebContentsView 无缝迁移 + 本地视频同步）
const BAR_HEIGHT = 28;
const DEFAULT_WIDTH = 720;
const DEFAULT_HEIGHT = 432;
const MIN_WIDTH = 320;
const MIN_HEIGHT = 210;

function pickFiniteNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function createService({
  BrowserWindow: BrowserWindowCtor,
  preloadPath,
  htmlPath,
  iconPath,
  headless = false,
  getMainWindow,
  getStudyMiniView,
  setStudyMiniView,
  findBiliView,
  isBiliWebContents,
  isSafeBiliNavUrl,
  getPendingUrl,
  ensureStudyMiniCss,
  wakeStudyMiniView,
  onClaimBiliView,
  onReturnBiliView,
} = {}) {
  let popoutWin = null;
  let popoutReady = false;
  let hostedBiliView = null;
  let closingReason = '';
  let closedNotified = false;
  let state = {
    mode: 'local',
    title: 'KiraKira 视频播放',
    fileUrl: '',
    sourcePath: '',
    biliUrl: '',
    currentTime: 0,
    duration: 0,
    playbackRate: 1,
    paused: true,
    muted: false,
    volume: 1,
    pinned: true,
    themeVars: null,
  };

  function isWinAlive(win) {
    return !!(win && !win.isDestroyed?.());
  }

  function isWcAlive(wc) {
    return !!(wc && !wc.isDestroyed?.());
  }

  function isViewAlive(view) {
    return !!(view && isWcAlive(view.webContents));
  }

  function isOpen() {
    return isWinAlive(popoutWin);
  }

  function isHostingView(view) {
    return !!(view && hostedBiliView === view && isOpen());
  }

  function sendToMain(channel, payload) {
    const mainWin = getMainWindow?.();
    if (!isWinAlive(mainWin) || !isWcAlive(mainWin.webContents)) return;
    try { mainWin.webContents.send(channel, payload); } catch {}
  }

  function sendToPopout(channel, payload) {
    if (!isWinAlive(popoutWin) || !isWcAlive(popoutWin.webContents)) return;
    try { popoutWin.webContents.send(channel, payload); } catch {}
  }

  function removeChildSafe(contentView, child) {
    if (!contentView || !child) return;
    try {
      if (!Array.isArray(contentView.children) || contentView.children.includes(child)) {
        contentView.removeChildView?.(child);
      }
    } catch {}
  }

  function addChildSafe(contentView, child) {
    if (!contentView || !child) return;
    try {
      contentView.addChildView?.(child);
    } catch {}
  }

  function syncViewBounds() {
    if (!isWinAlive(popoutWin) || !isViewAlive(hostedBiliView)) return;
    const size = typeof popoutWin.getContentSize === 'function' ? popoutWin.getContentSize() : [DEFAULT_WIDTH, DEFAULT_HEIGHT];
    const width = Math.max(0, Math.round(Number(size[0]) || 0));
    const height = Math.max(0, Math.round(Number(size[1]) || 0));
    const zoom = Number(popoutWin.webContents?.getZoomFactor?.() || 1) || 1;
    const barH = Math.max(0, Math.round(BAR_HEIGHT * zoom));
    try {
      hostedBiliView.setBounds?.({
        x: 0,
        y: barH,
        width,
        height: Math.max(0, height - barH),
      });
    } catch {}
    try { wakeStudyMiniView?.(hostedBiliView); } catch {}
  }

  function detachHostedView({ returnToMain = false, reason = 'close' } = {}) {
    const view = hostedBiliView;
    hostedBiliView = null;
    if (!view) return null;
    if (isWinAlive(popoutWin)) {
      removeChildSafe(popoutWin.contentView, view);
    }
    if (returnToMain && isViewAlive(view)) {
      try { onReturnBiliView?.(view, { reason }); } catch {}
    }
    return view;
  }

  function notifyClosed(reason = 'close') {
    if (closedNotified) return;
    closedNotified = true;
    if (reason === 'dispose') return;
    if (reason === 'dock' && !headless) {
      const mainWin = getMainWindow?.();
      if (isWinAlive(mainWin)) {
        try {
          if (mainWin.isMinimized?.()) mainWin.restore?.();
          mainWin.focus?.();
        } catch {}
      }
    }
    sendToMain('study:popout-closed', {
      reason,
      mode: state.mode,
      currentTime: state.currentTime,
      duration: state.duration,
      paused: state.paused,
      playbackRate: state.playbackRate,
      muted: state.muted,
      volume: state.volume,
      pinned: state.pinned,
    });
  }

  function mergePlaybackFields(src) {
    if (!src || typeof src !== 'object') return;
    if (typeof src.title === 'string' && src.title.trim()) state.title = src.title.trim();
    if (typeof src.fileUrl === 'string') state.fileUrl = src.fileUrl;
    if (typeof src.sourcePath === 'string') state.sourcePath = src.sourcePath;
    if (typeof src.biliUrl === 'string') state.biliUrl = src.biliUrl;
    if (src.currentTime !== undefined) state.currentTime = Math.max(0, pickFiniteNumber(src.currentTime, state.currentTime));
    if (src.duration !== undefined) state.duration = Math.max(0, pickFiniteNumber(src.duration, state.duration));
    if (src.playbackRate !== undefined) {
      state.playbackRate = Math.max(0.25, Math.min(4, pickFiniteNumber(src.playbackRate, state.playbackRate)));
    }
    if (typeof src.paused === 'boolean') state.paused = src.paused;
    if (typeof src.muted === 'boolean') state.muted = src.muted;
    if (src.volume !== undefined) {
      state.volume = Math.max(0, Math.min(1, pickFiniteNumber(src.volume, state.volume)));
    }
    if (typeof src.pinned === 'boolean') state.pinned = src.pinned;
    if (src.themeVars && typeof src.themeVars === 'object') state.themeVars = { ...src.themeVars };
  }

  function createPopoutWindow() {
    if (typeof BrowserWindowCtor !== 'function') {
      throw Error('BrowserWindow 不可用');
    }
    closedNotified = false;
    closingReason = '';
    popoutReady = false;

    const win = new BrowserWindowCtor({
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
      minWidth: MIN_WIDTH,
      minHeight: MIN_HEIGHT,
      title: state.title || 'KiraKira 视频播放',
      icon: iconPath,
      backgroundColor: state.themeVars?.['--bg-title'] || '#121212',
      autoHideMenuBar: true,
      frame: false,
      resizable: true,
      movable: true,
      alwaysOnTop: !!state.pinned,
      show: false,
      skipTaskbar: !!headless,
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });

    win.on('resize', () => syncViewBounds());
    win.on('maximize', () => syncViewBounds());
    win.on('unmaximize', () => syncViewBounds());
    win.on('restore', () => syncViewBounds());
    win.on('show', () => syncViewBounds());

    win.once('ready-to-show', () => {
      if (!headless && isWinAlive(win)) {
        try { win.show?.(); } catch {}
      }
      syncViewBounds();
    });

    if (isWcAlive(win.webContents)) {
      win.webContents.setWindowOpenHandler?.(() => ({ action: 'deny' }));
      win.webContents.on?.('did-finish-load', () => {
        if (!isWinAlive(win) || popoutWin !== win) return;
        popoutReady = true;
        sendToPopout('study:popout-state', { source: 'init', ...state });
        syncViewBounds();
      });
    }

    win.on('close', () => {
      const reason = closingReason || 'close';
      const shouldReturn = reason !== 'dispose' && reason !== 'browser';
      detachHostedView({ returnToMain: shouldReturn, reason });
    });

    win.on('closed', () => {
      const reason = closingReason || 'close';
      const shouldReturn = reason !== 'dispose' && reason !== 'browser';
      detachHostedView({ returnToMain: shouldReturn, reason });
      if (popoutWin === win) popoutWin = null;
      popoutReady = false;
      notifyClosed(reason);
    });

    popoutWin = win;
    if (htmlPath && typeof win.loadFile === 'function') {
      Promise.resolve(win.loadFile(htmlPath)).catch(() => {});
    }
    return win;
  }

  async function open(payload = {}) {
    const mainWin = getMainWindow?.();
    if (!isWinAlive(mainWin)) return { ok: false, error: '主窗口不可用' };

    const nextMode = payload.mode === 'bilibili' ? 'bilibili' : 'local';
    let targetView = null;

    if (nextMode === 'bilibili') {
      const targetUrl = String(payload.biliUrl || payload.url || '').trim();
      const currentMini = getStudyMiniView?.();
      if (isViewAlive(currentMini) && isBiliWebContents?.(currentMini.webContents)) {
        targetView = targetUrl ? (findBiliView?.(targetUrl, { strict: true }) || currentMini) : currentMini;
      } else {
        targetView = findBiliView?.(targetUrl, { strict: !!targetUrl }) || null;
      }
      const pending = targetView ? (getPendingUrl?.(targetView) || '') : '';
      if (!isViewAlive(targetView) || (!isBiliWebContents?.(targetView.webContents) && !isSafeBiliNavUrl?.(pending))) {
        return { ok: false, errorCode: 'BILI_NOT_OPEN', error: '未找到存活的 B 站视频标签页' };
      }
    }

    state.mode = nextMode;
    state.title = String(payload.title || (nextMode === 'bilibili' ? 'B 站视频' : '本地视频')).trim();
    state.fileUrl = nextMode === 'local' ? String(payload.fileUrl || '').trim() : '';
    state.sourcePath = nextMode === 'local' ? String(payload.sourcePath || '').trim() : '';
    state.biliUrl = nextMode === 'bilibili' ? String(payload.biliUrl || payload.url || '').trim() : '';
    state.currentTime = Math.max(0, pickFiniteNumber(payload.currentTime, 0));
    state.duration = Math.max(0, pickFiniteNumber(payload.duration, 0));
    state.playbackRate = Math.max(0.25, Math.min(4, pickFiniteNumber(payload.playbackRate ?? payload.speed, 1)));
    state.paused = typeof payload.paused === 'boolean' ? payload.paused : true;
    state.muted = !!payload.muted;
    state.volume = Math.max(0, Math.min(1, pickFiniteNumber(payload.volume, 1)));
    state.pinned = typeof payload.pinned === 'boolean' ? payload.pinned : state.pinned;
    state.themeVars = payload.themeVars && typeof payload.themeVars === 'object' ? { ...payload.themeVars } : state.themeVars;

    const reusing = isOpen();
    const win = reusing ? popoutWin : createPopoutWindow();
    closedNotified = false;
    closingReason = '';

    try { win.setTitle?.(state.title || 'KiraKira 视频播放'); } catch {}
    try { win.setAlwaysOnTop?.(!!state.pinned); } catch {}

    if (nextMode === 'bilibili' && targetView) {
      if (hostedBiliView && hostedBiliView !== targetView) {
        detachHostedView({ returnToMain: false, reason: 'switch' });
      }
      // 同步递增主进程 dock 序号并复位 studyBiliDockMounted，杜绝异步 bili-dock-mount 竞态把视图抢回主窗
      try { onClaimBiliView?.(targetView); } catch {}
      removeChildSafe(mainWin.contentView, targetView);
      hostedBiliView = targetView;
      setStudyMiniView?.(targetView);
      try { targetView.webContents.setBackgroundThrottling?.(false); } catch {}
      syncViewBounds();
      addChildSafe(win.contentView, targetView);
      syncViewBounds();
      try { await ensureStudyMiniCss?.(targetView, { isValid: () => isWinAlive(win) && hostedBiliView === targetView && isViewAlive(targetView) }); } catch {}
      if (!isWinAlive(win) || hostedBiliView !== targetView || !isViewAlive(targetView)) {
        return { ok: false, stale: true };
      }
      syncViewBounds();
      try { wakeStudyMiniView?.(targetView); } catch {}
    } else {
      detachHostedView({ returnToMain: false, reason: 'switch' });
    }

    if (reusing) {
      if (popoutReady) {
        sendToPopout('study:popout-state', { source: 'init', ...state });
      }
      if (!headless && isWinAlive(win)) {
        try {
          if (win.isMinimized?.()) win.restore?.();
          win.show?.();
          win.focus?.();
        } catch {}
      }
    }

    return { ok: true, open: true, mode: state.mode, pinned: state.pinned };
  }

  function close(opts = {}) {
    const reason = String(opts?.reason || 'close');
    if (opts?.state) mergePlaybackFields(opts.state);
    if (!isWinAlive(popoutWin)) {
      const hadView = !!hostedBiliView;
      detachHostedView({ returnToMain: reason !== 'dispose' && reason !== 'browser', reason });
      popoutWin = null;
      popoutReady = false;
      if (hadView) notifyClosed(reason);
      return { ok: true, alreadyClosed: true };
    }
    const win = popoutWin;
    closingReason = reason;
    const shouldReturn = reason !== 'dispose' && reason !== 'browser';
    detachHostedView({ returnToMain: shouldReturn, reason });
    notifyClosed(reason);
    popoutWin = null;
    popoutReady = false;
    try {
      if (reason === 'dispose' && typeof win.destroy === 'function') win.destroy();
      else win.close?.();
    } catch {}
    return { ok: true };
  }

  function pin(pinned) {
    if (!isWinAlive(popoutWin)) return { ok: false, error: '独立窗口未打开' };
    const nextPinned = typeof pinned === 'boolean' ? pinned : !state.pinned;
    state.pinned = nextPinned;
    try { popoutWin.setAlwaysOnTop?.(nextPinned); } catch {}
    const payload = { source: 'pin', pinned: nextPinned };
    sendToPopout('study:popout-state', payload);
    sendToMain('study:popout-state', payload);
    return { ok: true, pinned: nextPinned };
  }

  function sync(payload = {}, { fromMain = false, fromPopout = false } = {}) {
    if (!isWinAlive(popoutWin)) return { ok: false, error: '独立窗口未打开' };
    if (payload?.type === 'ready') {
      popoutReady = true;
      sendToPopout('study:popout-state', { source: 'init', ...state });
      syncViewBounds();
      return { ok: true };
    }
    const prevPinned = state.pinned;
    mergePlaybackFields(payload);
    if (state.pinned !== prevPinned) {
      try { popoutWin.setAlwaysOnTop?.(state.pinned); } catch {}
    }
    if (fromPopout) {
      sendToMain('study:popout-state', { ...payload, source: 'popout' });
    } else if (fromMain) {
      sendToPopout('study:popout-state', { ...payload, source: 'main' });
    }
    return { ok: true };
  }

  function isPopoutSender(sender) {
    return !!(sender && isWinAlive(popoutWin) && sender === popoutWin.webContents);
  }

  function dispose() {
    close({ reason: 'dispose' });
  }

  return {
    BAR_HEIGHT,
    open,
    close,
    pin,
    sync,
    dispose,
    isOpen,
    isHostingView,
    isPopoutSender,
    syncViewBounds,
    getState: () => ({ ...state, open: isOpen(), hasHostedBiliView: !!hostedBiliView }),
  };
}

module.exports = { createService, BAR_HEIGHT };
