// main.js —— Electron 主进程：窗口 + IPC（文件系统 / Git / 剪贴板）
const { app, BrowserWindow, WebContentsView, ipcMain, dialog, clipboard, shell, Menu, net, nativeImage, nativeTheme, safeStorage, protocol, session, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
app.commandLine.appendSwitch('autoplay-policy', 'document-user-activation-required');
const windowToggle = require('./src/main/app/window-toggle');
const HtmlPreview = require('./src/main/browser/html-preview');
const htmlPreview = HtmlPreview.createService();
protocol.registerSchemesAsPrivileged([{scheme:HtmlPreview.SCHEME,privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);
ipcMain.handle('html-preview:open',async(event,request)=>{
  try{
    if(event.sender!==mainWindow?.webContents||event.senderFrame!==event.sender.mainFrame)throw Error('无效的预览来源');
    return {ok:true,...await htmlPreview.open(event.sender.id,request)};
  }
  catch(error){return {ok:false,error:error.message};}
});
ipcMain.handle('html-preview:close',(event,id)=>{if(event.sender===mainWindow?.webContents)htmlPreview.close(event.sender.id,id);});
const readerService=require('./src/main/reader/reader-service').createService();
const readerWorkspace=require('./src/main/reader/reader-workspace');
const readerNotes=require('./src/main/reader/reader-notes');
for(const [op,method]of [['workspace',readerWorkspace.scan],['workspaceSave',readerWorkspace.save],['notesRead',readerNotes.read],['notesSave',readerNotes.save],['notesAll',readerNotes.listAll],['cover',readerWorkspace.extractCover],['setCover',readerWorkspace.setCover],['importFile',readerWorkspace.importFile]])ipcMain.handle('reader:'+op,async(event,...args)=>{
 try{if(event.sender!==mainWindow?.webContents||event.senderFrame!==event.sender.mainFrame)throw Error('无效的阅读来源');return {ok:true,...await method(...args)};}
 catch(error){return {ok:false,error:error.message,errorCode:error.code};}
});
const readerOwners=new Set();
for(const op of ['open','page','resource','close'])ipcMain.handle('reader:'+op,async(event,...args)=>{
 try{if(event.sender!==mainWindow?.webContents||event.senderFrame!==event.sender.mainFrame)throw Error('无效的阅读来源');
 const owner=event.sender.id;if(!readerOwners.has(owner)){readerOwners.add(owner);event.sender.once('destroyed',()=>{readerService.closeOwner(owner);readerOwners.delete(owner);});}
 return {ok:true,...await readerService[op](owner,...args)};
 }catch(error){return {ok:false,error:error.message,errorCode:error.code};}
});
const G = require('./src/main/git/git-service');
const DB = require('./src/main/db/db-service');
const AI = require('./src/main/ai/ai-service');
const DSH=require('./src/main/dsh/ai-dsh').createService({homeDir:()=>UI_CHECK?path.join(app.getPath('userData'),'harness-home'):undefined,mappingFile:()=>path.join(app.getPath('userData'),'dsh-native-sessions.json')});
const sharedCodexHost = require('./src/main/codex/codex-shared-host').createSharedHost({
  desktopPath: async () => await mainWindow?.webContents.executeJavaScript('AiPanel.getConfig().codexDesktopPath || ""'),
});
function manualCodexLifecycle() {
  return process.platform === "win32" && ownsWindow && !UI_CHECK && !LIVE_CHECK &&
    !SMOKE && !process.env.MYIDE_CODEX_SHARED_LAUNCHER;
}
const codexAccountVault = require('./src/main/codex/codex-accounts').createVault(
  () => path.join(app.getPath('userData'), 'codex-accounts.bin'), safeStorage);
const CODEX=require('./src/main/codex/ai-codex').createService({
  homeDir:()=>UI_CHECK?path.join(app.getPath('userData'),'codex-home'):undefined,
  mappingFile:()=>path.join(app.getPath('userData'),'codex-sessions.json'),
  sharedLauncher: () => UI_CHECK ? undefined : process.env.MYIDE_CODEX_SHARED_LAUNCHER,
  sharedRuntime: () => manualCodexLifecycle() ? sharedCodexHost.runtime() : null,
  requiresSharedRuntime: manualCodexLifecycle,
  accountPeer: () => CODEX_CLI,
  accountVault: codexAccountVault,
  openAccountLogin: url => shell.openExternal(url),
  async checkAccountConnection() {
    if (!manualCodexLifecycle()) return;
    const state = await sharedCodexHost.status();
    if (state.desktopRunning && !state.desktopShared) {
      throw Error('请关闭单独启动的 Codex 桌面端，再从 KiraKira 打开桌面端');
    }
  },
  registerDesktopProject: async rootDir => {
    if (!manualCodexLifecycle() || !(await sharedCodexHost.status()).desktopAvailable) return false;
    await openCodexDesktopProject(rootDir);
    return true;
  },
  desktopOwnsProjectThreads: () => process.platform === 'win32' && !!app.getApplicationNameForProtocol('codex://threads/'),
});
const cliCodexHost = require('./src/main/codex/codex-shared-host').createSharedHost({
  sharedDirectory: () => path.join(process.env.LOCALAPPDATA || app.getPath('userData'), 'MyIDE', 'codex-cli'),
  dataDirectory: () => UI_CHECK ? path.join(app.getPath('userData'), 'codex-home') : (process.env.CODEX_HOME || path.join(os.homedir(), '.codex')),
  detectDesktop: async () => null,
  launcherPath: async () => (await mainWindow?.webContents.executeJavaScript('AiPanel.getConfig().codexPath || ""').catch(() => '')) || '',
});
function cliCodexLifecycle() {
  return process.platform === "win32" && ownsWindow && !UI_CHECK && !LIVE_CHECK && !SMOKE;
}
const CODEX_CLI = require('./src/main/codex/ai-codex').createService({
  homeDir: () => UI_CHECK ? path.join(app.getPath('userData'), 'codex-home') : undefined,
  mappingFile: () => path.join(app.getPath('userData'), 'codex-cli-sessions.json'),
  // 独立 CLI 模式：手动启停独立 detached codex.exe 后台，不随 MyIDE 关闭，也不触碰或拉起 Codex 桌面端。
  sharedRuntime: () => cliCodexLifecycle() ? cliCodexHost.runtime() : null,
  requiresSharedRuntime: cliCodexLifecycle,
  accountPeer: () => CODEX,
  accountVault: codexAccountVault,
  openAccountLogin: url => shell.openExternal(url),
  desktopOwnsProjectThreads: () => false,
  backendOffMessage: '请点击「启动 CLI」启动独立 Codex CLI 后台',
  stopBusyMessage: '请等待当前 Codex CLI 任务结束，再关闭 CLI',
});
const antigravityIpc = require('./src/main/antigravity/antigravity-ipc');
async function antigravityDesktopPath() {
  if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) return null;
  const expected = path.join(process.env.LOCALAPPDATA, 'Programs', 'antigravity', 'Antigravity.exe');
  try {
    const actual = await fs.promises.realpath(expected);
    return path.basename(actual).toLowerCase() === 'antigravity.exe' && (await fs.promises.stat(actual)).isFile() ? actual : null;
  } catch {
    return null;
  }
}
const antigravityQueueReady = new Map();
async function antigravityEnvironment(cfg = {}) {
  const { environmentFromSystemProxy, environmentWithProxy, normalizeProxyUrl, verifyLocalProxy } = require('./src/main/antigravity/agy-runtime');
  const explicit = normalizeProxyUrl(cfg?.antigravityProxy || '');
  if (explicit) {
    await verifyLocalProxy(explicit);
    return environmentWithProxy(explicit, process.env);
  }
  const existing = Object.entries(process.env).find(([k, v]) => /^(https|all)_proxy$/i.test(k) && String(v || '').trim());
  if (existing) {
    try { await verifyLocalProxy(String(existing[1]).trim()); } catch {}
    return process.env;
  }
  let route;
  try {
    const isolated = session.fromPartition('antigravity-system-network', { cache: false });
    route = await isolated.resolveProxy('https://daily-cloudcode-pa.googleapis.com/');
  } catch {
    return process.env;
  }
  const environment = environmentFromSystemProxy(route);
  if (environment !== process.env) {
    await verifyLocalProxy(environment.HTTPS_PROXY);
    return environment;
  }
  try {
    const bp = typeof browserProxy !== 'undefined' ? browserProxy?.read?.()?.config : null;
    if (bp?.mode === 'custom' && bp.server) {
      const fallback = normalizeProxyUrl(bp.server);
      if (fallback) {
        await verifyLocalProxy(fallback);
        return environmentWithProxy(fallback, process.env);
      }
    }
  } catch {}
  return process.env;
}
function buildAntigravityStudyMcpTools() {
  const studyToolDefs = [
    {
      name: 'study_state',
      description: 'Read MyIDE Study Workbench state (video mode, title, current playback seconds, duration, active subtitle cue, notes & transcript cache paths).',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    {
      name: 'study_transcript',
      description: 'Read sliced timestamped transcript cues from MyIDE Study Workbench by time range (from/to seconds) or keyword query.',
      inputSchema: {
        type: 'object',
        properties: {
          from: { type: 'number', minimum: 0, maximum: 86400 },
          to: { type: 'number', minimum: 0, maximum: 86400 },
          query: { type: 'string', maxLength: 200 },
          offset: { type: 'integer', minimum: 0 },
          limit: { type: 'integer', minimum: 1, maximum: 120 },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    {
      name: 'study_capture_frame',
      description: 'Capture current video frame in MyIDE Study Workbench and save PNG to .study/frames/, returning relative path and timestamp.',
      inputSchema: {
        type: 'object',
        properties: { save: { type: 'boolean' } },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    {
      name: 'study_seek',
      description: 'Seek MyIDE Study Workbench video player to target seconds (optional pause boolean).',
      inputSchema: {
        type: 'object',
        properties: {
          seconds: { type: 'number', minimum: 0, maximum: 86400 },
          pause: { type: 'boolean' },
        },
        required: ['seconds'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    {
      name: 'study_open_artifact',
      description: 'Open or create a project-relative study artifact (.md, .drawio, .html) inside MyIDE editor pane.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string', minLength: 1, maxLength: 1024 } },
        required: ['path'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
  ];
  const needsSnapshot = new Set(['study_seek', 'study_open_artifact']);
  return studyToolDefs.map(def => ({
    definition: Object.freeze(def),
    async execute(args, scope, active) {
      const contents = mainWindow?.webContents;
      const check = () => {
        if (!active() || !contents || contents.isDestroyed() || aiOwners.engine(contents.id, scope) !== 'antigravity') {
          throw Error('Antigravity 学习工作台调用已失效');
        }
        const run = aiRuns.assert(aiOwners.owner(contents.id, scope), scope);
        if (run.antigravityScope?.projectId !== scope.projectId || run.antigravityScope?.workspaceRoot !== scope.workspaceRoot) {
          throw Error('Antigravity 学习工作台归属已变化');
        }
      };
      check();
      const context = { ...scope, rootId: scope.workspaceRoot || scope.rootId || '' };
      let finalArgs = { ...(args || {}) };
      if (needsSnapshot.has(def.name) && !finalArgs.snapshot) {
        const obs = await contents.executeJavaScript('AiWorkbench.observe("study").catch(e=>({__err:e.message}))');
        check();
        if (!obs?.snapshot) throw Error(obs?.__err || '无法读取学习工作台快照');
        finalArgs.snapshot = obs.snapshot;
      }
      const call = AiToolContract.validate({ id: 'agy-' + def.name, name: def.name, args: finalArgs });
      const payload = { call, context };
      const res = await contents.executeJavaScript('AiWorkbench.dispatch("operate",' + JSON.stringify(payload) + ').catch(e=>({__workbenchError:true,error:e.message,errorCode:e.code}))');
      check();
      if (res?.__workbenchError) throw Object.assign(Error(res.error), { code: res.errorCode });
      return res;
    },
  }));
}
const antigravityProjectMcp = require('./src/main/antigravity/antigravity-project-mcp').createProjectMcp({
  async projectTree(scope, active) {
    const contents = mainWindow?.webContents;
    const check = () => {
      if (!active() || !contents || contents.isDestroyed() || aiOwners.engine(contents.id, scope) !== 'antigravity') {
        throw Error('Antigravity 项目树读取已失效');
      }
      const run = aiRuns.assert(aiOwners.owner(contents.id, scope), scope);
      if (run.antigravityScope?.projectId !== scope.projectId || run.antigravityScope?.workspaceRoot !== scope.workspaceRoot) {
        throw Error('Antigravity 项目树请求归属已变化');
      }
    };
    check();
    const call = AiToolContract.validate({ id: 'agy-project-tree', name: 'project_tree', args: {} });
    const proof = aiProjectTools.prepare(call, scope);
    return aiProjectTools.execute(proof, () => { check(); proof.verify(); });
  },
  extraTools: buildAntigravityStudyMcpTools(),
});
const cliAntigravityHost = require('./src/main/antigravity/antigravity-shared-host').createSharedHost({
  stateDirectory: () => path.join(process.env.LOCALAPPDATA || app.getPath('userData'), 'MyIDE', 'antigravity-cli'),
});
function cliAntigravityLifecycle() {
  return ownsWindow && !UI_CHECK && !LIVE_CHECK && !SMOKE;
}
const ANTIGRAVITY = require('./src/main/antigravity/ai-antigravity').createService({
  dataDir: () => path.join(app.getPath('userData'), 'antigravity'),
  resolveEnvironment: antigravityEnvironment,
  projectMcp: antigravityProjectMcp,
  sharedHost: () => cliAntigravityLifecycle() ? cliAntigravityHost : null,
  onBackgroundEvent: event => {
    try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('ai:antigravity-event', event); } catch {}
  },
  getPermissionMode: () => aiPermissionsBridge.antigravityPermission(),
  protectedFiles: () => [
    path.join(UI_CHECK ? app.getPath('userData') : path.join(os.homedir(), '.myide'), 'ai-permissions.json'),
    path.join(app.getPath('userData'), 'ai-permissions.json'),
  ],
  imageVerified: agent => require('./src/main/antigravity/agy-runtime').isVersionAtLeast(agent?.version, '1.5.18'),
  onQueueReady: ({ context, item }) => {
    const wc = mainWindow?.webContents;
    if (!wc || wc.isDestroyed()) return;
    const itemId = item.id || item.localMessageId;
    if (!itemId) return;
    const target = { ...context, rootId: context.rootId || context.workspaceRoot || context.cwd || '', engine: 'antigravity' };
    const normRoot = String(target.rootId).replace(/\\/g, '/').toLowerCase();
    const key = JSON.stringify([wc.id, normRoot, target.sessionId, itemId]);
    if (antigravityQueueReady.size >= 128) antigravityQueueReady.delete(antigravityQueueReady.keys().next().value);
    antigravityQueueReady.set(key, target);
    wc.send('ai:antigravity-event', { type: 'queueReady', context: target, target, itemId, item });
  },
});
const aiRuns = require('./src/main/ai/ai-runs').createRegistry();
const aiOwners=require('./src/main/ai/ai-owner-router').createRouter();
const AiToolContract = require('./src/main/ai/ai-tool-contract');
const aiTools = require('./src/main/ai/ai-tool-execution').createService(aiRuns, { application: (call,context) => require('./renderer/ai-workbench-tools').has(call.name)?aiWorkbenchTools.prepare(call,context):require('./renderer/ai-project-tools').has(call.name)?aiProjectTools.prepare(call,context):require('./renderer/ai-browser-tools').has(call.name)?aiBrowserTools.prepare(call,context):require('./renderer/ai-ssh-tools').has(call.name)?aiSshTools.prepare(call):aiLaunchTools.prepare(call) });
const FileWrite = require('./src/main/files/file-write');
const FileRead = require('./src/main/files/file-read');
const FileLocks = require('./src/main/files/file-locks');
const PathJobs = require('./src/main/files/path-jobs');
const shieldDecrypt = require('./src/main/files/shield-decrypt').createService({onStatus:state=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('fs:shield-progress',state);}});
const TextFormat = require('./src/main/files/text-format');
const searchService = require('./src/main/search/search-service').createSearchService();
const aiSearchJobs=new Map();
function cancelAiSearch(requestId){for(const [id,job]of aiSearchJobs)if(job.context.requestId===requestId)searchService.cancel(job.owner,id).catch(()=>{});}
AI.init(net);

const SMOKE = process.argv.includes('--smoke');
// --check-ui（UI 自检）用独立 userData：① 不碰使用者真实的 localStorage / 会话 / 最近项目；
// ② 避免与该应用正在运行的实例抢同一份 Chromium profile（实测会出现「cache 拒绝访问」并偶发启动失败）
// ③ 每次跑用带 PID 的独立目录：上一次自检若卡住没退出，持有的 profile 锁不会拖死这一次
const UI_CHECK = process.argv.includes('--check-ui');
// 自检默认 **headless**：不显示窗口、不进任务栏、不抢焦点 —— 跑测试时不打扰使用者。
// 需要肉眼看着它跑（排查截图异常）时加 --check-ui-show。
const UI_CHECK_HEADLESS = UI_CHECK && !process.argv.includes('--check-ui-show');
// --check-live（Live Preview 真实渲染自检）：同样默认隐藏窗口。
// 实测教训：这一步以前是"正常窗口"，自检一跑就在用户桌面上弹窗并抢走焦点，
// 用户正在用 MyIDE 时被反复打断（原话「你把桌面占据了我怎么用」）。
// 截图（capturePage）与断言都不依赖窗口可见性；要看着它跑用 --check-live-show。
const LIVE_CHECK = process.argv.includes('--check-live');
const HIDDEN_WINDOW = process.argv.includes('--headless') || UI_CHECK_HEADLESS || (LIVE_CHECK && !process.argv.includes('--check-live-show'));
if (UI_CHECK) {
  // 放到系统临时目录：项目目录下建 Chromium profile 会偶发「Unable to move the cache: 拒绝访问」，
  // 甚至整个主进程卡死在 profile 初始化（事件循环被占住 → 连看门狗定时器都不触发）
  try { app.setPath('userData', path.join(os.tmpdir(), 'myide-ui-check-' + process.pid)); } catch {}
  // 自检看门狗：无论卡在哪一步（页面加载 / 注入 / 截图 / CDP）都必须落盘 + 退出
  setTimeout(() => {
    try { fs.writeFileSync(path.join(__dirname, 'check-ui-timeout.txt'), new Date().toISOString() + ' UI CHECK 超时（>420s），强制退出\n'); } catch {}
    try { app.exit(3); } catch {}
  }, 420000);
}
const LOG = (m) => { try { fs.appendFileSync(path.join(__dirname, 'smoke.log'), new Date().toISOString() + ' ' + m + '\n'); } catch {} };
process.on('uncaughtException', (e) => {
  LOG('uncaught: ' + (e && e.stack || e));
  try {
    const logFile = path.join(app.getPath('userData'), 'my-ide-error.log');
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 10485760) fs.writeFileSync(logFile, '');
    fs.appendFileSync(logFile, new Date().toISOString() + ' uncaught: ' + (e && e.stack || e) + '\n');
  } catch {}
});
process.on('unhandledRejection', (e) => {
  LOG('unhandledRejection: ' + (e && e.stack || e));
  try {
    const logFile = path.join(app.getPath('userData'), 'my-ide-error.log');
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 10485760) fs.writeFileSync(logFile, '');
    fs.appendFileSync(logFile, new Date().toISOString() + ' unhandledRejection: ' + (e && e.stack || e) + '\n');
  } catch {}
});
LOG('main start, argv=' + JSON.stringify(process.argv.slice(1)));
const OPEN_ARG = (() => {
  const i = process.argv.indexOf('--open');
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
})();

let mainWindow = null;
const remoteService=require('./src/main/remote/remote-ipc').register({ app, ipcMain, dialog, safeStorage, getWindow: () => mainWindow,
  configDir: UI_CHECK ? app.getPath('userData') : path.join(os.homedir(), '.myide'),
  // 自检脚本（连本地 SSH fixture）通过环境变量关掉指纹确认弹窗：
  // 无人点击的模态框会让握手一直挂着，直到 readyTimeout 30s 超时。
  // 只有自检会设这个变量，正常运行时是 undefined，走 dialog 分支。
  verifyHost: process.env.MYIDE_AUTO_TRUST_HOST === '1' ? (() => true) : undefined });
// 剪贴板历史：轮询采集文字与图片（开销实测 0.147% 单核，见 clipboard-ipc.js）。
// 只在主进程存活期间监听 —— 关掉 MyIDE 就停，不做常驻、不写自启动。
const clipboardHistory = require('./src/main/clipboard/clipboard-ipc').register({ app, ipcMain, clipboard, getWindow: () => mainWindow });
// 腾讯云 COS 直传：签名在主进程算（SecretKey 不进渲染进程）
require('./src/main/clipboard/cos-upload').register({ ipcMain, getWindow: () => mainWindow });
// 导出内嵌远程图片：渲染层 CSP 没声明 connect-src，renderer 里 fetch 任意 https 图片
// 一律 Failed to fetch（img-src 放行只代表能显示，不代表能读到字节）。
require('./src/main/clipboard/image-fetch').register({ ipcMain, getWindow: () => mainWindow });
const aiSshTools=require('./src/main/ai/ai-ssh-tools').createService({service:remoteService});
// 远程文件的虚拟路径路由（remote://<sid>/<path>）。让「右键 → 编辑远程文件」
// 把文件当普通文档打开，读写直连 SFTP —— 标签页显示真实远程路径，中间不落本地盘。
// 三个 fs:* 处理器在本地实现之前先问它一次：返回 null 表示「不是远程路径」。
const remoteFs = require('./src/main/remote/remote-fs').installRemoteFs(remoteService);
ipcMain.handle('ai:ssh',async(e,context,call)=>{
  try{const owner=aiSender(e,context),normalized=AiToolContract.validate(call);if(!require('./renderer/ai-ssh-tools').has(normalized.name))throw Object.assign(Error('不是SSH终端工具'),{code:'INVALID_TOOL_ARGS'});
    return await aiTools.once(owner,context,normalized,'application',({proof,verify})=>aiSshTools.execute(proof,verify,actual=>aiPermissionsBridge.authority.assert(owner,context,normalized,actual)));
  }catch(error){return {ok:false,error:error.message,errorCode:error.code,committed:!!error.committed};}
});

let stateFile = null;
let pendingOpenArg = OPEN_ARG;
// 隐藏自检用独立profile；用户窗口必须先拿锁，不能重复加载同一份设置和后台查询。
const ownsWindow = !HIDDEN_WINDOW && require('./src/main/app/app-instance').claim({ app, getWindow: () => mainWindow, openProject: requested => {
  const win = mainWindow;
  if (!win || win.isDestroyed()) { pendingOpenArg = requested; return; }
  const send = () => { if (!win.isDestroyed()) win.webContents.send('app:open-project', requested); };
  if (win.webContents.isLoadingMainFrame()) win.webContents.once('did-finish-load', send); else send();
} });
const aiPermissionsBridge = require('./src/main/ai/ai-permission-bridge').createBridge({ ipcMain, WebContentsView, tools: aiTools,
  ownerOf: (event,context) => aiSender(event,context), windowFor: owner => mainWindow && mainWindow.webContents.id === aiOwners.host(owner) ? mainWindow : null,
  policyFile: () => path.join(UI_CHECK ? app.getPath('userData') : path.join(os.homedir(), '.myide'), 'ai-permissions.json'),
  onAntigravityPermissionChange: () => ANTIGRAVITY.syncPermissionMode(),
  stopRequest: (owner,context)=>{const result=aiRuns.finish(owner,context,'cancelled');if(result.ok){AI.abortChat(context.requestId);DSH.abort(context.requestId);CODEX.abort(context.requestId);CODEX_CLI.abort(context.requestId);cancelAiSearch(context.requestId);mainWindow?.webContents.send('ai:stopped',context);}},
});

function loadState() {
  try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; }
}

// ---------- 本地设置镜像（容错：Chromium profile 写不进去时的兜底）----------
// 🔴 为什么需要这层（2026-09-30 实测，用户原话「上次的记录没有保存」）：
//   全部设置都躺在 localStorage 里，而 localStorage 落在 `%APPDATA%\my-ide`（Chromium profile）。
//   2026-09-30 核对主进程令牌与文件 SACL：仓库的 Low 完整性标记被 electron.exe
//   继承，主进程以 Low 运行，MIC 禁止它写 Medium 的 profile；不是 Allow RX 条目拦写。
//   **setItem 在内存里照样成功、落盘失败** —— 仅靠渲染层 catch 无法发现，
//   用户看到的现象是"主题/项目/标签页每次打开全没了"。
//   更糟的是原先没有任何备份：坏了就一直坏。
//   （数据本身完好：leveldb 的 SST 魔术字与 MANIFEST 的 632 条 CRC 全部校验通过，
//     同一份字节放到可读路径就能正常读出 120 项。）
//   镜像另存一份，避免只依赖 Chromium profile；但主进程的 node fs 同样受 MIC 约束，
//   `~/.myide/` 也必须实际可写，不能把「启用镜像」当作「保存成功」。
// 独立Chromium profile仍会从HOME镜像自愈；自检必须连镜像一起隔离，不能回写用户设置。
const SETTINGS_MIRROR = () => path.join(UI_CHECK ? app.getPath('userData') : path.join(os.homedir(), '.myide'), 'settings.json');

const aiHistoryFiles = require('./src/main/ai/ai-history-files');
ipcMain.on('settings:ai-history', (event, op, key, value) => {
  try {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame)
      throw Error('无效的会话来源');
    const directory = path.join(path.dirname(SETTINGS_MIRROR()), 'ai-history');
    event.returnValue = { ok: true, value: aiHistoryFiles.access(directory, op, key, value) };
  } catch (error) { event.returnValue = { ok: false, error: error.message }; }
});

function readMirror() {
  try { return JSON.parse(fs.readFileSync(SETTINGS_MIRROR(), 'utf8')) || null; } catch { return null; }
}
// 写入采用「临时文件 + rename」：镜像本身也不能被半截写入毁掉（rename 在同盘是原子的）
function writeMirror(data) {
  const file = SETTINGS_MIRROR();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, file);
    return { ok: true, file };
  } catch (e) { return { ok: false, error: String((e && e.message) || e), file }; }
}

ipcMain.handle('settings:mirror-write', (_e, data) => writeMirror(data));
ipcMain.handle('settings:mirror-read', () => {
  const d = readMirror();
  return d ? { ok: true, data: d, file: SETTINGS_MIRROR() }
    : { ok: false, data: null, file: SETTINGS_MIRROR() };
});
// 同步版：渲染层启动自愈要赶在第一批设置读取之前（详见 preload.js 的说明）。
// ⚠ sendSync 会阻塞渲染进程，因此这里只做一次小文件读（settings.json 实测几十 KB 级）。
//   绝不能在这个 handler 里做探测 / 网络 / 遍历 —— 那会把启动卡住。
ipcMain.on('settings:mirror-read-sync', (e) => {
  const d = readMirror();
  e.returnValue = d ? { ok: true, data: d, file: SETTINGS_MIRROR() }
    : { ok: false, data: null, file: SETTINGS_MIRROR() };
});

// 探针：userData（Chromium profile）到底能不能写。
// ⚠ 不能只做「同一个进程里写 localStorage 再读回来」——那永远成功（写的是内存），
//   正是这个假象让问题藏了很久。这里直接问文件系统：能不能在 profile 里建文件。
ipcMain.handle('settings:probe', () => {
  const ud = app.getPath('userData');
  const out = { userData: ud, writable: false, error: '', mirror: SETTINGS_MIRROR(), mirrorOk: false };
  try {
    fs.mkdirSync(ud, { recursive: true });
    const probe = path.join(ud, '.myide-write-probe');
    fs.writeFileSync(probe, String(Date.now()));
    fs.unlinkSync(probe);
    out.writable = true;
  } catch (e) { out.error = String((e && e.message) || e); }
  try {
    fs.mkdirSync(path.dirname(SETTINGS_MIRROR()), { recursive: true });
    const p2 = SETTINGS_MIRROR() + '.probe';
    fs.writeFileSync(p2, 'x');
    fs.unlinkSync(p2);
    out.mirrorOk = true;
  } catch (e) { if (!out.error) out.error = '镜像目录不可写：' + String((e && e.message) || e); }
  return out;
});

let lastNormalBounds = null;
let lastWindowState = null;
let pendingFullscreenRestoreBounds = null;
let pendingFullscreenRestoreTimer = null;
let pendingUnmaximizeRestoreBounds = null;
let pendingUnmaximizeRestoreTimer = null;

function clearPendingWindowRestores() {
  pendingFullscreenRestoreBounds = null;
  if (pendingFullscreenRestoreTimer) { clearTimeout(pendingFullscreenRestoreTimer); pendingFullscreenRestoreTimer = null; }
  pendingUnmaximizeRestoreBounds = null;
  if (pendingUnmaximizeRestoreTimer) { clearTimeout(pendingUnmaximizeRestoreTimer); pendingUnmaximizeRestoreTimer = null; }
}

function getWindowWorkArea(win, bounds) {
  try {
    const b = bounds || win?.getBounds?.();
    const display = b ? screen.getDisplayMatching(b) : screen.getPrimaryDisplay();
    return display?.workArea || screen.getPrimaryDisplay().workArea;
  } catch {
    return { x: 0, y: 0, width: 1380, height: 880 };
  }
}

function getMainWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return { maximized: false, fullscreen: false };
  const bounds = mainWindow.getBounds();
  const workArea = getWindowWorkArea(mainWindow, bounds);
  return windowToggle.getWindowState({
    isFullScreen: mainWindow.isFullScreen(),
    isMaximized: mainWindow.isMaximized(),
    bounds,
    workArea,
  });
}

function recordNormalWindowBounds() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isFullScreen() || mainWindow.isMaximized()) return;
  const bounds = mainWindow.getBounds();
  const workArea = getWindowWorkArea(mainWindow, bounds);
  if (windowToggle.isNormalRestorableBounds(bounds, workArea)) {
    lastNormalBounds = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
  }
}

function pushWindowState(force = false) {
  if (!isMainWinAlive()) return;
  const next = getMainWindowState();
  if (!force && lastWindowState && lastWindowState.maximized === next.maximized && lastWindowState.fullscreen === next.fullscreen) {
    return;
  }
  lastWindowState = next;
  try { mainWindow.webContents.send('ui:window-state', next); } catch {}
}

