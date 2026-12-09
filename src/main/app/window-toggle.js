// 窗口最大化 / 还原 / 退出全屏状态判定与 bounds 计算（无边框窗口兜底还原）
const DEFAULT_NORMAL_BOUNDS = Object.freeze({ width: 1380, height: 880 });
const NORMAL_MARGIN = 32;
const PSEUDO_MAX_TOLERANCE = 24;

function isPositiveRect(rect) {
  return !!(
    rect &&
    typeof rect === 'object' &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

function isNormalRestorableBounds(bounds, workArea) {
  if (!isPositiveRect(bounds) || !isPositiveRect(workArea)) return false;
  return (
    bounds.width < workArea.width - NORMAL_MARGIN &&
    bounds.height < workArea.height - NORMAL_MARGIN
  );
}

function isPseudoMaximized(bounds, workArea) {
  if (!isPositiveRect(bounds) || !isPositiveRect(workArea)) return false;
  return (
    bounds.width >= workArea.width - PSEUDO_MAX_TOLERANCE &&
    bounds.height >= workArea.height - PSEUDO_MAX_TOLERANCE
  );
}

function clampBoundsToWorkArea(bounds, workArea) {
  const waX = Number.isFinite(workArea?.x) ? Math.round(workArea.x) : 0;
  const waY = Number.isFinite(workArea?.y) ? Math.round(workArea.y) : 0;
  const waW = Math.max(1, Math.round(workArea?.width || DEFAULT_NORMAL_BOUNDS.width));
  const waH = Math.max(1, Math.round(workArea?.height || DEFAULT_NORMAL_BOUNDS.height));
  const width = Math.min(Math.max(1, Math.round(bounds.width)), waW);
  const height = Math.min(Math.max(1, Math.round(bounds.height)), waH);
  const rawX = Number.isFinite(bounds.x) ? Math.round(bounds.x) : waX + Math.round((waW - width) / 2);
  const rawY = Number.isFinite(bounds.y) ? Math.round(bounds.y) : waY + Math.round((waH - height) / 2);
  const x = Math.max(waX, Math.min(rawX, waX + waW - width));
  const y = Math.max(waY, Math.min(rawY, waY + waH - height));
  return { x, y, width, height };
}

function centeredDefaultBounds(workArea, defaultSize = DEFAULT_NORMAL_BOUNDS) {
  const waX = Number.isFinite(workArea?.x) ? Math.round(workArea.x) : 0;
  const waY = Number.isFinite(workArea?.y) ? Math.round(workArea.y) : 0;
  const waW = Math.max(1, Math.round(workArea?.width || defaultSize.width));
  const waH = Math.max(1, Math.round(workArea?.height || defaultSize.height));
  const width = Math.min(Math.max(1, Math.round(defaultSize.width)), waW);
  const height = Math.min(Math.max(1, Math.round(defaultSize.height)), waH);
  const x = waX + Math.round((waW - width) / 2);
  const y = waY + Math.round((waH - height) / 2);
  return { x, y, width, height };
}

function resolveNormalBounds(lastNormalBounds, workArea, defaultSize = DEFAULT_NORMAL_BOUNDS) {
  if (isPositiveRect(lastNormalBounds)) {
    const clamped = clampBoundsToWorkArea(lastNormalBounds, workArea);
    if (!isPseudoMaximized(clamped, workArea)) return clamped;
  }
  return centeredDefaultBounds(workArea, defaultSize);
}

function getWindowState({ isFullScreen = false, isMaximized = false, bounds = null, workArea = null } = {}) {
  const fullscreen = !!isFullScreen;
  const maximized = !!isMaximized || (!fullscreen && isPseudoMaximized(bounds, workArea));
  return { maximized, fullscreen };
}

function decideWindowToggle({
  isFullScreen = false,
  isMaximized = false,
  bounds = null,
  workArea = null,
  lastNormalBounds = null,
} = {}) {
  const restoreBounds = resolveNormalBounds(lastNormalBounds, workArea);
  if (isFullScreen) {
    return { action: 'exit-fullscreen', restoreBounds };
  }
  if (isMaximized) {
    return { action: 'unmaximize', restoreBounds };
  }
  if (isPseudoMaximized(bounds, workArea)) {
    return { action: 'restore-bounds', restoreBounds };
  }
  return {
    action: 'maximize',
    nextNormalBounds: isNormalRestorableBounds(bounds, workArea)
      ? {
          x: Math.round(bounds.x),
          y: Math.round(bounds.y),
          width: Math.round(bounds.width),
          height: Math.round(bounds.height),
        }
      : (isPositiveRect(lastNormalBounds) ? { ...lastNormalBounds } : null),
  };
}

function executeWindowToggle({ win, getWorkArea, lastNormalBounds = null, onExitFullscreen } = {}) {
  if (!win) return null;
  const bounds = win.getBounds();
  const workArea = getWorkArea(bounds);
  const plan = decideWindowToggle({
    isFullScreen: !!win.isFullScreen(),
    isMaximized: !!win.isMaximized(),
    bounds,
    workArea,
    lastNormalBounds,
  });

  if (plan.action === 'exit-fullscreen') {
    if (typeof onExitFullscreen === 'function') onExitFullscreen();
    win.setFullScreen(false);
    if (win.isMaximized()) win.unmaximize();
    const afterBounds = win.getBounds();
    const afterWa = getWorkArea(afterBounds);
    if (win.isMaximized() || isPseudoMaximized(afterBounds, afterWa)) {
      win.setBounds(plan.restoreBounds);
    }
    return { ...plan, restoredBounds: plan.restoreBounds };
  }

  if (plan.action === 'unmaximize') {
    win.unmaximize();
    const afterBounds = win.getBounds();
    const afterWa = getWorkArea(afterBounds);
    if (isPseudoMaximized(afterBounds, afterWa)) {
      win.setBounds(plan.restoreBounds);
    }
    return { ...plan, restoredBounds: plan.restoreBounds };
  }

  if (plan.action === 'restore-bounds') {
    win.setBounds(plan.restoreBounds);
    return { ...plan, restoredBounds: plan.restoreBounds };
  }

  win.maximize();
  return plan;
}

module.exports = {
  DEFAULT_NORMAL_BOUNDS,
  NORMAL_MARGIN,
  PSEUDO_MAX_TOLERANCE,
  isNormalRestorableBounds,
  isPseudoMaximized,
  clampBoundsToWorkArea,
  centeredDefaultBounds,
  resolveNormalBounds,
  getWindowState,
  decideWindowToggle,
  executeWindowToggle,
};
