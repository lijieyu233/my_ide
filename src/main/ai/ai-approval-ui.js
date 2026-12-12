const path = require('path'), { pathToFileURL } = require('url'), { randomUUID } = require('crypto');
const fail = (code, message) => Object.assign(Error(message), { code });
function createUI({ ipcMain, WebContentsView, getWindow, getAppearance = async () => ({}), stopRequest }) {
  const pending = new Map(), file = path.join(__dirname, '../../../renderer', 'ai-approval.html'), allowedURL = pathToFileURL(file).href;
  ipcMain.handle('ai-approval:answer', (event, id, answer) => {
    const record = pending.get(id);
    if (!record || event.sender !== record.view.webContents || event.senderFrame !== event.sender.mainFrame || event.sender.getURL() !== allowedURL) return { ok: false, errorCode: 'INVALID_AI_APPROVAL_SENDER' };
    if (!answer || typeof answer.approved !== 'boolean' || !['once', 'project', 'session', 'command'].includes(answer.scope)
      || record.data.type === 'operation' && (record.data.danger || record.data.effect?.application) && answer.scope !== 'once' || record.data.type !== 'operation' && answer.scope !== 'once') return { ok: false, errorCode: 'INVALID_AI_APPROVAL' };
    record.finish(null, { approved: answer.approved, scope: answer.scope }); return { ok: true };
  });
  ipcMain.handle('ai-approval:stop', (event, id) => {
    const record=pending.get(id);
    if(!record||record.data.type!=='operation'||event.sender!==record.view.webContents||event.senderFrame!==event.sender.mainFrame||event.sender.getURL()!==allowedURL)return {ok:false,errorCode:'INVALID_AI_APPROVAL_SENDER'};
    record.finish(fail('CANCELLED_AI_REQUEST','用户停止了本次任务'));stopRequest(record.data.owner,record.data.context);return {ok:true};
  });
  ipcMain.handle('ai-approval:resize', (event, id, nextHeight) => {
    const record = pending.get(id);
    if (!record || event.sender !== record.view.webContents || event.senderFrame !== event.sender.mainFrame || event.sender.getURL() !== allowedURL) return { ok: false, errorCode: 'INVALID_AI_APPROVAL_SENDER' };
    if (!Number.isFinite(nextHeight)) return { ok: false, errorCode: 'INVALID_AI_APPROVAL_SIZE' };
    const h = Math.max(110, Math.min(560, Math.ceil(nextHeight)));
    record.resize(h);
    return { ok: true, height: h };
  });
  function open(data, signal) {
    const win = getWindow(data.owner);
    if (!win || win.isDestroyed() || signal.aborted) return Promise.reject(fail('CANCELLED_AI_REQUEST', '确认所属窗口已失效'));
    if ([...pending.values()].some(r => r.win === win)) return Promise.reject(fail('AI_APPROVAL_BUSY', '另一个AI确认尚未结束'));
    return new Promise((resolve, reject) => {
      const id = randomUUID(), view = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'ai-approval-preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, partition: 'ai-approval-' + id } });
      const wc = view.webContents; let settled = false, firstLoad = true, appearance = {}, contentHeight = 0;
      const isCompact = ['policy', 'session', 'antigravity-cli-rules'].includes(data.type);
      const desiredW = isCompact ? 360 : 480;
      const bounds = () => {
        if (settled || win.isDestroyed()) return;
        const [width, height] = win.getContentSize();
        const pr = appearance.panelRect;
        const hasPanel = pr && Number.isFinite(pr.x) && Number.isFinite(pr.y) && pr.width >= 200 && pr.height >= 160;
        const regionX = hasPanel ? Math.max(0, Math.min(width, pr.x)) : 0;
        const regionY = hasPanel ? Math.max(0, Math.min(height, pr.y)) : 0;
        const regionW = hasPanel ? Math.max(1, Math.min(width - regionX, pr.width)) : width;
        const regionH = hasPanel ? Math.max(1, Math.min(height - regionY, pr.height)) : height;
        const availW = hasPanel ? Math.min(width - 16, Math.max(240, regionW - 24)) : width - 16;
        const w = Math.max(1, Math.min(width, Math.max(1, availW), desiredW));
        const maxH = Math.max(1, Math.min(560, hasPanel ? regionH - 28 : height - 24, height - 16));
        const defaultH = isCompact ? Math.min(180, maxH) : Math.min(data.type === 'antigravity' ? 240 : 420, maxH);
        const h = Math.max(1, Math.min(maxH, contentHeight > 0 ? contentHeight : defaultH));
        const rawX = Math.round(regionX + (regionW - w) / 2);
        const rawY = Math.round(regionY + (regionH - h) / 2);
        const x = width > w + 16 ? Math.max(8, Math.min(rawX, width - w - 8)) : Math.max(0, Math.floor((width - w) / 2));
        const y = height > h + 16 ? Math.max(8, Math.min(rawY, height - h - 8)) : Math.max(0, Math.floor((height - h) / 2));
        view.setBounds({ x, y, width: w, height: h });
      };
      const onWinResize = () => {
        bounds();
        Promise.resolve(getAppearance(data.owner)).then(next => {
          if (settled || !next || typeof next !== 'object') return;
          appearance = next; bounds();
        }).catch(() => {});
      };
      const cancel = () => finish(fail('CANCELLED_AI_REQUEST', '本次AI确认已取消'));
      const finish = (error, answer) => {
        if (settled) return; settled = true; pending.delete(id);
        signal.removeEventListener('abort', cancel); win.removeListener('resize', onWinResize); win.removeListener('closed', cancel); win.removeListener('close', cancel);
        if (!win.isDestroyed()) { try { win.contentView.removeChildView(view); } catch {} }
        if (!wc.isDestroyed()) wc.close();
        error ? reject(error) : resolve(answer);
      };
      pending.set(id, { win, view, data, finish, resize: h => { contentHeight = h; bounds(); } }); signal.addEventListener('abort', cancel, { once: true });
      win.on('resize', onWinResize); win.once('closed', cancel); win.once('close', cancel);
      wc.setWindowOpenHandler(() => ({ action: 'deny' }));
      wc.on('will-navigate', event => { event.preventDefault(); cancel(); });
      wc.on('did-start-navigation', (_e, _url, _inPlace, mainFrame) => { if (!mainFrame) return; if (firstLoad) firstLoad = false; else cancel(); });
      wc.once('destroyed', cancel); wc.once('render-process-gone', cancel);
      win.contentView.addChildView(view); bounds();
      Promise.all([wc.loadFile(file), getAppearance(data.owner)]).then(([, nextAppearance]) => {
        if (settled) return;
        appearance = nextAppearance; bounds();
        wc.send('ai-approval:show', { id, ...data, appearance });
        if (win.isVisible()) wc.focus();
      }).catch(finish);
    });
  }
  const getApprovalViews = win => [...pending.values()]
    .filter(r => (!win || r.win === win) && r.view && !r.view.webContents?.isDestroyed?.())
    .map(r => r.view);
  const getApprovalView = win => getApprovalViews(win)[0] || null;
  return {status:(win,root)=>[...pending.entries()].filter(([,r])=>r.win===win&&r.data.context?.rootId===root).map(([id,r])=>({id,task:r.data.context.requestId,session:r.data.context.sessionId,tool:r.data.call?.name,call:r.data.call?.id,state:'awaiting-user'})), open, confirm: (data, signal) => open({ type: 'operation', ...data }, signal),
    getApprovalViews, getApprovalView,
    cancelOwner: owner => { for (const record of [...pending.values()]) if (record.data.owner === owner) record.finish(fail('CANCELLED_AI_REQUEST', '确认已取消')); } };
}
module.exports = { createUI };