function createWindow() {
  lastNormalBounds = null;
  lastWindowState = null;
  clearPendingWindowRestores();
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 960,
    minHeight: 620,
    title: 'KiraKira',
    icon: path.join(__dirname, 'build', 'icon.png'),
    backgroundColor: '#1e1e1e',
    autoHideMenuBar: true,
    frame: false, // 去掉 Windows 原生标题栏，用自绘顶栏（拖拽区域见 renderer）
    // 自检 headless：窗口不显示、不进任务栏（正常启动不受影响）
    // 看门狗/close 逻辑与 --check-ui 同款：隐藏窗口也不会挡住截图与断言
    show: !HIDDEN_WINDOW,
    skipTaskbar: HIDDEN_WINDOW,
    webPreferences: {
      additionalArguments: UI_CHECK || process.argv.includes('--check-ai-flow') ? ['--ai-approval-test'] : [],
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // 隐藏窗口会被 Chromium 判为 backgrounded：不关节流的话渲染/定时器被降频，断言会假失败
      backgroundThrottling: false,
    },
  });
  require('./src/main/app/app-instance').showOnReady(mainWindow, HIDDEN_WINDOW);
  mainWindow.once('ready-to-show', () => {
    recordNormalWindowBounds();
    pushWindowState(true);
  });
  mainWindow.on('maximize', () => pushWindowState());
  mainWindow.on('unmaximize', () => {
    if (pendingUnmaximizeRestoreBounds && mainWindow && !mainWindow.isDestroyed()) {
      const restore = pendingUnmaximizeRestoreBounds;
      pendingUnmaximizeRestoreBounds = null;
      if (pendingUnmaximizeRestoreTimer) { clearTimeout(pendingUnmaximizeRestoreTimer); pendingUnmaximizeRestoreTimer = null; }
      const b = mainWindow.getBounds();
      const wa = getWindowWorkArea(mainWindow, b);
      if (windowToggle.isPseudoMaximized(b, wa)) mainWindow.setBounds(restore);
    }
    recordNormalWindowBounds();
    pushWindowState();
  });
  mainWindow.on('enter-full-screen', () => pushWindowState());
  mainWindow.on('leave-full-screen', () => {
    if (pendingFullscreenRestoreBounds && mainWindow && !mainWindow.isDestroyed()) {
      const restore = pendingFullscreenRestoreBounds;
      pendingFullscreenRestoreBounds = null;
      if (pendingFullscreenRestoreTimer) { clearTimeout(pendingFullscreenRestoreTimer); pendingFullscreenRestoreTimer = null; }
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      const b = mainWindow.getBounds();
      const wa = getWindowWorkArea(mainWindow, b);
      if (mainWindow.isMaximized() || windowToggle.isPseudoMaximized(b, wa)) mainWindow.setBounds(restore);
    }
    recordNormalWindowBounds();
    pushWindowState();
  });
  const onWindowBoundsChanged = () => {
    recordNormalWindowBounds();
    pushWindowState();
    syncHtmlFullscreenBounds();
  };
  mainWindow.on('resize', onWindowBoundsChanged);
  mainWindow.on('move', onWindowBoundsChanged);
  const refreshMountedNativeViews = () => {
    if (!isMainWinAlive()) return;
    const cv = mainWindow.contentView;
    const children = Array.isArray(cv?.children) ? cv.children : [];
    if (bwView && !bwHideDesired && isWcAlive(bwView.webContents) && children.includes(bwView)) {
      try { if (typeof bwView.webContents.setBackgroundThrottling === 'function') bwView.webContents.setBackgroundThrottling(false); } catch {}
      try { if (typeof bwView.webContents.invalidate === 'function') bwView.webContents.invalidate(); } catch {}
    }
    if (studyBiliView && studyBiliDockMounted && isWcAlive(studyBiliView.webContents) && children.includes(studyBiliView)) {
      wakeStudyMiniView(studyBiliView);
    }
  };
  mainWindow.on('restore', refreshMountedNativeViews);
  mainWindow.on('show', refreshMountedNativeViews);
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  launchExit.bindWindow(mainWindow);
  const aiHost = mainWindow.webContents;
  const aiHostId = aiHost.id;
  const resetAi = () => { for(const owner of aiOwners.reset(aiHostId)){const context = aiRuns.reset(owner);aiTools.reset(owner);aiPermissionsBridge.reset(owner);if(context){AI.abortChat(context.requestId);DSH.abort(context.requestId);CODEX.detach(context.requestId);CODEX_CLI.detach(context.requestId);ANTIGRAVITY.detach(context.requestId);cancelAiSearch(context.requestId);}} antigravityQueueReady.clear(); };
  // ── 宿主窗口不许被导航走（2026-10-29）────────────────────────────────
  // 事故：用户点击 AI 回复里的普通 <a href="..."> 链接，整个窗口从
  // file:///.../index.html 导航到外网地址 —— 应用界面全消失，只剩一片空白，
  // 看起来像「白屏崩溃」（实测：getURL() 直接变成 https://example.com）。
  // 原因是这里只监听了 did-start-navigation（事后清理 AI 状态），
  // 没有任何 will-navigate 拦截。内置浏览器 view 那边有
  // setWindowOpenHandler 保护，宿主窗口反而漏了。
  //
  // 处理策略与内置浏览器一致：http(s)/file 交给「内置浏览器新标签」打开，
  // 其它协议（mailto: 等）交系统；一律 deny 掉窗口内导航。
  const HOST_URL = 'file:///' + path.join(__dirname, 'renderer', 'index.html').replace(/\\/g, '/');
  aiHost.on('will-navigate', (event, url) => {
    // 允许留在应用自身的 index.html（含带 hash/query 的重载）
    const sameDoc = String(url).split('#')[0].split('?')[0] === HOST_URL.split('#')[0].split('?')[0];
    if (sameDoc) return;
    event.preventDefault();
    if (/^(https?|file):/i.test(url)) {
      try { mainWindow?.webContents.send('browser:new-tab', { url }); } catch {}
      return;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(url)) shell.openExternal(url).catch(() => {});
  });
  // 中键/ctrl+点击等也可能触发窗口打开，兜住
  aiHost.setWindowOpenHandler(({ url }) => {
    if (/^(https?|file):/i.test(url)) {
      try { mainWindow?.webContents.send('browser:new-tab', { url }); } catch {}
      return { action: 'deny' };
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  aiHost.on('did-start-navigation', (_e, _url, _inPlace, isMainFrame) => { if (isMainFrame) { resetAi();htmlPreview.clear(aiHostId);if(browserFullscreen.active)browserFullscreen.set(false);if(editorFullscreen.active)editorFullscreen.set(false); } });
  aiHost.on('will-frame-navigate', event => {
    if(htmlPreview.isVisualization(aiHostId,event.initiator?.url)||htmlPreview.isVisualization(aiHostId,event.frame?.url)&&!htmlPreview.isVisualization(aiHostId,event.url))event.preventDefault();
  });
  aiHost.on('destroyed', () => {resetAi();htmlPreview.clear(aiHostId);});
  // 异步工作区写入结束后再销毁渲染进程，关闭窗口不能丢掉最后一个书签。
  let readerCloseReady=false,readerClosePending=false;
  mainWindow.on('close',event=>{
    if(readerCloseReady||!mainWindow||mainWindow.webContents.isDestroyed())return;
    event.preventDefault();if(readerClosePending)return;readerClosePending=true;const win=mainWindow;
    win.webContents.executeJavaScript('window.Reader?.prepareClose?.().then(()=>true).catch(()=>false) ?? true').then(saved=>{readerClosePending=false;if(saved&&!win.isDestroyed()){readerCloseReady=true;win.close();}}).catch(()=>{readerClosePending=false;});
  });
  mainWindow.on('closed', () => {
    clearPendingWindowRestores();
    clearBwDeferDetachTimer();
    lastWindowState = null;
    try { closeBwPopout(); } catch {}
    try { studyPopout.dispose(); } catch {}
    disposeStudyBiliView();
    bwMutedTabs.clear();
    try { browserTabViews.dispose(); } catch {}
    activeAppSpace = 'dev';
    bwImmersiveActive = false;
    bwHtmlFullscreen = false;
    studyHtmlFullscreen = false;
    studyPreFullscreenBounds = null;
    mainWindow = null;
    bwView = null;
  });
  return mainWindow;
}

// ---------- 内置浏览器（WebContentsView）----------
// 弃用 <webview> 标签：其 guest 视口高度同步在 flex 布局下失效（卡默认 150px，
// 元素 rect 正常但 guest 只渲染顶部一条 → 白屏），CSS/attribute/延迟 src 均无法修复。
// WebContentsView 由主进程 setBounds 显式控制尺寸，不依赖渲染层 CSS 同步。
const { PARTITION: BROWSER_PARTITION, createService: createBrowserProxy } = require('./src/main/browser/browser-proxy');
const browserProxy = createBrowserProxy({
  configFile: () => path.join(path.dirname(SETTINGS_MIRROR()), 'browser-proxy.json'),
  getSession: () => session.fromPartition(BROWSER_PARTITION),
});
for (const [action, handle] of [['get', browserProxy.read], ['save', browserProxy.save]]) {
  ipcMain.handle('browser:proxy-' + action, async (event, config) => {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) {
      return { ok: false, error: '只能在 KiraKira 窗口设置浏览器代理' };
    }
    try { return { ok: true, ...await handle(config) }; }
    catch (error) { return { ok: false, error: error.message }; }
  });
}

let bwView = null; // 复用实例：隐藏仅 removeChildView，persist partition 登录态保留
const VALID_APP_SPACES = new Set(['dev', 'study', 'bookshelf', 'browser']);
let activeAppSpace = 'dev';
let bwImmersiveActive = false;
let bwHtmlFullscreen = false;
let studyHtmlFullscreen = false;
let studyPreFullscreenBounds = null;
let bwDeferDetachTimer = null;
function clearBwDeferDetachTimer() {
  if (bwDeferDetachTimer) {
    clearTimeout(bwDeferDetachTimer);
    bwDeferDetachTimer = null;
  }
}
function applyFullContentBounds(view) {
  if (!view || !isMainWinAlive() || !isWcAlive(view.webContents)) return;
  try {
    const [width, height] = mainWindow.getContentSize();
    if (width > 0 && height > 0) {
      view.setBounds({ x: 0, y: 0, width: Math.round(width), height: Math.round(height) });
    }
  } catch {}
}
function syncHtmlFullscreenBounds() {
  if (!isMainWinAlive()) return;
  if (bwHtmlFullscreen && bwView && isWcAlive(bwView.webContents)) {
    applyFullContentBounds(bwView);
  }
  if (studyHtmlFullscreen && studyBiliView && isWcAlive(studyBiliView.webContents) && !studyPopout.isHostingView(studyBiliView)) {
    applyFullContentBounds(studyBiliView);
  }
}
const browserTabViews = require('./src/main/browser/browser-tab-views').createService({createView:createBwView,getWindow:()=>mainWindow});
let bwVisibilityRevision = 0;
const bwNavigationRevision = new WeakMap();
const bwPendingUrls = new WeakMap();
const bwFailedUrls = new WeakMap();
const bwCrashedViews = new WeakSet();
const bwMutedTabs = new Set();
const isMainWinAlive = () => {
  try { return !!(mainWindow && !mainWindow.isDestroyed?.() && mainWindow.webContents && !mainWindow.webContents.isDestroyed?.()); } catch { return false; }
};
const isWcAlive = wc => {
  try { return !!(wc && !wc.isDestroyed?.()); } catch { return false; }
};
// 仅返回真正属于宿主浮层的 WebContentsView（如 AI 权限确认卡片），绝不把 studyBiliView 等业务视图误判为 overlay
function getOverlayChildViews(cv) {
  if (!cv || !Array.isArray(cv.children) || !isMainWinAlive()) return [];
  const approvalViews = typeof aiPermissionsBridge?.getApprovalViews === 'function'
    ? aiPermissionsBridge.getApprovalViews(mainWindow)
    : [];
  if (!approvalViews.length) return [];
  const allowed = new Set(approvalViews);
  return cv.children.filter(c => allowed.has(c) && isWcAlive(c?.webContents));
}
function applyAppSpace(nextSpace) {
  if (!VALID_APP_SPACES.has(nextSpace)) return { ok: false, error: '无效的工作空间' };
  activeAppSpace = nextSpace;
  if (nextSpace === 'bookshelf') {
    bwVisibilityRevision++;
    bwHideDesired = true;
    bwView = null;
    detachBrowserExceptMiniDock();
    releaseStudyMiniDock({ mute: true });
  } else if (nextSpace === 'browser') {
    releaseStudyMiniDock({ mute: true });
  } else if (nextSpace === 'dev') {
    // 离开学习空间回到开发空间时，强制卸载并静音暂停未在独立浮窗中的学习 B 站视图，避免跨空间残留/漏音
    releaseStudyMiniDock({ mute: true });
  }
  return { ok: true, space: activeAppSpace };
}
ipcMain.handle('app:set-space', (event, space) => {
  if (!isMainWinAlive() || event.sender !== mainWindow.webContents || event.senderFrame !== event.sender.mainFrame) {
    return { ok: false, error: '窗口不可用' };
  }
  return applyAppSpace(space);
});
ipcMain.handle('browser:immersive-state', (event, enabled) => {
  if (!isMainWinAlive() || event.sender !== mainWindow.webContents || event.senderFrame !== event.sender.mainFrame) {
    return { ok: false };
  }
  bwImmersiveActive = !!enabled;
  return { ok: true, immersive: bwImmersiveActive };
});
const sendBrowserState = payload => {
  if (!isMainWinAlive()) return;
  try { mainWindow.webContents.send('browser:state', payload); } catch {}
};
const browserToolKeys=require('./src/main/browser/tool-shortcuts').createService();
ipcMain.handle('browser:tool-keys',(event,entries)=>{
  if(event.sender!==mainWindow?.webContents||event.senderFrame!==event.sender.mainFrame)return {ok:false};
  return browserToolKeys.set(entries);
});
let browserTranslationKeys=['ctrl+alt+t'];
ipcMain.handle('browser:translation-keys',(event,keys)=>{
  if(event.sender!==mainWindow?.webContents||event.senderFrame!==event.sender.mainFrame)return {ok:false};
  if(!Array.isArray(keys)||keys.length>16||keys.some(k=>typeof k!=='string'||k.length>80))return {ok:false};
  browserTranslationKeys=[...keys];return {ok:true};
});
const browserInteractions=require('./src/main/browser/browser-interactions').createService({directory:()=>path.join(app.getPath('userData'),'ai-browser-artifacts')});
const browserFavicon=require('./src/main/browser/browser-favicon').createService();
const browserColorScheme=require('./src/main/browser/browser-color-scheme').createService({nativeTheme,onError:error=>sendBrowserState({colorSchemeError:String(error.message||error)})});
app.on('will-quit',()=>{closeBwPopout();browserColorScheme.dispose();stopStudyRootWatch();stopStudyCacheWatch();studyPopout.dispose();disposeStudyBiliView();});
const browserFullscreen=require('./src/main/browser/browser-fullscreen').createService({getWindow:()=>mainWindow,headless:HIDDEN_WINDOW});
ipcMain.handle('browser:fullscreen', (e,enabled)=>{
  try{if(!mainWindow||e.sender!==mainWindow.webContents)throw Error('只能由 KiraKira 窗口操作浏览器全屏');return browserFullscreen.set(enabled);}catch(error){return {error:error.message};}
});
ipcMain.handle('browser:open-default', async e=>{
  try{
    if(!mainWindow||e.sender!==mainWindow.webContents)throw Error('只能由 KiraKira 窗口打开当前网页');
    const view=bwView,wc=view?.webContents;
    // 导航提交前 getURL() 仍可能返回空值或上一页。
    const url=isWcAlive(wc)?(bwPendingUrls.get(view)??bwFailedUrls.get(view)??wc.getURL()):'';
    const parsed=url?new URL(url):null;
    if(!parsed||!['http:','https:','file:'].includes(parsed.protocol))throw Error('当前没有可用的网页地址');
    if(parsed.protocol==='file:'){
      const {fileURLToPath}=require('url');
      const cleanUrl=new URL(parsed.href);cleanUrl.search='';cleanUrl.hash='';
      const localPath=fileURLToPath(cleanUrl);
      if(!fs.existsSync(localPath))throw Error('本地文件不存在');
      const openErr=await shell.openPath(localPath);
      if(openErr)throw Error(openErr);
      return {ok:true,url};
    }
    await shell.openExternal(url);return {ok:true,url};
  }catch(error){return {ok:false,error:error.message};}
});
function ensureBwView() { return bwView || (bwView = browserTabViews.activate(browserTabViews.activeId || 'legacy')); }
function createBwView(tabId) {
  const view = new WebContentsView({
    webPreferences: { partition: BROWSER_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const wc = view.webContents;
  if (bwMutedTabs.has(tabId)) {
    try { if (typeof wc.setAudioMuted === 'function') wc.setAudioMuted(true); } catch {}
  }
  browserColorScheme.bind(wc, view);
  browserInteractions.bind(wc);
  require('./src/main/browser/browser-context-menu').bind({webContents:wc,Menu,clipboard,getWindow:()=>mainWindow,
    translate:text=>{if(isMainWinAlive())try{mainWindow.webContents.send('browser:translate',text);}catch{}},
    openExternal:url=>shell.openExternal(url).catch(error=>{sendBrowserState({actionError:String(error.message||error)});})});
  require('./src/main/browser/browser-context-menu').bindTranslationShortcut(wc,{getKeys:()=>browserTranslationKeys,
    translate:text=>{if(isMainWinAlive())try{mainWindow.webContents.send('browser:translate',text);}catch{}}});
  // 新窗口链接交给宿主创建标签，保持网页实例与标签记录一一对应；
  // mailto:/tel: 等非网页协议才交系统处理
  wc.setWindowOpenHandler(({ url }) => {
    if (/^(https?|file):/i.test(url)) {
      if (isMainWinAlive()) try { mainWindow.webContents.send('browser:new-tab', {url, sourceTabId:tabId}); } catch {}
      return { action: 'deny' };
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  // view 聚焦时宿主收不到 keydown → 导航类快捷键主进程拦截后转发宿主
  wc.on('before-input-event', (ev, input) => {
    if (!isWcAlive(wc) || input.type !== 'keyDown') return;
    const tool=browserToolKeys.match(input);
    if(tool){ev.preventDefault();if(!input.isAutoRepeat&&isMainWinAlive())try{mainWindow.webContents.send('browser:tool-shortcut',tool);}catch{}return;}
    const k = (input.key || '').toLowerCase();
    let cmd = null;
    if (input.alt && !input.control && k === 'arrowleft') cmd = 'back';
    else if (input.alt && !input.control && k === 'arrowright') cmd = 'forward';
    else if (k === 'f5' || (input.control && !input.alt && k === 'r')) cmd = 'reload';
    else if (input.control && !input.alt && k === 'l') cmd = 'focus-url';
    else if (input.control && input.shift && !input.alt && !input.meta && (input.code === 'Comma' || k === ',' || k === '<')) cmd = 'toggle-tab-layout';
    else if (input.control && input.shift && !input.alt && !input.meta && k === 'b') cmd = 'toggle-favbar';
    else if (input.control && input.shift && !input.alt && !input.meta && k === 'o') cmd = 'toggle-favs-panel';
    else if (input.control && !input.alt && k === 't') cmd = input.shift ? 'reopen-tab' : 'new-tab';
    else if (input.control && !input.alt && k === 'w') cmd = 'close-tab';
    else if (input.control && !input.alt && k === 'tab') cmd = input.shift ? 'previous-tab' : 'next-tab';
    else if (k === 'f11' && !input.control && !input.alt && !input.shift) cmd = 'fullscreen';
    else if (k === 'f10' && !input.control && !input.alt && !input.shift) cmd = 'immersive';
    else if (k === 'escape' && !input.control && !input.alt && !input.shift && !input.meta && browserFullscreen.active) cmd = 'exit-fullscreen';
    else if (k === 'escape' && !input.control && !input.alt && !input.shift && !input.meta && bwImmersiveActive) cmd = 'exit-immersive';
    if (cmd) {
      ev.preventDefault();
      if (cmd === 'focus-url' && isMainWinAlive()) {
        // 把 OS 焦点从原生 WebContentsView 拉回宿主渲染进程，地址栏才能真正拿到键盘焦点
        try { mainWindow.webContents.focus(); } catch {}
      }
      if (isMainWinAlive()) try { mainWindow.webContents.send('browser:cmd', cmd); } catch {}
    }
  });
  const readAudioState = () => {
    if (!isWcAlive(wc)) return { audible: false, muted: bwMutedTabs.has(tabId) };
    let audible = false, muted = bwMutedTabs.has(tabId);
    try { if (typeof wc.isCurrentlyAudible === 'function') audible = !!wc.isCurrentlyAudible(); } catch {}
    try { if (typeof wc.isAudioMuted === 'function') muted = !!wc.isAudioMuted(); } catch {}
    return { audible, muted };
  };
  // 状态推送（renderer 更新地址栏/标题/进度/按钮可用性/音频/错误页）
  const push = (extra) => {
    if (!isMainWinAlive() || !isWcAlive(wc)) return;
    try {
      mainWindow.webContents.send('browser:state', Object.assign({
        tabId, url: wc.getURL(),
        title: wc.getTitle(),
        loading: wc.isLoading(),
        canBack: wc.navigationHistory.canGoBack(),
        canFwd: wc.navigationHistory.canGoForward(),
      }, readAudioState(), extra || {}));
    } catch {}
  };
  const trackNavigation = (_e, url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace) {
      bwCrashedViews.delete(view);
      bwPendingUrls.set(view, url);
      bwFailedUrls.delete(view);
    }
  };
  wc.on('did-start-navigation', trackNavigation);
  wc.on('did-redirect-navigation', trackNavigation);
  let faviconSeq = 0, lastFaviconOrigin = '', resolvedFaviconSeq = 0;
  const originOf = raw => { try { const u = new URL(raw); return /^https?:$/i.test(u.protocol) ? u.origin : ''; } catch { return ''; } };
  const resolveTabFavicon = (urls, pageUrl) => {
    const seq = faviconSeq;
    void browserFavicon.resolve({ session: wc.session, urls, pageUrl }).then(dataUrl => {
      if (!dataUrl || seq !== faviconSeq || !isWcAlive(wc)) return;
      resolvedFaviconSeq = seq;
      push({ favicon: dataUrl, favicons: [dataUrl] });
    }).catch(() => {});
  };
  wc.on('did-commit-navigation', () => {
    if (isWcAlive(wc)) applyBiliCodecPreference(wc);
  });
  wc.on('dom-ready', () => {
    if (isWcAlive(wc)) applyBiliCodecPreference(wc);
  });
  wc.on('did-navigate', (_e, url) => {
    bwCrashedViews.delete(view);
    bwPendingUrls.delete(view);
    bwFailedUrls.delete(view);
    if (isWcAlive(wc)) applyBiliCodecPreference(wc);
    const nextOrigin = originOf(url);
    const originChanged = nextOrigin !== lastFaviconOrigin;
    if (originChanged) {
      faviconSeq++;
      lastFaviconOrigin = nextOrigin;
    }
    push(originChanged ? { navigated: true, url, favicon: '', favicons: [] } : { navigated: true, url });
  });
  wc.on('did-navigate-in-page', (_e, url) => {
    push({ navigated: true, inPage: true, url });
  });
  wc.on('page-title-updated', (_e, title) => push({ title }));
  wc.on('page-favicon-updated', (_e, icons) => {
    const list = (Array.isArray(icons) ? icons : []).filter(u => typeof u === 'string' && u.trim()).slice(0, 6);
    push({ favicon: list[0] || '', favicons: list });
    if (list.length && isWcAlive(wc)) resolveTabFavicon(list, wc.getURL());
  });
  wc.on('did-finish-load', () => {
    if (!isWcAlive(wc)) return;
    const pageUrl = wc.getURL();
    if (resolvedFaviconSeq !== faviconSeq && originOf(pageUrl)) {
      resolveTabFavicon([], pageUrl);
    }
  });
  wc.on('did-start-loading', () => push({ loading: true }));
  wc.on('did-stop-loading', () => {
    bwPendingUrls.delete(view);
    push({ loading: false });
  });
  wc.on('loadProgress', (_e, p) => push({ progress: p }));
  wc.on('audio-state-changed', (_e, audible) => {
    if (!isWcAlive(wc)) return;
    const nextAudible = typeof audible === 'boolean' ? audible : readAudioState().audible;
    push({ audible: nextAudible, muted: readAudioState().muted });
  });
  wc.on('media-started-playing', () => {
    if (!isWcAlive(wc)) return;
    push(readAudioState());
  });
  wc.on('media-paused', () => {
    if (!isWcAlive(wc)) return;
    push(readAudioState());
  });
  wc.on('did-fail-load', (_e, code, desc, failedUrl, mainFrame) => {
    if (!mainFrame || code === -3) return; // -3 = ERR_ABORTED
    if (failedUrl) bwFailedUrls.set(view, failedUrl);
    push({ err: desc || ('错误码 ' + code), failedUrl, loading: false });
  });
  wc.on('render-process-gone', (_e, details) => {
    const reason = String(details?.reason || 'crashed');
    if (reason === 'clean-exit') return;
    bwCrashedViews.add(view);
    const crashedUrl = bwPendingUrls.get(view) || bwFailedUrls.get(view) || (isWcAlive(wc) ? wc.getURL() : '') || '';
    bwPendingUrls.delete(view);
    if (crashedUrl) bwFailedUrls.set(view, crashedUrl);
    if (bwView === view) {
      bwView = null;
      detachBrowserExceptMiniDock();
    }
    sendBrowserState({
      tabId,
      err: '网页进程意外终止（' + reason + '）',
      failedUrl: crashedUrl,
      loading: false,
      audible: false,
      muted: bwMutedTabs.has(tabId),
      crashed: true,
    });
  });
  wc.on('enter-html-full-screen', () => {
    if (!isMainWinAlive() || view !== bwView || !isWcAlive(wc)) return;
    bwHtmlFullscreen = true;
    applyFullContentBounds(view);
    sendBrowserState({ tabId, htmlFullscreen: true });
  });
  wc.on('leave-html-full-screen', () => {
    if (!bwHtmlFullscreen) return;
    bwHtmlFullscreen = false;
    sendBrowserState({ tabId, htmlFullscreen: false });
  });
  wc.once('destroyed', () => {
    bwCrashedViews.delete(view);
    bwPendingUrls.delete(view);
    bwFailedUrls.delete(view);
    if (bwView === view) {
      bwView = null;
      if (bwHtmlFullscreen) {
        bwHtmlFullscreen = false;
        sendBrowserState({ tabId, htmlFullscreen: false });
      }
    }
    try {
      if (browserTabViews.get(tabId) === view) browserTabViews.remove(tabId);
    } catch {}
  });
  return view;
}
let bwHideDesired = false;
let bwActiveSnapshotRevision = 0;
function applyBwBounds(view, rect) {
  if (!view || !rect || !isMainWinAlive() || !isWcAlive(view.webContents)) return;
  if (!Number.isFinite(rect.x) || !Number.isFinite(rect.y) || !Number.isFinite(rect.width) || !Number.isFinite(rect.height)) return;
  if (rect.width <= 0 || rect.height <= 0) return;
  try {
    const z = mainWindow.webContents.getZoomFactor();
    const next = {
      x: Math.max(0, Math.round(rect.x * z)),
      y: Math.max(0, Math.round(rect.y * z)),
      width: Math.round(rect.width * z),
      height: Math.round(rect.height * z),
    };
    if (next.width <= 0 || next.height <= 0) return;
    const cur = typeof view.getBounds === 'function' ? view.getBounds() : null;
    if (cur && cur.x === next.x && cur.y === next.y && cur.width === next.width && cur.height === next.height) return;
    view.setBounds(next);
  } catch {}
}
ipcMain.handle('browser:view-open', (_e, url, tabId, bounds) => {
  try {
    if (!isMainWinAlive() || _e.sender !== mainWindow.webContents) return { error: '窗口不可用' };
    clearBwDeferDetachTimer();
    if (activeAppSpace === 'bookshelf') {
      bwVisibilityRevision++;
      bwHideDesired = true;
      bwView = null;
      detachBrowserExceptMiniDock();
      return { ok: false, blockedBySpace: true };
    }
    bwVisibilityRevision++;
    bwHideDesired = false;
    const v = tabId ? browserTabViews.activate(tabId) : ensureBwView();
    const cv = mainWindow.contentView;
    if (Array.isArray(cv.children)) {
      for (const child of [...cv.children]) {
        if (child !== v && browserTabViews.owns(child)) {
          try { cv.removeChildView(child); } catch {}
        }
      }
    }
    bwView = v;
    // 挂载前先写入当前占位矩形，防止复用视图携上次全屏或旧尺寸 bounds 闪现遮挡宿主 UI
    if (bounds && Number.isFinite(bounds.x) && Number.isFinite(bounds.y) && Number.isFinite(bounds.width) && Number.isFinite(bounds.height) && bounds.width > 0 && bounds.height > 0) {
      applyBwBounds(v, bounds);
    }
    const children = Array.isArray(cv.children) ? cv.children : [];
    const alreadyAttached = children.includes(v);
    const overlays = getOverlayChildViews(cv).filter(c => c !== v);
    if (!alreadyAttached) {
      cv.addChildView(v);
      for (const ov of overlays) { try { cv.addChildView(ov); } catch {} }
    } else if (overlays.length) {
      const vIdx = children.indexOf(v);
      if (overlays.some(ov => children.indexOf(ov) < vIdx)) {
        for (const ov of overlays) { try { cv.addChildView(ov); } catch {} }
      }
    }
    const wc = v.webContents;
    const recoverUrl = !url && bwCrashedViews.has(v) ? (bwFailedUrls.get(v) || (isWcAlive(wc) ? wc.getURL() : '')) : '';
    const loadTarget = url || recoverUrl;
    if (loadTarget) {
      bwCrashedViews.delete(v);
      const revision = (bwNavigationRevision.get(v) || 0) + 1;
      bwNavigationRevision.set(v, revision);
      const requestedUrl = String(loadTarget);
      bwPendingUrls.set(v, requestedUrl);
      bwFailedUrls.delete(v);
      wc.loadURL(requestedUrl).catch(e => {
        if (bwNavigationRevision.get(v) !== revision || !isWcAlive(wc)) return;
        if (e.code === 'ERR_ABORTED' || e.errno === -3) return;
        if (bwPendingUrls.get(v) === requestedUrl) bwPendingUrls.delete(v);
        if (bwFailedUrls.has(v)) return; // did-fail-load 已报告具体错误。
        bwFailedUrls.set(v, requestedUrl);
        sendBrowserState({ tabId: tabId || browserTabViews.activeId, err: String(e.code || e.message || e), failedUrl: requestedUrl, loading: false });
      });
    } else if (isWcAlive(wc)) {
      // 浮层关闭/切回重挂已有页面时主动请求合成器重绘，配合渲染层双帧桥接消除黑/白闪
      try { if (typeof wc.setBackgroundThrottling === 'function') wc.setBackgroundThrottling(false); } catch {}
      try { if (typeof wc.invalidate === 'function') wc.invalidate(); } catch {}
    }
    const activeTabId = browserTabViews.activeId;
    const currentUrl = isWcAlive(wc) ? wc.getURL() : '';
    sendBrowserState({
      tabId: activeTabId,
      navigated: !loadTarget && !!currentUrl,
      remount: !loadTarget,
      url: currentUrl,
      title: isWcAlive(wc) ? wc.getTitle() : '',
      loading: isWcAlive(wc) ? wc.isLoading() : false,
      canBack: isWcAlive(wc) ? wc.navigationHistory.canGoBack() : false,
      canFwd: isWcAlive(wc) ? wc.navigationHistory.canGoForward() : false,
      audible: isWcAlive(wc) && typeof wc.isCurrentlyAudible === 'function' ? !!wc.isCurrentlyAudible() : false,
      muted: isWcAlive(wc) && typeof wc.isAudioMuted === 'function' ? !!wc.isAudioMuted() : bwMutedTabs.has(activeTabId),
    });
    return { ok: true };
  } catch (e) { return { error: String(e.message || e) }; }
});
ipcMain.handle('browser:tab-select',(event,id)=>{
  if(!isMainWinAlive()||event.sender!==mainWindow.webContents||event.senderFrame!==event.sender.mainFrame||typeof id!=='string'||!/^[\w-]{1,100}$/.test(id))return {ok:false};
  bwVisibilityRevision++;
  if (bwHtmlFullscreen) {
    bwHtmlFullscreen = false;
    sendBrowserState({ tabId: id, htmlFullscreen: false });
  }
  const selected = browserTabViews.select(id);
  if (bwHideDesired || activeAppSpace === 'bookshelf') {
    bwView = null;
    detachBrowserExceptMiniDock();
  } else {
    bwView = selected;
  }
  const wc = selected?.webContents;
  if(isWcAlive(wc)){
    sendBrowserState({
      tabId:id,
      url:wc.getURL(),
      title:wc.getTitle(),
      loading:wc.isLoading(),
      canBack:wc.navigationHistory.canGoBack(),
      canFwd:wc.navigationHistory.canGoForward(),
      audible:typeof wc.isCurrentlyAudible==='function'?!!wc.isCurrentlyAudible():false,
      muted:typeof wc.isAudioMuted==='function'?!!wc.isAudioMuted():bwMutedTabs.has(id),
    });
  }
  return {ok:true};
});
ipcMain.handle('browser:tab-mute', (event, tabId, muted) => {
  if (!isMainWinAlive() || event.sender !== mainWindow.webContents || event.senderFrame !== event.sender.mainFrame) {
    return { ok: false, error: '只能在 KiraKira 窗口操作标签静音' };
  }
  if (typeof tabId !== 'string' || !/^[\w-]{1,100}$/.test(tabId)) {
    return { ok: false, error: '无效的浏览器标签' };
  }
  const view = browserTabViews.get(tabId);
  const wc = view?.webContents;
  const alive = isWcAlive(wc);
  const prevMuted = alive && typeof wc.isAudioMuted === 'function' ? !!wc.isAudioMuted() : bwMutedTabs.has(tabId);
  const nextMuted = typeof muted === 'boolean' ? muted : !prevMuted;
  if (nextMuted) bwMutedTabs.add(tabId);
  else bwMutedTabs.delete(tabId);
  let actualMuted = nextMuted;
  let audible = false;
  if (alive) {
    try {
      if (typeof wc.setAudioMuted === 'function') wc.setAudioMuted(nextMuted);
      actualMuted = typeof wc.isAudioMuted === 'function' ? !!wc.isAudioMuted() : nextMuted;
      audible = typeof wc.isCurrentlyAudible === 'function' ? !!wc.isCurrentlyAudible() : false;
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  }
  sendBrowserState(alive
    ? {
        tabId,
        url: wc.getURL(),
        title: wc.getTitle(),
        loading: wc.isLoading(),
        canBack: wc.navigationHistory.canGoBack(),
        canFwd: wc.navigationHistory.canGoForward(),
        audible,
        muted: actualMuted,
      }
    : { tabId, audible: false, muted: actualMuted });
  return { ok: true, tabId, audible, muted: actualMuted };
});
ipcMain.handle('browser:tab-close', (event, ids) => {
  if (!isMainWinAlive() || event.sender !== mainWindow.webContents || event.senderFrame !== event.sender.mainFrame || !Array.isArray(ids) || ids.some(id=>typeof id!=='string')) return {ok:false};
  bwVisibilityRevision++;
  if (bwHtmlFullscreen) {
    bwHtmlFullscreen = false;
    sendBrowserState({ htmlFullscreen: false });
  }
  for (const id of ids) bwMutedTabs.delete(id);
  browserTabViews.close(ids);
  if (bwHideDesired || activeAppSpace === 'bookshelf') {
    bwView = null;
    detachBrowserExceptMiniDock();
  } else {
    bwView = browserTabViews.active;
  }
  return {ok:true};
});
ipcMain.handle('browser:view-bounds', (_e, rect) => {
  if (!isMainWinAlive() || _e.sender !== mainWindow.webContents) return { ok: false };
  if (activeAppSpace === 'bookshelf') {
    bwHideDesired = true;
    bwView = null;
    detachBrowserExceptMiniDock();
    return { ok: false, blockedBySpace: true };
  }
  if (bwHideDesired || !bwView || !rect) return { ok: false };
  const children = mainWindow.contentView?.children;
  if (Array.isArray(children) && !children.includes(bwView)) return { ok: false };
  if (bwHtmlFullscreen) {
    // HTML5 视频全屏期间保持撑满整窗，绝不被渲染层旧 bounds 缩回
    applyFullContentBounds(bwView);
    return { ok: true };
  }
  // 渲染层上报的是 CSS 像素；宿主整窗缩放（Ctrl+=，zoomFactor≠1）时 CSS 像素≠窗口 DIP，
  // 不换算会让原生视图错位：偏移出占位区（左侧空白）甚至盖住侧栏/工具条（左侧按钮失效）
  applyBwBounds(bwView, rect);
  return { ok: true };
});
ipcMain.handle('browser:view-hide', async (event, options) => {
  if (!isMainWinAlive() || event.sender !== mainWindow.webContents || event.senderFrame !== event.sender.mainFrame) return { ok: false };
  clearBwDeferDetachTimer();
  const wantSnapshot = !!options?.snapshot;
  const deferDetach = wantSnapshot && !!options?.deferDetach;
  const revision = ++bwVisibilityRevision;
  bwHideDesired = true;
  if (bwHtmlFullscreen) {
    bwHtmlFullscreen = false;
    sendBrowserState({ htmlFullscreen: false });
  }
  if (!wantSnapshot) {
    bwView = null;
    detachBrowserExceptMiniDock();
    if (options?.focus === true && isMainWinAlive() && !mainWindow.webContents.isFocused()) {
      try { mainWindow.webContents.focus(); } catch {}
    }
    return { ok: true, image: null, detached: true };
  }
  const view = bwView || browserTabViews.active;
  let image = null, timer;
  // 收紧单次抓拍超时到 100ms，绝不阻塞菜单弹出；超时直接摘除原生视图让位
  const CAPTURE_TIMEOUT_MS = 100;
  bwActiveSnapshotRevision = revision;
  if (view && isWcAlive(view.webContents)) {
    try {
      const captureOnce = async () => {
        if (!isWcAlive(view.webContents) || !bwHideDesired || revision !== bwVisibilityRevision) return null;
        const shot = await view.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
        return shot && !shot.isEmpty() ? shot : null;
      };
      const shot = await Promise.race([captureOnce(), new Promise(resolve => { timer = setTimeout(() => resolve(null), CAPTURE_TIMEOUT_MS); })]);
      if (shot && !shot.isEmpty()) image = shot.toDataURL();
    } catch {} finally {
      clearTimeout(timer);
      if (bwActiveSnapshotRevision === revision) bwActiveSnapshotRevision = 0;
    }
  } else if (bwActiveSnapshotRevision === revision) {
    bwActiveSnapshotRevision = 0;
  }
  if (!bwHideDesired) return { ok: false, stale: true };
  if (revision !== bwVisibilityRevision) return { ok: false, stale: true, image: null };
  // 两阶段无闪烁摘除 + 120ms 主进程硬兜底：若渲染层因任何原因未发来二阶段摘除，主进程超时无条件摘除，彻底杜绝原生视图焊死遮挡浮层
  if (deferDetach && image) {
    bwDeferDetachTimer = setTimeout(() => {
      bwDeferDetachTimer = null;
      if (bwHideDesired && revision === bwVisibilityRevision) {
        bwView = null;
        detachBrowserExceptMiniDock();
      }
    }, 120);
    if (typeof bwDeferDetachTimer.unref === 'function') bwDeferDetachTimer.unref();
    return { ok: true, image, detached: false };
  }
  if (revision === bwVisibilityRevision || bwActiveSnapshotRevision <= revision) {
    bwView = null;
    detachBrowserExceptMiniDock();
  }
  if (options?.focus !== false && isMainWinAlive() && !mainWindow.webContents.isFocused()) {
    try { mainWindow.webContents.focus(); } catch {}
  }
  return { ok: true, image, detached: true };
});
ipcMain.handle('browser:view-nav', (_e, cmd) => {
  if (!bwView || !isWcAlive(bwView.webContents)) return;
  const wc = bwView.webContents;
  try {
    if (cmd === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    else if (cmd === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    else if (cmd === 'reload') wc.reload();
    else if (cmd === 'focus') wc.focus();
  } catch {}
});
// 同时设置网站原生偏好与网页专属强制深色，写死白底的站点也能响应。
ipcMain.handle('browser:color-scheme', async(e, mode) => {
  try {
    if(e.sender!==mainWindow?.webContents)throw Error('只能由 KiraKira 窗口设置网页深色');
    return await browserColorScheme.set(mode);
  } catch (e) { return { error: String(e.message || e) }; }
});

// 独立小窗网页预览（共享 BROWSER_PARTITION 会话与代理，不打断当前工作空间）
let bwPopoutWin = null;
function closeBwPopout() {
  if (bwPopoutWin && !bwPopoutWin.isDestroyed()) {
    try { bwPopoutWin.close(); } catch {}
  }
  bwPopoutWin = null;
}
ipcMain.handle('browser:popout', async (event, payload) => {
  try {
    if (!mainWindow || event.sender !== mainWindow.webContents) throw Error('窗口不可用');
    const rawUrl = typeof payload === 'string' ? payload : String(payload?.url || '').trim();
    if (!rawUrl) throw Error('缺少网页地址');
    const parsed = new URL(rawUrl);
    if (!['http:', 'https:', 'file:'].includes(parsed.protocol)) throw Error('不支持的网页协议');
    const width = Math.max(420, Math.min(1800, Number(payload?.width) || 980));
    const height = Math.max(320, Math.min(1200, Number(payload?.height) || 680));
    const alwaysOnTop = Boolean(payload?.alwaysOnTop);
    if (!bwPopoutWin || bwPopoutWin.isDestroyed()) {
      bwPopoutWin = new BrowserWindow({
        width,
        height,
        minWidth: 420,
        minHeight: 320,
        title: 'KiraKira 网页小窗预览',
        autoHideMenuBar: true,
        alwaysOnTop,
        backgroundColor: '#1a1b1f',
        webPreferences: {
          partition: BROWSER_PARTITION,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      const wc = bwPopoutWin.webContents;
      try { browserColorScheme.bind(wc, bwPopoutWin); } catch {}
      wc.setWindowOpenHandler(({ url: nextUrl }) => {
        if (/^https?:\/\//i.test(nextUrl || '')) {
          try { wc.loadURL(nextUrl); } catch {}
        }
        return { action: 'deny' };
      });
      bwPopoutWin.on('closed', () => { bwPopoutWin = null; });
    } else {
      if (typeof payload?.alwaysOnTop === 'boolean') bwPopoutWin.setAlwaysOnTop(alwaysOnTop);
      if (bwPopoutWin.isMinimized()) bwPopoutWin.restore();
    }
    await bwPopoutWin.loadURL(parsed.href);
    bwPopoutWin.show();
    bwPopoutWin.focus();
    return { ok: true, url: parsed.href };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
});
ipcMain.handle('browser:popout-pin', (event, pinned) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return { ok: false };
  if (bwPopoutWin && !bwPopoutWin.isDestroyed()) {
    bwPopoutWin.setAlwaysOnTop(!!pinned);
    return { ok: true, pinned: !!pinned };
  }
  return { ok: false };
});
ipcMain.handle('browser:popout-close', (event) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return { ok: false };
  closeBwPopout();
  return { ok: true };
});

const aiBrowserTools=require('./src/main/ai/ai-browser-tools').createService({getView:()=>bwView,ensureView:ensureBwView,interactions:browserInteractions,openExternal:url=>shell.openExternal(url),artifactDirectory:()=>path.join(app.getPath('userData'),'ai-browser-artifacts'),panel:async(operation,args={})=>{
  if(!mainWindow||mainWindow.isDestroyed())throw Error('KiraKira 窗口不可用');
  const result=await mainWindow.webContents.executeJavaScript('Promise.resolve().then(()=>BrowserPanel.aiOperation('+JSON.stringify(operation)+','+JSON.stringify(args)+')).catch(error=>({__browserError:true,error:error.message,errorCode:error.code}))');
  if(result?.__browserError)throw Object.assign(Error(result.error),{code:result.errorCode});return result;
}});
const aiProjectTools=require('./src/main/ai/ai-project-tools').createService({panel:async(call,context,target)=>{
  if(!mainWindow||mainWindow.isDestroyed())throw Error('KiraKira 窗口不可用');
  const result=await mainWindow.webContents.executeJavaScript('AiProjectTools.operate('+JSON.stringify(call)+','+JSON.stringify(context)+','+JSON.stringify(target||null)+').catch(error=>({__projectError:true,error:error.message,errorCode:error.code}))');
  if(result?.__projectError)throw Object.assign(Error(result.error),{code:result.errorCode});return result;
}});
const aiWorkbenchTools=require('./src/main/ai/ai-workbench-tools').createService({rootDirectory:()=>app.getPath('userData'),panel:async(operation,payload)=>{
  if(!mainWindow||mainWindow.isDestroyed())throw Error('KiraKira 窗口不可用');
  const result=await mainWindow.webContents.executeJavaScript('AiWorkbench.dispatch('+JSON.stringify(operation)+','+JSON.stringify(payload)+').catch(error=>({__workbenchError:true,error:error.message,errorCode:error.code}))');
  if(result?.__workbenchError)throw Object.assign(Error(result.error),{code:result.errorCode});return result;
}});
const aiDatabaseJobs=require('./src/main/db/ai-query-jobs').createService(require('./src/main/db/db-service'));
ipcMain.handle('ai:workbench-ai-pending',(event,context,input)=>{try{const owner=aiSender(event,context),call=AiToolContract.validate(input);if(call.name!=='ai_session_state')throw Error('不是会话状态读取');aiTools.prepare(owner,context,call).item.proof.verify();return {ok:true,pending:aiPermissionsBridge.pending(owner,context.rootId)};}catch(e){return {ok:false,error:e.message,errorCode:e.code};}});
ipcMain.handle('ai:workbench-database',async(event,context,input,connection)=>{try{const owner=aiSender(event,context),call=AiToolContract.validate(input);if(!['database_state','database_query','database_job'].includes(call.name))throw Error('不是数据库任务操作');return await aiTools.once(owner,context,call,'database-job',async({proof,verify})=>{const check=()=>{verify();if(proof.effect)aiPermissionsBridge.authority.assert(owner,context,call,{target:proof.real,binding:proof.effect.binding});};check();return aiDatabaseJobs.operate(context,call,connection,check);});}catch(e){return {ok:false,error:e.message,errorCode:e.code};}});
ipcMain.handle('ai:workbench-git-files',async(event,context,input)=>{try{const owner=aiSender(event,context),call=AiToolContract.validate(input);if(call.name!=='git_control'||!['stage','unstage'].includes(call.args.operation))throw Error('不是文件暂存操作');return await aiTools.once(owner,context,call,'git-files',async({proof,verify})=>{const check=()=>{verify();aiPermissionsBridge.authority.assert(owner,context,call,{target:proof.real,binding:proof.effect.binding});};check();if(!call.args.files?.length)throw Error('需要明确的文件列表');const files=call.args.files.map(p=>AiToolContract.relativePath(p,false));const repo=await G.findRoot(context.rootId);if(!repo)throw Error('未找到Git仓库');check();const r=await serializeGitIPC(repo,async()=>{check();if(call.args.operation==='stage')return nativeGit.run(['--literal-pathspecs','add','--',...files],{cwd:context.rootId});const head=await nativeGit.run(['rev-parse','--verify','HEAD'],{cwd:context.rootId});check();return nativeGit.run(head.ok?['--literal-pathspecs','reset','HEAD','--',...files]:['--literal-pathspecs','rm','--cached','--',...files],{cwd:context.rootId});});return {ok:r.ok,committed:r.ok,error:r.error||undefined};});}catch(error){return {ok:false,error:error.message,errorCode:error.code};}});
ipcMain.handle('ai:workbench-verify',(event,context,input)=>{try{const owner=aiSender(event,context),call=AiToolContract.validate(input);if(!require('./renderer/ai-workbench-tools').has(call.name))throw Error('未知工作台调用');const {item}=aiTools.prepare(owner,context,call);item.proof.verify();if(item.proof.effect)aiPermissionsBridge.authority.assert(owner,context,call,{target:item.proof.real,binding:item.proof.effect.binding});return {ok:true};}catch(error){return {ok:false,error:error.message,errorCode:error.code};}});
ipcMain.handle('ai:workbench',async(event,context,input)=>{
  try{const owner=aiSender(event,context),call=AiToolContract.validate(input);if(!require('./renderer/ai-workbench-tools').has(call.name))throw Error('未知工作台操作');
    return await aiTools.once(owner,context,call,'application',({proof,verify})=>aiWorkbenchTools.execute(proof,verify,actual=>aiPermissionsBridge.authority.assert(owner,context,call,actual)));
  }catch(error){return {ok:false,error:error.message,errorCode:error.code,committed:!!error.committed};}
});
ipcMain.handle('ai:workbench-selection',async event=>{
  if(!isMainWinAlive()||event.sender!==mainWindow.webContents||!bwView||!isWcAlive(bwView.webContents)) return {ok:false,error:'内置网页未打开'};
  try{return {ok:true,source:'browser',url:bwView.webContents.getURL(),text:await bwView.webContents.executeJavaScript('String(window.getSelection()||"").slice(0,30000)')};}
  catch(error){return {ok:false,error:String(error?.message||error)};}
});
ipcMain.handle('ai:project',async(e,context,input)=>{
  try{const owner=aiSender(e,context),call=AiToolContract.validate(input);if(!require('./renderer/ai-project-tools').has(call.name))throw Error('不是项目或大纲工具');
    return await aiTools.once(owner,context,call,'application',({proof,verify})=>aiProjectTools.execute(proof,verify));
  }catch(error){return {ok:false,error:error.message,errorCode:error.code};}
});
ipcMain.handle('ai:browser',async(e,context,call)=>{
  try{const owner=aiSender(e,context),normalized=AiToolContract.validate(call);if(!require('./renderer/ai-browser-tools').has(normalized.name))throw Object.assign(Error('不是浏览器工具'),{code:'INVALID_TOOL_ARGS'});
    return await aiTools.once(owner,context,normalized,'application',({proof,verify})=>aiBrowserTools.execute(proof,verify,actual=>aiPermissionsBridge.authority.assert(owner,context,normalized,actual)));
  }catch(error){return {ok:false,error:error.message,errorCode:error.code,committed:!!error.committed};}
});

// ---------- IPC：窗口控制（自绘标题栏）----------
ipcMain.handle('win:minimize', () => { if (mainWindow) mainWindow.minimize(); });
ipcMain.handle('win:toggleMaximize', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  clearPendingWindowRestores();
  const plan = windowToggle.executeWindowToggle({
    win: mainWindow,
    getWorkArea: (b) => getWindowWorkArea(mainWindow, b),
    lastNormalBounds,
    onExitFullscreen: () => {
      if (editorFullscreen.active) editorFullscreen.reset();
    },
  });
  if (plan?.action === 'maximize' && plan.nextNormalBounds) {
    lastNormalBounds = plan.nextNormalBounds;
  } else if (plan?.action === 'exit-fullscreen' && plan.restoreBounds) {
    pendingFullscreenRestoreBounds = plan.restoreBounds;
    pendingFullscreenRestoreTimer = setTimeout(() => {
      pendingFullscreenRestoreBounds = null;
      pendingFullscreenRestoreTimer = null;
    }, 800);
  } else if (plan?.action === 'unmaximize' && plan.restoreBounds) {
    pendingUnmaximizeRestoreBounds = plan.restoreBounds;
    pendingUnmaximizeRestoreTimer = setTimeout(() => {
      pendingUnmaximizeRestoreBounds = null;
      pendingUnmaximizeRestoreTimer = null;
    }, 400);
  }
  pushWindowState();
  return true;
});
ipcMain.handle('win:close', () => { if (mainWindow) mainWindow.close(); });
ipcMain.handle('win:getState', () => getMainWindowState());
ipcMain.handle('win:isMaximized', () => getMainWindowState().maximized);
const editorFullscreen = (() => {
  let active = false, original = false, bound = null;
  const push = () => { if (mainWindow && !mainWindow.isDestroyed()) try { mainWindow.webContents.send('ui:fullscreen', active); } catch {} };
  const bind = () => {
    if (!mainWindow || mainWindow.isDestroyed()) throw Error('窗口不存在');
    if (bound !== mainWindow) {
      bound = mainWindow; active = false; original = false;
      mainWindow.on('leave-full-screen', () => { if (active) { active = false; original = false; push(); } });
      mainWindow.on('closed', () => { if (bound === mainWindow) { bound = null; active = false; original = false; } });
    }
    return mainWindow;
  };
  function set(enabled) {
    if (typeof enabled !== 'boolean') throw Error('全屏参数必须是布尔值');
    const win = bind();
    if (enabled === active) return { ok: true, fullscreen: active };
    const prev = active, prevOrig = original;
    if (enabled) original = win.isFullScreen();
    active = enabled;
    try { if (!HIDDEN_WINDOW) win.setFullScreen(enabled || original); }
    catch (error) { active = prev; original = prevOrig; throw error; }
    push();
    return { ok: true, fullscreen: active };
  }
  function reset() {
    if (!active && !original) return;
    active = false;
    original = false;
    push();
  }
  return { set, reset, get active() { return active; } };
})();
ipcMain.handle('win:setFullscreen', (e, enabled) => {
  try {
    if (!mainWindow || e.sender !== mainWindow.webContents) throw Error('只能由 KiraKira 窗口操作全屏');
    return editorFullscreen.set(!!enabled);
  } catch (error) { return { error: error.message }; }
});
// 整窗缩放：dir 1=放大 -1=缩小 0=重置（渲染进程在非编辑区触发；编辑器内 Ctrl+± 为代码折叠）
ipcMain.handle('win:zoom', (_e, dir) => {
  if (!isMainWinAlive()) return;
  const wc = mainWindow.webContents;
  if (dir === 0) wc.setZoomFactor(1);
  else wc.setZoomFactor(Math.min(5, Math.max(0.25, Math.round((wc.getZoomFactor() + dir * 0.1) * 100) / 100)));
  // 通知渲染层重算各原生视图（浏览器）bounds——zoom 改变 CSS↔DIP 映射
  try { wc.send('ui:zoom', wc.getZoomFactor()); } catch {}
});
ipcMain.handle('app:getVersion', () => app.getVersion());

// ---------- IPC：文件系统 ----------
ipcMain.handle('fs:openFolder', async (_event, purpose) => {
  const title = purpose === 'new-project-parent'
    ? '选择新项目的上级文件夹'
    : purpose === 'study'
      ? '选择独立学习库文件夹'
      : '打开文件夹';
  const r = await dialog.showOpenDialog(mainWindow, { title, properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths.length) return null;
  const p = path.normalize(r.filePaths[0]);
  return p;
});

// 选择图片（外观背景图与桌面玩宠自定义形象共用）
ipcMain.handle('fs:pickImage', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: '选择图片',
    filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg'] }],
    properties: ['openFile'],
  });
  if (r.canceled || !r.filePaths.length) return null;
  return r.filePaths[0];
});

// ---------- 学习工作台 IPC（独立 studyBiliView 解耦播放 + .myide/study 元数据存储 + 左上角小窗/中栏/浮窗）----------
const studyBiliSubtitles = require('./src/main/browser/browser-subtitles').createService();
const studyCache = require('./src/main/study/study-cache').createService({
  fs,
  path,
  crypto: require('crypto'),
  getUserDataDir: () => app.getPath('userData'),
});
let studyBiliView = null;
let studyBiliPendingUrl = '';
let studyBiliNavRevision = 0;
let studyBiliDockMounted = false;
let studyBiliAutoPauseLock = false;
let studyBiliInitialSeekSec = 0;
let studyBiliMutedByHide = false;
let studyMiniDockSeq = 0;
const studyMiniCssKeys = new WeakMap();
const BILI_MEDIA_SELECTOR = '.bpx-player-video-wrap video, .bpx-player-video-wrap bwp-video, video, bwp-video';
const STUDY_BILI_MINI_CSS = `
html, body {
  overflow: hidden !important;
  background: #000 !important;
  margin: 0 !important;
  padding: 0 !important;
  width: 100% !important;
  height: 100% !important;
}
#biliMainHeader, .bili-header, .right-container, .bpx-player-sending-area,
#comment, #commentapp, .video-toolbar-container, .video-info-container,
.left-container-under-player, .ad-report, .pop-live-small-mode,
.bpx-player-auxiliary-area, .bpx-player-mini-warp, .fixed-sidenav-storage,
.bili-mini-mask, .login-tip, .bpx-player-toast-wrap { display: none !important; }
#bilibili-player, .bpx-player-container {
  position: fixed !important; inset: 0 !important;
  width: 100vw !important; height: 100vh !important;
  min-width: 100vw !important; min-height: 100vh !important;
  max-width: none !important; max-height: none !important;
  margin: 0 !important; padding: 0 !important;
  z-index: 2147483640 !important;
  background: #000 !important;
  visibility: visible !important; opacity: 1 !important;
}
.bpx-player-primary-area, .bpx-player-video-area,
.bpx-player-video-perch, .bpx-player-video-wrap {
  position: absolute !important; inset: 0 !important;
  width: 100% !important; height: 100% !important;
  min-width: 0 !important; min-height: 0 !important;
  max-width: none !important; max-height: none !important;
  z-index: 10 !important;
  background: transparent !important;
  visibility: visible !important; opacity: 1 !important;
}
video, bwp-video, bwp-video canvas, .bpx-player-video-wrap canvas {
  width: 100% !important; height: 100% !important;
  max-width: none !important; max-height: none !important;
  object-fit: contain !important;
  display: block !important;
  visibility: visible !important; opacity: 1 !important;
}`;
async function ensureStudyMiniCss(view, { force = false, isValid = null } = {}) {
  const wc = view?.webContents;
  if (!isWcAlive(wc)) return false;
  if (force) {
    const prevKey = studyMiniCssKeys.get(wc);
    if (prevKey) {
      studyMiniCssKeys.delete(wc);
      await wc.removeInsertedCSS(prevKey).catch(() => {});
    }
  }
  if (isValid && !isValid()) return false;
  if (!studyMiniCssKeys.has(wc)) {
    try {
      const key = await wc.insertCSS(STUDY_BILI_MINI_CSS);
      if (key) {
        if (!isWcAlive(wc) || (isValid && !isValid())) {
          if (isWcAlive(wc)) wc.removeInsertedCSS(key).catch(() => {});
          return false;
        }
        studyMiniCssKeys.set(wc, key);
      }
    } catch { return false; }
  }
  return !isValid || isValid();
}
function wakeStudyMiniView(view) {
  const wc = view?.webContents;
  if (!wc || wc.isDestroyed()) return;
  try {
    if (typeof wc.setBackgroundThrottling === 'function') wc.setBackgroundThrottling(false);
  } catch {}
  try {
    if (typeof wc.invalidate === 'function') wc.invalidate();
  } catch {}
  try {
    const p = wc.executeJavaScript(`(() => {
      try {
        const repaint = () => {
          try { window.dispatchEvent(new Event('resize')); } catch {}
          document.querySelectorAll('video, bwp-video, bwp-video canvas, .bpx-player-video-wrap canvas').forEach(el => {
            el.style.transform = 'translateZ(0)';
            el.style.opacity = '0.999';
            requestAnimationFrame(() => {
              el.style.transform = '';
              el.style.opacity = '';
            });
          });
        };
        repaint();
        const bound = window.__kirakiraVideoWakeBound || (window.__kirakiraVideoWakeBound = new WeakSet());
        const bindMedia = () => {
          document.querySelectorAll('video, bwp-video').forEach(el => {
            if (bound.has(el)) return;
            bound.add(el);
            const onReady = () => repaint();
            el.addEventListener('loadeddata', onReady, { passive: true });
            el.addEventListener('canplay', onReady, { passive: true });
            el.addEventListener('playing', onReady, { passive: true });
          });
        };
        bindMedia();
        if (!window.__kirakiraVideoWakeMo && typeof MutationObserver === 'function' && document.documentElement) {
          window.__kirakiraVideoWakeMo = new MutationObserver(() => bindMedia());
          window.__kirakiraVideoWakeMo.observe(document.documentElement, { childList: true, subtree: true });
        }
      } catch {}
    })()`, false);
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {}
}
function scheduleStudyMiniWakeCheck(view, seq) {
  for (const delay of [250, 800]) {
    const t = setTimeout(() => {
      if (seq !== studyMiniDockSeq || !studyBiliDockMounted || studyBiliView !== view) return;
      if (!isMainWinAlive() || !isWcAlive(view?.webContents)) return;
      const children = mainWindow.contentView?.children;
      if (Array.isArray(children) && !children.includes(view)) return;
      try {
        // 1px 轻微重排抖动打破后台 640x360 缩至 240x135 后的合成器黑帧缓存
        const cur = typeof view.getBounds === 'function' ? view.getBounds() : null;
        if (cur && cur.width > 40 && cur.height > 30) {
          view.setBounds({ x: cur.x, y: cur.y, width: cur.width + 1, height: cur.height });
          view.setBounds(cur);
        }
      } catch {}
      wakeStudyMiniView(view);
    }, delay);
    if (typeof t.unref === 'function') t.unref();
  }
}
function applyBiliCodecPreference(wc, { force = false } = {}) {
  if (!isWcAlive(wc)) return;
  try {
    const url = wc.getURL() || '';
    if (!/^https?:\/\/([^/]+\.)?bilibili\.com\b/i.test(url)) return;
    // 实测 Electron 33.4.11 原生支持 AVC/H.264 (videoCodec: 7) 与 AV1 (13)，
    // 不支持 HEVC/H.265 (videoCodec: 12 → 黑屏有声)。发现 12 或缺失时强制切回 7 (AVC)。
    const p = wc.executeJavaScript(`((forceWrite) => {
      try {
        if (!/bilibili\\.com$/i.test(location.hostname || '')) return false;
        let changed = false;
        let prof = {};
        try { prof = JSON.parse(localStorage.getItem('bpx_player_profile') || '{}') || {}; } catch { prof = {}; }
        if (!prof.media || typeof prof.media !== 'object') prof.media = {};
        const cur = Number(prof.media.videoCodec);
        if (forceWrite || !cur || cur === 12 || (cur !== 7 && cur !== 13)) {
          prof.media.videoCodec = 7;
          localStorage.setItem('bpx_player_profile', JSON.stringify(prof));
          changed = true;
        }
        try {
          const legacy = localStorage.getItem('bilibili_player_codec_prefer_type');
          if (forceWrite || legacy === '1' || legacy === '2') {
            localStorage.setItem('bilibili_player_codec_prefer_type', '0');
            changed = true;
          }
        } catch {}
        return changed;
      } catch {}
      return false;
    })(${JSON.stringify(!!force)})`, false);
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {}
}
function pauseAndMuteStudyView(view) {
  const wc = view?.webContents;
  if (!isWcAlive(wc)) return;
  if (typeof studyPopout !== 'undefined' && studyPopout && studyPopout.isHostingView(view)) return;
  studyBiliMutedByHide = true;
  try { if (typeof wc.setAudioMuted === 'function') wc.setAudioMuted(true); } catch {}
  try {
    const p = wc.executeJavaScript(
      "try{document.querySelectorAll('video, audio, bwp-video').forEach(v=>{try{if(!v.paused)v.pause();}catch{}});}catch{}",
      false
    );
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {}
}
function unmuteStudyViewIfHiddenMuted(view) {
  if (!studyBiliMutedByHide) return;
  const wc = view?.webContents;
  if (!isWcAlive(wc)) { studyBiliMutedByHide = false; return; }
  if (studyBiliAutoPauseLock) return;
  studyBiliMutedByHide = false;
  try { if (typeof wc.setAudioMuted === 'function') wc.setAudioMuted(false); } catch {}
}
function isBiliWebContents(wc) {
  if (!wc || wc.isDestroyed()) return false;
  try {
    const u = new URL(wc.getURL());
    return ['www.bilibili.com', 'bilibili.com', 'm.bilibili.com'].includes(u.hostname);
  } catch { return false; }
}
function isBiliVideoWebContents(wc) {
  if (!isBiliWebContents(wc)) return false;
  try {
    const u = new URL(wc.getURL());
    return /^\/(?:video|bangumi\/play)\//i.test(u.pathname);
  } catch { return false; }
}
function biliVideoKeyMain(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    const m = /^\/(?:video|bangumi\/play)\/(BV[0-9A-Za-z]{8,14}|ep\d+|ss\d+)(?:\/|$)/i.exec(u.pathname);
    if (!m) return '';
    if (/^BV/i.test(m[1])) {
      const p = Number(u.searchParams.get('p') || 1);
      return `${m[1].toUpperCase()}?p=${Number.isFinite(p) && p > 0 ? p : 1}`;
    }
    return m[1].toLowerCase();
  } catch { return ''; }
}
function isSafeBiliNavUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    return (u.protocol === 'https:' || u.protocol === 'http:')
      && ['www.bilibili.com', 'bilibili.com', 'm.bilibili.com', 'b23.tv'].includes(u.hostname);
  } catch { return false; }
}
function getAliveStudyBiliView() {
  if (studyBiliView && isWcAlive(studyBiliView.webContents)) return studyBiliView;
  if (studyBiliView) {
    studyBiliView = null;
    studyBiliDockMounted = false;
    studyBiliPendingUrl = '';
  }
  return null;
}
function disposeStudyBiliView() {
  studyMiniDockSeq++;
  studyBiliNavRevision++;
  studyBiliDockMounted = false;
  studyBiliPendingUrl = '';
  studyBiliAutoPauseLock = false;
  studyBiliInitialSeekSec = 0;
  studyBiliMutedByHide = false;
  studyHtmlFullscreen = false;
  studyPreFullscreenBounds = null;
  const view = studyBiliView;
  studyBiliView = null;
  if (!view) return;
  try {
    if (typeof studyPopout !== 'undefined' && studyPopout && studyPopout.isHostingView(view)) {
      studyPopout.close({ reason: 'close' });
    }
  } catch {}
  try {
    const cv = isMainWinAlive() ? mainWindow.contentView : null;
    if (cv && Array.isArray(cv.children) && cv.children.includes(view)) {
      cv.removeChildView(view);
    }
  } catch {}
  try {
    if (isWcAlive(view.webContents)) {
      try { if (typeof view.webContents.setAudioMuted === 'function') view.webContents.setAudioMuted(true); } catch {}
      studyMiniCssKeys.delete(view.webContents);
      view.webContents.close();
    }
  } catch {}
}
function installStudyAutoPauseGuard(view, seekSec = 0) {
  if (!studyBiliAutoPauseLock || view !== studyBiliView) return;
  const wc = view?.webContents;
  if (!isWcAlive(wc)) return;
  const targetSec = Math.max(0, Number(seekSec) || 0);
  try { if (typeof wc.setAudioMuted === 'function') wc.setAudioMuted(true); } catch {}
  try {
    const p = wc.executeJavaScript(`((sec) => {
      try {
        window.__kirakiraAutoPauseLock = true;
        window.__kirakiraInitialSeekSec = sec;
        window.__kirakiraInitialSeekDone = false;
        const guardMedia = (v) => {
          if (!v || !window.__kirakiraAutoPauseLock) return;
          if (!window.__kirakiraInitialSeekDone && window.__kirakiraInitialSeekSec > 0 && Number.isFinite(v.readyState) && v.readyState >= 1) {
            const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : window.__kirakiraInitialSeekSec;
            try { v.currentTime = Math.max(0, Math.min(dur, window.__kirakiraInitialSeekSec)); } catch {}
            window.__kirakiraInitialSeekDone = true;
          }
          try { if (!v.paused) v.pause(); } catch {}
        };
        if (!window.__kirakiraAutoPauseBound) {
          window.__kirakiraAutoPauseBound = true;
          const onPlayAttempt = (ev) => {
            if (!window.__kirakiraAutoPauseLock) return;
            const t = ev?.target;
            if (t && (t.tagName === 'VIDEO' || t.tagName === 'AUDIO' || t.tagName === 'BWP-VIDEO')) {
              guardMedia(t);
            } else {
              document.querySelectorAll('video, audio, bwp-video').forEach(guardMedia);
            }
          };
          const unlockOnGesture = (ev) => {
            if (ev && ev.isTrusted === true) {
              window.__kirakiraAutoPauseLock = false;
            }
          };
          document.addEventListener('play', onPlayAttempt, true);
          document.addEventListener('playing', onPlayAttempt, true);
          document.addEventListener('pointerdown', unlockOnGesture, true);
          document.addEventListener('keydown', unlockOnGesture, true);
        }
        document.querySelectorAll('video, audio, bwp-video').forEach(guardMedia);
      } catch {}
    })(${JSON.stringify(targetSec)})`, false);
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {}
}
function releaseStudyAutoPauseLock(view) {
  if (!view || view !== studyBiliView) return;
  studyBiliAutoPauseLock = false;
  studyBiliInitialSeekSec = 0;
  studyBiliMutedByHide = false;
  const wc = view?.webContents;
  if (!isWcAlive(wc)) return;
  try { if (typeof wc.setAudioMuted === 'function') wc.setAudioMuted(false); } catch {}
  try {
    const p = wc.executeJavaScript('try{window.__kirakiraAutoPauseLock=false;}catch{}', false);
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {}
}
function ensureStudyBiliView() {
  const existing = getAliveStudyBiliView();
  if (existing) return existing;
  const view = new WebContentsView({
    webPreferences: {
      partition: BROWSER_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  // 初始化非零尺寸避免 B 站播放器画布在 0x0 下塌陷
  try { view.setBounds({ x: 0, y: 0, width: 640, height: 360 }); } catch {}
  try { view.setBackgroundColor?.('#000000'); } catch {}
  const wc = view.webContents;
  try { if (typeof wc.setBackgroundThrottling === 'function') wc.setBackgroundThrottling(false); } catch {}
  wc.setWindowOpenHandler?.(() => ({ action: 'deny' }));
  wc.on('before-input-event', (ev, input) => {
    if (!isWcAlive(wc)) return;
    if (studyBiliAutoPauseLock && (input.type === 'mouseDown' || (input.type === 'keyDown' && [' ', 'enter'].includes((input.key || '').toLowerCase())))) {
      releaseStudyAutoPauseLock(view);
    }
    if (input.type !== 'keyDown') return;
    const isInPopout = studyPopout.isHostingView(view);
    if (!isInPopout) {
      const tool = browserToolKeys.match(input);
      if (tool) {
        ev.preventDefault();
        if (!input.isAutoRepeat && isMainWinAlive()) {
          try { mainWindow.webContents.focus(); } catch {}
          try { mainWindow.webContents.send('browser:tool-shortcut', tool); } catch {}
        }
        return;
      }
    }
    const k = (input.key || '').toLowerCase();
    const code = String(input.code || '');
    if (k === 'escape' && !input.control && !input.alt && !input.meta && !input.shift && !isInPopout) {
      ev.preventDefault();
      if (isMainWinAlive()) try { mainWindow.webContents.send('study:bili-dock-key', 'escape'); } catch {}
      return;
    }
    if (!isInPopout) {
      let shortcutId = '';
      if ((input.alt && !input.control && !input.meta && !input.shift && k === '1') ||
          (input.control && !input.alt && !input.meta && !input.shift && k === '8')) {
        shortcutId = 'tool-ai';
      } else if (input.control && input.shift && !input.alt && !input.meta && k === 'a') {
        shortcutId = 'ai-toggle';
      } else if (input.control && !input.alt && !input.meta && !input.shift && (code === 'Backquote' || k === '`')) {
        shortcutId = 'toggle-sidebar';
      } else if (input.alt && !input.control && !input.meta && !input.shift && (code === 'Backquote' || k === '`')) {
        shortcutId = 'toggle-sidebar-right';
      } else if (input.control && !input.alt && !input.meta && !input.shift && k === 's') {
        shortcutId = 'save';
      }
      if (shortcutId) {
        ev.preventDefault();
        if (!input.isAutoRepeat && isMainWinAlive()) {
          try { mainWindow.webContents.focus(); } catch {}
          try { mainWindow.webContents.send('study:bili-dock-key', 'shortcut:' + shortcutId); } catch {}
        }
      }
    }
  });
  const trackStudyNav = (_e, url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace && url) {
      studyBiliPendingUrl = url;
    }
  };
  wc.on('did-start-navigation', trackStudyNav);
  wc.on('did-redirect-navigation', trackStudyNav);
  const refreshStudyViewCss = ({ clearKey = false, applyCodec = false } = {}) => {
    if (studyBiliView !== view || !isWcAlive(wc)) return;
    if (clearKey) studyMiniCssKeys.delete(wc);
    if (applyCodec) applyBiliCodecPreference(wc);
    if (studyBiliAutoPauseLock) {
      installStudyAutoPauseGuard(view, studyBiliInitialSeekSec);
    }
    void ensureStudyMiniCss(view, { isValid: () => studyBiliView === view && isWcAlive(wc) }).then((applied) => {
      if (applied) wakeStudyMiniView(view);
    });
  };
  wc.on('did-commit-navigation', () => {
    refreshStudyViewCss({ applyCodec: true });
  });
  wc.on('did-navigate', () => {
    studyBiliPendingUrl = '';
    refreshStudyViewCss({ clearKey: true, applyCodec: true });
  });
  wc.on('did-navigate-in-page', () => {
    refreshStudyViewCss();
  });
  wc.on('dom-ready', () => {
    refreshStudyViewCss({ applyCodec: true });
  });
  wc.on('did-finish-load', () => {
    refreshStudyViewCss();
  });
  wc.on('did-stop-loading', () => {
    studyBiliPendingUrl = '';
  });
  wc.on('render-process-gone', (_e, details) => {
    const reason = String(details?.reason || 'crashed');
    if (reason === 'clean-exit') return;
    if (studyPopout.isHostingView(view)) {
      try { studyPopout.close({ reason: 'close' }); } catch {}
    }
    if (studyBiliView === view) disposeStudyBiliView();
  });
  wc.on('enter-html-full-screen', () => {
    if (!isMainWinAlive() || studyBiliView !== view || studyPopout.isHostingView(view) || !isWcAlive(wc)) return;
    try { studyPreFullscreenBounds = typeof view.getBounds === 'function' ? view.getBounds() : null; } catch { studyPreFullscreenBounds = null; }
    studyHtmlFullscreen = true;
    const cv = mainWindow.contentView;
    if (cv && Array.isArray(cv.children) && !cv.children.includes(view)) {
      try { cv.addChildView(view); } catch {}
    }
    applyFullContentBounds(view);
    wakeStudyMiniView(view);
  });
  wc.on('leave-html-full-screen', () => {
    if (!studyHtmlFullscreen) return;
    studyHtmlFullscreen = false;
    const prev = studyPreFullscreenBounds;
    studyPreFullscreenBounds = null;
    if (studyBiliView === view && studyBiliDockMounted && prev && prev.width > 0 && prev.height > 0 && isWcAlive(wc)) {
      try { view.setBounds(prev); } catch {}
      wakeStudyMiniView(view);
    }
  });
  wc.once('destroyed', () => {
    studyMiniCssKeys.delete(wc);
    if (studyBiliView === view) {
      studyBiliView = null;
      studyBiliDockMounted = false;
      studyBiliPendingUrl = '';
      studyBiliAutoPauseLock = false;
      studyBiliInitialSeekSec = 0;
      studyHtmlFullscreen = false;
      studyPreFullscreenBounds = null;
    }
    if (studyPopout.isHostingView(view)) {
      try { studyPopout.close({ reason: 'close' }); } catch {}
    }
  });
  studyBiliView = view;
  return view;
}
function collectBrowserViews() {
  const views = [];
  const push = (view) => {
    const wc = view?.webContents;
    if (!view || !wc || wc.isDestroyed() || views.includes(view)) return;
    views.push(view);
  };
  push(bwView);
  push(browserTabViews.active);
  for (const view of browserTabViews.list()) {
    push(view);
  }
  return views;
}
function findBrowserBiliView(targetUrl = '', { strict = false } = {}) {
  const views = collectBrowserViews();
  const targetKey = targetUrl ? biliVideoKeyMain(targetUrl) : '';
  if (targetKey) {
    const exact = views.find((v) => {
      const wc = v.webContents;
      return biliVideoKeyMain(wc.getURL()) === targetKey
        || biliVideoKeyMain(bwPendingUrls.get(v) || '') === targetKey;
    });
    if (exact || strict) return exact || null;
  }
  return views.find((v) => isBiliVideoWebContents(v.webContents))
    || views.find((v) => isBiliWebContents(v.webContents))
    || null;
}
function isStudyViewMatchingUrl(view, targetUrl) {
  if (!view || !isWcAlive(view.webContents)) return false;
  const targetKey = biliVideoKeyMain(targetUrl);
  const curUrl = view.webContents.getURL() || '';
  const pendUrl = view === studyBiliView ? studyBiliPendingUrl : '';
  if (targetKey) {
    return biliVideoKeyMain(curUrl) === targetKey || biliVideoKeyMain(pendUrl) === targetKey;
  }
  return curUrl === targetUrl || pendUrl === targetUrl;
}
function detachBrowserExceptMiniDock() {
  if (!isMainWinAlive()) return;
  try {
    const cv = mainWindow.contentView;
    if (!cv || !Array.isArray(cv.children)) return;
    for (const child of [...cv.children]) {
      if (child !== studyBiliView && browserTabViews.owns(child)) {
        try { cv.removeChildView(child); } catch {}
      }
    }
  } catch {}
}
function releaseStudyMiniDock({ mute = true } = {}) {
  studyMiniDockSeq++;
  studyBiliDockMounted = false;
  studyHtmlFullscreen = false;
  studyPreFullscreenBounds = null;
  const target = studyBiliView;
  if (target && isMainWinAlive()) {
    try {
      const cv = mainWindow.contentView;
      if (cv && Array.isArray(cv.children) && cv.children.includes(target)) {
        cv.removeChildView(target);
      }
    } catch {}
  }
  if (mute !== false && target && !studyPopout.isHostingView(target)) {
    pauseAndMuteStudyView(target);
  }
}
function loadStudyBiliUrl(view, targetUrl, seekSec = 0, { autoPause = true } = {}) {
  const revision = ++studyBiliNavRevision;
  const normalizedSeek = Math.max(0, Number(seekSec) || 0);
  studyBiliPendingUrl = targetUrl;
  applyBiliCodecPreference(view.webContents);
  if (autoPause !== false) {
    studyBiliAutoPauseLock = true;
    studyBiliInitialSeekSec = normalizedSeek;
    try { if (typeof view.webContents.setAudioMuted === 'function') view.webContents.setAudioMuted(true); } catch {}
    scheduleBiliInitialSeek(view, targetUrl, normalizedSeek, revision);
  } else {
    releaseStudyAutoPauseLock(view);
    if (normalizedSeek > 0) {
      scheduleBiliInitialSeek(view, targetUrl, normalizedSeek, revision);
    }
  }
  view.webContents.loadURL(targetUrl).catch((e) => {
    if (studyBiliNavRevision !== revision || !isWcAlive(view.webContents)) return;
    if (e.code === 'ERR_ABORTED' || e.errno === -3) return;
    if (studyBiliPendingUrl === targetUrl) studyBiliPendingUrl = '';
  });
}
ipcMain.handle('study:bili-dock-mount', async (event, rect, targetUrl, seekSec = 0) => {
  if (!isMainWinAlive() || event.sender !== mainWindow.webContents) return { ok: false, error: '窗口不可用' };
  if (activeAppSpace === 'bookshelf' || activeAppSpace === 'browser') {
    releaseStudyMiniDock({ mute: true });
    return { ok: false, blockedBySpace: true };
  }
  if (!rect || !Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width < 40 || rect.height < 30) {
    return { ok: false, error: '小窗容器尺寸无效' };
  }
  const cleanTarget = typeof targetUrl === 'string' ? targetUrl.trim() : '';
  let view = getAliveStudyBiliView();
  if (cleanTarget && isSafeBiliNavUrl(cleanTarget)) {
    view = ensureStudyBiliView();
    if (!isStudyViewMatchingUrl(view, cleanTarget)) {
      loadStudyBiliUrl(view, cleanTarget, Number(seekSec) || 0, { autoPause: true });
    }
  } else if (!view || (!isBiliWebContents(view.webContents) && !isSafeBiliNavUrl(studyBiliPendingUrl))) {
    return { ok: false, errorCode: 'BILI_NOT_OPEN', error: '学习台尚未打开 B 站视频' };
  }
  const seq = ++studyMiniDockSeq;
  const cv = mainWindow.contentView;
  try {
    if (typeof view.webContents.setBackgroundThrottling === 'function') view.webContents.setBackgroundThrottling(false);
  } catch {}
  applyBwBounds(view, rect);
  if (cv) {
    const overlays = getOverlayChildViews(cv).filter((c) => c !== view);
    try { cv.addChildView(view); } catch {}
    for (const ov of overlays) { try { cv.addChildView(ov); } catch {} }
  }
  studyBiliDockMounted = true;
  let cssApplied = false;
  try {
    cssApplied = await ensureStudyMiniCss(view, {
      isValid: () => seq === studyMiniDockSeq
        && studyBiliView === view
        && studyBiliDockMounted
        && activeAppSpace !== 'bookshelf'
        && activeAppSpace !== 'browser'
        && isWcAlive(view.webContents),
    });
  } catch {
    cssApplied = false;
  }
  const blockedNow = activeAppSpace === 'bookshelf' || activeAppSpace === 'browser';
  if (!cssApplied || blockedNow || seq !== studyMiniDockSeq || studyBiliView !== view || !studyBiliDockMounted || !isWcAlive(view.webContents)) {
    // 绝不把失败/过时/被空间拦截的 WebContentsView 孤立留在主窗口中变成黑块；
    // 仅当有更新的合法 mount 接管了同一个 view（seq !== studyMiniDockSeq && studyBiliDockMounted && !blockedNow）时保留新挂载。
    const supersededByActiveMount = seq !== studyMiniDockSeq && studyBiliDockMounted && studyBiliView === view && !blockedNow;
    if (!supersededByActiveMount) {
      if (seq === studyMiniDockSeq || blockedNow) studyBiliDockMounted = false;
      if (!studyPopout.isHostingView(view) && isMainWinAlive()) {
        try {
          const curCv = mainWindow.contentView;
          if (curCv && Array.isArray(curCv.children) && curCv.children.includes(view)) {
            curCv.removeChildView(view);
          }
        } catch {}
      }
      if (blockedNow && !studyPopout.isHostingView(view)) pauseAndMuteStudyView(view);
    }
    return blockedNow ? { ok: false, blockedBySpace: true } : { ok: false, stale: true };
  }
  unmuteStudyViewIfHiddenMuted(view);
  wakeStudyMiniView(view);
  scheduleStudyMiniWakeCheck(view, seq);
  return { ok: true, url: view.webContents.getURL() || studyBiliPendingUrl, title: view.webContents.getTitle() || '' };
});
ipcMain.handle('study:bili-dock-bounds', (event, rect) => {
  if (!isMainWinAlive() || event.sender !== mainWindow.webContents) return { ok: false, error: '窗口不可用' };
  if (activeAppSpace === 'bookshelf' || activeAppSpace === 'browser') {
    releaseStudyMiniDock({ mute: true });
    return { ok: false, blockedBySpace: true };
  }
  const view = getAliveStudyBiliView();
  if (!view || !studyBiliDockMounted) {
    studyBiliDockMounted = false;
    return { ok: false, error: '小窗尚未挂载' };
  }
  if (!rect || !Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width < 40 || rect.height < 30) {
    return { ok: false, error: '小窗容器尺寸无效' };
  }
  if (studyHtmlFullscreen) {
    applyFullContentBounds(view);
    return { ok: true };
  }
  applyBwBounds(view, rect);
  wakeStudyMiniView(view);
  return { ok: true };
});
ipcMain.handle('study:bili-dock-refresh', async (event, opts) => {
  if (!isMainWinAlive() || event.sender !== mainWindow.webContents) return { ok: false, error: '窗口不可用' };
  const targetView = getAliveStudyBiliView();
  if (!targetView || (!studyBiliDockMounted && !studyPopout.isHostingView(targetView))) {
    if (!studyPopout.isHostingView(targetView)) studyBiliDockMounted = false;
    return { ok: false, error: '小窗尚未挂载' };
  }
  if (opts && opts.healCodec === true && isWcAlive(targetView.webContents)) {
    const resumeSec = Math.max(0, Number(opts.currentTime) || 0);
    const url = targetView.webContents.getURL() || studyBiliPendingUrl || '';
    applyBiliCodecPreference(targetView.webContents, { force: true });
    if (isSafeBiliNavUrl(url)) {
      loadStudyBiliUrl(targetView, url, resumeSec, { autoPause: false });
      return { ok: true, healed: true };
    }
  }
  await ensureStudyMiniCss(targetView, {
    force: true,
    isValid: () => studyBiliView === targetView && (studyBiliDockMounted || studyPopout.isHostingView(targetView)) && isWcAlive(targetView.webContents),
  });
  if (studyBiliView !== targetView || !isWcAlive(targetView.webContents)) return { ok: false, stale: true };
  wakeStudyMiniView(targetView);
  return { ok: true };
});
ipcMain.handle('study:bili-dock-hide', (event) => {
  if (!isMainWinAlive() || event.sender !== mainWindow.webContents) return { ok: false, error: '窗口不可用' };
  releaseStudyMiniDock();
  return { ok: true };
});
ipcMain.handle('study:bili-stop', (event) => {
  if (!isMainWinAlive() || event.sender !== mainWindow.webContents) return { ok: false, error: '窗口不可用' };
  disposeStudyBiliView();
  return { ok: true };
});
const studyPopout = require('./src/main/study/study-popout').createService({
  BrowserWindow,
  preloadPath: path.join(__dirname, 'src/main/study/study-popout-preload.js'),
  htmlPath: path.join(__dirname, 'renderer', 'study-popout.html'),
  iconPath: path.join(__dirname, 'build', 'icon.png'),
  headless: HIDDEN_WINDOW,
  getMainWindow: () => mainWindow,
  getStudyMiniView: () => getAliveStudyBiliView(),
  setStudyMiniView: (view) => { if (view) studyBiliView = view; },
  findBiliView: () => getAliveStudyBiliView(),
  isBiliWebContents,
  isSafeBiliNavUrl,
  getPendingUrl: (view) => (view === studyBiliView ? studyBiliPendingUrl : ''),
  ensureStudyMiniCss,
  wakeStudyMiniView,
  onClaimBiliView: (view) => {
    studyMiniDockSeq++;
    studyBiliDockMounted = false;
    unmuteStudyViewIfHiddenMuted(view);
  },
  onReturnBiliView: (view) => {
    studyMiniDockSeq++;
    studyBiliDockMounted = false;
    if (!view || view.webContents?.isDestroyed?.()) {
      if (studyBiliView === view) studyBiliView = null;
      return;
    }
    studyBiliView = view;
    if (activeAppSpace === 'bookshelf' || activeAppSpace === 'browser') {
      pauseAndMuteStudyView(view);
    }
  },
});
ipcMain.handle('study:popout-open', async (event, payload) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) {
    return { ok: false, error: '窗口不可用' };
  }
  return studyPopout.open(payload);
});
ipcMain.handle('study:popout-close', (event, opts) => {
  const fromMain = event.sender === mainWindow?.webContents && event.senderFrame === event.sender.mainFrame;
  const fromPopout = studyPopout.isPopoutSender(event.sender) && event.senderFrame === event.sender.mainFrame;
  if (!fromMain && !fromPopout) return { ok: false, error: '窗口不可用' };
  return studyPopout.close(opts);
});
ipcMain.handle('study:popout-pin', (event, pinned) => {
  const fromMain = event.sender === mainWindow?.webContents && event.senderFrame === event.sender.mainFrame;
  const fromPopout = studyPopout.isPopoutSender(event.sender) && event.senderFrame === event.sender.mainFrame;
  if (!fromMain && !fromPopout) return { ok: false, error: '窗口不可用' };
  return studyPopout.pin(pinned);
});
ipcMain.handle('study:popout-sync', (event, payload) => {
  const fromMain = event.sender === mainWindow?.webContents && event.senderFrame === event.sender.mainFrame;
  const fromPopout = studyPopout.isPopoutSender(event.sender) && event.senderFrame === event.sender.mainFrame;
  if (!fromMain && !fromPopout) return { ok: false, error: '窗口不可用' };
  return studyPopout.sync(payload, { fromMain, fromPopout });
});
async function controlBiliPlayer(event, { seconds, pause, rate, targetUrl } = {}) {
  if (event.sender !== mainWindow?.webContents) return { ok: false, error: '窗口不可用' };
  const view = getAliveStudyBiliView();
  const wc = view?.webContents;
  if (!view || (!isBiliWebContents(wc) && !isSafeBiliNavUrl(studyBiliPendingUrl))) {
    return { ok: false, errorCode: 'BILI_NOT_OPEN', error: '学习台当前未打开 B 站视频' };
  }
  if (targetUrl && !isStudyViewMatchingUrl(view, targetUrl)) {
    return { ok: false, errorCode: 'BILI_NOT_OPEN', error: '学习台当前未加载目标 B 站视频' };
  }
  const hasSec = seconds !== undefined && seconds !== null && Number.isFinite(Number(seconds));
  const target = hasSec ? Math.max(0, Number(seconds)) : null;
  const pauseArg = typeof pause === 'boolean' ? pause : null;
  const hasRate = rate !== undefined && rate !== null && Number.isFinite(Number(rate));
  const rateArg = hasRate ? Math.max(0.25, Math.min(4, Number(rate))) : null;
  if (pauseArg === false) {
    if ((activeAppSpace === 'bookshelf' || activeAppSpace === 'browser') && !studyPopout.isHostingView(view)) {
      pauseAndMuteStudyView(view);
      return { ok: false, blockedBySpace: true, error: '当前空间禁止后台播放学习视频' };
    }
    releaseStudyAutoPauseLock(view);
  }
  try {
    const res = await wc.executeJavaScript(`((sec, p, r) => {
      const v = document.querySelector(${JSON.stringify(BILI_MEDIA_SELECTOR)});
      if (!v) return { ok: false, error: '页面中未检测到播放器' };
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : (sec ?? 0);
      if (sec !== null) v.currentTime = Math.max(0, Math.min(dur, sec));
      if (r !== null) v.playbackRate = r;
      if (p === true) {
        v.pause();
      } else if (p === false) {
        try { window.__kirakiraAutoPauseLock = false; } catch {}
        v.play().catch(() => {});
      }
      return {
        ok: true,
        currentTime: Number.isFinite(v.currentTime) ? v.currentTime : 0,
        duration: dur,
        paused: !!v.paused,
        playbackRate: Number.isFinite(v.playbackRate) ? v.playbackRate : 1,
      };
    })(${JSON.stringify(target)}, ${JSON.stringify(pauseArg)}, ${JSON.stringify(rateArg)})`, pauseArg === false);
    if (res?.ok) wakeStudyMiniView(view);
    return res;
  } catch (e) {
    return { ok: false, error: '控制 B 站播放器失败：' + (e?.message || e) };
  }
}
function scheduleBiliInitialSeek(view, targetUrl, seekSec, revision) {
  const wc = view?.webContents;
  if (!wc || wc.isDestroyed()) return;
  const targetKey = biliVideoKeyMain(targetUrl);
  const sec = Math.max(0, Number(seekSec) || 0);
  let tries = 0;
  const attempt = async () => {
    if (wc.isDestroyed() || studyBiliView !== view || studyBiliNavRevision !== revision) return;
    if (!studyBiliAutoPauseLock && sec <= 0) return;
    const curUrl = wc.getURL() || studyBiliPendingUrl || '';
    if (targetKey && biliVideoKeyMain(curUrl) && biliVideoKeyMain(curUrl) !== targetKey) return;
    installStudyAutoPauseGuard(view, sec);
    try {
      const res = await wc.executeJavaScript(`((s) => {
        const v = document.querySelector(${JSON.stringify(BILI_MEDIA_SELECTOR)});
        if (!v || v.readyState < 1) return { ready: false };
        if (s > 0 && !window.__kirakiraInitialSeekDone) {
          const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : s;
          v.currentTime = Math.max(0, Math.min(dur, s));
          window.__kirakiraInitialSeekDone = true;
        }
        v.pause();
        return { ready: true };
      })(${JSON.stringify(sec)})`, false);
      if (res?.ready) {
        wakeStudyMiniView(view);
        return;
      }
    } catch {}
    if (++tries < 15) setTimeout(attempt, 400);
  };
  wc.once('did-stop-loading', () => { setTimeout(attempt, 250); });
}
ipcMain.handle('study:bili-open-background', async (event, url, _tabId, seekSec) => {
  if (event.sender !== mainWindow?.webContents) return { ok: false, error: '窗口不可用' };
  const targetUrl = String(url || '').trim();
  if (!isSafeBiliNavUrl(targetUrl)) return { ok: false, error: '不支持的 B 站链接' };
  const view = ensureStudyBiliView();
  if (isStudyViewMatchingUrl(view, targetUrl) && (isBiliWebContents(view.webContents) || studyBiliPendingUrl)) {
    applyBiliCodecPreference(view.webContents);
    if (Number.isFinite(Number(seekSec)) && Number(seekSec) > 0) {
      await controlBiliPlayer(event, { seconds: Number(seekSec), pause: true, targetUrl }).catch(() => {});
    }
    void ensureStudyMiniCss(view, { isValid: () => studyBiliView === view && isWcAlive(view.webContents) }).then((applied) => {
      if (applied) wakeStudyMiniView(view);
    });
    return { ok: true, reused: true, url: view.webContents.getURL() || targetUrl };
  }
  loadStudyBiliUrl(view, targetUrl, seekSec);
  return { ok: true, loading: true, url: targetUrl };
});
ipcMain.handle('study:pick-video', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: '选择学习视频（支持多选）',
    filters: [{ name: '视频文件', extensions: ['mp4', 'webm', 'mkv', 'mov', 'm4v', 'avi', 'flv', 'ts', 'ogg'] }],
    properties: ['openFile', 'multiSelections'],
  });
  if (r.canceled || !r.filePaths.length) return [];
  return r.filePaths;
});
ipcMain.handle('study:pick-subtitle', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: '选择字幕文件',
    filters: [{ name: '字幕文件', extensions: ['srt', 'vtt', 'json', 'txt'] }],
    properties: ['openFile'],
  });
  if (r.canceled || !r.filePaths.length) return null;
  return r.filePaths[0];
});
ipcMain.handle('study:bili-state', async (event, targetUrl, opts) => {
  if (event.sender !== mainWindow?.webContents) return { ok: false, error: '窗口不可用' };
  const fromBrowser = opts?.fromBrowser === true;
  let targetView = null;
  if (fromBrowser) {
    targetView = findBrowserBiliView(targetUrl || '', { strict: !!targetUrl }) || getAliveStudyBiliView();
  } else {
    targetView = getAliveStudyBiliView();
    if (targetView && targetUrl && !isStudyViewMatchingUrl(targetView, targetUrl)) {
      targetView = null;
    }
  }
  const wc = targetView?.webContents;
  const pendingUrl = targetView === studyBiliView ? studyBiliPendingUrl : '';
  if (!targetView || !isWcAlive(wc)) {
    return { ok: false, errorCode: 'BILI_NOT_OPEN', error: fromBrowser ? '内置浏览器当前未打开 B 站视频页' : '学习台当前未打开 B 站视频' };
  }
  if (!isBiliWebContents(wc)) {
    if (!fromBrowser && isSafeBiliNavUrl(pendingUrl)) {
      return {
        ok: true,
        url: pendingUrl,
        title: '',
        currentTime: 0,
        duration: 0,
        paused: true,
        playbackRate: 1,
        hasVideo: false,
        videoWidth: 0,
        videoHeight: 0,
        hasCanvas: false,
        readyState: 0,
        loading: true,
      };
    }
    return { ok: false, errorCode: 'BILI_NOT_OPEN', error: fromBrowser ? '内置浏览器当前未打开 B 站视频页' : '学习台当前未打开 B 站视频' };
  }
  try {
    const info = await wc.executeJavaScript(`(() => {
      const v = document.querySelector(${JSON.stringify(BILI_MEDIA_SELECTOR)});
      const c = document.querySelector('.bpx-player-video-wrap canvas, bwp-video canvas');
      const isBwp = !!(v && v.tagName && v.tagName.toLowerCase() === 'bwp-video');
      const videoWidth = v && Number.isFinite(v.videoWidth) ? v.videoWidth : (c ? (c.width || 0) : 0);
      const videoHeight = v && Number.isFinite(v.videoHeight) ? v.videoHeight : (c ? (c.height || 0) : 0);
      const hasCanvas = !!(c && (c.width > 0 || c.height > 0));
      const readyState = v && Number.isFinite(v.readyState) ? v.readyState : 0;
      const paused = v ? !!v.paused : true;
      const codecHint = (v && !paused && videoWidth === 0 && !hasCanvas && !isBwp)
        ? '当前视频可能使用了不被支持的 HEVC (H.265) 编码导致黑屏有声，正在切换为 AVC (H.264) 编码（也可在播放器设置中手动切为 AVC/AV1）'
        : '';
      return {
        currentTime: v && Number.isFinite(v.currentTime) ? v.currentTime : 0,
        duration: v && Number.isFinite(v.duration) ? v.duration : 0,
        paused,
        playbackRate: v && Number.isFinite(v.playbackRate) ? v.playbackRate : 1,
        hasVideo: !!v,
        videoWidth,
        videoHeight,
        hasCanvas,
        readyState,
        codecHint,
      };
    })()`, true);
    return { ok: true, url: wc.getURL(), title: wc.getTitle() || '', ...info };
  } catch (e) {
    return { ok: false, error: '读取 B 站播放状态失败：' + (e?.message || e) };
  }
});
ipcMain.handle('study:bili-seek', (event, seconds, pause, rate, targetUrl) => {
  const sec = Math.max(0, Number(seconds) || 0);
  return controlBiliPlayer(event, { seconds: sec, pause, rate, targetUrl });
});
ipcMain.handle('study:bili-rate', (event, rate, targetUrl) => {
  const targetRate = Math.max(0.25, Math.min(4, Number(rate) || 1));
  return controlBiliPlayer(event, { rate: targetRate, targetUrl });
});
ipcMain.handle('study:bili-subtitles', async (event, url, language) => {
  if (event.sender !== mainWindow?.webContents) return { ok: false, error: '窗口不可用' };
  const cleanUrl = typeof url === 'string' ? url.trim() : '';
  let targetView = getAliveStudyBiliView();
  if (cleanUrl) {
    if (!targetView || (targetView.webContents.isLoading?.() && !isStudyViewMatchingUrl(targetView, cleanUrl))) {
      targetView = findBrowserBiliView(cleanUrl, { strict: false })
        || collectBrowserViews().find((v) => !v.webContents.isLoading?.())
        || ensureStudyBiliView();
    }
  } else {
    if (!targetView || !isBiliVideoWebContents(targetView.webContents)) {
      targetView = findBrowserBiliView('', { strict: false });
    }
  }
  const wc = targetView?.webContents;
  if (!wc || wc.isDestroyed()) {
    return { ok: false, errorCode: 'BROWSER_NOT_OPEN', error: '请先打开 B 站视频并登录 B 站' };
  }
  const verify = () => {
    if (!mainWindow || mainWindow.isDestroyed() || wc.isDestroyed()) throw Error('浏览器页面已关闭');
  };
  try {
    const first = await studyBiliSubtitles.read(wc, { ...(cleanUrl ? { url: cleanUrl } : {}), ...(language ? { language } : {}) }, verify);
    if (!first?.ok) {
      return {
        ok: false,
        error: first?.error || '提取 B 站字幕失败',
        errorCode: first?.errorCode,
        video: first?.video,
        languages: first?.languages,
      };
    }
    let fullText = first.text || '';
    let cur = first;
    while (cur.hasMore && cur.snapshot && Number.isInteger(cur.nextCursor)) {
      cur = await studyBiliSubtitles.read(wc, { snapshot: cur.snapshot, cursor: cur.nextCursor }, verify);
      fullText += cur.text || '';
    }
    const cues = [];
    for (const line of fullText.split(/\r?\n/)) {
      const m = /^\[([0-9.]+)\s*→\s*([0-9.]+)\]\s*(.+)$/.exec(line.trim());
      if (m) cues.push({ from: Number(m[1]), to: Number(m[2]), text: m[3].trim() });
    }
    return { ok: true, video: first.video, language: first.language, languages: first.languages, cues, text: fullText };
  } catch (e) {
    return { ok: false, error: e?.message || '提取 B 站字幕失败', errorCode: e?.code };
  }
});
ipcMain.handle('study:bili-capture', async (event, targetUrl) => {
  if (event.sender !== mainWindow?.webContents) return { ok: false, error: '窗口不可用' };
  const view = getAliveStudyBiliView();
  const wc = view?.webContents;
  if (!view || !isBiliWebContents(wc) || (targetUrl && !isStudyViewMatchingUrl(view, targetUrl))) {
    return { ok: false, errorCode: 'BILI_NOT_OPEN', error: '学习台当前未打开 B 站视频' };
  }
  try {
    const img = await wc.capturePage(undefined, { stayHidden: true, stayAwake: true });
    if (!img || img.isEmpty()) return { ok: false, error: '未捕获到 B 站画面，请确保小窗或浮窗处于可见状态' };
    const size = img.getSize();
    return { ok: true, dataUrl: img.toDataURL(), width: size.width, height: size.height };
  } catch (e) {
    return { ok: false, error: '截取 B 站画面失败：' + (e?.message || e) };
  }
});

let studyRootWatcher = null;
let studyRootWatchTimer = null;
let studyWatchedRoot = '';
const studyRootPendingCache = new Set();
let studyRootPendingFile = '';
function stopStudyRootWatch() {
  if (studyRootWatchTimer) {
    clearTimeout(studyRootWatchTimer);
    studyRootWatchTimer = null;
  }
  studyRootPendingCache.clear();
  studyRootPendingFile = '';
  if (studyRootWatcher) {
    try { studyRootWatcher.close(); } catch {}
    studyRootWatcher = null;
  }
  studyWatchedRoot = '';
}
function ensureStudyRootWatch(rootPath) {
  const raw = typeof rootPath === 'string' ? rootPath.trim() : '';
  if (!raw) {
    stopStudyRootWatch();
    return { ok: true, watching: '' };
  }
  const target = path.resolve(raw);
  const cmp = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  if (studyRootWatcher && cmp(studyWatchedRoot) === cmp(target)) {
    return { ok: true, watching: target };
  }
  stopStudyRootWatch();
  try {
    if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
      return { ok: false, watching: '', error: '学习库目录不存在' };
    }
    const WATCH_IGNORE = new Set(['.git', 'node_modules', '.obsidian', '.cache', '__pycache__', '.turbo']);
    const info = studyCache.getStudyCacheInfo(target);
    studyWatchedRoot = target;
    studyRootWatcher = fs.watch(target, { recursive: true }, (_evt, filename) => {
      const rel = String(filename || '').replace(/\\/g, '/').replace(/^\/+/, '');
      if (!rel || /\.myide-write-.*\.tmp$/i.test(rel)) return;
      const segs = rel.split('/');
      if (segs.some((s) => WATCH_IGNORE.has(s))) return;
      const isMyIde = segs[0]?.toLowerCase() === '.myide';
      if (isMyIde) {
        if (segs[1]?.toLowerCase() !== 'study') return;
        const subPath = segs.slice(2).join('/');
        if (subPath) studyRootPendingCache.add(subPath);
      } else {
        studyRootPendingFile = rel;
      }
      clearTimeout(studyRootWatchTimer);
      studyRootWatchTimer = setTimeout(() => {
        studyRootWatchTimer = null;
        if (cmp(studyWatchedRoot) !== cmp(target)) return;
        const cacheList = [...studyRootPendingCache];
        const lastFile = studyRootPendingFile;
        studyRootPendingCache.clear();
        studyRootPendingFile = '';
        if (!mainWindow || mainWindow.isDestroyed()) return;
        if (cacheList.length) {
          const first = cacheList[0] || '';
          mainWindow.webContents.send('study:fs-changed', {
            source: 'cache',
            root: target,
            scopeId: info.scopeId,
            scopeDir: info.scopeDir,
            path: first,
            paths: cacheList,
            absPath: first ? path.join(info.scopeDir, first) : '',
          });
        }
        if (lastFile) {
          mainWindow.webContents.send('study:fs-changed', { root: target, path: lastFile });
        }
      }, 240);
    });
    studyRootWatcher.on('error', () => {}); // 防目录被删或权限变更导致未捕获异常
    return { ok: true, watching: target };
  } catch (e) {
    stopStudyRootWatch();
    return { ok: false, watching: '', error: e?.message || '监听学习库失败' };
  }
}
ipcMain.handle('study:watch-root', (event, rootPath) => {
  if (mainWindow && event.sender !== mainWindow.webContents) {
    return { ok: false, watching: '', error: '窗口不可用' };
  }
  return ensureStudyRootWatch(rootPath);
});

// 学习元数据存储：绑定项目时存于 <projectRoot>/.myide/study/，无项目时回退 userData/study-cache/global/
let studyCacheWatcher = null;
let studyCacheWatchTimer = null;
let studyCacheWatchedBase = '';
const studyCachePendingScopes = new Map();
function stopStudyCacheWatch() {
  if (studyCacheWatchTimer) {
    clearTimeout(studyCacheWatchTimer);
    studyCacheWatchTimer = null;
  }
  studyCachePendingScopes.clear();
  if (studyCacheWatcher) {
    try { studyCacheWatcher.close(); } catch {}
    studyCacheWatcher = null;
  }
  studyCacheWatchedBase = '';
}
function ensureStudyCacheWatch() {
  const cacheBase = path.join(app.getPath('userData'), studyCache.STUDY_CACHE_DIR);
  if (studyCacheWatcher && studyCacheWatchedBase === cacheBase) return { ok: true, watching: cacheBase };
  stopStudyCacheWatch();
  try {
    fs.mkdirSync(cacheBase, { recursive: true });
    studyCacheWatchedBase = cacheBase;
    studyCacheWatcher = fs.watch(cacheBase, { recursive: true }, (_evt, filename) => {
      const rel = String(filename || '').replace(/\\/g, '/').replace(/^\/+/, '');
      if (!rel || /\.myide-write-.*\.tmp$/i.test(rel)) return;
      const segs = rel.split('/');
      const scopeId = segs[0] || '';
      const subPath = segs.slice(1).join('/');
      if (!scopeId) return;
      let set = studyCachePendingScopes.get(scopeId);
      if (!set) {
        set = new Set();
        studyCachePendingScopes.set(scopeId, set);
      }
      if (subPath) set.add(subPath);
      clearTimeout(studyCacheWatchTimer);
      studyCacheWatchTimer = setTimeout(() => {
        studyCacheWatchTimer = null;
        if (studyCacheWatchedBase !== cacheBase) return;
        const entries = [...studyCachePendingScopes.entries()];
        studyCachePendingScopes.clear();
        if (!mainWindow || mainWindow.isDestroyed()) return;
        for (const [sid, pathsSet] of entries) {
          const list = [...pathsSet];
          const first = list[0] || '';
          const scopeDir = path.join(cacheBase, sid);
          mainWindow.webContents.send('study:fs-changed', {
            source: 'cache',
            root: cacheBase,
            scopeId: sid,
            scopeDir,
            path: first,
            paths: list,
            absPath: first ? path.join(scopeDir, first) : '',
          });
        }
      }, 220);
    });
    studyCacheWatcher.on('error', () => {});
    return { ok: true, watching: cacheBase };
  } catch (e) {
    stopStudyCacheWatch();
    return { ok: false, watching: '', error: e?.message || '监听学习缓存失败' };
  }
}
ipcMain.handle('study:cache-root', (event, projectRoot) => {
  if (mainWindow && event.sender !== mainWindow.webContents) {
    return { ok: false, error: '窗口不可用' };
  }
  const { info } = studyCache.migrateLegacyStudyCache(projectRoot);
  if (info.isProjectScoped) ensureStudyRootWatch(info.projectRoot);
  else ensureStudyCacheWatch();
  return { ok: true, cacheBase: info.cacheBase, scopeId: info.scopeId, scopeDir: info.scopeDir, isProjectScoped: info.isProjectScoped };
});
ipcMain.handle('study:cache-read', async (event, projectRoot, relPath) => {
  if (mainWindow && event.sender !== mainWindow.webContents) {
    return { ok: false, error: '窗口不可用' };
  }
  try {
    const target = studyCache.resolveStudyCacheFile(projectRoot, relPath);
    let snapshot = await FileRead.readSnapshot(target.absPath, undefined, 16 * 1024 * 1024);
    if (snapshot.absent && target.isProjectScoped) {
      const mig = studyCache.migrateLegacyStudyCache(projectRoot, { forceCheck: true });
      if (mig.migrated) {
        snapshot = await FileRead.readSnapshot(target.absPath, undefined, 16 * 1024 * 1024);
      }
    }
    if (snapshot.absent) {
      return { ok: false, errorCode: 'ENOENT', absPath: target.absPath, scopeId: target.scopeId, scopeDir: target.scopeDir };
    }
    if (snapshot.tooLarge) return { ok: false, error: '缓存文件过大', absPath: target.absPath };
    return { ok: true, ...TextFormat.decodeText(snapshot.bytes, 'utf8'), absPath: target.absPath, scopeId: target.scopeId, scopeDir: target.scopeDir };
  } catch (e) {
    return { ok: false, error: e?.message || '读取缓存失败', errorCode: e?.code || 'CACHE_READ_FAILED' };
  }
});
ipcMain.handle('study:cache-write', (event, projectRoot, relPath, content) => {
  if (mainWindow && event.sender !== mainWindow.webContents) {
    return { ok: false, error: '窗口不可用' };
  }
  try {
    const target = studyCache.resolveStudyCacheFile(projectRoot, relPath);
    if (target.isProjectScoped) ensureStudyRootWatch(target.projectRoot);
    else ensureStudyCacheWatch();
    fs.mkdirSync(path.dirname(target.absPath), { recursive: true });
    const res = FileWrite.atomicWrite(target.absPath, Buffer.from(String(content ?? ''), 'utf8'));
    if (res && res.error) return { ok: false, error: res.error, errorCode: res.errorCode };
    return { ok: true, absPath: target.absPath, scopeId: target.scopeId, scopeDir: target.scopeDir };
  } catch (e) {
    return { ok: false, error: e?.message || '写入缓存失败', errorCode: e?.code || 'CACHE_WRITE_FAILED' };
  }
});
ipcMain.handle('study:cache-delete', (event, projectRoot, relPath) => {
  if (mainWindow && event.sender !== mainWindow.webContents) {
    return { ok: false, error: '窗口不可用' };
  }
  try {
    const target = studyCache.resolveStudyCacheFile(projectRoot, relPath);
    if (fs.existsSync(target.absPath)) fs.unlinkSync(target.absPath);
    return { ok: true, absPath: target.absPath };
  } catch (e) {
    return { ok: false, error: e?.message || '删除缓存失败', errorCode: e?.code || 'CACHE_DELETE_FAILED' };
  }
});

// 通用文件选择（数据库工具选 SQLite 文件等）
ipcMain.handle('fs:pickFile', async (_e, title, filters) => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: title || '选择文件',
    filters: Array.isArray(filters) && filters.length ? filters : [{ name: '所有文件', extensions: ['*'] }],
    properties: ['openFile'],
  });
  if (r.canceled || !r.filePaths.length) return null;
  return r.filePaths[0];
});

