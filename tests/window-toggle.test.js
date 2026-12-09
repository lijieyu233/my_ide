const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isNormalRestorableBounds,
  isPseudoMaximized,
  clampBoundsToWorkArea,
  centeredDefaultBounds,
  resolveNormalBounds,
  getWindowState,
  decideWindowToggle,
  executeWindowToggle,
} = require('../src/main/app/window-toggle');

const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 };

function makeMockWin({
  fullScreen = false,
  maximized = false,
  bounds = { x: 270, y: 80, width: 1380, height: 880 },
  stickyFullscreenBounds = false,
  stickyUnmaximizeBounds = false,
} = {}) {
  const calls = [];
  let state = {
    fullScreen,
    maximized,
    bounds: { ...bounds },
  };
  const win = {
    calls,
    getStateSnapshot: () => ({ ...state, bounds: { ...state.bounds } }),
    isFullScreen: () => state.fullScreen,
    isMaximized: () => state.maximized,
    getBounds: () => ({ ...state.bounds }),
    setFullScreen: (v) => {
      calls.push(['setFullScreen', !!v]);
      state.fullScreen = !!v;
      if (!v && stickyFullscreenBounds) {
        state.bounds = { x: 0, y: 0, width: 1920, height: 1040 };
      }
    },
    maximize: () => {
      calls.push(['maximize']);
      state.maximized = true;
      state.bounds = { x: 0, y: 0, width: 1920, height: 1040 };
    },
    unmaximize: () => {
      calls.push(['unmaximize']);
      state.maximized = false;
      if (!stickyUnmaximizeBounds) {
        state.bounds = { x: 270, y: 80, width: 1380, height: 880 };
      }
    },
    setBounds: (b) => {
      calls.push(['setBounds', { ...b }]);
      state.bounds = { ...b };
    },
  };
  return win;
}

test('窗口 bounds 判定与兜底居中 clamp 计算正确', () => {
  assert.equal(isNormalRestorableBounds({ x: 100, y: 60, width: 1200, height: 800 }, WORK_AREA), true);
  assert.equal(isNormalRestorableBounds({ x: 0, y: 0, width: 1900, height: 800 }, WORK_AREA), false);
  assert.equal(isNormalRestorableBounds({ x: 0, y: 0, width: 1200, height: 1020 }, WORK_AREA), false);

  assert.equal(isPseudoMaximized({ x: 0, y: 0, width: 1920, height: 1040 }, WORK_AREA), true);
  assert.equal(isPseudoMaximized({ x: 0, y: 0, width: 1900, height: 1020 }, WORK_AREA), true);
  assert.equal(isPseudoMaximized({ x: 270, y: 80, width: 1380, height: 880 }, WORK_AREA), false);

  assert.deepEqual(centeredDefaultBounds(WORK_AREA), { x: 270, y: 80, width: 1380, height: 880 });

  // 副屏偏移且较小屏幕时 clamp 到对应 workArea
  const smallDisplay = { x: 1920, y: 0, width: 1280, height: 720 };
  assert.deepEqual(centeredDefaultBounds(smallDisplay), { x: 1920, y: 0, width: 1280, height: 720 });
  assert.deepEqual(
    clampBoundsToWorkArea({ x: 3000, y: 600, width: 1100, height: 600 }, smallDisplay),
    { x: 2100, y: 120, width: 1100, height: 600 }
  );

  // 无记录或记录本身接近铺满时兜底居中 1380x880
  assert.deepEqual(resolveNormalBounds(null, WORK_AREA), { x: 270, y: 80, width: 1380, height: 880 });
  assert.deepEqual(
    resolveNormalBounds({ x: 0, y: 0, width: 1920, height: 1040 }, WORK_AREA),
    { x: 270, y: 80, width: 1380, height: 880 }
  );
  assert.deepEqual(
    resolveNormalBounds({ x: 120, y: 60, width: 1180, height: 760 }, WORK_AREA),
    { x: 120, y: 60, width: 1180, height: 760 }
  );

  // 窗口状态同步：伪最大化也应视为 maximized=true，全屏时 fullscreen=true
  assert.deepEqual(
    getWindowState({ isFullScreen: false, isMaximized: false, bounds: { x: 0, y: 0, width: 1920, height: 1040 }, workArea: WORK_AREA }),
    { maximized: true, fullscreen: false }
  );
  assert.deepEqual(
    getWindowState({ isFullScreen: true, isMaximized: false, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: WORK_AREA }),
    { maximized: false, fullscreen: true }
  );
});

