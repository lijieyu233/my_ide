// ai-workbench-study.js —— 学习工作台模块适配器（供 DSH / Codex / 标准助手 / Antigravity MCP 共用）
(() => {
  const W = window.AiWorkbench;
  if (!W) return;

  function ensureStudy() {
    if (!window.StudyPanel) W.fail('MODULE_UNAVAILABLE', '学习工作台尚未加载');
    window.StudyPanel.init?.();
    return window.StudyPanel;
  }

  W.register('study', {
    state: () => ensureStudy().getState(),
    async operate(call) {
      const study = ensureStudy();
      const a = call.args || {};

      if (call.name === 'study_state') {
        return W.observe('study', study.getState());
      }
      if (call.name === 'study_transcript') {
        const slice = study.getTranscriptSlice({
          from: a.from,
          to: a.to,
          query: a.query || '',
          offset: a.offset || 0,
          limit: a.limit || 40,
        });
        return W.observe('study', {
          ...study.getState(),
          transcript: slice,
        });
      }
      if (call.name === 'study_capture_frame') {
        const cap = await study.captureFrame({ save: a.save !== false });
        if (!cap?.ok) return { ok: false, error: cap?.error || '截帧失败' };
        return W.observe('study', {
          seconds: cap.seconds,
          timeLabel: cap.timeLabel,
          relPath: cap.relPath,
          absPath: cap.absPath,
          hasImage: !!cap.dataUrl,
        });
      }
      if (call.name === 'study_seek') {
        const res = await study.seek(a.seconds, { pause: a.pause });
        return { ok: true, ...res, ...study.getState() };
      }
      if (call.name === 'study_open_artifact') {
        const res = await study.openOrCreateArtifact(a.path);
        if (!res?.ok) return { ok: false, error: res?.error || '打开学习产物失败' };
        return { ok: true, ...res };
      }
      W.fail('INVALID_TOOL_ARGS', '未知学习工作台操作：' + call.name);
    },
  });
})();