// 通用文件保存路径选择（数据库工具导出 CSV 等）
ipcMain.handle('fs:pickSave', async (_e, title, defaultName, filters) => {
  const r = await dialog.showSaveDialog(mainWindow, {
    title: title || '保存文件',
    defaultPath: defaultName || undefined,
    filters: Array.isArray(filters) && filters.length ? filters : [{ name: '所有文件', extensions: ['*'] }],
  });
  if (r.canceled || !r.filePath) return null;
  return r.filePath;
});

ipcMain.handle('fs:getRecent', async () => {
  // 命令行是一次打开意图；未经渲染侧保存/激活不能先覆盖成功记录。
  if (pendingOpenArg) { const requested = pendingOpenArg; pendingOpenArg = null; return requested; }
  const s = loadState();
  return s.lastFolder && (await inspectProjectDirectory(s.lastFolder)).ok ? s.lastFolder : null;
});
// 读目录句柄而非枚举整棵树：不存在、文件和无权访问都要在离开旧项目前发现。
async function inspectProjectDirectory(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p) || p.length > 4096) return { ok: false, errorCode: 'INVALID_PATH', error: '项目路径无效' };
  try { const dir = await fs.promises.opendir(p); await dir.close(); return { ok: true }; }
  catch (error) { return { ok: false, errorCode: error.code, error: error.code === 'ENOENT' ? '项目位置不存在或已离线' : error.code === 'ENOTDIR' ? '项目位置不是目录' : ['EACCES','EPERM'].includes(error.code) ? '没有权限读取项目目录' : '无法读取项目目录：' + error.message }; }
}
ipcMain.handle('fs:inspectDirectory', (_e, p) => inspectProjectDirectory(p));
ipcMain.handle('fs:locateFileProject', async (event, file, roots) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) {
    return { ok: false, error: '无效的文件来源' };
  }
  const absolute = value => typeof value === 'string' && value.length <= 4096 && path.isAbsolute(value);
  if (!absolute(file) || !Array.isArray(roots) || roots.length > 256) return { ok: false, error: '文件路径无效' };
  const containsTarget = (root, target) => {
    const relative = path.relative(root, target);
    return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
  };
  try {
    const realFile = await fs.promises.realpath(file);
    const stat = await fs.promises.stat(realFile);
    const directory = stat.isDirectory();
    if (!directory && !stat.isFile()) return { ok: false, error: '链接目标不是文件或目录' };
    const known = await Promise.all([...new Set(roots.filter(absolute))].map(async root =>
      ({ root, real: await fs.promises.realpath(root).catch(() => null) })));
    const matches = known.filter(project => project.real && containsTarget(project.real, realFile));
    const active = directory && matches.find(project => project.root === roots[0]);
    if (!active && (!directory || !matches.length)) {
      const repo = await G.findRoot(directory ? realFile : path.dirname(realFile)).catch(() => null);
      if (repo) matches.push({ root: repo, real: repo });
    }
    matches.sort((a, b) => b.real.length - a.real.length);
    const project = active || matches[0];
    return { ok: true, directory, root: project?.root || (directory ? realFile : path.dirname(realFile)), path: project
      ? path.join(project.root, path.relative(project.real, realFile)) : realFile };
  } catch (error) {
    const missing = error.code === 'ENOENT' || error.code === 'ENOTDIR';
    return { ok: false, error: missing ? '链接目标不存在' : '无法打开链接目标：' + error.message };
  }
});
ipcMain.handle('fs:setRecent', async (_e, p) => {
  if (p !== null) { const result = await inspectProjectDirectory(p); if (!result.ok) return result; }
  try {
    const snapshot = FileWrite.readSnapshot(stateFile, fs, 256 * 1024);
    if (snapshot.tooLarge) throw Error('记录超过读取预算');
    const s = snapshot.absent ? {} : JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(snapshot.bytes));
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw Error('原记录格式损坏，已保留原件');
    // 自动恢复同一项目无需重写成功记录；首次原子写会初始化Windows原生桥并阻塞主窗口。
    if (s.lastFolder === p) return { ok: true };
    s.lastFolder = p;
    FileWrite.atomicWrite(stateFile, Buffer.from(JSON.stringify(s)), { expectedVersion: snapshot.version, requireVersion: true });
    return { ok: true };
  } catch (error) { return { ok: false, errorCode: error.code, error: '上次项目记录未保存：' + error.message }; }
});