test('分支 1：全屏退出并同步还原正常窗口尺寸与 editorFullscreen 状态', () => {
  const saved = { x: 140, y: 70, width: 1240, height: 820 };
  const win = makeMockWin({
    fullScreen: true,
    maximized: true,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    stickyFullscreenBounds: true,
    stickyUnmaximizeBounds: true,
  });
  let editorFsCleared = false;

  const plan = executeWindowToggle({
    win,
    getWorkArea: () => WORK_AREA,
    lastNormalBounds: saved,
    onExitFullscreen: () => { editorFsCleared = true; },
  });

  assert.equal(plan.action, 'exit-fullscreen');
  assert.equal(editorFsCleared, true);
  assert.equal(win.isFullScreen(), false);
  assert.equal(win.isMaximized(), false);
  assert.deepEqual(win.getBounds(), saved);
  assert.deepEqual(win.calls, [
    ['setFullScreen', false],
    ['unmaximize'],
    ['setBounds', saved],
  ]);

  // 仅全屏但未最大化，退出后若 bounds 仍铺满 workArea 同样缩小到正常尺寸
  const winFsOnly = makeMockWin({
    fullScreen: true,
    maximized: false,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    stickyFullscreenBounds: true,
  });
  executeWindowToggle({
    win: winFsOnly,
    getWorkArea: () => WORK_AREA,
    lastNormalBounds: saved,
  });
  assert.equal(winFsOnly.isFullScreen(), false);
  assert.deepEqual(winFsOnly.getBounds(), saved);
  assert.deepEqual(winFsOnly.calls, [
    ['setFullScreen', false],
    ['setBounds', saved],
  ]);
});

test('分支 2：正常最大化还原，若 unmaximize 后仍铺满 workArea 则显式 setBounds 缩小', () => {
  const saved = { x: 100, y: 50, width: 1280, height: 780 };
  const winNormalUnmax = makeMockWin({
    fullScreen: false,
    maximized: true,
    bounds: { x: 0, y: 0, width: 1920, height: 1040 },
    stickyUnmaximizeBounds: false,
  });
  const plan1 = executeWindowToggle({
    win: winNormalUnmax,
    getWorkArea: () => WORK_AREA,
    lastNormalBounds: saved,
  });
  assert.equal(plan1.action, 'unmaximize');
  assert.equal(winNormalUnmax.isMaximized(), false);
  assert.deepEqual(winNormalUnmax.calls, [['unmaximize']]);

  // Windows frame:false 场景：unmaximize 后 bounds 仍贴满 workArea，需强制 setBounds 还原
  const winStickyUnmax = makeMockWin({
    fullScreen: false,
    maximized: true,
    bounds: { x: 0, y: 0, width: 1920, height: 1040 },
    stickyUnmaximizeBounds: true,
  });
  const plan2 = executeWindowToggle({
    win: winStickyUnmax,
    getWorkArea: () => WORK_AREA,
    lastNormalBounds: saved,
  });
  assert.equal(plan2.action, 'unmaximize');
  assert.equal(winStickyUnmax.isMaximized(), false);
  assert.deepEqual(winStickyUnmax.getBounds(), saved);
  assert.deepEqual(winStickyUnmax.calls, [
    ['unmaximize'],
    ['setBounds', saved],
  ]);
});

test('分支 3：无边框伪最大化（isMaximized=false 但铺满 workArea）兜底还原', () => {
  const win = makeMockWin({
    fullScreen: false,
    maximized: false,
    bounds: { x: 0, y: 0, width: 1920, height: 1040 },
  });
  const plan = executeWindowToggle({
    win,
    getWorkArea: () => WORK_AREA,
    lastNormalBounds: null,
  });
  assert.equal(plan.action, 'restore-bounds');
  assert.deepEqual(win.getBounds(), { x: 270, y: 80, width: 1380, height: 880 });
  assert.deepEqual(win.calls, [['setBounds', { x: 270, y: 80, width: 1380, height: 880 }]]);
});

test('分支 4：普通窗口执行最大化并记录还原尺寸', () => {
  const normalBounds = { x: 180, y: 90, width: 1200, height: 760 };
  const win = makeMockWin({
    fullScreen: false,
    maximized: false,
    bounds: normalBounds,
  });
  const plan = executeWindowToggle({
    win,
    getWorkArea: () => WORK_AREA,
    lastNormalBounds: null,
  });
  assert.equal(plan.action, 'maximize');
  assert.deepEqual(plan.nextNormalBounds, normalBounds);
  assert.equal(win.isMaximized(), true);
  assert.deepEqual(win.calls, [['maximize']]);

  const purePlan = decideWindowToggle({
    isFullScreen: false,
    isMaximized: false,
    bounds: normalBounds,
    workArea: WORK_AREA,
    lastNormalBounds: null,
  });
  assert.equal(purePlan.action, 'maximize');
  assert.deepEqual(purePlan.nextNormalBounds, normalBounds);
});
