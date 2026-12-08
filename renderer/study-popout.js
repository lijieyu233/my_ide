// study-popout.js —— 独立无边框置顶播放器子窗交互与状态同步
(() => {
  const titleEl = document.getElementById('popout-title');
  const pinBtn = document.getElementById('popout-pin-btn');
  const dockBtn = document.getElementById('popout-dock-btn');
  const closeBtn = document.getElementById('popout-close-btn');
  const videoEl = document.getElementById('popout-video');

  let mode = 'local';
  let pinned = true;
  let applyingRemote = false;
  let pendingSeekTime = null;
  let pendingAutoPlay = false;
  let lastSyncSentAt = 0;

  function applyThemeVars(themeVars) {
    if (!themeVars || typeof themeVars !== 'object') return;
    for (const [k, v] of Object.entries(themeVars)) {
      if (typeof k === 'string' && k.startsWith('--') && typeof v === 'string' && v) {
        document.documentElement.style.setProperty(k, v);
      }
    }
  }

  function updatePinUi(nextPinned) {
    pinned = !!nextPinned;
    if (!pinBtn) return;
    pinBtn.classList.toggle('active', pinned);
    pinBtn.setAttribute('aria-pressed', String(pinned));
    pinBtn.title = pinned ? '始终置顶（点击取消置顶）' : '点击始终置顶';
  }

  function snapshotVideo() {
    if (!videoEl || mode !== 'local') return {};
    return {
      currentTime: Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0,
      duration: Number.isFinite(videoEl.duration) ? videoEl.duration : 0,
      paused: !!videoEl.paused,
      playbackRate: Number.isFinite(videoEl.playbackRate) ? videoEl.playbackRate : 1,
      muted: !!videoEl.muted,
      volume: Number.isFinite(videoEl.volume) ? videoEl.volume : 1,
    };
  }

  function pushVideoSync({ force = false } = {}) {
    if (applyingRemote || mode !== 'local') return;
    const now = Date.now();
    if (!force && now - lastSyncSentAt < 250) return;
    lastSyncSentAt = now;
    try { void window.studyPopout?.sync?.(snapshotVideo()); } catch {}
  }

  function applyLocalState(st, isInit = false) {
    applyingRemote = true;
    try {
      if (isInit && typeof st.fileUrl === 'string' && st.fileUrl) {
        const wantSrc = st.fileUrl;
        if (videoEl.getAttribute('src') !== wantSrc) {
          videoEl.setAttribute('src', wantSrc);
        }
        pendingSeekTime = Number.isFinite(Number(st.currentTime)) ? Math.max(0, Number(st.currentTime)) : 0;
        pendingAutoPlay = st.paused === false;
      } else if (st.currentTime !== undefined && Number.isFinite(Number(st.currentTime))) {
        const target = Math.max(0, Number(st.currentTime));
        if (Math.abs((videoEl.currentTime || 0) - target) > 0.25) {
          try { videoEl.currentTime = target; } catch {}
        }
      }

      if (st.playbackRate !== undefined && Number.isFinite(Number(st.playbackRate))) {
        videoEl.playbackRate = Math.max(0.25, Math.min(4, Number(st.playbackRate)));
      }
      if (typeof st.muted === 'boolean') {
        videoEl.muted = st.muted;
      }
      if (st.volume !== undefined && Number.isFinite(Number(st.volume))) {
        videoEl.volume = Math.max(0, Math.min(1, Number(st.volume)));
      }

      if (!isInit) {
        if (st.paused === true && !videoEl.paused) {
          videoEl.pause();
        } else if (st.paused === false && videoEl.paused) {
          Promise.resolve(videoEl.play()).catch(() => {});
        }
      } else if (videoEl.readyState >= 1) {
        if (pendingSeekTime !== null) {
          try { videoEl.currentTime = pendingSeekTime; } catch {}
          pendingSeekTime = null;
        }
        if (pendingAutoPlay) {
          pendingAutoPlay = false;
          Promise.resolve(videoEl.play()).catch(() => {});
        }
      }
    } finally {
      applyingRemote = false;
    }
  }

  function handleIncomingState(st) {
    if (!st || typeof st !== 'object') return;
    if (st.themeVars) applyThemeVars(st.themeVars);
    if (typeof st.title === 'string' && st.title && titleEl) {
      titleEl.textContent = st.title;
      document.title = st.title;
    }
    if (typeof st.pinned === 'boolean') {
      updatePinUi(st.pinned);
    }
    if (st.source === 'pin') return;

    if (st.mode === 'bilibili' || st.mode === 'local') {
      mode = st.mode;
    }
    if (videoEl) {
      videoEl.classList.toggle('hidden', mode !== 'local');
    }

    if (mode === 'local') {
      applyLocalState(st, st.source === 'init');
    } else if (videoEl && !videoEl.paused) {
      try { videoEl.pause(); } catch {}
    }
  }

  function closeWith(reason) {
    const snap = snapshotVideo();
    if (videoEl && !videoEl.paused) {
      try { videoEl.pause(); } catch {}
    }
    try { void window.studyPopout?.close?.({ reason, state: snap }); } catch {}
  }

  if (videoEl) {
    videoEl.addEventListener('loadedmetadata', () => {
      applyingRemote = true;
      try {
        if (pendingSeekTime !== null) {
          const maxDur = Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : pendingSeekTime;
          try { videoEl.currentTime = Math.max(0, Math.min(maxDur, pendingSeekTime)); } catch {}
          pendingSeekTime = null;
        }
        if (pendingAutoPlay) {
          pendingAutoPlay = false;
          Promise.resolve(videoEl.play()).catch(() => {});
        }
      } finally {
        applyingRemote = false;
      }
      pushVideoSync({ force: true });
    });
    videoEl.addEventListener('timeupdate', () => pushVideoSync({ force: false }));
    videoEl.addEventListener('seeked', () => pushVideoSync({ force: true }));
    videoEl.addEventListener('play', () => pushVideoSync({ force: true }));
    videoEl.addEventListener('pause', () => pushVideoSync({ force: true }));
    videoEl.addEventListener('ratechange', () => pushVideoSync({ force: true }));
    videoEl.addEventListener('volumechange', () => pushVideoSync({ force: true }));
  }

  if (pinBtn) {
    pinBtn.onclick = () => {
      try { void window.studyPopout?.setPinned?.(!pinned); } catch {}
    };
  }
  if (dockBtn) {
    dockBtn.onclick = () => closeWith('dock');
  }
  if (closeBtn) {
    closeBtn.onclick = () => closeWith('close');
  }

  window.addEventListener('beforeunload', () => {
    pushVideoSync({ force: true });
  });

  try {
    window.studyPopout?.onState?.(handleIncomingState);
    void window.studyPopout?.sync?.({ type: 'ready' });
  } catch {}
})();