ipcMain.handle('fs:listAll', async (_e, root, showHidden) => {
  // 异步递归列出全部文件（Ctrl+P 快速打开用），过滤 .git/node_modules
  const MAX = 50000;
  const out = [];
  let failure = null, failedDirectories = 0;
  const hiddenSet = new Set(['.git', 'node_modules']);
  async function walk(dir) {
    if (out.length >= MAX) return;
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); }
    catch (error) {
      // 无权限或失效路径不能冒充「没有文件」；保留首个原因且不攒无界错误列表。
      failure ||= '无法读取目录 ' + dir + '：' + String(error?.message || error);
      failedDirectories++; return;
    }
    for (const e of entries) {
      if (out.length >= MAX) return;
      if (hiddenSet.has(e.name) || (!showHidden && e.name.startsWith('.'))) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full);
      else out.push(full);
    }
  }
  await walk(root);
  return { files: out, truncated: out.length >= MAX,
    ...(failure ? { error: failure + (failedDirectories > 1 ? '；共 ' + failedDirectories + ' 个目录读取失败' : '') } : {}) };
});

const searchOwners = new WeakSet();
function bindSearchOwner(sender) {
  if (searchOwners.has(sender)) return;
  searchOwners.add(sender);
  sender.once('destroyed', () => searchService.cancelOwner(sender.id));
  sender.on('render-process-gone', () => searchService.cancelOwner(sender.id));
  sender.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace) searchService.cancelOwner(sender.id);
  });
}
ipcMain.handle('fs:grep', async (event, root, query) => {
  bindSearchOwner(event.sender);
  const result = await searchService.start(event.sender.id, { requestId: 'grep-' + require('crypto').randomUUID(),
    root, projectGeneration: 0, query: String(query || '') }, null, false);
  // AI的旧接口仍以行展示；上限/超时/失败信息保留，不能冒充完整空结果。
  const lines = new Set();
  return { ...result, results: result.results.filter(hit => { const id = hit.file + ':' + hit.line; if (lines.has(id)) return false; lines.add(id); return true; }) };
});

ipcMain.handle('fs:readDir', async (_e, dir, showHidden) => {
  // 异步 readdir（线程池执行，大目录不阻塞主进程）+ 并发 stat（目录树排序用）
  const hidden = new Set(['.git', 'node_modules']);
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return []; }
  const items = [];
  for (const e of entries) {
    if (hidden.has(e.name)) continue;               // .git / node_modules 始终隐藏
    // .env 系列（.env / .env.local / .env.production …）不算隐藏文件：只有手动隐藏才算
    if (!showHidden && e.name.startsWith('.') && !/^\.env($|\.)/.test(e.name)) continue;
    items.push({
      name: e.name,
      type: e.isDirectory() ? 'dir' : 'file',
      path: path.join(dir, e.name),
    });
  }
  // 并发 stat：mtime（修改）/ctime（创建）/size —— 排序模式（按时间/大小）数据源
  await Promise.all(items.map(async (it) => {
    try {
      const st = await fs.promises.stat(it.path);
      it.mtime = st.mtimeMs;
      it.ctime = st.birthtimeMs; // Windows/NTFS 真实创建时间
      it.size = st.size;
    } catch {}
  }));
  items.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1; // 目录在前
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  return items;
});

ipcMain.handle('fs:readFile', async (_e, p, encoding) => {
  // 远程虚拟路径先交给路由；返回 null 表示不是远程文件，走原来的本地读。
  const remote = await remoteFs.readFile(p, encoding, TextFormat.decodeText);
  if (remote) return remote;
  let snapshot;
  try {
    snapshot = await FileRead.readSnapshot(p, undefined, 8 * 1024 * 1024);
    if (snapshot.absent) return { error: '文件不存在', errorCode: 'ENOENT', version: snapshot.version };
    if (snapshot.tooLarge) return snapshot;
    return { ...TextFormat.decodeText(snapshot.bytes, encoding), version: snapshot.version };
  } catch (e) { return { error: String(e.message || e), errorCode: e.code || 'READ_FAILED', version: snapshot && snapshot.version }; }
});
// 文件大小（状态栏显示用）。只读 stat，不读内容 —— 大文件也不会有开销。
ipcMain.handle('fs:fileSize', async (_e, p) => {
  try {
    const st = await fs.promises.stat(p);
    return { ok: true, size: st.size, mtimeMs: st.mtimeMs };
  } catch (error) {
    // 未保存的新文件 / 远程虚拟路径走不到这里，按「未知」处理，不弹错
    return { ok: false, error: String((error && error.message) || error), errorCode: (error && error.code) || 'STAT_FAILED' };
  }
});

// 原生文件图标（Windows 资源管理器同源 .exe/.msi/.lnk/.ico/.url 嵌入图标，按路径+size+mtime 缓存）
const FILE_ICON_EXT_RE = /\.(?:exe|msi|lnk|ico|url|appref-ms)$/i;
const fileIconCache = new Map();
const fileIconPending = new Map();
ipcMain.handle('fs:fileIcon', async (_e, p, reqSize) => {
  if (typeof p !== 'string' || !p || /^remote:\/\//i.test(p) || !FILE_ICON_EXT_RE.test(p)) {
    return { ok: true, data: '' };
  }
  const size = reqSize === 'normal' || reqSize === 'large' ? reqSize : 'small';
  let st;
  try { st = await fs.promises.stat(p); } catch { return { ok: true, data: '' }; }
  if (!st || !st.isFile()) return { ok: true, data: '' };
  const key = p.toLowerCase() + ':' + size + ':' + st.size + ':' + Math.trunc(st.mtimeMs);
  if (fileIconCache.has(key)) {
    const cached = fileIconCache.get(key);
    fileIconCache.delete(key); fileIconCache.set(key, cached);
    return { ok: true, data: cached };
  }
  let job = fileIconPending.get(key);
  if (!job) {
    job = (async () => {
      try {
        const img = await app.getFileIcon(p, { size });
        const data = img && !img.isEmpty() ? img.toDataURL() : '';
        if (fileIconCache.size >= 256) fileIconCache.delete(fileIconCache.keys().next().value);
        fileIconCache.set(key, data);
        return data;
      } catch {
        return '';
      } finally {
        fileIconPending.delete(key);
      }
    })();
    fileIconPending.set(key, job);
  }
  return { ok: true, data: await job };
});

ipcMain.handle('fs:fileVersion', async (_e, p) => {
  const remote = await remoteFs.fileVersion(p);
  if (remote) return remote;
  try {
    const r = await FileRead.readSnapshot(p, undefined, 8 * 1024 * 1024);
    if (r.tooLarge) return { error: '目标超过8MB，不能在此安全覆盖', errorCode: 'TOO_LARGE' };
    return { version: r.version, absent: !!r.absent };
  } catch (e) { return { error: String(e.message || e), errorCode: e.code || 'READ_FAILED' }; }
});

// 写二进制文件（粘贴图片等）：base64 → Buffer 写盘，父目录自动创建
ipcMain.handle('fs:writeBinary', (_e, p, base64) => {
  try {
    PathJobs.assertWritable(p);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    return FileWrite.atomicWrite(p, Buffer.from(String(base64 || ''), 'base64'));
  } catch (e) { return { error: String(e.message || e), errorCode: e.code || 'WRITE_FAILED', recoveryPath: e.recoveryPath, pendingPath: e.pendingPath, cleanupError: e.cleanupError }; }
});

// 读二进制文件（Office 预览等）：返回 ArrayBuffer（结构化克隆直传渲染进程）
// 上限 50MB：docx/xlsx/pptx 常内嵌高清图片，8MB 文本上限不适用；
// 超过 50MB 的多为内嵌视频的极端 pptx，前端解析无意义
ipcMain.handle('fs:readBuffer', async (_e, p) => {
  try {
    const st = await fs.promises.stat(p);
    if (!st.isFile()) return { error: '不是文件' };
    if (st.size > 50 * 1024 * 1024) return { tooLarge: true, size: st.size };
    const buf = await fs.promises.readFile(p);
    // ★ 必须 slice：readFile 可能返回池化 Buffer 的视图（byteOffset ≠ 0），直接传 buf.buffer 会带出脏数据
    return { buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
  } catch (e) { return { error: String(e.message || e) }; }
});

// 按字节区间读取本地文件（供大体积 PDF 按需分片加载，支持 50MB–2GB+ 电子书秒开且不长期占句柄）
ipcMain.handle('fs:readRange', async (_e, p, offset, length) => {
  let fh = null;
  try {
    const start = Math.max(0, Math.floor(Number(offset) || 0));
    const want = Math.max(0, Math.min(16 * 1024 * 1024, Math.floor(Number(length) || 0)));
    const st = await fs.promises.stat(p);
    if (!st.isFile()) return { error: '不是文件' };
    const size = st.size;
    if (start >= size || want === 0) return { buffer: new ArrayBuffer(0), size, bytesRead: 0 };
    const toRead = Math.min(want, size - start);
    const buf = Buffer.allocUnsafe(toRead);
    fh = await fs.promises.open(p, 'r');
    const { bytesRead } = await fh.read(buf, 0, toRead, start);
    return {
      buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + bytesRead),
      size,
      bytesRead,
    };
  } catch (e) {
    return { error: String(e.message || e) };
  } finally {
    if (fh) { try { await fh.close(); } catch {} }
  }
});

// LLM 对话（翻译插件等）：OpenAI 兼容 /chat/completions。
// 走主进程 net.fetch：渲染层 CSP 不放行外部连接，且 API Key 不进页面上下文
const translationRequests=new Map();
ipcMain.handle('llm:cancel',(event,id)=>{const key=event.sender.id+':'+id,controller=translationRequests.get(key);controller?.abort();return {ok:true,cancelled:!!controller};});
ipcMain.handle('llm:chat', async (_e, cfg, messages,requestId) => {
  const requestKey=requestId?_e.sender.id+':'+String(requestId):null,controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),60000);
  if(requestKey){if(translationRequests.has(requestKey))return {ok:false,error:'翻译任务ID重复'};translationRequests.set(requestKey,controller);}
  try {
    const base = String((cfg && cfg.baseUrl) || '').replace(/\/+$/, '');
    if (!base) return { error: '未配置 LLM 服务地址（设置 → 翻译）' };
    const model = String((cfg && cfg.model) || '').trim();
    if (!model) return { error: '未配置模型名称（设置 → 翻译）' };
    const headers = { 'Content-Type': 'application/json' };
    const key = String((cfg && cfg.apiKey) || '').trim();
    if (key) headers['Authorization'] = 'Bearer ' + key;
    const res = await net.fetch(base + '/chat/completions', {
      signal:controller.signal,
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: Array.isArray(messages) ? messages : [],
        temperature: 0.3,
        stream: false,
      }),
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      return { error: 'HTTP ' + res.status + (t ? '：' + t.slice(0, 300) : '') };
    }
    const data = await res.json();
    const text = data && data.choices && data.choices[0] && data.choices[0].message
      && data.choices[0].message.content;
    if (typeof text !== 'string') return { error: '响应格式异常（无 choices[0].message.content）' };
    return { ok: true, text: text.trim() };
  } catch (e) { return {ok:false,error:controller.signal.aborted?'翻译已取消或超时':String(e.message||e),errorCode:controller.signal.aborted?'CANCELLED':'TRANSLATION_FAILED'}; }
  finally {clearTimeout(timeout);if(requestKey)translationRequests.delete(requestKey);}
});

const antigravityAdmissions = new Set();
const antigravityView = event => event.sender.executeJavaScript('AiPanel.dshView()');
function assertAntigravityRun(event, context) {
  const owner = aiSender(event, context);
  const record = aiRuns.assert(owner, context);
  if (aiOwners.engine(event.sender.id, context) !== 'antigravity' || !record.antigravityScope) {
    throw Object.assign(Error('Antigravity 运行归属已变化'), { code: 'INVALID_ANTIGRAVITY_TARGET' });
  }
  return { owner, scope: record.antigravityScope };
}
const antigravityBridge = antigravityIpc.createIpc({
  ipcMain, service: ANTIGRAVITY, sender: (event, context) => aiSender(event, context), readView: antigravityView, assertRun: assertAntigravityRun,
  openApproval: (owner, scope, request) => aiPermissionsBridge.reviewAntigravity(owner, scope, request),
  getPermissionMode: () => aiPermissionsBridge.antigravityPermission(),
  reviewCliPermissions: (owner, before, after) => aiPermissionsBridge.reviewAntigravityCliRules(owner, before, after),
  ensurePermissions: event => aiPermissionsBridge.initialize(event.sender),
  desktopPath: antigravityDesktopPath,
  openDesktop: target => shell.openPath(target),
  sendDesktopEvent: payload => { try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('ai:antigravity-desktop-event', payload); } catch {} },
});

// AI 助手：流式对话（chunk 事件推送渲染层）+ 中断；tools = 原生 function calling
const isCodexEngine = engine => engine === 'codex' || engine === 'codex-cli';
const codexServiceOf = engine => engine === 'codex-cli' && typeof CODEX_CLI !== 'undefined' ? CODEX_CLI : CODEX;
const aiSender = (e,context) => {
  if (!mainWindow || e.sender !== mainWindow.webContents || !e.senderFrame
    || e.senderFrame.processId !== e.sender.mainFrame.processId || e.senderFrame.routingId !== e.sender.mainFrame.routingId)
    throw Object.assign(Error('AI请求来源无效'), { code: 'INVALID_AI_SENDER' });
  return aiOwners.owner(e.sender.id,context);
};
const dshChatAdmissions=new Set();
const dshPageMatches=(a,b)=>!!a&&!!b&&a.id===b.id&&a.projectContext===b.projectContext;
async function dshInputPage(event,context,page){
  const state=await event.sender.executeJavaScript('AiPanel.dshView()');
  if(state.engine!=='dsh'||state.rootId!==context.rootId||state.sessionId!==context.sessionId||!dshPageMatches(state.page,page))throw Error('原生输入的项目、会话或页面已变化');
  return state.page;
}
async function dshForeignView(event, context, hostId, access = 'ready') {
  const view = await event.sender.executeJavaScript('AiPanel.dshView()');
  if (view.engine !== 'dsh' || view.access !== access || view.foreignHostId !== hostId
      || (context.rootId !== undefined && view.rootId !== context.rootId) || view.sessionId !== context.sessionId || view.page?.projectContext !== false)
    throw Error('跨工程会话归属已变化');
  return view;
}
async function codexSessionView(event, context, expectedEngine) {
  const view = await event.sender.executeJavaScript('AiPanel.dshView()');
  if (!isCodexEngine(view.engine) || (expectedEngine && view.engine !== expectedEngine) || view.sessionId !== context.sessionId ||
      context.rootId !== undefined && view.rootId !== context.rootId ||
      context.foreignHostId !== undefined && view.foreignHostId !== context.foreignHostId ||
      view.foreignHostId && (view.access !== 'ready' || view.page?.projectContext !== false)) {
    throw Error('Codex 会话视图已变化');
  }
  return view;
}
ipcMain.handle('ai:chat', async (e, cfg, messages, tools, context) => {
  const requestedPage=context?.page, foreignHostId=context?.foreignHostId;
  const antigravityQueueItemId = context?.antigravityQueueItemId;
  let nativeStart=null,dshAdmission=null,codexView=null;
  let antigravityScope = null, antigravityAdmission = null, queued = null;
  const send = (ch, d) => { try { if (!e.sender.isDestroyed()) e.sender.send(ch, d); } catch {} };
  let record;
  try {
    aiSender(e);
    if(cfg?.engine==='dsh'){
      if (foreignHostId) await dshForeignView(e,context,foreignHostId);
      const admission=JSON.stringify([e.sender.id,context?.rootId,context?.sessionId]);
      if(dshChatAdmissions.has(admission)||DSH.hasRun(context))throw Error('当前 DSH 任务仍在运行，请使用排队或插入而非新建运行');
      dshChatAdmissions.add(admission);dshAdmission=admission;
      if(cfg.dshInputMode!==undefined){
        if(!['queue','steer'].includes(cfg.dshInputMode))throw Error('原生输入模式无效');
        const slot=await ownedDshWatch(e,cfg.dshWatchId);
        if(slot.state.rootId!==context.rootId||slot.state.sessionId!==context.sessionId||slot.latest?.connected===false||!slot.latest?.running||typeof cfg.expectedRunId!=='string'||cfg.expectedRunId!==slot.latest.runId)throw Error('DSH 目标轮次已变化，未发送旧输入');
        nativeStart={page:await dshInputPage(e,context,requestedPage),hostId:slot.state.hostId};
      }
    }
    if (isCodexEngine(cfg?.engine)) codexView = await codexSessionView(e, context, cfg.engine);
    if (cfg?.engine === 'antigravity') {
      if (context?.antigravityQueueItemId) {
        const normRoot = value => String(value || '').replace(/\\/g, '/').toLowerCase();
        const key = JSON.stringify([e.sender.id, normRoot(context.rootId), context.sessionId, context.antigravityQueueItemId]);
        queued = antigravityQueueReady.get(key) || null;
        if (!queued) {
          // 前台继续待发或重连后的排队派发，若当前视图本身就是目标会话，允许直接用当前可信目标派发（底层 runQueued 仍做严格归属与 FIFO 校验）。
          const current = await antigravityBridge.currentTarget(e, cfg, context).catch(() => null);
          if (current && current.sessionId === context.sessionId && normRoot(current.rootId || current.workspaceRoot) === normRoot(context.rootId)) {
            queued = current;
          } else {
            throw Object.assign(Error('待发会话已变化，请刷新后再继续'), {code:'ANTIGRAVITY_QUEUE_STALE'});
          }
        }
      }
      antigravityScope = queued || await antigravityBridge.currentTarget(e, cfg, context);
      const admission = JSON.stringify([e.sender.id, antigravityScope.workspaceRoot, antigravityScope.projectId, antigravityScope.sessionId]);
      if (antigravityAdmissions.has(admission)) throw Object.assign(Error('当前会话仍在运行，请使用待发队列'), {code:'ANTIGRAVITY_BUSY'});
      antigravityAdmissions.add(admission);
      antigravityAdmission = admission;
    }
    await aiPermissionsBridge.initialize(e.sender);
    const owner = aiOwners.register(e.sender.id, context, cfg?.engine);
    const start = aiRuns.begin(owner, context); record = start.record; context = record.context;
    if (antigravityScope) {
      record.antigravityScope = { ...antigravityScope, ...context };
    } else {
      aiTools.bind(owner, context);
      if (start.previous && start.previous.context.requestId !== context.requestId) aiPermissionsBridge.cancel(owner);
      aiPermissionsBridge.newSession(owner, context);
    }
    if (start.previous) { AI.abortChat(start.previous.context.requestId);DSH.abort(start.previous.context.requestId);CODEX.abort(start.previous.context.requestId);if(typeof CODEX_CLI!=='undefined')CODEX_CLI.abort(start.previous.context.requestId); cancelAiSearch(start.previous.context.requestId); }
  } catch (error) { if(dshAdmission)dshChatAdmissions.delete(dshAdmission);
    if (antigravityAdmission) antigravityAdmissions.delete(antigravityAdmission);
    return { ...(cfg?.engine === 'antigravity' ? antigravityIpc.failure(error) : { error: error.message, errorCode: error.code }), context }; }
  let r;
  if(cfg?.engine==='dsh'){
    try{
      const page = foreignHostId ? (await dshForeignView(e,context,foreignHostId)).page
        : await dshInputPage(e,context,nativeStart?.page || requestedPage);
      aiRuns.assert(aiSender(e,context),context);
      record.nativePage = page;
      r=await DSH.chat(cfg,messages,foreignHostId ? [] : tools||[],{...context,page,...(foreignHostId ? {foreign:true,expectedHostId:foreignHostId} : nativeStart ? {expectedHostId:nativeStart.hostId} : {})},event=>{
        if(record.status!=='active')return;
        if(event.type==='text')send('ai:chunk',{delta:event.delta,messageId:event.messageId,context});else send('ai:dsh-event',{...event,context});
      },event=>{try{aiRuns.assert(aiSender(e,context),context);send('ai:dsh-event',{type:'tool',...event,context});}catch{DSH.toolResult(context,event.call.id,{ok:false,text:'请求已停止，未执行工具'});}});
    }catch(error){r={ok:false,status:'failed',complete:false,error:error.message,engine:'dsh',context};}
    finally{if(dshAdmission)dshChatAdmissions.delete(dshAdmission);}
  }else if(isCodexEngine(cfg?.engine)){
    const codexSvc = codexServiceOf(cfg.engine);
    try{
      const { page, foreignHostId: expectedThreadId, codexProjectId } = codexView;
      assertCodexRun(e,context);
      record.nativePage = page;
      // Codex 回包核验包含页面；aiRuns 的规范化身份不含页面，事件必须保留这份原生身份。
      context = { ...context, page, ...(expectedThreadId ? { expectedThreadId } : {}), ...(codexProjectId ? { codexProjectId } : {}) };
      r=await codexSvc.chat({...cfg,codexPermission:aiPermissionsBridge.codexPermission()},messages,expectedThreadId ? [] : tools||[],context,event=>{
        try{assertCodexRun(e,context);}catch{return;}
        if(event.type==='text')send('ai:chunk',{delta:event.delta,messageId:event.messageId,context});else send('ai:codex-event',{...event,context});
      },event=>{try{assertCodexRun(e,context);send('ai:codex-event',{type:'tool',...event,context});}catch{codexSvc.toolResult(context,event.call.id,{ok:false,text:'请求已停止，未执行工具'});}});
      if (cfg.engine === 'codex' && r?.ok && r.status === 'queued' && r.wakeDesktop && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(r.threadId)) {
        void openCodexDesktop('codex://threads/wake/' + r.threadId).catch(() => {});
      }
    }catch(error){r={ok:false,status:'failed',complete:false,error:error.message,engine:cfg.engine,context};}
  } else if (cfg?.engine === 'antigravity') {
    const scope = record.antigravityScope;
    context = { ...record.context, engine: 'antigravity', projectId: scope.projectId, page: scope.page };
    const emit = event => {
      if (record.status !== 'active') return;
      if (event.type === 'text') send('ai:chunk', { delta: event.delta, messageId: event.messageId, context });
      else send('ai:antigravity-event', { ...event, context });
    };
    try {
      if (antigravityQueueItemId) {
        const normRoot = String(scope.rootId || scope.workspaceRoot || '').replace(/\\/g, '/').toLowerCase();
        antigravityQueueReady.delete(JSON.stringify([e.sender.id, normRoot, scope.sessionId, antigravityQueueItemId]));
      }
      r = antigravityQueueItemId
        ? await ANTIGRAVITY.dispatchQueued(cfg, scope, antigravityQueueItemId, emit)
        : await ANTIGRAVITY.chat(cfg, messages, [], scope, emit);
      r = { ...r, engine: 'antigravity', context };
    } catch (error) {
      r = { ...antigravityIpc.failure(error), status: 'failed', complete: false, engine: 'antigravity', context };
    } finally {
      antigravityAdmissions.delete(antigravityAdmission);
    }
  } else r = await AI.chatStream(cfg, messages, delta => {
    if (record.status === 'active') send('ai:chunk', { delta, context });
  }, tools, context);
  if (record.status !== 'active') r = { ...r, ok: false, status: 'aborted', complete: false, aborted: true, cancelled: true, toolCalls: [] };
  send('ai:done', r);
  return r;
});
function assertCodexRun(event,context){
  const record=aiRuns.assert(aiSender(event,context),context);
  const engine=aiOwners.engine(event.sender.id,context);
  if(!isCodexEngine(engine))throw Error('不是当前 Codex 运行');
  return Object.assign(record,{codexEngine:engine,codexService:codexServiceOf(engine)});
}
ipcMain.handle('ai:codex-tool-result',(event,context,id,result)=>{try{return assertCodexRun(event,context).codexService.toolResult(context,id,result);}catch{return {ok:false};}});
ipcMain.handle('ai:codex-permission-result',(event,context,id,optionId)=>{try{return assertCodexRun(event,context).codexService.permissionResult(context,id,optionId);}catch{return {ok:false};}});
ipcMain.handle('ai:codex-question-result',(event,context,id,answers)=>{try{return assertCodexRun(event,context).codexService.questionResult(context,id,answers);}catch{return {ok:false};}});
ipcMain.handle('ai:codex-options',async(event,cfg,sessionId,tools,apply)=>{
  try{
    aiSender(event);if(typeof sessionId!=='string'||!sessionId||sessionId.length>200)throw Error('Codex 会话身份无效');
    if(!isCodexEngine(cfg?.engine))throw Error('Codex 会话视图已变化');
    const state = await codexSessionView(event, { sessionId }, cfg.engine);
    aiSender(event,{engine:cfg.engine,rootId:state.rootId,sessionId});
    const allowed=(tools||[]).filter(tool=>tool?.function?.name&&(!['list_files','read_file','search_files','write_file','replace_edit','run_command',...require('./renderer/ai-project-tools').projectOnly].includes(tool.function.name)||state.page.projectContext));
    return await codexServiceOf(cfg.engine).inspect(cfg, {...state, expectedThreadId: state.foreignHostId}, state.foreignHostId ? [] : allowed, apply===true);
  }catch(error){return {ok:false,error:error.message,errorCode:error.code};}
});
async function codexHistoryConfig(event, cfg) {
  aiSender(event);
  const engine = await event.sender.executeJavaScript('AiPanel.getConfig().engine');
  if (!isCodexEngine(engine) || cfg?.engine !== engine) throw Error('当前未连接 Codex');
  return codexServiceOf(engine);
}
ipcMain.handle('ai:codex-accounts', async (event, cfg) =>
  (await codexHistoryConfig(event, cfg)).listAccounts());
ipcMain.handle('ai:codex-import-accounts', async (event, cfg, source) => {
  await codexHistoryConfig(event, cfg);
  let json;
  if (source === 'clipboard') {
    json = clipboard.readText();
    if (json.length > 4 * 1024 * 1024) throw Error('请从文件导入较大的账号列表');
  }
  else if (source === 'file') {
    const pick = await dialog.showOpenDialog(mainWindow, { title: '导入账号', properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (pick.canceled || !pick.filePaths.length) return { cancelled: true };
    const file = pick.filePaths[0];
    json = await fs.promises.readFile(file, 'utf8');
  } else throw Error('导入方式无效');
  return { count: await codexAccountVault.importJson(json) };
});
ipcMain.handle('ai:codex-export-accounts', async (event, cfg) => {
  await codexHistoryConfig(event, cfg);
  const pick = await dialog.showSaveDialog(mainWindow, { title: '导出账号（含登录凭据）',
    defaultPath: 'codex-accounts.json', buttonLabel: '导出', filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (pick.canceled || !pick.filePath) return { cancelled: true };
  return (await codexHistoryConfig(event, cfg)).exportAccounts(pick.filePath);
});
ipcMain.handle('ai:codex-switch-account', async (event, cfg, key) => {
  const service = await codexHistoryConfig(event, cfg);
  if (key !== null && typeof key !== 'string') throw Error('请选择账号');
  return service.chooseAccount(cfg, key);
});
ipcMain.handle('ai:codex-cancel-account-login', async (event, cfg) =>
  (await codexHistoryConfig(event, cfg)).cancelAccountLogin());
ipcMain.handle('ai:codex-skills', async (event, cfg, target) => {
  try {
    aiSender(event);
    if (!isCodexEngine(cfg?.engine)) throw Error('当前未连接 Codex');
    const view = await codexSessionView(event, target, cfg.engine);
    aiSender(event, view);
    return { ok: true, skills: await codexServiceOf(cfg.engine).listSkills(cfg, view) };
  } catch (error) {
    return { ok: false, error: error.code === -32601 ? '当前 Codex 版本不支持技能列表' : '无法读取 Codex 技能' };
  }
});
ipcMain.handle('ai:codex-goal', async (event, cfg, target, action) => {
  try {
    aiSender(event);
    if (!isCodexEngine(cfg?.engine) || typeof target?.sessionId !== 'string' || !target.sessionId || target.sessionId.length > 200) {
      throw Error('Codex 会话视图已变化');
    }
    const state = await codexSessionView(event, target, cfg.engine);
    aiSender(event, state);
    const svc = codexServiceOf(cfg.engine);
    const result = await svc.changeGoal(cfg, { ...state, expectedThreadId: state.foreignHostId }, action);
    if (cfg.engine === 'codex' && result.wakeDesktop) {
      await svc.openInDesktop(cfg, result.threadId, openCodexDesktopThread).catch(() => { result.wakeFailed = true; });
    }
    return { ok: true, ...result };
  } catch (error) {
    const message = error.code === -32601 ? '本机 Codex 版本暂不支持此操作'
      : error.rpcResponseReceived ? 'Codex 拒绝了此操作' : error.message;
    return { ok: false, error: message };
  }
});
ipcMain.handle('ai:codex-input', async (event, cfg, target, action) => {
  try {
    aiSender(event);
    if (!isCodexEngine(cfg?.engine) || !target?.sessionId) {
      throw Error('Codex 会话视图已变化');
    }
    const state = await codexSessionView(event, target, cfg.engine);
    aiSender(event, state);
    if (target.run) {
      if (target.run.sessionId !== state.sessionId || target.run.rootId !== state.rootId) throw Error('Codex 当前轮次已切换');
      const record = assertCodexRun(event, target.run);
      const run = { ...target.run, page: record.nativePage };
      target = { ...target, run };
    }
    const svc = codexServiceOf(cfg.engine);
    const result = await svc.changeInput(cfg, state, target, action);
    if (cfg.engine === 'codex' && action?.kind === 'openDesktop' && result.desktopThreadId) {
      await svc.openInDesktop(cfg, result.desktopThreadId, openCodexDesktopThread);
    }
    return result;
  } catch (error) {
    const message = error.code === -32601 ? '本机 Codex 版本暂不支持此操作'
      : error.rpcResponseReceived ? 'Codex 拒绝了此操作' : error.message;
    return { ok: false, error: message };
  }
});
ipcMain.handle('ai:codex-sessions',async (event, cfg) => {
  try {
    const svc = await codexHistoryConfig(event, cfg);
    const rootDir = await event.sender.executeJavaScript('App.root || ""');
    return { ok: true, workspaceRoot: rootDir, ...await svc.listHistory(cfg, rootDir) };
  } catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle('ai:codex-rename-project', async (event, cfg, projectId, title) => {
  try {
    const svc = await codexHistoryConfig(event, cfg);
    return { ok: true, ...await svc.renameProject(cfg, projectId, title) };
  } catch (error) {
    return { ok: false, error: error.code === -32601 ? '当前 Codex 版本暂不支持项目重命名' : error.message };
  }
});
ipcMain.handle('ai:codex-desktop-project', async (event, cfg, projectId) => {
  try {
    const svc = await codexHistoryConfig(event, cfg);
    const root = await svc.getHistoryProjectRoot(cfg, projectId);
    await openCodexDesktopProject(root);
    return { ok: true };
  } catch (error) { return { ok: false, error: error.message }; }
});
function openCodexDesktopProject(rootDir) {
  const url = new URL('codex://new');
  url.searchParams.set('path', rootDir);
  return openCodexDesktop(url.href);
}
async function openCodexDesktop(url) {
  if (manualCodexLifecycle() && (await sharedCodexHost.open(url)).opened) return;
  await shell.openExternal(url);
}
const openCodexDesktopThread = threadId => openCodexDesktop('codex://threads/' + threadId);
ipcMain.handle('ai:codex-desktop-thread', async (event, cfg, threadId) => {
  try {
    const svc = await codexHistoryConfig(event, cfg);
    await svc.openInDesktop(cfg, threadId, openCodexDesktopThread);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.rpcResponseReceived ? 'Codex 未确认会话交接' : error.message };
  }
});
ipcMain.handle('ai:codex-history',async (event, cfg, threadId, archived) => {
  try {
    const svc = await codexHistoryConfig(event, cfg);
    return { ok: true, ...await svc.openHistory(cfg, threadId, archived === true) };
  } catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle('ai:codex-rename', async (event, cfg, threadId, title, archived) => {
  try {
    const svc = await codexHistoryConfig(event, cfg);
    return { ok: true, ...await svc.renameHistory(cfg, threadId, title, archived === true) };
  } catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle('ai:codex-archive',async (event, cfg, threadId, archived) => {
  try {
    const svc = await codexHistoryConfig(event, cfg);
    await svc.setHistoryArchived(cfg, threadId, archived);
    return { ok: true };
  } catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle('ai:codex-fork',async (event, cfg, threadId) => {
  try {
    const svc = await codexHistoryConfig(event, cfg);
    return { ok: true, ...await svc.forkHistory(cfg, threadId) };
  } catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle('ai:codex-status',async(event,launcher)=>{
  try{aiSender(event);return await CODEX.status(launcher);}catch(error){return {ok:false,error:error.message};}
});
ipcMain.handle('ai:codex-lifecycle', async (event, action) => {
  try {
    aiSender(event);
    if (['cli-status', 'start-cli', 'stop-cli'].includes(action)) {
      if (!cliCodexLifecycle()) return { ok: true, supported: false };
      switch (action) {
        case 'cli-status': break;
        case 'start-cli': await cliCodexHost.start(); break;
        case 'stop-cli': await CODEX_CLI.stopSharedBackend(() => cliCodexHost.stop()); break;
      }
      const st = await cliCodexHost.status();
      return { ok: true, supported: true, cliRunning: st.backendRunning };
    }
    if (!manualCodexLifecycle()) return { ok: true, supported: false };
    switch (action) {
      case 'status': break;
      case 'start-backend': await sharedCodexHost.start(); break;
      case 'stop-backend': await CODEX.stopSharedBackend(() => sharedCodexHost.stop()); break;
      case 'start-desktop': await sharedCodexHost.open(); break;
      case 'stop-desktop': await sharedCodexHost.closeDesktop(); break;
      default: throw Error('不支持的 Codex 进程操作');
    }
    return { ok: true, supported: true, ...await sharedCodexHost.status() };
  } catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle('ai:dsh-tool-result',(event,context,id,result)=>{try{aiRuns.assert(aiSender(event,context),context);return DSH.toolResult(context,id,result);}catch{return {ok:false};}});
ipcMain.handle('ai:dsh-permission-result',(event,context,id,optionId)=>{try{aiRuns.assert(aiSender(event,context),context);return DSH.permissionResult(context,id,optionId);}catch{return {ok:false};}});
ipcMain.handle('ai:dsh-question-result',(event,context,id,answers)=>{try{aiRuns.assert(aiSender(event,context),context);return DSH.questionResult(context,id,answers);}catch{return {ok:false};}});
ipcMain.handle('ai:dsh-options',async(event,cfg,sessionId,tools,apply,foreignHostId)=>{
  try{
    aiSender(event);if(typeof sessionId!=='string'||!sessionId||sessionId.length>200)throw Error('Harness 会话身份无效');
    if (foreignHostId) {
      const view = await dshForeignView(event,{sessionId},foreignHostId);
      return await DSH.inspect(cfg,{...view,foreign:true,expectedHostId:foreignHostId},[],apply===true);
    }
    const { engine, rootId, page, sessionId: selected }=await event.sender.executeJavaScript('AiPanel.dshView()');
    if(engine!=='dsh'||selected!==sessionId)throw Error('Harness 会话身份已变化');
    const state={rootId,page};
    const allowed=(tools||[]).filter(tool=>tool?.function?.name&&(!['list_files','read_file','search_files','write_file','replace_edit','run_command',...require('./renderer/ai-project-tools').projectOnly].includes(tool.function.name)||state.page.projectContext));
    return await DSH.inspect(cfg,{sessionId,...state},allowed,apply===true);
  }catch(error){return {ok:false,error:error.message};}
});
ipcMain.handle('ai:dsh-status',async(event,launcher)=>{
  try{aiSender(event);const runtime=await require('./src/main/dsh/dsh-runtime').resolveRuntime(launcher||undefined);return {ok:true,launcher:runtime.launcher};}catch(error){return {ok:false,error:error.message};}
});
// 宿主会话目录：MyIDE 的「历史会话」以它为准（用户要求与 DSH 双向一致）。
// 只读 + 改名两个入口；不改 MyIDE 自己的 localStorage 记录，避免两份数据打架。
ipcMain.handle('ai:dsh-sessions',async(event,cfg)=>{
  try {
    aiSender(event);
    const [items, registry] = await Promise.all([DSH.listSessions(cfg), DSH.workspaceRegistry()]);
    return {ok:true, items, ...registry};
  } catch (error) { return {ok:false, error:error.message}; }
});
ipcMain.handle('ai:dsh-workspace',async(event,cfg,operation,target)=>{
  try{aiSender(event);return {ok:true,...await DSH.manageWorkspace(cfg,operation,target)};}catch(error){return {ok:false,error:error.message};}
});
ipcMain.handle('ai:dsh-rename',async(event,cfg,sessionId,title)=>{
  try{aiSender(event);return {ok:true,...await DSH.rename(cfg,sessionId,title)};}catch(error){return {ok:false,error:error.message};}
});
// 历史正文：历史列表里的会话能点开、能把 DSH 那边已经发生的对话读回来。
// 之前点一条只在 DSH 里存在的会话，界面只改了 curSessionId，正文永远空着。
ipcMain.handle('ai:dsh-history',async(event,cfg,sessionId)=>{
  try{aiSender(event);return {ok:true,...await DSH.history(cfg,sessionId)};}catch(error){return {ok:false,error:error.message};}
});
ipcMain.handle('ai:dsh-bind',async(event,cfg,state,sessionId)=>{
  try {
    aiSender(event,state);
    if (state?.foreignHostId) {
      const view = await dshForeignView(event,state,sessionId,'loading');
      return {ok:true,...await DSH.bindSession(cfg,{...view,foreign:true},sessionId)};
    }
    return {ok:true,...await DSH.bindSession(cfg,{sessionId,...state},sessionId)};
  } catch(error) { return {ok:false,error:error.message}; }
});
// 外部 DSH 轮次没有本地 aiRuns 身份：独立观察通道只展示宿主状态，不能冒充一次 chat。
const dshWatches=new Map();
const dshWatchKey=(sender,id)=>JSON.stringify([sender.id,id]);
const dshWatchPage=sender=>sender.executeJavaScript('AiPanel.dshView()');
async function ownedDshWatch(event,id){
  aiSender(event);const slot=dshWatches.get(dshWatchKey(event.sender,id));
  if(!slot||slot.controller.signal.aborted||!slot.handle)throw Error('DSH 实时订阅已过期');
  const page=await dshWatchPage(event.sender);
  if(page.engine!=='dsh'||page.rootId!==slot.state.rootId||page.scope!==slot.state.scope||page.sessionId!==slot.state.sessionId)throw Error('会话视图已变化，请重新选择后操作');
  return slot;
}
ipcMain.handle('ai:dsh-watch',async(event,cfg,state)=>{
  let slot,key;
  try{
    aiSender(event);
    if(!state||['watchId','hostId','sessionId'].some(k=>typeof state[k]!=='string'||!state[k]||state[k].length>200)||typeof state.rootId!=='string'||!['project','reader'].includes(state.scope))throw Error('DSH 实时订阅身份无效');
    const page=await dshWatchPage(event.sender);
    if(page.engine!=='dsh'||page.rootId!==state.rootId||page.scope!==state.scope||page.sessionId!==state.sessionId || page.foreignHostId && (page.access!=='ready'||page.foreignHostId!==state.hostId))throw Error('会话视图已变化，未建立旧订阅');
    key=dshWatchKey(event.sender,state.watchId);
    if(dshWatches.has(key))throw Error('DSH 实时订阅身份重复');
    slot={state:{watchId:state.watchId,sessionId:state.sessionId,hostId:state.hostId,rootId:state.rootId,scope:state.scope},controller:new AbortController(),handle:null};dshWatches.set(key,slot);
    const close=()=>{slot.controller.abort();slot.handle?.close();dshWatches.delete(key);event.sender.removeListener('destroyed',close);};slot.close=close;
    event.sender.once('destroyed',close);
    slot.enrich=value=>{slot.latest={...slot.latest,...value};return {...value,...slot.state};};
    slot.handle=await DSH.watch(cfg,state,value=>{if(!slot.controller.signal.aborted&&!event.sender.isDestroyed())event.sender.send('ai:dsh-watch',slot.enrich(value));},slot.controller.signal);
    if(slot.controller.signal.aborted){slot.handle.close();throw Error('DSH 实时订阅已解除');}
    return {ok:true,watchId:state.watchId};
  }catch(error){slot?.close?.();return {ok:false,error:error.message};}
});
ipcMain.handle('ai:dsh-unwatch',(event,id)=>{try{aiSender(event);dshWatches.get(dshWatchKey(event.sender,id))?.close();return {ok:true};}catch(error){return {ok:false,error:error.message};}});
ipcMain.handle('ai:dsh-sync',async(event,id)=>{try{const slot=await ownedDshWatch(event,id);return {ok:true,state:slot.enrich(await slot.handle.sync())};}catch(error){return {ok:false,error:error.message};}});
ipcMain.handle('ai:dsh-host-control',async(event,id,action)=>{try{const slot=await ownedDshWatch(event,id);if(!action||Object.keys(action).some(k=>!['operation','runId','id','answers','optionId'].includes(k)))throw Error('会话操作参数无效');return {ok:true,...await slot.handle.control(action)};}catch(error){return {ok:false,error:error.message};}});
async function ownedDshInput(event,cfg,target){
  aiSender(event);
  if(cfg?.engine!=='dsh'||!target||!['run','watch'].includes(target.kind))throw Error('原生输入目标无效');
  if(target.kind==='watch'){
    const slot=await ownedDshWatch(event,target.watchId);
    if(slot.latest?.connected===false)throw Error('DSH 实时订阅未连接');
    if(target.runId!==undefined&&target.runId!==slot.latest?.runId)throw Error('DSH 目标轮次已变化');
    return {slot};
  }
  const context=target.context;
  aiRuns.assert(aiSender(event,context),context);
  const page=await dshInputPage(event,context,target.page);
  const record=aiRuns.assert(aiSender(event,context),context);
  if (!record.nativePage || record.nativePage.id !== page.id) throw Error('原生输入运行或页面归属已变化');
  return {context:{...context,page:record.nativePage},
    inputPage:{...page,projectContext:page.projectContext && record.nativePage.projectContext}};
}
ipcMain.handle('ai:dsh-input',async(event,cfg,target,input)=>{
  try{
    const owned=await ownedDshInput(event,cfg,target);
    if(!owned.context)throw Error('外部运行的新输入须建立独立 KiraKira 运行');
    if(!input||Object.keys(input).some(key=>!['requestId','mode','messages'].includes(key)))throw Error('原生输入参数无效');
    return {ok:true,accepted:true,...await DSH.submitInput(owned.context,input.requestId,input.mode,input.messages,owned.inputPage)};
  }catch(error){return {ok:false,error:error.message,errorCode:error.code};}
});
ipcMain.handle('ai:dsh-queue',async(event,cfg,target)=>{
  try{const owned=await ownedDshInput(event,cfg,target);return {ok:true,queue:owned.context?await DSH.inputQueue(owned.context):await owned.slot.handle.inputQueue()};}
  catch(error){return {ok:false,error:error.message,errorCode:error.code};}
});
ipcMain.handle('ai:dsh-queue-update',async(event,cfg,target,action)=>{
  try{const owned=await ownedDshInput(event,cfg,target);return {ok:true,accepted:true,...await (owned.context?DSH.updateQueue(owned.context,action):owned.slot.handle.updateQueue(action))};}
  catch(error){return {ok:false,error:error.message,errorCode:error.code};}
});
ipcMain.handle('ai:dsh-permission-presets',async(event,target,preset)=>{
  try{
    if(preset!==undefined&&(typeof preset!=='string'||!/^[\w-]{1,80}$/.test(preset)))throw Error('DSH 权限档位无效');
    const owned=await ownedDshInput(event,{engine:'dsh'},target);
    const state=await (owned.context?DSH.permissionPresets(owned.context,preset):owned.slot.handle.permissionPresets(preset));
    return {ok:true,...state};
  }catch(error){return {ok:false,error:error.message};}
});
ipcMain.handle('ai:abort', async (e, context) => {
  try {
    aiSender(e);
    if (aiOwners.engine(e.sender.id, context) === 'antigravity') {
      const { owner, scope } = assertAntigravityRun(e, context);
      aiPermissionsBridge.cancel(owner);
      const sent = await ANTIGRAVITY.abort(scope.requestId);
      return { ok: !!sent, stopping: !!sent };
    }
    const result = aiRuns.finish(aiSender(e,context), context, 'cancelled'); if (result.ok) { aiPermissionsBridge.cancel(aiSender(e,context)); AI.abortChat(context.requestId);DSH.abort(context.requestId);CODEX.abort(context.requestId);if(typeof CODEX_CLI!=='undefined')CODEX_CLI.abort(context.requestId); cancelAiSearch(context.requestId); } return result; }
  catch (error) { return { error: error.message, errorCode: error.code }; }
});
ipcMain.handle('ai:finish', (e, context) => {
  try { const result=aiRuns.finish(aiSender(e,context),context);if(result.ok){aiPermissionsBridge.authority.revoke(aiSender(e,context));cancelAiSearch(context.requestId);}return result; }
  catch (error) { return { error: error.message, errorCode: error.code }; }
});
ipcMain.handle('ai:validateTool', (e, context, call) => {
  try { return { ok: true, call: aiTools.prepare(aiSender(e,context), context, call).call }; }
  catch (error) { return { ok: false, error: error.message, errorCode: error.code }; }
});
ipcMain.handle('ai:readFile', async(e, context, call) => {
  try {
    const normalized=AiToolContract.validate(call);
    if(!['read_file','write_file','replace_edit'].includes(normalized.name))throw Object.assign(Error('不是文件读取调用'),{code:'INVALID_TOOL_ARGS'});
    return await aiTools.read(aiSender(e,context),context,normalized);
  }catch(error){return {error:error.message,errorCode:error.code};}
});
ipcMain.handle('ai:readDir', async(e,context,call)=>{
  try{
    if(AiToolContract.validate(call).name!=='list_files')throw Object.assign(Error('不是目录读取调用'),{code:'INVALID_TOOL_ARGS'});
    return await aiTools.once(aiSender(e,context),context,call,'list',async({proof,verify})=>{
      const entries=[],directory=await fs.promises.opendir(proof.real,{bufferSize:32});
      for await(const entry of directory){if(entries.length>=10000)throw Object.assign(Error('目录超过10000项预算'),{code:'AI_DIRECTORY_LIMIT'});entries.push(entry);if(entries.length%64===0)verify();}verify();
      return {files:entries.filter(e=>!['.git','node_modules'].includes(e.name)&&(!e.name.startsWith('.')||/^\.env($|\.)/.test(e.name))).map(e=>({name:e.name,type:e.isDirectory()?'dir':'file',isLink:e.isSymbolicLink()}))};
    });
  }catch(error){return {error:error.message,errorCode:error.code};}
});
ipcMain.handle('ai:search',async(e,context,call)=>{
  try{
    const normalized=AiToolContract.validate(call);if(normalized.name!=='search_files')throw Object.assign(Error('不是搜索调用'),{code:'INVALID_TOOL_ARGS'});
    return await aiTools.once(aiSender(e,context),context,normalized,'search',async({proof,verify})=>{
      const id='ai-search-'+require('crypto').randomUUID();aiSearchJobs.set(id,{owner:e.sender.id,context});
      let result;try{result=await searchService.start(e.sender.id,{requestId:id,root:proof.real,projectGeneration:context.generation,query:normalized.args.query.trim()},null,false);}finally{aiSearchJobs.delete(id);}
      verify();
      for(const hit of result.results){if(!aiTools.inside(proof.real,hit.version?.target||''))throw Object.assign(Error('搜索结果实际路径越界'),{code:'OUTSIDE_AI_ROOT'});}
      return result;
    });
  }catch(error){return {error:error.message,errorCode:error.code,results:[]};}
});
        // AI Agent 工具：run_command（项目目录内执行，15s 超时，输出截断回喂模型）
        ipcMain.handle('ai:run', async (e, cmd, cwd, context, call) => {
          try { aiRuns.assert(aiSender(e,context), context, cwd); AiToolContract.assertCommand(cmd, cwd, context, call); }
          catch (error) { return { ok: false, text: error.message, errorCode: error.code }; }
          const { exec } = require('child_process');
          try { const result=await aiTools.once(aiSender(e,context),context,call,'run',({proof})=>new Promise((resolve) => {
            aiPermissionsBridge.authority.assert(aiSender(e,context),context,call,{target:proof.real,command:cmd});
            exec(cmd, {
              cwd: proof.real,
              timeout: 15000,
              maxBuffer: 512 * 1024,
              windowsHide: true,
              env: process.env,
            }, (err, stdout, stderr) => {
              if (err && err.killed) return resolve({ ok: false, text: '命令超时（15 秒）被终止' });
              const out = String(stdout || '').slice(0, 8000) + (stderr ? '\n[stderr]\n' + String(stderr).slice(0, 4000) : '');
              resolve({ ok: !err, text: (err ? '退出码 ' + (err.code || 1) + '\n' : '') + (out || '（无输出）') });
            });
          }));
          return result.error?{...result,ok:false,text:result.error}:result;
          } catch(error) { return {ok:false,text:error.message,errorCode:error.code}; }
        });

// ── 标准内置 AI Agent 运行时（StandardAgentRuntime） ──────────────────────
const standardAiBaseDir = UI_CHECK ? app.getPath('userData') : path.join(os.homedir(), '.myide');
const standardFetcher = (u, opts) => net.fetch(u, opts);
const standardCheckpointStore = require('./src/main/ai/ai-checkpoint').createCheckpointStore({
  baseDir: path.join(standardAiBaseDir, 'ai-checkpoints'),
});
const standardMcpManager = require('./src/main/ai/ai-mcp-client').createMcpManager({
  configPath: path.join(standardAiBaseDir, 'ai-mcp.json'),
  fetcher: standardFetcher,
});
const standardSkillsMemory = require('./src/main/ai/ai-skills-memory');
const standardMemoryStore = standardSkillsMemory.createMemoryStore({
  baseDir: path.join(standardAiBaseDir, 'ai-memory'),
});
const standardShellJobs = require('./src/main/ai/ai-shell-jobs').createShellJobManager();
const standardWebTools = require('./src/main/ai/ai-web-tools');
const standardToolPending = new Map();

function dispatchStandardRendererTool({ sessionId, runId, turnId, callId, name, args, projectRoot, signal }) {
  if (!isMainWinAlive()) {
    return Promise.resolve({ ok: false, text: '主窗口不可用，无法执行工作台扩展工具' });
  }
  if (signal?.aborted) {
    return Promise.resolve({ ok: false, text: '操作已中止' });
  }
  const invokeId = 'stdtool_' + require('crypto').randomUUID().replace(/-/g, '').slice(0, 12);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      standardToolPending.delete(invokeId);
      clearTimeout(timer);
      if (signal) {
        try { signal.removeEventListener('abort', onAbort); } catch {}
      }
      resolve(value);
    };
    const onAbort = () => finish({ ok: false, text: '工作台工具调用已中止' });
    const timer = setTimeout(() => finish({ ok: false, text: `工作台工具 ${name} 响应超时（60秒）` }), 60000);
    if (typeof timer.unref === 'function') timer.unref();
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    standardToolPending.set(invokeId, { finish });
    try {
      mainWindow.webContents.send('ai:standard:invokeTool', {
        invokeId,
        sessionId,
        runId,
        turnId,
        callId,
        name,
        args,
        projectRoot,
      });
    } catch (err) {
      finish({ ok: false, text: `转发工作台工具 ${name} 失败: ${err.message}` });
    }
  });
}

const standardAgentRuntime = require('./src/main/ai/standard-agent-runtime').createStandardAgentRuntime({
  aiService: AI,
  searchService,
  checkpointStore: standardCheckpointStore,
  mcpManager: standardMcpManager,
  memoryStore: standardMemoryStore,
  shellJobs: standardShellJobs,
  webTools: standardWebTools,
  skillsModule: standardSkillsMemory,
  fetcher: standardFetcher,
  emitEvent: (ev) => {
    if (isMainWinAlive()) {
      try { mainWindow.webContents.send('ai:standard:event', ev); } catch {}
    }
  },
  dispatchRendererTool: dispatchStandardRendererTool,
  readAuthorityPolicy: (projectRoot) => aiPermissionsBridge.view(projectRoot || ''),
});

function disposeStandardRuntime() {
  for (const entry of Array.from(standardToolPending.values())) {
    try { entry.finish({ ok: false, text: '应用正在退出，工作台工具调用已终止' }); } catch {}
  }
  standardToolPending.clear();
  return standardAgentRuntime.disposeAll();
}
app.on('before-quit', () => {
  void disposeStandardRuntime().catch(() => {});
});

const standardIpc = (channel, handler) => {
  ipcMain.handle(channel, async (e, ...args) => {
    try {
      aiSender(e);
      return await handler(...args);
    } catch (error) {
      return { ok: false, error: error?.message || String(error), errorCode: error?.code };
    }
  });
};

// 运行时控制
ipcMain.handle('ai:standard:run', async (e, params) => {
  try {
    aiSender(e);
    try { await aiPermissionsBridge.initialize(e.sender); } catch {}
    return await standardAgentRuntime.startRun(params);
  } catch (error) {
    return { ok: false, error: error?.message || String(error), errorCode: error?.code };
  }
});
standardIpc('ai:standard:continue', (sessionId, extraRounds) => standardAgentRuntime.continueRun(sessionId, extraRounds));
standardIpc('ai:standard:abort', (sessionId) => standardAgentRuntime.abortRun(sessionId));
standardIpc('ai:standard:steer', (sessionId, input) => standardAgentRuntime.steerRun(sessionId, input));
standardIpc('ai:standard:queue', (sessionId, input) => standardAgentRuntime.enqueueMessage(sessionId, input));
standardIpc('ai:standard:dequeue', (sessionId, itemId) => standardAgentRuntime.removeQueuedMessage(sessionId, itemId));
standardIpc('ai:standard:answer', (sessionId, questionId, answer) => standardAgentRuntime.answerQuestion(sessionId, questionId, answer));
standardIpc('ai:standard:approve', (sessionId, approvalId, decision) => standardAgentRuntime.resolveApproval(sessionId, approvalId, decision));
standardIpc('ai:standard:compact', (sessionId, opts) => standardAgentRuntime.compactSession(sessionId, opts));
standardIpc('ai:standard:runs', () => ({ ok: true, runs: standardAgentRuntime.listRuns() }));
standardIpc('ai:standard:state', (sessionId) => ({ ok: true, state: standardAgentRuntime.getRunState(sessionId) }));
standardIpc('ai:standard:toolResult', (invokeId, result) => {
  const entry = standardToolPending.get(String(invokeId || ''));
  if (!entry) return { ok: false, error: '未找到对应的工作台工具调用或已超时' };
  entry.finish(result);
  return { ok: true };
});

// 模型 & 能力查询
standardIpc('ai:standard:models', (cfg) => AI.fetchModels(cfg));
standardIpc('ai:standard:modelMeta', (cfgOrModel, customWindow) => {
  const isObj = cfgOrModel && typeof cfgOrModel === 'object';
  const cfg = isObj ? cfgOrModel : { model: String(cfgOrModel || '') };
  const model = String(cfg.model || '').trim();
  const protocol = AI.resolveProtocol(cfg);
  const custom = isObj ? (cfg.customWindow ?? cfg.customContextWindow ?? cfg.contextWindow ?? customWindow) : customWindow;
  return {
    ok: true,
    model,
    protocol,
    contextWindow: AI.getModelContextWindow(model, custom),
    supportsReasoning: AI.supportsReasoning(model, protocol),
  };
});

// 磁盘快照 & 安全回滚
standardIpc('ai:standard:checkpoints', (params) => ({
  ok: true,
  checkpoints: standardCheckpointStore.listCheckpoints(params || {}),
}));
standardIpc('ai:standard:rollbackFile', (params) => standardCheckpointStore.rollbackFile(params || {}));
standardIpc('ai:standard:rollbackTurn', (params) => standardCheckpointStore.rollbackTurn(params || {}));

// MCP 管理
standardIpc('ai:standard:mcp:getConfig', (projectRoot) => ({ ok: true, config: standardMcpManager.getConfig(projectRoot) }));
standardIpc('ai:standard:mcp:saveConfig', (cfg, projectRoot) => ({ ok: true, config: standardMcpManager.saveConfig(cfg, projectRoot) }));
standardIpc('ai:standard:mcp:toggleExternal', (id, enabled, projectRoot) => ({
  ...standardMcpManager.setExternalEnabled(id, enabled),
  config: standardMcpManager.getConfig(projectRoot),
  servers: standardMcpManager.getStatus(projectRoot),
}));
standardIpc('ai:standard:mcp:connect', async (id, projectRoot) => (
  id ? standardMcpManager.connectServer(id, projectRoot) : { ok: true, results: await standardMcpManager.connectEnabledServers(projectRoot) }
));
standardIpc('ai:standard:mcp:disconnect', (id) => standardMcpManager.disconnectServer(id));
standardIpc('ai:standard:mcp:status', (projectRoot) => ({ ok: true, servers: standardMcpManager.getStatus(projectRoot) }));
standardIpc('ai:standard:mcp:tools', () => ({ ok: true, tools: standardMcpManager.listAllTools() }));

// Skills / 项目规则 / 本地长期记忆
standardIpc('ai:standard:skills:list', (projectRoot) => ({
  ok: true,
  skills: standardSkillsMemory.discoverSkills({ projectRoot: projectRoot || undefined }),
  rules: standardSkillsMemory.loadProjectRules(projectRoot || ''),
}));
standardIpc('ai:standard:memory:list', (projectRoot) => ({ ok: true, items: standardMemoryStore.list(projectRoot) }));
standardIpc('ai:standard:memory:add', (projectRoot, item) => standardMemoryStore.add(projectRoot, item));
standardIpc('ai:standard:memory:update', (projectRoot, id, patch) => standardMemoryStore.update(projectRoot, id, patch));
standardIpc('ai:standard:memory:remove', (projectRoot, id) => standardMemoryStore.remove(projectRoot, id));
standardIpc('ai:standard:memory:search', (projectRoot, query) => ({ ok: true, items: standardMemoryStore.search(projectRoot, query) }));

ipcMain.handle('fs:mkdir', (_e, p) => {
  try {
    PathJobs.assertWritable(p);
    fs.mkdirSync(p, { recursive: true });
    return { ok: true };
  } catch (e) { return { error: String(e.message || e), errorCode:e.code||'MKDIR_FAILED' }; }
});

function writeTextFile(p, content, format, condition, beforePublish, writer = FileWrite.atomicWrite) {
  try {
    PathJobs.assertWritable(p);
    if (!format || typeof format === 'string') {
      const selected = format && String(format).toLowerCase().replace(/[-_]/g, '');
      let original;
      try { original = TextFormat.decodeText(fs.readFileSync(p)); }
      catch (e) { if (e.code !== 'ENOENT') throw e; }
      if (original && original.textFormat && (!selected || selected === original.encoding)) format = original.textFormat;
      else if (!selected && original && original.binary) throw Object.assign(Error('二进制文件不能用无格式文本覆盖'), { code: 'INVALID_FORMAT' });
      else format = selected || { encoding: 'utf8', bom: false };
    }
    const bytes = TextFormat.encodeText(content, format);
    const saved = TextFormat.decodeText(bytes, typeof format === 'string' ? format : format.encoding);
    // 缺条件的旧插件只准排他创建；已有目标必须带原读取版本，不能绕过编辑器保护。
    const guard = condition && (condition.expectedVersion || condition.expectedAbsent)
      ? { ...condition, requireVersion: true } : { expectedAbsent: true };
    guard.beforePublish = beforePublish;
    const result = writer(p, bytes, guard);
    return { ...result, textFormat: saved.textFormat };
  } catch (e) { return { error: String(e.message || e), errorCode: e.code || 'WRITE_FAILED', recoveryPath: e.recoveryPath, pendingPath: e.pendingPath, cleanupError: e.cleanupError, committed: e.committed }; }
}
ipcMain.handle('fs:writeFile', async (_e, ...args) => {
  // 远程虚拟路径走 SFTP 写回；返回 null 表示不是远程文件，走原来的本地写。
  // 注意：writeTextFile 是同步的，而远程 IO 是异步的，所以拦截放在这一层，
  // 不去改 writeTextFile 的签名（它的调用点还有插件与 AI 两条路径）。
  const [p, content, format, condition] = args;
  const remote = await remoteFs.writeFile(p, content, format, condition, TextFormat.encodeText);
  if (remote) return remote;
  return writeTextFile(...args);
});
ipcMain.handle('ai:writeFile', async(e, context, p, content, format, condition, call) => {
  try {
    aiRuns.assert(aiSender(e,context),context,p);
    const normalized = AiToolContract.validate(call);
    let original;
    if (normalized.name === 'replace_edit') {
      const snapshot = await aiTools.read(aiSender(e,context),context,normalized);
      if (snapshot.tooLarge) throw Object.assign(Error('替换目标超过8MiB文本预算'), { code: 'TOOL_TARGET_TOO_LARGE' });
      if (snapshot.error || !FileWrite.sameVersion(snapshot.version, condition?.expectedVersion))
        throw Object.assign(Error('原文件已变化，未替换'), { code: 'STALE_DOCUMENT' });
      if (snapshot.binary) throw Object.assign(Error('原文件不是可靠文本'), { code: 'INVALID_TOOL_ARGS' });
      original = snapshot.content;
    }
    AiToolContract.assertWrite(context.rootId, p, content, normalized, original);
    return await aiTools.once(aiSender(e,context),context,normalized,'write',({proof,verify})=>{
      const assertApproval=()=>{verify();aiPermissionsBridge.authority.assert(aiSender(e,context),context,normalized,{target:proof.real,content,expectedVersion:condition?.expectedVersion});};
      assertApproval();aiPermissionsBridge.protect(proof.real);
      return {...writeTextFile(proof.real,content,format,condition,assertApproval,aiTools.writer(aiSender(e,context),context,proof)),context};
    });
  }
  catch (error) { return { error: error.message, errorCode: error.code, context }; }
});

const pathResult = async (fn) => { try { return await fn(); } catch(e) { return { error: String(e.message || e), errorCode: e.code || 'MOVE_FAILED', committed:e.committed, pendingPath:e.pendingPath, cleanupError:e.cleanupError }; } };
ipcMain.handle('fs:createItem', (_e, project, parent, name, type) => pathResult(() => {
  require('./src/main/files/path-create').validateName(name);
  const target=path.join(parent,name);
  return PathJobs.withMove(target,target,()=>PathJobs.run('create',[project,parent,name,type]));
}));
ipcMain.handle('fs:undoCreate', (_e, project, p, after) => pathResult(() => PathJobs.withMove(p,p,()=>PathJobs.run('undoCreate',[project,p,after]))));
ipcMain.handle('fs:pathSnapshot', (_e, p) => pathResult(async () => ({ snapshot: await PathJobs.run('snapshot',[p]) })));
// 不通过终端拼接命令，也不以“受信进程能读到明文”冒充绿盾解密成功。
ipcMain.handle('fs:shield-decrypt',async(event,project,target)=>{
  try{
    if(event.sender!==mainWindow?.webContents||event.senderFrame!==event.sender.mainFrame)throw Error('无效的文件操作来源');
    const key=p=>typeof p==='string'?(process.platform==='win32'?path.resolve(p).toLowerCase():path.resolve(p)):'';
    if(typeof project!=='string'||!path.isAbsolute(project)||typeof target!=='string'||!path.isAbsolute(target))throw Error('请选择当前项目中的本地文件');
    const checkView=async()=>{
      const state=await event.sender.executeJavaScript('({root:window.App?.root||"",tabs:(window.Viewer?.openTabs||[]).map(t=>({path:t.path,dirty:!!t.dirty,formatBusy:!!t.formatBusy}))})');
      if(key(state.root)!==key(project))throw Error('项目已经切换，未执行绿盾解密');
      if(state.tabs.some(tab=>key(tab.path)===key(target)&&(tab.dirty||tab.formatBusy)))throw Error('文件有未保存的修改或正在切换编码，请完成后再解密');
    };
    await checkView();
    const result=await PathJobs.withRanges([target],()=>shieldDecrypt.decrypt(project,target,async info=>{
      await checkView();
      const decision=await dialog.showMessageBox(mainWindow,{type:'warning',title:'绿盾解密',message:'使用本机绿盾解密工具处理当前文件？',detail:'文件：'+info.path+'\n工具：'+info.tool+'\n\n工具会原地处理此文件，不递归目录。此工具未验证发布者签名，请只在信任它且已获得解密授权时继续；KiraKira 不绕过绿盾权限。',buttons:['取消','解密当前文件'],defaultId:0,cancelId:0,noLink:true});
      if(decision.response!==1)return false;await checkView();return true;
    }));
    return result.ok?result:{...result,error:result.message||'绿盾解密未完成',errorCode:result.code||'SHIELD_FAILED'};
  }catch(error){return {ok:false,error:error.message,errorCode:error.code||'SHIELD_REJECTED',changedPaths:[]};}
});
// 本地文件/文件夹占用检测（Windows Restart Manager API）与安全结束普通占用进程
function ownAppPids() {
  const pids = new Set([process.pid]);
  try {
    for (const m of app.getAppMetrics()) { if (m && m.pid) pids.add(m.pid); }
  } catch {}
  return [...pids];
}
ipcMain.handle('fs:check-locks', async (event, targetPath) => {
  try {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) {
      return { ok: false, errorCode: 'FORBIDDEN_SENDER', error: '无效的文件操作来源' };
    }
    return await FileLocks.inspectFileLocksFull(targetPath, { selfPids: ownAppPids() });
  } catch (error) {
    return { ok: false, errorCode: error.code || 'CHECK_LOCKS_FAILED', error: String(error.message || error) };
  }
});
ipcMain.handle('fs:close-explorer-window', async (event, hwnd, url) => {
  try {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) {
      return { ok: false, errorCode: 'FORBIDDEN_SENDER', error: '无效的文件操作来源' };
    }
    return await FileLocks.closeExplorerWindow(hwnd, url);
  } catch (error) {
    return { ok: false, errorCode: error.code || 'CLOSE_EXPLORER_FAILED', error: String(error.message || error) };
  }
});
ipcMain.handle('fs:kill-lock-process', async (event, pid, targetPath) => {
  try {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) {
      return { ok: false, errorCode: 'FORBIDDEN_SENDER', error: '无效的文件操作来源' };
    }
    return await FileLocks.terminateLockProcess(pid, targetPath, { selfPids: ownAppPids() });
  } catch (error) {
    return { ok: false, errorCode: error.code || 'KILL_FAILED', error: String(error.message || error) };
  }
});
ipcMain.handle('fs:relocate', (e, p, target, condition) => pathResult(() => PathJobs.withMove(p,target,()=>PathJobs.run('relocate',[p,target,condition],pathProgress(e.sender,'移动')))));
// 重命名/移动走快速路径（condition.fast）：只做 stat 清单，不读文件内容。
// 实测 5000 个文件的目录重命名从 20 秒降到 3.6 秒左右；代价是返回的 after 只是弱基线，
// 撤销时由渲染层先补一次 fs:pathSnapshot 再比对（见 renderer/tree.js 的撤销分支）。
// ⚠ 只在「没有前置内容条件」时加 fast —— 撤销自己调用时带 expectedSource，必须走完整快照。
const withFast = (condition) => (condition && typeof condition === 'object' && !condition.expectedSource) ? { ...condition, fast: true } : condition;
ipcMain.handle('fs:rename', (e, p, newName, condition) => pathResult(() => PathJobs.withMove(p,path.join(path.dirname(p),String(newName)),()=>PathJobs.run('rename',[p,newName,withFast(condition)],pathProgress(e.sender,'重命名')))));

// 移动文件/目录到目标目录（树内拖拽移动；重名自动改名 name (1).ext）
ipcMain.handle('fs:move', (e, src, destDir, condition) => pathResult(() => PathJobs.withMove(src,destDir,()=>PathJobs.run('moveTo',[src,destDir,withFast(condition)],pathProgress(e.sender,'移动')))));

// 配额/阶段记录共用一条队列；原字节检查仍在worker，不能阻塞窗口或并发越过恢复预算。
let copyTail=Promise.resolve();
const copySerial=fn=>{const next=copyTail.catch(()=>{}).then(fn);copyTail=next;return next;};
// 进度只发给发起这次操作的那个渲染进程。4078 项删除实测 12 分钟毫无反馈
// （用户以为「删不掉」又点了一次），所以备份/删除/恢复三个阶段都要能看见（开发文档-243）。
const pathProgress=(sender,label)=>({phase,done,total})=>{
  if(!sender||sender.isDestroyed())return;
  try{sender.send('fs:path-progress',{label,phase,done,total});}catch{}
};
const copyRun=(sender,label,op,...args)=>PathJobs.run('copy:'+op,[path.join(app.getPath('userData'),'file-operations'),...args],pathProgress(sender,label));
const copyPrepare=(sender,label,project,sources,dest)=>copySerial(()=>PathJobs.withRanges([...sources,dest],()=>copyRun(sender,label,'prepare',project,sources,dest)));
const copyChange=(sender,label,op,project,id,...args)=>copySerial(async()=>{const ranges=await copyRun(sender,label,'ranges',project,id);return PathJobs.withRanges(ranges,()=>copyRun(sender,label,op,project,id,...args));});
ipcMain.handle('fs:copyPrepare',(e,project,sources,dest)=>pathResult(()=>copyPrepare(e.sender,'复制',project,sources,dest)));
ipcMain.handle('fs:copyCommit',(e,project,id,overwrite)=>pathResult(()=>copyChange(e.sender,'复制','commit',project,id,overwrite)));
ipcMain.handle('fs:copyUndo',(e,project,id)=>pathResult(()=>copyChange(e.sender,'恢复','undo',project,id)));
ipcMain.handle('fs:deletePrepare',(e,project,sources)=>pathResult(()=>copySerial(()=>PathJobs.withRanges([project,...sources],()=>copyRun(e.sender,'删除','prepareDelete',project,sources)))));
ipcMain.handle('fs:deleteCommit',(e,project,id)=>pathResult(()=>copyChange(e.sender,'删除','commitDelete',project,id)));
ipcMain.handle('fs:deleteUndo',(e,project,id)=>pathResult(()=>copyChange(e.sender,'恢复','undoDelete',project,id)));
ipcMain.handle('fs:trashPlan',(e,project,sources)=>pathResult(()=>PathJobs.withRanges([project,...sources],()=>copyRun(e.sender,'','trashPlan',project,sources))));
ipcMain.handle('fs:trashCommit',(e,project,plan)=>pathResult(()=>PathJobs.withRanges([project,...(plan?.targets||[])],async()=>{
  const report=pathProgress(e.sender,'移到回收站');
  const checked=await copyRun(e.sender,'','validateTrash',project,plan),changedPaths=[],uncertainPaths=[];let failure;
  // 系统回收站按「项」走，项数少但每项可能是整个目录，同样要有进度。
  let done=0;const total=checked.targets.length;report({phase:'trash',done,total});
  for(let i=0;i<checked.targets.length;i++){
    const p=checked.targets[i];
    try{
      if(i>0){
        const entry=checked.versions.find(v=>v.path===p),current=await copyRun(e.sender,'','trashPlan',project,[p]);
        if(JSON.stringify(current.versions[0])!==JSON.stringify(entry)||JSON.stringify(current.projectIdentity)!==JSON.stringify(checked.projectIdentity))throw Object.assign(Error('回收站提交前对象已变化'),{code:'STALE_OPERATION'});
      }
      // 系统可能移动部分后代后才拒绝；提交一旦开始，编辑器按整个目录核对，不能把拒绝等同零副作用。
      uncertainPaths.push(p);await shell.trashItem(path.resolve(p));changedPaths.push(p);uncertainPaths.pop();
      report({phase:'trash',done:++done,total});
    }catch(e){failure=e;break;}
  }
  return {ok:!failure,partial:!!failure,changedPaths:[...changedPaths,...uncertainPaths],completedPaths:changedPaths,uncertainPaths,targets:checked.targets,error:failure&&String(failure.message||failure),errorCode:failure?.code|| (failure?'TRASH_FAILED':undefined)};
})));
ipcMain.handle('fs:copyList',(e,project)=>pathResult(()=>copySerial(async()=>({ok:true,...(await copyRun(e.sender,'','listOverview',project))}))));
ipcMain.handle('fs:copyClear',(e,project,id)=>pathResult(()=>copySerial(()=>copyRun(e.sender,'','clear',project,id))));
// 批量清理已完成记录（2026-11-03）：用户机器上 35 条 complete 记录占满 256MiB 预算，
// 导致之后每次删除都报 RECOVERY_LIMIT，而 UI 只能一条条点清理。
ipcMain.handle('fs:copyClearFinished',(e,project)=>pathResult(()=>copySerial(()=>copyRun(e.sender,'','clearFinished',project))));
ipcMain.handle('fs:copyExport',async(e,project,id)=>pathResult(async()=>{
  const picked=await dialog.showOpenDialog({title:'导出文件操作恢复副本',properties:['openDirectory']});
  if(picked.canceled)return {cancelled:true};
  return copySerial(()=>PathJobs.withRanges([picked.filePaths[0]],()=>copyRun(e.sender,'导出','exportRecovery',project,id,picked.filePaths[0])));
}));
ipcMain.handle('fs:copyOpen',(_e,id)=>pathResult(async()=>{const folder=await copyRun(undefined,'','location',id);const error=await shell.openPath(folder);return error?{error}:{ok:true};}));

ipcMain.handle('fs:remove', (_e, p) => {
  try {
    PathJobs.assertWritable(p);
    fs.rmSync(p, { recursive: true, force: true });
    return { ok: true };
  } catch (e) { return { error: String(e.message || e), errorCode:e.code||'REMOVE_FAILED' }; }
});

ipcMain.handle('shell:showInFolder', (_e, p) => { shell.showItemInFolder(p); });
// 右键运行：按扩展名选解释器，独立进程启动（不阻塞编辑器）
const { spawn, exec } = require('child_process');
ipcMain.handle('run:file', (_e, p) => {
  try {
    const ext = path.extname(p).toLowerCase().slice(1);
    const cwd = path.dirname(p);
    if (ext === 'html' || ext === 'htm') { shell.openPath(p); return { ok: true, how: '浏览器' }; }
    if (ext === 'exe') { // 可执行文件：直接独立运行（cwd=所在目录，便于读取同目录资源）
      if (!fs.existsSync(p)) return { error: '文件不存在' };
      const child = spawn(p, [], { cwd, detached: true, stdio: 'ignore' });
      child.on('error', () => {}); // 启动失败（占用/权限）不崩主进程
      child.unref();
      return { ok: true, how: 'exe' };
    }
    const cmds = {
      py: ['python', [p]],
      js: ['node', [p]],
      bat: ['cmd', ['/c', p]],
      cmd: ['cmd', ['/c', p]],
      ps1: ['powershell', ['-ExecutionPolicy', 'Bypass', '-File', p]],
      sh: ['bash', [p]],
    };
    const c = cmds[ext];
    if (!c) return { error: '该类型暂不支持直接运行' };
    const child = spawn(c[0], c[1], { cwd, detached: true, shell: true, stdio: 'ignore', windowsHide: false });
    child.unref();
    return { ok: true, how: c[0] };
  } catch (e) { return { error: String(e.message || e) }; }
});
// 运行 Markdown 代码块片段：写临时文件 → 新开 cmd 窗口执行（/k 保留窗口看输出）
ipcMain.handle('run:code', (_e, code, lang) => {
  try {
    const map = {
      js: ['node', '.js'], javascript: ['node', '.js'], node: ['node', '.js'],
      py: ['python', '.py'], python: ['python', '.py'],
      bat: ['cmd', '.bat'], cmd: ['cmd', '.bat'], batch: ['cmd', '.bat'],
      powershell: ['powershell', '.ps1'], ps1: ['powershell', '.ps1'], pwsh: ['powershell', '.ps1'],
      sh: ['bash', '.sh'], bash: ['bash', '.sh'],
    };
    const m = map[String(lang || '').toLowerCase()];
    if (!m) return { error: '该语言暂不支持运行（支持 js/python/bat/powershell/sh）' };
    const dir = path.join(os.tmpdir(), 'myide-run');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'snippet-' + Date.now() + m[1]);
    // bat 用 GBK（cmd 默认代码页），其余 UTF-8（python3 源码默认）
    if (m[1] === '.bat') {
      const iconv = require('iconv-lite');
      fs.writeFileSync(file, iconv.encode(String(code), 'gbk'));
    } else {
      fs.writeFileSync(file, String(code), 'utf8');
    }
    let cmdStr;
    if (m[0] === 'cmd') cmdStr = `"${file}"`;
    else if (m[0] === 'powershell') cmdStr = `powershell -ExecutionPolicy Bypass -File "${file}"`;
    else cmdStr = `${m[0]} "${file}"`;
    // start ""  → 标题占位；cmd /k → 执行后保留窗口（能看到输出与报错）
    const child = spawn('cmd', ['/c', 'start', 'KiraKira', 'cmd', '/k', cmdStr], { cwd: dir, detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
    return { ok: true, how: m[0] };
  } catch (e) { return { error: String(e.message || e) }; }
});
ipcMain.handle('shell:openTerminal', (_e, dir) => {
  // 在系统终端（cmd）中打开指定目录：cmd /c start "" cmd /k cd /d <dir>
  try {
    if (!dir || typeof dir !== 'string' || !fs.existsSync(dir)) return { error: '目录不存在' };
    const child = spawn('cmd.exe', ['/c', 'start', '', 'cmd.exe', '/k', `cd /d "${dir}"`], {
      cwd: path.dirname(dir), detached: true, stdio: 'ignore', windowsHide: false,
    });
    child.on('error', () => {});
    child.unref();
    return { ok: true };
  } catch (e) { return { error: String(e.message || e) }; }
});
ipcMain.handle('shell:openExternal', async (_e, url) => {
  try {
    const u = String(url || '');
    if (/^(https?:|mailto:)/i.test(u)) {
      await shell.openExternal(u);
    } else if (/^file:\/\//i.test(u)) {
      // 本地文件（HTML 浏览器打开等）：file:///D:/x/y.html → 系统默认应用打开
      const p = decodeURIComponent(u.replace(/^file:\/\/\/?/i, ''));
      if (fs.existsSync(p)) shell.openPath(p);
      else return false;
    }
    return true;
  } catch (e) { return false; }
});

// ---------- 目录实时监听（外部增删改文件 → 目录树自动刷新）----------
let dirWatcher = null;
let dirWatchTimer = null;
ipcMain.handle('fs:watch', (_e, rootPath) => {
  if (dirWatcher) { try { dirWatcher.close(); } catch {} dirWatcher = null; }
  clearTimeout(dirWatchTimer);
  if (!rootPath || !fs.existsSync(rootPath)) return false;
  try {
    // Windows/macOS 支持递归监听；事件防抖聚合后携带受影响父目录列表通知渲染进程，避免整棵展开树全量失效重读
    const WATCH_IGNORE = new Set(['.git', 'node_modules', '.obsidian', '.next', '.nuxt', '.cache', '.pytest_cache', '__pycache__', '.turbo']);
    let dirtyDirs = new Set();
    let fullRefresh = false;
    dirWatcher = fs.watch(rootPath, { recursive: true }, (_evt, filename) => {
      if (!filename) {
        fullRefresh = true;
      } else {
        const clean = String(filename).replace(/\\/g, '/');
        const segs = clean.split('/');
        if (segs.some((s) => WATCH_IGNORE.has(s))) return; // git / 缓存 / 编辑器内部噪声不刷树和 Git
        if (!fullRefresh) {
          const full = path.join(rootPath, String(filename));
          dirtyDirs.add(path.dirname(full));
          dirtyDirs.add(full); // 若变更项本身是目录（改名/删空/新建），其自身缓存也要清
          if (dirtyDirs.size > 64) fullRefresh = true;
        }
      }
      clearTimeout(dirWatchTimer);
      dirWatchTimer = setTimeout(() => {
        const dirs = fullRefresh ? null : [...dirtyDirs];
        dirtyDirs = new Set();
        fullRefresh = false;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('fs:changed', dirs ? { root: rootPath, dirs } : { root: rootPath });
        }
      }, 300);
    });
    dirWatcher.on('error', () => {});
    return true;
  } catch (e) { return false; }
});

// ---------- 使用日志（卡顿/卡死问题定位用）----------
function usageLogFile() {
  const dir = path.join(app.getPath('userData'), 'logs');
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  return path.join(dir, 'usage.log');
}
function writeUsage(line) {
  try {
    const file = usageLogFile();
    try {
      const st = fs.statSync(file);
      if (st.size > 2 * 1024 * 1024) { // 轮转：超过 2MB 备份为 .old
        try { fs.rmSync(file + '.old'); } catch {}
        fs.renameSync(file, file + '.old');
      }
    } catch {}
    fs.appendFileSync(file, line);
  } catch {}
}
ipcMain.handle('log:write', (_e, level, tag, msg) => {
  writeUsage(`${new Date().toISOString()} [${level}] [${tag}] ${String(msg).slice(0, 2000)}\n`);
  return true;
});
// 让Chromium复制已显示的原图：远程图不受Canvas跨域限制，也不额外请求URL或读取任意路径。
ipcMain.handle('clip:copyImageAt', (event, x, y) => {
  try {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) throw Error('无效的图片来源');
    const [width,height]=mainWindow.getContentSize(), zoom=event.sender.getZoomFactor();
    if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=width/zoom||y>=height/zoom) throw Error('图片位置无效');
    event.sender.copyImageAt(x,y); return {ok:true};
  } catch(error) { return {ok:false,error:error.message}; }
});
ipcMain.handle('clip:copy', (_e, t) => { clipboard.writeText(String(t)); return true; });
ipcMain.handle('clip:copyChatMessage', (event, text, images) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame ||
      typeof text !== 'string' || !Array.isArray(images) || !images.length) return false;
  const maxClipboardChars = 48 * 1024 * 1024;
  let size = text.length;
  const raster = /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif);base64,[A-Za-z0-9+/]+={0,2}$/i;
  for (const source of images) {
    if (typeof source !== 'string' || (size += source.length) > maxClipboardChars || !raster.test(source)) return false;
  }
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const body = '<div style="white-space:pre-wrap">' + escaped + '</div>';
  const attachments = images.map(source => '<div><img src="' + source + '" alt="" style="max-width:100%;height:auto"></div>').join('');
  const html = '<div data-myide-chat-message="1">' + body + attachments + '</div>';
  if (html.length > maxClipboardChars) return false;
  clipboard.write({ text, html });
  return true;
});
ipcMain.handle('clip:writePng', (event, png) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame ||
    typeof png !== 'string' || png.length > 8 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(png)) return false;
  const bytes = Buffer.from(png, 'base64');
  if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return false;
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) return false;
  clipboard.writeImage(image);
  return true;
});

// 读剪贴板文本（AI 助手的「@剪贴板」上下文来源；渲染进程没有直接读的能力）
ipcMain.handle('clip:readText', () => {
  try { return { ok: true, text: clipboard.readText() || '' }; } catch (e) { return { ok: false, error: String(e) }; }
});

// 读剪贴板里的图片（2026-11-05）：QQ/微信截图、系统截图工具贴进编辑器/AI 面板时要先拿到字节。
// 渲染进程只能从 paste 事件的 clipboardData 里拿图，而「在文件树/面板空白处按 Ctrl+V」时
// 那条 paste 事件根本不触发（快捷键处理已经把 Ctrl+V 接管成「粘贴文件」并 preventDefault），
// 所以这条路径必须由主进程按需读系统剪贴板。
// 返回 base64 而不是 Buffer：渲染层的 fs.writeBinary 收的就是 base64 字符串，少一次转换。
ipcMain.handle('clip:readImage', () => {
  try {
    const image = clipboard.readImage();
    if (!image || image.isEmpty()) return { ok: true, empty: true };
    const size = image.getSize();
    return { ok: true, empty: false, png: image.toPNG().toString('base64'), width: size.width, height: size.height };
  } catch (e) { return { ok: false, error: String(e) }; }
});

ipcMain.handle('clip:pasteImageTo', (event, target) => {
  try {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame ||
        typeof target !== 'string' || !path.isAbsolute(target) || path.extname(target).toLowerCase() !== '.png') {
      throw Error('无效的截图保存位置');
    }
    const image = clipboard.readImage();
    if (image.isEmpty()) return { ok: true, empty: true };
    PathJobs.assertWritable(target);
    return FileWrite.atomicWrite(target, image.toPNG());
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
});

// 文件复制：Windows 走原生 Win32 CF_HDROP（一次 OpenClipboard 原子写齐标准 CF_HDROP + Text + FileNameW + Preferred DropEffect + MyIDE_CopyMark，耗时 <1ms）；
// 非 Windows 或原生打开剪贴板失败时回退 Electron clipboard 写入。
const ClipboardWin = require('./src/main/files/clipboard-win');
let lastOwnCopy = null; // 本应用最近一次写入的文件列表（区分"应用内复制"与"外部复制"）
let lastOwnMark = null; // 配套私有剪贴板标记（外部复制清空剪贴板后失效，防快路径误命中）
ipcMain.handle('clip:copyFiles', (_e, paths, move) => {
  const arr = (Array.isArray(paths) ? paths : [paths]).filter(Boolean);
  if (!arr.length) return false;
  lastOwnCopy = arr.slice();
  lastOwnMark = String(Date.now());
  if (process.platform === 'win32') {
    const wroteNative = ClipboardWin.writeFileDropList(arr, {
      move: !!move,
      mark: lastOwnMark,
      text: arr.join('\n'),
    });
    if (wroteNative) return true;
  }
  try { clipboard.writeText(arr.join('\n')); } catch {}
  try {
    clipboard.writeBuffer('FileNameW', Buffer.from(arr.join('\0') + '\0', 'utf16le'));
    clipboard.writeBuffer('MyIDE_CopyMark', Buffer.from(lastOwnMark, 'utf8'));
  } catch {}
  return true;
});

function hasWindowsFileDrop() {
  return process.platform === 'win32' && ClipboardWin.hasFileDrop();
}

// 读取系统剪贴板中的文件路径（多文件）
// 顺序：应用内复制直读 → 原生 Win32 CF_HDROP（<5ms，支持资源管理器多文件）→ CF_HDROP 原始解析（防御）→ 文本按行拆 → FileNameW 兜底
ipcMain.handle('clip:getFiles', async () => {
  const readFileNameW = () => {
    try {
      const buf = clipboard.readBuffer('FileNameW');
      if (buf && buf.length) {
        return buf.toString('utf16le')
          .split(/\0|\r?\n/)
          .map((s) => s.trim())
          .filter((s) => s && fs.existsSync(s));
      }
    } catch {}
    return [];
  };
  // 0) 应用内复制会话判定：私有标记仍在剪贴板（外部复制会清空重写剪贴板 → 标记消失）。
  //    注意 Win32 GlobalSize 会按对齐补零，读取后剔除尾部 \0。
  let isOwnSession = false;
  if (lastOwnCopy && lastOwnMark) {
    try {
      const rawMark = clipboard.readBuffer('MyIDE_CopyMark').toString('utf8').replace(/\0+$/, '');
      isOwnSession = rawMark === lastOwnMark;
    } catch {}
  }
  // 1) 应用内复制快路径：校验文本或 FileNameW 与最近写入一致，直接返回（零磁盘/外部进程开销）
  if (isOwnSession) {
    try {
      const t = clipboard.readText();
      if (t) {
        const list = t.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        if (list.length && JSON.stringify(list) === JSON.stringify(lastOwnCopy)) {
          return list.filter((s) => fs.existsSync(s));
        }
      }
    } catch {}
  }
  // 2) Windows 原生读取标准 CF_HDROP（DragQueryFileW，不启动 PowerShell，支持资源管理器多文件）
  if (hasWindowsFileDrop()) {
    const ext = ClipboardWin.readFileDropList().filter((s) => s && fs.existsSync(s));
    if (ext.length) return ext;
  }
  // 3) CF_HDROP 原始解析（防御：未来 Electron 若支持标准格式名）
  try {
    const buf = clipboard.readBuffer('CF_HDROP');
    if (buf && buf.length > 20) {
      const pFiles = buf.readUInt32LE(0);
      const fWide = buf.readUInt32LE(16);
      if (pFiles > 0 && pFiles < buf.length) {
        const rest = buf.slice(pFiles);
        const list = (fWide ? rest.toString('utf16le') : rest.toString('latin1'))
          .split('\0')
          .map((s) => s.trim())
          .filter((s) => s && fs.existsSync(s));
        if (list.length) return list;
      }
    }
  } catch {}
  // 4) 纯文本按行拆（每行都是存在的路径才算）
  try {
    const t = clipboard.readText();
    if (t) {
      const list = t.split(/\r?\n/)
        .map((s) => s.trim().replace(/^"(.+)"$/, '$1'))
        .filter((s) => s && fs.existsSync(s));
      if (list.length) return list;
    }
  } catch {}
  // 5) FileNameW 兜底
  const own = readFileNameW();
  if (own.length) return own;
  return [];
});
// 预检：源文件列表复制到目标目录时的同名冲突（渲染层弹确认框用）
ipcMain.handle('fs:checkExists', (_e, srcPaths, destDir) => {
  try {
    const arr = Array.isArray(srcPaths) ? srcPaths : [srcPaths];
    return arr.map((s) => path.basename(String(s))).filter((n) => fs.existsSync(path.join(destDir, n)));
  } catch { return []; }
});
// 复制文件/目录到目标目录（同名：默认返回 conflict 由前端确认；overwrite=true 直接覆盖）
ipcMain.handle('fs:copy', (e, src, destDir, overwrite) => pathResult(async()=>{
  const prepared=await copyPrepare(e.sender,'复制',destDir,[src],destDir);
  if(!prepared.ok)return prepared;
  return copyChange(e.sender,'复制','commit',destDir,prepared.operationId,!!overwrite);
}));

// ---------- IPC：Git（worker 线程执行，主进程不阻塞）----------
const { Worker } = require('worker_threads');
let gitWorker = null;
let gitSeq = 0;
const gitPending = new Map();
function gitCall(op, ...args) {
  return new Promise((resolve) => {
    // worker 失败后也不能把大差异/历史运算搬回 UI 主进程；新请求只尝试重建执行环境，不重放旧操作。
    if(!gitWorker)startGitWorker();
    if(!gitWorker){resolve({ok:false,errorCode:'GIT_WORKER_UNAVAILABLE',error:'Git执行进程不可用，请重试；本次操作未派发。'});return;}
    const id = ++gitSeq;
    gitPending.set(id, resolve);
    try{gitWorker.postMessage({ id, op, args });}catch(e){gitPending.delete(id);resolve({ok:false,errorCode:'GIT_WORKER_UNAVAILABLE',error:String(e.message||e)});}
  });
}
function startGitWorker() {
  try {
    gitWorker = new Worker(path.join(__dirname, 'src/main/git/git-worker.js'));
    const worker=gitWorker;
    const unavailable=()=>{if(gitWorker!==worker)return;gitWorker=null;gitPending.forEach(r=>r({ok:false,errorCode:'GIT_WORKER_UNAVAILABLE',error:'Git执行进程退出，操作结果需刷新核对'}));gitPending.clear();};
    // 正常exit未必触发error；必须释放队列等待者，不能在可能已写入后自动重放操作。
    worker.on('exit',unavailable);
    gitWorker.on('message', (msg) => {
      const r = gitPending.get(msg.id);
      if (r) { gitPending.delete(msg.id); r(msg.error ? { error: msg.error } : msg.result); }
    });
    gitWorker.on('error', (e) => {
      console.error('git worker error; pending operations require verification:', e);
      unavailable();
    });
  } catch (e) {
    console.error('git worker start failed:', e);
    gitWorker = null;
  }
}

// ---------- Git IPC：由 git-ops.js 的清单统一注册（M2 的 Registry）----------
// 通道名 → 服务函数的映射只写在 git-ops.js 一处，这里按表生成 handler（参数原样透传）。
// ⚠ preload / dom mock 仍是显式写（sandbox:true 的 preload 不能 require 本地模块），
//   但自检 `gitBackend` 步骤会拿这张表和 window.myIDE.git 的键做漂移检查。
const GIT_OPS = require('./src/main/git/git-ops');
const nativeGit = require('./src/main/git/git-native');
const serializeGitIPC=require('./src/main/git/git-queue').createQueue();
for (const spec of GIT_OPS) {
  const invoke=async(args)=>{
    if(spec.ch==='revertHunk'){
      const repo=await G.findRoot(args[0]);if(!repo)return {ok:false,error:'不是Git仓库'};
      const target=path.isAbsolute(args[1])?args[1]:path.join(repo,args[1]);
      return copySerial(()=>PathJobs.withRanges([target],()=>gitCall(spec.op,...args.slice(0,3),path.join(app.getPath('userData'),'file-operations'))));
    }
    if(spec.native&&spec.op){const info=await nativeGit.info(false);if(info.git?.available)return nativeGit[spec.native](...args);}
    if(spec.native&&!spec.op)return nativeGit[spec.native](...args);
    return gitCall(spec.op,...args);
  };
  ipcMain.handle('git:'+spec.ch,(_e,...args)=>spec.writes?serializeGitIPC(args[0],()=>invoke(args)):invoke(args));
}
// 快速启动独立于终端执行器；只把已保存目标交给系统，不将路径拼成shell命令。
const quickLaunch = require('./src/main/launch/quick-launch-service').createService(
  path.join(UI_CHECK ? app.getPath('userData') : path.join(os.homedir(), '.myide'), 'quick-launch.json'), {
    openPath: target => shell.openPath(target),
    launchApp: entry => require('./src/main/launch/quick-launch-app').launch(entry),
    openExternal: target => shell.openExternal(target),
    getIcon: async target => (await app.getFileIcon(target, { size: 'normal' })).toDataURL(),
  });
for (const operation of ['load', 'save', 'open', 'icon', 'applyImport', 'cancelImport']) {
  ipcMain.handle('quick-launch:' + operation, (_event, ...args) => quickLaunch[operation](...args));
}
ipcMain.handle('quick-launch:pick', async (_event, type) => {
  if (!['app', 'file', 'folder'].includes(type)) return { ok: false, error: '请选择本地目标类型' };
  try {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择快速启动目标', properties: [type === 'folder' ? 'openDirectory' : 'openFile'],
      ...(type === 'app' ? { filters: [{ name: '应用与快捷方式', extensions: ['exe', 'com', 'lnk', 'bat', 'cmd'] }] } : {}),
    });
    const target = result.canceled ? '' : result.filePaths[0];
    return { ok: true, target, name: target ? path.basename(target, type === 'folder' ? '' : path.extname(target)) : '' };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('quick-launch:import', async (_event, kind, groupId) => {
  if (!['config', 'apps'].includes(kind)) return { ok: false, error: '导入类型无效' };
  try {
    const chosen = await dialog.showOpenDialog(mainWindow, {
      title: kind === 'config' ? '选择快速启动配置' : '选择应用或快捷方式（可多选）',
      properties: kind === 'config' ? ['openFile'] : ['openFile', 'multiSelections'],
      ...(kind === 'apps' ? { defaultPath: app.getPath('desktop') } : {}),
      filters: kind === 'config' ? [{ name: '快速启动配置', extensions: ['json'] }] : [{ name: '应用与快捷方式', extensions: ['lnk', 'exe', 'com', 'bat', 'cmd'] }],
    });
    if (chosen.canceled || !chosen.filePaths.length) return { ok: true, canceled: true };
    return await quickLaunch.previewImport(kind === 'config' ? { kind, file: chosen.filePaths[0] } : { kind, targets: chosen.filePaths, groupId });
  } catch (err) { return { ok: false, error: err.message }; }
});
ipcMain.handle('quick-launch:export-to',async(event,destination)=>{if(event.sender!==mainWindow?.webContents)return {ok:false,error:'请求来源无效'};try{return await quickLaunch.exportTo(destination);}catch(error){return {ok:false,error:error.message};}});
ipcMain.handle('quick-launch:export', async () => {
  try {
    const chosen = await dialog.showSaveDialog(mainWindow, { title: '导出快速启动配置', defaultPath: 'quick-launch.json', filters: [{ name: '快速启动配置', extensions: ['json'] }] });
    if (chosen.canceled || !chosen.filePath) return { ok: true, canceled: true };
    return await quickLaunch.exportTo(chosen.filePath);
  } catch (err) { return { ok: false, error: err.message }; }
});
ipcMain.handle('quick-launch:reveal', async (event, target) => {
  if (event.sender !== mainWindow?.webContents) return { ok: false, error: '请求来源无效' };
  if (typeof target !== 'string' || !path.isAbsolute(target) || !fs.existsSync(target)) {
    return { ok: false, error: '目标不存在或无法定位' };
  }
  try {
    shell.showItemInFolder(target);
    return { ok: true };
  } catch (err) { return { ok: false, error: err.message || '打开所在目录失败' }; }
});

// ---------- 启动面板 IPC（由 launch-ops.js 的清单统一注册）----------
// 与 git 同一套路：通道 → 服务函数的映射只写在 launch-ops.js 一处。
// ⚠ 后台保留（用户拍板）：子进程 detached，关闭 my_ide **不杀**；退出时只把 PID 落盘，
//   下次打开靠端口探测 / 落盘 PID 找回运行状态，仍然可以停止。
const LAUNCH_OPS = require('./src/main/launch/launch-ops');
const launchService = require('./src/main/launch/launch-service');
const aiLaunchTools = require('./src/main/ai/ai-launch-tools').createService({ service:launchService, canOperate:()=>!launchExit.isPending(),
  notify:change=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('launch:changed',change);} });
ipcMain.handle('ai:launch',async(e,context,call)=>{
  try {
    const owner=aiSender(e,context),normalized=AiToolContract.validate(call);
    if(!require('./renderer/ai-launch-tools').has(normalized.name))throw Object.assign(Error('不是启动面板工具'),{code:'INVALID_TOOL_ARGS'});
    return await aiTools.once(owner,context,normalized,'application',({proof,verify})=>
      aiLaunchTools.execute(proof,verify,actual=>aiPermissionsBridge.authority.assert(owner,context,normalized,actual)));
  }catch(error){return {ok:false,error:error.message,errorCode:error.code,committed:error.committed};}
});
for (const spec of LAUNCH_OPS) {
  ipcMain.handle('launch:' + spec.ch, (_e, ...args) => launchService[spec.op](...args));
}
// 打开页面（要 shell，不放进 service）
ipcMain.handle('launch:open-url', (_e, url) => {
  if (url && /^[a-z][a-z0-9+.-]*:/i.test(String(url))) shell.openExternal(String(url)).catch(() => {});
  return { ok: true };
});

// backendInfo 额外带上通道清单：渲染层用它做「preload 有没有漏加」的漂移检查
ipcMain.removeHandler('git:backendInfo');
ipcMain.handle('git:backendInfo', async (_e, force) => Object.assign(await nativeGit.info(!!force), { ops: GIT_OPS.map((s) => s.ch) }));

// ---------- IPC：数据库工具（MySQL / SQLite）----------
DB.registerIpc();

// ---------- IPC：应用信息（版本/提交，防止跑旧版本不自知）----------
ipcMain.handle('app:info', () => {
  let version = '0.0.0';
  try { version = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version || version; } catch {}
  let commit = '';
  try { commit = fs.readFileSync(path.join(__dirname, '.git', 'refs', 'heads', 'main'), 'utf8').trim().slice(0, 7); } catch {}
  return { version, commit };
});

// ---------- IPC：插件（含热重载）----------
let pluginWatcher = null;
function watchPlugins() {
  // 打包版（asar）内 fs.watch 不受支持，热重载仅开发版启用
  if (app.isPackaged) return;
  try {
    if (pluginWatcher) pluginWatcher.close();
    pluginWatcher = fs.watch(path.join(__dirname, 'plugins'), () => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('plugins:changed');
    });
    pluginWatcher.on('error', () => {}); // 防未监听 error 事件导致崩溃
  } catch {}
}
ipcMain.handle('plugins:loadAll', () => {
  const dir = path.join(__dirname, 'plugins');
  const out = [];
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.js') || f.startsWith('_')) continue;
      out.push({ name: f.replace(/\.js$/, ''), code: fs.readFileSync(path.join(dir, f), 'utf8') });
    }
  } catch {}
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
});

// ---------- 启动 ----------
app.whenReady().then(async () => {
  await browserProxy.init();
  protocol.handle(HtmlPreview.SCHEME,request=>htmlPreview.handle(request));
  stateFile = path.join(app.getPath('userData'), 'my-ide-state.json');
  writeUsage(`===== 启动 version=${JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version || '?'} electron=${process.versions.electron} node=${process.versions.node} =====\n`);
  watchPlugins();
  startGitWorker();
  ensureStudyCacheWatch();
  // 自定义应用菜单：默认菜单的 Zoom In/Out 角色自带 Ctrl+± 加速键，会在渲染进程
  // 之前触发（表现为「Ctrl+- 永远整窗缩放、编辑器内代码折叠无效」）。移除这两个
  // 加速键，保留 Edit 菜单（复制/粘贴等编辑加速键）、resetZoom（Ctrl+0）与
  // DevTools；非编辑区的整窗缩放改由渲染进程接管（shortcuts.js → win:zoom）。
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'toggleDevTools' }, { role: 'resetZoom' }] },
  ]));
  const win = createWindow();
  // 窗口就绪后异步预热常驻路径 worker 与恢复记录摘要缓存，让首次复制/删除/新建也无冷启动卡顿。
  if (!SMOKE) {
    const journalDir = path.join(app.getPath('userData'), 'file-operations');
    setTimeout(() => { try { PathJobs.warmup(journalDir); } catch {} }, 1500);
  }

  if (SMOKE) {
    const errors = [];
    win.webContents.on('console-message', (_e, level, message) => {
      if (level >= 3) errors.push(message);
    });
    win.webContents.on('render-process-gone', (_e, details) => {
      console.log('SMOKE render gone:', JSON.stringify(details));
      app.exit(1);
    });
    win.webContents.once('did-finish-load', () => { LOG('did-finish-load');
      setTimeout(async () => {
        try {
          const ok = await win.webContents.executeJavaScript('Boolean(window.myIDE && document.querySelector("#sidebar"))');
          console.log(ok && !errors.length ? 'SMOKE OK' : `SMOKE FAIL errors=${JSON.stringify(errors)}`);
          app.exit(ok && !errors.length ? 0 : 1);
        } catch (e) {
          console.log('SMOKE FAIL', String(e));
          app.exit(1);
        }
      }, 1200);
    });
  }

  // 真实渲染进程自检模式：node_modules\electron\dist\electron.exe . --check
  if (process.argv.includes('--check')) {
    win.webContents.once('did-finish-load', async () => {
      const wc = win.webContents;
      try {
        const demo = path.join(__dirname, 'demo');
        fs.writeFileSync(path.join(demo, '_shot测试.md'),
          '# 测试标题\n\n[[README]]\n\n[[README|别名跳转]]\n\n[外部链接](https://example.com)\n\n![[todo.txt]]\n\n![远程图片](https://picsum.photos/300/150)\n\n![本地图](src/_shot图.png)\n', 'utf8');
        fs.writeFileSync(path.join(demo, '_shot图.png'),
          Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
        fs.mkdirSync(path.join(demo, 'src'), { recursive: true });
        fs.writeFileSync(path.join(demo, 'src', '_shot图.png'),
          Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
        const bigDir = path.join(demo, '_bigdir');
        try { fs.rmSync(bigDir, { recursive: true, force: true }); } catch {}
        fs.mkdirSync(bigDir, { recursive: true });
        for (let i = 0; i < 2000; i++) fs.writeFileSync(path.join(bigDir, 'f' + i + '.txt'), 'x');
        // 编码自检文件：无 BOM UTF-8 / 无 BOM UTF-16LE / GBK / 带前导空白的 DOCTYPE HTML
        fs.writeFileSync(path.join(demo, '_enc_utf8.md'), '# 中文开头标题\n\n正文内容\n', 'utf8');
        fs.writeFileSync(path.join(demo, '_enc_u16le.py'), Buffer.from('print("你好世界")\n', 'utf16le'));
        fs.writeFileSync(path.join(demo, '_enc_gbk.txt'), require('iconv-lite').encode('中文老文件内容', 'gbk'));
        fs.writeFileSync(path.join(demo, '_enc_html.html'), '  < !DOCTYPE html>\n<html><body><h1>HTML正文</h1></body></html>', 'utf8');
        await new Promise((r) => setTimeout(r, 1500));
        await wc.executeJavaScript('window.__CHECK_P = ' + JSON.stringify(demo));
        await wc.executeJavaScript('App.setRoot(' + JSON.stringify(demo) + ')');
        await new Promise((r) => setTimeout(r, 1500));
        const pageScript = fs.readFileSync(path.join(__dirname, 'scripts', 'check-page.js'), 'utf8');
        const out = await wc.executeJavaScript(pageScript);
        // 大字段只保留计数，避免日志爆炸
        const compact = Object.assign({}, out);
        if (Array.isArray(compact.commitNames)) compact.commitNames = compact.commitNames.length + ' items';
        if (Array.isArray(compact.commitTitles)) compact.commitTitles = compact.commitTitles.length + ' items';
        console.log('CHECK RESULT ' + JSON.stringify(compact));
        // 清理测试产物，避免污染 demo 仓库状态
        try { fs.rmSync(path.join(demo, '_shot测试.md'), { force: true }); } catch {}
        try { fs.rmSync(path.join(demo, '_shot图.png'), { force: true }); } catch {}
        try { fs.rmSync(path.join(demo, 'src', '_shot图.png'), { force: true }); } catch {}
        try { fs.rmSync(path.join(demo, '_enc_utf8.md'), { force: true }); } catch {}
        try { fs.rmSync(path.join(demo, '_enc_u16le.py'), { force: true }); } catch {}
        try { fs.rmSync(path.join(demo, '_enc_gbk.txt'), { force: true }); } catch {}
        try { fs.rmSync(path.join(demo, '_enc_html.html'), { force: true }); } catch {}
        try { fs.rmSync(bigDir, { recursive: true, force: true }); } catch {}
      } catch (e) {
        console.log('CHECK FAIL ' + String((e && e.stack) || e).slice(0, 800));
      }
      app.exit(0);
    });
  }

  // Live Preview 真实渲染自检：node_modules\electron\dist\electron.exe . --check-live
  // 完整真实链路（真 main.js IPC + 真 styles.css + 真 Viewer 装配），打开 preview-test.md 逐项检查 + 截图
  if (process.argv.includes('--check-live')) {
    win.webContents.once('did-finish-load', async () => {
      const wc = win.webContents;
      try {
        const docPath = path.join(__dirname, 'tests', 'fixtures', 'preview-test.md');
        await new Promise((r) => setTimeout(r, 1800)); // 等 app.js 启动
        // 光标层（drawSelection）只在编辑器持有焦点时绘制 —— 窗口不聚焦时自检量到的
        // 光标高度是 0，会把「点击高度与光标一致」三项误判成失败。
        // ⚠ 只在非 headless（--check-live-show）时才 show/focus：默认 headless 下弹窗 = 抢用户桌面。
        //   headless 时页面脚本的 cursorFits() 会记 SKIP + 说明"隐藏窗口不绘制光标层"。
        if (!HIDDEN_WINDOW) { try { win.show(); win.focus(); win.webContents.focus(); } catch {} }
        // 模式偏好是使用者的真实设置（localStorage）：自检按 live 跑，跑完原样还原
        let origMdMode = null;
        try { origMdMode = await wc.executeJavaScript('localStorage.getItem("myide-md-mode")'); } catch {}
        await wc.executeJavaScript('localStorage.setItem("myide-md-mode", "live"); true');
        // wiki 补全 / 嵌入自检需要"项目里真的有 md 文件"。**不能另开一个项目**：
        //   App.setRoot 会触发 Session.restore()，把使用者的会话标签重新拉起来，
        //   自检后面的断言就全跑在别的文档上了（实测：108 条集体变红）。
        //   所以在当前项目（仓库根）下造一个被 gitignore 的目录放这些笔记。
        const wikiProj = path.join(__dirname, '.ui-check-trash', 'wikiproj');
        try {
          fs.mkdirSync(path.join(wikiProj, 'notes'), { recursive: true });
          fs.writeFileSync(path.join(wikiProj, 'index.md'), '# 索引\n\n正文\n\n![[alpha]]\n\n![[notes/gamma#细节说明]]\n\n![[不存在的笔记]]\n', 'utf8');
          fs.writeFileSync(path.join(wikiProj, 'alpha.md'), '# Alpha 标题\n\n这是被嵌入的正文，含 **加粗**。\n\n## 第一节\n\n第一节正文。\n', 'utf8');
          fs.writeFileSync(path.join(wikiProj, 'beta.md'), '# Beta\n', 'utf8');
          fs.writeFileSync(path.join(wikiProj, 'notes', 'gamma.md'), '# Gamma 笔记\n\n## 细节说明\n\n细节正文，**嵌入测试**。\n', 'utf8');
        } catch {}
        await wc.executeJavaScript('window.__wikiProj = ' + JSON.stringify(wikiProj) + '; true');
        // 直接给补全源一份文件表（见 md-editor.js loadWikiFiles 里的注释：不切项目、不碰会话）
        {
          const sep = path.sep;
          const files = ['index.md', 'alpha.md', 'beta.md', 'notes' + sep + 'gamma.md'].map((rel) => {
            const full = path.join(wikiProj, rel);
            return { name: (rel.split(sep).pop() || '').replace(/\.md$/, ''), rel, path: full };
          });
          await wc.executeJavaScript('MdEditor.__wikiFiles = ' + JSON.stringify(files) + '; true');
        }
        await wc.executeJavaScript('Viewer.openFile(' + JSON.stringify(docPath) + '); true');
        for (let i = 0; i < 20; i++) { // 轮询编辑器挂载
          if (await wc.executeJavaScript('!!document.querySelector(".cm-content")')) break;
          await new Promise((r) => setTimeout(r, 300));
        }
        await new Promise((r) => setTimeout(r, 600)); // 等解析+装饰稳定
        await wc.executeJavaScript('window.__doc = ' + JSON.stringify(fs.readFileSync(docPath, 'utf8')) + '; true');
        await wc.executeJavaScript('window.__docPath = ' + JSON.stringify(docPath) + '; true');
        // ⚠ 基准文本要用**编辑器里的实际内容**，不能用 readFileSync 的原始字节：
        //   仓库在 Windows 上检出是 CRLF，而编辑器/读盘链路会归一成 LF —— 两者长度不同，
        //   页面脚本里所有 DOC.indexOf() 算出来的偏移都会整体错位（实测：点击映射/表格断言
        //   集体失败，报"落在第 94 行，期望第 102 行"这类错）。编辑器内容才是权威。
        await wc.executeJavaScript('try { if (Viewer.cm) window.__doc = Viewer.cm.getValue(); } catch (e) {} true');
        // ⚠ headless（隐藏窗口）下 Chromium 会把窗口尺寸按屏幕工作区压缩（实测 880 → 728），
        //   视口一变矮，原来自检里"顺手在视口内"的行（task 列表、表格行）就不在 DOM 里了
        //   → 量成 count=0 的假失败。这里显式把内容尺寸设回正常值（隐藏窗口可以超出屏幕）。
        try { win.setContentSize(1380, 880); } catch {}
        await new Promise((r) => setTimeout(r, 400));
        const pageScript = fs.readFileSync(path.join(__dirname, 'scripts', 'check-live-page.js'), 'utf8');
        const out = await wc.executeJavaScript(pageScript);
        let fail = 0, skipped = 0;
        const lines = [];
        for (const it of (out.R || [])) {
          if (it.skip) { skipped++; lines.push('SKIP  ' + it.name + (it.detail ? '   [' + it.detail + ']' : '')); continue; }
          lines.push((it.ok ? 'PASS' : 'FAIL') + '  ' + it.name + (it.detail ? '   [' + it.detail + ']' : ''));
          if (!it.ok) fail++;
        }
        if (out.error) lines.push('致命: ' + out.error);
        lines.push('LIVE CHECK: ' + ((out.R || []).length - fail - skipped) + ' 通过 / ' + fail + ' 失败'
          + (skipped ? ' / ' + skipped + ' 跳过（隐藏窗口下无法量焦点相关项，全量校验用 --check-live-show）' : '')
          + ' (共 ' + (out.R || []).length + ' 项)');
        const img = await wc.capturePage();
        fs.writeFileSync(path.join(__dirname, 'check-live.png'), img.toPNG());
        lines.push('截图: check-live.png');
        // 还原使用者的模式偏好（自检临时改成 live；不还原 = 悄悄改掉用户设置）
        try {
          await wc.executeJavaScript(origMdMode
            ? 'localStorage.setItem("myide-md-mode", ' + JSON.stringify(origMdMode) + '); true'
            : 'localStorage.removeItem("myide-md-mode"); true');
        } catch {}
        fs.writeFileSync(path.join(__dirname, 'check-live-out.txt'), lines.join('\n') + '\n');
      } catch (e) {
        fs.writeFileSync(path.join(__dirname, 'check-live-out.txt'), 'LIVE CHECK FAIL ' + String((e && e.stack) || e).slice(0, 2000) + '\n');
      }
      app.exit(0);
    });
  }
  // UI 细节自检（图片缩放 / mermaid 全屏 / 顶部项目栏）：node_modules\electron\dist\electron.exe . --check-ui
  // 真实窗口 + 真实 IPC + 真实 styles.css：分阶段断言 + 每阶段截图（check-ui-*.png），所见即所验
  if (process.argv.includes('--check-ui')) {
    win.webContents.once('did-finish-load', async () => {
      const wc = win.webContents;
      const steps = require('./scripts/check-ui-steps');
      const fx = require('./scripts/ui-fixtures');
      const demo = path.join(__dirname, 'demo');
      const lines = [];
      let fail = 0;
      let origProjects = null;
      let origRecent = null;
      // ⚠ 自检步骤会改这些持久化状态（AI 面板开合 / md 显示模式 / 侧栏上下比例）。
      //   不还原的话，**下一轮自检的起点就变了** —— 实测：正文阅读版式那步把 AI 助手
      //   收起来（并写进 localStorage），导致下一次运行的 chrome 步骤量到"AI 助手标题高度 0"。
      let origAiOpen = null;
      let origMdMode = null;
      let origTransCfg = null;
      let origGitUi = null;   // myide-git-ui：视图偏好 + Sign-off（M5），自检里会被改到
      // 看门狗：自检脚本卡住（截图/CDP/页面注入都可能挂）时必须能退出，否则进程会一直留在后台
      const watchdog = setTimeout(() => {
        try {
          let stage = '';
          try { stage = fs.readFileSync(path.join(__dirname, '.ui-check-stage.txt'), 'utf8').trim(); } catch {}
          let boot = '';
          try { boot = fs.readFileSync(path.join(__dirname, '.ui-check-boot.txt'), 'utf8').trim(); } catch {}
          lines.push('UI CHECK 超时中止（>240s）｜最后阶段: ' + (stage || '(未进入步骤)') + '｜启动点: ' + (boot || '(无)'));
          fs.writeFileSync(path.join(__dirname, 'check-ui-out.txt'), lines.join('\n') + '\n');
        } catch {}
        app.exit(3);
      }, 480000);
      // 自检用的「模型」桩：把 ai:chat 这个 IPC 换成脚本化应答。
      // 为什么不用本地 HTTP 服务：Electron 主进程里 http.createServer().listen() 在自检跑法下不回调（实测卡死）。
      // 桩只替换「模型」这一段，页面侧（面板 → 工具调用 → 写文件 → 改动卡片 → 撤销）全部走真实代码。
      const bootLog = (m) => { try { fs.writeFileSync(path.join(__dirname, '.ui-check-boot.txt'), m + '\n'); } catch {} };
      bootLog('1 进入自检，准备给 ai:chat 打桩');
      const approvalProbe = require('./scripts/ai-approval-test-probe');
      approvalProbe.install({ ipcMain, webContents: require('electron').webContents, win: mainWindow });
      await mainWindow.webContents.executeJavaScript('(' + approvalProbe.renderer.toString() + ')()');
      // 翻译插件（llm:chat）同样打桩：自检要验「未选中文本也能弹窗 / 手动填文本能翻」，
      // 不能真去连 LLM（没配 key 会报错并弹设置页，步骤就跑偏了）
      ipcMain.removeHandler('llm:chat');
      ipcMain.handle('llm:chat', async (_e, cfg, messages) => {
        const last = (messages || [])[messages.length - 1] || {};
        return { text: '译:' + String(last.content || '') };
      });
      ipcMain.removeHandler('ai:chat');
      ipcMain.handle('ai:chat', async (e, cfg, messages, tools, context) => {
        await aiPermissionsBridge.initialize(e.sender);
        aiRuns.begin(aiSender(e,context), context);
        aiTools.bind(aiSender(e,context),context);
        aiPermissionsBridge.newSession(aiSender(e,context), context);
        const send = (ch, d) => { try { if (!e.sender.isDestroyed()) e.sender.send(ch, ch === 'ai:chunk' ? { delta: d, context } : { ...d, context }); } catch {} };
        // 与独立 AI 全链验收共用夹具，不能因引用文本或旧消息里的关键词误派工具。
        const r=require('./scripts/ai-check-model-fixture').reply(messages);
        for(const ch of r.text)send('ai:chunk',ch);
        const terminal = { ...r, status: 'completed', complete: true, finishReason: r.toolCalls?.length ? 'tool_calls' : 'stop' };
        send('ai:done', terminal);
        return { ...terminal, context };
      });
      bootLog('2 ai:chat 已打桩');

      // 自证：headless 模式下窗口确实没有显示（不弹窗 / 不进任务栏 / 不抢焦点）
      lines.push('窗口模式: ' + (UI_CHECK_HEADLESS ? 'headless（不显示窗口）' : 'visible') + ' | isVisible=' + win.isVisible());
      const js = (fn, arg) => '(' + String(fn) + ')(' + (arg === undefined ? '' : JSON.stringify(arg)) + ')';
      // 截图：capturePage 对「被遮挡/后台」的窗口会返回上一帧旧画面（实测 DOM 已变、位图不变），
      // 因此优先走 CDP Page.captureScreenshot(fromSurface:false) —— 直接从视图取当前合成结果
      const grab = async (file, clip) => {
        // 可见时把窗口提上来（CDP 取新帧更稳）；headless 下窗口本就不可见，跳过
        if (!UI_CHECK_HEADLESS) { try { win.showInactive(); } catch {} }
        await new Promise((r) => setTimeout(r, 350));
        let buf = null;
        try {
          if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
          // 带 clip（区域放大截图）必须用 fromSurface:true，否则该命令会一直不返回；
          // headless 下窗口不参与合成，fromSurface:false 会拿到空白图（实测每张都恰好 4800 字节）
          //   → headless 统一走 fromSurface:true；可见模式下沿用已验证的 fromSurface:false（能取到新帧）
          // 再加 8s 超时兜底 —— 自检脚本绝不能因为截图把整个进程挂死
          const opts = clip
            ? { format: 'png', clip, fromSurface: true }
            : { format: 'png', fromSurface: UI_CHECK_HEADLESS ? true : false };
          const send = wc.debugger.sendCommand('Page.captureScreenshot', opts);
          const { data } = await Promise.race([
            send,
            new Promise((_, rej) => setTimeout(() => rej(new Error('CDP 截图超时')), 8000)),
          ]);
          buf = Buffer.from(data, 'base64');
        } catch {
          const img = await wc.capturePage();
          buf = img.toPNG();
        }
        fs.writeFileSync(path.join(__dirname, file), buf);
        if (!fs.existsSync(path.join(__dirname, file))) throw new Error('写入后文件不存在: ' + file);
        return buf.length;
      };
      // headless 模式窗口不显示 → sendInputEvent 派发不到页面：真实输入类步骤只能跳过。
      // 需要连真实输入一起验时用 --check-ui-show（会短暂显示窗口）。
      const SKIP_IN_HEADLESS = new Set([
        '真实滚轮 → 画面滚动',
        '注入真实 Ctrl+滚轮',
        '真实 Ctrl+滚轮 → 缩放',
      ]);
      const run = async (label, expr, shot) => {
        let hover = null;
        let out = null;
        if (UI_CHECK_HEADLESS && SKIP_IN_HEADLESS.has(label)) {
          lines.push('SKIP  ' + label + '（headless 不显示窗口，无法派发真实输入；需 --check-ui-show）');
          // 挪走上一轮可能留下的同名截图：留着它会让「产出截图」列表和视觉验证都对不上
          // ⚠ 必须挪到**同盘**目录：本机项目在 D 盘，往 C:\...\Temp 挪会 EXDEV 失败（静默 catch 会假装清理成功）
          if (shot) {
            try {
              const trash = path.join(__dirname, '.ui-check-trash');
              fs.mkdirSync(trash, { recursive: true });
              fs.renameSync(path.join(__dirname, shot), path.join(trash, shot));
            } catch {}
          }
          return;
        }
        // 阶段标记：卡住时一眼看出停在哪一步（文件 + stdout 双份，stdout 便于外部重定向排查）
        console.log('[check-ui] → ' + label);
        try { fs.writeFileSync(path.join(__dirname, '.ui-check-stage.txt'), label + '\n'); } catch {}
        try {
          out = await wc.executeJavaScript(expr);
          const r = (out && out.R) || out || [];
          hover = out && out.hover;
          for (const it of (r || [])) {
            lines.push((it.ok ? 'PASS' : 'FAIL') + '  ' + it.name + (it.detail ? '   [' + it.detail + ']' : ''));
            if (!it.ok) fail++;
          }
          if (!(r || []).length && !(out && (out.wheel || out.hover))) {
            lines.push('FAIL  ' + label + '：没有产出断言（步骤可能提前返回）');
            fail++;
          }
        } catch (e) {
          lines.push('FAIL  ' + label + ' 注入失败: ' + String((e && e.message) || e).slice(0, 300));
          fail++;
        }
        if (hover) { // 真实鼠标移动触发 CSS :hover（脚本无法伪造），否则截图看不到 hover 才出现的控件
          try { wc.sendInputEvent({ type: 'mouseMove', x: hover.x, y: hover.y }); } catch {}
          await new Promise((r) => setTimeout(r, 150));
        }
        // 真实滚轮注入：合成(dispatchEvent)的 wheel 不触发原生滚动/缩放，必须用受信任输入
        // ⚠ 符号约定：Chromium 内部 WebMouseWheelEvent 的 deltaY 与 DOM WheelEvent 相反
        //   （内部正值 = 向上滚），sendInputEvent 收的是内部值 → 把 DOM 意图取反再发
        if (out && out.wheel && hover) {
          const w = out.wheel;
          const dy = -(w.deltaY || 0);
          const ev = {
            type: 'mouseWheel', x: hover.x, y: hover.y,
            deltaX: -(w.deltaX || 0), deltaY: dy,
            wheelTicksX: 0, wheelTicksY: Math.round(dy / 120),
            canScroll: true,
          };
          if (w.ctrl) ev.modifiers = ['control'];
          try {
            wc.sendInputEvent(ev);
            lines.push('     注入真实' + (w.ctrl ? ' Ctrl+' : ' ') + '滚轮：DOM 意图 deltaY=' + (w.deltaY || 0) + ' → 内部 ' + dy + ' @' + hover.x + ',' + hover.y);
          } catch (e) { lines.push('     滚轮注入失败: ' + String((e && e.message) || e).slice(0, 120)); }
          await new Promise((r) => setTimeout(r, 500));
        }
        if (shot) {
          try { lines.push('     截图 → ' + shot + ' (' + (await grab(shot)) + ' 字节)'); }
          catch (e) { lines.push('     截图失败: ' + String((e && e.message) || e).slice(0, 120)); }
        }
      };
      try {
        // ⚠ 项目列表存在真实 localStorage：先备份，自检结束原样还原（不破坏使用者的项目栏）
        origProjects = await wc.executeJavaScript('localStorage.getItem("myide-projects")');
        origRecent = await wc.executeJavaScript('localStorage.getItem("myide-recent-projects")');
        origAiOpen = await wc.executeJavaScript('localStorage.getItem("myide-ai-open")');
        origMdMode = await wc.executeJavaScript('localStorage.getItem("myide-md-mode")');
        origTransCfg = await wc.executeJavaScript('localStorage.getItem("myide-translate-cfg")');
        origGitUi = await wc.executeJavaScript('localStorage.getItem("myide-git-ui")');
        fx.writeFixtures(demo);
        const projects = fx.seedProjects(demo);
        // M3：hunk 级暂存的端到端夹具（真实独立小仓库 —— 绝不在 demo 本体上动 index）
        const hunkRepo = await fx.writeHunkFixture(demo);
        await wc.executeJavaScript(
          'localStorage.setItem("myide-projects", ' + JSON.stringify(JSON.stringify(projects.map((p) => ({ path: p })))) + '); true'
        );
        await wc.reload(); // 让 loadProjects/renderProjectBar 按 14 个项目重新初始化
        await new Promise((r) => wc.once('did-finish-load', r));
        await wc.executeJavaScript('(' + approvalProbe.renderer.toString() + ')()');
        await new Promise((r) => setTimeout(r, 1600));
        // 先进「无项目」的启动页（空状态）与外壳检查，再打开项目
        await run('启动页（空状态）', js(steps.emptyState), 'check-ui-0-empty-state.png');
        await run('外壳（图标/分组/状态栏）', js(steps.chrome), 'check-ui-0b-chrome.png');
        await wc.executeJavaScript('App.gitRefreshDelay = 0');
        await wc.executeJavaScript('App.setRoot(' + JSON.stringify(demo) + ')');
        await new Promise((r) => setTimeout(r, 900));

        await run('项目栏', js(steps.projectBar, demo), 'check-ui-1-projectbar.png');
        // 项目栏放大 3 倍细看：挤压 / 覆盖 / 截断这类问题全窗口截图看不清
        try { lines.push('     截图 → check-ui-1b-projectbar-x3.png (' + (await grab('check-ui-1b-projectbar-x3.png', { x: 0, y: 0, width: 1000, height: 40, scale: 3 })) + ' 字节)'); } catch {}
        await run('项目面板顶部工具条', js(steps.treeHead), 'check-ui-1a-treehead.png');
        await run('项目树：只看 Git 文件 + 状态固定色板', js(steps.treeGitOnly), 'check-ui-1x-git-only.png');
        await run('侧栏项目面板（取消上下分栏）', js(steps.sidePanelOnly, demo), 'check-ui-1l-side-panel.png');
        await run('提交面板', js(steps.commitPanel), 'check-ui-1c-commit-panel.png');
        await run('提交面板（PyCharm 复刻）', js(steps.commitPanelParity), 'check-ui-1d-commit-parity.png');
        await run('提交面板标题行（窄侧栏不竖排）+ 内嵌预览出口', js(steps.commitTitleLayout), 'check-ui-1n-commit-narrow.png');
        await run('提交面板标题行（收尾：关预览 / 还原侧栏宽度）', js(steps.commitTitleLayoutReset));
        // 提交窗口放大图：整窗截图里侧栏只有 340px、字号 13px 的元素根本看不清（文档/复盘要贴图）。
        // 同样按元素实际位置裁剪，不硬编码坐标。放在收尾步骤之后 = 拍的是「默认宽度 + 预览关」的常态。
        try {
          const gb = await wc.executeJavaScript(
            '(() => { const v = document.querySelector("#panel-git");'
            + ' if (!v) return null; const r = v.getBoundingClientRect();'
            + ' return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }; })()');
          if (gb && gb.width > 10) {
            const n = await grab('check-ui-1o-commit-zoom.png', { x: gb.x, y: gb.y, width: gb.width, height: gb.height, scale: 2 });
            lines.push('     截图 → check-ui-1o-commit-zoom.png (' + n + ' 字节，提交窗口 ' + gb.width + '×' + gb.height + ' @2x)');
          }
        } catch (e) { lines.push('     （提交窗口放大截图失败：' + String((e && e.message) || e).slice(0, 80) + '）'); }
        await run('Git 日志窗口（底部停靠 + 详情）', js(steps.gitLogWindow), 'check-ui-1p-gitlog.png');
        await run('Git 日志窗口（收尾：关掉）', js(steps.gitLogWindowClose));
        await run('M1 提交模型（已暂存只读分节 + 变更列表）', js(steps.m1CommitModel), 'check-ui-1q-m1-changelist.png');
        await run('M1 提交模型（收尾：清空变更列表）', js(steps.m1CommitModelCleanup));
        await run('原生 Git 后端（能力探测 + 设置页）', js(steps.gitBackend), 'check-ui-1r-git-backend.png');
        await run('原生 Git 后端（收尾：关设置）', js(steps.gitBackendClose));
        // M3：hunk 级部分暂存（夹具是独立小仓库，不动 demo 本体的 index）
        await run('M3 hunk 级部分暂存（双区差异 + 真实点击）', js(steps.m3Hunk, { repo: hunkRepo, demo: demo }), 'check-ui-1s-m3-hunk.png');
        await run('M3 hunk（收尾：撤销暂存 / 关面板 / 还原项目根）', js(steps.m3HunkCleanup, { repo: hunkRepo, demo: demo }));
        // M4：merge 冲突 → 操作条 → 冲突解决窗口 → 继续（独立夹具仓库，走真实 native git）
        const confRepo = await fx.writeConflictFixture(demo);
        await run('M4 merge 冲突与解决（操作条 + 三方对比）', js(steps.m4Conflict, { repo: confRepo, demo: demo }), 'check-ui-1t-m4-conflict.png');
        await run('M4 merge（收尾：继续完成合并 / 还原项目根）', js(steps.m4ConflictCleanup, { repo: confRepo, demo: demo }));
        await run('平铺视图（父目录列 + 文件名对齐）', js(steps.commitFlatView, { demo: demo }), 'check-ui-1v-flat-view.png');
        // 工具行放大图：13 个图标 @3x（用户报过"+ / − 代表展开"这种语义问题，留一张能看清的图）
        try {
          const barBox = await wc.executeJavaScript(`(() => {
            const b = document.querySelector('#cd-files .git-cp-bar');
            if (!b) return null;
            const r = b.getBoundingClientRect();
            return { x: Math.max(0, Math.floor(r.left)), y: Math.max(0, Math.floor(r.top)), width: Math.ceil(r.width), height: Math.ceil(r.height) };
          })()`);
          if (barBox && barBox.width > 0) {
            const n = await grab('check-ui-1w-toolbar-icons.png', Object.assign({ scale: 3 }, barBox));
            lines.push('     截图 → check-ui-1w-toolbar-icons.png (' + n + ' 字节)');
          }
        } catch {}
        await run('平铺视图（收尾：切回按目录）', js(steps.commitFlatViewReset));
        // M5：提交前检查 + Sign-off / 作者（不跑真实 lint，用 echo / exit 4 证明执行器通了）
        await run('M5 提交前检查 + Sign-off / 作者', js(steps.m5PreCommit, { demo: demo }), 'check-ui-1u-m5-precommit.png');
        await run('M5 提交前检查（收尾：还原配置 / 签名 / 作者）', js(steps.m5PreCommitCleanup, { demo: demo }));
        await run('侧栏字号缩放', js(steps.toolFontScale), 'check-ui-1e-tool-font.png');
        await run('大纲（PyCharm Structure）', js(steps.outlineStructure, demo), 'check-ui-1f-outline.png');
        // 搜索侧栏折叠锚点：这条只能在真实窗口里跑（jsdom 无布局，getBoundingClientRect 恒 0，
        // 之前在 dom 测试里把 scrollTop 固定在 0 得出的「不动」是假通过）。
        await run('搜索侧栏：折叠上方分组不推动视口', js(steps.searchFoldAnchor, demo), 'check-ui-1y-search-fold.png');
        await run('AI 助手（内容整理定位）', js(steps.aiAssistant, demo), 'check-ui-1g-ai-panel.png');
        // 底部输入区放大图：尺寸刻度（chip / 输入框 / 发送按钮）这类问题整窗截图根本看不清，
        // 用户自己也是放大截图才发现的。按元素实际位置裁剪，别硬编码坐标。
        try {
          const br = await wc.executeJavaScript(
            '(() => { const v = document.querySelector("#ai-panel .ai-input-bar");'
            + ' if (!v) return null; const r = v.getBoundingClientRect();'
            + ' return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }; })()');
          if (br && br.width > 10) {
            const n = await grab('check-ui-1k-ai-bottom-x3.png', { x: br.x, y: br.y, width: br.width, height: br.height, scale: 3 });
            lines.push('     截图 → check-ui-1k-ai-bottom-x3.png (' + n + ' 字节，输入区 ' + br.width + '×' + br.height + ' @3x)');
          }
        } catch (e) { lines.push('     （底部放大截图失败：' + String((e && e.message) || e).slice(0, 80) + '）'); }
        await run('AI 面板：说一句话改文档（完整流程）', js(steps.aiPanelFlow, demo), 'check-ui-1h-ai-flow.png');
        await run('AI 面板：把这一处改回去', js(steps.aiPanelUndo, demo), 'check-ui-1h2-ai-undone.png');
        await run('AI 面板：拖文件进面板 + 授权记忆', js(steps.aiDropAndPerm, demo), 'check-ui-1i-ai-drop-perm.png');
        await run('AI 助手能力对齐', js(steps.aiParityUi, demo), 'check-ui-1j-ai-parity.png');
        await run('图片缩放', js(steps.imageViewer, demo), 'check-ui-2-image-zoom.png');
        await run('真实滚轮 → 画面滚动', js(steps.imageWheelScrollCheck), 'check-ui-2b-image-wheel-scrolled.png');
        await run('注入真实 Ctrl+滚轮', js(steps.imageWheelInject, true));
        await run('真实 Ctrl+滚轮 → 缩放', js(steps.imageWheelZoomCheck));
        await run('图片全屏（打开）', js(steps.imageFullscreenOpen), 'check-ui-3-image-fullscreen.png');
        await run('图片全屏（关闭）', js(steps.imageFullscreenClose));
        await run('mermaid 预览', js(steps.mermaidPreviewStatic, demo), 'check-ui-4-mermaid-preview.png');
        await run('mermaid 预览全屏', js(steps.mermaidPreviewFs), 'check-ui-5-mermaid-preview-fs.png');
        await run('mermaid 预览全屏（关闭）', js(steps.mermaidFsClose));
        await run('mermaid Live', js(steps.mermaidLiveStatic, demo), 'check-ui-6-mermaid-live.png');
        await run('mermaid Live 全屏', js(steps.mermaidLiveFs), 'check-ui-7-mermaid-live-fs.png');
        await run('mermaid Live 全屏（关闭）', js(steps.mermaidFsClose));
        // 放最后：这一步故意把主题留在酒红上，产物截图就是它的实际观感
        await run('长行换行（正文列内折行）', js(steps.textWrapping, demo), 'check-ui-10-wrap.png');
        await run('翻译弹窗（居中 / 可自填 / 未选中也能弹）', js(steps.translateDialog), 'check-ui-7b-translate.png');
        await run('翻译弹窗（Esc / ✕ 关闭）', js(steps.translateDialogClose));
        await run('同屏 accent 强焦点普查（截图用）', js(steps.focusCensus), 'check-ui-1m-focus.png');
        await run('主题：石墨（中性黑灰 + 玫瑰红强调）', js(steps.themeGraphite), 'check-ui-9-theme-graphite.png');
        // 最后一步：把主题留在「深红」上，截图就是它的实际观感
        await run('主题：深红回退（暖调）', js(steps.themeCrimsonRevert), 'check-ui-9b-theme-crimson.png');
        // 放最后一步：它故意收起 AI 助手（编辑区变宽）并留在深红主题上，产物截图就是这个状态。
        // 同时把窗口临时加宽到 1600×900 —— 用户反馈的场景是 1800+ 宽的窗口，1380 宽时编辑区
        // 只有 962，"正文列收窄"看不出效果。截图后窗口即关闭，不需要还原。
        try {
          if (win && win.setContentSize) win.setContentSize(1600, 900);
          await new Promise((r) => setTimeout(r, 900));
        } catch {}
        await run('正文阅读版式（收窄后，截图用）', js(steps.mdReading, demo), 'check-ui-8-md-reading.png');
      } catch (e) {
        lines.push('致命: ' + String((e && e.stack) || e).slice(0, 800));
        fail++;
      }
      // 还原 localStorage 与测试素材
      try {
        await wc.executeJavaScript(origProjects == null
          ? 'localStorage.removeItem("myide-projects"); true'
          : 'localStorage.setItem("myide-projects", ' + JSON.stringify(origProjects) + '); true');
        await wc.executeJavaScript(origRecent == null
          ? 'localStorage.removeItem("myide-recent-projects"); true'
          : 'localStorage.setItem("myide-recent-projects", ' + JSON.stringify(origRecent) + '); true');
        for (const [key, val] of [['myide-ai-open', origAiOpen], ['myide-md-mode', origMdMode], ['myide-translate-cfg', origTransCfg], ['myide-git-ui', origGitUi]]) {
          await wc.executeJavaScript(val == null
            ? 'localStorage.removeItem(' + JSON.stringify(key) + '); true'
            : 'localStorage.setItem(' + JSON.stringify(key) + ', ' + JSON.stringify(val) + '); true');
        }
      } catch {}
      clearTimeout(watchdog);
      try { fs.unlinkSync(path.join(__dirname, '.ui-check-boot.txt')); } catch {}
      try { fx.cleanFixtures(demo); } catch {}
      const skipN = lines.filter((l) => l.indexOf('SKIP') === 0).length;
      lines.push('UI CHECK: ' + (lines.filter((l) => l.indexOf('PASS') === 0).length) + ' 通过 / ' + fail + ' 失败'
        + (skipN ? '（' + skipN + ' 项因 headless 跳过）' : ''));
      try {
        const shots = fs.readdirSync(__dirname).filter((f) => /^check-ui-.*\.png$/.test(f));
        lines.push('产出截图: ' + (shots.length ? shots.join(', ') : '（无）'));
      } catch {}
      try { fs.rmSync(path.join(__dirname, '.ui-check-stage.txt'), { force: true }); } catch {}
      try {
        const prof = app.getPath('userData');
        if (/myide-ui-check-/.test(prof)) fs.rmSync(prof, { recursive: true, force: true }); // 临时 profile 用完即删
      } catch {}
      fs.writeFileSync(path.join(__dirname, 'check-ui-out.txt'), lines.join('\n') + '\n');
      app.exit(fail ? 1 : 0);
    });
  }
});

const launchExit = require('./src/main/launch/launch-exit').createExitCoordinator({ app, service: launchService, dialog,
  getWindow: () => mainWindow, beforeQuit: () => Promise.all([DSH.dispose(),CODEX.dispose(),CODEX_CLI.dispose(),ANTIGRAVITY.dispose(),antigravityBridge.dispose?.(),shieldDecrypt.dispose()]), report: result => LOG('退出未确认: ' + JSON.stringify(result)) });
process.on('uncaughtException', (e) => { if (e && e.code === 'EPIPE') return; LOG('MAIN CRASH: ' + (e && e.stack || e)); if (SMOKE) app.exit(1); });
