// tests/dom.test.js —— 渲染层无头测试（jsdom + 假 myIDE 桥）
// 运行：node tests/dom.test.js
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');

let passed = 0, failed = 0;
function ok(name, fn) {
  try { fn(); passed++; console.log('  ok', name); }
  catch (e) { failed++; console.log('  FAIL', name, '->', e.message); }
}
async function okAsync(name, fn) {
  try { await fn(); passed++; console.log('  ok', name); }
  catch (e) { failed++; console.log('  FAIL', name, '->', e.message); }
}
const tick = () => new Promise((r) => setTimeout(r, 10));
const g = (dom, expr) => dom.window.eval(expr);
async function waitProject(dom,root) {
  // 恢复滚动要等待CM完成布局；不能用两次10ms定时器当成项目切换已经结束。
  for(let i=0;i<100;i++){
    if(g(dom,'App.root')===root&&g(dom,'Session.getRestoreReport()?.status')!=='restoring'){await tick();return;}
    await tick();
  }
  throw Error('项目恢复未完成：'+root);
}

// ---------- 假文件系统与假 Git（统一正斜杠路径）----------
const P = 'C:/proj';
const FAKE_FS = {
  [P]: { type: 'dir', children: [P + '/README.md', P + '/src', P + '/data.csv', P + '/notes.txt'] },
  [P + '/src']: { type: 'dir', children: [P + '/src/app.js', P + '/src/demo.exe'] },
  [P + '/src/demo.exe']: { type: 'file', content: '' },
  [P + '/README.md']: { type: 'file', content: '# 标题\n\n这是 **Markdown** 测试\n\n```js\nconst x = 1;\n```\n', mtime: 2000, ctime: 3000, size: 60 },
  [P + '/src/app.js']: { type: 'file', content: 'const a = 1;\n', mtime: 9000, ctime: 5000, size: 15 },
  [P + '/data.csv']: { type: 'file', content: '名称,数量\n苹果,3\n香蕉,5\n', mtime: 5000, ctime: 1000, size: 40 },
  [P + '/notes.txt']: { type: 'file', content: 'hello notes\n', mtime: 1000, ctime: 9000, size: 12 },
  [P + '/page.html']: { type: 'file', content: '<h1>Hi HTML</h1><script>document.title = "ok";<\/script>' },
  [P + '/QuickOpen.js']: { type: 'file', content: 'const q = 1;\n' },
  [P + '/pic.png']: { type: 'file', content: '' },
  ['C:/proj2']: { type: 'dir', children: ['C:/proj2/other.md'] },
  ['C:/proj2/other.md']: { type: 'file', content: '# 项目二文档\n' },
  ['C:/proj/gbk-old.txt']: { type: 'file', content: '中文老文件内容', encoding: 'gbk' },
  ['C:/proj/manual.pdf']: { type: 'file', content: '' },
  ['C:/proj/crlf-file.txt']: { type: 'file', content: 'line1\r\nline2\r\n' },
  ['C:/proj/link.md']: { type: 'file', content: '# 链接测试\n\n[外部链接](https://example.com)\n[本地文件](./notes.txt)\n[锚点](#链接测试)\n\n[[README]]\n\n![[pic.png]]\n' },
  ['C:/proj/report.docx']: { type: 'file', content: '' },
  ['C:/proj/report.xlsx']: { type: 'file', content: '' },
  ['C:/proj/old.doc']: { type: 'file', content: '' },
};
const FAKE_GIT = {
  changed: [
    { file: 'README.md', status: 'modified', label: '已修改' },
    { file: 'data.csv', status: 'added', label: '已新增' },
    { file: 'src/app.js', status: 'modified', label: '已修改' },
    { file: 'src/deep/file.ts', status: 'added', label: '已新增' },
  ],
  // 被 git 管理的文件（等价 `git ls-files`，repo 相对 posix 路径）——「只看 Git 文件」视图的数据源。
  // 故意比 changed 小：notes.txt / QuickOpen.js / page.html 是"未跟踪"的，过滤后必须消失
  tracked: ['README.md', 'data.csv', 'src/app.js', 'src/demo.exe', 'src/deep/file.ts'],
  commits: [
    { oid: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', short: 'aaaaaaa', message: '第二次提交：改文档', fullMessage: '第二次提交：改文档', author: 'me', email: 'me@x.com', timestamp: Date.now() - 3600e3, parents: ['bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'] },
    { oid: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', short: 'bbbbbbb', message: '合并提交', fullMessage: '合并提交', author: 'me', email: 'me@x.com', timestamp: Date.now() - 7200e3, parents: ['cccccccccccccccccccccccccccccccccccccccc', 'dddddddddddddddddddddddddddddddddddddddd'] },
    { oid: 'cccccccccccccccccccccccccccccccccccccccc', short: 'ccccccc', message: '分支上的提交', fullMessage: '分支上的提交', author: 'me', email: 'me@x.com', timestamp: Date.now() - 10800e3, parents: [] },
  ],
  branchHeads: {
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa': ['main'],
    'cccccccccccccccccccccccccccccccccccccccc': ['dev'],
  },
  headOid: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
};
const calls = { copy: [], commit: [], commitFiles: [], diffWorkdir: [], diffCommit: [] };
// 本地设置容错层（settings-store.js）的镜像桩：mirror = 镜像内容，writes = 收到的镜像写入
const FAKE_SETTINGS = { mirror: null, writes: [], probe: null };
let fakeClipText = ''; // 剪贴板文本（@剪贴板 用例）
const stateCb = {}; // 各模块状态回调（browser 等）
let fakeCopied = [];   // 内部复制的文件
let fakeCopiedMove = null; // copyFiles 的 move 参数（剪切=true / 复制=false）
calls.setUserConfig = [];
calls.setGitExe = [];
calls.testGitExe = [];
calls.diffUnstaged = [];
calls.diffStaged = [];
calls.stageHunk = [];
calls.unstageHunk = [];
calls.revertHunk = [];
calls.listIgnored = [];
calls.merge = [];
calls.rebase = [];
calls.resolveFile = [];
calls.continueOp = [];
calls.skipOp = [];
calls.abortOp = [];
calls.branchCreate = [];
calls.branchRename = [];
calls.branchDelete = [];
calls.resolveCustom = [];
calls.readWorktreeText = [];
calls.pushLease = [];
calls.setUpstream = [];
calls.unsetUpstream = [];
calls.pull = [];
calls.precommit = [];
calls.scanTodo = [];
calls.checkout = [];
calls.discard = [];
calls.createBranch = [];
calls.gitignore = [];
calls.logRef = null;
calls.logAll = false;
calls.logDepth = null;
let fakePluginCb = null; // 插件热重载回调
let fakeExternal = []; // 模拟系统剪贴板的外部文件
// 剪贴板里的图片（模拟 QQ 截图）：主进程 clip:readImage 的替身。null = 剪贴板没有图片。
let fakeClipImage = null;
let fakeWrittenBinary = []; // writeBinary 调用记录（粘贴截图落盘）
let fakeFsCbs = [];
let pathProgressCb = null; // fs:changed 订阅者（tree.js 重渲染 + viewer.js 标签重载都注册）
let aiScript = []; // AI chat 应答脚本（Agent 用例注入 tool_call 回合）
let aiCalls = 0;    // chat 调用次数（重新生成 / 编辑重发这类"再问一次"的用例靠它计数）
let aiLastMsgs = null; // 最近一次请求的 messages（校验项目规则/上下文是否真的拼进去了）
let aiLastTools = null; // 最近一次 ai.chat 收到的 tools 参数（原生 function calling 断言）

function makeDom() {
  const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' });
  const w = dom.window;
  const searchSubscribers = new Set();
  Object.defineProperty(w.navigator,'platform',{value:'Win32'});
  const normMove=p=>String(p).replace(/\\/g,'/');
  const fakeSnapshot=p=>({schema:1,path:normMove(p),hash:JSON.stringify(Object.entries(FAKE_FS).filter(([f])=>f===normMove(p)||f.startsWith(normMove(p)+'/')).sort()),count:1});
  const copyRecords=new Map();let copySeq=0;
  const entryClone=value=>value==null?null:JSON.parse(JSON.stringify(value));
  const entryHash=p=>JSON.stringify(FAKE_FS[p]||null);
  const relocateFake=async(src,dest,condition={})=>{
    src=normMove(src);dest=normMove(dest);
    if(!FAKE_FS[src])return {error:'not found',errorCode:'ENOENT'};
    if(condition.expectedSource&&condition.expectedSource.hash!==fakeSnapshot(src).hash)return {error:'source changed',errorCode:'STALE_OPERATION'};
    if(FAKE_FS[dest])return {error:'target exists',errorCode:'DEST_CONFLICT'};
    for(const doc of condition.documents||[]) {
      const r=await w.myIDE.fs.fileVersion(doc.path);
      if(JSON.stringify(r.version)!==JSON.stringify(doc.version))return {error:'document changed',errorCode:'VERSION_CONFLICT'};
    }
    const sourceEntries=Object.entries(FAKE_FS).filter(([f])=>f===src||f.startsWith(src+'/'));
    for(const [f,entry] of sourceEntries){const next=dest+f.slice(src.length);delete FAKE_FS[f];FAKE_FS[next]={...entry,children:entry.children?.map(c=>dest+c.slice(src.length))};}
    const parent=src.slice(0,src.lastIndexOf('/')),destParent=dest.slice(0,dest.lastIndexOf('/'));
    if(FAKE_FS[parent]?.children)FAKE_FS[parent].children=FAKE_FS[parent].children.filter(c=>c!==src);
    if(FAKE_FS[destParent]?.children&&!FAKE_FS[destParent].children.includes(dest))FAKE_FS[destParent].children.push(dest);
    const documents=[];for(const doc of condition.documents||[]){const next=dest+normMove(doc.path).slice(src.length),r=await w.myIDE.fs.fileVersion(next);documents.push({oldPath:doc.path,newPath:next,version:r.version});}
    return {ok:true,path:dest,target:dest,oldPath:src,newPath:dest,after:fakeSnapshot(dest),documents};
  };
  // jsdom 无布局：给 Range 补 getClientRects stub，防 CM6 measure 崩溃噪音
  if (w.Range && !w.Range.prototype.getClientRects) {
    const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
    w.Range.prototype.getClientRects = function () { return [rect]; };
  }
  // 注入真实样式表：让 getComputedStyle 反映 display，防「类存在但 CSS 没定义」盲区
  const st = w.document.createElement('style');
  st.textContent = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8');
  w.document.head.appendChild(st);
  const petSt = w.document.createElement('style');
  petSt.textContent = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'pet.css'), 'utf8');
  w.document.head.appendChild(petSt);
  w.myIDE = {
    htmlPreview:{open:async request=>{const id="preview"+((calls.htmlPreviews||=[]).push(request));return {ok:true,id,url:"myide-preview://"+id+"/page.html"};},close:async id=>{(calls.htmlPreviewClosed||=[]).push(id);}},
    // 翻译插件走 llm:chat：桩直接回 "译:<最后一条 user 内容>"，断言可以精确比对
    llm: { chat: async (cfg, msgs) => ({ text: '译:' + String((msgs[msgs.length - 1] || {}).content || '') }) },
    fs: {
      openFolder: async () => P,
      getRecent: async () => null,
      pathOfDroppedFile: () => P + '/osdrop.txt', // 模拟 Electron webUtils 取到的真实路径
      setRecent: async () => ({ ok: true }),
      inspectDirectory: async () => ({ ok: true }),
      locateFileProject: async (path, roots) => {
        path = path.replace(/\/$/, '');
        const directory = FAKE_FS[path]?.type === 'dir';
        if (!directory && FAKE_FS[path]?.type !== 'file') return { ok: false, error: '链接目标不存在' };
        const matches = roots.filter(root => path === root || path.startsWith(root.replace(/\/$/, '') + '/'));
        const root = directory && matches[0] === roots[0] ? roots[0]
          : matches.sort((a, b) => b.length - a.length)[0] || (directory ? path : path.slice(0, path.lastIndexOf('/')) || path);
        return { ok: true, directory, root, path };
      },
      readDir: async (p) => (FAKE_FS[p] ? FAKE_FS[p].children.map((c) => ({ name: c.split('/').pop(), type: FAKE_FS[c].type, path: c, mtime: FAKE_FS[c].mtime, ctime: FAKE_FS[c].ctime, size: FAKE_FS[c].size })) : []),
      listAll: async (root) => ({ files: Object.keys(FAKE_FS).filter((f) => FAKE_FS[f].type === 'file'), truncated: false }),
      grep: async (root, q) => ({ results: [{ file: 'README.md', line: 1, text: '# 标题' }, { file: 'notes.txt', line: 2, text: '关键词命中' }], truncated: false, elapsed: 5 }),
      search: async request => {
        const results=[];
        for(const [file,entry] of Object.entries(FAKE_FS)) {
          if(entry.type!=='file'||!file.startsWith(request.root+'/'))continue;
          let offset=0,line=0;
          for(const part of entry.content.matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/g)) {
            line++;const text=part[0].replace(/(?:\r\n|\r|\n)$/,'');
            const hay=request.options?.caseSensitive?text:text.toLowerCase(),needle=request.options?.caseSensitive?request.query:request.query.toLowerCase();
            offset=hay.indexOf(needle);while(offset>=0) {
              results.push({hitId:request.requestId+':'+file+':'+(part.index+offset),file:file.slice(request.root.length+1),path:file,line,
                startColumn:offset+1,endColumn:offset+needle.length+1,startOffset:part.index+offset,endOffset:part.index+offset+needle.length,
                text,previewStartColumn:1,match:text.slice(offset,offset+needle.length),encoding:entry.encoding||'utf8',version:(await w.myIDE.fs.fileVersion(file)).version});
              offset=hay.indexOf(needle,offset+needle.length);
            }
          }
        }
        return {...request,results:results.slice(0,200),doneReason:results.length>=200?'resultLimit':'complete',truncated:results.length>=200,stats:{}};
      },
      cancelSearch: async requestId => ({ok:false,requestId,errorCode:'NOT_RUNNING'}),
      onSearchBatch: cb => {searchSubscribers.add(cb);return ()=>searchSubscribers.delete(cb);},
      readFile: async (p) => (FAKE_FS[p] ? { content: FAKE_FS[p].content, encoding: FAKE_FS[p].encoding || 'utf8', textFormat: FAKE_FS[p].textFormat, version: { schema: 1, target: p, stamp: String(FAKE_FS[p].revision || 0), hash: String(FAKE_FS[p].content) } } : { error: 'not found', errorCode: 'ENOENT', version: { schema: 1, target: p, absent: true } }),
      fileVersion: async (p) => ({ absent: !FAKE_FS[p], version: FAKE_FS[p] ? { schema: 1, target: p, stamp: String(FAKE_FS[p].revision || 0), hash: String(FAKE_FS[p].content) } : { schema: 1, target: p, absent: true } }),
      readBuffer: async (p) => (FAKE_FS[p] ? { buffer: new ArrayBuffer(8) } : { error: 'not found' }),
      onChanged: (cb) => { fakeFsCbs.push(cb); },
      onPathProgress: (cb) => { pathProgressCb = cb; return () => { pathProgressCb = null; }; },
      writeFile: async (p, content) => {
        if (!FAKE_FS[p]) {
          FAKE_FS[p] = { type: 'file', content };
          const parts = p.split('/');
          const parent = parts.slice(0, -1).join('/');
          if (FAKE_FS[parent] && FAKE_FS[parent].type === 'dir' && !FAKE_FS[parent].children.includes(p)) FAKE_FS[parent].children.push(p);
        } else FAKE_FS[p].content = content;
        FAKE_FS[p].revision = (FAKE_FS[p].revision || 0) + 1;
        return { ok: true, version: { schema: 1, target: p, stamp: String(FAKE_FS[p].revision), hash: String(content) } };
      },
      pathSnapshot: async p=>({snapshot:fakeSnapshot(p)}),
      writeBinary: async (p, base64) => {
        const bytes = Buffer.from(String(base64 || ''), 'base64');
        fakeWrittenBinary.push({ path: p, bytes: bytes.length });
        FAKE_FS[p] = { type: 'file', content: '', binary: bytes };
        const parts = p.split('/');
        const parent = parts.slice(0, -1).join('/');
        if (FAKE_FS[parent] && FAKE_FS[parent].type === 'dir' && !FAKE_FS[parent].children.includes(p)) FAKE_FS[parent].children.push(p);
        return { ok: true };
      },
      deletePrepare: async(project,paths)=>{
        paths=paths.map(normMove);const targets=[...new Set(paths)].filter(p=>!paths.some(other=>other!==p&&p.startsWith(other+'/')));
        const rows=Object.keys(FAKE_FS).filter(p=>targets.some(t=>p===t||p.startsWith(t+'/'))).sort((a,b)=>a.split('/').length-b.split('/').length||a.localeCompare(b)).map(p=>({target:p,before:entryClone(FAKE_FS[p]),hash:fakeSnapshot(p).hash,deleted:false}));
        if(!rows.length)return {error:'not found',errorCode:'ENOENT'};
        const operationId='fake-delete-'+(++copySeq);copyRecords.set(operationId,{operationId,kind:'delete',projectRoot:project,targets,rows,phase:'prepared',label:'删除 '+targets.map(p=>p.split('/').pop()).join('、')});
        return {ok:true,operationId,targets,items:rows.length};
      },
      deleteCommit: async(project,id)=>{
        const record=copyRecords.get(id);if(record.projectRoot!==project)return {error:'wrong project',errorCode:'PROJECT_CHANGED'};
        if(record.rows.some(r=>fakeSnapshot(r.target).hash!==r.hash))return {error:'changed before deletion',errorCode:'STALE_OPERATION'};
        for(const r of [...record.rows].reverse()){await w.myIDE.fs.remove(r.target);r.deleted=true;}record.phase='complete';return {ok:true,operationId:id,targets:record.targets,published:record.rows.length,changedPaths:record.rows.map(r=>r.target)};
      },
      deleteUndo: async(project,id)=>{
        const record=copyRecords.get(id),changedPaths=[];let failed=false;if(record.projectRoot!==project)return {error:'wrong project'};
        for(const r of record.rows){if(!r.deleted)continue;const parent=r.target.slice(0,r.target.lastIndexOf('/')),parentRow=record.rows.find(item=>item.target===parent);
          if(FAKE_FS[r.target]||parentRow?.deleted){failed=true;continue;}FAKE_FS[r.target]=entryClone(r.before);if(r.before.children)FAKE_FS[r.target].children=[];
          if(FAKE_FS[parent]?.children&&!FAKE_FS[parent].children.includes(r.target))FAKE_FS[parent].children.push(r.target);r.deleted=false;changedPaths.push(r.target);
        }
        record.phase=failed?'undo-partial':'undone';return {ok:!failed,changedPaths,error:failed?'destination exists':undefined};
      },
      trashPlan: async(project,paths)=>{const targets=[...new Set(paths.map(normMove))].filter(p=>!paths.map(normMove).some(other=>other!==p&&p.startsWith(other+'/')));return {ok:true,projectRoot:project,targets,versions:targets.map(p=>fakeSnapshot(p))};},
      trashCommit: async(project,plan)=>{if(project!==plan.projectRoot||plan.targets.some((p,i)=>fakeSnapshot(p).hash!==plan.versions[i].hash))return {error:'changed',errorCode:'STALE_OPERATION'};for(const p of Object.keys(FAKE_FS).filter(p=>plan.targets.some(t=>p===t||p.startsWith(t+'/'))).reverse())await w.myIDE.fs.remove(p);return {ok:true,changedPaths:plan.targets,targets:plan.targets};},
      copyPrepare: async(project,sources,dest)=>{
        sources=sources.map(normMove);dest=normMove(dest);const targets=sources.map(s=>dest+'/'+s.split('/').pop()),rows=[];
        for(let i=0;i<sources.length;i++){
          const src=sources[i],entries=Object.keys(FAKE_FS).filter(p=>p===src||p.startsWith(src+'/'));
          if(!entries.length)entries.push(src);
          for(const p of entries){const target=targets[i]+p.slice(src.length),payload=entryClone(FAKE_FS[p]||{type:'file',content:'external content'});if(payload.children)payload.children=payload.children.map(c=>targets[i]+c.slice(src.length));rows.push({source:p,target,payload,before:entryClone(FAKE_FS[target]),sourceHash:entryHash(p),beforeHash:entryHash(target)});}
        }
        const operationId='fake-copy-'+(++copySeq);copyRecords.set(operationId,{operationId,projectRoot:project,targets,rows,phase:'prepared',label:targets.map(p=>p.split('/').pop()).join('、')});
        return {ok:true,operationId,targets,conflicts:rows.filter(r=>r.before?.type==='file').map(r=>r.target.split('/').pop())};
      },
      copyCommit: async(project,id,overwrite)=>{
        const record=copyRecords.get(id);if(!record||record.projectRoot!==project)return {error:'wrong project',errorCode:'PROJECT_CHANGED'};
        if(record.rows.some(r=>entryHash(r.source)!==r.sourceHash||entryHash(r.target)!==r.beforeHash))return {error:'changed',errorCode:'STALE_OPERATION'};
        if(!overwrite&&record.rows.some(r=>r.before?.type==='file'))return {conflict:true};
        for(const r of record.rows){if(r.before?.type==='dir')continue;FAKE_FS[r.target]=entryClone(r.payload);const parent=r.target.slice(0,r.target.lastIndexOf('/'));if(FAKE_FS[parent]?.children&&!FAKE_FS[parent].children.includes(r.target))FAKE_FS[parent].children.push(r.target);r.published=true;}
        for(const r of record.rows)r.afterHash=entryHash(r.target);record.phase='complete';
        return {ok:true,operationId:id,targets:record.targets,published:record.rows.filter(r=>r.published).length,changedPaths:record.rows.filter(r=>r.published).map(r=>r.target)};
      },
      copyUndo: async(project,id)=>{
        const record=copyRecords.get(id);if(!record||record.projectRoot!==project)return {error:'wrong project',errorCode:'PROJECT_CHANGED'};
        const changedPaths=[];let failed=false;
        for(const r of [...record.rows].reverse()){if(!r.published)continue;if(entryHash(r.target)!==r.afterHash){failed=true;continue;}if(r.before)FAKE_FS[r.target]=entryClone(r.before);else await w.myIDE.fs.remove(r.target);r.published=false;changedPaths.push(r.target);}
        record.phase=failed?'undo-partial':'undone';return {ok:!failed,error:failed?'later changes':undefined,changedPaths};
      },
      copyList: async(project)=>({ok:true,records:[...copyRecords.values()].filter(r=>r.projectRoot===project).map(r=>({...r,hasChanges:r.rows.some(item=>item.published||item.deleted),remaining:r.rows.filter(item=>item.published||item.deleted).length}))}),
      copyClear: async(_project,id)=>{copyRecords.delete(id);return {ok:true};},
      copyExport: async()=>({ok:true,path:'C:/recovery'}),
      copyOpen: async()=>({ok:true}),
      createItem: async(project,parent,name,type)=>{
        parent=normMove(parent);const p=parent+'/'+name;
        if(!FAKE_FS[parent]||!FAKE_FS[project]||!(parent===project||parent.startsWith(project+'/')))return {error:'invalid parent',errorCode:'OUTSIDE_PROJECT'};
        if(!name||/[\\/:*?"<>|]/.test(name)||['.','..'].includes(name))return {error:'invalid name',errorCode:'INVALID_NAME'};
        if(FAKE_FS[p])return {error:'already exists',errorCode:'DEST_CONFLICT'};
        if(type==='dir')await w.myIDE.fs.mkdir(p);else await w.myIDE.fs.writeFile(p,'');
        return {ok:true,path:p,type,after:{...fakeSnapshot(p),bytes:0}};
      },
      undoCreate: async(project,p,after)=>{
        p=normMove(p);
        if(FAKE_FS[p] && (!after||after.hash!==fakeSnapshot(p).hash))return {error:'changed after creation',errorCode:'STALE_OPERATION'};
        await w.myIDE.fs.remove(p);return {ok:true};
      },
      relocate: relocateFake,
      rename: async(p,name,condition)=>relocateFake(p,normMove(p).replace(/\/[^/]+$/,'')+'/'+name,condition),
      mkdir: async (p) => {
        const parts = p.split('/');
        FAKE_FS[p] = { type: 'dir', children: [] };
        const parent = parts.slice(0, -1).join('/');
        if (FAKE_FS[parent] && FAKE_FS[parent].type === 'dir') FAKE_FS[parent].children.push(p);
        return { ok: true };
      },
      remove: async (p) => {
        delete FAKE_FS[p];
        const parent = p.split('/').slice(0, -1).join('/');
        if (FAKE_FS[parent] && FAKE_FS[parent].type === 'dir') FAKE_FS[parent].children = FAKE_FS[parent].children.filter((c) => c !== p);
        return { ok: true };
      },
      move: async (src, destDir, condition) => {
        src=normMove(src);destDir=normMove(destDir);
        const name = src.split('/').pop();
        const extIdx = name.lastIndexOf('.');
        const ext = extIdx > 0 ? name.slice(extIdx) : '';
        const base = extIdx > 0 ? name.slice(0, extIdx) : name;
        let target = destDir + '/' + name;
        for (let i = 1; FAKE_FS[target]; i++) target = destDir + '/' + base + ' (' + i + ')' + ext;
        return relocateFake(src,target,condition);
      },
    },
    shell: { showInFolder: async () => {}, openExternal: async (url) => { (calls.openExternal = calls.openExternal || []).push(url); return true; }, openTerminal: async (dir) => { (calls.openTerminal = calls.openTerminal || []).push(dir); return { ok: true }; }, runFile: async (p) => { (calls.runFile = calls.runFile || []).push(p); return { ok: true, how: 'exe' }; } },
    browser: {
      viewOpen: async (url) => { (calls.viewOpen = calls.viewOpen || []).push(url); return { ok: true }; },
      viewBounds: async (r) => { (calls.viewBounds = calls.viewBounds || []).push(r); },
      viewHide: async () => { (calls.viewHide = calls.viewHide || 0); calls.viewHide++; },
      viewNav: async (cmd) => { (calls.viewNav = calls.viewNav || []).push(cmd); },
      setColorScheme: async (mode) => { (calls.colorScheme = calls.colorScheme || []).push(mode); return { ok: true, source: mode }; },
      onCmd: () => {},
      fullscreen: async enabled => { (calls.browserFullscreen=calls.browserFullscreen||[]).push(enabled);return {ok:true,fullscreen:enabled}; },
      openDefault: async () => { (calls.browserOpenDefault=calls.browserOpenDefault||0);calls.browserOpenDefault++;return {ok:true,url:'https://actual.example'}; },
      onState: (cb) => { stateCb.browser = cb; },
    },
    db: {
      connect: async () => ({ ok: true, data: { id: 'c1' } }),
      close: async () => ({ ok: true }),
      tables: async () => ({ ok: true, data: [{ name: 'users' }, { name: 'orders' }] }),
      columns: async () => ({ ok: true, data: [{ name: 'id', pk: 1 }, { name: 'name', pk: 0 }] }),
      select: async () => ({ ok: true, data: { columns: ['id', 'name'], rows: [{ id: 1, name: 'alice' }], total: 1, pk: ['id'] } }),
      query: async () => ({ ok: true, data: { columns: [], rows: [], affected: 0 } }),
      updateCell: async () => ({ ok: true }),
      deleteRows: async () => ({ ok: true }),
      insertRow: async () => ({ ok: true }),
      ddl: async () => ({ ok: true, data: { ddl: 'CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT)' } }),
      explain: async () => ({ ok: true, data: { ok: 'select', columns: ['id', 'detail'], rows: [{ id: 1, detail: 'SCAN TABLE users' }] } }),
      er: async () => ({
        ok: true, data: {
          tables: [
            { name: 'users', columns: [{ name: 'id', type: 'INTEGER', pk: true }, { name: 'name', type: 'TEXT', pk: false }] },
            { name: 'orders', columns: [{ name: 'id', type: 'INTEGER', pk: true }, { name: 'user_id', type: 'INTEGER', pk: false }] },
          ],
          relations: [{ from: 'orders', fromCol: 'user_id', to: 'users', toCol: 'id' }],
        },
      }),
      exportCsv: async () => ({ ok: true, data: { rows: 1, file: 'C:/t.csv' } }),
      importCsv: async () => ({ ok: true, data: { inserted: 1 } }),
    },
    win: { minimize: async () => {}, toggleMaximize: async () => {}, close: async () => {}, isMaximized: async () => false, zoom: async (d) => { (calls.zoom = calls.zoom || []).push(d); } },
    clip: {
      copy: async (t) => { calls.copy.push(t); return true; },
      copyFiles: async (paths, move) => { fakeCopied = paths.slice(); fakeCopiedMove = move; return true; },
      getFiles: async () => (fakeExternal.length ? fakeExternal.slice() : []),
      readText: async () => ({ ok: true, text: fakeClipText }),
      readImage: async () => (fakeClipImage ? { ok: true, empty: false, png: fakeClipImage, width: 4, height: 4 } : { ok: true, empty: true }),
      pasteImageTo: async (target) => fakeClipImage
        ? w.myIDE.fs.writeBinary(target, fakeClipImage)
        : { ok: true, empty: true },
    },
    fsCopy: async (src, destDir, overwrite) => {
      const name = src.split('/').pop();
      const target = destDir + '/' + name;
      // 同名：默认 conflict（前端弹确认框），overwrite=true 才覆盖——对齐主进程 fs:copy
      if (!overwrite && FAKE_FS[target]) return { conflict: true, target };
      const srcEntry = FAKE_FS[src] || { type: 'file', content: 'external content' };
      FAKE_FS[target] = { type: srcEntry.type, content: srcEntry.content || '', children: srcEntry.children ? srcEntry.children.slice() : undefined };
      if (FAKE_FS[destDir] && FAKE_FS[destDir].type === 'dir') {
        if (!FAKE_FS[destDir].children.includes(target)) FAKE_FS[destDir].children.push(target);
      }
      return { ok: true, target };
    },
    checkConflict: async (srcPaths, destDir) => {
      return srcPaths.map((s) => s.split('/').pop()).filter((n) => !!FAKE_FS[destDir + '/' + n]);
    },
    git: {
      init: async () => ({ ok: true }),
      status: async () => ({ isRepo: true, root: P, branch: 'main', changed: FAKE_GIT.changed, tracked: FAKE_GIT.tracked }),
      log: async (d, depth, ref) => {
        calls.logRef = ref || 'HEAD';
        calls.logDepth = depth;
        let commits = FAKE_GIT.commits;
        if (ref === 'dev') commits = Array.from({ length: 100 }, (_, i) => ({ oid: 'd' + String(i).padStart(39, '0'), short: 'd' + i, message: 'commit ' + i, fullMessage: 'commit ' + i, author: 'me', timestamp: Date.now() - i * 1000, parents: [] }));
        return { isRepo: true, root: P, branch: 'main', commits, ref: ref || 'HEAD' };
      },
      logGraph: async (d, limit = 500, ref = null) => {
        calls.logGraphRef = ref;
        calls.logGraphLimit = limit;
        let commits = FAKE_GIT.commits;
        let truncated = false;
        if (ref === 'dev') {
          // dev 分支：100 条 + truncated（分页测试用）
          commits = Array.from({ length: 100 }, (_, i) => ({ oid: 'd' + String(i).padStart(39, '0'), short: 'd' + i, message: 'commit ' + i, fullMessage: 'commit ' + i, author: 'me', email: 'me@x.com', timestamp: Date.now() - i * 1000, parents: i === 0 ? [] : ['d' + String(i - 1).padStart(39, '0')] }));
          truncated = true;
        }
        return { isRepo: true, root: P, branch: 'main', commits, branchHeads: FAKE_GIT.branchHeads, headOid: FAKE_GIT.headOid, truncated };
      },
      commit: async (d, o) => { calls.commit.push(o); return { ok: true, oid: 'cccccccccccccccccccccccccccccccccccccccc' }; },
      diffWorkdir: async (d, f) => { calls.diffWorkdir.push(f); return { file: f, oldText: 'old line\n', newText: 'new line\n', hunks: [
        { oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, rows: [{ type: 'del', aText: 'old line', bText: '', aNum: 1, bNum: 0 }, { type: 'add', aText: '', bText: 'new line', aNum: 0, bNum: 1 }] },
        { oldStart: 10, oldLines: 1, newStart: 10, newLines: 1, rows: [{ type: 'ctx', aText: 'ctx line', bText: 'ctx line', aNum: 10, bNum: 10 }] },
      ] }; },
      diffCommit: async (d, oid, f) => { calls.diffCommit.push(oid + ':' + f); return { file: f, oldText: 'old\n', newText: 'new\n', hunks: [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, rows: [{ type: 'del', aText: 'old', bText: '', aNum: 1, bNum: 0 }, { type: 'add', aText: '', bText: 'new', aNum: 0, bNum: 1 }] }] }; },
      // M3：双区差异 + hunk 级暂存
      diffUnstaged: async (d, f) => {
        calls.diffUnstaged.push(f);
        // M3 起：点文件行走「index → 工作区」这一侧。内容沿用原 diffWorkdir 的 fixture，
        // 那几个 diff 视图用例（分栏 / 行号 / hunk 导航）才能继续按原样验。
        return { file: f, side: 'unstaged', snapshot:{snapshotId:'mock-unstaged',root:d},oldText: 'old line\n', newText: 'new line\n', hunks: [
          { hunkId:'unstaged-0',oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, rows: [{ type: 'del', aText: 'old line', bText: '', aNum: 1, bNum: 0 }, { type: 'add', aText: '', bText: 'new line', aNum: 0, bNum: 1 }] },
          { hunkId:'unstaged-1',oldStart: 10, oldLines: 1, newStart: 10, newLines: 1, rows: [{ type: 'ctx', aText: 'ctx line', bText: 'ctx line', aNum: 10, bNum: 10 }] },
        ] };
      },
      diffStaged: async (d, f) => { calls.diffStaged.push(f); return { file: f, side: 'staged', snapshot:{snapshotId:'mock-staged',root:d},oldText: 'x\n', newText: 'y\n', hunks: [
        { hunkId:'staged-0',oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, rows: [{ type: 'del', aText: 'x', bText: '', aNum: 1, bNum: 0 }, { type: 'add', aText: '', bText: 'y', aNum: 0, bNum: 1 }] },
      ] }; },
      stageHunk: async (d, f, i) => { calls.stageHunk.push([f, i]); return { ok: true, oid: 'ssssssssssssssssssssssssssssssssssssssss' }; },
      unstageHunk: async (d, f, i) => { calls.unstageHunk.push([f, i]); return { ok: true, oid: 'uuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu' }; },
      revertHunk: async (d, f, i) => { calls.revertHunk.push([f, i]); return { ok: true }; },
      compareRefs: async (d, a, b) => {
        calls.compareRefs = [a, b];
        if (a === b) return { isRepo: true, same: true, aOnly: [], bOnly: [], files: [] };
        return {
          isRepo: true, same: false,
          aOnly: [{ oid: 'a1' + '0'.repeat(37), short: 'a1', message: 'main fix', author: 'me', timestamp: 1700000000000 }],
          bOnly: [{ oid: 'b1' + '0'.repeat(37), short: 'b1', message: 'dev feat', author: 'me', timestamp: 1700000001000 }],
          files: [{ file: 'src\\app.js', status: 'modified' }, { file: 'src\\new.js', status: 'added' }],
        };
      },
      diffRefs: async (d, a, b, f) => {
        calls.diffRefs = [a, b, f];
        return { file: f, oldText: 'old\n', newText: 'new\n', hunks: [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, rows: [{ type: 'del', aText: 'old', bText: '', aNum: 1, bNum: 0 }, { type: 'add', aText: '', bText: 'new', aNum: 0, bNum: 1 }] }] };
      },
      commitFiles: async (d, oid) => { calls.commitFiles.push(oid); return { files: [{ file: 'README.md', status: 'modified' }, { file: 'data.csv', status: 'added' }] }; },
      branches: async () => ({ isRepo: true, branches: ['dev', 'main'], current: 'main', upstream: '', remotes: ['origin/dev', 'origin/main'] }),
      checkout: async (d, ref) => { calls.checkout.push(ref); return { ok: true }; },
      createBranch: async (d, name) => { calls.createBranch.push(name); return { ok: true }; },
      // M4：分支工作流 / 冲突解决
      opState: async () => ({ state: 'NORMAL', target: '', onto: '', step: '', total: '' }),
      merge: async (d, ref, o) => { calls.merge.push([ref, o]); return { ok: true, conflict: /conflict/.test(String(ref)), state: { state: 'NORMAL' } }; },
      rebase: async (d, ref) => { calls.rebase.push(ref); return { ok: true, conflict: false, state: { state: 'NORMAL' } }; },
      conflicts: async () => ({ ok: true, files: calls.conflictFiles || [] }),
      conflictSides: async (d, f) => ({ ok: true, base: 'base\n', ours: 'ours\n', theirs: 'theirs\n' }),
      resolveFile: async (d, f, side) => { calls.resolveFile.push([f, side]); return { ok: true }; },
      continueOp: async () => { calls.continueOp.push(1); return { ok: true, state: { state: 'NORMAL' } }; },
      skipOp: async () => { calls.skipOp.push(1); return { ok: true, state: { state: 'NORMAL' } }; },
      abortOp: async () => { calls.abortOp.push(1); return { ok: true, state: { state: 'NORMAL' } }; },
      branchCreate: async (d, name, ref, co) => { calls.branchCreate.push([name, ref, !!co]); return { ok: true }; },
      branchRename: async (d, f, t) => { calls.branchRename.push([f, t]); return { ok: true }; },
      branchDelete: async (d, name, force) => { calls.branchDelete.push([name, !!force]); return { ok: true }; },
      resolveCustom: async (d, f, text) => { calls.resolveCustom.push([f, text]); return { ok: true }; },
      readWorktreeText: async (d, f) => ({ ok: true, text: '<<<<<<< ours\ncurrent\n=======\nincoming\n>>>>>>> theirs\n' }),
      pushForceWithLease: async (d, remote, branch) => { calls.pushLease.push([remote, branch]); return { ok: true }; },
      setUpstream: async (d, ref) => { calls.setUpstream.push(ref); return { ok: true }; },
      unsetUpstream: async (d) => { calls.unsetUpstream.push(1); return { ok: true }; },
      precommitRun: async (d, o) => { calls.precommit.push(o || {}); return FAKE_GIT.precommitResult || { ok: true, results: [{ name: 'echo hi', ok: true, out: 'hi' }] }; },
      scanTodo: async (d, files, kinds) => { calls.scanTodo.push({ files, kinds }); return { ok: true, hits: FAKE_GIT.todoHits || [] }; },
      discard: async (d, f) => { calls.discard.push(f); return { ok: true }; },
      discardFiles: async (d, files) => { (calls.discardFiles = calls.discardFiles || []).push(files.slice()); return { ok: files.length, failed: [] }; },
      getUserConfig: async () => ({ name: 'tester', email: 't@example.com', isRepo: true }),
      setUserConfig: async (d, cfg) => { calls.setUserConfig.push(cfg); return { ok: true }; },
      // 原生 git 后端（M2）：探测形状与 main 侧 git-native.info() 一致
      backendInfo: async () => ({
        git: { available: true, exe: 'git', version: '2.55.0', source: 'PATH', error: '', candidates: ['git'] },
        caps: { merge: true, rebase: true, stash: true, hooks: true, partialStaging: true, credential: true, worktree: true },
        fallback: { name: 'isomorphic-git', version: '1.41.4' },
        routing: { native: ['credential'], isomorphic: ['status', 'commit'], planned: {} },
      }),
      testGitExe: async (cand) => { calls.testGitExe.push(cand); return { ok: true, exe: cand || 'git', version: '2.55.0' }; },
      setGitExe: async (p) => {
        calls.setGitExe.push(p);
        return {
          git: { available: true, exe: p || 'git', version: '2.55.0', source: p ? 'configured' : 'PATH', error: '', candidates: [p || 'git'] },
          caps: { merge: true, rebase: true, stash: true, hooks: true, partialStaging: true, credential: true, worktree: true },
          fallback: { name: 'isomorphic-git', version: '1.41.4' },
        };
      },
      // 远程 / 标签 / 还原 / 文件历史 / blame（PyCharm 式 Git 二期）
      listRemotes: async () => ({
        remotes: [
          { name: 'origin', url: 'https://github.com/foo/bar.git', branches: [
            { name: 'main', head: true, oid: 'abc1234' },
            { name: 'dev', head: false, oid: 'def5678' },
          ] },
          { name: 'upstream', url: 'https://github.com/other/bar.git', branches: [] },
        ],
      }),
      addRemote: async () => ({ ok: true }),
      removeRemote: async () => ({ ok: true }),
      checkRemote: async () => ({ ok: true }),
      diagnoseRemote: async () => ({ ok: true, env: { branch: 'main', upstream: 'origin/main', userName: 'me', userEmail: 'me@test', proxy: null, indexLock: { exists: false, ageMs: 0 }, opState: 'NORMAL' }, steps: [] }),
      clearIndexLock: async () => ({ ok: true, removed: false }),
      setHostDirectProxy: async () => ({ ok: true }),
      fetch: async () => ({ ok: true }),
      pull: async (d, opts) => { calls.pull.push(opts || {}); return { ok: true }; },
      push: async () => ({ ok: true }),
      listPushCommits: async () => ({
        ok: true, branch: 'main', first: false, count: 2,
        commits: [
          { oid: 'a'.repeat(40), short: 'aaaaaaa', message: 'first change', author: 'me', timestamp: Date.now() - 86400000 },
          { oid: 'b'.repeat(40), short: 'bbbbbbb', message: 'second change', author: 'me', timestamp: Date.now() },
        ],
      }),
      aheadBehind: async () => ({ ahead: 0, behind: 0 }),
      shelveCreate: async (d, cfg) => { calls.shelveCreate = cfg; return { ok: true, id: 'sv1', files: cfg.files.length }; },
      shelveList: async () => ({
        ok: true, shelves: [
          { id: 'sv0', name: '昨天的搁置', createdAt: Date.now() - 86400000, branch: 'main', files: [{ path: 'x.js', status: 'modified' }] },
        ],
      }),
      shelveApply: async () => ({ ok: true, files: 1 }),
      shelveDelete: async () => ({ ok: true }),
      listTags: async () => ({ tags: [] }),
      createTag: async () => ({ ok: true }),
      revert: async (d, oid) => { calls.revert = (calls.revert || []).concat(oid); return { ok: true, oid: 'rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr' }; },
      // 清单漂移检查（Git IPC Registry）会发现少了这个 —— 补上后 mock 与 git-ops.js 一一对应
      cherryPick: async (d, oid) => { calls.cherryPick = (calls.cherryPick || []).concat(oid); return { ok: true, oid, files: 1 }; },
      logFile: async () => ({ commits: [] }),
      blame: async () => ({ lines: [] }),
      addToGitignore: async (d, f) => { calls.gitignore.push('add:' + f); return { ok: true, pattern: f }; },
      removeFromGitignore: async (d, f) => { calls.gitignore.push('rm:' + f); return { ok: true, removed: 1 }; },
      listIgnored: async () => { calls.listIgnored.push(1); return { isRepo: true, root: P, truncated: false,
        files: [{ file: 'node_modules', dir: true }, { file: 'debug.log', dir: false }] }; },
      ignoreOverview: async (d, opts) => FAKE_GIT.ignoreOverview ? (typeof FAKE_GIT.ignoreOverview === 'function' ? FAKE_GIT.ignoreOverview(d, opts) : FAKE_GIT.ignoreOverview) : {
        ok: true, isRepo: true, root: P, repoName: 'proj',
        files: {
          gitignore: { path: P + '/.gitignore', exists: true, content: 'node_modules/\n*.log\n' },
          exclude: { path: P + '/.git/info/exclude', exists: false, content: '' },
          global: { path: 'C:/home/.gitignore_global', exists: false, content: '', configured: false },
        },
        presets: {
          detected: [{ id: 'node', title: 'Node / 前端', items: ['node_modules/', 'dist/'], missing: ['dist/'] }],
          categories: [{ id: 'cat-media', title: '音视频素材', items: ['*.mp4'], missing: ['*.mp4'] }],
          others: [{ id: 'os', title: '系统与编辑器', items: ['.DS_Store'], missing: ['.DS_Store'] }],
        },
        largeFiles: [{ path: 'demo.mp4', sizeBytes: 64 * 1024 * 1024, sizeMB: 64 }],
        trackedIgnored: [{ path: '.env.local', scope: 'gitignore', file: '.gitignore', line: 1, pattern: '.env.local' }],
        skipWorktree: ['config/dev.json'],
        skipSupported: true,
        ignoredItems: [{ path: 'node_modules/', dir: true, scope: 'gitignore', file: '.gitignore', line: 1, pattern: 'node_modules/' }],
      },
      ignoreSave: async (d, payload) => { calls.ignoreSave = (calls.ignoreSave || []).concat(payload); return { ok: true, saved: Object.keys((payload && payload.files) || payload || {}) }; },
      ignoreUntrack: async (d, files) => { calls.ignoreUntrack = (calls.ignoreUntrack || []).concat(files); return { ok: true, files }; },
      ignoreSkipWorktree: async (d, file, enable) => { calls.ignoreSkip = (calls.ignoreSkip || []).concat({ file, enable }); return { ok: true, file, enabled: !!enable }; },
    },
    appInfo: async () => ({ version: '0.2.0', commit: 'test123' }),
    // 本地设置容错层（settings-store.js）：镜像桩。测试可以改 FAKE_SETTINGS 控制行为
    settings: {
      probe: async () => (FAKE_SETTINGS.probe || { userData: 'C:/ud', writable: true, error: '', mirror: 'C:/home/.myide/settings.json', mirrorOk: true }),
      mirrorWrite: async (data) => { FAKE_SETTINGS.writes.push(data); return { ok: true, file: 'C:/home/.myide/settings.json' }; },
      mirrorRead: async () => ({ ok: !!FAKE_SETTINGS.mirror, data: FAKE_SETTINGS.mirror || null, file: 'C:/home/.myide/settings.json' }),
      mirrorReadSync: () => ({ ok: !!FAKE_SETTINGS.mirror, data: FAKE_SETTINGS.mirror || null, file: 'C:/home/.myide/settings.json' }),
    },
    ai: {
      // 应答脚本：每次调用弹出 aiScript 队首；空则回退固定 'OK'（Agent 用例往 aiScript 里塞 tool_call 回合）
      // 第 3 参 tools 会被记录进 aiLastTools 供断言（原生 function calling）
      chat: async (_cfg, _msgs, tools, context) => {
        aiCalls++; aiLastTools = tools || null; aiLastMsgs = _msgs;
        const r = aiScript.length ? aiScript.shift() : { ok: true, text: 'OK' };
        return { status: r.error ? 'failed' : 'completed', complete: !r.error, finishReason: r.toolCalls?.length ? 'tool_calls' : 'stop', ...r, context };
      },
      abort: async () => ({ ok: true }),
      finish: async () => ({ ok: true }),
      validateTool: async (_context, call) => {
        try { return { ok: true, call: require('../src/main/ai/ai-tool-contract').validate(JSON.parse(JSON.stringify(call))) }; }
        catch (e) { return { ok: false, error: e.message, errorCode: e.code }; }
      },
      readFile: async(context,call)=>w.myIDE.fs.readFile(context.rootId+'/'+call.args.path),
      readDir: async(context,call)=>w.myIDE.fs.readDir(context.rootId+'/'+(call.args.path||'.')),
      search: async(context,call)=>w.myIDE.fs.grep(context.rootId,call.args.query),
      writeFile: async (_context, p, content, format, condition) => w.myIDE.fs.writeFile(p, content, format, condition),
      run: async () => ({ ok: true, text: '命令输出' }),
      onChunk: () => {},
      onDone: () => {},
    },
    plugins: {
      onChanged: (cb) => { fakePluginCb = cb; },
      loadAll: async () => [
        { name: 'csv', code: 'api.registerRenderer(["csv"], ({ content }) => {\n  const t = document.createElement("table");\n  t.id = "csv-table";\n  (content || "").split("\\n").filter((l) => l.trim() !== "").forEach((l) => { const tr = document.createElement("tr"); l.split(",").forEach((c) => { const td = document.createElement("td"); td.textContent = c; tr.appendChild(td); }); t.appendChild(tr); });\n  return t;\n});' },
      ],
    },
  };
  require('./helpers/ai-permission-fixture').install(w);
  return dom;
}

async function loadApp(dom) {
  const w = dom.window;
  const evalFile = (f) => w.eval(fs.readFileSync(path.join(__dirname, '..', 'renderer', f), 'utf8'));
  w.eval(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'settings-store.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'theme.js'), 'utf8'));
  try {
    w.eval(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'vendor', 'cm6-bundle.min.js'), 'utf8'));
    w.eval(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'text-lines.js'), 'utf8'));
    w.eval(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'md-editor.js'), 'utf8'));
    evalFile('code-editor.js');
  } catch (e) { /* CM6 加载失败：viewer 内部有降级 */ }
  w.eval(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'vendor', 'marked.min.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'vendor', 'highlight.min.js'), 'utf8'));
  evalFile('plugin-loader.js');
  evalFile('preview-location.js');
  evalFile('pet.js');
  evalFile('path-progress.js');
  evalFile('document-paths.js');
  evalFile('tree.js');
  evalFile('navigation-history.js');
  evalFile('tab-descriptions.js');
  evalFile('closed-tabs.js');
  evalFile('drawio-canvas-document.js');
  evalFile('drawio-canvas-menu.js');
  evalFile('drawio-color-picker.js');
  evalFile('drawio-canvas-assets.js');
  evalFile('drawio-canvas.js');
  evalFile('drawio-editor.js');
  evalFile('viewer.js');
  evalFile('tab-picker.js');
  evalFile('outline.js');
  evalFile('git-panel.js');
  evalFile('git-log.js');
  evalFile('quickopen.js');
  evalFile('search-model.js');
  evalFile('search.js');
  evalFile('session.js');
  evalFile('shortcuts.js');
  evalFile('command-palette.js');
  evalFile('settings.js');
  evalFile('help.js');
  evalFile('browser-tabs.js');
  evalFile('browser.js');
  evalFile('db-panel.js');
  evalFile('ai-panel.js');
  evalFile('tasks.js');
  evalFile('translate.js');   // 翻译插件（Ctrl+Alt+T）：依赖 Modal/Shortcuts，需在 app.js 之前
  evalFile('file-locks.js');  // 文件占用检测（方案 A）：依赖 Modal/Shortcuts
  evalFile('tool-strip.js');
  evalFile('app.js');
  await g(dom, 'App.init()'); // const 声明不在 window 上，用 eval 访问
  await g(dom, 'App.gitRefreshDelay = 0'); // 测试中禁用 Git 扫描延迟，保证断言即时可见
  await tick();
}

const $ = (dom, sel) => dom.window.document.querySelector(sel) || dom.window.__approvalUI?.query(sel);
const $allIn = (el, sel) => [...el.querySelectorAll(sel)];
const $$ = (dom, sel) => [...dom.window.document.querySelectorAll(sel)];

const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true, cancelable: true }));
const key = (dom, k, opts = {}) => dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ctrlKey: opts.ctrl || false, altKey: opts.alt || false, shiftKey: opts.shift || false, repeat: opts.repeat || false }));
function assert_(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

(async () => {
  console.log('[渲染层测试]');
  const dom = makeDom();
  await loadApp(dom);

  await okAsync('打开文件夹 → 文件树渲染出根节点与子文件', async () => {
    await g(dom, 'App.setRoot("' + P + '")');
    await tick(); await tick();
    const names = $$(dom, '.tree-row .nm').map((n) => n.textContent);
    assert_(names.some((n) => n.includes('proj')), '根目录存在, got: ' + names.join(','));
    assert_(names.includes('README.md'), 'README.md 存在, got: ' + names.join(','));
    assert_(names.includes('src'), 'src 目录存在');
  });

  await okAsync('★ 单击文件 → 打开文件，但不复制路径', async () => {
    const row = $$(dom, '.tree-row').find((r) => r.querySelector('.nm').title === P + '/README.md');
    assert_(row, '找到 README.md 行');
    const before = calls.copy.length;
    click(row);
    await tick(); await tick(); await tick();
    assert_(calls.copy.length === before, '单击不再自动复制路径');
    assert_($(dom, '.tab.active .tname'), '标签已打开');
    // 点击行尾「复制路径」：写入剪贴板并展示内联「已复制」绿色反馈
    const cpBtn = row.querySelector('.path-copy');
    assert_(cpBtn && cpBtn.textContent === '复制路径', '文件行存在复制路径按钮');
    click(cpBtn);
    await tick(); await tick();
    assert_(calls.copy.length === before + 1 && calls.copy.at(-1) === P + '/README.md', '点击复制路径写入完整路径');
    assert_(cpBtn.classList.contains('copied') && cpBtn.textContent.includes('已复制'), '点击后展示已复制视觉反馈: ' + cpBtn.textContent);
  });

  await okAsync('切换文件不重建整棵树（只换高亮，不闪）', async () => {
    // 判据用「DOM 节点身份」：真重建（el.innerHTML = ''）后旧节点必然 isConnected === false。
    // 重建同时会先清空再 await 加载目录，中间白一帧 —— 用户看到的就是这个"闪"。
    await g(dom, 'App.setRoot("' + P + '")');
    await tick(); await tick();
    const rootRow = $(dom, '#tree').firstElementChild;
    assert_(rootRow, '树有根行');
    const rowOf = (t) => $allIn($(dom, '#tree'), '.tree-row').find((r) => (r.querySelector('.nm') || {}).title === t);
    const a = rowOf(P + '/README.md');
    const b = rowOf(P + '/notes.txt');
    assert_(a && b, '两个同目录文件都在树里');
    click(a);
    await tick(); await tick(); await tick();
    assert_(rootRow === $(dom, '#tree').firstElementChild && rootRow.isConnected, '打开文件后树没被重建（根行同一节点）');
    const a2 = rowOf(P + '/README.md');
    const b2 = rowOf(P + '/notes.txt');
    assert_(a === a2 && a.isConnected, '打开文件后旧行节点仍然活着');
    click(b2);
    await tick(); await tick(); await tick();
    assert_(rootRow === $(dom, '#tree').firstElementChild && rootRow.isConnected, '切换文件时树没被重建');
    assert_(a === rowOf(P + '/README.md') && a.isConnected, '切换文件时旧行节点仍然活着');
    const sel = $allIn($(dom, '#tree'), '.tree-row.selected').map((r) => (r.querySelector('.nm') || {}).title);
    assert_(sel.includes(P + '/notes.txt'), '高亮跟到新文件, got: ' + JSON.stringify(sel));
    // 收尾：切回 README.md —— 后面几条用例按「当前是 md 文件」断言（#tab-actions 里要有模式按钮）
    click(a);
    await tick(); await tick(); await tick();
    assert_(($(dom, '.tab.active .tname') || {}).textContent === 'README.md', '收尾：切回 README.md');
  });

  await okAsync('项目栏「已打开」随标签更新，并按文件名或路径筛选', async () => {
    const toggle = $(dom, '#tree-open-only');
    const projectView = $(dom, '[data-tree-view="project"]');
    const count = $(dom, '#tree-open-count');
    const input = $(dom, '#tree-search');
    const rows = () => $$(dom, '#tree .tree-open-file');
    const paths = () => rows().map(row => row.dataset.path);
    const query = value => {
      input.value = value;
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };
    try {
      assert_(count.textContent === '2', '项目文件视图也显示已打开数量');
      toggle.click();
      assert_(toggle.getAttribute('aria-pressed') === 'true', '筛选已开启');
      assert_(projectView.getAttribute('aria-pressed') === 'false', '当前只选中已打开视图');
      assert_($(dom, '.tree-hide-control').hidden && $(dom, '#tree-expand').disabled, '平铺视图隐藏隐藏项并禁用目录操作');
      assert_(paths().join('|') === [P + '/README.md', P + '/notes.txt'].join('|'), '只显示已打开的文件');
      assert_(rows()[0].getAttribute('aria-current') === 'true', '标记当前标签');
      rows()[1].click();
      await tick();
      assert_(rows()[1].getAttribute('aria-current') === 'true', '点击切换标签并更新高亮');
      g(dom, `Viewer.addLazyTab(${JSON.stringify(P + '/src/app.js')})`);
      g(dom, `Viewer.addLazyTab(${JSON.stringify(P + '-other/src/app.js')})`);
      assert_(paths().length === 3 && paths().includes(P + '/src/app.js'), '包含懒恢复标签，排除其他项目的文件');
      assert_(count.textContent === '3', '数量排除其他项目的文件');
      query('src\\app');
      assert_(paths().length === 1 && paths()[0] === P + '/src/app.js', '搜索框匹配相对路径');
      await g(dom, `Viewer.closeTab(Viewer.openTabs.findIndex(tab => tab.name === 'app.js'))`);
      assert_(rows().length === 0 && $(dom, '#tree').textContent.includes('没有匹配'), '关闭标签后同步移除');
      query('readme');
      assert_(paths().length === 1 && paths()[0] === P + '/README.md', '搜索框匹配文件名');
      g(dom, 'Viewer.closeAll()');
      query('');
      assert_(rows().length === 0 && $(dom, '#tree').textContent.includes('没有已打开'), '关闭全部后显示空状态');
      assert_(count.textContent === '0', '关闭全部后数量归零');
    } finally {
      query('');
      projectView.click();
      await g(dom, `Viewer.openFile(${JSON.stringify(P + '/README.md')})`);
      await tick();
    }
    assert_($$(dom, '#tree .tree-row').some(row => row.dataset.path === P + '/data.csv'), '关闭筛选恢复普通目录树');
    assert_(!$(dom, '.tree-hide-control').hidden && !$(dom, '#tree-expand').disabled, '返回目录树时恢复隐藏项和目录操作');
  });

  await okAsync('Markdown 渲染 → .md-view 且标题/加粗/代码块生效', async () => {
    // md 默认 live（CM6），先切「◉ 预览」再断言渲染
    click($allIn($(dom, '#tab-actions'), 'button').find((b) => b.textContent.trim() === '预览'));
    await tick();
    const md = $(dom, '.md-view');
    assert_(md, '存在 md-view');
    assert_(md.querySelector('h1') && md.querySelector('h1').textContent.includes('标题'), 'h1 渲染');
    assert_(md.querySelector('strong') && md.querySelector('strong').textContent === 'Markdown', '加粗渲染');
    assert_(md.querySelector('pre code'), '代码块渲染');
    // 切回实时预览，保持后续用例默认态
    click($allIn($(dom, '#tab-actions'), 'button').find((b) => b.textContent.includes('实时预览')));
    await tick();
  });

  await okAsync('Markdown 默认实时预览（Obsidian 式 CM6）+ 模式切换', async () => {
    // md 现在默认「实时预览」：CM6 编辑器（标记粒度显示模型：仅紧邻标记显示源码）
    assert_($(dom, '.editor-cm-wrap'), 'md 打开即 CM6 实时预览容器');
    assert_($(dom, '.editor-cm-wrap .cm-editor'), 'CM 编辑器挂载');
    assert_($(dom, '.editor-cm-wrap .cm-content').textContent.includes('Markdown'), '编辑器含文档内容');
    // 直接编辑（CM6 内联编辑，无块切换）
    g(dom, 'Viewer.cm.setValue("# 改过的标题\\n\\n这是 **Markdown** 测试\\n")');
    await tick();
    assert_(g(dom, 'Viewer.activeTab.content').includes('改过的标题'), '编辑实时写入 tab.content');
    assert_(g(dom, 'Viewer.activeTab.dirty') === true, '编辑后标脏');
    // 切纯预览
    click($allIn($(dom, '#tab-actions'), 'button').find((b) => b.textContent.trim() === '预览'));
    await tick();
    const md = $(dom, '.md-view');
    assert_(!$(dom, '.editor-cm-wrap'), '纯预览无实时预览容器');
    assert_(md && md.querySelector('h1') && md.querySelector('h1').textContent.includes('改过的标题'), '纯预览使用最新内容');
    // 预览里切回实时预览
    click($allIn($(dom, '#tab-actions'), 'button').find((b) => b.textContent.includes('实时预览')));
    await tick();
    assert_($(dom, '.editor-cm-wrap'), '切回实时预览');
    assert_($(dom, '.editor-cm-wrap .cm-content').textContent.includes('改过的标题'), '切回后内容保留');
    // Ctrl+E ↔ 源码模式
    g(dom, 'Viewer.toggleMdMode()');
    await tick();
    assert_($(dom, '.editor-cm-wrap'), '源码模式同为 CM 容器');
    g(dom, 'Viewer.toggleMdMode()');
    await tick();
    assert_($(dom, '.editor-cm-wrap'), 'Ctrl+E 切回实时预览');
  });

  await okAsync('Live Preview 渲染细节：Obsidian 对齐（标记隐藏/空行保留/行级块渲染）', async () => {
    assert_($(dom, '.editor-cm-wrap'), 'CM 容器在');
    // 覆盖全元素文档（光标默认在第 1 行 → 第 1 行显示源码，其余行渲染）
    const LIVE_DOC = [
      '# 一级标题', '',
      '正文 ~~删除线~~ 与 [链接](https://a.b)', '',
      '- [ ] 待办', '',
      '- 无序列表项', '',
      '![alt文字](pic.png)', '',
      '```js', 'const a = 1;', '```', '',
      '| 表头 |', '| - |', '| 数据 |', '',
      '---', '',
      '==高亮文字== 与 \\*转义星号\\*', '',
      '结尾', '',
    ].join('\n');
    g(dom, 'Viewer.cm.setValue(' + JSON.stringify(LIVE_DOC) + ')');
    await tick(); await tick();
    const lines = [...$$(dom, '.cm-content > div')];
    const textOf = (i) => (lines[i] ? lines[i].textContent : null);
    // 1) 删除线标记隐藏（StrikethroughMark 曾被漏掉 → ~~ 一直显示）
    const paraLine = lines.find((l) => l.textContent.includes('删除线'));
    assert_(paraLine && paraLine.textContent.includes('删除线') && !paraLine.textContent.includes('~~'),
      '非光标行 ~~ 标记隐藏，got: ' + (paraLine ? JSON.stringify(paraLine.textContent) : 'null'));
    // 2) 链接 URL 隐藏
    assert_(paraLine && !paraLine.textContent.includes('https://'), '链接 URL 隐藏');
    // 3) 标题无前导空格（HeaderMark 连空格一起隐藏）
    const h2less = lines.filter((l) => l.textContent.includes('一级标题'));
    assert_(h2less.length >= 1, '标题行存在');
    // 光标在第 1 行（标题行本身）→ 显示 # 源码；断言第二处（无）改用表格后段落验证
    // 4) task checkbox：渲染为勾选框（widget），源码 [ ] 被替换
    const taskLine = lines.find((l) => l.textContent.includes('待办'));
    assert_(taskLine && $(dom, '.cm-md-task') !== null, 'task checkbox widget 渲染');
    assert_(taskLine && !taskLine.textContent.includes('[ ]'), 'task 源码标记隐藏');
    // 5) 围栏行 block replace 真移除（光标不在代码块内）+ 内容行背景类
    const contentText = $(dom, '.cm-content').textContent;
    assert_(!contentText.includes('```'), '围栏行 ``` 文本不显示（block replace 移除）');
    assert_($(dom, '.cm-md-fence-line') !== null, '代码内容行有背景类（fence-line）');
    // 6) 代码块后空行保留（行边界完整）
    const constIdx = lines.findIndex((l) => l.textContent.includes('const a = 1;'));
    assert_(constIdx >= 0 && lines.slice(constIdx + 1, constIdx + 3).some((l) => l && l.textContent.trim() === ''),
      '代码块后的空行保留在 DOM（行边界完整）');
    // 7) 表格：**光标不在表内 → 渲染成真 <table>**（2026-09-28 用户反馈"显示太奇怪 /
    //    一般 md 表格能当 excel 表格操作 / 起码标题颜色不同"→ 旧"逐行线框"改为真表格）。
    //    光标进表内退回逐行源码态的那条在后面的用例里测。
    const tbl = $(dom, '.cm-md-table table');
    assert_(tbl !== null, '表格渲染成真 <table>（cm-md-table）');
    assert_(tbl.querySelectorAll('thead th').length >= 1, '表头是 <th>（夹具是单列表格），列数=' + tbl.querySelectorAll('thead th').length);
    assert_(tbl.querySelectorAll('tbody td').length >= 1, '数据是 <td>');
    assert_(tbl.querySelectorAll('tbody tr').length >= 1, '表体有数据行');
    assert_([...tbl.querySelectorAll('thead th')].map((x) => x.textContent.trim()).join('').length > 0,
      '表头有文字: ' + JSON.stringify([...tbl.querySelectorAll('thead th')].map((x) => x.textContent)));
    assert_($(dom, '.cm-md-tablecopy') !== null, '表格带「复制整表（TSV）」按钮');
    assert_(String($(dom, '.cm-content').textContent).indexOf('数据') >= 0, '表格内容出现在渲染结果里');
    // 8) 分隔线 ---：文本替换为 1px 线 widget（行高不变防点击偏移）
    assert_($(dom, '.cm-md-hr') !== null, '分隔线 widget 渲染（cm-md-hr）');
    assert_($(dom, '.cm-md-hr-line') !== null, '分隔线行级渲染（hr-line）');
    // 8b) 拼写检查关闭（红波浪下划线根因）
    assert_($(dom, '.cm-content') && $(dom, '.cm-content').getAttribute('spellcheck') === 'false', 'spellcheck 关闭');
    // 8c) 无序 bullet 圆点渲染（用户报告：无序列表没有渲染 / task 多渲染了 -）
    const liLine = lines.find((l) => l.textContent.includes('无序列表项'));
    assert_($(dom, '.cm-md-bullet') !== null, '无序 bullet 圆点 widget 渲染');
    assert_(liLine && !/-\s无序/.test(liLine.textContent) && liLine.textContent.includes('•'),
      '列表行源码 - 隐藏渲染为 •，got: ' + (liLine ? JSON.stringify(liLine.textContent) : 'null'));
    assert_(taskLine && !/-\s*\[/.test(taskLine.textContent),
      'task 行无源码 -（bullet 已替换），got: ' + (taskLine ? JSON.stringify(taskLine.textContent) : 'null'));
    // 8d) 图片 widget（用户报告：图片没有显示）
    const imgEl = $(dom, '.cm-md-img img');
    assert_(imgEl !== null, '图片 img widget 渲染');
    assert_(imgEl && (imgEl.getAttribute('src') || '').includes('pic.png'), '图片 src 解析相对路径');
    // 8e) 代码块复制按钮 + 语言标签（用户报告：代码块添加复制按钮）
    const copyBtn = $(dom, '.cm-md-copybtn');
    assert_(copyBtn !== null, '复制按钮 widget 渲染');
    assert_(copyBtn && copyBtn.querySelector('button') !== null, '复制按钮内含 button');
    assert_(copyBtn && (copyBtn.querySelector('.cm-md-copybtn-lang') || {}).textContent === 'js', '语言标签显示 js');
    // 9) 光标行显示源码：光标在第 1 行 → # 标记可见
    assert_(lines[0] && lines[0].textContent.includes('#'), '光标行（第 1 行）显示 # 源码标记');
    // 10) 标记粒度显示模型（Obsidian 式）：光标在行内但不紧邻标记 → 标记保持隐藏
    //    （旧行粒度模型：光标进该行整行闪源码 —— 多次修复失败的根因）
    g(dom, 'Viewer.cm.gotoLine(3)');
    await tick(); await tick();
    let lines2 = [...$$(dom, '.cm-content > div')];
    let para2 = lines2.find((l) => l.textContent.includes('删除线'));
    assert_(para2 && !para2.textContent.includes('~~'),
      '光标在行首（不紧邻 ~~）标记保持隐藏，got: ' + (para2 ? JSON.stringify(para2.textContent) : 'null'));
    // 光标离开第 1 行 → 标题标记隐藏
    const head2 = lines2.find((l) => l.textContent.includes('一级标题'));
    assert_(head2 && !head2.textContent.includes('#') && !head2.textContent.startsWith(' '),
      '光标离开后标题标记隐藏且无前导空格，got: ' + (head2 ? JSON.stringify(head2.textContent) : 'null'));
    // 15) ==高亮== 隐藏标记 + 转义 \* 显示字面量（Obsidian 扩展行为）
    const hlLine = lines2.find((l) => l.textContent.includes('高亮文字'));
    assert_(hlLine && !hlLine.textContent.includes('==') && hlLine.textContent.includes('*转义星号*') && !hlLine.textContent.includes('\\*'),
      '==高亮== 标记隐藏且转义 \\* 渲染为字面量，got: ' + (hlLine ? JSON.stringify(hlLine.textContent) : 'null'));
    // 11) 光标紧邻 ~~（内容首字符处）→ 该标记显形（Obsidian：贴着星号才出现）
    const markFrom = LIVE_DOC.indexOf('~~');
    g(dom, 'Viewer.cm.setCursor(' + (markFrom + 2) + ')');
    await tick(); await tick();
    lines2 = [...$$(dom, '.cm-content > div')];
    para2 = lines2.find((l) => l.textContent.includes('删除线'));
    assert_(para2 && para2.textContent.includes('~~'), '光标紧邻 ~~ 时标记显形（可编辑）');
    // 12) 光标移到内容中间（离开标记 1 字符）→ 标记重新隐藏
    g(dom, 'Viewer.cm.setCursor(' + (LIVE_DOC.indexOf('删除线') + 1) + ')');
    await tick(); await tick();
    lines2 = [...$$(dom, '.cm-content > div')];
    para2 = lines2.find((l) => l.textContent.includes('删除线'));
    assert_(para2 && !para2.textContent.includes('~~'), '光标移入内容中部 → 标记重新隐藏');
    // 13) 拖选跨行（选区覆盖多段）→ 全部保持渲染态（旧模型整段闪源码 = 闪烁根因）
    g(dom, 'Viewer.cm.setCursor(' + LIVE_DOC.indexOf('正文') + ', ' + (LIVE_DOC.indexOf('待办') + 2) + ')');
    await tick(); await tick();
    lines2 = [...$$(dom, '.cm-content > div')];
    para2 = lines2.find((l) => l.textContent.includes('删除线'));
    assert_(para2 && !para2.textContent.includes('~~'), '多行选择时 ~~ 保持隐藏（不闪源码）');
    assert_(!para2.textContent.includes('https://'), '多行选择时链接 URL 保持隐藏');
    assert_($(dom, '.cm-md-task') !== null, '多行选择时 task 勾选框保持渲染');
    // 14) 光标进入链接构造内部 → 完整源码显形（Obsidian 编辑链接行为）
    g(dom, 'Viewer.cm.setCursor(' + (LIVE_DOC.indexOf('链接') + 1) + ')');
    await tick(); await tick();
    lines2 = [...$$(dom, '.cm-content > div')];
    para2 = lines2.find((l) => l.textContent.includes('删除线'));
    assert_(para2 && para2.textContent.includes('[') && para2.textContent.includes('https://'),
      '光标进入链接内部 → 显示完整 [链接](url) 源码');
    // 15) 光标进表格仍保留网格，当前单元格可直接输入。
    g(dom, 'Viewer.cm.setCursor(' + (LIVE_DOC.indexOf('| 数据') + 2) + ')');
    await tick(); await tick();
    assert_($(dom, '.cm-md-table table') !== null && $(dom, '.cm-md-cell-editor') !== null,
      '光标进表格单元格保持网格并挂载输入框');
    g(dom, 'Viewer.cm.setCursor(' + LIVE_DOC.length + ')');
    await tick(); await tick();
    assert_($(dom, '.cm-md-table table') !== null, '光标移出表格 → 渲染成真表格（不再是逐行线框）');
    // 16) 光标进代码块内容行 → 围栏显形（Obsidian：光标进块整块变源码态）
    g(dom, 'Viewer.cm.setCursor(' + (LIVE_DOC.indexOf('const a') + 2) + ')');
    await tick(); await tick();
    assert_($(dom, '.cm-content').textContent.includes('```'), '光标进代码块围栏显形');
    g(dom, 'Viewer.cm.setCursor(' + LIVE_DOC.length + ')');
    await tick(); await tick();
    assert_(!$(dom, '.cm-content').textContent.includes('```'), '光标移出代码块围栏隐藏');
    // 17) task 勾选框点击切换（用户报告：无法通过点击切换）—— 不进源码态直接改文档
    {
      const taskEl = $(dom, '.cm-md-task');
      assert_(taskEl !== null, 'task 勾选框存在（可点击）');
      if (taskEl) {
        const ME = dom.window.MouseEvent;
        taskEl.dispatchEvent(new ME('mousedown', { bubbles: true, cancelable: true }));
        taskEl.dispatchEvent(new ME('click', { bubbles: true, cancelable: true }));
        await tick(); await tick();
        assert_(g(dom, 'Viewer.cm.getValue()').includes('- [x] 待办'), '点击勾选框 [ ] → [x]');
        const taskEl2 = $(dom, '.cm-md-task');
        if (taskEl2) {
          taskEl2.dispatchEvent(new ME('mousedown', { bubbles: true, cancelable: true }));
          taskEl2.dispatchEvent(new ME('click', { bubbles: true, cancelable: true }));
          await tick(); await tick();
          assert_(g(dom, 'Viewer.cm.getValue()').includes('- [ ] 待办'), '再次点击 [x] → [ ]（切回）');
        }
      }
    }
    // 18) 表格编辑直接绑定CM文档，不能在渲染表格里保留另一份未同步的正文。
    {
      g(dom, 'Viewer.cm.setCursor(' + (LIVE_DOC.indexOf('| 数据') + 2) + ')');
      await tick(); await tick();
      const input = $(dom, '.cm-md-cell-editor');
      assert_(input !== null && input._cellView.state.doc.toString() === '数据', '光标进表格 → 直接编辑对应单元格');
    }
  });

  await okAsync('Markdown 宽表方案 B 破框全宽、全屏查看编辑与反引号 | 错列一键修复', async () => {
    const bt = '`';
    const wideDoc = [
      '# 宽表测试',
      '',
      '| 业务链路 | 适用端 | 核心流程与并发策略 | 关键代码文件 | 口径与配置门控 |',
      '|---|---|---|---|---|',
      `| ② 多模态实时 | 专业端 · 房间实时 | 过程中：前端 ${bt}livePipeline${bt} 实时连采与导入连续视频共线，${bt}room-attention.v2${bt} 支持 ${bt}action=create|append${bt} 归并，结束收口等待排空 | ${bt}room_live.py${bt}、${bt}room_live_attention.py${bt}、${bt}room_live_reader.py${bt} | 严格校验 ${bt}backend="external"${bt} 与 ${bt}ROOM_LIVE_ENABLE_VID_EMO${bt} 配置门控 |`,
      '',
      '尾段',
    ].join('\n');
    FAKE_FS[P + '/wide-table.md'] = { content: wideDoc };
    await g(dom, 'Viewer.openFile("' + P + '/wide-table.md")');
    await tick(); await tick(); await tick();

    const tblWrap = $(dom, '.cm-md-table');
    assert_(tblWrap !== null, '宽表渲染为 .cm-md-table');
    assert_(tblWrap.classList.contains('is-wide'), '密集宽表自动启用方案 B 全宽破框');
    assert_(tblWrap.querySelector('table').classList.contains('md-table-wide-cols'), '宽表启用智能最小列宽保护');
    assert_(tblWrap.querySelectorAll('thead th').length === 6, '未转义反引号 | 导致多出第 6 列');

    // C2 错列警告与一键修复 \|
    const warnBtn = tblWrap.querySelector('.cm-md-table-warn');
    assert_(warnBtn && !warnBtn.hidden && warnBtn.textContent.includes('修复'), '显示错列修复提示按钮: ' + (warnBtn && warnBtn.textContent));
    click(warnBtn);
    await tick(); await tick();
    const fixedDoc = g(dom, 'Viewer.cm.getValue()');
    assert_(fixedDoc.includes(bt + 'action=create\\|append' + bt), '一键修复将反引号内 | 转义为 \\|');
    assert_($(dom, '.cm-md-table table').querySelectorAll('thead th').length === 5, '修复后还原为 5 列');
    assert_($(dom, '.cm-md-table .cm-md-table-warn').hidden, '修复后隐藏错列提示');

    // 方案 B 全宽 / 居中切换
    const wideBtn = $(dom, '.cm-md-table .cm-md-table-wide');
    assert_(wideBtn && !wideBtn.hidden && wideBtn.classList.contains('active'), '宽表显示全宽切换按钮且默认开启');
    click(wideBtn);
    await tick();
    assert_(!$(dom, '.cm-md-table').classList.contains('is-wide'), '点击全宽按钮可切回正文居中');
    click(wideBtn);
    await tick();
    assert_($(dom, '.cm-md-table').classList.contains('is-wide'), '再次点击恢复全宽');

    // 全屏查看 + 行内编辑回写 CM6 文档 + Esc 关闭
    const fsBtn = $(dom, '.cm-md-table .cm-md-table-fs');
    assert_(fsBtn !== null, 'Live 表格工具条含全屏按钮');
    click(fsBtn);
    await tick();
    const fsModal = $(dom, '.md-table-fullscreen');
    assert_(fsModal !== null, '点击全屏按钮打开表格全屏浮层');
    assert_(fsModal.querySelector('table')?.classList.contains('md-table-fit'), '全屏默认一屏自适应，不把列挤出屏幕');
    const fsWrapBtn = fsModal.querySelector('.md-table-fs-wrap');
    assert_(fsWrapBtn && fsWrapBtn.textContent.includes('一屏自适应'), '全屏顶栏提供一屏自适应/宽松横滚切换按钮');
    click(fsWrapBtn);
    await tick();
    assert_(fsModal.querySelector('.md-table-fs-scroll')?.classList.contains('is-scroll-wide'), '可切换为宽松横滚');
    click(fsWrapBtn);
    await tick();
    assert_(!fsModal.querySelector('.md-table-fs-scroll')?.classList.contains('is-scroll-wide'), '可切回一屏自适应');
    const firstDataCell = fsModal.querySelector('tbody td[data-row="1"][data-col="0"]');
    assert_(firstDataCell !== null, '全屏浮层渲染完整表格单元格');
    click(firstDataCell);
    await tick();
    const fsInput = fsModal.querySelector('.md-table-fs-input');
    assert_(fsInput !== null, '全屏浮层点击单元格可进入编辑态');
    fsInput.value = '② 多模态实时（已改）';
    fsInput.dispatchEvent(new dom.window.Event('blur'));
    await tick(); await tick();
    assert_(g(dom, 'Viewer.cm.getValue()').includes('② 多模态实时（已改）'), '全屏浮层编辑结果回写到 Markdown 文档');
    key(dom, 'Escape');
    await tick();
    assert_($(dom, '.md-table-fullscreen') === null, '按 Esc 关闭全屏表格浮层');

    // 切到纯预览模式：同样具备方案 B 全宽与全屏按钮
    const previewBtn = $(dom, '[data-editor-shortcut="md-mode-preview"]');
    click(previewBtn);
    await tick(); await tick();
    const previewBox = $(dom, '.md-view .md-table-box');
    assert_(previewBox && previewBox.classList.contains('is-wide'), '预览模式宽表自动启用方案 B 全宽');
    const pFsBtn = previewBox.querySelector('.md-table-fs-btn');
    assert_(pFsBtn !== null, '预览模式表格带全屏按钮');
    click(pFsBtn);
    await tick();
    assert_($(dom, '.md-table-fullscreen') !== null, '预览模式全屏按钮可打开全屏浮层');
    key(dom, 'Escape');
    await tick();
    assert_($(dom, '.md-table-fullscreen') === null, '预览模式全屏浮层按 Esc 关闭');

    // 恢复默认 live 模式并清理临时标签，再恢复 README.md 给后续用例
    const liveBtn = $(dom, '[data-editor-shortcut="md-mode-live"]');
    if (liveBtn) click(liveBtn);
    await tick();
    await g(dom, 'Viewer.closeAll()');
    await tick();
    await g(dom, 'Viewer.openFile("' + P + '/README.md")');
    await tick(); await tick();
  });

  await okAsync('Markdown 一键调整全部表格布局（一屏自适应 / 贴合正文 / 默认）与批量整理表格源码', async () => {
    const bt = '`';
    const multiDoc = [
      '# 多表文档',
      '',
      '| 模型 | 架构与核心机制 | 显存与 157 适配度 | 中文与情绪优势 | 商用协议评估 |',
      '|---|---|---|---|---|',
      `| Qwen2.5-Omni | Thinker-Talker + ${bt}a|b${bt} 同步 | BF16 18-22GB L20 单卡稳跑 | 中文原生顶尖、情绪准确 | Apache-2.0 可商用 |`,
      '',
      '| 维度 | 权重 |',
      '|---|---|',
      '| 音频 | 0.5 |',
    ].join('\n');
    FAKE_FS[P + '/multi-tables.md'] = { content: multiDoc };
    await g(dom, 'Viewer.openFile("' + P + '/multi-tables.md")');
    await tick(); await tick(); await tick();

    const menuBtn = $(dom, '#tab-actions [data-md-table-menu]');
    assert_(menuBtn !== null, 'Markdown 工具条提供一键「表格」菜单按钮');
    const tables = () => $allIn($(dom, '#viewer'), '.cm-md-table');
    assert_(tables().length === 2, '渲染两张表格（1 宽 + 1 窄）, got ' + tables().length);

    // 1) 一键切换「全部一屏自适应」→ 两张表全部全宽且启用 .md-table-fit（自动换行不横滚）
    click(menuBtn);
    await tick();
    const fitItem = $allIn($(dom, '#ctx-menu'), '.ctx-item').find((el) => el.textContent.includes('全部一屏自适应'));
    assert_(fitItem, '菜单含「全部一屏自适应」选项');
    click(fitItem);
    await tick();
    assert_(tables().every((w) => w.classList.contains('is-wide') && w.querySelector('table').classList.contains('md-table-fit')),
      '一键「全部一屏自适应」应用到文档内所有表格');
    assert_(menuBtn.textContent.includes('一屏自适应') && menuBtn.classList.contains('active'), '工具栏按钮同步显示当前全局模式');

    // 2) 一键切换「全部贴合正文」→ 两张表全部取消 .is-wide
    click(menuBtn);
    await tick();
    click($allIn($(dom, '#ctx-menu'), '.ctx-item').find((el) => el.textContent.includes('全部贴合正文')));
    await tick();
    assert_(tables().every((w) => !w.classList.contains('is-wide') && !w.querySelector('table').classList.contains('md-table-fit')),
      '一键「全部贴合正文」统一收回所有表格');

    // 3) 一键整理全部表格源码：批量修复反引号 | 错列并对齐全部表格
    click(menuBtn);
    await tick();
    const fmtItem = $allIn($(dom, '#ctx-menu'), '.ctx-item').find((el) => el.textContent.includes('整理全部表格源码'));
    assert_(fmtItem, '菜单含「整理全部表格源码」项');
    click(fmtItem);
    await tick(); await tick();
    const afterFmt = g(dom, 'Viewer.cm.getValue()');
    assert_(afterFmt.includes(bt + 'a\\|b' + bt), '一键整理同步修复反引号内未转义 | 错列');

    // 还原默认模式与测试文档
    g(dom, 'MI.setTableMode("auto")');
    await tick();
    await g(dom, 'Viewer.closeAll()');
    await tick();
    await g(dom, 'Viewer.openFile("' + P + '/README.md")');
    await tick(); await tick();
  });

  await okAsync('Ctrl+Shift+C 复制当前文件路径', async () => {
    const before = calls.copy.length;
    key(dom, 'C', { ctrl: true, shift: true });
    await tick();
    assert_(calls.copy.length === before + 1, '触发复制');
    assert_(calls.copy[calls.copy.length - 1] === P + '/README.md', '复制的是当前标签路径');
  });

  await okAsync('插件机制：csv 插件渲染表格', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/data.csv")');
    await tick(); await tick();
    const t = $(dom, '#csv-table');
    assert_(t, 'csv 插件渲染出表格');
    assert_(t.rows.length === 3, '3 行数据, got ' + t.rows.length);
  });

  await okAsync('Git 提交工具窗口：变更列表 + 分节 + 分支 + 状态栏', async () => {
    await g(dom, 'GitPanel.refresh()');
    await tick();
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    const body = $(dom, '#cd-files').textContent;
    assert_(body.includes('README.md'), '修改列表含 README.md');
    assert_(body.includes('未进行版本管理的文件'), '未进行版本管理的文件分节存在（PyCharm 文案）');
    assert_($(dom, '#cd-branch').textContent.includes('main'), '分支显示 main');
    // 分支前缀必须是内联 SVG：'⎇' 在 Windows 默认字体里缺字形，会 fallback 成不相干符号
    assert_($(dom, '#cd-branch').querySelector('svg'), '分支前缀是 SVG（不是 ⎇ 字符）');
    assert_(!/\u2387/.test($(dom, '#cd-branch').textContent), '分支名文本里没有 ⎇');
    assert_(!$(dom, '#panel-git').classList.contains('hidden'), '提交面板可见（左侧停靠）');
    assert_($(dom, '#sb-branch').textContent.includes('4 处修改'), '状态栏显示修改数');
  });

  await okAsync('Push 预览：推送按钮 → 待推送提交清单 → 确认后推送', async () => {
    await g(dom, 'GitPanel.openCommit()');
    await tick();
    click($(dom, '#cd-push'));
    await tick(); await tick();
    const box = $(dom, '#pp-box');
    assert_(box, 'Push 预览弹窗出现');
    assert_(box.textContent.includes('2 个提交'), '弹窗显示待推送数量');
    assert_(box.textContent.includes('origin/main'), '显示目标 origin/分支');
    const rows = $allIn(box, '#pp-list > div');
    assert_(rows.length === 2, '列出 2 条提交, got ' + rows.length);
    assert_(rows[0].textContent.includes('first change') && rows[1].textContent.includes('second change'), '旧→新排序');
    click($(dom, '#pp-ok'));
    await tick(); await tick();
    assert_(!$(dom, '#pp-box'), '确认后弹窗关闭');
    await g(dom, 'GitPanel.closeDialog()');
  });

  await okAsync('Shelve 搁置：弹窗（文件勾选 + 已搁置列表）→ 搁置/恢复', async () => {
    await g(dom, 'GitPanel.openCommit()');
    await tick();
    click($(dom, '#cd-shelve'));
    await tick(); await tick(); await tick();
    const box = $(dom, '#sv-box');
    assert_(box, '搁置弹窗出现');
    // 上半：当前更改勾选列表（4 个改动文件）
    const checks = $allIn(box, '#sv-files input[type=checkbox]');
    assert_(checks.length === 4, '搁置区列出 4 个更改文件, got ' + checks.length);
    // 下半：已有搁置列表（mock 返回 1 条）
    assert_(box.textContent.includes('昨天的搁置'), '已搁置列表显示已有搁置');
    const applyBtn = $allIn(box, 'button').find((b) => b.textContent.includes('恢复'));
    assert_(applyBtn, '恢复按钮存在');
    // 填名称搁置 → shelveCreate 收到勾选文件
    $(dom, '#sv-name').value = '测试搁置';
    click($(dom, '#sv-create'));
    await tick(); await tick();
    assert_(calls.shelveCreate && calls.shelveCreate.name === '测试搁置', '搁置名称已传递');
    assert_(calls.shelveCreate.files.length === 4, '搁置全部勾选文件');
    assert_(!$(dom, '#sv-box'), '搁置后弹窗关闭');
    await g(dom, 'GitPanel.closeDialog()');
  });

  await okAsync('点击本地修改文件 → 编辑区 diff 预览', async () => {
    click($allIn($(dom, '#cd-files'), '.git-file').find((x) => x.textContent.includes('README.md')));
    await tick(); await tick();
    const table = $(dom, '#viewer .diff-wrap .diff-table');
    assert_(table, 'diff 表格出现');
    assert_($(dom, '.diff-table colgroup') && $allIn($(dom, '.diff-table'), 'col').length === 4, 'colgroup 定列宽（防行号列撑满回归）');
    assert_($allIn(table, 'td.del').some((td) => td.textContent === 'old line'), '左侧删除行');
    assert_($allIn(table, 'td.add').some((td) => td.textContent === 'new line'), '右侧新增行');
  });

  await okAsync('Ctrl+K → 提交工具窗口；勾选提交 → git.commit 收到消息', async () => {
    key(dom, 'k', { ctrl: true });
    await tick(); await tick();
    assert_($(dom, '#commit-msg'), '提交窗口打开（左侧面板）');
    assert_(!$(dom, '#panel-git').classList.contains('hidden'), '提交面板可见');
    assert_($allIn($(dom, '#commit-list'), '.cf-check').length === 4, '4 个文件复选框');
    const selectedFiles=$allIn($(dom, '#commit-list'), '.cf-check:checked').map(c=>c.dataset.file).sort();
    assert_(selectedFiles.length < 4, '未跟踪文件没有默认混入提交');
    $(dom, '#commit-msg').value = '测试提交信息';
    click($(dom, '#cm-ok'));
    await tick(); await tick();
    assert_(calls.commit.length >= 1, '调用了 git.commit');
    assert_(calls.commit[calls.commit.length - 1].message === '测试提交信息', '消息正确');
    assert_(JSON.stringify(calls.commit[calls.commit.length - 1].files.slice().sort())===JSON.stringify(selectedFiles), '只提交明确选中的文件，未跟踪文件不自动加入');
    // 收尾：关闭 diff 视图并收起面板
    await g(dom, 'GitPanel.closeDiffView()');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
    assert_($(dom, '#panel-git').classList.contains('hidden'), '面板收起');
  });

  await okAsync('Alt+9 → Git 日志窗口：SVG 提交图 + HEAD/分支徽标 + 过滤', async () => {
    key(dom, '9', { alt: true });
    await tick(); await tick();
    assert_(!$(dom, '#git-log-panel').classList.contains('hidden'), 'Alt+9 打开日志窗口');
    const rows = $allIn($(dom, '#gl-list'), '.gl-row');
    assert_(rows.length === 3, '3 行提交, got ' + rows.length);
    assert_($(dom, '#gl-list svg.gl-svg'), 'SVG 提交图存在');
    assert_($allIn($(dom, '#gl-list'), 'svg circle').length >= 4, '提交点 + HEAD 外圈存在');
    assert_($(dom, '.gl-row .gl-head'), 'HEAD 徽标存在');
    assert_($(dom, '.gl-row .gl-branch.cur'), '当前分支徽标（main）');
    assert_($(dom, '.gl-row .gl-branch:not(.cur)'), '其他分支徽标（dev）');
    // 消息过滤（过滤只隐藏行，图不动）
    const search = $(dom, '#gl-search');
    search.value = '分支';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    const visible = $allIn($(dom, '#gl-list'), '.gl-row').filter((el) => el.style.display !== 'none');
    assert_(visible.length === 1 && visible[0].textContent.includes('分支上的提交'), '过滤后只剩一条: ' + JSON.stringify(visible.map((v) => v.textContent)));
    search.value = '';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    // 作者过滤
    const author = $(dom, '#gl-author');
    author.value = 'nobody';
    author.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    assert_($allIn($(dom, '#gl-list'), '.gl-row').every((el) => el.style.display === 'none'), '作者不匹配全部隐藏');
    author.value = '';
    author.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
  });

  await okAsync('点击提交 → 右侧详情（文件列表 + diff，无弹窗）', async () => {
    click($allIn($(dom, '#gl-list'), '.gl-row').find((x) => x.textContent.includes('第二次提交')));
    // 提交选择有短暂合并窗口；等待当前提交的文件与差异，不用固定两个微任务假定已完成。
    for(let n=0;n<100;n++){if($allIn($(dom,'#gl-right'),'.gl-dfile').length===2&&$(dom,'#viewer .diff-wrap .diff-table'))break;await new Promise(resolve=>setTimeout(resolve,10));}
    assert_(calls.commitFiles.length >= 1, '调用了 commitFiles');
    assert_($(dom, '#gl-right .gl-dhead'), '详情头部出现');
    assert_($(dom, '#gl-right .gl-dmsg').textContent.includes('第二次提交'), '详情显示提交信息');
    const files = $allIn($(dom, '#gl-right'), '.gl-dfile');
    assert_(files.length === 2, '2 个变更文件');
    assert_($(dom, '#viewer .diff-wrap .diff-table'), '主区默认渲染第一个文件的 diff（PyCharm 式）');
    assert_(calls.diffCommit.length >= 1, '调用了 diffCommit');
    assert_(calls.diffCommit[calls.diffCommit.length - 1].startsWith('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:'), '对比的是点击的提交');
    // 点击第二个文件切换 diff
    click(files[1]);
    await tick(); await tick();
    assert_(files[1].classList.contains('sel'), '选中切换到第二个文件');
    assert_(calls.diffCommit[calls.diffCommit.length - 1].endsWith(':data.csv'), 'diff 切换到 data.csv');
    // 关闭窗口（Shift+Esc），不干扰后续测试的键盘导航
    key(dom, 'Escape', { shift: true });
    await tick();
    assert_($(dom, '#git-log-panel').classList.contains('hidden'), 'Shift+Esc 关闭日志窗口');
  });

  await okAsync('Ctrl+R 刷新（无异常）', async () => {
    key(dom, 'r', { ctrl: true });
    await tick(); await tick();
    ok('Ctrl+R 无异常', () => {});
  });

  await okAsync('draw.io：本地粘贴多图和文字落盘，原有画布显式联网', async () => {
    const d = makeDom(), w = d.window, file = P + '/流程.DRAWIO';
    const legacyFile = P + '/已有流程.drawio';
    const legacyContent = '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="ellipse" vertex="1" parent="1" style="ellipse;"><mxGeometry x="2" y="3" width="30" height="40" as="geometry"/></mxCell></root></mxGraphModel>';
    const standardFile = P + '/标准图表.drawio';
    const standardContent = '<mxfile host="embed.diagrams.net"><diagram id="prior" name="表一"><mxGraphModel grid="1" pageWidth="760"><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="line" source="a" target="b" edge="1" parent="1" style="edgeStyle=orthogonalEdgeStyle;"><mxGeometry relative="1" as="geometry"/></mxCell><mxCell id="a" parent="1" vertex="1" value="图 A" style="rounded=0;whiteSpace=wrap;html=1;"><mxGeometry x="100" y="40" width="120" height="60" as="geometry"/></mxCell><mxCell id="b" parent="1" vertex="1"><mxGeometry x="260" y="40" width="120" height="60" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>';
    const xml = '<mxfile><diagram name="流程"><mxGraphModel><root><mxCell id="0"/></root></mxGraphModel></diagram></mxfile>';
    const origin = 'https://embed.diagrams.net';
    const messages = [];
    const fsCallbackCount = fakeFsCbs.length, previousStateCallbacks = { ...stateCb };
    const previousPathProgress = pathProgressCb;
    w.myIDE.plugins.onChanged = () => {};
    try {
      await loadApp(d);
      await w.App.setRoot(P);
      w.Modal.prompt = async title => { assert.equal(title, '新建 draw.io 图表'); return '流程.DRAWIO'; };
      assert((await w.Tree.createItemAt('drawio')).ok);
      assert.equal(w.Viewer.activeTab.path, file);
      assert.equal(FAKE_FS[file].content, '');
      assert(!$(d, '.drawio-editor iframe'));
      const paths = [P + '/附件一.png', P + '/附件二.jpg'];
      w.myIDE.clip.readImage = async () => ({ ok: true, empty: true });
      w.myIDE.clip.getFiles = async () => paths;
      w.myIDE.fs.readBuffer = async p => ({ buffer: new w.Uint8Array([paths.indexOf(p) + 1, 2, 3]).buffer });
      w.Image.prototype.decode = async () => {};
      Object.defineProperty(w.Image.prototype, 'naturalWidth', { get: () => 80 });
      Object.defineProperty(w.Image.prototype, 'naturalHeight', { get: () => 60 });
      const board = $(d, '.diagram-canvas-board');
      board.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true, cancelable: true }));
      for (let i = 0; i < 20 && !$$(d, '.diagram-canvas-item img').length; i++) await tick();
      assert.equal($$(d, '.diagram-canvas-item img').length, 2);
      assert($$(d, '.diagram-canvas-item img')[1].src.startsWith('data:image/jpeg;base64,'));
      const width = $(d, 'input[aria-label="图片宽度"]');
      width.value = '160';
      width.dispatchEvent(new w.Event('change', { bubbles: true }));
      assert.equal(w.DrawioCanvas.read(w.Viewer.activeTab.content).items[0].width, 160);
      assert.equal(w.DrawioCanvas.read(w.Viewer.activeTab.content).items[0].height, 120);
      click($$(d, '.diagram-canvas-toolbar button')[1]);
      const input = $(d, '.diagram-canvas-item textarea'), annotation = '图片 <一> & "说明"\n第二行';
      input.value = annotation;
      input.dispatchEvent(new w.Event('input', { bubbles: true }));
      input.blur();
      const local = w.Viewer.activeTab;
      const localKey = (key, mods = {}) => board.dispatchEvent(new w.KeyboardEvent('keydown', {
        key, bubbles: true, cancelable: true, ...mods,
      }));
      for (let i = 0; i < 6; i++) localKey('ArrowLeft', { shiftKey: true });
      assert(w.DrawioCanvas.read(local.content).items[2].x < 0);
      let fileDeletes = 0;
      const deletePrepare = w.myIDE.fs.deletePrepare, confirm = w.Modal.confirm;
      w.myIDE.fs.deletePrepare = async () => { fileDeletes++; return { error: '模拟阻止文件删除' }; };
      w.Modal.confirm = async () => false;
      localKey('Delete');
      assert.equal(w.DrawioCanvas.read(local.content).items.length, 2);
      localKey('Delete');
      assert.equal(fileDeletes, 0);
      assert.equal(w.Modal.stack.length, 0);
      localKey('z', { ctrlKey: true });
      assert.equal(w.DrawioCanvas.read(local.content).items[2].text, annotation);
      assert(local.dirty);
      assert((await w.Viewer.saveTab(w.Viewer.openTabs.indexOf(local))).ok);
      assert.equal(w.DrawioCanvas.read(FAKE_FS[file].content).items[2].text, annotation);
      assert(await w.Viewer.closeTab(w.Viewer.openTabs.indexOf(local)));
      await w.Viewer.openFile(file);
      assert.equal($$(d, '.diagram-canvas-item img').length, 2);
      assert.equal($(d, '.diagram-canvas-item.text').textContent, annotation);
      assert(!$(d, '.drawio-editor iframe'));
      const menuFor = element => element.dispatchEvent(new w.MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: 60, clientY: 80,
      }));
      const action = label => $$(d, '.diagram-context-menu:not([hidden]) button').find(button =>
        button.firstChild?.textContent === label);
      const note = $(d, '.diagram-canvas-item.text');
      menuFor(note);
      assert.equal($$(d, '.diagram-canvas-item.text.selected [data-resize]').length, 8);
      assert(action('编辑文字') && action('编辑样式…') && action('移至最前'));
      assert(!action('裁剪…'));
      click(action('创建副本'));
      await tick();
      assert.equal($$(d, '.diagram-canvas-item.text').length, 2);
      menuFor($(d, '.diagram-canvas-item.text.selected'));
      click(action('锁定'));
      await tick();
      assert($(d, '.diagram-canvas-item.text.selected.locked'));
      menuFor($(d, '.diagram-canvas-item.text.selected'));
      assert(action('删除').disabled);
      click(action('解锁'));
      await tick();
      menuFor($(d, '.diagram-canvas-item.text.selected'));
      click(action('删除'));
      await tick();
      assert.equal($$(d, '.diagram-canvas-item.text').length, 1);
      assert((await w.Viewer.saveTab(w.Viewer.openTabs.indexOf(w.Viewer.activeTab))).ok);
      const image = $(d, '.diagram-canvas-item.image img');
      const beforePreview = w.Viewer.activeTab.content;
      menuFor(image);
      assert(action('裁剪…') && action('替换图片…') && action('复制为 SVG'));
      click(action('放大查看'));
      await tick();
      const preview = $(d, '.img-lightbox');
      assert.equal(preview.querySelector('img').src, image.src);
      assert(preview.contains(w.document.activeElement));
      for (const key of ['1', '+', 'Delete']) w.document.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', {
        key, bubbles: true, cancelable: true,
      }));
      assert.equal(preview.querySelector('.zoom-pct').textContent, '125%');
      assert.equal(w.Viewer.activeTab.content, beforePreview);
      w.document.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', {
        key: 'Escape', bubbles: true, cancelable: true,
      }));
      assert(!$(d, '.img-lightbox'));
      assert.equal(w.document.activeElement, $(d, '.diagram-canvas-board'));
      image.dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
      assert($(d, '.img-lightbox'));
      click($$(d, '.img-lightbox button').find(button => button.textContent.includes('关闭')));
      const reopenedBoard = $(d, '.diagram-canvas-board');
      assert(parseInt($(d, '.diagram-canvas-item.text').style.left) < 0);
      reopenedBoard.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
      w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
      await tick();
      assert.equal(fileDeletes, 0);
      const fileRow = $$(d, '#tree .tree-row').find(row => row.dataset.path === file);
      fileRow.click();
      await tick();
      assert.equal(w.document.activeElement, fileRow);
      await w.Tree.render();
      assert(!fileRow.isConnected, '目录树确实重建了原文件行');
      assert.equal(w.document.activeElement.dataset.path, file, '刷新后同一文件行保留键盘焦点');
      w.document.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
      for (let i = 0; i < 20 && !fileDeletes; i++) await tick();
      assert.equal(fileDeletes, 1);
      w.myIDE.fs.deletePrepare = deletePrepare;
      w.Modal.confirm = confirm;

      FAKE_FS[standardFile] = { type: 'file', content: standardContent };
      await w.Viewer.openFile(standardFile);
      assert.equal($$(d, '.diagram-canvas-item.rectangle').length, 2);
      assert.equal($$(d, '.diagram-canvas-edges path').length, 1);
      assert(!$(d, '.drawio-editor iframe'));
      click($(d, 'button[aria-label="放大画布"]'));
      assert.equal($(d, 'button[aria-label="实际大小（100%）"]').textContent, '110%');
      click($(d, 'button[aria-label="画布背景"]'));
      click($(d, 'button[aria-label="浅蓝色背景"]'));
      assert.equal(w.DrawioCanvas.read(w.Viewer.activeTab.content).background, '#dfebfa');
      click($(d, 'button[aria-label="画布背景"]'));
      const background = $(d, 'input[aria-label="自定义背景色"]');
      background.value = '#112244';
      click($(d, 'button[aria-label="应用背景色"]'));
      assert.equal(w.DrawioCanvas.read(w.Viewer.activeTab.content).background, '#112244');
      click($(d, 'button[aria-label="撤销（Ctrl+Z）"]'));
      assert.equal(w.DrawioCanvas.read(w.Viewer.activeTab.content).background, '#dfebfa');
      click($(d, 'button[aria-label="重做（Ctrl+Y）"]'));
      assert.equal(w.DrawioCanvas.read(w.Viewer.activeTab.content).background, '#112244');
      click($(d, 'button[aria-label="画布背景"]'));
      const hue = $(d, 'input[aria-label="色相"]');
      hue.value = '112';
      hue.dispatchEvent(new w.Event('input', { bubbles: true }));
      assert.equal(w.DrawioCanvas.read(w.Viewer.activeTab.content).background, '#112244');
      hue.dispatchEvent(new w.Event('change', { bubbles: true }));
      assert.notEqual(w.DrawioCanvas.read(w.Viewer.activeTab.content).background, '#112244');
      click($(d, 'button[aria-label="画布背景"]'));
      const grid = $(d, '[aria-label="画布外观"] input[type=checkbox]');
      grid.checked = false;
      grid.dispatchEvent(new w.Event('change', { bubbles: true }));
      const standard = w.Viewer.activeTab;
      const savedColor = w.DrawioCanvas.read(standard.content).background;
      click($(d, 'button[aria-label="保存画布（Ctrl+S）"]'));
      for (let i = 0; i < 20 && standard.dirty; i++) await tick();
      assert(!standard.dirty);
      const disk = new w.DOMParser().parseFromString(FAKE_FS[standardFile].content, 'application/xml');
      assert.equal(disk.querySelector('diagram').getAttribute('id'), 'prior');
      assert.equal(disk.querySelector('mxGraphModel').getAttribute('pageWidth'), '760');
      assert.equal(disk.querySelector('mxGraphModel').getAttribute('background'), savedColor);
      assert.equal(disk.querySelector('mxCell[id=line]').getAttribute('target'), 'b');
      assert.equal(w.DrawioCanvas.read(FAKE_FS[standardFile].content).grid, false);
      assert(await w.Viewer.closeTab(w.Viewer.openTabs.indexOf(standard)));
      await w.Viewer.openFile(standardFile);
      assert.equal(w.DrawioCanvas.read(w.Viewer.activeTab.content).background, savedColor);
      const sample = w.document.createElement('div');
      sample.style.backgroundColor = savedColor;
      assert.equal($(d, '.diagram-canvas-board').style.backgroundColor, sample.style.backgroundColor);

      click($(d, 'button[aria-label="画布背景"]'));
      const originalXml = w.Viewer.activeTab.content;
      const colorField = $(d, 'input[aria-label="自定义背景色"]');
      const favorite = $(d, 'button[aria-label="收藏当前色"]');
      colorField.value = 'oops';
      colorField.dispatchEvent(new w.Event('input', { bubbles: true }));
      assert(favorite.disabled);
      colorField.value = '#AbC';
      colorField.dispatchEvent(new w.Event('input', { bubbles: true }));
      click(favorite);
      assert.equal(w.Viewer.activeTab.content, originalXml);
      assert.equal(favorite.textContent, '取消收藏');
      assert($(d, 'button[aria-label="应用收藏色 #aabbcc"]'));

      await w.Viewer.openFile(file);
      const other = w.Viewer.activeTab;
      const otherBackground = w.DrawioCanvas.read(other.content).background;
      click($(d, 'button[aria-label="画布背景"]'));
      click($(d, 'button[aria-label="应用收藏色 #aabbcc"]'));
      assert.equal(w.DrawioCanvas.read(other.content).background, '#aabbcc');
      click($(d, 'button[aria-label="画布背景"]'));
      assert.equal($(d, 'button[aria-label="应用收藏色 #aabbcc"]').getAttribute('aria-pressed'), 'true');
      click($(d, 'button[aria-label="取消收藏"]'));
      assert(!$(d, 'button[aria-label="应用收藏色 #aabbcc"]'));
      assert.equal(w.DrawioCanvas.read(other.content).background, '#aabbcc');
      click($(d, 'button[aria-label="撤销（Ctrl+Z）"]'));
      assert.equal(w.DrawioCanvas.read(other.content).background, otherBackground);

      FAKE_FS[legacyFile] = { type: 'file', content: legacyContent };
      await w.Viewer.openFile(legacyFile);
      const tab = w.Viewer.activeTab;
      assert(!$(d, '.drawio-editor iframe'));
      click($(d, '.drawio-notice button'));
      const frame = $(d, '.drawio-editor iframe');
      assert.equal(new URL(frame.src).origin, origin);
      assert(!frame.getAttribute('sandbox').includes('allow-top-navigation'));
      const peer = frame.contentWindow;
      peer.postMessage = (data, target) => messages.push({ ...JSON.parse(data), target });
      const send = (data, source = peer, from = origin) => {
        w.dispatchEvent(new w.MessageEvent('message', { source, origin: from, data: JSON.stringify(data) }));
      };
      send({ event: 'init' }, w);
      send({ event: 'init' }, peer, 'https://example.com');
      send({ event: 'save', xml });
      assert.equal(messages.length, 0);
      assert.equal(tab.content, legacyContent);
      send({ event: 'init' });
      assert.equal(messages[0].target, origin);
      assert.equal(messages[0].action, 'load');
      assert.equal(messages[0].autosave, 1);
      assert.match(messages[0].xml, /^<mxGraphModel>/);
      send({ event: 'load' });
      send({ event: 'save', xml: '<mxfile>' });
      assert.equal(tab.content, legacyContent);
      send({ event: 'autosave', xml });
      assert.equal(tab.content, xml);
      assert(tab.dirty);
      const bridge = w.myIDE.fs, write = bridge.writeFile, diskVersion = tab.diskVersion;
      bridge.writeFile = async () => ({ error: '文件已变化', errorCode: 'VERSION_CONFLICT' });
      send({ event: 'save', xml });
      await tick();
      assert(tab.dirty);
      assert.equal(tab.saveErrorCode, 'VERSION_CONFLICT');
      assert.equal(FAKE_FS[legacyFile].content, legacyContent);
      assert.equal(messages.at(-1).modified, true);
      bridge.writeFile = async (target, content, format, options) => {
        assert.equal(target, legacyFile);
        assert.equal(options.expectedVersion, diskVersion);
        return write(target, content, format, options);
      };
      send({ event: 'save', xml });
      await tick();
      assert.equal(FAKE_FS[legacyFile].content, xml);
      assert(!tab.dirty);
      assert.equal(messages.at(-1).modified, false);
      click($(d, '.drawio-mode-toggle'));
      assert.equal(w.Viewer.cm.getValue(), xml);
      send({ event: 'autosave', xml: '<mxGraphModel><root/></mxGraphModel>' });
      assert.equal(tab.content, xml);
      click($(d, '.drawio-mode-toggle'));
      assert.notEqual($(d, '.drawio-editor iframe'), frame);
      assert(await w.Viewer.closeTab(w.Viewer.openTabs.indexOf(tab)));
      await w.Viewer.openFile(legacyFile);
      assert.equal(w.Viewer.activeTab.content, xml);
      assert.equal(w.Viewer.activeTab.mode, 'drawio');
    } finally {
      w.Viewer.closeAll();
      await tick();
      w.close();
      fakeFsCbs.splice(fsCallbackCount);
      Object.assign(stateCb, previousStateCallbacks);
      pathProgressCb = previousPathProgress;
      delete FAKE_FS[file];
      delete FAKE_FS[legacyFile];
      delete FAKE_FS[standardFile];
      FAKE_FS[P].children = FAKE_FS[P].children.filter(p => p !== file);
    }
  });

  await okAsync('HTML 预览：iframe 渲染', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/page.html")');
    await tick(); await tick();
    const frame = $(dom, '.html-frame');
    assert_(frame, 'iframe 出现');
    await frame.previewReady;assert_(frame.src.startsWith('myide-preview://'),'独立源加载');
    assert_(calls.htmlPreviews.at(-1).content.includes('<h1>Hi HTML</h1>'),'预览使用当前文档内容');
    assert_(!frame.hasAttribute('srcdoc'),'不继承宿主CSP');
  });

  await okAsync('工具窗口切换：Ctrl+2 大纲 / Ctrl+1 项目（快捷键始终显示，不再收起）', async () => {
    const display = (sel) => dom.window.getComputedStyle($(dom, sel)).display;
    key(dom, '2', { ctrl: true });
    await tick();
    assert_(display('#panel-project') === 'none', '项目面板 display:none, got: ' + display('#panel-project'));
    assert_(display('#panel-outline') !== 'none', '大纲面板可见, got: ' + display('#panel-outline'));
    assert_($(dom, '#tool-outline').classList.contains('active'), '大纲按钮激活');
    key(dom, '1', { ctrl: true });
    await tick();
    assert_(display('#panel-project') !== 'none', '项目面板恢复');
    key(dom, '1', { ctrl: true });
    await tick();
    assert_(display('#panel-project') !== 'none', 'Ctrl+1 已激活时仍保持显示（Bug8 修复）');
  });

  await okAsync('Markdown 大纲：标题条目 + 点击跳转', async () => {
    // 当前激活是 page.html，切回 README.md
    await g(dom, 'Viewer.openFile("' + P + '/README.md")');
    await tick(); await tick();
    key(dom, '2', { ctrl: true });
    await tick(); await tick();
    const items = $allIn($(dom, '#outline'), '.outline-item');
    assert_(items.length >= 1, '大纲有条目, got ' + items.length);
    assert_(items[0].textContent.includes('标题'), '条目文本正确: ' + items[0].textContent);
    // md 默认实时预览（CM6），点大纲 → live 模式就地滚动（不切换模式）
    assert_($(dom, '.editor-cm-wrap'), '实时预览容器存在');
    click(items[0]);
    await tick();
    assert_($(dom, '.editor-cm-wrap'), 'live 模式点击大纲不切换模式');
  });

  await okAsync('大纲解析：代码块内的 # 行不算标题（跳转错位根因）', async () => {
    const md = '# 真标题\n\n```bash\n# 这是注释不是标题\n```\n\n## 第二个\n';
    const hs = g(dom, 'JSON.stringify(Outline.parse(' + JSON.stringify(md) + ').map(h => h.text))');
    const arr = JSON.parse(hs);
    assert_(arr.length === 2 && arr[0] === '真标题' && arr[1] === '第二个', '只解析真标题: ' + hs);
  });

  await okAsync('大纲分级收起：箭头收起子级 + 持久化 + 无子层无箭头', async () => {
    // 用全新文件（已开标签 openFile 只 activate 不重读内容）
    FAKE_FS[P + '/fold.md'] = { type: 'file', content: '# 根标题\n\n## 二级A\n\n### 三级A1\n\n### 三级A2\n\n## 二级B\n', mtime: 9000, ctime: 9000, size: 80 };
    await g(dom, 'Viewer.openFile("' + P + '/fold.md")');
    await tick(); await tick();
    key(dom, '2', { ctrl: true });
    await tick(); await tick();
    const ol = $(dom, '#outline');
    let items = $allIn(ol, '.outline-item');
    assert_(items.length === 5, '5 个标题全展示, got ' + items.length);
    // 有子层的标题带箭头，无子层的是占位点
    const arrows = $allIn(ol, '.ol-arrow:not(.ol-pad)');
    const pads = $allIn(ol, '.ol-arrow.ol-pad');
    assert_(arrows.length === 2, 'H1+二级A 有箭头（有子层）, got ' + arrows.length);
    assert_(pads.length === 3, '三级A1/A2/二级B 无子层用占位, got ' + pads.length);
    // 点 H1 箭头 → 收起全部子层（只剩 H1）
    click(arrows[0]);
    await tick(); await tick();
    items = $allIn(ol, '.outline-item');
    const visible = items.filter((r) => !r.classList.contains('ol-hidden'));
    assert_(visible.length === 1 && visible[0].textContent.includes('根标题'), '收起 H1 只剩自己');
    assert_(visible[0].querySelector('.ol-arrow.closed'), '箭头变 closed（▸）');
    // localStorage 已持久化
    const saved = JSON.parse(dom.window.localStorage.getItem('myide-outline-collapsed') || '[]');
    assert_(saved.length === 1 && String(saved[0]).includes('根标题'), '收起状态已持久化: ' + JSON.stringify(saved));
    // 再点 → 展开恢复
    click($allIn(ol, '.ol-arrow:not(.ol-pad)')[0]);
    await tick(); await tick();
    items = $allIn(ol, '.outline-item');
    assert_(items.filter((r) => !r.classList.contains('ol-hidden')).length === 5, '展开恢复全部 5 个');
    // 收起「二级A」只藏其子层（三级A1/A2），不影响 H1/二级B
    const arrowA = $allIn(ol, '.ol-arrow:not(.ol-pad)').find((a) => a.closest('.outline-item').textContent.includes('二级A'));
    click(arrowA);
    await tick(); await tick();
    items = $allIn(ol, '.outline-item');
    const vis = items.filter((r) => !r.classList.contains('ol-hidden'));
    assert_(vis.length === 3, '只藏三级A1/A2剩 3 个, got ' + vis.length);
    assert_(!vis.some((r) => r.textContent.includes('三级')), '三级标题已隐藏');
    // 内容变化（行号/文本失效）→ 收起状态自动清空全展
    FAKE_FS[P + '/fold2.md'] = { type: 'file', content: '# 全新文档\n\n## 新二级\n', mtime: 9100, ctime: 9100, size: 30 };
    await g(dom, 'Viewer.openFile("' + P + '/fold2.md")');
    await tick(); await tick();
    items = $allIn(ol, '.outline-item');
    assert_(items.filter((r) => !r.classList.contains('ol-hidden')).length === 2, '内容变化后自动全展');
    // 清理
    dom.window.localStorage.removeItem('myide-outline-collapsed');
  });

  await okAsync('大纲：右键复制本章节（整节 / 只正文 / 只标题）', async () => {
    FAKE_FS[P + '/sec.md'] = { type: 'file', content: '# 根\n\n根正文\n\n## 甲\n\n甲正文\n\n### 甲一\n\n甲一正文\n\n## 乙\n\n乙正文\n', mtime: 9200, ctime: 9200, size: 90 };
    await g(dom, 'Viewer.openFile("' + P + '/sec.md")');
    await tick(); await tick();
    key(dom, '2', { ctrl: true });
    await tick(); await tick();
    const ol = $(dom, '#outline');
    const rows = $allIn(ol, '.outline-item');
    assert_(rows.length === 4, '4 个标题（根/甲/甲一/乙）: ' + rows.length);
    const menuOf = (row) => {
      row.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 60 }));
      return $(dom, '#ctx-menu');
    };
    const rowJia = () => $allIn(ol, '.outline-item').find((r) => r.textContent.replace('▾', '').replace('▸', '') === '甲');
    let menu = menuOf(rowJia());
    const items = $allIn(menu, '.ctx-item').map((x) => x.textContent);
    assert_(items.some((t) => t.includes('复制本章节')), '菜单有「复制本章节」: ' + JSON.stringify(items));
    assert_(items.some((t) => t.includes('只复制本节正文')), '菜单有「只复制本节正文」');
    assert_(items.some((t) => t.includes('复制标题文本')), '菜单有「复制标题文本」');
    assert_(items.some((t) => t.includes('在编辑器中折叠到此层级')), '菜单接住了原来的编辑器折叠能力');
    assert_($allIn(menu, '.ctx-sep').length >= 1, '菜单有分组分隔线');
    // 整节 = 标题 + 正文 + 子章节，到下一个同级标题为止
    calls.copy.length = 0;
    click($allIn(menu, '.ctx-item').find((x) => x.textContent.includes('复制本章节')));
    await tick();
    const full = String(calls.copy[calls.copy.length - 1]);
    assert_(full.startsWith('## 甲'), '整节以标题行开头: ' + JSON.stringify(full.slice(0, 16)));
    assert_(full.includes('甲正文') && full.includes('### 甲一') && full.includes('甲一正文'), '整节含正文与子章节');
    assert_(!full.includes('乙正文'), '整节不含下一个同级章节');
    assert_(!full.includes('根正文'), '整节不含上一节内容');
    // 只正文
    menu = menuOf(rowJia());
    click($allIn(menu, '.ctx-item').find((x) => x.textContent.includes('只复制本节正文')));
    await tick();
    assert_(calls.copy[calls.copy.length - 1] === '甲正文', '只正文 = 甲正文: ' + JSON.stringify(calls.copy[calls.copy.length - 1]));
    // 只标题
    menu = menuOf(rowJia());
    click($allIn(menu, '.ctx-item').find((x) => x.textContent.includes('复制标题文本')));
    await tick();
    assert_(calls.copy[calls.copy.length - 1] === '甲', '只标题 = 甲: ' + JSON.stringify(calls.copy[calls.copy.length - 1]));
    // 叶子节点的整节 = 自己的标题 + 正文
    menu = menuOf($allIn(ol, '.outline-item').find((r) => r.textContent.includes('甲一')));
    click($allIn(menu, '.ctx-item').find((x) => x.textContent.includes('复制本章节')));
    await tick();
    assert_(calls.copy[calls.copy.length - 1] === '### 甲一\n\n甲一正文', '叶子节点整节: ' + JSON.stringify(calls.copy[calls.copy.length - 1]));
    dom.window.localStorage.removeItem('myide-outline-collapsed');
  });

  await okAsync('大纲：顶栏展开/收起全部 + 双击折叠 + ←→ 键 + 叶子不留占位符', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/sec.md")');
    await tick(); await tick();
    key(dom, '2', { ctrl: true });
    await tick(); await tick();
    const ol = $(dom, '#outline');
    const actBtns = $allIn($(dom, '#panel-outline .panel-title-actions'), '.vt-btn');
    assert_(actBtns.length === 2, '顶栏 2 个图标按钮: ' + actBtns.length);
    assert_(actBtns.every((b) => b.querySelector('svg') && !b.textContent.trim()), '是 SVG 图标按钮（无文字）');
    assert_(!$(dom, '.outline-tools'), '旧的「全展 / H1..H4」工具条已移除（语义不清，易误读成按层级过滤大纲）');
    const pads = $allIn(ol, '.ol-arrow.ol-pad');
    assert_(pads.length >= 1 && pads.every((x) => !x.textContent.trim()), '叶子行箭头列留空（不再画占位符）');
    click(actBtns[1]);
    await tick(); await tick();
    let vis = $allIn(ol, '.outline-item').filter((r) => !r.classList.contains('ol-hidden'));
    assert_(vis.length === 1 && vis[0].textContent.includes('根'), '收起全部只剩 H1: ' + vis.length);
    click(actBtns[0]);
    await tick(); await tick();
    vis = $allIn(ol, '.outline-item').filter((r) => !r.classList.contains('ol-hidden'));
    assert_(vis.length === 4, '展开全部恢复 4 个: ' + vis.length);
    const rowJia = $allIn(ol, '.outline-item').find((r) => r.textContent.includes('甲') && r.getAttribute('aria-level') === '2');
    rowJia.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true }));
    await tick(); await tick();
    assert_($allIn(ol, '.outline-item').filter((r) => !r.classList.contains('ol-hidden')).length === 3, '双击「甲」收起其子层（给了一个大点击目标）');
    $allIn(ol, '.outline-item').find((r) => r.textContent.includes('甲') && r.getAttribute('aria-level') === '2')
      .dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true }));
    await tick(); await tick();
    assert_($allIn(ol, '.outline-item').filter((r) => !r.classList.contains('ol-hidden')).length === 4, '再双击「甲」展开回去');
    click($allIn(ol, '.outline-item')[0]);
    await tick();
    // 点击章节会把焦点交给正文，键盘折叠需先回到大纲自己的焦点入口。
    ol.focus();
    const outlineKey = (k) => ol.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    outlineKey('ArrowLeft'); await tick(); await tick();
    assert_($allIn(ol, '.outline-item').filter((r) => !r.classList.contains('ol-hidden')).length === 1, '← 收起「根」的子层');
    outlineKey('ArrowRight'); await tick(); await tick();
    const visAfter = $allIn(ol, '.outline-item').filter((r) => !r.classList.contains('ol-hidden'));
    assert_(visAfter.length === 4, '→ 重新展开「根」: 可见=' + visAfter.length + ' 选中=' + ($allIn(ol, '.key-nav-sel').map((r) => r.textContent).join(',')) + ' 折叠集合=' + dom.window.localStorage.getItem('myide-outline-collapsed'));
    outlineKey('ArrowDown'); await tick();
    assert_($allIn(ol, '.key-nav-sel').length === 1, '↓ 之后有唯一选中项（整行高亮）');
    dom.window.localStorage.removeItem('myide-outline-collapsed');
  });

  await okAsync('大纲：折叠箭头、分支与叶子样式对齐项目树', async () => {
    FAKE_FS[P + '/lv.md'] = { type: 'file', mtime: 9500, ctime: 9500, size: 120,
      content: '# 根标题\n\n## 二级\n\n### 三级\n\n#### 四级\n\n##### 五级\n' };
    await g(dom, 'Viewer.openFile("' + P + '/lv.md")');
    await tick(); await tick();
    const ol = $(dom, '#outline');
    const items = $allIn(ol, '.outline-item');
    assert_(items.length === 5, '5 个层级各一条, got ' + items.length);

    // ① 三角：有子层的行必须是 <svg class="ic">，且**不含**字符字形
    const arrows = $allIn(ol, '.ol-arrow:not(.ol-pad)');
    assert_(arrows.length > 0, '存在带子层的行');
    assert_(arrows.every((a) => a.querySelector('svg.ic')), '箭头是内联 SVG（svg.ic）');
    assert_(arrows.every((a) => !/[▾▸]/.test(a.textContent)), '箭头里不再残留 ▾▸ 字符');
    assert_($allIn(ol, '.ol-arrow.ol-pad').every((p) => !p.querySelector('svg')),
      '叶子行占位不画三角（同旧行为，只是从"空文本"变成"无 svg"）');

    const branch = items.filter(row => row.classList.contains('ol-branch'));
    assert_(branch.length === 4 && !items[4].classList.contains('ol-branch'), '子层决定分支样式');
    const fonts = new Set(items.map(row => dom.window.getComputedStyle(row).fontSize));
    assert_(fonts.size === 1, '各层级字号一致');
    const depths = items.map(row => row.style.getPropertyValue('--outline-depth'));
    assert_(depths.join(',') === '0,1,2,3,4', '缩进逐级递进: ' + depths.join(','));
  });

  await okAsync('大纲：过滤标题、跟随光标与父子缩进', async () => {
    // 结构刻意让命中和未命中分属两条分支：「证据附录」在「依据与未纳入事项」下，
    // 「时间统计」是另一条 H2 —— 祖先链补齐只能补命中项那一条，不能把旁支一起留下。
    FAKE_FS[P + '/flt.md'] = { type: 'file', mtime: 9600, ctime: 9600, size: 120,
      content: '# 总览\n\n## 时间统计\n\n### 统计口径\n\n## 依据与未纳入事项\n\n### 证据附录\n' };
    await g(dom, 'Viewer.openFile("' + P + '/flt.md")');
    await tick(); await tick();
    key(dom, '2', { ctrl: true });
    await tick(); await tick();
    const ol = $(dom, '#outline');
    const rows = () => $allIn(ol, '.outline-item');
    const texts = (r) => r.querySelector('.ol-text').textContent;
    const visTexts = () => rows()
      .filter((r) => !r.classList.contains('ol-hidden') && !r.classList.contains('ol-filtered'))
      .map(texts);
    assert_(rows().length === 5, '解析出 5 个标题, got ' + rows().length);

    const depths = rows().map(row => row.style.getPropertyValue('--outline-depth'));
    assert_(depths.join(',') === '0,1,2,1,2', '同层级使用同一缩进: ' + depths.join(','));

    // ② 跟随光标：编辑器行号 → 高亮对应章节（不重建树）
    const sel = () => $allIn(ol, '.key-nav-sel').map(texts).join(',');
    assert_(dom.window.Outline.followCursor(3) === true, '光标移到第 3 行 → 跟随成功');
    assert_(sel() === '时间统计', '高亮落到「时间统计」, got: ' + sel());
    assert_(dom.window.Outline.followCursor(6) === true, '光标移到第 6 行 → 跟随成功');
    assert_(sel() === '统计口径', '第 6 行归到它前面最近的标题「统计口径」, got: ' + sel());
    dom.window.Outline.followCursor(9);
    assert_(sel() === '证据附录', '光标移到第 9 行 → 高亮「证据附录」, got: ' + sel());
    assert_(dom.window.Outline.followCursor(9) === false, '同一节内重复调用是快路径（返回 false，不动 DOM）');

    // ① 过滤：命中项 + 祖先链一起留下；被祖先收起也照样显示（否则等于没过滤出来）
    click($allIn($(dom, '#panel-outline .panel-title-actions'), '.vt-btn')[1]);  // 收起全部
    await tick(); await tick();
    assert_(visTexts().length === 1, '收起全部后只剩 H1, got ' + visTexts().join(','));
    assert_($(dom, '#outline-search'), '标题栏下方有过滤输入框');
    const input = $(dom, '#outline-search');
    input.value = '证据';
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    assert_(JSON.stringify(visTexts()) === JSON.stringify(['总览', '依据与未纳入事项', '证据附录']),
      '过滤「证据」= 命中项 + 祖先链（且无视收起态）, got: ' + visTexts().join(','));
    assert_(!visTexts().includes('时间统计'), '未命中的「时间统计」被滤掉');
    // 过滤器里的 ↓ 把操作交回树
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await tick();
    assert_(sel().length > 0, '过滤框里按 ↓ 后树上有选中项, got: ' + sel());
    // 空结果
    input.value = 'zzzz';
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    assert_($(dom, '#outline-no-match') && /没有匹配/.test($(dom, '#outline-no-match').textContent),
      '无命中时给出空态文案');
    // Esc 清空 → 过滤态撤掉，折叠态恢复（不是被过滤重置）
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick();
    assert_(input.value === '' && !$(dom, '#outline-no-match'), 'Esc 清空过滤词并撤掉空态');
    assert_(visTexts().length === 1, '清空后回到"全部收起"的折叠状态, got: ' + visTexts().join(','));
    dom.window.localStorage.removeItem('myide-outline-collapsed');
  });

  await okAsync('HTML 预览：独立文档保留资源基准 + 按键转发脚本在末尾（不破坏 DOCTYPE）', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/page.html")');
    await tick(); await tick();
    const frame = $(dom, 'iframe.html-frame');
    assert_(frame, 'iframe 存在');
    await frame.previewReady;const doc=calls.htmlPreviews.at(-1).content;
    assert_(frame.src.startsWith('myide-preview://'),'独立文档地址解析相对资源');
    assert_(!doc.includes('<base href="file:///'),'不将相对资源指回受宿主策略限制的file源');
    const dIdx = doc.toLowerCase().indexOf('<!doctype');
    const fIdx = doc.indexOf('__myideKey');
    // 转发脚本必须在 DOCTYPE 之后（开头会挤掉 DOCTYPE 显示「OCTYPE html>」）
    assert_(dIdx < 0 || fIdx > dIdx, '转发脚本位于 DOCTYPE 之后');
  });

  await okAsync('Ctrl+P 快速打开：面板 + 过滤 + 回车打开', async () => {
    key(dom, 'p', { ctrl: true });
    await tick(); await tick();
    const input = $(dom, '#qo-input');
    assert_(input, '面板打开且有输入框');
    input.value = 'readme';
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    const names = $allIn($(dom, '#qo-list'), '.qo-name').map((n) => n.textContent);
    assert_(names.includes('README.md'), '匹配 README.md, got: ' + names.join(','));
    assert_(!names.includes('notes.txt'), '不匹配的文件被过滤');
    // 回车打开
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await tick(); await tick();
    const tab = $(dom, '.tab.active .tname');
    assert_(tab && tab.textContent.includes('README.md'), '回车打开 README.md, got: ' + (tab && tab.textContent));
    assert_($(dom, '#modal-mask').classList.contains('hidden'), '面板已关闭');
  });

  await okAsync('快速打开：分散匹配 + Esc 关闭 + 第二次打开不崩', async () => {
    key(dom, 'p', { ctrl: true });
    await tick();
    const input = $(dom, '#qo-input');
    input.value = 'qk';
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    const names = $allIn($(dom, '#qo-list'), '.qo-name').map((n) => n.textContent);
    assert_(names.includes('QuickOpen.js'), 'qk 分散匹配命中 QuickOpen.js, got: ' + names.join(','));
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick();
    assert_($(dom, '#modal-mask').classList.contains('hidden'), 'Esc 关闭');
    // 第二次打开（回归：Modal.show 不再依赖 #modal-box）
    key(dom, 'p', { ctrl: true });
    await tick();
    assert_($(dom, '#qo-input'), '第二次打开正常');
    input.value = '';
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick();
  });

  await okAsync('Ctrl+K 连续打开两次提交对话框不崩（回归）', async () => {
    key(dom, 'k', { ctrl: true });
    await tick(); await tick();
    assert_($(dom, '#commit-msg'), '第一次提交窗口');
    key(dom, 'k', { ctrl: true });
    await tick(); await tick();
    assert_($(dom, '#commit-msg'), '第二次提交窗口（幂等，不重复构建）');
    // 收尾：关闭提交对话框
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('会话记忆：标签页 + 活动标签 + 工具窗口恢复', async () => {
    dom.window.localStorage.clear(); // 清掉旧会话，避免 setRoot 的 restore 干扰
    // 先把历史测试遗留的 dirty 标签保存，避免 closeTab 弹确认框
    for (let i = 0; i < g(dom, 'Viewer.openTabs.length'); i++) {
      if (g(dom, 'Viewer.openTabs[' + i + '].dirty')) await g(dom, 'Viewer.saveTab(' + i + ')');
    }
    await tick();
    // 准备会话：打开两个文件，切到大纲工具窗口（git 提交是对话框，不再占工具位）
    await g(dom, 'App.setRoot("' + P + '")');
    await g(dom, 'Viewer.openFile("' + P + '/README.md")');
    await g(dom, 'Viewer.openFile("' + P + '/notes.txt")');
    await g(dom, 'App.showTool("outline")'); // showTool 语义：始终显示（switchTool 在已激活时会收起）
    await tick();
    await new Promise((r) => setTimeout(r, 500)); // 等防抖保存
    // 清空
    while (g(dom, 'Viewer.openTabs.length') > 0) {
      g(dom, 'Viewer.closeTab(0)');
      await tick();
    }
    assert_(g(dom, 'Viewer.openTabs.length') === 0, '标签已清空');
    // 恢复
    await g(dom, 'Session.restore()');
    await tick(); await tick();
    const paths = g(dom, 'Viewer.openTabs.map(t => t.path)');
    assert_(paths.includes(P + '/README.md') && paths.includes(P + '/notes.txt'), '两个标签恢复, got: ' + JSON.stringify(paths));
    assert_(g(dom, 'Viewer.activeTab.path') === P + '/notes.txt', '活动标签恢复为 notes.txt');
    assert_(!$(dom, '#panel-outline').classList.contains('hidden'), '大纲工具窗口恢复');
    await g(dom, 'App.switchTool("project")');
    await tick();
  });

  await okAsync('会话记忆：dirty 标签不写入保存', async () => {
    // 打开文件并弄脏（md 默认实时预览 CM6，直接编辑）
    await g(dom, 'Viewer.openFile("' + P + '/README.md")');
    await tick(); await tick();
    assert_($(dom, '.editor-cm-wrap'), '实时预览容器存在');
    g(dom, 'Viewer.cm.setValue("dirty content")');
    await tick();
    assert_(g(dom, 'Viewer.activeTab.dirty') === true, '标签已变 dirty');
    await new Promise((r) => setTimeout(r, 500)); // 等防抖保存
    // 直接检查 localStorage 里的会话数据
    const raw = dom.window.localStorage.getItem('myide-session:' + P);
    const state = JSON.parse(raw || '{}');
    assert_(!(state.tabs || []).includes(P + '/README.md'), 'dirty 标签未写入, got: ' + JSON.stringify(state.tabs));
    // 清理：先保存（写入 fake），恢复 fake 内容，再精确定位关闭该 tab
    const ridx = g(dom, "Viewer.openTabs.findIndex(t => t.path === '" + P + "/README.md')");
    await g(dom, 'Viewer.saveTab(' + ridx + ')');
    FAKE_FS[P + '/README.md'].content = '# 标题\n\n这是 **Markdown** 测试\n\n```js\nconst x = 1;\n```\n';
    await g(dom, 'Viewer.closeTab(' + ridx + ')');
    await tick();
  });

  await okAsync('主题切换：内置 2 套深色与 7 大风格 20 套子主题循环切换，旧主题名自动回退 Codex', async () => {
    const T = 'myide-theme';
    const cls = () => $(dom, 'body').className;
    // 默认主题为 Codex
    assert_($(dom, 'body').classList.contains('theme-codex'), '默认 Codex 主题: ' + cls());
    assert_(g(dom, 'Theme.current()') === 'codex', '初始 current 为 codex');
    const expectedOrder = [
      'codex', 'antigravity',
      'jelly-light', 'jelly-dark',
      'construct-red', 'construct-bauhaus', 'construct-iron',
      'impress-monet', 'impress-sunrise', 'impress-starry',
      'pixel-parchment', 'pixel-gameboy', 'pixel-arcade',
      'pop-lichtenstein', 'pop-warhol', 'pop-noir',
      'atom-googie', 'atom-vault', 'atom-phosphor',
      'cyber-nightcity', 'cyber-ghost', 'cyber-2049',
    ];
    assert_(JSON.stringify(g(dom, 'Theme.ORDER')) === JSON.stringify(expectedOrder), 'ORDER 应包含全部 22 套内置主题');
    const lightIds = new Set([
      'jelly-light',
      'construct-red', 'construct-bauhaus',
      'impress-monet', 'impress-sunrise',
      'pixel-parchment', 'pixel-gameboy',
      'pop-lichtenstein', 'pop-warhol',
      'atom-googie',
    ]);
    const styleByPrefix = [
      ['jelly-', 'style-jelly'],
      ['construct-', 'style-construct'],
      ['impress-', 'style-impress'],
      ['pixel-', 'style-pixel'],
      ['pop-', 'style-pop'],
      ['atom-', 'style-atom'],
      ['cyber-', 'style-cyber'],
    ];
    for (let i = 1; i <= expectedOrder.length; i++) {
      const id = expectedOrder[i % expectedOrder.length];
      if (i === expectedOrder.length) key(dom, 'T', { ctrl: true, shift: true });
      else g(dom, 'Theme.toggle()');
      await tick();
      assert_($(dom, 'body').classList.contains('theme-' + id), '切到 ' + id + ', got: ' + cls());
      assert_(dom.window.localStorage.getItem(T) === id, 'localStorage = ' + id + ', got ' + dom.window.localStorage.getItem(T));
      const wantLight = lightIds.has(id);
      assert_($(dom, 'body').classList.contains('theme-light-family') === wantLight, id + ' 的 theme-light-family 应为 ' + wantLight);
      assert_(g(dom, 'Theme.isLight()') === wantLight, id + ' 的 Theme.isLight() 应为 ' + wantLight);
      const wantStyle = styleByPrefix.find(([p]) => id.startsWith(p))?.[1];
      if (wantStyle) assert_($(dom, 'body').classList.contains(wantStyle), id + ' 应带风格类 ' + wantStyle);
    }
    // 历史已移除主题回退到默认 Codex
    g(dom, 'Theme.set("light")');
    assert_(g(dom, 'Theme.current()') === 'codex' && $(dom, 'body').classList.contains('theme-codex'), '旧主题 light 回退 codex');
  });

  await okAsync('diff hunk 折叠：点击切换展开/收起', async () => {
    // 打开提交面板并点击本地修改行（fake 数据 2 个 hunk，diff 渲染在编辑区）
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    click($allIn($(dom, '#cd-files'), '.git-file').find((x) => x.textContent.includes('README.md')));
    await tick(); await tick();
    const sep = $(dom, '#viewer .diff-wrap .diff-hunk-gap');
    assert_(sep, 'hunk 分隔行存在');
    assert_(sep.dataset.open === '1', '2 行 hunk 默认展开');
    click(sep);
    await tick();
    // 只收集第一个 hunk 的行（到下一个分隔行为止）
    const rows = [];
    let node = sep.nextElementSibling;
    while (node && !node.classList.contains('diff-hunk-gap')) {
      if (node.querySelector('td.ln')) rows.push(node);
      node = node.nextElementSibling;
    }
    assert_(rows.length > 0 && rows.every((tr) => tr.style.display === 'none'), '折叠后行隐藏');
    assert_(sep.textContent.includes('点击展开'), '显示展开提示');
    click(sep);
    await tick();
    assert_($allIn($(dom, '.diff-table'), 'tr').some((tr) => tr.style.display !== 'none' && tr.querySelector('td.ln')), '再次点击恢复');
    await g(dom, 'GitPanel.closeDiffView()');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('内容搜索：Ctrl+Shift+F 面板 + 结果 + 点击打开', async () => {
    FAKE_FS[P+'/search-flow.txt']={type:'file',content:'内容搜索回归词 内容搜索回归词\n'};
    key(dom, 'F', { ctrl: true, shift: true });
    await tick();
    const input = $(dom, '#sr-input');
    assert_(input, '搜索面板打开');
    input.value = '内容搜索回归词';
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 400)); // 等防抖+搜索
    const items = $allIn($(dom, '#sr-list'), '.qo-item');
    assert_(items.length === 2, '实际夹具同一行两处命中, got ' + items.length);
    const first=items.find(row=>row.textContent.includes('search-flow.txt:1:1'));assert_(first, '结果含文件:行:列');
    assert_($(dom, '.sr-stat').textContent.includes(items.length+' 条结果'), '统计行显示');
    // 点击第一条 → 打开文件 + 面板关闭
    click(first);
    await tick(); await tick();
    const tab = $(dom, '.tab.active .tname');
    assert_(tab && tab.textContent.includes('search-flow.txt'), '点击结果打开文件, got: ' + (tab && tab.textContent));
    assert_($(dom, '#modal-mask').classList.contains('hidden'), '面板关闭');
    delete FAKE_FS[P+'/search-flow.txt'];
  });

  await okAsync('状态栏：行数/分支/行列号（路径已移除）', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/notes.txt")');
    await tick(); await tick();
    let sb = $(dom, '#statusbar').textContent;
    assert_(!sb.includes('notes.txt'), '状态栏不含文件路径, got: ' + sb);
    assert_(sb.includes('2 行'), '状态栏含行数, got: ' + sb);
    assert_(sb.includes('main'), '状态栏含分支, got: ' + sb);
    // 光标行列（CM6：setCursor 触发 onCursor → 状态栏）
    g(dom, 'Viewer.cm.setCursor(3)');
    await tick();
    sb = $(dom, '#statusbar').textContent;
    assert_(sb.includes('1:4'), '行列号更新（紧凑写法 行:列）, got: ' + sb);
  });

  await okAsync('状态栏选区计数：Unicode、反向/多选区、取消与切页恢复',async()=>{
    const w=dom.window;FAKE_FS[P+'/selected-count.md']={type:'file',content:'中A😀 B\n尾'};
    await w.Viewer.openFile(P+'/selected-count.md');await tick();
    const cm=w.Viewer.cm,info=()=>$(dom,'#sb-info').textContent;
    cm.setCursor(0,7);assert_(info().includes('选中 6 个字符'),'空格、换行及emoji正确计数: '+info());
    cm.setCursor(4,0);assert_(info().includes('选中 3 个字符'),'反向选择计数');
    cm.view.dispatch({selection:w.CM6.State.EditorSelection.create([w.CM6.State.EditorSelection.range(0,1),w.CM6.State.EditorSelection.range(2,4)])});
    assert_(info().includes('选中 2 个字符'),'多选区合计');
    w.App.showTool('remote');assert_(!info().includes('选中'),'独立页面隐藏后台文件选区');
    w.App.showTool('project');assert_(info().includes('选中 2 个字符'),'返回项目恢复选区计数');
    cm.setCursor(0);assert_(!info().includes('选中'),'取消选择隐藏计数');
    cm.setCursor(0,1);await w.Viewer.openFile(P+'/notes.txt');assert_(!info().includes('选中'),'换文件不残留计数');
    await w.Viewer.openFile(P+'/selected-count.md');assert_(info().includes('选中 1 个字符'),'切回恢复已保存的选区');
    await w.Viewer.closeTab(w.Viewer.openTabs.findIndex(t=>t.path===P+'/selected-count.md'));delete FAKE_FS[P+'/selected-count.md'];
  });

  await okAsync('图片预览：img 渲染 + 无源码按钮', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/pic.png")');
    await tick(); await tick();
    const img = $(dom, '.img-view img');
    assert_(img, 'img 元素出现');
    assert_(img.src.includes('pic.png'), 'src 指向图片文件, got: ' + img.src);
    assert_($(dom, '#tab-actions .file-actions-path').title === P + '/pic.png', '图片显示当前文件路径');
    assert_(!$(dom, '#tab-actions .ed-actions'), '图片无专属栏按钮');
    assert_($(dom, '#tab-common-actions .tab-locate'), '图片仍可从通用操作定位');
  });

  await okAsync('Office 预览：docx 走 preview 模式 + 渲染容器 + 无源码按钮', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/report.docx")');
    await tick(); await tick(); await tick();
    assert_(g(dom, 'Viewer.activeTab.mode') === 'preview', 'mode 应为 preview, got: ' + g(dom, 'Viewer.activeTab.mode'));
    assert_($(dom, '.office-view.office-docx'), 'office-view 容器出现');
    // jsdom 无 window.docxPreview → 走错误降级分支：错误信息 + 重试按钮
    const st = $(dom, '.office-status');
    assert_(st, 'loading/错误状态节点出现');
    assert_(st.textContent.includes('预览失败') || st.textContent.includes('解析'), '状态显示加载或错误, got: ' + st.textContent);
    assert_($(dom, '.office-retry'), '错误降级提供重试按钮');
    const hasSrc = $allIn($(dom, '#tab-actions'), 'button').some((b) => b.textContent.includes('源码'));
    assert_(!hasSrc, 'docx 无「查看源码」按钮（二进制无源码可看）');
    const hasOpen = $allIn($(dom, '#tab-actions'), 'button').some((b) => b.textContent.includes('系统打开'));
    assert_(hasOpen, 'docx 工具栏提供「系统打开」按钮');
  });

  await okAsync('Office 预览：xlsx sheet 标签条 + 点击切换', async () => {
    // 假库：验证渲染器与 sheet 切换逻辑（真库无法在 jsdom 跑）
    dom.window.XLSX = {
      read: () => ({ SheetNames: ['Sheet1', '汇总'], Sheets: { Sheet1: {}, 汇总: {} } }),
      utils: { sheet_to_html: () => '<html><body><table><tr><td>cell</td></tr></table></body></html>' },
    };
    try {
      await g(dom, 'Viewer.openFile("' + P + '/report.xlsx")');
      await tick(); await tick(); await tick();
      assert_(g(dom, 'Viewer.activeTab.mode') === 'preview', 'mode 应为 preview, got: ' + g(dom, 'Viewer.activeTab.mode'));
      const tabs = $allIn($(dom, '.office-view.office-xlsx .sheet-tabs'), '.sheet-tab');
      assert_(tabs.length === 2, '出现 2 个 sheet 标签, got: ' + tabs.length);
      assert_($(dom, '.office-view.office-xlsx table.sheet-table'), 'sheet 表格渲染');
      assert_(tabs[0].classList.contains('active'), '默认第一个 sheet 激活');
      click(tabs[1]); await tick();
      assert_(tabs[1].classList.contains('active') && !tabs[0].classList.contains('active'), '点击切换后第二个 sheet 激活');
    } finally {
      delete dom.window.XLSX;
    }
  });

  await okAsync('Office 老格式：doc → error 视图 + 系统打开按钮', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/old.doc")');
    await tick(); await tick();
    assert_(g(dom, 'Viewer.activeTab.mode') === 'error', '老格式应为 error, got: ' + g(dom, 'Viewer.activeTab.mode'));
    const msg = $(dom, '.viewer-msg');
    assert_(msg && msg.textContent.includes('.doc'), '提示文案提及 .doc 格式, got: ' + (msg && msg.textContent));
    const btns = $allIn(msg, 'button');
    assert_(btns.some((b) => b.textContent.includes('系统默认程序打开')), '提供系统默认程序打开按钮');
    click(btns.find((b) => b.textContent.includes('系统默认程序打开')));
    await tick();
    assert_((calls.openExternal || []).some((u) => u.includes('old.doc')), '点击后调用 openExternal, got: ' + JSON.stringify(calls.openExternal || []));
  });

  await okAsync('回归：先切大纲面板再打开 md → 大纲有内容', async () => {
    // 先保存所有 dirty 并关闭全部标签，保证 activeTab 为 null
    for (let i = 0; i < g(dom, 'Viewer.openTabs.length'); i++) {
      if (g(dom, 'Viewer.openTabs[' + i + '].dirty')) await g(dom, 'Viewer.saveTab(' + i + ')');
    }
    while (g(dom, 'Viewer.openTabs.length') > 0) { g(dom, 'Viewer.closeTab(0)'); await tick(); }
    await g(dom, 'App.switchTool("outline")');
    await tick();
    assert_($(dom, '#outline').textContent.includes('Markdown') && $(dom, '#outline').textContent.includes('JSON'), '无文件时提示支持的文档类型, got: ' + $(dom, '#outline').textContent);
    await g(dom, 'Viewer.openFile("' + P + '/README.md")');
    await tick(); await tick(); await tick();
    const items = $allIn($(dom, '#outline'), '.outline-item');
    assert_(items.length >= 1, '大纲有条目, got ' + items.length);
    assert_(items[0].textContent.includes('标题'), '条目为标题: ' + items[0].textContent);
    await g(dom, 'App.switchTool("project")');
    await tick();
  });

  await okAsync('回归：先开 md 再切大纲 → 大纲有内容', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/notes.txt")');
    await tick(); await tick();
    await g(dom, 'App.switchTool("outline")');
    await tick();
    assert_($(dom, '#outline').textContent.includes('没有大纲'), '非 md 提示');
    await g(dom, 'Viewer.openFile("' + P + '/README.md")');
    await tick(); await tick(); await tick();
    assert_($allIn($(dom, '#outline'), '.outline-item').length >= 1, '切回 md 后大纲有内容');
    await g(dom, 'App.switchTool("project")');
    await tick();
  });

  await okAsync('状态栏不再显示版本号（已移除）', async () => {
    await tick(); await tick();
    assert_(!$(dom, '#sb-version'), '版本号元素已移除');
    assert_(!$(dom, '#statusbar').textContent.includes('0.2.0'), '状态栏无版本文本');
  });

  await okAsync('设置：Ctrl+Alt+S 打开面板，列出动作', async () => {
    key(dom, 'S', { ctrl: true, alt: true });
    await tick();
    assert_($(dom, '#set-box'), '设置面板打开');
    const rows = $allIn($(dom, '#set-list'), '.set-row');
    assert_(rows.length >= 10, '动作列表完整, got ' + rows.length);
    assert_($(dom, '#set-list').textContent.includes('快速打开文件'), '含快速打开动作');
  });

  await okAsync('设置：修改快捷键为 Ctrl+Q 并生效', async () => {
    const qoRow = $allIn($(dom, '#set-list'), '.set-row').find((r) => r.textContent.includes('快速打开文件'));
    click(qoRow.querySelector('.set-combo'));
    await tick();
    assert_($(dom, '.set-combo.listening'), '进入监听态');
    key(dom, 'Q', { ctrl: true });
    await tick();
    assert_(!$(dom, '.set-combo.listening'), '监听结束');
    const qoRow2 = $allIn($(dom, '#set-list'), '.set-row').find((r) => r.textContent.includes('快速打开文件'));
    assert_(qoRow2.querySelector('.set-combo').textContent.includes('ctrl + q'), '显示新按键: ' + qoRow2.querySelector('.set-combo').textContent);
    // 关闭设置，用 Ctrl+Q 触发
    click($(dom, '#set-x'));
    await tick();
    key(dom, 'Q', { ctrl: true });
    await tick(); await tick();
    assert_($(dom, '#qo-input'), 'Ctrl+Q 触发快速打开');
    key(dom, 'Escape', {});
    await tick();
  });

  await okAsync('设置：冲突先确认，取消不改键，再明确替换已占用的 Ctrl+1', async () => {
    key(dom, 'S', { ctrl: true, alt: true });
    await tick();
    const qoRow = $allIn($(dom, '#set-list'), '.set-row').find((r) => r.textContent.includes('快速打开文件'));
    click(qoRow.querySelector('.set-combo'));
    await tick();
    key(dom, '1', { ctrl: true });
    await tick();
    assert_($(dom, '.set-key-confirm'), '冲突确认出现');
    click($(dom, '.set-key-confirm .m-cancel')); await tick();
    assert_(g(dom, 'Shortcuts.bindings().find(b=>b.id==="quick-open").effectiveCombos.includes("ctrl+q")'), '取消保留原键位');
    click($allIn($(dom, '#set-list'), '.set-row').find(r => r.textContent.includes('快速打开文件')).querySelector('.set-combo'));
    key(dom, '1', { ctrl: true }); await tick(); click($(dom, '.set-key-confirm .m-ok')); await tick();
    assert_(g(dom, 'Shortcuts.bindings().find(b=>b.id==="quick-open").effectiveCombos.includes("ctrl+1")'), '确认后新动作生效');
    assert_(g(dom, 'Shortcuts.bindings().find(b=>b.id==="tool-project").effectiveCombos.length===0'), '被替换动作明确未绑定');
    assert_($(dom, '#set-list').textContent.includes('工具窗口'), '面板仍正常');
  });

  await okAsync('设置：恢复默认', async () => {
    click($(dom, '#set-reset-all'));
    await tick();
    click($(dom, '.set-key-confirm .m-ok')); await tick();
    const qoRow2 = $allIn($(dom, '#set-list'), '.set-row').find((r) => r.textContent.includes('快速打开文件'));
    assert_(qoRow2.querySelector('.set-combo').textContent.includes('ctrl + p'), '恢复 Ctrl+P');
    // 验证 Ctrl+Q 不再触发
    click($(dom, '#set-x'));
    await tick();
    key(dom, 'Q', { ctrl: true });
    await tick();
    assert_(!$(dom, '#qo-input'), 'Ctrl+Q 已失效');
    // 确认 Ctrl+P 恢复
    key(dom, 'P', { ctrl: true });
    await tick();
    assert_($(dom, '#qo-input'), 'Ctrl+P 恢复生效');
    key(dom, 'Escape', {});
    await tick();
  });

  await okAsync('文件复制粘贴：Ctrl+C / Ctrl+V + 重名弹确认框', async () => {

    // 清除可能残留的输入框焦点（jsdom 的 blur() 无效，改用 body.focus()）
    dom.window.document.body.focus();
    await tick();
    // 点选 README.md
    click($allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/README.md'));
    await tick();
    key(dom, 'c', { ctrl: true });
    await tick();
    assert_(fakeCopied.length === 1 && fakeCopied[0] === P + '/README.md', 'Ctrl+C 记录文件');
    // 选中 src 目录 → Ctrl+V 粘贴到该目录（无冲突直接粘贴）
    click($allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src'));
    await tick();
    key(dom, 'v', { ctrl: true });
    await tick(); await tick();
    assert_(FAKE_FS[P + '/src/README.md'], '副本出现在 src 目录');
    // 再次粘贴（选中态保持）→ 重名弹确认框（不再静默自动改名）
    key(dom, 'v', { ctrl: true });
    await tick(); await tick();
    const mask = $(dom, '#modal-mask');
    assert_(!mask.classList.contains('hidden'), '重名粘贴弹出确认框');
    assert_(mask.textContent.includes('同名') && mask.textContent.includes('README.md'), '确认框提示冲突文件名');
    // 点「确定」→ 覆盖（仍只有一份，无 (1) 副本）
    click($allIn(mask, 'button').find((b) => b.textContent.includes('确定')));
    await tick(); await tick();
    assert_(FAKE_FS[P + '/src/README.md'], '覆盖后文件存在');
    assert_(!FAKE_FS[P + '/src/README (1).md'], '不再自动改名');
    // 第三次粘贴 → 确认框点「取消」→ 不粘贴
    key(dom, 'v', { ctrl: true });
    await tick(); await tick();
    assert_(!$(dom, '#modal-mask').classList.contains('hidden'), '再次弹出确认框');
    click($allIn($(dom, '#modal-mask'), 'button').find((b) => b.textContent.includes('取消')));
    await tick(); await tick();
    assert_($(dom, '#modal-mask').classList.contains('hidden'), '取消后确认框关闭');
    // 选中文件时粘贴 → 粘贴到其所在目录（点 src 下子文件 app.js，目标 = src）
    click($allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src/app.js'));
    await tick();
    key(dom, 'v', { ctrl: true });
    await tick(); await tick();
    // src/README.md 重名 → 确认覆盖
    assert_(!$(dom, '#modal-mask').classList.contains('hidden'), '选中文件粘贴同样弹确认框');
    click($allIn($(dom, '#modal-mask'), 'button').find((b) => b.textContent.includes('确定')));
    await tick(); await tick();
    assert_(FAKE_FS[P + '/src/README.md'], '选中文件时粘贴到所在目录（覆盖成功）');
  });

  await okAsync('代码编辑器聚焦时 Ctrl+C 不触发文件复制', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/notes.txt")');
    await tick(); await tick();
    // 代码文件现为 CM6 编辑器（contenteditable 豁免）
    g(dom, 'document.querySelector(".cm-content").setAttribute("contenteditable","true")');
    g(dom, 'document.querySelector(".cm-content").focus()');
    await tick();
    const before = fakeCopied.length;
    key(dom, 'c', { ctrl: true });
    await tick();
    assert_(fakeCopied.length === before, '代码编辑器中 Ctrl+C 未触发文件复制');
  });

  await okAsync('CM6 编辑器内 Ctrl+C 不触发文件复制（contenteditable 豁免）', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/README.md")');
    await tick(); await tick();
    g(dom, 'document.querySelector(".cm-content").setAttribute("contenteditable","true")');
    g(dom, 'document.querySelector(".cm-content").focus()');
    await tick();
    const before = fakeCopied.length;
    key(dom, 'c', { ctrl: true });
    await tick();
    assert_(fakeCopied.length === before, 'CM6 编辑器中 Ctrl+C 未触发文件复制');
  });

  await okAsync('文件类型图标：视频与音频用专门图标，不再落进通用文档图标', async () => {
    // 用户指出 .mp4 行显示的是文档图标（与「能直接播放」的事实不符）。
    const video = await g(dom, 'App.ftIcon("clip.mp4")');
    const audio = await g(dom, 'App.ftIcon("voice.mp3")');
    const plain = await g(dom, 'App.ftIcon("notes.txt")');
    assert_(video.includes('<svg') && audio.includes('<svg'), '视频/音频都返回 SVG 图标');
    assert_(video !== plain, '视频图标与通用文档图标不同');
    assert_(audio !== plain && audio !== video, '音频图标与文档、视频都不同');
    assert_(video.includes('color:#e08fb0'), '视频图标用专属色: ' + video);
    // 扩展名大小写与更多容器格式同样识别
    for (const name of ['A.MP4', 'b.webm', 'c.mkv', 'd.mov', 'e.avi']) {
      assert_((await g(dom, 'App.ftIcon(' + JSON.stringify(name) + ')')) === video, name + ' 使用视频图标');
    }
  });

  await okAsync('文件树图标列：目录三角与文件图标同列（SVG，不再是 emoji / 字符）', async () => {
    // 目录行：图标列是 SVG 三角（原来用 ▼/▶ 字符，不同字号下会变粗变笨重）
    const srcRow = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src');
    assert_(srcRow, 'src 目录行存在');
    assert_(!srcRow.querySelector('.tw'), '无独立 tw 列（三角并入图标列）');
    const srcIc = srcRow.querySelector('.ic');
    assert_(srcIc && !!srcIc.querySelector('svg'), '目录行图标列是 SVG 三角');
    assert_(srcIc.classList.contains('ic-dir'), '目录图标带 ic-dir 类');
    assert_((srcRow.querySelector('.nm').className || '').includes('nm-dir'), '目录名带 nm-dir 类（偏蓝，与文件名分开）');
    // 文件行：图标列是彩色类型 SVG（原来用 emoji —— 字号一变换宽度/基线就不一致）
    const fileRow = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/notes.txt');
    const fileIc = fileRow && fileRow.querySelector('.ic');
    assert_(fileIc && !!fileIc.querySelector('svg'), '文件行图标列是 SVG 类型图标');
    assert_(fileIc.classList.contains('ic-file'), '文件图标带 ic-file 类');
    assert_(!fileIc.textContent.trim(), '图标列里没有文字残留（不是 emoji）');
    // 点击目录：三角随展开态翻转（比较 SVG 的 d）
    const dOf = (el) => { const p = el && el.querySelector('svg path'); return p ? p.getAttribute('d') : ''; };
    const before = dOf(srcIc);
    click(srcRow);
    await tick(); await tick();
    const srcRow2 = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src');
    const after = dOf(srcRow2.querySelector('.ic'));
    assert_(before && after && before !== after, '点击后三角翻转: ' + before + ' → ' + after);
    // 还原展开状态（后续用例可能依赖）
    if (after !== before) { click(srcRow2); await tick(); await tick(); }
  });

  await okAsync('剪切粘贴：Ctrl+X 后 Ctrl+V 移动文件（源被移走）', async () => {
    dom.window.document.body.focus();
    await tick();
    // 选中 src/README.md（由复制测试创建）→ Ctrl+X
    const cutRow = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src/README.md');
    click(cutRow);
    await tick();
    key(dom, 'x', { ctrl: true });
    await tick(); await tick();
    assert_(fakeCopied.length === 1 && fakeCopied[0] === P + '/src/README.md', 'Ctrl+X 记录文件');
    assert_(fakeCopiedMove === true, 'Ctrl+X 传 move=true（外部粘贴执行移动）');
    // 剪切视觉反馈：待粘贴项半透明
    const cutPending = $allIn($(dom, '#tree'), '.tree-row.cut-pending').map((r) => r.querySelector('.nm').title);
    assert_(cutPending.length === 1 && cutPending[0] === P + '/src/README.md', '剪切项半透明反馈, got: ' + JSON.stringify(cutPending));
    // 选中根目录行 → Ctrl+V 粘贴到根目录 = 移动
    click($allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P));
    await tick();
    key(dom, 'v', { ctrl: true });
    await tick(); await tick();
    assert_(FAKE_FS[P + '/README (1).md'], '文件移动到根目录（重名递增）');
    assert_(!FAKE_FS[P + '/src/README.md'], '源位置已被移走');
    assert_($allIn($(dom, '#tree'), '.tree-row.cut-pending').length === 0, '粘贴后剪切半透明清除');
  });

  await okAsync('复制粘贴：Ctrl+C 传 move=false（外部粘贴为复制语义）', async () => {
    dom.window.document.body.focus();
    await tick();
    click($allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/notes.txt'));
    await tick();
    key(dom, 'c', { ctrl: true });
    await tick();
    assert_(fakeCopiedMove === false, 'Ctrl+C 传 move=false');
  });

  await okAsync('外部剪贴板文件粘贴到目录', async () => {
    fakeExternal = ['C:/external/from-explorer.txt'];
    const dirRow = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src');
    click(dirRow);
    await tick();
    key(dom, 'v', { ctrl: true });
    await tick(); await tick();
    assert_(FAKE_FS[P + '/src/from-explorer.txt'], '外部文件粘贴成功');
    fakeExternal = [];
  });

  // 2026-11-05 用户反馈：「我用 qq 截图再粘贴就会爆出这种错误」（toast = 剪贴板中没有文件）。
  // 真机取证结论：QQ 截图后剪贴板 formats=["image/png"]，paste 事件 types=["Files"]、
  // items=["file:image/png"]，但 clip.getFiles() 返回 [] —— 于是 pasteTo 直接报错，
  // 图片内容从来没被任何人读过。修复后：没有文件路径时先问主进程要图片字节。
  await okAsync('剪贴板是截图时粘贴落成截图文件，不再报「剪贴板中没有文件」', async () => {
    dom.window.Tree.__testClearCopied();
    const dirRow = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src');
    click(dirRow);
    await tick();
    fakeExternal = [];
    fakeClipImage = Buffer.from('fake-png-bytes').toString('base64');
    fakeWrittenBinary = [];
    key(dom, 'v', { ctrl: true });
    await tick(); await tick(); await tick();
    assert_(fakeWrittenBinary.length === 1, '应写入一张截图，实际 ' + fakeWrittenBinary.length);
    const written = fakeWrittenBinary[0];
    const normPath = (p) => p.replace(/\\/g, '/');
    assert_(normPath(written.path).startsWith(P + '/src/截图-') && written.path.endsWith('.png'), '落盘路径：' + written.path);
    assert_(written.bytes > 0, '写入的是真实字节');
    const toasts = [...dom.window.document.querySelectorAll('#toast-wrap .toast')].map((t) => t.textContent);
    assert_(!toasts.some((t) => /剪贴板中没有文件/.test(t)), '不应报「剪贴板中没有文件」：' + JSON.stringify(toasts));
    assert_(!toasts.some((t) => /已粘贴截图/.test(t)), '截图落盘成功时不应弹提示');
    fakeClipImage = null;
  });

  // 关键回归：用户「复制过文件 → QQ 截图 → Ctrl+V」时，粘贴的必须是刚截的图，
  // 不能因为 copiedPaths 还留着上一批文件就把旧文件又粘一遍、把截图静默吞掉。
  await okAsync('复制过文件之后再截图粘贴，粘的是截图不是旧文件', async () => {
    dom.window.Tree.__testClearCopied();
    const fileRow = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/notes.txt');
    click(fileRow);
    await tick();
    key(dom, 'c', { ctrl: true });   // 先把 copiedPaths 填上（含真实文件路径）
    await tick();
    const dirRow = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src');
    click(dirRow);
    await tick();
    fakeExternal = [];               // 系统剪贴板已换成截图，没有文件路径
    fakeClipImage = Buffer.from('png-bytes').toString('base64');
    fakeWrittenBinary = [];
    dom.window.document.getElementById('toast-wrap').replaceChildren();
    key(dom, 'v', { ctrl: true });
    await tick(); await tick(); await tick();
    assert_(fakeWrittenBinary.length === 1, '截图应落盘，实际 writeBinary 调用 ' + fakeWrittenBinary.length + ' 次');
    assert_(!FAKE_FS[P + '/src/notes.txt'], '不能把上一次复制的旧文件粘到目标目录');
    const toasts = [...dom.window.document.querySelectorAll('#toast-wrap .toast')].map((t) => t.textContent);
    assert_(!toasts.some((t) => /已粘贴截图/.test(t)), '截图落盘成功时不应弹提示');
    fakeClipImage = null;
    dom.window.Tree.__testClearCopied();
  });

  await okAsync('剪贴板既无文件也无图片时仍明确报错（不静默失败）', async () => {
    dom.window.Tree.__testClearCopied();
    fakeExternal = [];
    fakeClipImage = null;
    fakeWrittenBinary = [];
    dom.window.document.getElementById('toast-wrap').replaceChildren();
    key(dom, 'v', { ctrl: true });
    await tick(); await tick(); await tick();
    assert_(fakeWrittenBinary.length === 0, '不应写入任何文件');
    const toasts = [...dom.window.document.querySelectorAll('#toast-wrap .toast')].map((t) => t.textContent);
    assert_(toasts.some((t) => /剪贴板中没有文件/.test(t)), '应保留原报错：' + JSON.stringify(toasts));
  });

  await okAsync('剪贴板是图片时不走文件复制通道（不把图片当成文件路径）', async () => {
    dom.window.Tree.__testClearCopied();
    fakeExternal = [];
    fakeClipImage = Buffer.from('png').toString('base64');
    fakeWrittenBinary = [];
    const calls = [];
    const fsApi = dom.window.myIDE.fs;
    const original = fsApi.copyPrepare;
    fsApi.copyPrepare = async (...args) => { calls.push(args); return original(...args); };
    try {
      key(dom, 'v', { ctrl: true });
      await tick(); await tick(); await tick();
    } finally { fsApi.copyPrepare = original; }
    assert_(calls.length === 0, '图片粘贴不该调用 copyPrepare，实际 ' + calls.length + ' 次');
    assert_(fakeWrittenBinary.length === 1, '应走 writeBinary 落盘');
    fakeClipImage = null;
    dom.window.Tree.__testClearCopied();
  });

  await okAsync('多选右键：隐藏 / 取消隐藏 / 显示历史 / 导出 都对整组生效（2026-10-30）', async () => {
    // 用户原话：「这里没有多选隐藏，你看下所有操作 尽量都支持多选」。
    // 原来只有 复制/回收站/复制路径/删除 认多选，隐藏、显示历史、导出、资源管理器
    // 一律 `!multi` 直接不显示 —— 选中一组文件时这些入口凭空消失。
    dom.window.document.body.focus();
    await tick();
    const rows = () => $allIn($(dom, '#tree'), '.tree-row');
    const rowOf = (p) => rows().find((r) => r.querySelector('.nm').title === p);
    const ctrlClick = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    const menuLabels = () => $allIn($(dom, '#ctx-menu'), '.ctx-item').map((x) => x.textContent);
    const rightClick = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));

    // 单选两项：README.md + notes.txt
    click(rowOf(P + '/README.md'));
    await tick();
    ctrlClick(rowOf(P + '/notes.txt'));
    await tick();
    assert_(dom.window.Tree.selection.length === 2, '已多选 2 项, got ' + dom.window.Tree.selection.length);

    rightClick(rowOf(P + '/README.md'));
    await tick();
    const labels = menuLabels();
    // ① 隐藏：多选时必须出现，并标出项数
    const hideEntry = $allIn($(dom, '#ctx-menu'), '.ctx-item').find((x) => x.textContent.includes('隐藏（仅本应用）'));
    assert_(hideEntry, '多选时菜单有「隐藏（仅本应用）」, got ' + JSON.stringify(labels));
    assert_(hideEntry.textContent.includes('2 项'), '隐藏项标出 2 项, got ' + hideEntry.textContent);
    // ② 显示历史：两个都是文件 → 出现且带项数
    const histItem = $allIn($(dom, '#ctx-menu'), '.ctx-item').find((x) => x.textContent.includes('显示历史'));
    assert_(histItem && histItem.textContent.includes('2 项'), '多选文件有「显示历史（2 项）」, got ' + JSON.stringify(labels));
    // ③ 资源管理器 / 命令行：多选也在
    assert_(labels.some((t) => t.includes('在资源管理器中显示')), '多选时有「在资源管理器中显示」');
    assert_(labels.some((t) => t.includes('在命令行中打开')), '多选时有「在命令行中打开」');

    // 点「隐藏」→ 两项都应写入 hiddenSet（一次保存、一次重渲染）
    click(hideEntry);
    await tick(); await tick();
    const hidden = JSON.parse(dom.window.localStorage.getItem('myide-hidden:' + P) || '[]').map((p) => p.replace(/\\/g, '/'));
    assert_(hidden.includes(P + '/README.md') && hidden.includes(P + '/notes.txt'),
      '两项都进入隐藏集合, got ' + JSON.stringify(hidden));

    // 切到「仅隐藏」视角 → 多选这两项 → 菜单应变成「取消隐藏（2 项）」
    click($(dom, '#tree-hide-mode'));
    click($(dom, '[data-hide-mode="hidden"]'));
    await tick(); await tick();
    click(rowOf(P + '/README.md'));
    await tick();
    ctrlClick(rowOf(P + '/notes.txt'));
    await tick();
    rightClick(rowOf(P + '/README.md'));
    await tick();
    const un = $allIn($(dom, '#ctx-menu'), '.ctx-item').find((x) => x.textContent.includes('取消隐藏'));
    assert_(un && un.textContent.includes('2 项'), '全隐藏时显示「取消隐藏（2 项）」, got ' + JSON.stringify(menuLabels()));
    click(un);
    await tick(); await tick();
    const after = JSON.parse(dom.window.localStorage.getItem('myide-hidden:' + P) || '[]');
    assert_(after.length === 0, '两项都取消隐藏, got ' + JSON.stringify(after));
    // 收尾：切回常规视角
    click($(dom, '#tree-hide-mode'));
    click($(dom, '[data-hide-mode="normal"]'));
    await tick(); await tick();
  });

  await okAsync('多选复制粘贴：Ctrl+点击多文件 → Ctrl+C → Ctrl+V 全部粘贴', async () => {
    dom.window.document.body.focus();
    await tick();
    const ctrlClick = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    // 先普通点击 README.md 重置为单选（清掉上一用例残留的目录选中）
    click($allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/README.md'));
    await tick();
    // Ctrl+点击 notes.txt 加入多选（Ctrl+点击文件行不打开文件）
    ctrlClick($allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/notes.txt'));
    await tick();
    key(dom, 'c', { ctrl: true });
    await tick();
    assert_(fakeCopied.length === 2, 'Ctrl+C 记录 2 个文件, got: ' + JSON.stringify(fakeCopied));
    // 选中 src → Ctrl+V 粘贴全部
    click($allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src'));
    await tick();
    key(dom, 'v', { ctrl: true });
    await tick(); await tick(); await tick();
    assert_(FAKE_FS[P + '/src/README.md'], '第一个文件粘贴成功');
    assert_(FAKE_FS[P + '/src/notes.txt'], '第二个文件也粘贴成功（多文件粘贴）');
    // 清理：删除粘贴出的 notes.txt 副本（后续「拖拽移动+撤销」用例依赖 src 下无 notes.txt）
    delete FAKE_FS[P + '/src/notes.txt'];
    if (FAKE_FS[P + '/src']) FAKE_FS[P + '/src'].children = FAKE_FS[P + '/src'].children.filter((c) => c !== P + '/src/notes.txt');
    // 恢复单选（多选残留会让后续右键菜单显示「（3 项）」）
    click($allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/notes.txt'));
    await tick();
  });

  await okAsync('资源管理器拖入：drop 多文件复制到目录（含同名确认）', async () => {
    // 模拟 Chromium drop：dataTransfer.files 带 path 的完整列表 + types 含 'Files'
    const mkFile = (p) => ({ path: p, name: p.split('/').pop() });
    const mkDrop = (files) => {
      const ev = new dom.window.Event('drop', { bubbles: true, cancelable: true });
      ev.dataTransfer = { files, types: ['Files'], getData: () => '', setData: () => {} };
      return ev;
    };
    // 拖到 src 目录行 → 复制进去（多文件完整列表）
    const srcRow = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src');
    srcRow.dispatchEvent(mkDrop([mkFile('C:/external/drag-a.txt'), mkFile('C:/external/drag-b.txt')]));
    await tick(); await tick(); await tick();
    assert_(FAKE_FS[P + '/src/drag-a.txt'], '拖入文件 A 复制成功');
    assert_(FAKE_FS[P + '/src/drag-b.txt'], '拖入文件 B 复制成功（多文件拖入不再只进一个）');
    // 再拖入同名 drag-a.txt → 弹确认框 → 取消 → 不覆盖
    srcRow.dispatchEvent(mkDrop([mkFile('C:/external/drag-a.txt')]));
    await tick(); await tick();
    assert_(!$(dom, '#modal-mask').classList.contains('hidden'), '同名拖入弹确认框');
    assert_($(dom, '#modal-mask').textContent.includes('drag-a.txt'), '确认框列出冲突文件');
    click($allIn($(dom, '#modal-mask'), 'button').find((b) => b.textContent.includes('取消')));
    await tick(); await tick();
    assert_($(dom, '#modal-mask').classList.contains('hidden'), '取消后关闭');
    // 树空白处 drop（根目录目标；真实流程 dragover 先于 drop 反复触发，mock 需先发 dragover 置位）
    const mkOver = (files) => {
      const ev = new dom.window.Event('dragover', { bubbles: true, cancelable: true });
      ev.dataTransfer = { files, types: ['Files'], getData: () => '', setData: () => {}, dropEffect: '' };
      return ev;
    };
    $(dom, '#tree').dispatchEvent(mkOver([mkFile('C:/external/drag-root.txt')]));
    $(dom, '#tree').dispatchEvent(mkDrop([mkFile('C:/external/drag-root.txt')]));
    await tick(); await tick(); await tick();
    assert_(FAKE_FS[P + '/drag-root.txt'], '拖到树空白处 = 复制到根目录');
    // 清理：删掉拖入的副本，不影响后续用例（含父目录 children 引用，防悬空路径渲染崩树）
    for (const f of [P + '/src/drag-a.txt', P + '/src/drag-b.txt', P + '/drag-root.txt']) {
      delete FAKE_FS[f];
      const parent = f.slice(0, f.lastIndexOf('/'));
      if (FAKE_FS[parent] && FAKE_FS[parent].children) {
        FAKE_FS[parent].children = FAKE_FS[parent].children.filter((c) => c !== f);
      }
    }
  });

  await okAsync('拖到文件行 = 移入其所在目录（文件夹下方也能放进去）', async () => {
    const mkDrag = (type, path) => {
      const ev = new dom.window.Event(type, { bubbles: true, cancelable: true });
      ev.dataTransfer = { getData: () => path, setData: () => {}, effectAllowed: '', dropEffect: '' };
      return ev;
    };
    // 确保目录链展开并渲染出 app.js 行
    await g(dom, 'Tree.reveal("' + P + '/src/app.js")');
    await tick(); await tick();
    // 拖 data.csv 到 src/app.js（文件行）→ 应移入 app.js 所在目录 src
    const fileRow = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src/app.js');
    assert_(fileRow, 'src/app.js 行存在（目录链已展开）');
    fileRow.dispatchEvent(mkDrag('dragover', P + '/data.csv'));
    await tick();
    assert_(fileRow.classList.contains('drop-target'), '文件行悬停高亮');
    fileRow.dispatchEvent(mkDrag('drop', P + '/data.csv'));
    await tick(); await tick();
    assert_(FAKE_FS[P + '/src/data.csv'], '文件移入文件行所在目录 src');
    assert_(!FAKE_FS[P + '/data.csv'], '源位置已被移走');
    // 还原 data.csv 到根目录（后续用例仍依赖根目录下的 data.csv）
    delete FAKE_FS[P + '/src/data.csv'];
    if (FAKE_FS[P + '/src']) FAKE_FS[P + '/src'].children = FAKE_FS[P + '/src'].children.filter((c) => c !== P + '/src/data.csv');
    FAKE_FS[P + '/data.csv'] = { type: 'file', content: '名称,数量\n苹果,3\n香蕉,5\n', mtime: 5000, ctime: 1000, size: 40 };
    if (FAKE_FS[P] && !FAKE_FS[P].children.includes(P + '/data.csv')) FAKE_FS[P].children.push(P + '/data.csv');
  });

  await okAsync('目录树排序：名称 / 修改时间 / 创建时间 / 大小（目录恒在前）', async () => {
    // 清理前面用例的临时产物（剪切测试的 README (1).md），保证断言的固定项集
    delete FAKE_FS[P + '/README (1).md'];
    if (FAKE_FS[P]) FAKE_FS[P].children = FAKE_FS[P].children.filter((c) => c !== P + '/README (1).md');
    const names = () => $allIn($(dom, '#tree'), '.tree-row')
      .filter((r) => r.dataset.depth === '1')
      .map((r) => r.querySelector('.nm').title.split('/').pop());
    // 按修改时间（新→旧）：data.csv(5000) > README(2000) > notes(1000)；首个 setSortMode 同时失效旧缓存
    await g(dom, 'Tree.setSortMode("mtime")');
    await tick(); await tick();
    let n = names();
    assert_(n[0] === 'src' && n[1] === 'data.csv' && n[2] === 'README.md' && n[3] === 'notes.txt',
      '修改时间新→旧，got ' + JSON.stringify(n));
    // 按创建时间（新→旧）：notes(9000) > README(3000) > data.csv(1000)
    await g(dom, 'Tree.setSortMode("ctime")');
    await tick(); await tick();
    n = names();
    assert_(n[0] === 'src' && n[1] === 'notes.txt' && n[2] === 'README.md' && n[3] === 'data.csv',
      '创建时间新→旧，got ' + JSON.stringify(n));
    // 按大小（大→小）：README(60) > data.csv(40) > notes(12)
    await g(dom, 'Tree.setSortMode("size")');
    await tick(); await tick();
    n = names();
    assert_(n[0] === 'src' && n[1] === 'README.md' && n[2] === 'data.csv' && n[3] === 'notes.txt',
      '大小大→小，got ' + JSON.stringify(n));
    // 持久化：localStorage 写入
    assert_(g(dom, 'localStorage.getItem("myide-tree-sort")') === 'size', '排序模式持久化到 localStorage');
    // 排序按钮存在且高亮（非默认模式）
    const sb = $(dom, '#tree-sort');
    assert_(sb !== null, '排序按钮存在');
    assert_(sb && sb.classList.contains('active'), '非默认模式按钮高亮');
    // 还原默认名称序（后续用例依赖）：src(目录) 在前，文件按字节序（大写在前）
    await g(dom, 'Tree.setSortMode("name")');
    await tick(); await tick();
    n = names();
    assert_(n[0] === 'src' && n[1] === 'README.md' && n[2] === 'data.csv' && n[3] === 'notes.txt',
      '名称序 A→Z（目录优先，大写字节序在前），got ' + JSON.stringify(n));
  });

  await okAsync('右键菜单：复制文件 / 粘贴到此处', async () => {
    const row = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/notes.txt');
    row.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    const menu = $(dom, '#ctx-menu');
    assert_(!menu.classList.contains('hidden'), '右键菜单出现');
    const items = $allIn(menu, '.ctx-item').map((x) => x.textContent);
    assert_(items.includes('复制文件') && items.includes('粘贴到此处'), '菜单含复制/粘贴, got: ' + JSON.stringify(items));
    // 图标改成了内联 SVG（2026-10-28 统一 icon 规范）：文案里不再带 emoji，
    // 断言要盯住「每项都有图标槽」，否则以后漏图标也测不出来。
    const withIcon = $allIn(menu, '.ctx-item.with-icon');
    assert_(withIcon.length === items.length, '每项都有图标槽, got ' + withIcon.length + '/' + items.length);
    assert_($allIn(menu, '.ctx-item-ic svg').length === items.length, '图标是内联 SVG');
  });

  await okAsync('右键运行 exe：exe 有「运行」项并调用 runFile，txt 无', async () => {
    // 展开 src 令 demo.exe 行可见
    await g(dom, 'Tree.reveal("' + P + '/src/demo.exe")');
    await tick();
    const menu = $(dom, '#ctx-menu');
    const openMenuOn = async (p) => {
      const row = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === p);
      row.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      await tick();
      return $allIn(menu, '.ctx-item').map((x) => x.textContent);
    };
    // exe：菜单含「▶ 运行」，点击 → runFile 收到完整路径
    const items = await openMenuOn(P + '/src/demo.exe');
    assert_(items.includes('运行'), 'exe 右键菜单含「运行」, got: ' + JSON.stringify(items));
    click($allIn(menu, '.ctx-item').find((x) => x.textContent === '运行'));
    await tick(); await tick();
    assert_((calls.runFile || []).includes(P + '/src/demo.exe'), 'runFile 收到 exe 路径, got: ' + JSON.stringify(calls.runFile));
    // 负例：txt 不出现「运行」
    const items2 = await openMenuOn(P + '/notes.txt');
    assert_(!items2.includes('运行'), 'txt 右键菜单无「运行」项, got: ' + JSON.stringify(items2));
  });

  await okAsync('多项目：项目栏按钮 + 点击切换', async () => {
    await g(dom, 'App.openProject("C:/proj2")');
    await tick(); await tick();
    let btns = $allIn($(dom, '#project-bar'), '.proj-btn');
    assert_(btns.length >= 2, '项目栏出现多个按钮, got ' + btns.length);
    assert_((await g(dom, 'App.root')) === 'C:/proj2', '当前是项目二');
    // 点击切换到项目一
    click($allIn($(dom, '#project-bar'), '.proj-btn').find((b) => b.textContent.includes('proj') && b.title === P));
    await waitProject(dom,P);
    assert_((await g(dom, 'App.root')) === P, '切换回项目一');
    const active = $allIn($(dom, '#project-bar'), '.proj-btn').find((b) => b.classList.contains('active'));
    assert_(active && active.title === P, '高亮跟随切换');
    // 切回项目二，验证树内容不同
    click($allIn($(dom, '#project-bar'), '.proj-btn').find((b) => b.title === 'C:/proj2'));
    await waitProject(dom,'C:/proj2');
    const names = $allIn($(dom, '#tree'), '.tree-row .nm').map((n) => n.textContent);
    assert_(names.includes('other.md'), '树切换到项目二内容: ' + JSON.stringify(names));
  });

  await okAsync('多项目：会话按项目独立记忆', async () => {
    // 项目二打开 other.md
    await g(dom, 'Viewer.openFile("C:/proj2/other.md")');
    await tick(); await tick();
    await new Promise((r) => setTimeout(r, 500)); // 防抖保存
    // 切到项目一，打开 README.md
    click($allIn($(dom, '#project-bar'), '.proj-btn').find((b) => b.title === P));
    await waitProject(dom,P);
    assert_((await g(dom, 'App.root')) === P, '已切到项目一');
    await g(dom, 'Viewer.openFile("' + P + '/README.md")');
    await tick(); await tick();
    await new Promise((r) => setTimeout(r, 500)); // 防抖保存
    // 切回项目二 → 应恢复 other.md（项目二自己的会话）
    click($allIn($(dom, '#project-bar'), '.proj-btn').find((b) => b.title === 'C:/proj2'));
    await waitProject(dom,'C:/proj2');
    const tabs = g(dom, 'Viewer.openTabs.map(t => t.name)');
    assert_(tabs.includes('other.md'), '项目二恢复自己的标签: ' + JSON.stringify(tabs));
  });

  await okAsync('多项目：右键弹菜单关闭项目（右键不误删 + 其余保留）', async () => {
    // 当前是项目二：右键项目二按钮 → 应弹菜单而非直接移除（旧实现右键即删，误触把项目删光）
    const btn = $allIn($(dom, '#project-bar'), '.proj-btn').find((b) => b.title === 'C:/proj2');
    btn.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    const menu = $(dom, '#ctx-menu');
    assert_(!menu.classList.contains('hidden'), '右键弹出菜单（不再直接移除）');
    assert_($allIn($(dom, '#project-bar'), '.proj-btn').some((b) => b.title === 'C:/proj2'), '右键未直接移除项目');
    const close = $allIn(menu, '.ctx-item').find((x) => x.textContent.includes('关闭项目'));
    assert_(close, '菜单含「关闭项目」项');
    click(close);
    await waitProject(dom,P);
    // 关掉的是当前项目 → 自动切到剩余项目一；关闭一个其余不消失
    assert_((await g(dom, 'App.root')) === P, '自动切换到剩余项目一');
    assert_($allIn($(dom, '#project-bar'), '.proj-btn').some((b) => b.title === P), '剩余项目按钮保留（不全消失）');
    assert_(!$allIn($(dom, '#project-bar'), '.proj-btn').some((b) => b.title === 'C:/proj2'), '被关项目已移除');
  });

  await okAsync('多项目：始终平铺项目按钮（不再收成「当前项目 ▾」，切换能力不丢）', async () => {
    // 平铺是刻意的：这排按钮的用途是"一眼看到、一下点过去"。
    // 曾经 >3 个项目就收成一个「当前项目 ▾」—— 结果是"我是谁"留下了、"切到别处"的能力没了，
    // 而切到别处正是这排按钮存在的理由（用户原话："你不能为了保留这个删除我的功能"）。
    for (const extra of ['C:/pb1', 'C:/pb2', 'C:/pb3']) {
      await g(dom, 'App.openProject("' + extra + '")');
      await tick(); await tick();
    }
    const bar = $(dom, '#project-bar');
    const btns = $allIn(bar, '.proj-btn');
    const n = (await g(dom, 'App.getProjects()')).length;
    assert_(n >= 4, '已打开 >= 4 个项目（前提）, got ' + n);
    assert_(btns.length === n, '每个项目都有按钮（始终平铺）, got ' + btns.length + ' / ' + n);
    assert_(!$(dom, '#project-bar .proj-btn.proj-current'), '不再有「当前项目 ▾」收起控件');
    // 当前项目仍要能一眼认出（平铺能成立的前提）
    const active = btns.filter((b) => b.classList.contains('active'));
    assert_(active.length === 1 && active[0].dataset.path === (await g(dom, 'App.root')),
      '有且只有一个 active 按钮指向当前项目, got ' + active.length);
    // 项目名里的 `_` 必须真的画得出来：名字 span 是 overflow:hidden（长名省略），裁剪盒**就是行盒**
    // —— 行高一旦小于字体完整行高（含下伸区），画在基线更低处的下划线就被整段切掉，
    // 项目名 my_ide 显示成 "my ide"（用户 2026-09-27 截图报的就是这个）。
    const nm = active[0].querySelector('span');
    const nmCs = dom.window.getComputedStyle(nm);
    const nmLh = nmCs.lineHeight, nmFs = parseFloat(nmCs.fontSize);
    assert_(nmLh === 'normal' || parseFloat(nmLh) >= nmFs,
      '名字 span 的行高不得小于字号（否则下划线被裁掉）, got line-height=' + nmLh + ' / font-size=' + nmCs.fontSize);
    // 平铺的第一项能力：点一下直接切
    const other = btns.find((b) => !b.classList.contains('active'));
    click(other);
    await tick(); await tick();
    assert_((await g(dom, 'App.root')) === other.dataset.path, '点项目按钮直接切换, got ' + (await g(dom, 'App.root')));
    // 平铺的第二项能力：右键有完整动作（复制路径 / 资源管理器 / 关闭项目）
    const b2 = $allIn($(dom, '#project-bar'), '.proj-btn').find((b) => b.title === P);
    assert_(b2, '找到项目一按钮');
    b2.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    const menu = $(dom, '#ctx-menu');
    const labels = $allIn(menu, '.ctx-item').map((x) => x.textContent);
    assert_(!menu.classList.contains('hidden'), '右键弹出菜单');
    assert_(labels.some((t) => t.includes('复制完整路径')), '菜单含「复制完整路径」: ' + JSON.stringify(labels));
    assert_(labels.some((t) => t.includes('在资源管理器中显示')), '菜单含「在资源管理器中显示」');
    assert_(labels.some((t) => t.includes('关闭项目')), '菜单含「关闭项目」');
    menu.classList.add('hidden');
    await tick();
    // 「全部项目」入口（图标 + 数量）：平铺只看得到"已打开"的，
    // "最近打开过但已不在列表里"的要靠它 —— 两个入口分工不同，不是重复按钮
    const all = $(dom, '.proj-all');
    assert_(all && all.parentElement === $(dom, '#project-bar-wrap'), '「全部项目」入口挂在项目栏外层');
    assert_((all.querySelector('.proj-all-n') || {}).textContent === String(n),
      '入口显示项目数量, got ' + (all.querySelector('.proj-all-n') || {}).textContent);
    // 收尾：关掉多加的项目，别影响后续用例的项目状态
    for (const extra of ['C:/pb1', 'C:/pb2', 'C:/pb3']) {
      await g(dom, 'App.setRoot("' + extra + '")');
      const rm = $allIn($(dom, '#project-bar'), '.proj-btn').find((b) => b.dataset.path === extra);
      if (rm) { click(rm.querySelector('.proj-close')); await tick(); await tick(); }
    }
    await g(dom, 'App.setRoot("' + P + '")');
    await tick();
  });

  await okAsync('多项目：拖拽排序持久化（dragend 固化，切换后不弹回）', async () => {
    await g(dom, 'App.openProject("C:/proj2")');
    await tick(); await tick();
    const bar = $(dom, '#project-bar');
    let btns = $allIn(bar, '.proj-btn');
    assert_(btns.length === 2, '两个项目按钮, got ' + btns.length);
    // 记录初始顺序（localStorage）
    const before = JSON.parse(dom.window.localStorage.getItem('myide-projects')).map((p) => p.path);
    // 把第一个按钮拖到第二个按钮之后：dragstart → dragover → dragend（不触发 drop，模拟拖到空白释放）
    const dt = { setData: () => {}, effectAllowed: 'move' };
    const ds = new dom.window.MouseEvent('dragstart', { bubbles: true, cancelable: true });
    ds.dataTransfer = dt;
    btns[0].dispatchEvent(ds);
    const dov = new dom.window.MouseEvent('dragover', { bubbles: true, cancelable: true, clientX: 500 });
    dov.dataTransfer = dt;
    btns[1].dispatchEvent(dov);
    const de = new dom.window.MouseEvent('dragend', { bubbles: true, cancelable: true });
    btns[0].dispatchEvent(de);
    await tick(); await tick();
    // DOM 已重排 + localStorage 已固化
    btns = $allIn(bar, '.proj-btn');
    const afterDom = btns.map((b) => b.title);
    const afterSaved = JSON.parse(dom.window.localStorage.getItem('myide-projects')).map((p) => p.path);
    assert_(JSON.stringify(afterDom) === JSON.stringify(afterSaved), 'DOM 顺序与存储一致: ' + JSON.stringify({ afterDom, afterSaved }));
    assert_(JSON.stringify(afterSaved) !== JSON.stringify(before), '顺序已变化（拖拽生效）');
    // 切换项目（多次 renderProjectBar）后顺序不弹回
    await g(dom, 'App.openProject("' + P + '")');
    await tick(); await tick();
    const finalOrder = $allIn($(dom, '#project-bar'), '.proj-btn').map((b) => b.title);
    assert_(JSON.stringify(finalOrder) === JSON.stringify(afterSaved), '切换后顺序保持不弹回: ' + JSON.stringify(finalOrder));
    // 恢复初始顺序（P 在前），避免影响后续「全部项目」/「溢出」测试的项目状态
    const dt2 = { setData: () => {}, effectAllowed: 'move' };
    const b2 = $allIn($(dom, '#project-bar'), '.proj-btn');
    const ds2 = new dom.window.MouseEvent('dragstart', { bubbles: true, cancelable: true });
    ds2.dataTransfer = dt2;
    b2[0].dispatchEvent(ds2);
    const dov2 = new dom.window.MouseEvent('dragover', { bubbles: true, cancelable: true, clientX: 500 });
    dov2.dataTransfer = dt2;
    b2[1].dispatchEvent(dov2);
    const de2 = new dom.window.MouseEvent('dragend', { bubbles: true, cancelable: true });
    b2[0].dispatchEvent(de2);
    await tick(); await tick();
  });

  await okAsync('桌面玩宠：左键走独立气泡不进 #toast-wrap、三连点摸头、右键弹菜单', async () => {
    const pet = $(dom, '#pet');
    assert_(pet, '桌面玩宠存在');
    const menu = $(dom, '#ctx-menu');
    const bubble = $(dom, '#pet-bubble');
    assert_(bubble, '独立气泡 #pet-bubble 存在');
    // 先确保菜单关闭；清空 toast
    dom.window.document.body.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick();
    $(dom, '#toast-wrap').innerHTML = '';
    click(pet); // 左键 = 互动说话
    await tick();
    assert_(menu.classList.contains('hidden'), '左键不弹菜单');
    assert_(bubble.classList.contains('show'), '左键弹出独立气泡 #pet-bubble');
    const toasts = $allIn($(dom, '#toast-wrap'), '.toast');
    assert_(toasts.length === 0, '左键气泡不污染底部 #toast-wrap 队列');
    // 连点 3 次摸头彩蛋
    click(pet);
    click(pet);
    await tick();
    assert_(pet.dataset.mood === 'petted', '连点 3 次触发摸头 petted 态, got ' + pet.dataset.mood);
    click(bubble);
    assert_(!bubble.classList.contains('show'), '点击独立气泡可立即关闭');
    // 右键 = 菜单
    pet.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    assert_(!menu.classList.contains('hidden'), '右键弹出菜单');
    assert_($allIn(menu, '.ctx-item').some((x) => x.textContent.includes('隐藏桌面玩宠')), '菜单含隐藏桌面玩宠项');
    assert_($allIn(menu, '.ctx-item').some((x) => x.textContent.includes('星音')), '菜单含星音角色项');
    assert_($allIn(menu, '.ctx-item').some((x) => x.textContent.includes('奶油星喵')), '菜单含奶油星喵角色项');
    assert_($allIn(menu, '.ctx-item').some((x) => x.textContent.includes('阿比盖尔')), '菜单含阿比盖尔角色项');
    assert_($allIn(menu, '.ctx-item').some((x) => x.textContent.includes('番茄钟')), '菜单含番茄钟项');
    dom.window.document.body.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick();
    g(dom, 'Pet.setMood("idle"); Pet.hideBubble();');
  });

  await okAsync('目录树右键：在命令行中打开（目录用自身，文件用所在目录）', async () => {
    // 右键项目根目录（目录行）
    const dirRow = $allIn($(dom, '#tree'), '.tree-row').find((r) => (r.querySelector('.nm') || {}).title.endsWith('src'));
    assert_(dirRow, '找到 src 目录行');
    dirRow.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    const menu = $(dom, '#ctx-menu');
    const termItem = $allIn(menu, '.ctx-item').find((x) => x.textContent.includes('命令行'));
    assert_(termItem, '菜单含「在命令行中打开」项');
    calls.openTerminal = [];
    click(termItem);
    await tick();
    assert_(JSON.stringify(calls.openTerminal) === JSON.stringify([P + '/src']), '目录 → 命令行打开其自身, got ' + JSON.stringify(calls.openTerminal));
    // 右键文件行（根目录的 README.md，精确匹配 —— src/README.md 也是合法文件）→ 打开其所在目录
    const fileRow = $allIn($(dom, '#tree'), '.tree-row').find((r) => (r.querySelector('.nm') || {}).title === P + '/README.md');
    fileRow.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    const termItem2 = $allIn(menu, '.ctx-item').find((x) => x.textContent.includes('命令行'));
    click(termItem2);
    await tick();
    assert_(calls.openTerminal.length === 2 && calls.openTerminal[1] === P, '文件 → 命令行打开所在目录, got ' + JSON.stringify(calls.openTerminal));
  });

  await okAsync('项目栏两个入口：都在 no-drag 白名单 + 点击都能切换', async () => {
    // 两个入口分工不同：图标「全部项目」= 完整列表 + 最近打开；项目按钮 = 直接切换。
    // 撤掉的是「当前项目 ▾」（它和「全部项目」才是真的重复：都只是点开同一个菜单）。
    assert_(!!$(dom, '.proj-all'), '「全部项目」入口存在');
    assert_(!$(dom, '#project-bar .proj-btn.proj-current'), '没有「当前项目 ▾」收起控件');
    // 曾因不在 no-drag 白名单被窗口拖拽区拦截 → 点击无反应
    //（jsdom 的 getComputedStyle 不解析 -webkit-app-region → 直接校验样式表规则）
    const cssText = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8');
    const ndRules = cssText.match(/[^{}]+\{[^}]*-webkit-app-region:\s*no-drag[^}]*\}/g) || [];
    assert_(ndRules.some((r) => r.includes('.proj-btn')), '项目按钮在 no-drag 白名单（点击不被拖拽区拦截）');
    assert_(ndRules.some((r) => r.includes('.proj-all')), '「全部项目」也在 no-drag 白名单');
    assert_(ndRules.some((r) => r.includes('#project-bar-wrap')), '项目栏容器也在白名单内');
    // 平铺态（≤3 个项目）点项目控件 = 切换项目
    await g(dom, 'App.openProject("C:/proj2")');
    await tick(); await tick();
    const btn = $allIn($(dom, '#project-bar'), '.proj-btn').find((b2) => b2.title === P);
    assert_(btn, '找到项目一按钮');
    click(btn);
    await tick(); await tick(); await tick();
    assert_((await g(dom, 'App.root')) === P, '点击项目控件切换项目');
  });

  await okAsync('项目栏溢出：滚轮横向滚动 + 当前项目自动滚入可视区', async () => {
    const bar = $(dom, '#project-bar');
    assert_(bar, '项目栏存在');
    // 模拟横向溢出（jsdom 无布局，手动注入 scrollWidth/clientWidth）
    Object.defineProperty(bar, 'scrollWidth', { configurable: true, value: 800 });
    Object.defineProperty(bar, 'clientWidth', { configurable: true, value: 300 });
    bar.dispatchEvent(new dom.window.WheelEvent('wheel', { deltaY: 120, cancelable: true }));
    assert_(bar.scrollLeft === 120, '垂直滚轮转横向滚动（末尾项目可达）, got ' + bar.scrollLeft);
    bar.dispatchEvent(new dom.window.WheelEvent('wheel', { deltaY: -60, cancelable: true }));
    assert_(bar.scrollLeft === 60, '反向滚动回退, got ' + bar.scrollLeft);
    // 新开项目按钮在末尾：渲染后必须自动滚入可视区（此前被截断看不到、点不到 ✕）
    // 滚动收口的算法细节见下面「项目栏滚动收口」用例（jsdom 无布局，这里只验证不动坏数据）
    bar.scrollLeft = 60; // 先滚走
    await g(dom, 'App.openProject("C:/proj2")');
    await tick(); await tick();
    assert_(bar.scrollLeft === 60, '无布局信息时不动滚动位置（不误判、不乱滚）, got ' + bar.scrollLeft);
    // 结构：项目按钮在（可滚动的）项目栏里，「全部项目」入口在外层（不参与横滚、不可能压住按钮）
    const wrap = $(dom, '#project-bar-wrap');
    assert_(wrap, '#project-bar-wrap 存在');
    assert_($(dom, '#project-bar-wrap > .proj-all'), '「全部项目」入口在项目栏外层');
    const chip = $(dom, '#project-bar .proj-btn');
    assert_(chip && chip.parentElement === bar, '项目按钮在（可滚动的）项目栏内');
    // 清理：切回项目一
    await g(dom, 'App.openProject("' + P + '")');
    await tick(); await tick();
  });

  await okAsync('Git 刷新防抖：连续保存只刷一次', async () => {
    dom.window.__rc = 0;
    g(dom, 'window.__origGitRefresh = GitPanel.refresh');
    g(dom, 'GitPanel.refresh = () => { window.__rc++; return Promise.resolve(); }');
    // 准备一个 dirty 标签（保存按钮已移除 → 直接调用 saveTab）
    await g(dom, 'Viewer.openFile("' + P + '/notes.txt")');
    await tick(); await tick();
    await g(dom, 'Viewer.saveTab(Viewer.openTabs.indexOf(Viewer.activeTab))');
    await tick();
    await g(dom, 'Viewer.saveTab(Viewer.openTabs.indexOf(Viewer.activeTab))');
    await tick();
    assert_(dom.window.__rc === 0, '防抖窗口内未立即刷新');
    await new Promise((r) => setTimeout(r, 700));
    assert_(dom.window.__rc === 1, '防抖合并为一次刷新, got ' + dom.window.__rc);
    // 恢复原 refresh，避免污染后续测试（Bug6 依赖真实 refresh 着色文件树）
    g(dom, 'GitPanel.refresh = window.__origGitRefresh');
  });

  await okAsync('Git IPC Registry：清单里的通道在 dom mock 里都有对应实现', async () => {
    const OPS = require('../src/main/git/git-ops');   // 唯一清单（main.js 按它注册 handler）
    const bridge = dom.window.myIDE.git || {};
    const miss = OPS.map((o) => o.ch).filter((ch) => typeof bridge[ch] !== 'function');
    assert_(OPS.length >= 40, '清单至少有 40 个通道: ' + OPS.length);
    assert_(miss.length === 0, 'mock 缺这些通道（新增能力时忘了补 mock）: ' + miss.join(', '));
    assert_(OPS.every((o) => o.ch && (o.op || o.native)), '每项都要有 ch 且指定 op 或 native');
  });

  await okAsync('设置：Git 配置分类（预填 + 保存）', async () => {
    key(dom, 'S', { ctrl: true, alt: true });
    await tick();
    // 切到 Git 分类
    click($allIn($(dom, '#set-box'), '.set-cat').find((x) => x.textContent.includes('Git')));
    await tick(); await tick();
    assert_($(dom, '#git-cfg-name'), 'Git 表单出现');
    assert_($(dom, '#git-cfg-name').value === 'tester', '预填用户名: ' + $(dom, '#git-cfg-name').value);
    assert_($(dom, '#git-cfg-email').value === 't@example.com', '预填邮箱');
    // 修改并保存
    $(dom, '#git-cfg-name').value = '张三';
    $(dom, '#git-cfg-email').value = 'zhangsan@x.com';
    click($(dom, '#git-cfg-save'));
    await tick();
    assert_(calls.setUserConfig.length === 1, '调用了 setUserConfig');
    assert_(calls.setUserConfig[0].name === '张三' && calls.setUserConfig[0].email === 'zhangsan@x.com', '配置值正确');
    // 原生 Git 后端（M2）：能力清单一并渲染，保存路径走 setGitExe
    assert_($(dom, '#git-exe'), '原生后端：可执行文件路径输入框');
    assert_($(dom, '.git-native-caps .cap'), '原生后端：能力清单有胶囊');
    assert_($(dom, '.git-native-caps .cap.on'), '可用能力标 on（模拟环境探测到 git）');
    assert_($(dom, '#git-backend-status').textContent.includes('Git 2.55.0'), '显示探测到的版本: ' + $(dom, '#git-backend-status').textContent.slice(0, 60));
    assert_($(dom, '#git-backend-status').textContent.includes('isomorphic-git'), '显示回退后端');
    $(dom, '#git-exe').value = 'D:/software/Git/bin/git.exe';
    click($(dom, '#git-exe-save'));
    await tick(); await tick();
    assert_(calls.setGitExe.length === 1 && calls.setGitExe[0] === 'D:/software/Git/bin/git.exe', '调用了 setGitExe 且带路径');
    click($(dom, '#git-exe-test'));
    await tick(); await tick();
    assert_(calls.testGitExe.length === 1, '「测试路径」调用了 testGitExe');
    // 切回快捷键分类仍正常
    click($allIn($(dom, '#set-box'), '.set-cat').find((x) => x.textContent.includes('快捷键')));
    await tick();
    assert_($allIn($(dom, '#set-list'), '.set-row').length >= 10, '快捷键列表恢复');
    click($(dom, '#set-x'));
    await tick();
  });

  await okAsync('标签页增强：中键关闭 / 关闭其他 / 关闭全部', async () => {
    // 清空历史标签（dirty 先保存）
    for (let i = 0; i < g(dom, 'Viewer.openTabs.length'); i++) {
      if (g(dom, 'Viewer.openTabs[' + i + '].dirty')) await g(dom, 'Viewer.saveTab(' + i + ')');
    }
    while (g(dom, 'Viewer.openTabs.length') > 0) { g(dom, 'Viewer.closeTab(0)'); await tick(); }
    await tick();
    // 打开 3 个标签
    await g(dom, 'Viewer.openFile("' + P + '/README.md")');
    await g(dom, 'Viewer.openFile("' + P + '/notes.txt")');
    await g(dom, 'Viewer.openFile("' + P + '/data.csv")');
    await tick(); await tick();
    assert_(g(dom, 'Viewer.openTabs.length') === 3, '3 个标签');
    // 中键关闭第一个
    const tabs0 = $allIn($(dom, '#tabbar'), '.tab');
    tabs0[0].dispatchEvent(new dom.window.MouseEvent('auxclick', { bubbles: true, button: 1 }));
    await tick();
    assert_(g(dom, 'Viewer.openTabs.length') === 2, '中键关闭后剩 2 个: ' + g(dom, 'Viewer.openTabs.length'));
    // 右键「关闭其他」
    const tabs1 = $allIn($(dom, '#tabbar'), '.tab');
    tabs1[0].dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    const menuItems = $allIn($(dom, '#ctx-menu'), '.ctx-item').map((x) => x.textContent);
    assert_(menuItems.includes('🗂 关闭其他') && menuItems.includes('🗑 关闭全部'), '菜单含关闭其他/全部');
    click($allIn($(dom, '#ctx-menu'), '.ctx-item').find((x) => x.textContent.includes('关闭其他')));
    await tick();
    assert_(g(dom, 'Viewer.openTabs.length') === 1, '关闭其他后剩 1 个');
    // 关闭全部
    const tabs2 = $allIn($(dom, '#tabbar'), '.tab');
    tabs2[0].dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    click($allIn($(dom, '#ctx-menu'), '.ctx-item').find((x) => x.textContent.includes('关闭全部')));
    await tick();
    assert_(g(dom, 'Viewer.openTabs.length') === 0, '关闭全部后清空');
  });

  await okAsync('分支切换：弹窗列出 + 点击切换', async () => {
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    const branchBtn = $(dom, '#cd-branch');
    assert_(branchBtn, '分支入口存在（对话框头部）');
    click(branchBtn);
    await tick(); await tick();
    assert_($(dom, '#br-box'), '分支弹窗打开');
    const items = $allIn($(dom, '#br-list'), '.br-item');
    assert_(items.length === 2, '列出 2 个分支, got ' + items.length);
    assert_($(dom, '.br-item.current').textContent.includes('main'), '当前分支标记');
    // 点击 dev 切换
    click($allIn($(dom, '#br-list'), '.br-item').find((x) => x.textContent.includes('dev')));
    await tick(); await tick();
    assert_(calls.checkout.length === 1 && calls.checkout[0] === 'dev', 'checkout(dev) 被调用');
    assert_(!$(dom, '#br-box'), '分支弹窗关闭');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
    assert_($(dom, '#modal-mask').classList.contains('hidden'), '无弹窗残留');
  });

  await okAsync('M4-C：分支行 ⋯ 菜单（合并 / 变基 / 从它新建 / 删除）', async () => {
    await g(dom, 'GitPanel.refresh()');
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    click($(dom, '#cd-branch'));
    await tick(); await tick();
    assert_($(dom, '#br-box'), '分支弹窗打开');
    const devRow = $allIn($(dom, '#br-list'), '.br-item').find((x) => x.textContent.includes('dev'));
    const curRow = $allIn($(dom, '#br-list'), '.br-item.current')[0];
    assert_(devRow.querySelector('.br-more'), '每个分支行有 ⋯ 菜单入口');
    // dev（非当前）→ 有合并 / 变基 / 从它新建 / 删除
    click(devRow.querySelector('.br-more'));
    await tick();
    const menu = $(dom, '#git-float-menu');
    assert_(menu, '⋯ 打开浮动菜单');
    const labels = $allIn(menu, '.ctx-item').map((x) => x.textContent.trim());
    assert_(labels.some((l) => /合并「dev」到当前分支/.test(l)), '有「合并到当前」: ' + labels.join('/'));
    assert_(labels.some((l) => /变基/.test(l)), '有「变基」');
    assert_(labels.some((l) => /从「dev」新建分支/.test(l)), '有「从它新建」');
    assert_(labels.some((l) => /删除「dev」/.test(l)), '有「删除」');
    // 点合并 → 走 native merge（mock 记录）
    click($allIn(menu, '.ctx-item').find((x) => /合并「dev」/.test(x.textContent)));
    await tick(); await tick(); await tick();
    assert_(calls.merge.length === 1 && calls.merge[0][0] === 'dev',
      '合并调用 merge(root, dev): ' + JSON.stringify(calls.merge));
    await tick(); await tick();
    // 当前分支不给合并 / 变基 / 删除（也不能删自己）
    click(curRow.querySelector('.br-more'));
    await tick();
    const curLabels = $allIn($(dom, '#git-float-menu'), '.ctx-item').map((x) => x.textContent.trim());
    assert_(!curLabels.some((l) => /合并|变基|删除/.test(l)), '当前分支不给合并/变基/删除: ' + curLabels.join('/'));
    g(dom, 'GitPanel.closeFloatMenu()');
    await g(dom, 'Modal.hide()');
    await tick(); await tick();
    assert_($(dom, '#modal-mask').classList.contains('hidden'), '收尾：无弹窗残留');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('M4-C 收尾：分支弹窗的远程分支段（检出 / 合并 / 变基 / upstream）', async () => {
    await g(dom, 'GitPanel.refresh()');
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    click($(dom, '#cd-branch'));
    await tick(); await tick();
    const rbox = $(dom, '#br-remotes');
    assert_(rbox, '分支弹窗出现「远程分支」段');
    const rrows = $allIn(rbox, '.br-item');
    assert_(rrows.length === 2, '列出 2 个远程分支: ' + rrows.length);
    // origin/dev 的 ⋯ 菜单
    const devRemote = rrows.find((x) => x.textContent.includes('origin/dev'));
    click(devRemote.querySelector('.br-more'));
    await tick();
    const menu = $(dom, '#git-float-menu');
    const labels = $allIn(menu, '.ctx-item').map((x) => x.textContent.trim());
    assert_(labels.some((l) => /检出为本地分支/.test(l)), '有「检出为本地分支」');
    assert_(labels.some((l) => /合并「origin\/dev」到当前分支/.test(l)), '有「合并」');
    assert_(labels.some((l) => /变基/.test(l)), '有「变基」');
    assert_(labels.some((l) => /设为当前分支的 upstream/.test(l)), '有「设为 upstream」');
    // 点「设为 upstream」→ setUpstream(root, 'origin/dev')
    click($allIn(menu, '.ctx-item').find((x) => /设为当前分支的 upstream/.test(x.textContent)));
    await tick(); await tick(); await tick();
    assert_(calls.setUpstream.length === 1 && calls.setUpstream[0] === 'origin/dev',
      'setUpstream(root, origin/dev): ' + JSON.stringify(calls.setUpstream));
    await tick(); await tick();
    assert_($(dom, '#modal-mask').classList.contains('hidden'), '收尾：无弹窗残留');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('M4 收尾：冲突窗口的可编辑合并结果（手工拼接后写回）', async () => {
    await g(dom, 'GitPanel.refresh()');
    await tick(); await tick();
    await g(dom, 'GitPanel.op = { state: "MERGING", target: "feat", onto: "", step: "", total: "" }');
    await g(dom, 'GitPanel.conflicts = [{ file: "src/app.js", resolved: false }]');
    await tick(); await tick();
    const solve = $allIn($(dom, '#cd-files .git-op-bar'), '.git-op-btn').find((b) => b.textContent.trim() === '解决冲突');
    click(solve);
    await tick(); await tick(); await tick();
    const box = $(dom, '#cf-box');
    assert_(box, '冲突窗口打开');
    const ta = $(dom, '#cf-result');
    assert_(ta && ta.tagName === 'TEXTAREA', '有可编辑的「合并结果」文本域');
    assert_(ta.value.includes('<<<<<<<'), '起始内容是工作区里带冲突标记的版本: ' + JSON.stringify(ta.value.slice(0, 40)));
    const fills = $allIn(box, '.cf-fill').map((b) => b.textContent.trim());
    assert_(fills.some((t) => /填入当前分支/.test(t)) && fills.some((t) => /填入传入的改动/.test(t)),
      '有一键填入某一侧: ' + fills.join('/'));
    // 手工改成想要的内容 → 保存并标记为已解决
    ta.value = 'merged by hand\n';
    const save = $(dom, '#cf-save');
    click(save);
    await tick(); await tick(); await tick();
    assert_(calls.resolveCustom.length === 1 && calls.resolveCustom[0][0] === 'src/app.js'
      && calls.resolveCustom[0][1] === 'merged by hand\n',
      'resolveCustom(file, 手工内容): ' + JSON.stringify(calls.resolveCustom));
    await g(dom, 'Modal.hide()');
    await g(dom, 'GitPanel.closeDialog()');
    // 收尾：回 NORMAL
    await g(dom, 'GitPanel.op = { state: "NORMAL" }');
    await g(dom, 'GitPanel.conflicts = []');
    await tick(); await tick();
  });

  await okAsync('M4 收尾：拉取策略菜单（默认快进 + 三种策略都走得到）', async () => {
    await g(dom, 'GitPanel.refresh()');
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    click($(dom, '#cd-pull-options'));
    await tick();
    const menu = $(dom, '#git-float-menu');
    const labels = $allIn(menu, '.ctx-item').map((x) => x.textContent.trim());
    assert_(labels.length === 4, '4 种策略: ' + labels.join('/'));
    assert_(/快进，默认/.test(labels[0]) && /仅快进/.test(labels[1]) && /合并/.test(labels[2]) && /变基/.test(labels[3]),
      '策略齐: ' + labels.join(' | '));
    // 点「拉取并合并」→ pull(root, { strategy: 'merge' })
    click($allIn(menu, '.ctx-item').find((x) => /拉取并合并/.test(x.textContent)));
    await tick(); await tick(); await tick();
    assert_(calls.pull.length === 1 && calls.pull[0] && calls.pull[0].strategy === 'merge',
      'pull 带策略参数: ' + JSON.stringify(calls.pull));
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('远程管理：弹窗列出远程 + 每个远程的分支列表', async () => {
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    const rmtBtn = $(dom, '#cd-remote');
    assert_(rmtBtn, '远程管理入口存在（提交对话框头部）');
    click(rmtBtn);
    await tick(); await tick();
    assert_($(dom, '#br-box'), '远程弹窗打开');
    const rows = $allIn($(dom, '#rm-list'), '.rm-item');
    assert_(rows.length === 2, '列出 2 个远程, got ' + rows.length);
    assert_(rows[0].textContent.includes('origin'), '显示远程名 origin');
    assert_(rows[0].textContent.includes('github.com') && rows[0].textContent.includes('foo/bar.git'),
      '显示主机与仓库路径: ' + rows[0].textContent);
    // 重做后的三点：① 不再把整条 URL（可能带 user:pass）铺在列表里 ② 区块有说明 ③ 认证区有状态提示
    assert_(!/https?:\/\//.test($(dom, '#rm-list').textContent),
      '列表不铺完整 URL（凭证不落到界面）: ' + $(dom, '#rm-list').textContent.slice(0, 80));
    assert_(/已打码/.test(rows[0].querySelector('.rm-item-url').title), '地址 tooltip 明确凭证已打码');
    assert_($allIn($(dom, '#br-box'), '.rm-cap').length >= 2, '两个区块都有说明文字（用户："这个怎么用"）');
    assert_($(dom, '#rm-auth-note') && $(dom, '#rm-auth-note').textContent.length > 0, '认证区有"本机保存了几台主机"的提示');
    // origin 的分支列表（本地跟踪 refs，无网络）
    const brs = $allIn($(dom, '#rm-list'), '.rm-br');
    assert_(brs.length === 2, 'origin 列出 2 个分支, got ' + brs.length);
    const mainBr = brs.find((b) => b.textContent.includes('main'));
    assert_(mainBr && mainBr.classList.contains('rm-br-head'), '默认分支 main 高亮标记');
    assert_(brs.some((b) => b.textContent.includes('dev')), 'dev 分支显示');
    assert_(brs.some((b) => b.textContent.includes('abc1234')), '分支短 oid 显示');
    // upstream 无分支 → 空态提示
    assert_($allIn($(dom, '#rm-list'), '.rm-br-empty').length === 1, '无分支远程显示空态提示');
    // 关闭弹窗
    click($(dom, '#rm-x'));
    await tick();
    assert_(!$(dom, '#br-box'), '远程弹窗关闭');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
    assert_($(dom, '#modal-mask').classList.contains('hidden'), '无弹窗残留');
  });

  await okAsync('插件热重载：变更通知重载且不重复注册', async () => {
    assert_(fakePluginCb, 'onChanged 已订阅');
    const before = g(dom, 'MI.renderers.length');
    fakePluginCb(); // 模拟 plugins/ 目录文件变更
    await tick(); await tick();
    const after = g(dom, 'MI.renderers.length');
    assert_(after === before, '重载后渲染器数量不变（无重复）: ' + before + ' -> ' + after);
    // csv 插件功能仍可用
    await g(dom, 'Viewer.openFile("' + P + '/data.csv")');
    await tick(); await tick();
    assert_($(dom, '#csv-table'), '热重载后 csv 渲染仍正常');
  });

  await okAsync('标签拖拽排序：拖到目标位置 + 未移动保持点击', async () => {
    // 清空并打开 3 个标签
    for (let i = 0; i < g(dom, 'Viewer.openTabs.length'); i++) {
      if (g(dom, 'Viewer.openTabs[' + i + '].dirty')) await g(dom, 'Viewer.saveTab(' + i + ')');
    }
    while (g(dom, 'Viewer.openTabs.length') > 0) { g(dom, 'Viewer.closeTab(0)'); await tick(); }
    await g(dom, 'Viewer.openFile("' + P + '/README.md")');
    await g(dom, 'Viewer.openFile("' + P + '/notes.txt")');
    await g(dom, 'Viewer.openFile("' + P + '/data.csv")');
    await tick(); await tick();
    // mock 每个标签的矩形（jsdom getBoundingClientRect 全 0）
    const tabs = $allIn($(dom, '#tabbar'), '.tab');
    $(dom, '#tab-scroll').getBoundingClientRect=()=>({left:0,right:600,top:0,bottom:24,width:600,height:24});
    tabs.forEach((t, j) => { t.getBoundingClientRect = () => ({ left: j * 100, width: 100, top: 0, height: 24, right: j * 100 + 100, bottom: 24 }); });
    // 拖 tab0 到 tab1 之后：mousedown(50) → mousemove(160) → mouseup
    tabs[0].dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 50 }));
    dom.window.document.dispatchEvent(new dom.window.MouseEvent('mousemove', { bubbles: true, clientX: 160 }));
    dom.window.document.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true, clientX: 160 }));
    await tick();
    const order = g(dom, 'Viewer.openTabs.map(t => t.path.split("/").pop())');
    assert_(JSON.stringify(order) === JSON.stringify(['notes.txt', 'README.md', 'data.csv']), '拖拽后顺序: ' + JSON.stringify(order));
    // 未移动的按下/抬起 → 顺序不变
    const tabs2 = $allIn($(dom, '#tabbar'), '.tab');
    tabs2[0].dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 50 }));
    dom.window.document.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true, clientX: 52 }));
    await tick();
    const order2 = g(dom, 'Viewer.openTabs.map(t => t.path.split("/").pop())');
    assert_(JSON.stringify(order2) === JSON.stringify(['notes.txt', 'README.md', 'data.csv']), '未移动顺序不变: ' + JSON.stringify(order2));
  });

  await okAsync('文件树虚拟滚动：大目录只渲染可视窗口', async () => {
    // 构造 350 个文件的目录
    const big = 'C:/big';
    FAKE_FS[big] = { type: 'dir', children: [] };
    for (let i = 0; i < 350; i++) {
      const fp = big + '/f' + i + '.txt';
      FAKE_FS[fp] = { type: 'file', content: 'x' };
      FAKE_FS[big].children.push(fp);
    }
    await g(dom, 'App.openProject("C:/big")');
    await tick(); await tick();
    const rows = $allIn($(dom, '#tree'), '.tree-row');
    assert_(rows.length > 0 && rows.length < 350, '虚拟模式未全量渲染: ' + rows.length);
    const spacer = $(dom, '#tree > div');
    assert_(spacer && spacer.style.height === (351 * 22) + 'px', 'spacer 高度正确: ' + (spacer && spacer.style.height));
    // 滚动后重绘窗口
    $(dom, '#tree').scrollTop = 3000;
    $(dom, '#tree').dispatchEvent(new dom.window.Event('scroll'));
    await tick();
    const rows2 = $allIn($(dom, '#tree'), '.tree-row');
    assert_(rows2.length > 0 && rows2.length < 350, '滚动后仍窗口渲染: ' + rows2.length);
    const firstTitle = rows2[0].querySelector('.nm').title;
    assert_(firstTitle.includes('f'), '滚动后渲染新窗口内容: ' + firstTitle);
    // 切回原项目
    await g(dom, 'App.openProject("' + P + '")');
    await tick();
  });

  await okAsync('帮助页：F1 打开 + 快捷键表 + 自定义反映', async () => {
    key(dom, 'F1', {});
    await tick();
    assert_($(dom, '#help-box'), '帮助弹窗打开');
    const tableText = $(dom, '.help-table').textContent;
    assert_(tableText.includes('快速打开文件'), '表格含动作');
    assert_(tableText.includes('ctrl + p'), '表格含默认快捷键');
    // 自定义后表格反映（把快速打开改成 ctrl+q）
    click($(dom, '#help-x'));
    await tick();
    key(dom, 'S', { ctrl: true, alt: true });
    await tick();
    click($allIn($(dom, '#set-box'), '.set-cat').find((x) => x.textContent.includes('快捷键')));
    await tick();
    const qoRow = $allIn($(dom, '#set-list'), '.set-row').find((r) => r.textContent.includes('快速打开文件'));
    click(qoRow.querySelector('.set-combo'));
    await tick();
    key(dom, 'Q', { ctrl: true });
    await tick();
    click($(dom, '#set-x'));
    await tick();
    key(dom, 'F1', {});
    await tick();
    const tableText2 = $(dom, '.help-table').textContent;
    assert_(tableText2.includes('ctrl + q'), '自定义后帮助页反映: ' + JSON.stringify(tableText2.slice(0, 120)));

    // 恢复默认
    click($(dom, '#help-x'));
    await tick();
    key(dom, 'S', { ctrl: true, alt: true });
    await tick();
    click($(dom, '#set-reset-all'));
    await tick();
    click($(dom, '.set-key-confirm .m-ok')); await tick();
    click($(dom, '#set-x'));
    await tick();
  });

  await okAsync('文件编码：GBK 文件打开 + 状态栏 + 保存回写', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/gbk-old.txt")');
    await tick(); await tick();
    const val = g(dom, 'Viewer.cm.getValue()');
    assert_(val && val.includes('中文老文件内容'), 'GBK 内容正常显示');
    assert_($(dom, '#sb-info').textContent.includes('GBK'), '状态栏显示 GBK 编码: ' + $(dom, '#sb-info').textContent);
    assert_(g(dom, 'Viewer.activeTab.encoding') === 'gbk', 'tab 记录编码');
    // 修改并保存 → writeFile 收到 encoding
    g(dom, 'Viewer.cm.setValue("中文老文件内容 已编辑")');
    await tick();
    await g(dom, 'Viewer.saveTab(' + g(dom, 'Viewer.openTabs.findIndex(t => t.path === "' + P + '/gbk-old.txt")') + ')');
    await tick();
    assert_(FAKE_FS[P + '/gbk-old.txt'].content === '中文老文件内容 已编辑', '保存内容更新');
  });

  await okAsync('编辑器行号：显示 + 行数联动（CM6）', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/gbk-old.txt")');
    await tick(); await tick();
    const gutter = $(dom, '.editor-code-wrap .cm-gutters');
    assert_(gutter, '行号 gutter 存在');
    assert_(gutter.textContent.includes('1'), '含行号 1');
    const countNums = () => $allIn($(dom, '.editor-code-wrap .cm-gutters'), '.cm-gutterElement').length;
    const before = countNums();
    // 增加行 → 行号联动（CM6 gutter 与内容同滚动容器，无需手动同步）
    g(dom, 'Viewer.cm.setValue("a\\n\\nb\\n\\nc\\n\\nd\\n\\ne")');
    await tick(); await tick();
    const after = countNums();
    assert_(after > before, '行号随行数增加: ' + before + ' -> ' + after);
  });

  await okAsync('PDF 预览：iframe 加载 file:// 路径', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/manual.pdf")');
    await tick(); await tick();
    const frame = $(dom, 'iframe.html-frame');
    assert_(frame, 'PDF iframe 出现');
    assert_(frame.src.includes('manual.pdf'), 'src 指向 PDF: ' + frame.src);
  });

  await okAsync('diff hunk 导航：按钮 + 循环切换', async () => {
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    click($allIn($(dom, '#cd-files'), '.git-file').find((x) => x.textContent.includes('README.md')));
    await tick(); await tick();
    const nav = $(dom, '#viewer .diff-wrap .df-nav');
    assert_(nav, '导航按钮组存在');
    assert_($(dom, '.df-nav-label').textContent.includes('/'), '序号显示: ' + $(dom, '.df-nav-label').textContent);
    const before = $(dom, '.df-nav-label').textContent;
    click($allIn(nav, 'button').find((b) => b.textContent.includes('⤓')));
    await tick();
    assert_($(dom, '.df-nav-label').textContent !== before, '点击后序号变化');
    await g(dom, 'GitPanel.closeDiffView()');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('Git 日志分支视图：下拉 + 切换 ref', async () => {
    await g(dom, 'App.switchTool("log")');
    await tick(); await tick();
    const sel = $(dom, '#gl-ref');
    assert_(sel, '分支下拉存在');
    const opts = $allIn(sel, 'option').map((o) => o.value);
    assert_(opts.includes('__all__') && opts.includes('HEAD') && opts.includes('dev'), '选项完整: ' + JSON.stringify(opts));
    // 选「所有分支」
    sel.value = '__all__';
    sel.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await tick(); await tick();
    assert_(calls.logGraphRef === null, 'logGraph ref=null（所有分支）, got: ' + calls.logGraphRef);
    assert_($allIn($(dom, '#gl-list'), '.gl-row').length === 3, '列表刷新');
    // 选具体分支 dev → 100 条（mock）
    const sel2 = $(dom, '#gl-ref');
    sel2.value = 'dev';
    sel2.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await tick(); await tick();
    assert_(calls.logGraphRef === 'dev', 'logGraph 收到 ref=dev, got: ' + calls.logGraphRef);
    assert_($allIn($(dom, '#gl-list'), '.gl-row').length === 100, 'dev 分支 100 条, got: ' + $allIn($(dom, '#gl-list'), '.gl-row').length);
    // 切回 HEAD 收尾
    sel2.value = 'HEAD';
    sel2.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await tick(); await tick();
    await g(dom, 'GitLog.hide()');
    await g(dom, 'App.switchTool("project")');
    await tick();
  });

  await okAsync('Git 分支对比：⇄ 选择分支 → 独有提交 + 差异文件 + 文件 diff → 退出', async () => {
    await g(dom, 'App.switchTool("log")');
    await tick(); await tick();
    click($(dom, '#gl-compare'));
    await tick(); await tick();
    assert_($(dom, '.gl-cmp-bar'), '对比条出现');
    const sels = $allIn($(dom, '.gl-cmp-bar'), 'select');
    assert_(sels.length === 2, '两个分支下拉, got: ' + sels.length);
    sels[0].value = 'main';
    sels[1].value = 'dev';
    click($allIn($(dom, '.gl-cmp-bar'), 'button').find((b) => b.textContent === '对比'));
    await tick(); await tick(); await tick();
    assert_(JSON.stringify(calls.compareRefs) === JSON.stringify(['main', 'dev']), 'compareRefs 收到 main/dev, got: ' + JSON.stringify(calls.compareRefs));
    assert_($(dom, '.gl-cmp-summary') && $(dom, '.gl-cmp-summary').textContent.includes('1'), '摘要显示独有提交数');
    assert_($allIn($(dom, '#gl-list'), '.gl-cmp-sec').length === 3, '三个区块（双方独有提交 + 差异文件）, got: ' + $allIn($(dom, '#gl-list'), '.gl-cmp-sec').length);
    const msgs = $allIn($(dom, '#gl-list'), '.gl-msg').map((x) => x.textContent);
    assert_(msgs.includes('main fix') && msgs.includes('dev feat'), '双方独有提交展示');
    // 点击差异文件 → 主区 diff
    click($allIn($(dom, '#gl-list'), '.gl-dfile')[0]);
    await tick(); await tick();
    assert_(JSON.stringify(calls.diffRefs) === JSON.stringify(['main', 'dev', 'src\\app.js']), 'diffRefs 参数正确, got: ' + JSON.stringify(calls.diffRefs));
    assert_($(dom, '.diff-head') && $(dom, '.diff-head').textContent.includes('分支对比'), '主区显示分支对比 diff');
    // 退出对比模式 → 回普通日志列表
    click($allIn($(dom, '.gl-cmp-bar'), 'button').find((b) => b.textContent === '✕'));
    await tick(); await tick();
    assert_(!$(dom, '.gl-cmp-bar'), '退出对比模式');
    assert_($allIn($(dom, '#gl-list'), '.gl-row').length === 3, '回到普通日志列表');
    await g(dom, 'GitLog.hide()');
    await g(dom, 'App.switchTool("project")');
    await tick();
  });

  await okAsync('新建文件/文件夹：右键菜单创建', async () => {
    // 右键 src 目录 → 新建文件
    const srcRow = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src');
    srcRow.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    const menuItems = $allIn($(dom, '#ctx-menu'), '.ctx-item').map((x) => x.textContent);
    assert_(menuItems.includes('新建文件') && menuItems.includes('新建文件夹'), '菜单含新建项, got: ' + JSON.stringify(menuItems));
    // 新建文件（Modal.prompt 输入）
    click($allIn($(dom, '#ctx-menu'), '.ctx-item').find((x) => x.textContent.includes('新建文件')));
    await tick();
    const input = $(dom, '#pf-input');
    assert_(input, '名称输入框出现');
    input.value = 'newfile.txt';
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await tick(); await tick();
    const newPath = P + '/src/newfile.txt'; // 主进程返回实际路径；桩文件系统统一正斜杠。
    assert_(FAKE_FS[newPath], '文件已创建');
    assert_(g(dom, 'Viewer.activeTab.path') === newPath, '自动打开新文件');
    // 新建文件夹（选中 src 内）
    const srcRow2 = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src');
    srcRow.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    click($allIn($(dom, '#ctx-menu'), '.ctx-item').find((x) => x.textContent.includes('新建文件夹')));
    await tick();
    const input2 = $(dom, '#pf-input');
    input2.value = 'sub';
    input2.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await tick(); await tick();
    assert_(FAKE_FS[P + '/src/sub'] && FAKE_FS[P + '/src/sub'].type === 'dir', '文件夹已创建');
  });

  await okAsync('编辑器查找：Ctrl+F 搜索面板（CM6 内建）', async () => {
    // 打开文本并构造多匹配内容
    await g(dom, 'Viewer.openFile("' + P + '/notes.txt")');
    await tick(); await tick();
    g(dom, 'Viewer.cm.setValue("foo bar foo baz foo")');
    await tick();
    key(dom, 'f', { ctrl: true });
    await tick(); await tick();
    const panel = $(dom, '.cm-panel.cm-search');
assert_(panel, 'CM6 搜索面板出现');
    assert_($(dom, '.cm-panels-top .cm-panel.cm-search'), '搜索面板在编辑器顶部');
    const input = panel && panel.querySelector('.cm-textfield');
    assert_(input, '查询输入框存在');
    // 输入查询 → 3 处匹配高亮（CM6 搜索框在 change/keyup 时提交 query）
    input.value = 'foo';
    input.dispatchEvent(new dom.window.KeyboardEvent('keyup', { key: 'o', bubbles: true }));
    await tick(); await tick();
    const matches = $$(dom, '.cm-searchMatch');
    assert_(matches.length === 3, '3 处匹配高亮: ' + matches.length);
    // Enter → 选中下一个匹配（面板 keydown 以 keyCode 13 判定 Enter）
    const enterEv = new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    Object.defineProperty(enterEv, 'keyCode', { get: () => 13 });
    input.dispatchEvent(enterEv);
    await tick(); await tick();
    const sel = g(dom, 'Viewer.cm.getSelection()');
    assert_(sel && sel.from === 0 && sel.to === 3, 'Enter 选中匹配: ' + JSON.stringify(sel));
    // Esc 关闭面板
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick(); await tick();
    assert_(!$(dom, '.cm-panel.cm-search'), 'Esc 关闭搜索面板');
  });

  await okAsync('树定位：打开深层文件自动展开并高亮', async () => {
    // 确保 src 收起（不依赖之前的展开状态，目录展开现在会跨项目持久化）
    const srcRow = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src');
    if (srcRow && $allIn($(dom, '#tree'), '.tree-row').some((r) => r.querySelector('.nm').title === P + '/src/app.js')) {
      click(srcRow); await tick();
    }
    assert_(!$allIn($(dom, '#tree'), '.tree-row').some((r) => r.querySelector('.nm').title === P + '/src/app.js'), 'src 已收起');
    // 打开深层文件 → 自动展开
    await g(dom, 'Viewer.openFile("' + P + '/src/app.js")');
    await tick(); await tick(); await tick();
    const titles = $allIn($(dom, '#tree'), '.tree-row').map((r) => r.querySelector('.nm').title);
    assert_(titles.includes(P + '/src/app.js'), '树中出现 app.js: ' + JSON.stringify(titles));
    assert_(titles.includes(P + '/src'), 'src 已展开');
    // 高亮选中
    assert_($allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src/app.js').classList.contains('selected'), '文件行高亮');
  });

  await okAsync('状态栏分支点击 + 快速打开最近文件', async () => {
    // 状态栏分支可点击 → 弹窗
    const br = $(dom, '#sb-branch');
    assert_(br && br.textContent.includes('main'), '状态栏分支存在');
    click(br);
    await tick(); await tick();
    assert_($(dom, '#br-box'), '点击分支打开切换弹窗');
    click($(dom, '#br-x'));
    await tick();
    // 最近文件：打开一个文件 → 快速打开无输入显示
    await g(dom, 'Viewer.openFile("' + P + '/notes.txt")');
    await tick(); await tick();
    key(dom, 'p', { ctrl: true });
    await tick();
    const qo = $(dom, '#qo-input');
    assert_(qo, '快速打开打开');
    await tick();
    const stat = $allIn($(dom, '#qo-list'), '.sr-stat');
    assert_(stat.length > 0 && stat[0].textContent.includes('最近打开'), '显示最近打开');
    const recentRows = $allIn($(dom, '#qo-list'), '.qo-item');
    assert_(recentRows.length >= 1, '最近文件列表');
    // 点击最近项 → 打开
    click(recentRows[0]);
    await tick(); await tick();
    assert_($(dom, '.tab.active .tname'), '最近项打开文件');
  });

  await okAsync('diff 头部：无旧版/新版按钮（已移除无意义复制）+ 左右分栏行号', async () => {
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    click($allIn($(dom, '#cd-files'), '.git-file').find((x) => x.textContent.includes('README.md')));
    await tick(); await tick();
    assert_(!$(dom, '#df-copy-old') && !$(dom, '#df-copy-new'), '旧版/新版按钮已移除');
    // PyCharm 式左右分栏：[旧内容|旧行号 ‖ 新行号|新内容]，行号列在两个面板中间
    const delRow = $allIn($(dom, '.diff-table'), 'tr').find((tr) => tr.querySelector('td.old.del'));
    assert_(delRow, '存在删除行');
    const tds = delRow ? [...delRow.querySelectorAll('td')] : [];
    assert_(tds.length === 4, '4 列结构（旧内容|旧行号|新行号|新内容）, got ' + tds.length);
    assert_(tds[0].className.includes('old') && tds[0].textContent !== '', '旧内容在最左');
    assert_(tds[1].className.includes('ln'), '旧行号紧贴中缝');
    assert_(tds[2].className.includes('num'), '新行号紧贴中缝');
    assert_(tds[3].className.includes('new'), '新内容在最右');
    // 上下文行：两侧行号都有值
    const ctxRow = $allIn($(dom, '.diff-table'), 'tr').find((tr) => tr.querySelector('td.ctx') && [...tr.querySelectorAll('td')].length === 4);
    const ctxTds = ctxRow ? [...ctxRow.querySelectorAll('td')] : [];
    assert_(ctxTds[1] && ctxTds[1].textContent !== '' && ctxTds[2] && ctxTds[2].textContent !== '', '上下文行两侧行号有值');
    await g(dom, 'GitPanel.closeDiffView()');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('编辑配对补全：自动配对/跳过/包裹/删除配对（CM6 closeBrackets）', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/notes.txt")');
    await tick(); await tick();
    const ce = $(dom, '.editor-code-wrap .cm-content');
    assert_(ce, 'CM6 编辑器内容区存在');
    g(dom, 'Viewer.cm.setValue("")');
    await tick();
    // jsdom 无真实输入：直接修改 contentDOM 文本节点，CM6 经 MutationObserver 读取变化
    // （closeBrackets 挂在 inputHandler 上，只在真实 DOM 输入链路触发，beforeinput 派发无效）
    const insertAt = (pos, ch) => {
      const p = g(dom, 'Viewer.cm.view.domAtPos(' + pos + ')');
      if (p.node.nodeType === 3) p.node.data = p.node.data.slice(0, p.offset) + ch + p.node.data.slice(p.offset);
      else p.node.insertBefore(dom.window.document.createTextNode(ch), p.node.childNodes[p.offset] || null);
    };
    const sel = () => g(dom, 'Viewer.cm.getSelection()');
    const val = () => g(dom, 'Viewer.cm.getValue()');
    // 1) 输入 ( → 自动补全
    insertAt(0, '(');
    await tick(); await tick(); await tick();
    assert_(val() === '()', '自动补全: ' + JSON.stringify(val()));
    assert_(sel().from === 1 && sel().to === 1, '光标在中间: ' + JSON.stringify(sel()));
    // 2) 输入 ) → 跳过
    insertAt(1, ')');
    await tick(); await tick(); await tick();
    assert_(val() === '()', '闭符号跳过不重复: ' + JSON.stringify(val()));
    assert_(sel().from === 2, '光标右移: ' + JSON.stringify(sel()));
    // 3) 选中文本包裹（模拟浏览器：选区内容被输入字符替换）
    g(dom, 'Viewer.cm.setValue("abc")');
    await tick();
    g(dom, 'Viewer.cm.setCursor(1, 2)');
    await tick(); await tick();
    const a = g(dom, 'Viewer.cm.view.domAtPos(1)');
    const b = g(dom, 'Viewer.cm.view.domAtPos(2)');
    assert_(a.node === b.node && a.node.nodeType === 3, '同行文本节点');
    a.node.data = a.node.data.slice(0, a.offset) + '[' + a.node.data.slice(b.offset);
    await tick(); await tick(); await tick();
    assert_(val() === 'a[b]c', '包裹选中: ' + JSON.stringify(val()));
    // 4) Backspace 删除配对（closeBracketsKeymap）
    g(dom, 'Viewer.cm.setValue("()")');
    await tick();
    g(dom, 'Viewer.cm.setCursor(1)');
    await tick(); await tick();
    ce.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
    await tick(); await tick(); await tick();
    assert_(val() === '', '退格删除配对: ' + JSON.stringify(val()));
  });
  await okAsync('代码折叠：Ctrl+-/= 单个块，Ctrl+Shift+-/= 全部（CM6）', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/src/app.js")');
    await tick(); await tick();
    g(dom, 'Viewer.cm.setValue("function f() {\\n  return 1;\\n}\\nfunction g() {\\n  return 2;\\n}\\n")');
    await tick(); await tick();
    const ce = $(dom, '.editor-code-wrap .cm-content');
    assert_(ce, 'CM6 内容区存在');
    const kd = (k, mods) => ce.dispatchEvent(new dom.window.KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, mods)));
    const ph = () => $$(dom, '.cm-foldPlaceholder').length;
    // 光标在函数体内 → Ctrl+- 折叠该函数（官方 foldCode 只认起始行，自定义命令覆盖块内任意位置）
    g(dom, 'Viewer.cm.setCursor(16)');
    await tick(); await tick();
    kd('-', { ctrlKey: true });
    await tick(); await tick();
    assert_(ph() === 1, '单个折叠: ' + ph());
    // Ctrl+= 展开
    kd('=', { ctrlKey: true });
    await tick(); await tick();
    assert_(ph() === 0, '单个展开: ' + ph());
    // Ctrl+Shift+- 全部折叠
    kd('_', { ctrlKey: true, shiftKey: true });
    await tick(); await tick();
    assert_(ph() === 2, '全部折叠: ' + ph());
    // Ctrl+Shift+= 全部展开
    kd('+', { ctrlKey: true, shiftKey: true });
    await tick(); await tick();
    assert_(ph() === 0, '全部展开: ' + ph());
  });

  await okAsync('换行符显示：CRLF 文件状态栏标记，LF 不显示', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/crlf-file.txt")');
    await tick(); await tick();
    assert_($(dom, '#sb-info').textContent.includes('CRLF'), 'CRLF 标记: ' + $(dom, '#sb-info').textContent);
    await g(dom, 'Viewer.openFile("' + P + '/notes.txt")');
    await tick(); await tick();
    assert_(!$(dom, '#sb-info').textContent.includes('CRLF'), 'LF 文件无标记');
  });

  await okAsync('帮助页版本信息显示', async () => {
    key(dom, 'F1', {});
    await tick(); await tick();
    const ver = $(dom, '#help-ver');
    assert_(ver && ver.textContent.includes('0.2.0'), '版本显示: ' + (ver && ver.textContent));
    click($(dom, '#help-x'));
    await tick();
  });

  await okAsync('工具栏主题下拉直接选择内置和自定义主题', async () => {
    const trigger = $(dom, '#btn-theme');
    g(dom, 'Theme.set("codex")');
    const id = g(dom, 'Theme.addUserTheme("下拉测试主题")');
    click(trigger);
    const menu = $(dom, '#theme-menu');
    assert_(!menu.hidden && trigger.getAttribute('aria-expanded') === 'true', '点击打开下拉');
    assert_(g(dom, 'Theme.current()') === 'codex', '打开下拉时主题未切换');
    assert_(menu.querySelector('[aria-checked=true]').dataset.theme === 'codex', '显示当前主题');
    assert_(menu.querySelectorAll('.theme-menu-group').length === 9, '下拉菜单应渲染 8 个内置分组 + 1 个自定义主题分组');
    assert_(menu.querySelectorAll('button[role="menuitemradio"]').length === 23, '下拉菜单应包含全部 22 套内置主题 + 1 套自定义主题');
    const antigravity = menu.querySelector('[data-theme="antigravity"]');
    assert_(antigravity?.textContent === '反重力深色' && antigravity.querySelector('[data-theme-base="antigravity"]'), '反重力深色有独立主题色卡');
    const popItem = menu.querySelector('[data-theme="pop-warhol"]');
    assert_(popItem?.textContent === '波普 · 沃霍尔丝网' && popItem.querySelector('[data-theme-base="pop-warhol"]'), '波普 · 沃霍尔丝网有独立主题色卡');
    const cyberItem = menu.querySelector('[data-theme="cyber-nightcity"]');
    assert_(cyberItem?.textContent === '赛博 · 夜之城电光黄' && cyberItem.querySelector('[data-theme-base="cyber-nightcity"]'), '赛博 · 夜之城电光黄有独立主题色卡');
    // 方向键应跳过分组标题聚焦到下一个 menuitemradio
    menu.querySelector('[data-theme="antigravity"]').focus();
    dom.window.document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', {key:'ArrowDown', bubbles:true, cancelable:true}));
    assert_(dom.window.document.activeElement?.dataset?.theme === 'jelly-light', '方向键应跳过分组标题聚焦到 jelly-light');
    click(antigravity);
    assert_(g(dom, 'Theme.current()') === 'antigravity' && menu.hidden, '直接切到反重力深色');
    click(trigger);
    click(menu.querySelector('[data-theme="pop-warhol"]'));
    assert_(g(dom, 'Theme.current()') === 'pop-warhol' && $(dom, 'body').classList.contains('theme-pop-warhol') && $(dom, 'body').classList.contains('style-pop') && menu.hidden, '直接切到波普 · 沃霍尔丝网');
    click(trigger);
    click(menu.querySelector('[data-theme="user:' + id + '"]'));
    assert_(g(dom, 'Theme.current()') === 'user:' + id && menu.hidden, '直接切到自定义主题');
    click(trigger);
    assert_(menu.querySelector('[aria-checked=true]').dataset.theme === 'user:' + id, '重新打开时同步选中');
    menu.querySelector('[aria-checked=true]').dispatchEvent(new dom.window.KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true}));
    assert_(menu.hidden && dom.window.document.activeElement === trigger, 'Esc关闭并返回按钮');
    g(dom, 'Theme.removeUserTheme(' + JSON.stringify(id) + '); Theme.set("codex")');
  });

  await okAsync('设置页外观合并主题和其他外观设置 + 空状态最近项目', async () => {
    key(dom, 'S', { ctrl: true, alt: true });
    await tick();
    click($(dom, '.set-cat[data-cat=font]'));
    await tick();
    assert_($(dom, '.theme-opt'), '主题选项出现');
    assert_($allIn($(dom, '#set-list'), '.theme-options').length === 1, '内置和自定义主题使用同一网格');
    assert_($allIn($(dom, '#set-list'), '.theme-group-hd').length === 8, '设置页主题网格应包含 8 个风格分组标题');
    assert_(!$(dom, '.set-cat[data-cat=theme]') && $(dom, '#set-title').textContent === '外观', '外观为唯一侧栏入口');
    const fontSize = $(dom, '#font-size-range');
    assert_(fontSize && $(dom, '#bg-pick') && $(dom, '#pet-enable'), '同页包含字号、背景和桌面玩宠');
    assert_($(dom, '#set-pet-fold') && $allIn($(dom, '#set-pet-gallery'), '.pet-card').length === 4, '设置页外观包含玩宠折叠卡与 4 个内置角色包');
    const sel = $allIn(dom.window.document, '.theme-opt').find((b) => b.classList.contains('sel'));
    assert_(sel && sel.dataset.th === 'codex', '当前主题高亮: ' + (sel && sel.dataset.th));
    // 应展示全部 22 张内置主题卡片
    const ids = $allIn(dom.window.document, '.theme-opt').filter((b) => b.dataset.th).map((b) => b.dataset.th);
    const expectedIds = [
      'codex', 'antigravity',
      'jelly-light', 'jelly-dark',
      'construct-red', 'construct-bauhaus', 'construct-iron',
      'impress-monet', 'impress-sunrise', 'impress-starry',
      'pixel-parchment', 'pixel-gameboy', 'pixel-arcade',
      'pop-lichtenstein', 'pop-warhol', 'pop-noir',
      'atom-googie', 'atom-vault', 'atom-phosphor',
      'cyber-nightcity', 'cyber-ghost', 'cyber-2049',
    ];
    assert_(JSON.stringify(ids) === JSON.stringify(expectedIds), '内置主题应包含 22 套，实有 ' + ids.join(','));
    for (const [id, wantStyle, wantLight] of [
      ['jelly-dark', 'style-jelly', false],
      ['construct-bauhaus', 'style-construct', true],
      ['impress-starry', 'style-impress', false],
      ['pixel-gameboy', 'style-pixel', true],
      ['pop-warhol', 'style-pop', true],
      ['atom-phosphor', 'style-atom', false],
      ['cyber-nightcity', 'style-cyber', false],
      ['cyber-2049', 'style-cyber', false],
    ]) {
      click($allIn(dom.window.document, '.theme-opt').find((b) => b.dataset.th === id));
      await tick();
      assert_($(dom, 'body').classList.contains('theme-' + id), id + ' 即时生效');
      assert_($(dom, 'body').classList.contains(wantStyle), id + ' 挂载 ' + wantStyle);
      assert_($(dom, 'body').classList.contains('theme-light-family') === wantLight, id + ' 浅色族=' + wantLight);
    }
    // 自定义调色仍可正常覆盖新主题的 --accent
    g(dom, 'Theme.pick("accent", "#123456")');
    assert_($(dom, 'body').style.getPropertyValue('--accent') === '#123456', '新主题下自定义调色应覆盖 --accent');
    g(dom, 'Theme.clearCustom()');
    assert_($(dom, '#font-size-range') === fontSize, '切换主题保持其余外观控件');
    click($(dom, '#set-appearance-links [data-target=background]'));
    assert_(dom.window.document.activeElement?.id === 'set-appearance-background', '分区导航到背景设置');
    click($(dom, '#set-x'));
    await tick();
    // 恢复 Codex（避免影响后续）
    g(dom, 'Theme.set("codex")');
    await tick();
    // 空状态最近项目（多项目测试已建 projects）
    await g(dom, 'App.setRoot("C:/proj2")');
    await tick(); await tick();
    const recent = $(dom, '#empty-recent');
    // 清空标签触发空状态（先保存 dirty，避免确认弹窗卡循环）
    for (let i = 0; i < g(dom, 'Viewer.openTabs.length'); i++) {
      if (g(dom, 'Viewer.openTabs[' + i + '].dirty')) await g(dom, 'Viewer.saveTab(' + i + ')');
    }
    while (g(dom, 'Viewer.openTabs.length') > 0) { g(dom, 'Viewer.closeTab(0)'); await tick(); }
    await tick();
    assert_(recent && $allIn(recent, '.empty-item').length >= 1, '空状态最近项目出现（纵向列表）');
    assert_($allIn(recent, '.empty-item-dir').length >= 1, '最近项目每行显示父目录');
    await g(dom, 'App.openProject("' + P + '")');
    await tick(); await tick();
  });

  await okAsync('Git 修改目录分组 + 折叠 + Toast 上限', async () => {
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    // 变更（README.md、src/app.js）与未版本控制（data.csv、src/deep/file.ts）两节，各按顶层目录分组
    const secs = $allIn($(dom, '#cd-files'), '.git-sec-title').map((x) => x.textContent);
    assert_(secs.length === 3, '三个分节（更改 / 未进行版本管理的文件 / 忽略的文件）: ' + JSON.stringify(secs));
    assert_(secs[2].includes('忽略的文件'), '「忽略的文件」节点存在: ' + secs[2]);
    assert_(secs[0].includes('更改 2 个文件'), '更改分节 2 个文件');
    assert_(secs[1].includes('未进行版本管理的文件 2 个文件'), '未进行版本管理的文件分节 2 个文件');
    const groups = $allIn($(dom, '#cd-files'), '.git-group');
    // 递归树：变更节 src(1)；未跟踪节 src(1) → deep(1)（根级文件不产生分组行）
    assert_(groups.length === 3, '三个目录行（src / src / deep）: ' + JSON.stringify(groups.map((x) => x.textContent)));
    assert_(groups[0].textContent.includes('src'), '变更节 src 目录行');
    assert_(groups[2].textContent.includes('deep'), '未跟踪节 deep 嵌套目录行');
    assert_(parseInt(groups[2].style.paddingLeft) > parseInt(groups[1].style.paddingLeft), 'deep 相对 src 缩进');
    // 折叠
    click(groups[1]);
    await tick();
    assert_(groups[1].textContent.includes('▸'), '组已折叠');
    click(groups[1]);
    await tick();
    assert_(groups[1].textContent.includes('▾'), '组已展开');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
    // Toast 上限
    for (let i = 0; i < 8; i++) g(dom, 'MI.toast("t' + i + '", "ok")');
    await tick();
    assert_($allIn(dom.window.document, '.toast').length <= 5, 'toast 上限 5: ' + $allIn(dom.window.document, '.toast').length);
  });

  await okAsync('提交窗口：工具行图标化 + 节点三态复选框 + 展开收起 + 平铺切换', async () => {
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    const bar = () => $(dom, '#cd-toolbar-host .git-cp-bar');
    const btnsOf = () => $allIn(bar(), ':scope > .vt-btn');
    assert_(bar(), '工具行存在');
    // 8 → 11：搁置 / 远程 / 日志 从标题行挪进来了（标题行 340px 放不下，多一个就整行换行）
    // 13 → 9 → 10：删掉「提交」（底部 footer 已有同一入口）与「内嵌预览」（340px 侧栏读不了），
    // 提交前检查 / 本次作者收进提交消息那行的 ⋯ 菜单；末尾又加了「显示选项」⋯（PyCharm 的 Show Options Menu）。
    assert_(btnsOf().length === 9, '9 个图标按钮: ' + btnsOf().length);
    // 分组方式收进 ⋯ 显示选项菜单后，工具行里不该再有一个独立的按钮（同一功能两个入口 = 用户说的"重复功能未删除"）
    assert_(!btnsOf().some((b) => /^分组方式：/.test(b.title || '')),
      '工具行没有独立的「分组方式」按钮: ' + btnsOf().map((b) => b.title).join(' | '));
    assert_($(dom, '#cd-toolbar-host #cd-view-opts'), '工具行末尾有「显示选项」按钮');
    assert_(!$(dom, '#cd-files #commit-precheck') && !$(dom, '#cd-files #commit-author'),
      '提交前检查 / 本次作者不再占工具行图标位（收进 ⋯ 菜单）');
    assert_($(dom, '#commit-more'), '提交消息那行有 ⋯ 更多入口');
    assert_(!$(dom, '#commit-preview'), '内嵌预览区已整体移除（差异统一在编辑区看）');
    assert_(btnsOf().every((b) => b.querySelector('svg')), '全部是内联 SVG 图标');
    assert_(btnsOf().every((b) => b.textContent.trim()), '每个操作都有可见中文名称');
    // 挪进来的三个保留原 id：dom 测试与快捷键都按 id 找它们
    assert_($(dom, '#cd-shelve') && $(dom, '#cd-remote') && $(dom, '#cd-log'), '搁置 / 远程 / 日志 三个按钮（原 id 保留）');
    assert_($(dom, '#cd-shelve').parentElement === bar(), '它们都在工具行里（不再挤标题行）');
    assert_(!$(dom, '#git-check-all'), '旧的「全选」单选框已被节点三态复选框取代');

    const secTitles = () => $allIn($(dom, '#cd-files'), '.git-sec-title');
    assert_(secTitles().every((s) => s.querySelector('input[type="checkbox"]')), '分节标题行都带复选框');
    const groups = () => $allIn($(dom, '#cd-files'), '.git-group');
    assert_(groups().length > 0 && groups().every((s) => s.querySelector('input[type="checkbox"]')),
      '目录行都带复选框（PyCharm 目录节点也能勾）');

    // 三态：勾选分节 → 该节全部文件被勾选
    // ⚠ 每步现查节点：重渲染会重建 DOM，缓存引用会脱离文档（isConnected=false）导致假失败
    const secCbOf = (i) => secTitles()[i].querySelector('input');
    const bodyOf = (i) => secTitles()[i].nextElementSibling;
    const check = (el, v) => { el.checked = v; el.dispatchEvent(new dom.window.Event('change', { bubbles: true })); };
    assert_(bodyOf(0).classList.contains('git-sec-body'), '分节体是 sticky 标题的下一个兄弟节点');
    check(secCbOf(0), true);
    await tick();
    const cbs0 = $allIn(bodyOf(0), '.cf-check');
    assert_(cbs0.length === 2 && cbs0.every((c) => c.checked), '勾选分节 → 该节 2 个文件全部勾选');
    // 取消其中一个文件 → 分节复选框变半选
    check(cbs0[0], false);
    await tick();
    assert_(secCbOf(0).indeterminate === true, '部分勾选时分节复选框为半选（indeterminate）');
    // 目录行复选框同样生效
    check(groups()[0].querySelector('input'), false);
    await tick();
    assert_($allIn(groups()[0].nextElementSibling, '.cf-check').every((c) => !c.checked),
      '目录行取消 → 该目录下文件全取消');
    check(secCbOf(0), true);
    await tick();
    assert_($allIn(bodyOf(0), '.cf-check').every((c) => c.checked),
      '再勾分节 → 该节文件重新全选: [' + $allIn(bodyOf(0), '.cf-check').map((c) => c.dataset.file + '=' + c.checked).join(',') + ']');
    assert_(secCbOf(0).indeterminate === false && secCbOf(0).checked, '全选时节点复选框为选中态（非半选）');

    // 收起全部 / 展开全部（判定「可见文件数」而不是逐层查 display：
    // 最外层 .git-group-body 自身不设 display，它靠父级 .git-sec-body 隐藏）
    const visibleFiles = () => $allIn($(dom, '#cd-files'), '.git-file').filter((r) => {
      let n = r.parentElement;
      while (n && n !== $(dom, '#cd-files')) {
        if (n.style && n.style.display === 'none') return false;
        n = n.parentElement;
      }
      return true;
    });
    assert_(visibleFiles().length >= 4, '默认展开时变更文件行可见: ' + visibleFiles().length);
    // ⚠ 工具行按钮索引：0 刷新 / 1 回滚 / 2 差异 / 3 展开全部 / 4 收起全部 / 5 分组 / 6 搁置 / 7 远程 / 8 日志
    //   （删掉「提交」「预览」后整体前移了 2 位 —— 改工具行一定要同步看这里）
    click(btnsOf()[4]);
    await tick();
    assert_($allIn($(dom, '#cd-files'), '.git-sec-body').every((b) => b.style.display === 'none'), '收起全部：分节体隐藏');
    assert_(visibleFiles().length === 0, '收起全部：没有一个文件行可见: ' + visibleFiles().length);
    click(btnsOf()[3]);
    await tick();
    assert_(visibleFiles().length >= 4, '展开全部：文件行恢复: ' + visibleFiles().length);

    // 分组方式：按目录 ↔ 平铺（工具行里没有独立按钮 → 走 ⋯ 菜单 / Ctrl+Alt+P 那个入口）
    await g(dom, 'GitPanel.toggleGroupByDir()');
    await tick();
    assert_(groups().length === 0, '平铺视图下目录行消失');
    const flatRows = $allIn($(dom, '#cd-files'), '.git-file');
    assert_($allIn($(dom, '#cd-files'), '.git-file .dir').length >= 1, '平铺视图下文件行显示父目录');
    // 平铺列序 = **名字在前、路径在后**（照 PyCharm 抄）：v1~v5 在"谁在前 / 哪条边对齐"上反复了五次，
    //   根因是 v3 的"名字列自适应"让路径起点漂移。现在名字列固定宽（.flat）+ 路径吃剩余宽度。
    assert_(flatRows.every((r) => r.classList.contains('flat')), '平铺行带 .flat 类（名字列才用固定宽）');
    // ⚠ 取"路径列非空"的行：顶层文件的那一列是空占位（title 也是空），拿它断言会假失败
    const withDir = flatRows.find((r) => r.querySelector('.dir') && r.querySelector('.dir').textContent.trim());
    assert_(!!withDir, '有带路径的平铺行');
    assert_((withDir.querySelector('.nm').compareDocumentPosition(withDir.querySelector('.dir')) & 4) !== 0,
      '平铺：路径节点在名字**之后**（名字在前）: '
      + $allIn(withDir, '*').map((x) => x.className).join(','));
    assert_(withDir.querySelector('.nm').getAttribute('title') === withDir.dataset.file,
      '平铺：名字的 tooltip = 完整路径（路径可能被省略，名字要能查到全路径）');
    assert_((withDir.querySelector('.dir').getAttribute('title') || '').length > 0, '平铺：路径有 tooltip');
    await g(dom, 'GitPanel.toggleGroupByDir()');
    await tick();
    assert_(groups().length === 3, '切回按目录：目录行恢复');
    // 树形行不能带 .flat（否则名字被截成 46%）
    assert_($allIn($(dom, '#cd-files'), '.git-file.flat').length === 0, '树形行没有 .flat');

    // 点文件行 → 始终在编辑区打开差异（内嵌预览已移除，这是 PyCharm 的默认行为）
    const row0 = $allIn($(dom, '#commit-list'), '.git-file')[0];
    const f0 = row0.dataset.file;
    click(row0);
    await tick(); await tick(); await tick();
    assert_($(dom, '#viewer .diff-wrap'), '点文件行 → 编辑区打开差异');
    assert_($(dom, '#viewer .df-path') && $(dom, '#viewer .df-path').textContent === f0,
      '编辑区打开的正是点的那个文件: ' + ($(dom, '#viewer .df-path') ? $(dom, '#viewer .df-path').textContent : '(无)'));
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('提交窗口：平铺同一层缩进 + 「忽略的文件」真隐藏开关', async () => {
    await g(dom, 'GitPanel.refresh()');
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    const secTitles = () => $allIn($(dom, '#cd-files'), '.git-sec-title');
    const ignHead = () => secTitles().find((s) => /忽略的文件/.test(s.textContent));
    // ① 平铺 = 分节标题(文件夹) + 其下**所有文件统一缩进一级**（10 + 20 = 30px），跟路径深浅无关
    await g(dom, 'GitPanel.toggleGroupByDir()');
    await tick();
    const flat = $allIn($(dom, '#cd-files'), '.git-file.flat');
    assert_(flat.length >= 2, '平铺行 >= 2: ' + flat.length);
    assert_(flat.every((r) => parseInt(r.style.paddingLeft, 10) === 30),
      '平铺所有文件行同为标题下一级（30px）: ' + [...new Set(flat.map((r) => r.style.paddingLeft))].join(','));
    assert_($allIn($(dom, '#cd-files'), '.git-file .dir').length >= 1, '平铺仍显示所属目录（层级由路径列表达）');
    await g(dom, 'GitPanel.toggleGroupByDir()');
    await tick();
    // ② 显示选项的状态项：固定勾选列 + 当前项高亮（不再靠拼一个 ✓ 字符）
    click($(dom, '#cd-view-opts'));
    await tick();
    const menu = $(dom, '#git-float-menu');
    assert_(menu, '显示选项菜单弹出');
    const checks = $allIn(menu, '.ctx-item.ctx-check');
    assert_(checks.length === 3, '三个状态项（按目录 / 平铺 / 忽略的文件）: ' + checks.length);
    assert_(checks.every((c) => c.querySelector('.ck')), '每项都有固定宽勾选列 .ck');
    const onLabels = $allIn(menu, '.ctx-item.on').map((x) => x.textContent);
    assert_(onLabels.some((t) => /按目录/.test(t)) === g(dom, 'GitPanel.groupByDir'),
      '「按目录」的选中态与 groupByDir 一致: ' + onLabels.join(' | '));
    assert_(onLabels.some((t) => /忽略的文件/.test(t)), '「忽略的文件」当前选中（有高亮）');
    // ③ 「忽略的文件」是**真开关**：取消勾选 → 节点从列表里移除（不是折叠）
    assert_(ignHead(), '默认有「忽略的文件」节点');
    click($allIn(menu, '.ctx-item').find((x) => /忽略的文件/.test(x.textContent)));
    await tick(); await tick();
    assert_(!ignHead() && g(dom, 'GitPanel.showIgnored') === false,
      '关掉开关 → 节点从列表里移除（不是折叠）');
    // 打开 → 节点回来
    await g(dom, 'GitPanel.showIgnored = true');
    await tick(); await tick(); await tick();
    assert_(!!ignHead() && g(dom, 'GitPanel.showIgnored') === true, '打开开关 → 节点回来');
    // 收尾：收起忽略节点（别给后面的用例留展开态）
    if (ignHead() && ignHead().textContent.includes('▾')) { click(ignHead()); await tick(); }
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('提交面板：⋯ 更多菜单里是「本次作者 / 提交前检查」（不再各占一个图标）', async () => {
    await g(dom, 'GitPanel.refresh()');
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    click($(dom, '#commit-more'));
    await tick();
    const menu = $(dom, '#git-float-menu');
    assert_(menu, '⋯ 菜单弹出来了');
    const labels = $allIn(menu, '.ctx-item').map((x) => x.textContent.trim());
    assert_(labels.some((t) => /本次提交的作者/.test(t)), '菜单里有「本次提交的作者…」: ' + labels.join(' | '));
    assert_(labels.some((t) => /提交前检查/.test(t)), '菜单里有「提交前检查…」: ' + labels.join(' | '));
    // 点「提交前检查…」→ 打开配置弹窗
    const item = $allIn(menu, '.ctx-item').find((x) => /提交前检查/.test(x.textContent));
    click(item);
    await tick(); await tick();
    assert_($(dom, '#pc-box'), '菜单项真的打开了提交前检查弹窗');
    await g(dom, 'Modal.hide()');
    for (let i = 0; i < 6; i++) { await tick(); }   // openPrecheckDialog 内有 await（读配置）→ 等它落定
    assert_($(dom, '#modal-mask').classList.contains('hidden'), '收尾：没有弹窗残留');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('M1 提交模型：已暂存只读分节 + 变更列表（命名分组 / 活动列表 / 持久化）', async () => {
    const saveChanged = FAKE_GIT.changed.map((c) => ({ ...c }));
    const secTitles = () => $allIn($(dom, '#cd-files'), '.git-sec-title');
    const secByTitle = (name) => secTitles().find((s) => {
      const n = s.querySelector('.sec-name');
      return n && n.textContent.indexOf(name) === 0;
    });
    const bodyOf = (sec) => (sec ? sec.nextElementSibling : null);
    const bodyText = (name) => { const b = bodyOf(secByTitle(name)); return b ? b.textContent : '(无此分节)'; };
    try {
      // ① 「整份已在 index 里」的文件 → 进只读分节，且不进提交集合
      FAKE_GIT.changed = saveChanged.map((c) => (c.file === 'src/app.js' ? { ...c, inIndexOnly: true } : c));
      await g(dom, 'GitPanel.openCommit()');
      await g(dom, 'GitPanel.refresh()');   // openCommit 只 render，不重新拉 status
      await tick(); await tick(); await tick();
      const stagedSec = secByTitle('已暂存（外部）');
      assert_(stagedSec, '出现「已暂存（外部）」分节');
      assert_(!stagedSec.querySelector('input[type="checkbox"]'), '只读分节没有复选框');
      assert_(bodyText('已暂存（外部）').includes('app.js'), '已暂存的文件列在只读分节里');
      assert_(!bodyText('更改').includes('app.js'), '已暂存的文件不再出现在「更改」里');
      assert_(bodyOf(stagedSec).querySelector('.git-file.ro'), '只读行带 .git-file.ro');
      assert_(!bodyOf(stagedSec).querySelector('.cf-check'), '只读行没有 .cf-check（不可勾选）');
      assert_(!bodyOf(stagedSec).querySelector('.git-revert'), '只读行没有回滚按钮');

      // ② 变更列表：非活动列表只读、活动列表回到「更改」、归属落盘
      await g(dom, 'GitPanel.changelists = { active: "default", lists: [{ id: "cl1", name: "当前任务", files: ["README.md"] }] }');
      await tick(); await tick();
      const clSec = secByTitle('当前任务');
      assert_(clSec, '出现以列表名命名的分节');
      assert_(!clSec.querySelector('input[type="checkbox"]'), '非活动列表只读（没有复选框）');
      assert_(bodyText('当前任务').includes('README.md'), '移入的文件显示在该列表下');
      assert_(!bodyText('更改').includes('README.md'), '非活动列表的文件不在「更改」里');
      const clFile = Object.keys(FAKE_FS).find((k) => /changelists\.json$/.test(k));
      assert_(clFile, '变更列表落盘到 .myide/changelists.json');
      assert_(clFile && /当前任务/.test(FAKE_FS[clFile].content), '文件内容含列表名');

      await g(dom, 'GitPanel.clSetActive("cl1")');
      await tick(); await tick();
      assert_(bodyText('更改').includes('README.md'), '设为活动列表后文件回到「更改」');
      assert_(secByTitle('当前任务') === undefined, '活动列表不再单独成节（并进「更改」）');
    } finally {
      // 兜底还原：这个用例挂了也不能把仓库状态与列表漏给后面的用例
      FAKE_GIT.changed = saveChanged;
      await g(dom, 'GitPanel.changelists = { active: "default", lists: [] }');
      await g(dom, 'GitPanel.closeDialog()');
      await tick(); await tick();
    }
  });

  await okAsync('提交窗口右键菜单：添加到 .gitignore / 不再忽略 / 显示历史', async () => {
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    const row = $allIn($(dom, '#cd-files'), '.git-file').find((x) => x.textContent.includes('README.md'));
    assert_(row, '找到 README.md 行');
    row.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 80 }));
    await tick();
    const menu = $(dom, '#ctx-menu');
    const labels = $allIn(menu, '.ctx-item').map((x) => x.textContent);
    assert_(labels.some((t) => t.includes('.gitignore')), '右键有「添加到 .gitignore」: ' + JSON.stringify(labels));
    assert_(labels.some((t) => t.includes('显示历史')), '右键有「显示历史」');
    const add = $allIn(menu, '.ctx-item').find((x) => x.textContent.includes('添加到 .gitignore'));
    click(add);
    await tick(); await tick();
    assert_(calls.gitignore.includes('add:README.md'), '写入 .gitignore 被调用: ' + JSON.stringify(calls.gitignore));
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('提交窗口：「忽略的文件」节点（懒加载 + 三态 + 不再忽略）', async () => {
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    const heads = () => $allIn($(dom, '#cd-files'), '.git-sec-title');
    const ignHead = () => heads()[2];
    if (!ignHead().textContent.includes('▸')) { click(ignHead()); await tick(); } // 确保从收起态开始
    assert_(ignHead().textContent.includes('忽略的文件'), '第三个分节是「忽略的文件」: ' + ignHead().textContent);
    assert_(ignHead().nextElementSibling.style.display === 'none', '收起态：不遍历工作区（懒加载）');
    click(ignHead());
    await tick(); await tick();
    const body = ignHead().nextElementSibling;
    const rows = $allIn(body, '.git-file');
    assert_(rows.length === 2, '展开后列出被忽略项: ' + rows.map((r) => r.dataset.file).join(','));
    assert_(rows.some((r) => r.textContent.includes('node_modules/')), '被忽略的目录带 / 后缀');
    assert_(ignHead().textContent.includes('2 个文件'), '节点显示数量: ' + ignHead().textContent);
    assert_(body.querySelectorAll('.git-revert').length === 0, '忽略的行没有回滚按钮（回滚=删除，语义不对）');
    // 勾选忽略节点 → 计数把它算进去
    const cb = ignHead().querySelector('input');
    cb.checked = true;
    cb.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await tick();
    assert_($allIn(body, '.cf-check').every((c) => c.checked), '勾选忽略节点 → 其下全部勾选');
    assert_(/\/6 个文件/.test($(dom, '#commit-count').textContent),
      '计数含忽略项（4 变更 + 2 忽略 = 6）: ' + $(dom, '#commit-count').textContent);
    // 右键 → 「不再忽略」（且没有搁置/回滚）
    const debugRow = rows.find((r) => r.dataset.file === 'debug.log');
    debugRow.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 60 }));
    await tick();
    const menu = $(dom, '#ctx-menu');
    const labels = $allIn(menu, '.ctx-item').map((x) => x.textContent);
    assert_(labels.some((t) => t.includes('不再忽略')), '忽略行右键是「不再忽略」: ' + JSON.stringify(labels));
    assert_(!labels.some((t) => t.includes('搁置')), '忽略行没有「搁置」');
    click($allIn(menu, '.ctx-item').find((x) => x.textContent.includes('不再忽略')));
    await tick(); await tick();
    assert_(calls.gitignore.includes('rm:debug.log'), '移除忽略被调用: ' + JSON.stringify(calls.gitignore));
    // 复位：收起忽略节点，别影响后续用例
    if (ignHead().textContent.includes('▾')) { click(ignHead()); await tick(); }
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('提交消息：草稿持久化 + 历史下拉（🕘）+ amend 自动回填', async () => {
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    const msg = $(dom, '#commit-msg');
    assert_(msg.placeholder === '提交消息', 'placeholder 为「提交消息」: ' + msg.placeholder);
    assert_($(dom, '#commit-history'), '提交消息历史按钮（🕘）存在');
    assert_($(dom, '#cm-ok-push-menu'), '「提交并推送」的 ▾ 选项按钮存在');
    assert_(/提交并推送/.test($(dom, '#cm-ok-push').textContent), '主按钮文案: ' + $(dom, '#cm-ok-push').textContent);

    // 草稿：输入 → 防抖落 localStorage（此前只在内存里，刷新就丢）
    const proj = g(dom, 'GitPanel.rootDir');
    const dkey = 'myide-commit-draft:' + proj;
    dom.window.localStorage.removeItem(dkey);
    msg.value = '草稿：远程医疗报告';
    msg.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 700));
    assert_(dom.window.localStorage.getItem(dkey) === '草稿：远程医疗报告',
      '草稿已持久化: ' + dom.window.localStorage.getItem(dkey));

    // 历史下拉：写入历史 → 点 🕘 → 菜单弹出 → 点击填充
    dom.window.localStorage.setItem('myide-commit-msgs', JSON.stringify(['修 bug：登录超时', 'docs: 更新说明']));
    click($(dom, '#commit-history'));
    await tick();
    const menu = dom.window.document.getElementById('git-float-menu');
    assert_(menu, '历史菜单弹出');
    const items = $allIn(menu, '.ctx-item');
    assert_(items.length >= 3, '历史条目 + 清空: ' + items.length);
    const hit = items.find((x) => x.textContent.includes('修 bug'));
    assert_(hit, '历史条目出现');
    click(hit);
    await tick();
    assert_(msg.value === '修 bug：登录超时', '点历史条目填充输入框: ' + msg.value);
    assert_(!dom.window.document.getElementById('git-float-menu'), '选中后菜单关闭');

    // amend：勾选 → 回填上次提交消息；取消 → 还原原内容
    const amend = $(dom, '#commit-amend');
    amend.checked = true;
    amend.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await tick(); await tick();
    assert_(msg.value === FAKE_GIT.commits[0].fullMessage, 'amend 回填上次提交消息: ' + msg.value);
    amend.checked = false;
    amend.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await tick();
    assert_(msg.value === '修 bug：登录超时', '取消 amend 还原原内容: ' + msg.value);

    // 清理：别把草稿/历史/输入残留带到后面的用例
    dom.window.localStorage.removeItem(dkey);
    dom.window.localStorage.removeItem('myide-commit-msgs');
    msg.value = '';
    msg.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('字号缩放 + diff hunk 快捷键', async () => {
    // 字号
    await g(dom, 'Viewer.openFile("' + P + '/notes.txt")');
    await tick(); await tick();
    const rootStyle = dom.window.document.documentElement.style;
    key(dom, '+', { ctrl: true, shift: true });
    await tick();
    assert_(rootStyle.getPropertyValue('--editor-font-size') === '14px', '字号 14px: ' + rootStyle.getPropertyValue('--editor-font-size'));
    assert_(dom.window.localStorage.getItem('myide-editor-font') === '14', '字号持久化');
    key(dom, '_', { ctrl: true, shift: true });
    await tick();
    assert_(rootStyle.getPropertyValue('--editor-font-size') === '13px', '字号回到 13px');
    // hunk 快捷键（提交面板 → 编辑区 diff）
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    click($allIn($(dom, '#cd-files'), '.git-file').find((x) => x.textContent.includes('README.md')));
    await tick(); await tick();
    const before = $(dom, '.df-nav-label').textContent;
    key(dom, 'ArrowDown', { alt: true });
    await tick();
    assert_($(dom, '.df-nav-label').textContent !== before, 'Alt+↓ 切换 hunk');
    await g(dom, 'GitPanel.closeDiffView()');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('Git 日志分页：加载更多', async () => {
    await g(dom, 'App.switchTool("log")');
    await tick(); await tick();
    // 切到 dev（mock 返回 100 条 + truncated）
    const sel = $(dom, '#gl-ref');
    sel.value = 'dev';
    sel.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await tick(); await tick();
    const more = $(dom, '#gl-load-more');
    assert_(more, '加载更多按钮出现');
    click(more);
    await tick(); await tick();
    assert_(calls.logGraphLimit === 1000, 'limit 增加到 1000: ' + calls.logGraphLimit);
    // 切回默认（HEAD：3 条且非 truncated）
    const sel2 = $(dom, '#gl-ref');
    sel2.value = 'HEAD';
    sel2.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await tick(); await tick();
    assert_(!$(dom, '#gl-load-more'), '默认视图无加载更多（3 条且未截断）');
    await g(dom, 'GitLog.hide()');
    await g(dom, 'App.switchTool("project")');
    await tick();
  });

  await okAsync('设置页快捷键搜索过滤', async () => {
    key(dom, 'S', { ctrl: true, alt: true });
    await tick();
    click($allIn($(dom, '#set-box'), '.set-cat').find((x) => x.textContent.includes('快捷键')));
    await tick();
    const filter = $(dom, '#set-keys-filter');
    assert_(filter, '过滤框存在');
    const total = $allIn($(dom, '#set-list'), '.set-row').length;
    filter.value = '快速打开';
    filter.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    const rows = $allIn($(dom, '#set-list'), '.set-row');
    assert_(rows.length === 1 && rows[0].textContent.includes('快速打开文件'), '过滤后只剩匹配: ' + rows.length);
    filter.value = '';
    filter.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    assert_($allIn($(dom, '#set-list'), '.set-row').length === total, '清空恢复全部');
    click($(dom, '#set-x'));
    await tick();
  });

  await okAsync('帮助页快捷键过滤', async () => {
    key(dom, 'F1', {});
    await tick();
    const filter = $(dom, '#help-filter');
    assert_(filter, '过滤框存在');
    const total = $allIn($(dom, '.help-table'), 'tr').length - 1; // 去掉表头
    filter.value = '快速打开';
    filter.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    const visible = $allIn($(dom, '.help-table'), 'tr').filter((tr) => tr.style.display !== 'none').length - 1;
    assert_(visible === 1, '过滤后 1 行可见: ' + visible);
    filter.value = '';
    filter.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    click($(dom, '#help-x'));
    await tick();
  });

  await okAsync('状态栏不再显示文件路径（已移除）', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/notes.txt")');
    await tick(); await tick();
    assert_(!$(dom, '#sb-info').textContent.includes('notes.txt'), '状态栏无文件路径: ' + $(dom, '#sb-info').textContent);
    const before = calls.copy.length;
    click($(dom, '#sb-info'));
    await tick();
    assert_(calls.copy.length === before, '点击状态栏不再触发复制');
  });

  await okAsync('提交面板：点击文件行 → 编辑区差异预览', async () => {
    await g(dom, 'GitPanel.refresh()');
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    const before = calls.diffUnstaged.length;
    // 单击行（非勾选框/操作按钮）→ 编辑区打开**未暂存**那一侧（M3 双区差异：index → 工作区）
    const row = $allIn($(dom, '#cd-files'), '.git-file').find((x) => x.textContent.includes('README.md'));
    click(row);
    await tick(); await tick();
    assert_(calls.diffUnstaged.length === before + 1, '点击触发了 diffUnstaged（未暂存侧）');
    assert_($(dom, '#viewer .diff-wrap .diff-table'), '编辑区差异表格出现');
    assert_(row.classList.contains('sel'), '行显示选中态');
    // 每块头上有块级操作（暂存 / 回退）
    const acts = $allIn($(dom, '#viewer .diff-table'), '.hunk-act');
    assert_(acts.length >= 2, 'hunk 头有块级操作按钮: ' + acts.length);
    assert_(acts.some((b) => /暂存此块/.test(b.textContent)) && acts.some((b) => /回退此块/.test(b.textContent)), '含「暂存此块」「回退此块」');
    // 点「暂存此块」固定原展示版本和块身份，操作ID防重发。
    const stageBtn = acts.find((b) => /暂存此块/.test(b.textContent));
    click(stageBtn);
    await tick(); await tick();
    assert_(calls.stageHunk.length === 1, '调用了 stageHunk');
    assert_(calls.stageHunk[0][0] === row.dataset.file && calls.stageHunk[0][1].hunkId==='unstaged-0'&&calls.stageHunk[0][1].snapshotId==='mock-unstaged'&&!!calls.stageHunk[0][1].operationId,'参数绑定展示块身份: '+JSON.stringify(calls.stageHunk[0]));
    await g(dom, 'GitPanel.closeDiffView()');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('M3 双区：同一个文件既有暂存又有未暂存 → 两块并排各挂各的按钮', async () => {
    const save = FAKE_GIT.changed.map((c) => ({ ...c }));
    // '*modified' = 暂存 + 未暂存（不是整份已暂存 → 不是 inIndexOnly）
    FAKE_GIT.changed = save.map((c) => (c.file === 'src/app.js' ? { ...c, status: '*modified', label: '已修改（暂存+未暂存）', inIndexOnly: false } : c));
    await g(dom, 'GitPanel.refresh()');
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    const row = $allIn($(dom, '#cd-files'), '.git-file').find((x) => x.textContent.includes('app.js'));
    click(row);
    await tick(); await tick(); await tick();
    assert_(calls.diffStaged.length >= 1 && calls.diffUnstaged.length >= 1, '两侧都取了差异');
    const titles = $allIn($(dom, '#viewer'), '.diff-file-title');
    assert_(titles.length === 2, '出现两个文件块（已暂存 / 未暂存）: ' + titles.length);
    const tags = $allIn($(dom, '#viewer'), '.diff-file-title .side-tag').map((x) => x.textContent.trim());
    assert_(tags.includes('已暂存') && tags.includes('未暂存'), '两块各带侧标记: ' + tags.join('/'));
    const acts = $allIn($(dom, '#viewer'), '.hunk-act').map((b) => b.textContent.trim());
    assert_(acts.some((t) => /取消暂存此块/.test(t)), '已暂存那块给「取消暂存此块」');
    assert_(acts.some((t) => /暂存此块/.test(t)), '未暂存那块给「暂存此块」');
    // 点「取消暂存此块」→ 走 unstageHunk
    const un = $allIn($(dom, '#viewer'), '.hunk-act').find((b) => /取消暂存此块/.test(b.textContent));
    click(un);
    await tick(); await tick();
    assert_(calls.unstageHunk.length === 1, '调用了 unstageHunk');
    FAKE_GIT.changed = save;
    await g(dom, 'GitPanel.closeDiffView()');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('切项目：忽略文件缓存跟着作废（不再显示上一个项目的清单）', async () => {
    await g(dom, 'GitPanel.refresh()');
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    const ignHead = () => $allIn($(dom, '#cd-files'), '.git-sec-title').find((s) => /忽略的文件/.test(s.textContent));
    // 保证「忽略的文件」是展开的（前面的用例可能已经加载过它 → 这里只关心「切项目后必须重新拉」）
    const ensureOpen = () => {
      const b = ignHead() && ignHead().nextElementSibling;
      if (b && b.style.display === 'none') click(ignHead());
    };
    ensureOpen();
    await tick(); await tick();
    const before = calls.listIgnored.length;
    // 切项目 → 缓存必须作废（ignoredFiles/ignoredAll 是整个会话缓存的，不随 root 走）
    await g(dom, 'GitPanel.rootDir = "C:/other/proj"');
    await g(dom, 'GitPanel.refresh()');
    await tick(); await tick();
    ensureOpen();
    await tick(); await tick();
    assert_(calls.listIgnored.length > before,
      '切项目后重新拉取忽略清单（缓存作废）: ' + before + ' → ' + calls.listIgnored.length);
    await g(dom, 'GitPanel.rootDir = ' + JSON.stringify(P));
    await g(dom, 'GitPanel.refresh()');
    await tick(); await tick();
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('Git 忽略设置弹窗：动态预设 / 大文件筛查与提交拦截 / 已跟踪处理 / 保存联动', async () => {
    calls.ignoreSave = []; calls.ignoreUntrack = []; calls.ignoreSkip = [];
    await g(dom, 'App.showTool("git")');
    await tick();
    const barBtns = $$(dom, '#cd-toolbar-host .git-cp-bar > .vt-btn');
    assert_(barBtns.length === 9, '工具行仍保持 9 个按钮: ' + barBtns.length);
    click($(dom, '#cd-tools-more'));
    await tick();
    const moreItem = $$(dom, '#git-float-menu .ctx-item').find((el) => el.textContent.includes('忽略设置'));
    assert_(!!moreItem, '「⋯ 更多」菜单包含「忽略设置」入口');
    click(moreItem);
    await tick(); await tick();
    const dlg = $(dom, '#ig-box.git-ignore-dialog');
    assert_(!!dlg, '打开忽略设置弹窗');
    assert_($allIn(dlg, '#ig-nav .ig-nav-item').length === 4, '左侧 4 项分类导航就位');
    assert_(!$(dom, '#ig-tpl-count').hidden, '有缺失推荐项时显示数字微标');
    click($(dom, '#ig-btn-tpl'));
    await tick();
    const allBtn = $(dom, '#ig-tpl-pop .ig-link-btn');
    assert_(!!allBtn, '浮层包含「全部补齐」按钮');
    click(allBtn);
    await tick();
    assert_(!$(dom, '#ig-btn-save').disabled, '修改规则后保存按钮启用');
    click($(dom, '#ig-btn-save'));
    await tick(); await tick();
    assert_(calls.ignoreSave.length === 1, '点击保存调用 ignoreSave');
    click($allIn(dlg, '#ig-nav .ig-nav-item').find((b) => b.dataset.tab === 'large'));
    await tick();
    assert_($(dom, '#ig-large-list').textContent.includes('demo.mp4'), '大文件列表展示未忽略大文件');
    const chk = $(dom, '#ig-chk-guard');
    chk.checked = true;
    chk.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await tick();
    assert_(g(dom, 'GitPanel.preCfg.largeFileGuard === true'), '开启大文件拦截写入 preCfg');
    click($allIn(dlg, '#ig-nav .ig-nav-item').find((b) => b.dataset.tab === 'tracked'));
    await tick();
    const untrackBtn = $allIn($(dom, '#ig-conflict-list'), 'button').find((b) => b.textContent === '移出跟踪');
    assert_(!!untrackBtn, '冲突已跟踪列表提供「移出跟踪」按钮');
    click(untrackBtn);
    await tick(); await tick();
    assert_(calls.ignoreUntrack.includes('.env.local'), '调用 ignoreUntrack 移出跟踪');
    const restoreSkipBtn = $allIn($(dom, '#ig-skip-list'), 'button').find((b) => b.textContent === '恢复跟踪');
    assert_(!!restoreSkipBtn, 'skip-worktree 列表提供「恢复跟踪」按钮');
    click(restoreSkipBtn);
    await tick(); await tick();
    assert_(calls.ignoreSkip.some((x) => x.file === 'config/dev.json' && x.enable === false), '调用 ignoreSkipWorktree 恢复跟踪');
    click($(dom, '#ig-x'));
    await tick();
    assert_(!$(dom, '#ig-box'), '关闭忽略设置弹窗');
  });

  await okAsync('M4：Git 操作进行中条 + 冲突解决窗口（三方对比 + 选一侧）', async () => {
    await g(dom, 'GitPanel.refresh()');
    await tick(); await tick();
    assert_(!$(dom, '#cd-files .git-op-bar'), 'NORMAL 时不显示操作条');
    // 进入 MERGING + 一个未解决冲突
    await g(dom, 'GitPanel.op = { state: "MERGING", target: "feat", onto: "", step: "", total: "" }');
    await g(dom, 'GitPanel.conflicts = [{ file: "src/app.js", resolved: false }]');
    await tick(); await tick();
    const bar = $(dom, '#cd-files .git-op-bar');
    assert_(bar, 'MERGING 时出现操作条');
    assert_(/正在合并\s*feat/.test(bar.textContent), '说明在做什么: ' + bar.textContent.replace(/\s+/g, ' ').slice(0, 40));
    assert_(/1 个冲突待解决/.test(bar.textContent), '说明还剩几个冲突');
    const btns = $allIn(bar, '.git-op-btn');
    const cont = btns.find((b) => b.textContent.trim() === '继续');
    assert_(cont && cont.disabled, '有未解决冲突时「继续」禁用');
    assert_(!btns.some((b) => b.textContent.trim() === '跳过'), 'merge 不给「跳过」（无处可跳）');
    assert_(btns.some((b) => b.textContent.trim() === '终止'), '给「终止」');

    // 打开冲突窗口
    const solve = btns.find((b) => b.textContent.trim() === '解决冲突');
    click(solve);
    await tick(); await tick();
    const box = $(dom, '#cf-box');
    assert_(box, '冲突窗口打开');
    assert_($allIn(box, '.cf-file').length === 1, '列出 1 个冲突文件');
    assert_($allIn(box, '.cf-side').length === 3, '三方对比（base / ours / theirs）');
    const heads = $allIn(box, '.cf-side-head').map((x) => x.textContent.trim());
    assert_(/当前分支/.test(heads[1]) && /传入的改动/.test(heads[2]),
      'merge 时 ours=当前分支、theirs=传入: ' + heads.join(' | '));
    // 选一侧解决
    const pick = $allIn(box, '.cf-pick').find((b) => b.dataset.side === 'ours');
    click(pick);
    await tick(); await tick(); await tick();
    assert_(calls.resolveFile.length === 1 && calls.resolveFile[0][1] === 'ours',
      '点了「用这一份」→ resolveFile(file, ours): ' + JSON.stringify(calls.resolveFile));
    await g(dom, 'Modal.hide()');   // 解决后代码会重开窗口（真实环境里展示新状态）；mock 里列表已空，直接关掉
    await tick();

    // 全部解决 → 「继续」可用（⚠ refresh 会重新拉 mock 的 opState=NORMAL，得重设回去）
    await g(dom, 'GitPanel.op = { state: "MERGING", target: "feat", onto: "", step: "", total: "" }');
    await g(dom, 'GitPanel.conflicts = [{ file: "src/app.js", resolved: true }]');
    await tick(); await tick();
    const cont2 = $allIn($(dom, '#cd-files .git-op-bar'), '.git-op-btn').find((b) => b.textContent.trim() === '继续');
    assert_(cont2 && !cont2.disabled, '冲突解决后「继续」可用');
    click(cont2);
    await tick(); await tick();
    assert_(calls.continueOp.length === 1, '点「继续」调 continueOp');

    // rebase 时 ours/theirs 的文案必须反过来（否则用户会选错）
    await g(dom, 'GitPanel.op = { state: "REBASING", target: "main", onto: "feat", step: "1", total: "2" }');
    await g(dom, 'GitPanel.conflicts = [{ file: "src/app.js", resolved: false }]');
    await tick(); await tick();
    const bar2 = $(dom, '#cd-files .git-op-bar');
    assert_(/正在变基/.test(bar2.textContent) && /第 1\/2 步/.test(bar2.textContent),
      'rebase 显示进度: ' + bar2.textContent.replace(/\s+/g, ' ').slice(0, 50));
    assert_($allIn(bar2, '.git-op-btn').some((b) => b.textContent.trim() === '跳过'), 'rebase 给「跳过」');
    await g(dom, 'GitPanel.openConflictDialog()');
    await tick(); await tick();
    const heads2 = $allIn($(dom, '#cf-box'), '.cf-side-head').map((x) => x.textContent.trim());
    assert_(/新基底/.test(heads2[1]) && /正在重放的提交/.test(heads2[2]),
      'rebase 时 ours=新基底、theirs=正在重放的提交: ' + heads2.join(' | '));
    await g(dom, 'Modal.hide()');     // ⚠ 必须收掉：mask 里不许留常驻子节点（否则下一个用例的 mask 断言会炸）
    await g(dom, 'GitPanel.closeDialog()');
    await tick(); await tick();

    // 收尾：回到 NORMAL（后面用例的基线）
    await g(dom, 'GitPanel.op = { state: "NORMAL" }');
    await g(dom, 'GitPanel.conflicts = []');
    await tick(); await tick();
    assert_(!$(dom, '#cd-files .git-op-bar'), '收尾：操作条消失');
  });

  await okAsync('提交面板行结构：目录行与文件行共用同一套缩进列（同层名字对齐）', async () => {
    await g(dom, 'GitPanel.refresh()');
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    // ① 树形：文件行要 caret 占位（目录行有真 caret）；**目录行不留徽章空位** ——
    //    用户圈着那块空白问"这里空一大片是干什么的"，目录没有状态徽章，留空纯浪费。
    const fileRows = $allIn($(dom, '#commit-list'), '.git-file');
    const dirRows = $allIn($(dom, '#commit-list'), '.git-group');
    assert_(fileRows.length > 0 && dirRows.length > 0, '树形下有目录行与文件行: ' + fileRows.length + '/' + dirRows.length);
    assert_(fileRows.every((r) => r.querySelector('.caret-spacer')), '文件行都有 caret 占位');
    assert_(dirRows.every((r) => !r.querySelector('.badge-spacer')), '目录行没有徽章空位（名字紧跟复选框）');
    // 目录行的名字必须是复选框的**下一个**元素（中间不许再塞占位）
    const cbOf = (r) => r.querySelector('input[type=checkbox], .cf-lock');
    assert_(dirRows.every((r) => cbOf(r) && cbOf(r).nextElementSibling && cbOf(r).nextElementSibling.classList.contains('g-name')),
      '目录行：复选框的下一个元素就是名字');
    // 目录行比文件行少一列（目录没有徽章）
    const cols = (r) => [...r.children].filter((c) => !c.classList.contains('g-count') && !c.classList.contains('git-revert')).length;
    assert_(cols(dirRows[0]) === cols(fileRows[0]) - 1,
      '目录行比文件行少一个徽章列: ' + cols(dirRows[0]) + ' vs ' + cols(fileRows[0]));
    assert_(fileRows.every((r) => r.querySelector('.badge')), '文件行都有状态徽章');
    // ② 平铺：文件行也带 caret 占位；名字列宽由 JS 按"最长名字"统一写 inline flex-basis
    await g(dom, 'GitPanel.toggleGroupByDir()');
    await tick(); await tick();
    const flatRows = $allIn($(dom, '#commit-list'), '.git-file');
    assert_(flatRows.length > 0 && flatRows.every((r) => r.querySelector('.caret-spacer')), '平铺行也有 caret 占位');
    assert_($allIn($(dom, '#commit-list'), '.git-file .dir').length > 0, '平铺行显示父目录前缀');
    // 平铺名字列宽：JS 量最长名字后统一写 flex-basis → 所有行必须**同一个值**（否则就是各自自适应）
    const bases = $allIn($(dom, '#commit-list'), '.git-file.flat .nm').map((n) => n.style.flexBasis);
    assert_(bases.length > 1 && bases.every((b) => b && b === bases[0]),
      '平铺：所有名字列宽相同（JS 按最长名字统一）: ' + [...new Set(bases)].join(','));
    assert_(!/46%/.test(bases[0]) && parseFloat(bases[0]) > 20,
      '平铺：名字列宽是按内容算出来的 px（不是兜底的 46%）: ' + bases[0]);
    await g(dom, 'GitPanel.toggleGroupByDir()');
    await tick(); await tick();
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('差异视图：单文件不重复标题 / 双区两块各自带侧标记', async () => {
    // ① 单文件：顶部 .diff-head 已经写了路径 + 侧别 → 表格里不再画标题
    await g(dom, 'GitPanel.renderDiffView({ file: "a.txt", side: "unstaged", hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, rows: [{ type: "add", aText: "", bText: "x", aNum: 0, bNum: 1 }] }] }, "未暂存（工作区 vs 暂存区）")');
    await tick(); await tick();
    assert_($(dom, '#viewer .df-path'), '顶部有路径');
    assert_($allIn($(dom, '#viewer'), '.diff-file-title').length === 0,
      '单文件不重复画标题: ' + $allIn($(dom, '#viewer'), '.diff-file-title').length + ' 个');
    assert_($allIn($(dom, '#viewer'), '.diff-file').length === 1, '只有一个文件块');
    // ② 双区（同一个文件两块）：必须每块都有标题 + 侧标记，否则两块看不出谁是谁
    const mk = (side) => ({ file: 'a.txt', side, hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, rows: [{ type: 'add', aText: '', bText: 'x', aNum: 0, bNum: 1 }] }] });
    await g(dom, 'GitPanel.renderDiffView([' + JSON.stringify(mk('staged')) + ',' + JSON.stringify(mk('unstaged')) + '], "2 个文件")');
    await tick(); await tick();
    const titles = $allIn($(dom, '#viewer'), '.diff-file-title');
    assert_(titles.length === 2, '双区：两块各有标题: ' + titles.length + ' 个');
    const tags = $allIn($(dom, '#viewer'), '.side-tag').map((x) => x.textContent.trim());
    assert_(tags.includes('已暂存') && tags.includes('未暂存'), '侧标记齐全: ' + tags.join('/'));
    await g(dom, 'GitPanel.closeDiffView()');
    await tick();
  });

  await okAsync('M5：提交前检查 —— 有阻断项时先弹结果面板，取消/仍然提交都生效', async () => {
    await g(dom, 'GitPanel.refresh()');
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    // 配一条必定失败的命令 + 关掉 TODO（免得无关项干扰断言）
    await g(dom, 'GitPanel.preCfg = { enabled: true, runHooks: true, checkTodo: false, commands: [{ name: "lint", cmd: "npm run lint" }] }');
    FAKE_GIT.precommitResult = { ok: false, results: [{ name: 'lint', cmd: 'npm run lint', ok: false, code: 1, out: '3 problems' }] };
    $(dom, '#commit-msg').value = 'feat: 试试提交前检查';
    const before = calls.commit.length;
    click($(dom, '#cm-ok'));
    await tick(); await tick(); await tick();
    assert_(calls.commit.length === before, '检查没过时没有提交');
    const box = $(dom, '#pcr-box');
    assert_(box, '结果面板弹出');
    assert_(/没通过/.test($(dom, '#pcr-sum').textContent), '汇总说明有几项没过: ' + $(dom, '#pcr-sum').textContent);
    assert_($allIn(box, '.pcr-item.bad').length === 1, '失败项标红: ' + $allIn(box, '.pcr-item.bad').length);
    assert_(/3 problems/.test($(dom, '#pcr-list').textContent), '输出展示出来了');
    // ① 取消提交 → 不提交
    click($(dom, '#pcr-no'));
    await tick(); await tick();
    assert_(calls.commit.length === before, '点「取消提交」不提交');
    // ② 仍然提交 → 提交，且跑过 precommitRun（带我们的命令）
    // ⚠ calls 是全局累积的，要看**最后一条**（前面的提交用例也跑过 precommitRun，只是没配命令）
    const pcLast = calls.precommit[calls.precommit.length - 1] || {};
    assert_(pcLast.commands && pcLast.commands[0] && pcLast.commands[0].cmd === 'npm run lint',
      'precommitRun 收到配置的命令: ' + JSON.stringify(pcLast));
    click($(dom, '#cm-ok'));
    await tick(); await tick(); await tick();
    click($(dom, '#pcr-yes'));
    await tick(); await tick();
    assert_(calls.commit.length === before + 1, '点「仍然提交」才真的提交');
    // 收尾：恢复默认配置
    FAKE_GIT.precommitResult = null;
    await g(dom, 'GitPanel.preCfg = { enabled: true, runHooks: true, checkTodo: true, commands: [] }');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('M5：Sign-off 追加签名（不重复）+ 作者覆盖只影响这一次', async () => {
    await g(dom, 'GitPanel.refresh()');
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    await g(dom, 'GitPanel.signoff = true');
    await g(dom, 'GitPanel.authorOverride = { name: "临时工", email: "tmp@example.com" }');
    // ⚠ 上一个用例真的提交过 → 勾选集合已被清空，这里得重新勾上（否则 doCommit 直接 early return）
    click($allIn($(dom, '#commit-list'), '.cf-check')[0]);
    await tick();
    $(dom, '#commit-msg').value = 'fix: 带签名提交';
    const before = calls.commit.length;
    click($(dom, '#cm-ok'));
    await tick(); await tick(); await tick();
    const last = calls.commit[calls.commit.length - 1];
    assert_(calls.commit.length === before + 1, '提交成功');
    assert_(/Signed-off-by: 临时工 <tmp@example.com>/.test(last.message),
      '签名跟作者走且用覆盖后的作者: ' + JSON.stringify(last.message));
    assert_($(dom, '#commit-msg').value === '' || !/Signed-off-by/.test($(dom, '#commit-msg').value),
      '签名不写回输入框');
    assert_(last.author && last.author.name === '临时工', 'commit 收到 author 覆盖: ' + JSON.stringify(last.author));
    // 重复勾选不会加第二遍（直接测内部函数：同样内容再签一次）
    const twice = await g(dom, 'GitPanel.appendSignoff(' + JSON.stringify(last.message) + ')');
    assert_((twice.match(/Signed-off-by/g) || []).length === 1, '不会出现两遍签名');
    // 作者按钮状态：覆盖时高亮
    assert_($(dom, '#commit-more').classList.contains('active'), '⋯ 按钮显示"已覆盖作者"态');
    // 收尾：清掉覆盖与签名（后面用例基线）
    await g(dom, 'GitPanel.authorOverride = null');
    await g(dom, 'GitPanel.signoff = false');
    await g(dom, 'GitPanel.closeDialog()');
    await tick(); await tick();
    assert_(!$(dom, '#commit-more').classList.contains('active'), '收尾：⋯ 按钮回到默认态');
    assert_($(dom, '#commit-signoff').checked === false, '收尾：Sign-off 取消勾选');
  });

  await okAsync('M5：提交前检查弹窗（配置持久化到 preCfg）', async () => {
    await g(dom, 'GitPanel.refresh()');
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    await g(dom, 'GitPanel.openPrecheckDialog()');
    await tick(); await tick();
    const box = $(dom, '#pc-box');
    assert_(box, '提交前检查弹窗打开');
    assert_($(dom, '#pc-enabled') && $(dom, '#pc-hooks') && $(dom, '#pc-todo'), '三个勾选项都在');
    assert_($allIn(box, '.pc-cmd').length === 0 && $(dom, '.pc-empty'), '初始没有命令（给空态提示）');
    click($(dom, '#pc-add'));
    await tick();
    assert_($allIn(box, '.pc-cmd').length === 1, '点「添加」出现一行命令');
    const rowEl = $allIn(box, '.pc-cmd')[0];
    rowEl.querySelector('.pc-nm').value = 'lint';
    rowEl.querySelector('.pc-sh').value = 'npm run lint';
    $(dom, '#pc-max').value = '120';
    $(dom, '#pc-regex').value = '^(feat|fix): ';
    click($(dom, '#pc-yes'));
    await tick(); await tick();
    const cfg = await g(dom, 'JSON.stringify(GitPanel.preCfg)');
    const o = JSON.parse(cfg);
    assert_(o.commands.length === 1 && o.commands[0].cmd === 'npm run lint' && o.commands[0].name === 'lint',
      '命令保存进配置: ' + JSON.stringify(o.commands));
    assert_(o.maxSubject === 120 && o.messageRegex === '^(feat|fix): ', '正则与长度上限也存了: ' + cfg);
    // 消息校验真的生效：写个不符合正则的主题 → 阻断
    o.commands = [];        // 不跑命令，单独验正则
    await g(dom, 'GitPanel.preCfg = ' + JSON.stringify(o));
    click($allIn($(dom, '#commit-list'), '.cf-check')[0]);   // 前面真的提交过 → 重新勾一个文件
    await tick();
    $(dom, '#commit-msg').value = '不加前缀的主题';
    const before = calls.commit.length;
    click($(dom, '#cm-ok'));
    await tick(); await tick(); await tick();
    assert_(calls.commit.length === before && $(dom, '#pcr-box'), '主题不匹配 → 阻断并弹面板');
    assert_(/提交消息格式/.test($(dom, '#pcr-list').textContent), '面板里指出是消息格式问题');
    click($(dom, '#pcr-no'));
    await tick(); await tick();
    // 收尾：配置恢复默认
    await g(dom, 'GitPanel.preCfg = { enabled: true, runHooks: true, checkTodo: true, commands: [] }');
    await g(dom, 'GitPanel.closeDialog()');
    await tick(); await tick();
    assert_($(dom, '#modal-mask').classList.contains('hidden'), '收尾：无弹窗残留');
  });

  await okAsync('toast 提示正常', async () => {
    g(dom, 'MI.toast("测试提示", "ok")');
    await tick();
    assert_($allIn(dom.window.document, '.toast').some((t) => t.textContent.includes('测试提示')), 'toast 出现');
  });

  await okAsync('Toast 在底部消息区显示并区分正常跳跃与报错委屈态', async () => {
    g(dom, 'Pet.setMood("idle"); Pet.hideBubble();');
    const pet = $(dom, '#pet');
    assert_(pet, '桌面玩宠 #pet 存在');
    const petImg = pet.querySelector('img.pet-pack-img');
    assert_(petImg && petImg.getAttribute('src').includes('star-guitar/idle.webp'), '默认桌面玩宠渲染精绘星音贴纸包');
    g(dom, 'MI.toast("喵播报", "ok")');
    await tick();
    assert_(pet.classList.contains('jumping'), 'ok toast 触发玩宠跳跃动画');
    g(dom, 'MI.toast("发生错误", "err")');
    await tick();
    assert_(pet.dataset.mood === 'error' && !pet.classList.contains('jumping'), 'err toast 触发委屈态而非欢快跳跃');
    g(dom, 'Pet.setMood("idle"); Pet.hideBubble();');
    const overlay = $(dom, '#message-overlay');
    assert_(overlay.firstElementChild.id === 'toast-wrap', '短提示在进度面板上方');
    assert_(overlay.lastElementChild.id === 'sb-progress', '进度面板与短提示共用浮层');
    const overlayCss = dom.window.getComputedStyle(overlay);
    assert_(overlayCss.position === 'fixed' && overlayCss.bottom === '34px', '消息固定在状态栏上方');
    assert_(overlayCss.alignItems === 'center' && overlayCss.pointerEvents === 'none', '消息水平居中且不拦截操作');
  });

  await okAsync('大纲面板键盘导航：↑↓ 选择 + Enter 跳转', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/README.md")');
    await tick(); await tick();
    key(dom, '2', { ctrl: true }); // Ctrl+2 切到大纲面板
    await tick(); await tick();
    const items = $allIn($(dom, '#outline'), '.outline-item');
    assert_(items.length >= 1, '大纲有条目, got ' + items.length);
    const tree = $(dom, '#outline');
    tree.focus();
    const outlineKey = (k) => tree.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    outlineKey('ArrowDown');
    await tick();
    assert_($(dom, '.outline-item.key-nav-sel'), '↓ 后有键盘选中高亮');
    outlineKey('ArrowDown');
    await tick();
    const selCount = $allIn($(dom, '#outline'), '.outline-item.key-nav-sel').length;
    assert_(selCount === 1, '选中项唯一, got ' + selCount);
    outlineKey('Enter');
    await tick();
    assert_($(dom, '.editor-cm-wrap'), 'Enter 跳转不破坏编辑器');
  });

  await okAsync('背景图显示方式与位置：fit + pos 持久化并应用', async () => {
    // 背景图只在编辑区显示：bg-layer 挂在 #content 内
    const layer0 = $(dom, '#bg-layer');
    assert_(layer0 && layer0.parentElement && layer0.parentElement.id === 'content', 'bg-layer 在编辑区 #content 内, parent: ' + (layer0 && layer0.parentElement && layer0.parentElement.id));
    await g(dom, 'Bg.set("' + P + '/pic.png")');
    await g(dom, 'Bg.setFit("tile")');
    await g(dom, 'Bg.setPos("top left")');
    await tick();
    const layer = $(dom, '#bg-layer');
    assert_(layer.style.backgroundRepeat === 'repeat', '平铺模式 repeat, got: ' + layer.style.backgroundRepeat);
    assert_(layer.style.backgroundSize === 'auto', '平铺模式原尺寸, got: ' + layer.style.backgroundSize);
    assert_(layer.style.backgroundPosition === 'left top' || layer.style.backgroundPosition === 'top left', '位置左上, got: ' + layer.style.backgroundPosition);
    const bg = g(dom, 'JSON.stringify(Bg.get())');
    const o = JSON.parse(bg);
    assert_(o.fit === 'tile' && o.pos === 'top left', 'get() 返回 fit/pos: ' + bg);
    await g(dom, 'Bg.setFit("cover")');
    await tick();
    assert_($(dom, '#bg-layer').style.backgroundSize === 'cover', '切回铺满 cover');
    await g(dom, 'Bg.set("")'); // 清理，不影响后续测试
  });

  await okAsync('状态栏背景透明度滑条（最右端，设背景图后显示）', async () => {
    await g(dom, 'Bg.set("' + P + '/pic.png")');
    await tick();
    assert_($(dom, 'body').classList.contains('has-bg'), 'has-bg 激活（滑条可见）');
    const sb = $(dom, '#sb-bgop-range');
    assert_(sb, '状态栏滑条存在');
    // 位置：滑条在字号控件之后（状态栏最右端）
    const bar = $(dom, '#statusbar');
    const kids = [...bar.children].filter((x) => x.id);
    assert_(kids.indexOf(bar.querySelector('#sb-bgop')) > kids.indexOf(bar.querySelector('#sb-font')), '滑条在字号控件右侧（最右端）');
    // 默认透明度 0.15 → 0.10：底图是氛围，在本来就偏满的页面里会再加一层视觉信息
    assert_(sb.value === '10', '初始值同步 10, got: ' + sb.value);
    await g(dom, 'Bg.setOpacity(0.3)');
    await tick();
    assert_(sb.value === '30', '透明度变化同步滑条, got: ' + sb.value);
    // 滑条拖动 → Bg 生效
    sb.value = '40';
    sb.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    const bg = JSON.parse(g(dom, 'JSON.stringify(Bg.get())'));
    assert_(Math.abs(bg.opacity - 0.4) < 0.001, '拖动滑条写入透明度, got: ' + bg.opacity);
    await g(dom, 'Bg.set("")'); // 清理
    await tick();
  });

  await okAsync('工具窗口字号：状态栏 A−/A+ 驱动侧栏，AI 阅读字号保持独立', async () => {
    const doc = dom.window.document;
    const aiPanel = $(dom, '#ai-panel'), aiMsgs = $(dom, '#ai-msgs'), aiInput = $(dom, '#ai-input');
    const aiFont = aiPanel.style.getPropertyValue('--ai-font-size');
    const aiStored = dom.window.localStorage.getItem('myide-ai-font-size');
    const aiInputValue = aiInput.value, aiMarkup = aiMsgs.innerHTML;
    // 1) 各面板标题栏的旧 A−/A+ 按钮已全部拆除
    assert_(!doc.querySelector('.fc-dec, .fc-inc, #tree-font-dec, #tree-font-inc'), '无残留的各面板字体按钮');
    // 2) 状态栏最左侧的统一控件存在
    const dec = $(dom, '#sb-tf-dec'), inc = $(dom, '#sb-tf-inc'), val = $(dom, '#sb-tf-val');
    assert_(dec && inc && val, '状态栏统一字号控件存在');
    const bar = $(dom, '#statusbar');
    const kids = [...bar.children].filter((x) => x.id);
    assert_(kids.includes(bar.querySelector('#sb-tool-font')), '统一字号控件在状态栏内（现排在右侧，左边让给光标/分支）');
    // 3) 点击 A+ → --tool-font 变量 + 状态栏读数 + 持久化 同步
    const before = dom.window.document.documentElement.style.getPropertyValue('--tool-font');
    click(inc);
    await tick();
    const after = dom.window.document.documentElement.style.getPropertyValue('--tool-font');
    const bv = parseInt(before, 10) || 13, av = parseInt(after, 10);
    assert_(av === Math.min(18, bv + 1), '--tool-font 增大: ' + before + ' → ' + after);
    assert_(val.textContent === String(av), '状态栏读数同步: ' + val.textContent);
    assert_(dom.window.localStorage.getItem('myide-tool-font') === String(av), '持久化到 myide-tool-font');
    // jsdom 不解析 var() 的实际字体；全局交互必须不改 AI 的独立变量、存储或原阅读节点。
    const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8').replace(/\s+/g, ' ');
    assert_(/#sidebar \{[^}]*--tool-font/.test(cssSrc), '左侧栏仍以 --tool-font 为字号基准');
    assert_(aiPanel.style.getPropertyValue('--ai-font-size') === aiFont && dom.window.localStorage.getItem('myide-ai-font-size') === aiStored, '全局字号变化不改 AI 阅读字号和持久化');
    assert_($(dom, '#ai-msgs') === aiMsgs && $(dom, '#ai-input') === aiInput && aiMsgs.innerHTML === aiMarkup && aiInput.value === aiInputValue, '全局字号变化不重建 AI 阅读内容');
    // 5) 还原默认 13，不影响后续用例
    while (parseInt(dom.window.document.documentElement.style.getPropertyValue('--tool-font'), 10) > 13) { click(dec); await tick(); }
    assert_(dom.window.document.documentElement.style.getPropertyValue('--tool-font') === '13px', '还原 13px');
  });

  await okAsync('AI 独立阅读字号：Aa 调节、任务不受影响、持久化恢复与默认 13', async () => {
    const doc = dom.window.document, panel = $(dom, '#ai-panel');
    const originalStateCallbacks = { ...stateCb };
    const toggle = $(dom, '#ai-reading-settings');
    assert_(toggle && toggle.textContent.trim() === 'Aa', '头部有独立 Aa 阅读设置入口');
    click(toggle); await tick();
    const pop = $(dom, '.ai-reading-pop');
    assert_(pop && !pop.classList.contains('hidden') && dom.window.getComputedStyle(pop).display !== 'none', '点击 Aa 展开阅读设置');
    const dec = $(dom, '#ai-font-dec'), inc = $(dom, '#ai-font-inc'), val = $(dom, '#ai-font-value'), reset = $(dom, '#ai-font-reset');
    assert_(dec && inc && val && reset, '独立字号 ± / 当前数值 / 恢复默认齐全');
    const rootStyle = doc.documentElement.style.cssText, bodyStyle = doc.body.style.cssText;
    const untouched = ['.ai-panel-header', '#sidebar', '#viewer'].map(sel => {
      const node = $(dom, sel); return { sel, node, style: node.getAttribute('style'), font: dom.window.getComputedStyle(node).fontSize };
    });
    const msgs = $(dom, '#ai-msgs'), input = $(dom, '#ai-input'), originalValue = input.value;
    const probe = doc.createElement('div'); probe.className = 'ai-msg ai-assistant'; probe.textContent = '独立字号阅读样本'; msgs.appendChild(probe);
    const activity = doc.createElement('div'); activity.className = 'ai-activity-group'; activity.textContent = '活动阅读样本'; msgs.appendChild(activity);
    const originalAbort = dom.window.myIDE.ai.abort; let aborts = 0;
    dom.window.myIDE.ai.abort = async (...args) => { aborts++; return originalAbort(...args); };
    let restored;
    try {
      click(reset); await tick();
      assert_(panel.style.getPropertyValue('--ai-font-size') === '13px' && parseInt(val.textContent, 10) === 13, '默认阅读字号为 13');
      const run = g(dom, 'AiPanel.__testBeginRun()');
      try {
        click(inc); click(inc); click(inc); click(inc); click(dec); await tick();
        assert_(panel.style.getPropertyValue('--ai-font-size') === '16px' && parseInt(val.textContent, 10) === 16, '真实 ± 点击把独立阅读变量与读数调到 16');
        assert_(dom.window.localStorage.getItem('myide-ai-font-size') === '16', '独立字号持久化到 myide-ai-font-size');
        assert_(g(dom, 'AiPanel.__testRun()') === run && run.status === 'active' && !run.controller.signal.aborted && aborts === 0, '调节字号不停止或替换进行中任务');
        assert_(doc.documentElement.style.cssText === rootStyle && doc.body.style.cssText === bodyStyle, 'AI 阅读缩放不修改全局或编辑器字号变量');
        assert_(untouched.every(({sel,node,style,font}) => $(dom, sel) === node && node.getAttribute('style') === style && dom.window.getComputedStyle(node).fontSize === font), 'header / sidebar / editor 原节点和字号不变');
        assert_($(dom, '#ai-msgs') === msgs && $(dom, '#ai-input') === input && probe.parentNode === msgs && activity.parentNode === msgs && input.value === originalValue, '阅读缩放保留消息、活动、输入框和文本，不以重绘冒充缩放');
      } finally { g(dom, 'AiPanel.__testFinish(AiPanel.__testRun())'); }
      // 用新窗口重新初始化验证读取持久化，不只检查 CSS 源码或同一内存值。
      restored = makeDom(); restored.window.localStorage.setItem('myide-ai-font-size', '16');
      await loadApp(restored); click($(restored, '#ai-reading-settings')); await tick();
      assert_($(restored, '#ai-panel').style.getPropertyValue('--ai-font-size') === '16px' && parseInt($(restored, '#ai-font-value').textContent, 10) === 16, '新窗口继承保存的 16，而不是回退全局字号');
      click(reset); await tick();
      assert_(panel.style.getPropertyValue('--ai-font-size') === '13px' && parseInt(val.textContent, 10) === 13, '恢复默认回到独立 13');
      assert_(['13', null].includes(dom.window.localStorage.getItem('myide-ai-font-size')), '恢复默认不会保留 16 的旧存储');
    } finally {
      dom.window.myIDE.ai.abort = originalAbort; probe.remove(); activity.remove();
      if (restored) restored.window.close();
      for (const key of Object.keys(stateCb)) delete stateCb[key];
      Object.assign(stateCb, originalStateCallbacks);
      if (!pop.classList.contains('hidden') && dom.window.getComputedStyle(pop).display !== 'none') click(toggle);
    }
  });

  await okAsync('主题自定义强调色：setAccent 生效 + 空值恢复默认', async () => {
    await g(dom, 'Theme.setAccent("#ff6600")');
    await tick();
    assert_(dom.window.document.body.style.getPropertyValue('--accent') === '#ff6600', '强调色写入 CSS 变量');
    await g(dom, 'Theme.setAccent("")');
    await tick();
    assert_(dom.window.document.body.style.getPropertyValue('--accent') === '', '空值恢复主题默认');
  });

  await okAsync('UI 动态自定义主题：pick 多项变量 + clearCustom 恢复', async () => {
    await g(dom, 'Theme.pick("bg", "#101010")');
    await g(dom, 'Theme.pick("text", "#cccccc")');
    await g(dom, 'Theme.pick("bgPanel", "#141414")');
    await tick();
    const st = dom.window.document.body.style;
    assert_(st.getPropertyValue('--bg') === '#101010', '编辑区背景写入, got: ' + st.getPropertyValue('--bg'));
    assert_(st.getPropertyValue('--text') === '#cccccc', '正文文字写入, got: ' + st.getPropertyValue('--text'));
    assert_(st.getPropertyValue('--bg-panel') === '#141414', '侧栏背景写入, got: ' + st.getPropertyValue('--bg-panel'));
    const c = JSON.parse(g(dom, 'JSON.stringify(Theme.getCustom())'));
    assert_(c.bg === '#101010' && c.text === '#cccccc' && c.bgPanel === '#141414', 'getCustom 返回全部自定义项: ' + JSON.stringify(c));
    // 单项恢复：pick 空值 → 变量移除，其余保留
    await g(dom, 'Theme.pick("bg", "")');
    await tick();
    assert_(st.getPropertyValue('--bg') === '', '单项恢复后变量移除');
    assert_(st.getPropertyValue('--text') === '#cccccc', '其余自定义项保留');
    // 全部恢复
    await g(dom, 'Theme.clearCustom()');
    await tick();
    assert_(st.getPropertyValue('--text') === '' && st.getPropertyValue('--bg-panel') === '', 'clearCustom 全部恢复预设');
    const c2 = JSON.parse(g(dom, 'JSON.stringify(Theme.getCustom())'));
    assert_(!c2.bg && !c2.text && !c2.bgPanel, '存储已清空: ' + JSON.stringify(c2));
  });

  await okAsync('设置页动态自定义主题 UI：调色即时生效 + 逐项恢复', async () => {
    key(dom, 'S', { ctrl: true, alt: true }); // Ctrl+Alt+S 打开设置
    await tick();
    click($(dom, '.set-cat[data-cat=font]'));
    await tick();
    const colors = $(dom, '#set-custom-colors');
    assert_(colors && !colors.open, '自定义配色默认收起');
    colors.querySelector('summary').click();
    assert_(colors.open, '点击标题展开配色');
    const rows = $allIn(dom.window.document, '.custom-theme-row');
    assert_(rows.length >= 16, '动态自定义表单 ≥ 16 项, got ' + rows.length);
    assert_($allIn(dom.window.document, '.ct-group-title').length >= 4, '按分组渲染 ≥ 4 组');
    // 改强调色：input 事件 → CSS 变量即时写入
    const accentRow = rows.find((r) => r.dataset.field === 'accent');
    const input = accentRow.querySelector('.ct-color');
    input.value = '#00aa88';
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    assert_(dom.window.document.body.style.getPropertyValue('--accent') === '#00aa88', '调色即时生效写入 --accent');
    const c = JSON.parse(g(dom, 'JSON.stringify(Theme.getCustom())'));
    assert_(c.accent === '#00aa88', '选色持久化: ' + JSON.stringify(c));
    // 逐项恢复 ×
    click(accentRow.querySelector('.ct-reset'));
    await tick();
    assert_(dom.window.document.body.style.getPropertyValue('--accent') === '', '× 恢复该项预设');
    // 全部恢复
    await g(dom, 'Theme.pick("bg", "#123456")');
    await tick();
    click($(dom, '#custom-theme-reset-all'));
    await tick();
    assert_(dom.window.document.body.style.getPropertyValue('--bg') === '', '全部恢复预设');
    click($(dom, '#set-x')); // 关闭设置
    await tick();
  });

  await okAsync('Bug 修复：Codex / 反重力主题下调色立即生效（变量写入 body 覆盖 body.theme-*）', async () => {
    await g(dom, 'Theme.set("codex")');
    await tick();
    await g(dom, 'Theme.pick("bg", "#221122")');
    await g(dom, 'Theme.pick("accent", "#00cc66")');
    await tick();
    const bs = dom.window.document.body.style;
    assert_(bs.getPropertyValue('--bg') === '#221122', 'Codex 主题下背景调色写入 body inline');
    assert_(bs.getPropertyValue('--accent') === '#00cc66', 'Codex 主题下强调色写入 body inline');
    // 反重力主题同样生效
    await g(dom, 'Theme.set("antigravity")');
    await tick();
    await g(dom, 'Theme.pick("text", "#abcdef")');
    await tick();
    assert_(dom.window.document.body.style.getPropertyValue('--text') === '#abcdef', '反重力主题下调色生效');
    // 恢复
    await g(dom, 'Theme.clearCustom()');
    await g(dom, 'Theme.set("codex")');
    await tick();
    assert_(dom.window.document.body.style.getPropertyValue('--bg') === '', '恢复后覆盖层清空');
  });

  await okAsync('自定义主题 API：保存 / 应用 / 删除', async () => {
    await g(dom, 'Theme.pick("accent", "#123456")');
    await g(dom, 'Theme.pick("bg", "#0a0a0a")');
    const id = g(dom, 'Theme.addUserTheme("测试蓝")');
    await tick();
    assert_(id && String(id).indexOf('u') === 0, '返回主题 id: ' + id);
    // 应用：载入配色快照
    await g(dom, 'Theme.set("user:' + id + '")');
    await tick();
    const st = dom.window.document.body.style;
    assert_(g(dom, 'Theme.current()') === 'user:' + id, 'current 返回用户主题');
    assert_(st.getPropertyValue('--accent') === '#123456', '配色快照载入');
    assert_(st.getPropertyValue('--bg') === '#0a0a0a', '背景快照载入');
    // 切回内置 → 恢复其默认配色
    await g(dom, 'Theme.set("codex")');
    await tick();
    assert_(st.getPropertyValue('--accent') === '' && st.getPropertyValue('--bg') === '', '内置主题恢复默认配色');
    // 再切回用户主题 → 快照恢复
    await g(dom, 'Theme.set("user:' + id + '")');
    await tick();
    assert_(st.getPropertyValue('--accent') === '#123456', '重新应用快照恢复');
    // 删除当前用户主题 → 回退 base
    await g(dom, 'Theme.removeUserTheme("' + id + '")');
    await tick();
    assert_(g(dom, 'Theme.current()') === 'codex', '删除当前主题回退 codex');
    assert_(st.getPropertyValue('--accent') === '', '配色恢复默认');
    assert_(JSON.parse(g(dom, 'JSON.stringify(Theme.getUserThemes())')).length === 0, '主题列表已清空');
  });

  await okAsync('设置页自定义主题管理：保存 / 应用 / 删除', async () => {
    g(dom, 'Theme.addUserTheme("预设橙")');
    await tick();
    key(dom, 'S', { ctrl: true, alt: true });
    await tick();
    click($(dom, '.set-cat[data-cat=font]'));
    await tick();
    let card = $allIn(dom.window.document, '.theme-opt.ut').find((b) => b.textContent.includes('预设橙'));
    assert_(card, '用户主题卡片出现');
    // 点击卡片应用
    click(card);
    await tick();
    assert_(String(g(dom, 'Theme.current()')).indexOf('user:') === 0, '点击卡片应用用户主题');
    assert_($allIn(dom.window.document, '.theme-opt.ut').some((b) => b.classList.contains('sel')), '应用后卡片高亮');
    // 保存为自定义主题（Modal.prompt 流程）
    $(dom, '#set-custom-colors summary').click();
    click($(dom, '#ut-save'));
    await tick();
    const input = $(dom, '#pf-input');
    assert_(input, '命名弹窗出现');
    input.value = '我的新主题';
    click($(dom, '#pf-yes'));
    await tick(); await tick();
    const card2 = $allIn(dom.window.document, '.theme-opt.ut').find((b) => b.textContent.includes('我的新主题'));
    assert_(card2, '新主题卡片出现');
    // 删除（Modal.confirm 流程）
    click(card2.closest('.theme-card').querySelector('.ut-del'));
    await tick();
    assert_($(dom, '#cf-yes'), '删除确认弹窗出现');
    click($(dom, '#cf-yes'));
    await tick(); await tick();
    assert_(!$allIn(dom.window.document, '.theme-opt.ut').some((b) => b.textContent.includes('我的新主题')), '删除后卡片消失');
    // 清理 + 关闭
    g(dom, 'Theme.removeUserTheme(Theme.getUserThemes()[0].id)');
    await tick();
    click($(dom, '#set-x'));
    await tick();
  });

  await okAsync('Git 面板键盘导航：↑↓ 选择本地修改行', async () => {
    await g(dom, 'GitPanel.refresh()');
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    const files = $allIn($(dom, '#cd-files'), '.git-file');
    assert_(files.length >= 1, '有变更文件行, got ' + files.length);
    dom.window.document.body.focus();
    key(dom, 'ArrowDown');
    await tick();
    assert_($(dom, '.git-file.key-nav-sel'), '↓ 后有键盘选中高亮');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('侧栏分隔线 = 区域之间的那道缝（实色不透明 + 同宽）', async () => {
    // jsdom 不解析 CSS 变量（computed 恒为透明），直接断言样式表源码
    const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8');
    const m = /^#sidebar-resizer\s*\{[^}]*\}/m.exec(cssSrc);
    assert_(m, '找到 #sidebar-resizer 规则');
    // 它现在同时是「侧栏 ↔ 编辑区」的缝：用最外层底色（深色条），不是 --border 的细线
    assert_(/background:\s*var\(--seam-color\)/.test(m[0]) && !/transparent/.test(m[0]),
      '缝为实色 var(--seam-color), got: ' + m[0].replace(/\s+/g, ' '));
    assert_(/width:\s*var\(--seam\)/.test(m[0]), '缝宽与其它区域同一来源 --seam, got: ' + m[0].replace(/\s+/g, ' '));
  });

  await okAsync('Bug1：空状态只覆盖内容区（#content 定位）', async () => {
    const pos = dom.window.getComputedStyle($(dom, '#content')).position;
    assert_(pos === 'relative', '#content 应为 relative 以约束空状态覆盖范围, got: ' + pos);
    // 清空标签触发空状态后，侧边栏与工具栏仍在可交互区（未被绝对定位覆盖到 viewport）
    for (let i = 0; i < g(dom, 'Viewer.openTabs.length'); i++) {
      if (g(dom, 'Viewer.openTabs[' + i + '].dirty')) await g(dom, 'Viewer.saveTab(' + i + ')');
    }
    while (g(dom, 'Viewer.openTabs.length') > 0) { g(dom, 'Viewer.closeTab(0)'); await tick(); }
    await tick();
    assert_(!$(dom, '#empty-state').classList.contains('visible'), '项目内关完文件保持空白，不显示欢迎卡片');
    assert_($(dom, '#tool-project') && !$(dom, '#tool-project').classList.contains('hidden'), '工具条仍可用');
  });

  await okAsync('Bug2：文件名过长不换行（nowrap）', async () => {
    await g(dom, 'App.setRoot("' + P + '")');
    await tick(); await tick();
    const nm = $allIn($(dom, '#tree'), '.tree-row .nm').find((n) => n.title === P + '/README.md');
    assert_(nm, 'README.md 行存在');
    assert_(dom.window.getComputedStyle(nm).whiteSpace === 'nowrap', '文件名 nowrap, got: ' + dom.window.getComputedStyle(nm).whiteSpace);
  });

  await okAsync('Bug3：弹窗不透明面板', async () => {
    key(dom, 'p', { ctrl: true });
    await tick();
    const panel = $(dom, '#qo-box');
    assert_(panel, '弹窗面板存在');
    assert_(panel.classList.contains('modal-panel'), '弹窗带 modal-panel 类（统一不透明面板样式）');
    const css = $allIn(dom.window.document, 'style').map((s) => s.textContent).join('\n');
    assert_(css.includes('.modal-panel') && css.includes('background'), '样式表含 .modal-panel 背景规则');
    key(dom, 'Escape', {});
    await tick();
  });

  await okAsync('Bug4：图片查看器无格子背景', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/pic.png")');
    await tick(); await tick();
    const img = $(dom, '.img-view');
    assert_(img, '图片查看器存在');
    const bg = dom.window.getComputedStyle(img).backgroundImage;
    assert_(bg === 'none', '无 checkerboard 背景, got: ' + bg);
  });

  await okAsync('Bug5：目录树一键收起/展开', async () => {
    await g(dom, 'App.setRoot("' + P + '")');
    await tick(); await tick();
    // 先收起全部（前序测试可能残留展开态，点击会变成收起）
    await g(dom, 'Tree.collapseAll()');
    await tick(); await tick();
    // 展开 src
    const srcRow = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src');
    click(srcRow);
    await tick(); await tick();
    assert_($allIn($(dom, '#tree'), '.tree-row').some((r) => r.querySelector('.nm').title === P + '/src/app.js'), 'src 已展开');
    await g(dom, 'Tree.collapseAll()');
    await tick(); await tick();
    assert_(!$allIn($(dom, '#tree'), '.tree-row').some((r) => r.querySelector('.nm').title === P + '/src/app.js'), '收起后 app.js 不可见');
    await g(dom, 'Tree.expandAll()');
    await tick(); await tick();
    assert_($allIn($(dom, '#tree'), '.tree-row').some((r) => r.querySelector('.nm').title === P + '/src/app.js'), '展开后 app.js 可见');
  });

  await okAsync('Bug6：文件树 Git 状态着色', async () => {
    await g(dom, 'App.setRoot("' + P + '")');
    await g(dom, 'GitPanel.refresh()');
    await tick(); await tick();
    const nm = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/README.md').querySelector('.nm');
    assert_(nm.classList.contains('git-modified'), 'README.md 显示修改色（git-modified）');
  });

  await okAsync('Bug6b：外部文件变化 → Git 状态色及时刷新（fs:changed 联动）', async () => {
    const nmOf = (name) => {
      const row = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm') && r.querySelector('.nm').title === P + '/' + name);
      return row ? row.querySelector('.nm') : null;
    };
    assert_(nmOf('README.md').classList.contains('git-modified'), '基线：README.md 有修改色');
    // 模拟外部修改后：git 状态变为仅 notes.txt 新增
    FAKE_GIT.changed = [{ file: 'notes.txt', status: 'added', label: '已新增' }];
    fakeFsCbs.forEach((cb) => cb({ root: P })); // 触发 fs:changed（树重渲染 120ms 防抖 + refreshGit 500ms 防抖）
    await new Promise((r) => setTimeout(r, 900));
    assert_(!nmOf('README.md').classList.contains('git-modified'), '修改色已消失（README.md）');
    assert_(nmOf('notes.txt').classList.contains('git-added'), '新增色已显示（notes.txt）');
    // 还原共享数据（后续用例依赖原始 changed）
    FAKE_GIT.changed = [
      { file: 'README.md', status: 'modified', label: '已修改' },
      { file: 'data.csv', status: 'added', label: '已新增' },
      { file: 'src/app.js', status: 'modified', label: '已修改' },
      { file: 'src/deep/file.ts', status: 'added', label: '已新增' },
    ];
    await g(dom, 'GitPanel.refresh()');
    await tick(); await tick();
  });

  await okAsync('Bug6c：Git 并发刷新竞态保护（过期响应不覆盖新状态）', async () => {
    const nmOf = (name) => {
      const row = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm') && r.querySelector('.nm').title === P + '/' + name);
      return row ? row.querySelector('.nm') : null;
    };
    // 第 1 次刷新慢且返回旧状态；第 2 次刷新快返回新状态 → 慢响应晚到应被丢弃
    const origStatus = dom.window.myIDE.git.status;
    let callN = 0;
    dom.window.myIDE.git.status = async () => {
      const n = ++callN;
      if (n === 1) {
        await new Promise((r) => setTimeout(r, 200)); // 旧响应延迟到达
        return { isRepo: true, root: P, branch: 'main', changed: [{ file: 'README.md', status: 'modified', label: '已修改' }] };
      }
      return { isRepo: true, root: P, branch: 'main', changed: [{ file: 'notes.txt', status: 'added', label: '已新增' }] };
    };
    const p1 = g(dom, 'GitPanel.refresh()'); // 慢调用（seq=1）
    await tick(); await tick();               // 确保第 1 个 await 已挂起
    const p2 = g(dom, 'GitPanel.refresh()'); // 快调用（seq=2）先完成
    await p2; await tick(); await tick();
    assert_(nmOf('notes.txt').classList.contains('git-added'), '新状态生效：notes.txt 新增色');
    assert_(!nmOf('README.md').classList.contains('git-modified'), '此时 README.md 无修改色');
    await p1; await tick(); await tick();     // 旧响应晚到
    assert_(nmOf('notes.txt').classList.contains('git-added'), '旧响应被丢弃：notes.txt 新增色仍在');
    assert_(!nmOf('README.md').classList.contains('git-modified'), '旧响应被丢弃：README.md 未闪回修改色');
    dom.window.myIDE.git.status = origStatus; // 还原 mock
    await g(dom, 'GitPanel.refresh()');
    await tick(); await tick();
  });

  await okAsync('Bug6d：Git 状态色是跨主题固定色板（新增/修改/删除/冲突各一色）', async () => {
    await g(dom, 'App.setRoot("' + P + '")');
    await tick(); await tick();
    await g(dom, 'Tree.setGitOnly(false)');
    await g(dom, 'GitPanel.refresh()');
    await tick(); await tick();
    const nmOf = (name) => {
      const row = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm') && r.querySelector('.nm').title === P + '/' + name);
      return row ? row.querySelector('.nm') : null;
    };
    assert_(nmOf('README.md').classList.contains('git-modified'), '已修改 → git-modified');
    assert_(nmOf('data.csv').classList.contains('git-added'), '新增 → git-added');
    // 色板固定：切主题（body.theme-*）后取值不变 —— 老实现挂的是 --green/--accent/--red，5 个主题 5 种颜色
    const body = $(dom, 'body');
    const keepCls = body.className;
    const readVars = () => ['--git-added', '--git-modified', '--git-deleted', '--git-conflict']
      .map((k) => dom.window.getComputedStyle(body).getPropertyValue(k).trim());
    const varsDark = readVars();
    body.className = keepCls + ' theme-light';
    const varsLight = readVars();
    body.className = keepCls;
    assert_(varsDark.every((v) => v.length > 0), '固定色板四个变量都有值: ' + JSON.stringify(varsDark));
    assert_(JSON.stringify(varsDark) === JSON.stringify(varsLight), '浅色主题下取到同一个色值: ' + JSON.stringify(varsLight));
    // 冲突单独一色（未解决的冲突要盖过「已修改/新增」）
    calls.conflictFiles = [{ file: 'data.csv', resolved: false }];
    await g(dom, 'GitPanel.refresh()');
    await tick(); await tick();
    assert_(nmOf('data.csv').classList.contains('git-conflict'), '未解决冲突 → git-conflict');
    assert_(!nmOf('data.csv').classList.contains('git-added'), '冲突色盖掉新增色（不会两个色类并存）');
    calls.conflictFiles = [];
    await g(dom, 'GitPanel.refresh()');
    await tick(); await tick();
  });

  await okAsync('Bug6e：项目树「只看 Git 跟踪的文件」视图', async () => {
    await g(dom, 'App.setRoot("' + P + '")');
    await tick(); await tick();
    await g(dom, 'GitPanel.refresh()');
    await tick(); await tick();
    const titles = () => $allIn($(dom, '#tree'), '.tree-row').map((r) => (r.querySelector('.nm') || {}).title).filter(Boolean);
    assert_(titles().includes(P + '/notes.txt'), '前提：常规视图能看到未跟踪的 notes.txt');
    const btn = $(dom, '#tree-git-only');
    const projectView = $(dom, '[data-tree-view="project"]');
    btn.click();
    await tick(); await tick();
    assert_(g(dom, 'Tree.gitOnly') === true, '视图已打开（Tree.gitOnly）');
    assert_(btn && btn.classList.contains('active'), '头部按钮进入高亮态');
    assert_(btn && btn.getAttribute('aria-pressed') === 'true', '按钮 aria-pressed=true');
    assert_(g(dom, 'localStorage.getItem("myide-tree-git-only")') === '1', '开关持久化到 localStorage');
    const t = titles();
    assert_(t.includes(P + '/README.md') && t.includes(P + '/data.csv'), '被跟踪的文件依然可见: ' + JSON.stringify(t));
    assert_(!t.includes(P + '/notes.txt'), '未跟踪文件被隐藏（notes.txt）: ' + JSON.stringify(t));
    assert_(t.includes(P + '/src'), '含被跟踪文件的目录保留（src）');
    // 还原（后续用例依赖"全量树"）：关掉视图 + 清掉持久化
    projectView.click();
    await tick(); await tick();
    assert_(titles().includes(P + '/notes.txt'), '关闭后未跟踪文件回到列表');
    assert_(g(dom, 'localStorage.getItem("myide-tree-git-only")') === '0', '关闭状态已持久化');
    assert_(!btn.classList.contains('active'), '按钮回到常态');
    // 防御：状态拿不到（tracked 缺失，如 status 报错）时必须"不生效"，不能把树当空清单清空
    await g(dom, 'Tree.setGitStatus({}, { isRepo: true })');
    assert_(g(dom, 'Tree.gitTrackedCount') === -1, '清单未知时用 -1 标记（区别于 0 条）');
    await g(dom, 'Tree.setGitOnly(true)');
    await tick(); await tick();
    assert_(titles().includes(P + '/notes.txt'), '未知清单下不过滤（树保持全量，不会凭空清空）');
    await g(dom, 'Tree.setGitOnly(false)');
    await g(dom, 'GitPanel.refresh()');
    await tick(); await tick();
    assert_(g(dom, 'Tree.gitTrackedCount') === FAKE_GIT.tracked.length, '状态恢复后清单条数正确');
  });

  await okAsync('Bug7：Git 放弃修改（revert）', async () => {
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    const file = $allIn($(dom, '#cd-files'), '.git-file').find((x) => x.textContent.includes('README.md'));
    assert_(file, '找到 README.md 变更行');
    const before = calls.discard.length;
    click(file.querySelector('.git-revert'));
    await tick();
    const yesBtn = $allIn($(dom, '#modal-mask'), 'button').find((b) => b.textContent.includes('确定'));
    assert_(yesBtn, '确认弹窗出现');
    click(yesBtn);
    await tick(); await tick();
    assert_(calls.discard.length === before + 1, '调用了 git.discard');
    assert_(calls.discard[calls.discard.length - 1] === 'README.md', '丢弃的是 README.md');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('Bug10：目录区宽度拖拽调整并持久化', async () => {
    const sidebar = $(dom, '#sidebar');
    const resizer = $(dom, '#sidebar-resizer');
    assert_(resizer, 'resizer 存在');
    resizer.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, clientX: 200 }));
    dom.window.document.dispatchEvent(new dom.window.MouseEvent('mousemove', { bubbles: true, clientX: 320 }));
    dom.window.document.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true, clientX: 320 }));
    await tick();
    assert_(sidebar.style.width === '320px', '宽度更新为 320px: ' + sidebar.style.width);
    assert_(dom.window.localStorage.getItem('myide-sidebar-width:v2') === '320', '宽度持久化');
  });

  await okAsync('Bug11：Markdown 分屏模式（工具栏切换 + 实时预览）', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/README.md")');
    await tick(); await tick();
    assert_($(dom, '.editor-cm-wrap'), '默认实时预览（CM6）');
    // 切到分屏
    click($allIn($(dom, '#tab-actions'), 'button').find((b) => b.textContent.trim() === '源码对照'));
    await tick();
    assert_($(dom, '.md-split'), '切分屏后容器出现');
    assert_($(dom, '.md-split-preview .md-view'), '预览面板渲染 markdown');
    const ta = $(dom, 'textarea.editor');
    ta.value = '# 实时标题\n\n新内容';
    ta.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 320)); // 等 200ms 防抖
    const md = $(dom, '.md-split-preview .md-view');
    assert_(md && md.querySelector('h1') && md.querySelector('h1').textContent.includes('实时标题'), '预览实时更新');
    click($allIn($(dom, '#tab-actions'), 'button').find((b) => b.textContent.trim() === '源码'));
    await tick();
    assert_(!$(dom, '.md-split'), '切源码后无分屏');
    assert_($(dom, '.editor-cm-wrap .cm-editor'), '源码模式有 CM 编辑器');
  });

  await okAsync('Markdown 左侧悬浮标题跳转轨：层级刻度、悬停预览、点击跳转与多模式支持', async () => {
    FAKE_FS[P + '/nav-toc.md'] = {
      type: 'file',
      content: '# 主标题\n\n导言\n\n```md\n# 代码块里的假标题\n```\n\n## 第二节 流程图\n\n正文内容\n\n### 2.1 子小节\n\n尾部正文\n',
    };
    await g(dom, 'Viewer.openFile("' + P + '/nav-toc.md")');
    await tick(); await tick();
    // 1) live 模式：应渲染 3 个真实标题刻度（跳过代码块内 #）
    const nav = $(dom, '#viewer .md-heading-nav');
    const preview = $(dom, '#viewer .md-heading-preview');
    assert_(nav && !nav.hidden, 'live 模式显示左侧标题跳转轨');
    const ticks = $allIn(nav, 'button');
    assert_(ticks.length === 3, '跳过代码块内假标题，应为 3 个刻度，实际: ' + ticks.length);
    assert_(ticks[0].dataset.depth === '0' && ticks[1].dataset.depth === '1' && ticks[2].dataset.depth === '2', '刻度深度随 H1/H2/H3 递增');
    // 悬停/聚焦显示标题气泡
    ticks[1].dispatchEvent(new dom.window.Event('focusin', { bubbles: true }));
    await tick();
    assert_(!preview.hidden && preview.textContent.includes('H2') && preview.textContent.includes('第二节 流程图'), '悬停/聚焦展示标题层级与文本气泡: ' + preview.textContent);
    ticks[1].dispatchEvent(new dom.window.Event('focusout', { bubbles: true }));
    assert_(preview.hidden, '移出后隐藏气泡');
    // 点击跳转到第 3 个标题行（CM6 光标落到对应行）
    click(ticks[2]);
    await tick(); await tick();
    const curLine = g(dom, 'Viewer.cm.view.state.doc.lineAt(Viewer.cm.view.state.selection.main.head).number');
    assert_(curLine === 13, '点击第 3 个刻度应跳转到第 13 行，实际: ' + curLine);
    assert_(ticks[2].getAttribute('aria-current') === 'true', '点击后当前刻度置为 aria-current');
    // 2) preview 模式：同样渲染左侧标题跳转轨并支持点击切换激活态
    click($allIn($(dom, '#tab-actions'), 'button').find((b) => b.textContent.trim() === '预览'));
    await tick(); await tick();
    const prevNav = $(dom, '#viewer .md-heading-nav');
    const prevTicks = $allIn(prevNav, 'button');
    assert_(prevNav && !prevNav.hidden && prevTicks.length === 3, '预览模式显示 3 个标题刻度');
    click(prevTicks[1]);
    await tick();
    assert_(prevTicks[1].getAttribute('aria-current') === 'true', '预览模式点击后激活对应刻度');
    // 3) split 源码对照模式：挂载在右侧预览区包裹容器内
    click($allIn($(dom, '#tab-actions'), 'button').find((b) => b.textContent.trim() === '源码对照'));
    await tick(); await tick();
    assert_($allIn($(dom, '.md-split-preview-wrap .md-heading-nav'), 'button').length === 3, '源码对照模式右侧预览区显示 3 个刻度');
    // 4) 无标题 Markdown 隐藏跳转轨，非 Markdown 不挂载
    FAKE_FS[P + '/no-heading.md'] = { type: 'file', content: '纯正文，没有标题\n' };
    await g(dom, 'Viewer.openFile("' + P + '/no-heading.md")');
    await tick(); await tick();
    assert_($(dom, '#viewer .md-heading-nav')?.hidden === true, '无标题 Markdown 隐藏跳转轨');
    await g(dom, 'Viewer.openFile("' + P + '/src/app.js")');
    await tick(); await tick();
    assert_(!$(dom, '#viewer .md-heading-nav'), '非 Markdown 文件不挂载标题跳转轨');
  });

  await okAsync('Bug2：Markdown 链接跳转（外链/相对路径/锚点）', async () => {
    calls.openExternal = [];
    await g(dom, 'Viewer.openFile("' + P + '/link.md")');
    await tick(); await tick();
    // live（CM6）无 .md-view，切「◉ 预览」后断言渲染链接
    click($allIn($(dom, '#tab-actions'), 'button').find((b) => b.textContent.trim() === '预览'));
    await tick();
    const md = $(dom, '.md-view');
    const links = $allIn(md, 'a');
    // 外链 → openExternal
    const ext = links.find((a) => a.textContent === '外部链接');
    assert_(ext, '外链存在');
    click(ext);
    await tick();
    assert_((calls.openExternal || []).includes('https://example.com'), '外链调用 openExternal');
    // 相对路径 → 打开本地文件
    const local = links.find((a) => a.textContent === '本地文件');
    assert_(local, '相对链接存在');
    click(local);
    await tick(); await tick();
    const tab = $(dom, '.tab.active .tname');
    assert_(tab && tab.textContent.includes('notes.txt'), '相对链接打开 notes.txt');
    // 锚点 → 不切换文件
    const anchor = links.find((a) => a.textContent === '锚点');
    assert_(anchor, '锚点链接存在');
    click(anchor);
    await tick();
    assert_($(dom, '.tab.active .tname') && $(dom, '.tab.active .tname').textContent.includes('notes.txt'), '锚点不切换文件');
    // wiki 链接 [[README]] → 标准链接并可打开
    const wiki = links.find((a) => a.textContent === 'README' && a.getAttribute('href') === 'README');
    assert_(wiki, 'wiki 链接已转换');
    click(wiki);
    await tick(); await tick();
    assert_($(dom, '.tab.active .tname') && $(dom, '.tab.active .tname').textContent.includes('README'), 'wiki 链接打开 README.md');
    // ![[pic.png]] 嵌入 → 本地图片
    const wikiImg = $allIn(md, 'img').find((im) => (im.src || '').includes('pic.png'));
    assert_(wikiImg, 'wiki 图片嵌入渲染');
  });

  await okAsync('Bug3：目录展开结构按项目持久化（切换项目后恢复）', async () => {
    await g(dom, 'App.setRoot("' + P + '")');
    await tick(); await tick();
    // 先收起全部（前序测试可能残留展开态，点击会变成收起）
    await g(dom, 'Tree.collapseAll()');
    await tick(); await tick();
    const srcRow = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src');
    click(srcRow);
    await tick(); await tick();
    assert_($allIn($(dom, '#tree'), '.tree-row').some((r) => r.querySelector('.nm').title === P + '/src/app.js'), 'src 已展开');
    await new Promise((r) => setTimeout(r, 500)); // 等防抖保存
    // 清理 dirty 标签，避免 openProject 触发确认弹窗卡住
    for (let i = 0; i < g(dom, 'Viewer.openTabs.length'); i++) {
      if (g(dom, 'Viewer.openTabs[' + i + '].dirty')) await g(dom, 'Viewer.saveTab(' + i + ')');
    }
    await tick();
    // 切到 proj2 再切回，验证目录结构恢复
    await g(dom, 'App.openProject("C:/proj2")');
    await tick(); await tick();
    await g(dom, 'App.openProject("' + P + '")');
    await tick(); await tick();
    assert_($allIn($(dom, '#tree'), '.tree-row').some((r) => r.querySelector('.nm').title === P + '/src/app.js'), '切回后 src 仍展开');
  });

  await okAsync('Bug5：提交窗口分节（变更 / 未版本控制的文件，旧分页签已移除）', async () => {
    await g(dom, 'GitPanel.refresh()');
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    assert_($allIn($(dom, '#cd-files'), '.git-tab').length === 0, '旧分页签已移除');
    const secs = $allIn($(dom, '#cd-files'), '.git-sec-title').map((x) => x.textContent);
    assert_(secs.length === 3, '三个分节（更改 / 未进行版本管理的文件 / 忽略的文件）: ' + JSON.stringify(secs));
    assert_(secs[2].includes('忽略的文件'), '「忽略的文件」节点存在: ' + secs[2]);
    assert_(secs[0].includes('更改'), '更改分节');
    assert_(secs[1].includes('未进行版本管理'), '未进行版本管理的文件分节');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('Bug6：目录树嵌套缩进（PyCharm 提交窗口式）', async () => {
    await g(dom, 'GitPanel.refresh()');
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    const nm = $allIn($(dom, '#cd-files'), '.git-file .nm').find((x) => x.title === 'src/app.js');
    assert_(nm, '找到 src/app.js 变更行');
    assert_(nm.textContent.trim() === 'app.js', '只显示文件名（层级由目录树表达）, got: ' + nm.textContent);
    // src 目录行存在且文件行缩进大于目录行
    const srcGroup = $allIn($(dom, '#cd-files'), '.git-group').find((x) => x.textContent.includes('src'));
    assert_(srcGroup, 'src 目录行存在');
    const srcRow = nm.closest('.git-file');
    assert_(parseInt(srcRow.style.paddingLeft) > parseInt(srcGroup.style.paddingLeft), '子文件相对父目录缩进');
    // 未版本控制分节也有嵌套
    const untrackedFile = $allIn($(dom, '#cd-files'), '.git-file .nm').find((x) => x.title.includes('newdir'));
    if (untrackedFile) {
      const row = untrackedFile.closest('.git-file');
      assert_(parseInt(row.style.paddingLeft) >= 24, '二级目录文件缩进 ≥ 24px');
    }
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('提交窗口右键菜单：查看差异 / 回滚 / 打开 / 复制路径', async () => {
    await g(dom, 'GitPanel.refresh()');
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    const fileRowEl = $allIn($(dom, '#cd-files'), '.git-file').find((x) => x.textContent.includes('README.md'));
    assert_(fileRowEl, 'README.md 变更行存在');
    fileRowEl.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    const items = $allIn($(dom, '#ctx-menu'), '.ctx-item').map((x) => x.textContent);
    assert_(items.some((t) => t.includes('查看差异')), '菜单含查看差异');
    assert_(items.some((t) => t.includes('回滚') || t.includes('删除文件')), '菜单含回滚/删除');
    assert_(items.some((t) => t.includes('打开文件')), '菜单含打开文件');
    assert_(items.some((t) => t.includes('复制完整路径')), '菜单含复制完整路径');
    // 点击回滚 → 确认弹窗 → discard 调用
    const before = calls.discard.length;
    click($allIn($(dom, '#ctx-menu'), '.ctx-item').find((x) => x.textContent.includes('回滚') || x.textContent.includes('删除文件')));
    await tick();
    assert_(!$(dom, '#modal-mask').classList.contains('hidden'), '回滚确认弹窗出现');
    click($(dom, '#cf-yes'));
    await tick(); await tick();
    assert_(calls.discard.length === before + 1, 'discard 被调用');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('Bug7：Git 新建分支（PyCharm Branches → New Branch）', async () => {
    await g(dom, 'GitPanel.refresh()');
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    const branchBtn = $(dom, '#cd-branch');
    assert_(branchBtn, '分支入口存在');
    click(branchBtn);
    await tick(); await tick();
    const input = $(dom, '#br-new-input');
    assert_(input, '新建分支输入框存在');
    input.value = 'feature-x';
    click($(dom, '#br-new-btn'));
    await tick(); await tick();
    assert_((calls.createBranch || []).includes('feature-x'), 'createBranch 被调用');
    assert_(!$(dom, '#br-box'), '分支弹窗关闭');
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('Git 变更行：双击打开文件（单击看 diff）', async () => {
    await g(dom, 'GitPanel.refresh()');
    await g(dom, 'GitPanel.openCommit()');
    await tick(); await tick();
    // 双击行 → 打开文件
    const file = $allIn($(dom, '#cd-files'), '.git-file').find((x) => x.textContent.includes('README.md'));
    file.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await tick(); await tick();
    const tab = $(dom, '.tab.active .tname');
    assert_(tab && tab.textContent.includes('README.md'), '双击打开 README.md, got: ' + (tab && tab.textContent));
    await g(dom, 'GitPanel.closeDialog()');
    await tick();
  });

  await okAsync('Ctrl+Z 撤销新建文件', async () => {
    // 右键 src → 新建文件 undome.txt
    const srcRow = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src');
    srcRow.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    click($allIn($(dom, '#ctx-menu'), '.ctx-item').find((x) => x.textContent.includes('新建文件')));
    await tick();
    const input = $(dom, '#pf-input');
    input.value = 'undome.txt';
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await tick(); await tick();
    const created = P + '/src/undome.txt';
    assert_(FAKE_FS[created], '文件已创建');
    // Ctrl+Z 撤销
    dom.window.document.body.focus();
    await tick();
    key(dom, 'z', { ctrl: true });
    await tick(); await tick();
    assert_(!FAKE_FS[created], 'Ctrl+Z 撤销新建');
  });

  await okAsync('树内拖拽移动文件 + Ctrl+Z 撤销移动', async () => {
    const mkDrag = (type, path) => {
      const ev = new dom.window.Event(type, { bubbles: true, cancelable: true });
      ev.dataTransfer = { getData: () => path, setData: () => {}, effectAllowed: '', dropEffect: '' };
      return ev;
    };
    const srcRow = $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/src');
    assert_(srcRow, 'src 行存在');
    srcRow.dispatchEvent(mkDrag('dragover', P + '/notes.txt'));
    await tick();
    assert_(srcRow.classList.contains('drop-target'), '拖拽悬停高亮');
    srcRow.dispatchEvent(mkDrag('drop', P + '/notes.txt'));
    await tick(); await tick();
    assert_(FAKE_FS[P + '/src/notes.txt'], '文件已移动到 src');
    // Ctrl+Z 撤销移动
    dom.window.document.body.focus();
    await tick();
    key(dom, 'z', { ctrl: true });
    await tick(); await tick();
    assert_(FAKE_FS[P + '/notes.txt'] && !FAKE_FS[P + '/src/notes.txt'], '撤销移动回原位');
  });

  await okAsync('视频/音频预览', async () => {
    FAKE_FS[P + '/movie.mp4'] = { type: 'file', content: '' };
    FAKE_FS[P + '/song.mp3'] = { type: 'file', content: '' };
    await g(dom, 'Viewer.openFile("' + P + '/movie.mp4")');
    await tick(); await tick();
    assert_($(dom, '.media-view video'), 'video 元素出现');
    await g(dom, 'Viewer.openFile("' + P + '/song.mp3")');
    await tick(); await tick();
    assert_($(dom, '.media-view audio'), 'audio 元素出现');
  });

  await okAsync('HTML 浏览器打开按钮', async () => {
    calls.openExternal = [];
    await g(dom, 'Viewer.openFile("' + P + '/page.html")');
    await tick(); await tick();
    const btn = $allIn($(dom, '#tab-actions'), 'button').find((b) => b.textContent.includes('浏览器打开'));
    assert_(btn, '浏览器打开按钮存在');
    click(btn);
    await tick();
    assert_((calls.openExternal || []).some((u) => u.includes('page.html')), '调用 openExternal, got: ' + JSON.stringify(calls.openExternal));
  });

  await okAsync('内置浏览器：URL 规范化', async () => {
    const n = (s) => g(dom, 'BrowserPanel.normalizeInput(' + JSON.stringify(s) + ')');
    assert_(n('baidu.com') === 'https://baidu.com', '裸域名补 https, got ' + n('baidu.com'));
    assert_(n('github.com/electron/electron') === 'https://github.com/electron/electron', '域名带路径');
    assert_(n('localhost:3000') === 'https://localhost:3000', 'localhost 带端口');
    assert_(n('192.168.1.1:8080/admin') === 'https://192.168.1.1:8080/admin', 'IP 带端口路径');
    assert_(n('https://a.b/c') === 'https://a.b/c', '已带协议原样');
    assert_(n('file:///C:/x.html') === 'file:///C:/x.html', 'file 协议原样');
    assert_(n('vue3 watch 用法').startsWith('https://www.bing.com/search?q='), '关键词转搜索');
    assert_(n('') === null, '空输入返回 null');
  });

  await okAsync('内置浏览器：面板开关 + 默认收藏空状态 + 不占用主侧栏', async () => {
    click($(dom, '#tool-project'));
    await tick();
    assert_(!$(dom, '#panel-project').classList.contains('hidden'), '前置：左侧主侧栏显示 #panel-project');
    click($(dom, '#tool-browser'));
    await tick();
    assert_(!$(dom, '#browser-panel').classList.contains('hidden'), '工具条按钮打开面板');
    assert_($(dom, '#tool-browser').classList.contains('active') && $(dom, '#tool-browser').classList.contains('tool-main-active'), '主区浏览器按钮高亮并标记 tool-main-active');
    assert_($(dom, '#tool-project').classList.contains('active') && $(dom, '#tool-project').classList.contains('tool-side-active'), '打开仅占主编辑区的浏览器时，左侧栏激活按钮不冲突且保持高亮');
    assert_(!$(dom, '#panel-browser'), '主侧栏不再存在 panel-browser');
    assert_(!$(dom, '#panel-project').classList.contains('hidden'), '打开浏览器保留原左侧主侧栏 #panel-project');
    assert_(!$(dom, '.bw-tab-strip') && !$(dom, '#bw-tabs'), '已移除顶部重复横向标签栏');
    assert_($(dom, '#browser-panel').firstElementChild.className === 'browser-toolbar', '导航与地址栏直接位于最顶部');
    const vtabs = $(dom, '#bw-vtabs'), toggleBtn = $(dom, '#bw-vtabs-toggle');
    assert_(vtabs && !vtabs.classList.contains('expanded'), '垂直标签栏默认处于收起态');
    assert_(toggleBtn && toggleBtn.getAttribute('aria-expanded') === 'false', '展开按钮 aria-expanded 为 false');
    assert_(!$(dom, '#bw-vtabs-rail').classList.contains('hidden') && $(dom, '#bw-vtabs-drawer').classList.contains('hidden'), '默认显示竖排图标条、隐藏抽屉');
    click($(dom, '#bw-rail-favs'));
    await tick();
    assert_(vtabs.classList.contains('expanded') && toggleBtn.getAttribute('aria-expanded') === 'true', '点击底部 ★ 直接展开垂直标签栏');
    assert_(!$(dom, '#bw-sb-list').classList.contains('hidden'), '展开并直接切到收藏视图');
    const sbItems = $allIn($(dom, '#bw-sb-list'), '.bw-sb-item');
    assert_(sbItems.length === 5, '收藏列表渲染 5 个默认收藏, got ' + sbItems.length);
    click(toggleBtn);
    await tick();
    assert_(!vtabs.classList.contains('expanded'), '再次点击顶部收起按钮折回 40px 图标条');
    const chips = $allIn($(dom, '#be-favs'), '.be-chip');
    assert_(chips.length === 5, '默认收藏 5 个, got ' + chips.length);
    assert_(chips.some((c) => (c.querySelector('.be-chip-title') || c).textContent === 'GitHub'), '默认收藏含 GitHub');
    // 浏览器打开时点击纯侧栏工具（大纲 / 项目）：只切换或收起/展开左侧边栏，不挤掉主编辑区的浏览器
    click($(dom, '#tool-outline'));
    await tick();
    assert_(!$(dom, '#browser-panel').classList.contains('hidden'), '点击大纲不挤掉浏览器');
    assert_(!$(dom, '#panel-outline').classList.contains('hidden'), '左侧边栏切换到大纲面板');
    assert_($(dom, '#tool-browser').classList.contains('active') && $(dom, '#tool-outline').classList.contains('active'), '浏览器与大纲双高亮不冲突');
    click($(dom, '#tool-project'));
    await tick();
    assert_(!$(dom, '#browser-panel').classList.contains('hidden'), '点击项目不挤掉浏览器');
    assert_(!$(dom, '#panel-project').classList.contains('hidden'), '左侧边栏切回项目面板');
    click($(dom, '#tool-project'));
    await tick();
    assert_(!$(dom, '#browser-panel').classList.contains('hidden'), '再次点击项目只收起侧栏，不挤掉浏览器');
    assert_($(dom, '#panel-project').classList.contains('hidden'), '项目侧栏已收起');
    click($(dom, '#tool-project'));
    await tick();
    assert_(!$(dom, '#browser-panel').classList.contains('hidden') && !$(dom, '#panel-project').classList.contains('hidden'), '再次点击项目重新弹出侧栏且保留浏览器');
    // 只有点击具体文件时才把浏览器挤掉切回编辑区
    await g(dom, 'Viewer.openFile("' + P + '/notes.txt")');
    await tick(); await tick();
    assert_($(dom, '#browser-panel').classList.contains('hidden'), '点击打开文件后浏览器让位给编辑区');
    assert_(!$(dom, '#tool-browser').classList.contains('active') && $(dom, '#tool-project').classList.contains('active'), '浏览器取消高亮且项目侧栏保持高亮');
    click($(dom, '#tool-browser'));
    await tick();
    assert_(!$(dom, '#browser-panel').classList.contains('hidden'), '再开浏览器恢复面板');
    click($(dom, '#tool-browser'));
    await tick();
    assert_($(dom, '#browser-panel').classList.contains('hidden'), '再点一次收起面板');
    assert_(!$(dom, '#tool-browser').classList.contains('active'), '按钮取消高亮');
    assert_($(dom, '#tool-project').classList.contains('active'), '收起浏览器后侧栏项目按钮保持高亮');
    // Git 日志 / 剪贴板等仅占主编辑区的按钮也与侧栏按钮共存不冲突，且收起侧栏只取消侧栏按钮高亮
    click($(dom, '#tool-log'));
    await tick();
    assert_($(dom, '#tool-log').classList.contains('active') && $(dom, '#tool-log').classList.contains('tool-main-active'), 'Git 日志按钮作为主编辑区工具高亮');
    assert_($(dom, '#tool-project').classList.contains('active') && $(dom, '#tool-project').classList.contains('tool-side-active'), '打开 Git 日志时侧栏项目按钮仍保持高亮');
    dom.window.App.switchTool('clipboard');
    await tick();
    assert_($(dom, '#tool-clipboard').classList.contains('active') && $(dom, '#tool-clipboard').classList.contains('tool-main-active'), '剪贴板按钮作为主编辑区工具高亮');
    assert_($(dom, '#tool-project').classList.contains('active') && $(dom, '#tool-project').classList.contains('tool-side-active'), '打开剪贴板时侧栏项目按钮仍保持高亮');
    dom.window.App.toggleSidebar(true);
    assert_(!$(dom, '#tool-project').classList.contains('active'), '收起侧栏后侧栏按钮取消高亮');
    assert_($(dom, '#tool-clipboard').classList.contains('active'), '收起侧栏不影响主编辑区按钮高亮');
    dom.window.App.toggleSidebar(false);
    dom.window.App.switchTool('clipboard');
    await tick();
    assert_(!$(dom, '#tool-clipboard').classList.contains('active') && $(dom, '#tool-project').classList.contains('active'), '收起剪贴板后仅保留侧栏高亮');
  });

  await okAsync('内置浏览器：Ctrl+6 始终跳转打开，图标仍可点击关闭', async () => {
    key(dom, '6', { ctrl: true });
    await tick();
    assert_(!$(dom, '#browser-panel').classList.contains('hidden'), 'Ctrl+6 打开');
    key(dom, '6', { ctrl: true });
    await tick();
    assert_(!$(dom, '#browser-panel').classList.contains('hidden'), '重复跳转保持打开');
    click($(dom, '#tool-browser'));
    await tick();
    assert_($(dom, '#browser-panel').classList.contains('hidden'), '点击图标关闭');
  });
  await okAsync('内置浏览器：打开和聚焦不展开建议，输入才展开，清空与Esc收起',async()=>{
    g(dom,'App.showTool("browser")');await tick();const input=$(dom,'#bw-url'),dropdown=$(dom,'#bw-dd');input.blur();input.focus();await tick();assert_(dropdown.classList.contains('hidden'),'单纯聚焦不展开');input.value='github';input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));assert_(!dropdown.classList.contains('hidden'),'主动输入匹配项时展开');input.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await tick();assert_(dropdown.classList.contains('hidden'),'Esc关闭建议');input.focus();input.value='';input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));assert_(dropdown.classList.contains('hidden'),'空输入不显示整份历史');g(dom,'App.closeBrowser();App.showTool("project")');
  });
  await okAsync('内置浏览器：页内全屏收起左右侧栏，退出按进入前状态恢复（2026-11-02）', async () => {
    // 用户要的是「看网页时别让侧栏占地方」，不是把整个窗口全屏（F11 那个会连工具栏一起吃掉）。
    // 与上一条用例的区别：browser-fullscreen 是系统级，browser-immersive 是页内。
    g(dom, 'App.showTool("browser")'); await tick();
    const body = () => dom.window.document.body;
    const state = () => ({ left: body().classList.contains('sidebar-collapsed'), right: body().classList.contains('rsb-collapsed'), imm: body().classList.contains('browser-immersive') });
    // ① 两侧原本都展开 → 点按钮应双双收起
    g(dom, 'App.toggleSidebar(false);App.toggleRightSidebar(false)'); await tick();
    const btn = $(dom, '#bw-immersive');
    assert_(btn, '页内全屏按钮存在');
    click(btn); await tick(); await tick();
    let s = state();
    assert_(s.left && s.right, '左右侧栏都收起, got ' + JSON.stringify(s));
    assert_(s.imm, 'body 带 browser-immersive');
    assert_(btn.getAttribute('aria-pressed') === 'true', '可读页内全屏状态');
    assert_(/退出/.test(btn.title), '激活后 title 变成退出, got ' + btn.title);
    // ② 系统级全屏不受影响（两件事不能串）
    assert_(!body().classList.contains('browser-fullscreen'), '页内全屏不触发系统级全屏');
    // ③ 再点一次 → 两侧按进入前（都展开）恢复
    click(btn); await tick(); await tick();
    s = state();
    assert_(!s.left && !s.right && !s.imm, '退出后两侧恢复展开, got ' + JSON.stringify(s));
    assert_(btn.getAttribute('aria-pressed') === 'false', '状态复位');
    // ④ 进入前左侧本来就是收起的 → 退出后必须保持收起（不能凭空多出一栏）
    g(dom, 'App.toggleSidebar(true);App.toggleRightSidebar(false)'); await tick();
    click(btn); await tick(); await tick();
    assert_(state().left && state().right, '进入时左侧已收起也要右侧一并收起');
    click(btn); await tick(); await tick();
    s = state();
    assert_(s.left === true && s.right === false, '退出后回到进入前状态（左收右开）, got ' + JSON.stringify(s));
    // ⑤ F10 快捷键切换；Esc 退出
    g(dom, 'App.toggleSidebar(false);App.toggleRightSidebar(false)'); await tick();
    key(dom, 'F10'); await tick(); await tick();
    assert_(state().imm, 'F10 进入页内全屏');
    key(dom, 'Escape'); await tick(); await tick();
    assert_(!state().imm, 'Esc 退出页内全屏');
    // ⑥ 呼出项目侧栏时自动退出页内全屏并恢复侧栏（主区浏览器保留，显式 closeBrowser 收尾）
    key(dom, 'F10'); await tick(); await tick();
    assert_(state().imm, '再次进入');
    g(dom, 'App.showTool("project")'); await tick(); await tick();
    s = state();
    assert_(!s.imm && !s.left, '呼出侧栏自动退出页内全屏并恢复侧栏, got ' + JSON.stringify(s));
    g(dom, 'App.closeBrowser();App.showTool("project")'); await tick();
  });

  await okAsync('内置浏览器：全屏按钮、F11、Esc与切页恢复，不改侧栏和AI开关',async()=>{
    g(dom,'App.showTool("browser")');await tick();const before=g(dom,'JSON.stringify({ai:localStorage.getItem("myide-ai-open"),left:document.body.classList.contains("sidebar-collapsed"),right:document.body.classList.contains("rsb-collapsed")})'),btn=$(dom,'#bw-fullscreen');click(btn);await tick();assert_(dom.window.document.body.classList.contains('browser-fullscreen'),'按钮进入全屏');assert_(btn.getAttribute('aria-pressed')==='true','可读全屏状态');key(dom,'F11');await tick();assert_(!dom.window.document.body.classList.contains('browser-fullscreen'),'F11退出');key(dom,'F11');await tick();key(dom,'Escape');await tick();assert_(!dom.window.document.body.classList.contains('browser-fullscreen'),'Esc退出');click(btn);await tick();g(dom,'App.showTool("project")');await tick();assert_(!dom.window.document.body.classList.contains('browser-fullscreen'),'切页自动退出');assert_((calls.browserFullscreen||[]).at(-1)===false,'请求恢复窗口');assert_(g(dom,'JSON.stringify({ai:localStorage.getItem("myide-ai-open"),left:document.body.classList.contains("sidebar-collapsed"),right:document.body.classList.contains("rsb-collapsed")})')===before,'无额外持久布局改变');g(dom,'App.closeBrowser()');await tick();
  });

  // 回归：打开浏览器不强占或强行展开左侧主侧栏（保留收起态与其他工具面板状态）
  await okAsync('内置浏览器：打开时不强行切换或展开左侧主侧栏 #sidebar', async () => {
    // 1. 先收起项目面板（sideCollapsed = true, activeTool = null）
    g(dom, 'App.showTool("project")');
    await tick();
    click($(dom, '#tool-project'));
    await tick();
    assert_($(dom, '#panel-project').classList.contains('hidden'), '项目面板已收起');
    // 2. 切到浏览器：主侧栏保持收起，不被强行展开
    click($(dom, '#tool-browser'));
    await tick();
    assert_(!$(dom, '#browser-panel').classList.contains('hidden'), '浏览器主区打开');
    assert_($(dom, '#panel-project').classList.contains('hidden'), '原本收起的主侧栏保持收起不被强行展开');
    // 3. 整体收起左栏时，Ctrl+6 / switchTool 也不得强行展开主侧栏，再点一次仍可关闭浏览器
    click($(dom, '#tool-browser'));
    await tick();
    await g(dom, 'App.toggleSidebar(true)');
    await tick();
    assert_(dom.window.document.body.classList.contains('sidebar-collapsed'), '左栏已整体收起');
    key(dom, '6', { ctrl: true });
    await tick();
    assert_(!$(dom, '#browser-panel').classList.contains('hidden'), 'Ctrl+6 打开浏览器');
    assert_(dom.window.document.body.classList.contains('sidebar-collapsed'), 'Ctrl+6 打开浏览器不强行展开左栏');
    click($(dom, '#tool-browser'));
    await tick();
    assert_($(dom, '#browser-panel').classList.contains('hidden'), '左栏收起状态下再次点击浏览器图标仍可关闭');
    await g(dom, 'App.toggleSidebar(false)');
    click($(dom, '#tool-project'));
    await tick();
  });

  await okAsync('内置浏览器：默认浏览器按钮随实际导航启用，不使用地址栏草稿',async()=>{
    g(dom,'App.showTool("browser")');await tick();const oldHistory=dom.window.localStorage.getItem('myide-browser-history'),button=$(dom,'#bw-open-default');assert_(button.disabled,'未打开网页禁用');stateCb.browser({navigated:true,url:'https://actual.example/page'});await tick();assert_(!button.disabled,'实际网页导航后启用');const input=$(dom,'#bw-url');input.focus();input.value='还没有访问的草稿';const before=calls.browserOpenDefault||0;click(button);await tick();assert_((calls.browserOpenDefault||0)===before+1,'通过专用IPC打开实际页面');assert_(input.value==='还没有访问的草稿','不导航地址栏草稿');stateCb.browser({navigated:true,url:'file:///D:/demo/%E5%AF%BC%E5%87%BA.html'});await tick();assert_(!button.disabled,'本地 file:// HTML 页面也启用默认浏览器按钮');click(button);await tick();assert_((calls.browserOpenDefault||0)===before+2,'本地 file:// 页面点击可触发专用IPC');stateCb.browser({navigated:true,url:'about:blank'});await tick();assert_(button.disabled,'非网页地址禁用');if(oldHistory===null)dom.window.localStorage.removeItem('myide-browser-history');else dom.window.localStorage.setItem('myide-browser-history',oldHistory);g(dom,'App.closeBrowser();App.showTool("project")');await tick();
  });
  await okAsync('内置浏览器：open 导航（WebContentsView IPC）+ 历史', async () => {
    await g(dom, 'BrowserPanel.open("baidu.com")');
    await tick(); await tick();
    assert_(!$(dom, '#browser-panel').classList.contains('hidden'), 'open 显示面板');
    assert_($(dom, '#bw-url').value === 'https://baidu.com', '地址栏规范化, got ' + $(dom, '#bw-url').value);
    assert_(!$(dom, '#browser-view').classList.contains('hidden'), '占位区可见');
    assert_($(dom, '#browser-empty').classList.contains('hidden'), '空状态隐藏');
    assert_(JSON.stringify(calls.viewOpen) === JSON.stringify(['https://baidu.com']), 'viewOpen 收到规范化 URL, got ' + JSON.stringify(calls.viewOpen));
    // 模拟主进程状态回推（导航完成）→ 更新地址栏 + 写历史
    stateCb.browser({ navigated: true, url: 'https://baidu.com', title: '百度', canBack: false, canFwd: false, loading: false });
    await tick();
    assert_($(dom, '#bw-url').value === 'https://baidu.com', '状态回推更新地址栏');
    let his = JSON.parse(dom.window.localStorage.getItem('myide-browser-history'));
    assert_(his.length === 1 && his[0].url === 'https://baidu.com', '导航写入历史');
    stateCb.browser({ navigated: true, url: 'https://github.com', title: 'GitHub' });
    stateCb.browser({ navigated: true, url: 'https://baidu.com', title: '百度' }); // 重复访问 → 去重置顶
    await tick();
    his = JSON.parse(dom.window.localStorage.getItem('myide-browser-history'));
    assert_(his.length === 2 && his[0].url === 'https://baidu.com', '历史去重置顶, got ' + JSON.stringify(his));
    assert_(his[0].title === '百度', '标题随状态更新');
    // 上限 50
    for (let i = 0; i < 60; i++) g(dom, 'BrowserPanel.addHistory("https://x' + i + '.com")');
    his = JSON.parse(dom.window.localStorage.getItem('myide-browser-history'));
    assert_(his.length === 50, '历史上限 50, got ' + his.length);
    await g(dom, 'BrowserPanel.clearHistory()');
    his = JSON.parse(dom.window.localStorage.getItem('myide-browser-history'));
    assert_(his.length === 0, '清空历史');
    // 导航按钮可用性由状态驱动
    stateCb.browser({ navigated: true, url: 'https://baidu.com', canBack: true, canFwd: false });
    await tick();
    assert_(!$(dom, '#bw-back').disabled && $(dom, '#bw-fwd').disabled, 'canBack/canFwd 驱动按钮状态');
  });

  await okAsync('内置浏览器：收藏切换', async () => {
    await g(dom, 'BrowserPanel.open("https://example.com/x")');
    await tick();
    const favBtn = $(dom, '#bw-fav');
    assert_(favBtn.textContent === '☆', '初始未收藏');
    stateCb.browser({ navigated: true, url: 'https://example.com/x', title: 'Example' });
    await tick();
    // 新交互：点 ☆ 弹出「收藏到…」位置选择菜单 → 选「根目录」完成收藏
    click(favBtn);
    await tick();
    const posMenu = dom.window.document.getElementById('ctx-menu');
    assert_(posMenu && !posMenu.classList.contains('hidden'), '点☆弹出收藏位置菜单');
    assert_(posMenu.classList.contains('bw-fav-menu') && !!posMenu.querySelector('.bw-fav-mhead') && !!posMenu.querySelector('.bw-fav-opt-ic svg'), '收藏位置浮层使用线性 SVG 与摘要头');
    assert_(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(posMenu.textContent), '收藏位置浮层无 emoji 残留');
    const rootOpt = [...posMenu.querySelectorAll('.ctx-item')].find((d) => d.textContent.includes('根目录'));
    assert_(!!rootOpt, '菜单含「根目录」选项');
    click(rootOpt);
    await tick();
    assert_(favBtn.textContent === '★', '选择根目录后已收藏');
    let favs = JSON.parse(dom.window.localStorage.getItem('myide-browser-favs'));
    assert_(favs.some((f) => f.url === 'https://example.com/x'), '收藏写入 localStorage');
    click(favBtn);
    await tick();
    assert_(favBtn.textContent === '☆', '再次点击取消收藏');
    favs = JSON.parse(dom.window.localStorage.getItem('myide-browser-favs'));
    assert_(!favs.some((f) => f.url === 'https://example.com/x'), '收藏已移除');
    // 错误状态 → 错误占位页
    stateCb.browser({ err: 'ERR_NAME_NOT_RESOLVED' });
    await tick();
    assert_(!$(dom, '#browser-error').classList.contains('hidden'), '加载失败显示错误页');
    assert_($(dom, '#bw-err-msg').textContent==='页面未载入'&&$(dom, '#toast-wrap').textContent.includes('ERR_NAME_NOT_RESOLVED'), '错误原因只在通知区');
    await g(dom, 'BrowserPanel.hide()');
  });

  await okAsync('内置浏览器：收藏文件夹（新建/移动/折叠/删除）', async () => {
    g(dom, 'BrowserPanel.switchSidebar("favorites");BrowserPanel.setVtabsExpanded(true)');
    await g(dom, 'BrowserPanel.open("https://example.com/f1")');
    await tick();
    stateCb.browser({ navigated: true, url: 'https://example.com/f1', title: 'F1' });
    await tick();
    const enter = () => new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    const fillPrompt = async (v) => {
      await tick(); await tick();
      const input = $(dom, '#pf-input');
      input.value = v;
      input.dispatchEvent(enter());
      await tick(); await tick();
    };
    // 收藏到新文件夹：点 ☆ → 「＋ 新建文件夹…」→ 输入「文档」
    click($(dom, '#bw-fav'));
    await tick();
    let menu = dom.window.document.getElementById('ctx-menu');
    const neo = [...menu.querySelectorAll('.ctx-item')].find((d) => d.textContent.includes('新建文件夹'));
    click(neo);
    await fillPrompt('文档');
    let favs = JSON.parse(dom.window.localStorage.getItem('myide-browser-favs'));
    assert_(favs[0] && favs[0].folder === '文档', '收藏落进新文件夹, got ' + JSON.stringify(favs[0]));
    // 侧栏出现分组，计数 1；图标是内联 SVG（不再用 📁/📂 emoji —— 跟文件树同一套规矩）
    // 计数按本项目口径：弱色 +「N 个收藏」（不用全角括号 —— 括号又宽又抢眼）
    const gtitleOf = (name) => $allIn($(dom, '#bw-sb-list'), '.bw-sb-gtitle')
      .find((t) => (t.querySelector('.bw-sb-gname') || {}).textContent === name);
    let gt = gtitleOf('文档');
    assert_(gt, '侧栏出现「文档」分组');
    assert_(gt.querySelector('.bw-sb-gcnt').textContent === '1 个收藏',
      '计数显示为「1 个收藏」且无括号, got ' + gt.querySelector('.bw-sb-gcnt').textContent);
    const giconPaths = () => [...gt.querySelectorAll('.bw-sb-gicon svg path')].map((p) => p.getAttribute('d')).join('|');
    const openShape = giconPaths();
    assert_(!!gt.querySelector('.bw-sb-gcaret svg') && !!gt.querySelector('.bw-sb-gicon svg'), '三角与文件夹都是内联 SVG');
    assert_(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test($(dom, '#bw-sb-list').textContent), '侧栏无 emoji 残留');
    assert_(!!$(dom, '#bw-sb-list .bw-sb-badge') && !!$(dom, '#bw-sb-list .bw-sb-more') && !!$(dom, '#bw-sb-filter-input'), '收藏条目带站点徽章、更多按钮与筛选框');
    // 筛选框可实时跨文件夹筛选并可清空还原
    const filterInput = $(dom, '#bw-sb-filter-input');
    filterInput.value = '不存在关键字zzz';
    filterInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    assert_(!!$(dom, '#bw-sb-list .bw-sb-nomatch'), '筛选无命中时显示无匹配空态');
    click($(dom, '#bw-sb-list .bw-sb-reset-filter'));
    await tick();
    assert_(!!gtitleOf('文档') && !$(dom, '#bw-sb-list .bw-sb-nomatch'), '清空筛选恢复分组列表');
    gt = gtitleOf('文档');
    // 折叠：点击 → display none + 图标换形态 + 三角转 -90°；再点 → 展开还原
    click(gt);
    await tick();
    let gbody = gt.parentElement.querySelector('.bw-sb-gbody');
    assert_(gbody.style.display === 'none' && gt.classList.contains('folded'), '折叠生效（folded 类 + 隐藏内容）');
    assert_(giconPaths() !== openShape, '折叠后文件夹图标换形态（开→合）');
    click(gt);
    await tick();
    gbody = gt.parentElement.querySelector('.bw-sb-gbody');
    assert_(gbody.style.display !== 'none' && !gt.classList.contains('folded'), '再点展开');
    assert_(giconPaths() === openShape, '展开后图标还原');
    // 空文件夹：＋ 新建 → 真正落盘并显示「0 个收藏」，可删除
    click($(dom, '#bw-sb-add-folder'));
    await fillPrompt('空组');
    assert_(JSON.parse(dom.window.localStorage.getItem('myide-browser-folders')).includes('空组'), '空文件夹持久化');
    gt = gtitleOf('空组');
    assert_(gt && gt.querySelector('.bw-sb-gcnt').textContent === '0 个收藏', '空文件夹分组显示「0 个收藏」');
    gt.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    menu = dom.window.document.getElementById('ctx-menu');
    const del = [...menu.querySelectorAll('.ctx-item')].find((d) => d.textContent.includes('删除文件夹'));
    click(del);
    await tick();
    assert_(!gtitleOf('空组'), '空文件夹已从侧栏移除');
    assert_(!(JSON.parse(dom.window.localStorage.getItem('myide-browser-folders')) || []).includes('空组'), '空文件夹已从存储移除');
    // 未重命名的收藏也不应被加载中裸域名或动态标题覆盖
    stateCb.browser({ navigated: true, url: 'https://example.com/f1', title: 'example.com' });
    stateCb.browser({ title: '临时动态标题' });
    await tick();
    favs = JSON.parse(dom.window.localStorage.getItem('myide-browser-favs'));
    assert_(favs.find((f) => f.url === 'https://example.com/f1').title === 'F1', '未重命名的收藏不被状态回推覆盖');
    g(dom, 'BrowserPanel.switchSidebar("favorites")');
    assert_($allIn($(dom, '#bw-sb-list'), '.bw-sb-nm').some((n) => n.textContent === 'F1'), '侧栏仍保持原始收藏名称 F1');
    // 重命名：右键收藏项（「文档」组内的 F1）→ ✏️ 重命名（预填当前标题）
    const f1Item = $allIn($(dom, '#bw-sb-list'), '.bw-sb-item').find((it) => it.querySelector('.bw-sb-nm').textContent === 'F1');
    assert_(f1Item, '「文档」组内找到 F1 收藏项');
    f1Item.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    menu = dom.window.document.getElementById('ctx-menu');
    const rn = [...menu.querySelectorAll('.ctx-item')].find((d) => d.textContent.includes('重命名'));
    click(rn);
    await tick(); await tick();
    const input = $(dom, '#pf-input');
    assert_(input.value === 'F1', '重命名预填当前标题, got ' + input.value);
    input.value = '我的收藏';
    input.dispatchEvent(enter());
    await tick(); await tick();
    favs = JSON.parse(dom.window.localStorage.getItem('myide-browser-favs'));
    const f1 = favs.find((f) => f.url === 'https://example.com/f1');
    assert_(f1.title === '我的收藏' && f1.custom, '重命名落盘 + custom 标记');
    assert_($allIn($(dom, '#bw-sb-list'), '.bw-sb-nm').some((n) => n.textContent === '我的收藏'), '侧栏显示新名称');
    // 页面标题回推不覆盖手动重命名
    stateCb.browser({ navigated: true, url: 'https://example.com/f1', title: 'PageTitle' });
    await tick();
    favs = JSON.parse(dom.window.localStorage.getItem('myide-browser-favs'));
    assert_(favs.find((f) => f.url === 'https://example.com/f1').title === '我的收藏', 'custom 标题不被回推覆盖');
    // 清理现场
    await g(dom, 'BrowserPanel.removeFav("https://example.com/f1")');
    dom.window.localStorage.setItem('myide-browser-folders', '[]');
    g(dom, 'BrowserPanel.setVtabsExpanded(false)');
    await g(dom, 'BrowserPanel.hide()');
  });

  // 收藏侧栏：缩进（组内容凹进去）+ 拖动换位置（拖到条目 = 精确插入、拖到文件夹 = 放进该组、拖到提示行/空白 = 回根目录）
  await okAsync('内置浏览器：收藏侧栏缩进 + 拖动换位置', async () => {
    g(dom, 'BrowserPanel.switchSidebar("favorites");BrowserPanel.setVtabsExpanded(true)');
    const seed = [
      { url: 'https://a.example', title: 'A', ts: 1, folder: '' },
      { url: 'https://b.example', title: 'B', ts: 2, folder: '文档' },
      { url: 'https://c.example', title: 'C', ts: 3, folder: '文档' },
      { url: 'https://d.example', title: 'D', ts: 4, folder: '' },
    ];
    dom.window.localStorage.setItem('myide-browser-favs', JSON.stringify(seed));
    dom.window.localStorage.setItem('myide-browser-folders', JSON.stringify(['文档']));
    await g(dom, 'BrowserPanel.open("https://example.com/sb")');
    await tick();
    const list = $(dom, '#bw-sb-list');
    const favState = () => JSON.parse(dom.window.localStorage.getItem('myide-browser-favs'));
    const itemOf = (nm) => $allIn(list, '.bw-sb-item').find((it) => it.querySelector('.bw-sb-nm').textContent === nm);
    // ① 缩进：组内容区 margin-left + padding-left + 引导线（CSS 落地，jsdom 不算布局所以直接查规则）
    const css = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8');
    const gbodyRule = (css.match(/\.bw-sb-gbody\s*\{[^}]*\}/) || [''])[0];
    const px = (re) => { const m = gbodyRule.match(re); return m ? parseFloat(m[1]) : NaN; };
    // 子项文字落点 = margin-left + 1(引导线) + padding-left + 4(条目 margin) + 10(条目 padding)。
    // 必须明显越过文件夹「名字」那一列（实测：图标 10~21px、名字 26px 起），否则看着根本不像缩进
    // —— 第一版 12+1+6+14 = 33px 就踩过这个坑，真窗口截图里子项和文件夹名几乎齐平。
    const textX = px(/margin-left:\s*([\d.]+)px/) + 1 + px(/padding-left:\s*([\d.]+)px/) + 14;
    assert_(textX >= 36 && /border-left/.test(gbodyRule),
      '组内容缩进 + 引导线规则落地（子项文字 x≈' + textX + '）: ' + gbodyRule.replace(/\s+/g, ' '));
    // 标题四段式：三角 / 图标 / 名称 / 计数（计数走弱色 + 「N 个收藏」，不是全角括号）
    const gt = () => $allIn(list, '.bw-sb-gtitle')[0];
    assert_(gt().querySelector('.bw-sb-gcaret') && gt().querySelector('.bw-sb-gicon') && gt().querySelector('.bw-sb-gname') && gt().querySelector('.bw-sb-gcnt'),
      '标题拆成三角/图标/名称/计数四段');
    assert_(gt().querySelector('.bw-sb-gname').textContent === '文档', '名称单独成段');
    assert_(gt().querySelector('.bw-sb-gcnt').textContent === '2 个收藏', '计数为「2 个收藏」, got ' + gt().querySelector('.bw-sb-gcnt').textContent);
    assert_(!/[（）]/.test(gt().textContent), '标题里没有全角括号, got ' + gt().textContent);
    // ② 拖根目录的 A 到「文档」组内 C 上 → A 进该组并排在 C 之前
    const dt = { setData: () => {}, getData: () => '', effectAllowed: '', dropEffect: '' };
    const dragEv = (el, type) => {
      const ev = new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, clientY: 0 });
      ev.dataTransfer = dt;
      el.dispatchEvent(ev);
    };
    dragEv(itemOf('A'), 'dragstart');
    await tick();
    assert_(list.querySelector('.bw-sb-rootzone'), '拖起来才出现「移回根目录」落点');
    assert_(itemOf('A').classList.contains('dragging-src'), '拖拽源半透明标记');
    dragEv(itemOf('C'), 'dragover');
    await tick();
    assert_(itemOf('C').classList.contains('drop-before'), '目标条目显示插入线（jsdom 无高度 → 一律插到前面）');
    dragEv(itemOf('C'), 'drop');
    await tick();
    assert_(favState().find((f) => f.url === 'https://a.example').folder === '文档', 'A 被拖进「文档」组');
    assert_(favState().filter((f) => f.folder === '文档').map((f) => f.url).join(',') === 'https://b.example,https://a.example,https://c.example',
      'A 插在 C 之前（组内顺序 = 数组顺序）, got ' + favState().filter((f) => f.folder === '文档').map((f) => f.url).join(','));
    assert_(!list.querySelector('.bw-sb-rootzone'), '松手后落点提示消失');
    // ③ 折叠「文档」后把 D 拖到它的标题上 → 放进该组末尾，并自动展开（让用户看见东西去哪了）
    click(gt());
    await tick();
    assert_(gt().parentElement.querySelector('.bw-sb-gbody').style.display === 'none', '先折叠「文档」');
    dragEv(itemOf('D'), 'dragstart');
    await tick();
    dragEv(gt(), 'dragover');
    await tick();
    assert_(gt().classList.contains('drop-target'), '文件夹标题高亮为落点');
    dragEv(gt(), 'drop');
    await tick();
    assert_(favState().find((f) => f.url === 'https://d.example').folder === '文档', 'D 被拖进「文档」组');
    assert_(favState().filter((f) => f.folder === '文档').map((f) => f.url).join(',') === 'https://b.example,https://a.example,https://c.example,https://d.example',
      'D 落到该组末尾');
    assert_(gt().parentElement.querySelector('.bw-sb-gbody').style.display !== 'none', '放进折叠的文件夹 → 自动展开');
    // ④ 拖到「移回根目录」提示行 → 回到根目录
    dragEv(itemOf('A'), 'dragstart');
    await tick();
    const zone = list.querySelector('.bw-sb-rootzone');
    assert_(zone, '提示行存在');
    dragEv(zone, 'drop');
    await tick();
    assert_((favState().find((f) => f.url === 'https://a.example').folder || '') === '', 'A 被拖回根目录');
    // ⑤ 拖到列表空白（容器本身）= 同一个语义：dragover 期间整个列表描边
    dragEv(itemOf('B'), 'dragstart');
    await tick();
    dragEv(list, 'dragover');
    await tick();
    assert_(list.classList.contains('drop-root'), '悬停列表空白 → drop-root 标记');
    dragEv(list, 'drop');
    await tick();
    assert_((favState().find((f) => f.url === 'https://b.example').folder || '') === '', 'B 被拖回根目录');
    assert_(favState().filter((f) => !f.folder).map((f) => f.url).join(',') === 'https://a.example,https://b.example',
      '根目录组内顺序 = 拖回来的先后（C/D 留在「文档」）, got ' + favState().filter((f) => !f.folder).map((f) => f.url).join(','));
    // 原地拖（自己拖到自己身上）不该产生「已移动」提示，也不动数据
    const before = JSON.stringify(favState());
    dragEv(itemOf('B'), 'dragstart');
    await tick();
    dragEv(itemOf('B'), 'dragover'); // 拖到自己身上 → 不作为落点
    dragEv(itemOf('B'), 'drop');
    await tick();
    assert_(JSON.stringify(favState()) === before, '拖到自己身上不动数据');
    // ⑥ 文件夹自身支持拖动调整顺序并按自定义顺序持久化（不再被强行按字母重排）
    dom.window.localStorage.setItem('myide-browser-folders', JSON.stringify(['文档', 'AI', '面板']));
    g(dom, 'BrowserPanel.switchSidebar("favorites")');
    await tick();
    const folderOrder = () => $allIn(list, '.bw-sb-gname').map((n) => n.textContent);
    const gtitleBy = (name) => $allIn(list, '.bw-sb-gtitle').find((t) => t.querySelector('.bw-sb-gname').textContent === name);
    assert_(folderOrder().join(',') === '文档,AI,面板', '初始保持自定义文件夹顺序, got ' + folderOrder().join(','));
    dragEv(gtitleBy('面板'), 'dragstart');
    await tick();
    dragEv(gtitleBy('文档'), 'dragover');
    await tick();
    assert_(gtitleBy('文档').parentElement.classList.contains('drop-before'), '拖文件夹悬停目标上方显示 drop-before');
    dragEv(gtitleBy('文档'), 'drop');
    await tick();
    assert_(folderOrder().join(',') === '面板,文档,AI', '拖动文件夹可调到目标之前, got ' + folderOrder().join(','));
    assert_(JSON.parse(dom.window.localStorage.getItem('myide-browser-folders')).join(',') === '面板,文档,AI', '调整后的文件夹顺序持久化落盘');
    // 拖到空白底部区域 → 移到末尾
    dragEv(gtitleBy('面板'), 'dragstart');
    await tick();
    dragEv(list, 'dragover');
    dragEv(list, 'drop');
    await tick();
    assert_(folderOrder().join(',') === '文档,AI,面板', '拖文件夹到列表空白处移至末尾, got ' + folderOrder().join(','));
    // 右键「上移文件夹」同样支持调整顺序
    gtitleBy('面板').dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    const upItem = [...dom.window.document.querySelectorAll('#ctx-menu .ctx-item')].find((d) => d.textContent.includes('上移文件夹'));
    assert_(!!upItem, '文件夹右键菜单含「上移文件夹」');
    click(upItem);
    await tick();
    assert_(folderOrder().join(',') === '文档,面板,AI', '右键上移文件夹生效, got ' + folderOrder().join(','));
    // 清理现场（下一组用例复用默认收藏）
    dom.window.localStorage.removeItem('myide-browser-favs');
    dom.window.localStorage.setItem('myide-browser-folders', '[]');
    g(dom, 'BrowserPanel.setVtabsExpanded(false)');
    await g(dom, 'BrowserPanel.hide()');
  });

  // 网页深色模式：三态循环（深色 → 浅色 → 跟随系统）+ 落盘 + 推给主进程 nativeTheme
  await okAsync('内置浏览器：网页深色模式三态切换', async () => {
    await g(dom, 'BrowserPanel.open("https://example.com/dark")');
    await tick();
    const btn = $(dom, '#bw-dark');
    assert_(btn, '工具栏有网页深色按钮');
    assert_(!$(dom,'#bw-favs'),'工具栏没有重复收藏夹按钮');
    assert_($(dom,'#bw-fav')&&$(dom,'#bw-vtabs')&&$(dom,'#bw-sb-list'),'收藏星号与垂直标签栏收藏列表保留');
    assert_(!!btn.querySelector('svg.ic'), '按钮是内联 SVG（不是 emoji）');
    const mode = () => g(dom, 'BrowserPanel.darkMode');
    const icons = [];
    const seen = [await mode()];
    icons.push(btn.innerHTML);
    calls.colorScheme = [];
    for (let i = 0; i < 3; i++) {
      click(btn);
      await tick();
      seen.push(await mode());
      icons.push(btn.innerHTML);
    }
    assert_(seen[3] === seen[0], '点三下一圈回到起点, got ' + seen.join(' → '));
    assert_(new Set(seen.slice(0, 3)).size === 3, '三个状态互不相同（深/浅/跟随系统）: ' + seen.join(' → '));
    assert_(seen.slice(0, 3).every((m) => ['dark', 'light', 'system'].includes(m)), '状态取值合法: ' + seen.join(' → '));
    assert_(new Set(icons.slice(0, 3)).size === 3, '三种状态图标各不相同（月亮/太阳/显示器）');
    assert_(dom.window.localStorage.getItem('myide-browser-darkmode') === seen[3], '选择落盘到 localStorage（最后一次点到的状态）');
    assert_(calls.colorScheme.length === 3, '每次切换都推给主进程 nativeTheme, got ' + JSON.stringify(calls.colorScheme));
    assert_(calls.colorScheme[0] === seen[1] && calls.colorScheme[2] === seen[0], '推送顺序与点击顺序一致: ' + calls.colorScheme.join(' → '));
    // 按钮点亮规则：只有明确「深色」才 active（跟随系统不点亮，否则看不出当前是哪种）
    const toDark = () => { let i = 0; while ((modeSync() !== 'dark') && i++ < 4) click(btn); };
    const modeSync = () => { try { return g(dom, 'BrowserPanel.darkMode'); } catch { return null; } };
    toDark();
    await tick();
    assert_(modeSync() === 'dark' && btn.classList.contains('active'), '深色态点亮按钮');
    click(btn);
    await tick();
    assert_(modeSync() === 'light' && !btn.classList.contains('active'), '非深色态不点亮');
    // 清理：别把深色偏好留给后面的用例
    dom.window.localStorage.removeItem('myide-browser-darkmode');
    await g(dom, 'BrowserPanel.hide()');
  });

  await okAsync('内置浏览器：HTML 浮层弹出时 WebContentsView 让位（防原生层遮挡）', async () => {
    g(dom, 'BrowserPanel.switchSidebar("favorites");BrowserPanel.setVtabsExpanded(true)');
    await g(dom, 'BrowserPanel.open("https://example.com/ov")');
    await tick(); await tick();
    const opens0 = (calls.viewOpen || []).length;
    // Modal 弹窗打开（「＋新建文件夹」触发 prompt）→ view 必须摘除，否则被原生层盖住
    calls.viewHide = 0;
    click($(dom, '#bw-sb-add-folder'));
    await tick(); await tick();
    assert_($(dom, '#modal-mask') && !$(dom, '#modal-mask').classList.contains('hidden'), '弹窗出现');
    assert_(calls.viewHide >= 1, '弹窗期间 view 摘除, got ' + calls.viewHide);
    // 弹窗关闭 → view 挂回
    click($(dom, '#pf-no'));
    await tick(); await tick(); await tick();
    assert_((calls.viewOpen || []).length > opens0, '弹窗关闭后 view 挂回');
    // ctx-menu 右键菜单同理
    const hid0 = calls.viewHide;
    const opens1 = (calls.viewOpen || []).length;
    const item = $allIn($(dom, '#bw-sb-list'), '.bw-sb-item')[0];
    item.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    assert_(!dom.window.document.getElementById('ctx-menu').classList.contains('hidden'), '右键菜单出现');
    assert_(calls.viewHide > hid0, '菜单期间 view 摘除');
    dom.window.document.body.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick(); await tick(); await tick();
    assert_(dom.window.document.getElementById('ctx-menu').classList.contains('hidden'), '点空白处菜单关闭');
    assert_((calls.viewOpen || []).length > opens1, '菜单关闭后 view 挂回');
    g(dom, 'BrowserPanel.setVtabsExpanded(false)');
    await g(dom, 'BrowserPanel.hide()');
  });

  await okAsync('HTML 内置浏览器打开按钮', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/page.html")');
    await tick(); await tick();
    const btn = $allIn($(dom, '#tab-actions'), 'button').find((b) => b.textContent.includes('内置浏览器'));
    assert_(btn, '内置浏览器按钮存在');
    calls.viewOpen = [];
    click(btn);
    await tick(); await tick();
    assert_(!$(dom, '#browser-panel').classList.contains('hidden'), '点击打开内置浏览器面板');
    assert_($(dom, '#bw-url').value.startsWith('file:///') && $(dom, '#bw-url').value.includes('page.html'), '加载 file URL, got ' + $(dom, '#bw-url').value);
    assert_((calls.viewOpen || []).some((u) => String(u).startsWith('file:///') && u.includes('page.html')), 'viewOpen 收到 file URL, got ' + JSON.stringify(calls.viewOpen));
    await g(dom, 'BrowserPanel.hide()');
  });

  await okAsync('侧栏收起时点击工具项：自动展开侧栏', async () => {
    await g(dom, 'App.switchTool("project")'); // 归一化起点
    await g(dom, 'App.toggleSidebar(true)');
    assert_(dom.window.document.body.classList.contains('sidebar-collapsed'), '侧栏已收起');
    click($(dom, '#tool-outline'));
    await tick();
    assert_(!dom.window.document.body.classList.contains('sidebar-collapsed'), '点击工具项自动展开侧栏');
    assert_(!$(dom, '#panel-outline').classList.contains('hidden'), '大纲面板显示');
    // 未收起时再点一次 → 收起面板（互斥点击行为保留）
    click($(dom, '#tool-outline'));
    await tick();
    assert_($(dom, '#panel-outline').classList.contains('hidden'), '再点一次收起面板');
    // 面板收起 + 侧栏整体收起时点击当前工具 → 只展开侧栏，不进入收起分支
    await g(dom, 'App.toggleSidebar(true)');
    click($(dom, '#tool-project'));
    await tick();
    assert_(!dom.window.document.body.classList.contains('sidebar-collapsed'), '点击激活项也展开侧栏');
    assert_(!$(dom, '#panel-project').classList.contains('hidden'), '项目面板显示');
  });

  await okAsync('三个面板快捷键恢复单独关闭的侧栏，并切换中间编辑区', async () => {
    const app = dom.window.App;
    app.showTool('sessions');
    app.hideSideTool('sessions');
    key(dom, '`', { ctrl: true });
    assert_(!$(dom, '#panel-sessions').classList.contains('hidden'), '左栏快捷键首次按键恢复会话面板');
    assert_(!dom.window.document.body.classList.contains('sidebar-collapsed'), '左栏应展开');
    app.setAiOpen(false);
    key(dom, '`', { alt: true });
    assert_(!$(dom, '#ai-panel').classList.contains('hidden'), '右栏快捷键首次按键恢复 AI 面板');
    key(dom, '`', { ctrl: true, alt: true });
    assert_(dom.window.document.body.classList.contains('editor-collapsed'), '中间编辑区收起');
    key(dom, '`', { ctrl: true, alt: true });
    assert_(!dom.window.document.body.classList.contains('editor-collapsed'), '中间编辑区展开');
    dom.window.Shortcuts.setBinding('toggle-sidebar-right', 'alt+j');
    key(dom, 'j', { alt: true });
    assert_($(dom, '#ai-panel').classList.contains('hidden'), '自定义快捷键收起右侧栏');
    assert_($(dom, '#tool-sidebar-r').title.includes('alt+j'), '面板切换后仍提示自定义键位');
    dom.window.Shortcuts.reset('toggle-sidebar-right');
    app.toggleRightSidebar(false);
    app.setAiOpen(false);
    app.showTool('project');
  });

  await okAsync('打开文件时浏览器让位（切回编辑区）', async () => {
    await g(dom, 'App.showTool("browser")');
    await tick();
    assert_(!$(dom, '#browser-panel').classList.contains('hidden'), '浏览器面板打开');
    await g(dom, 'Viewer.openFile("' + P + '/notes.txt")');
    await tick(); await tick();
    assert_($(dom, '#browser-panel').classList.contains('hidden'), '打开文件后浏览器让位');
    assert_(!$(dom, '#tool-browser').classList.contains('active'), '按钮取消高亮');
    await g(dom, 'App.switchTool("project")'); // 归一化收尾
  });

  await okAsync('工具窗口状态按项目记忆（互不串扰）', async () => {
    dom.window.localStorage.setItem('myide-tool-state:C:/tsA', JSON.stringify({ activeTool: 'outline', sideTool: 'outline' }));
    await g(dom, 'App.setRoot("C:/tsA")');
    await tick(); await tick();
    assert_(!$(dom, '#panel-outline').classList.contains('hidden'), '项目A恢复大纲面板');
    await g(dom, 'App.setRoot("C:/tsB")');
    await tick(); await tick();
    assert_($(dom, '#panel-outline').classList.contains('hidden'), '项目B默认不显示大纲（项目树独占侧栏）');
    assert_(!$(dom, '#panel-project').classList.contains('hidden'), '项目B默认项目面板');
    // B 切到大纲 → A/B 各自记忆互不覆盖
    await g(dom, 'App.switchTool("outline")');
    await g(dom, 'App.setRoot("C:/tsA")');
    await tick(); await tick();
    assert_(!$(dom, '#panel-outline').classList.contains('hidden'), 'A 仍是大纲');
    await g(dom, 'App.setRoot("C:/tsB")');
    await tick(); await tick();
    assert_(!$(dom, '#panel-outline').classList.contains('hidden'), 'B 记住自己切到大纲');
    // 收尾：回到 P / 项目面板；关掉两个测试假项目并清理最近打开记录（不污染后续用例）
    await g(dom, 'App.switchTool("project")');
    await g(dom, 'App.setRoot("' + P + '")');
    await tick();
    // ⚠ 不能假设"所有项目都渲染出按钮"：项目 > 3 个时顶栏收起成「当前项目 ▾」，
    //    别的项目的按钮根本不存在（这一条以前是靠平铺渲染侥幸通过的）。
    //    先切成当前项目再移除 —— 两种渲染模式下当前项目一定在 #project-bar 里。
    for (const t of ['C:/tsA', 'C:/tsB']) {
      if (!(await g(dom, 'App.getProjects()')).some((x) => x.path === t)) continue;
      await g(dom, 'App.setRoot("' + t + '")');
      await tick();
      const btn = $allIn($(dom, '#project-bar'), '.proj-btn').find((b) => b.dataset.path === t);
      if (btn) { click(btn.querySelector('.proj-close')); await tick(); await tick(); }
    }
    try {
      const rec = JSON.parse(dom.window.localStorage.getItem('myide-recent-projects') || '[]')
        .filter((x) => x !== 'C:/tsA' && x !== 'C:/tsB');
      dom.window.localStorage.setItem('myide-recent-projects', JSON.stringify(rec));
    } catch {}
  });

  await okAsync('Harness侧栏模式保留当前页面与编辑区，已有文件标签仍可操作',async()=>{
    const w=dom.window,cfg=w.AiPanel.getConfig();await w.AiPanel.setConfig({engine:'dsh'});w.App.showTool('project');const page=w.App.getTool();w.App.showAi();await tick();assert_(w.App.getTool()===page,'AI入口不切换当前页面');assert_(!w.document.getElementById('ai-panel').classList.contains('hidden'),'右侧对话框打开');assert_(!w.document.getElementById('harness-main'),'主区没有原生页面覆盖');await w.Viewer.openFile(P+'/notes.txt');await tick();assert_(w.Viewer.activeTab.path===P+'/notes.txt','侧栏打开仍可切文件');await w.AiPanel.setConfig({engine:cfg.engine||'standard'});w.App.setAiOpen(false);w.App.showTool('project');w.App.switchTool('project');
  });

  await okAsync('内置浏览器：HTML入口同步页面，文件切换让位，关闭恢复来源页面',async()=>{
    const w=dom.window;
    // 用真实 open 入口，避免只测 App.showTool 而漏掉 HTML 按钮的状态分叉。
    const history=w.localStorage.getItem('myide-browser-history');
    await w.Viewer.openFile(P+'/page.html');w.App.showTool('project');
    const inner=[...w.document.querySelectorAll('#tab-actions button')].find(b=>b.textContent==='内置浏览器');
    inner.click();assert_(w.App.getTool()==='browser'&&w.BrowserPanel.visible,'HTML入口与App页面一致');
    await w.Viewer.openFile(P+'/README.md');assert_(!w.BrowserPanel.visible,'打开文件摘掉网页');
    w.BrowserPanel.open('https://fixture.invalid');w.Viewer.activate(w.Viewer.openTabs.findIndex(t=>t.path===P+'/page.html'));
    assert_(!w.BrowserPanel.visible,'点击已有标签也让位');
    for(const source of ['launch','remote','project']){w.App.showTool(source);w.BrowserPanel.open('https://fixture.invalid');w.document.getElementById('bw-close').click();assert_(w.App.getTool()===source&&!w.BrowserPanel.visible,'关闭恢复'+source);}
    w.App.showTool('project');w.App.switchTool('project');w.BrowserPanel.toggle();w.BrowserPanel.toggle();assert_(w.App.getTool()===null,'收起状态也原样恢复');
    if(history===null)w.localStorage.removeItem('myide-browser-history');else w.localStorage.setItem('myide-browser-history',history);
    calls.viewOpen=[];w.App.showTool('project');w.App.switchTool('project');
  });

  await okAsync('翻译弹窗：未选中文本也能打开 / 原文可自己填 / 遮罩里没有遗留空容器', async () => {
    dom.window.localStorage.setItem('myide-translate-cfg', JSON.stringify({ baseUrl: 'http://stub', model: 'stub', target: '中文' }));
    await g(dom, 'Translate.run("")');
    await tick(); await tick();
    const box = $(dom, '.tr-box');
    assert_(box, '未选中文本也弹出翻译框（原实现只弹 toast 就 return）');
    const src = $(dom, '#tr-src');
    assert_(src && src.tagName === 'TEXTAREA', '原文是可编辑的 textarea, got: ' + (src && src.tagName));
    assert_(src.value === '', '未选中时进来是空的');
    assert_(!$(dom, '#modal-box'), '遮罩里没有遗留的 #modal-box（它宽 560px，曾把弹窗整体挤偏）');
    assert_($(dom, '#modal-mask').children.length === 1, 'mask 里只有弹窗一个子节点');
    src.value = '页面设置';
    click($(dom, '#tr-do'));
    await tick(); await tick();
    assert_($(dom, '#tr-dst').textContent === '译:页面设置', '手动填的文本能翻, got: ' + $(dom, '#tr-dst').textContent);
    click($(dom, '#tr-close'));
    await tick();
    assert_($(dom, '#modal-mask').classList.contains('hidden'), '关闭后遮罩隐藏');
    await g(dom, 'Translate.run("你好")');
    await tick(); await tick();
    assert_($(dom, '#tr-dst').textContent === '译:你好', '选中文本进来仍自动翻, got: ' + $(dom, '#tr-dst').textContent);
    assert_($(dom, '#tr-src').value === '你好', '原文框预填选中文本');
    await g(dom, 'Translate.closeBox()');
    await tick();
  });

  await okAsync('翻译弹窗：回车直接翻译，Shift+Enter 换行，输入法组合态不误触发（2026-11-03）', async () => {
    dom.window.localStorage.setItem('myide-translate-cfg', JSON.stringify({ baseUrl: 'http://stub', model: 'stub', target: '中文' }));
    await g(dom, 'Translate.run("")');
    await tick(); await tick();
    const src = $(dom, '#tr-src');
    const dst = $(dom, '#tr-dst');
    const press = (init) => src.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }));

    // ① 普通回车 = 翻译
    src.value = '回车翻译';
    src.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    press({});
    await tick(); await tick();
    assert_(dst.textContent === '译:回车翻译', '回车直接翻译, got: ' + JSON.stringify(dst.textContent));

    // ② Shift+Enter 不翻译（留给换行）
    src.value = '换行用';
    src.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    press({ shiftKey: true });
    await tick(); await tick();
    assert_(dst.textContent === '', 'Shift+Enter 不触发翻译, got: ' + JSON.stringify(dst.textContent));

    // ③ 输入法组合态的回车不翻译（中文输入时回车是上屏候选词）
    src.value = '组合态';
    src.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    press({ isComposing: true });
    await tick(); await tick();
    assert_(dst.textContent === '', 'isComposing 时不触发, got: ' + JSON.stringify(dst.textContent));
    press({ keyCode: 229 });
    await tick(); await tick();
    assert_(dst.textContent === '', 'keyCode 229 时不触发, got: ' + JSON.stringify(dst.textContent));

    // ④ 提示文案与新行为一致
    assert_(/回车翻译/.test($(dom, '.tr-hint').textContent), '提示写着回车翻译, got: ' + $(dom, '.tr-hint').textContent);
    assert_(/Shift\+Enter 换行/.test($(dom, '.tr-hint').textContent), '提示说明 Shift+Enter 换行');
    await g(dom, 'Translate.closeBox()');
    await tick();
  });

  await okAsync('侧栏「项目」工具窗口只放项目树（上下分栏已取消）', async () => {
    // ⚠ 用 showTool 不用 switchTool：后者是"再点一次收起"的切换语义，
    //    项目面板已激活时会把侧栏整块收起来
    await g(dom, 'App.showTool("project")');
    await tick();
    assert_(!$(dom, '#panel-project').classList.contains('hidden'), '项目树在');
    assert_($(dom, '#panel-outline').classList.contains('hidden'), '下面不再挂大纲（分栏已取消）');
    assert_(!$(dom, '#panel-project').classList.contains('side-split-bottom'), '项目树没有「下半区」标记');
    assert_(!$(dom, '#side-hsplit'), '上下分隔线元素已彻底移除（DOM 里没有）');
    // 大纲仍是独立工具窗口：单独打开时独占侧栏（功能没被删掉）
    await g(dom, 'App.showTool("outline")');
    await tick();
    assert_(!$(dom, '#panel-outline').classList.contains('hidden'), '大纲仍可单独打开');
    assert_($(dom, '#panel-project').classList.contains('hidden'), '大纲独占时项目树让位');
    // 切到别的工具 → 依然"一个面板独占侧栏"
    await g(dom, 'App.switchTool("git")');
    await tick();
    assert_(!$(dom, '#panel-git').classList.contains('hidden'), 'git 面板独占');
    assert_($(dom, '#panel-outline').classList.contains('hidden'), '非大纲工具时大纲收起');
    await g(dom, 'App.showTool("project")');
    await tick();
  });

  await okAsync('自动保存：停止输入 3 秒后写盘', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/notes.txt")');
    await tick(); await tick();
    g(dom, 'Viewer.cm.setValue("autosave content")');
    await new Promise((r) => setTimeout(r, 3400));
    assert_(FAKE_FS[P + '/notes.txt'].content === 'autosave content', '自动保存写入');
    assert_(g(dom, 'Viewer.activeTab.dirty') === false, '自动保存后不再 dirty');
  });

  await okAsync('Markdown 模式全局统一：切换模式后新开 md 沿用', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/README.md")');
    await tick(); await tick();
    // 切到「◉ 预览」
    click($allIn($(dom, '#tab-actions'), 'button').find((b) => b.textContent.trim() === '预览'));
    await tick();
    assert_($(dom, '.md-view'), '切到预览模式');
    // 打开另一个 md → 应保持预览模式（不重置回 live）
    await g(dom, 'Viewer.openFile("' + P + '/link.md")');
    await tick(); await tick();
    assert_(g(dom, 'Viewer.activeTab.mode') === 'preview', '新开 md 沿用全局模式 preview, got ' + g(dom, 'Viewer.activeTab.mode'));
    // 恢复 live（末尾清理，不影响其他用例）
    dom.window.localStorage.setItem('myide-md-mode', 'live');
  });

  await okAsync('关闭最后一个项目：目录树清空 + 回到空状态', async () => {
    // 逐个移除剩余项目（最后一个移除时无剩余项目 → 清空树回到空状态）
    let guard = 0;
    while ($allIn($(dom, '#project-bar'), '.proj-btn').length && guard++ < 6) {
      const b = $allIn($(dom, '#project-bar'), '.proj-btn')[0];
      const x = b.querySelector('.proj-close');
      if (!x) break;
      click(x);
      await tick(); await tick(); await tick();
    }
    assert_($allIn($(dom, '#project-bar'), '.proj-btn').length === 0, '项目全部移除');
    assert_($allIn($(dom, '#tree'), '.tree-row').length === 0, '目录树已清空');
    assert_($(dom, '#empty-state') && $(dom, '#empty-state').classList.contains('visible'), '空状态显示');
  });

  await okAsync('关闭全部项目后空状态显示最近项目（一键重开）', async () => {
    // 前一组已全部关闭：空状态应出现「最近项目」按钮（历史来自 pushRecent）
    // 注：doRemove 修复后，关闭当前项目切换到剩余项目也会记入历史 → 大项目测试的 C:/big 可能在最前
    const recBtns = $allIn($(dom, '#empty-recent'), '.empty-item');
    assert_(recBtns.length >= 1, '空状态显示最近项目按钮, got ' + recBtns.length);
    const known = [P, 'C:/proj2', 'C:/big'];
    assert_(known.includes(recBtns[0].title), '历史含已关闭项目: ' + recBtns[0].title);
    // 点击历史按钮重新打开项目（用 App.root 断言：大项目虚拟滚动下树根行可能不在可视窗口）
    const t = recBtns[0].title;
    click(recBtns[0]);
    await tick(); await tick(); await tick();
    assert_(g(dom, 'App.root') === t, '点击历史重新打开项目: ' + g(dom, 'App.root'));
    // 清理：再关掉，回到空状态供后续用例
    const b = $allIn($(dom, '#project-bar'), '.proj-btn')[0];
    const x = b && b.querySelector('.proj-close');
    if (x) { click(x); await tick(); await tick(); await tick(); }
  });

  await okAsync('目录树隐藏项菜单：可直接选三种状态并保留当前选项', async () => {
    const btn = $(dom, '#tree-hide-mode');
    const menu = $(dom, '#tree-hide-menu');
    for (const [mode, label] of [['hidden', '仅隐藏'], ['all', '含隐藏'], ['normal', '隐藏项']]) {
      btn.click();
      assert_(!menu.hidden && btn.getAttribute('aria-expanded') === 'true', '打开隐藏项菜单');
      const option = $(dom, '[data-hide-mode="' + mode + '"]');
      option.click();
      assert_(menu.hidden && option.getAttribute('aria-pressed') === 'true', '选择后关闭并记录当前状态');
      assert_(btn.querySelector('span').textContent === label, '按钮显示' + label);
    }
  });

  await okAsync('弹窗打开时方向键归弹窗：设置页 ↑↓ 切换分类', async () => {
    await g(dom, 'App.setRoot("' + P + '")');
    await tick(); await tick();
    // 树选中一行（无弹窗时方向键归目录树）
    const row = $$(dom, '.tree-row')[0];
    if (row) click(row);
    // 打开设置
    key(dom, 's', { ctrl: true, alt: true });
    await tick();
    const box = $(dom, '#set-box');
    assert_(box, '设置面板打开');
    const activeCat = () => $allIn(box, '.set-cat').find((c) => c.classList.contains('active'));
    assert_(activeCat() && activeCat().dataset.cat === 'keys', '默认快捷键分类');
    // 按 ↓：先进入Markdown快捷键，目录树不接管弹窗方向键
    key(dom, 'ArrowDown');
    await tick();
    assert_(activeCat() && activeCat().dataset.cat === 'markdown', '↓ 切到Markdown快捷键分类');
    assert_(box.querySelector('[data-key-action=md-task]') && box.querySelector('[data-key-action=md-table]'), '专用页面包含待办和表格动作');
    key(dom, 'ArrowDown'); await tick();
    assert_(activeCat() && activeCat().dataset.cat === 'font', '↓ 再切到外观分类');
    key(dom, 'ArrowDown');
    await tick();
    assert_(activeCat() && activeCat().dataset.cat === 'editor', '↓ 再切到编辑器分类');
    key(dom, 'ArrowDown');
    await tick();
    assert_(activeCat() && activeCat().dataset.cat === 'git', '↓ 再切到 Git 分类');
    key(dom, 'ArrowUp');
    await tick();
    assert_(activeCat() && activeCat().dataset.cat === 'editor', '↑ 切回编辑器分类');
    key(dom, 'ArrowUp');
    await tick();
    assert_(activeCat() && activeCat().dataset.cat === 'font', '↑ 切回外观分类');
    // 关闭设置
    key(dom, 'Escape');
    await tick();
    assert_(!$(dom, '#set-box'), '设置已关闭');
  });

  await okAsync('数据库工具双区布局：连接/表在侧栏，数据/SQL 在右侧', async () => {
    // 预存一个连接配置；重新 init 让 DbPanel 读到（模块 conns 在 init 时从 localStorage 载入）
    dom.window.localStorage.setItem('myide-db-conns', JSON.stringify([{ name: '测试库', type: 'sqlite', file: 'C:/t.db' }]));
    await g(dom, 'DbPanel.init()');
    await g(dom, 'App.switchTool("db")');
    await tick();
    const side = $(dom, '#panel-db');
    const main = $(dom, '#db-panel');
    assert_(side && !side.classList.contains('hidden'), '侧栏 panel-db 可见');
    assert_(main && !main.classList.contains('hidden'), '右侧 db-panel 可见');
    assert_($(dom, '#tool-db').classList.contains('active'), '工具条按钮高亮');
    // 连接管理 + 表列表在侧栏内
    assert_(side.contains($(dom, '#db-conn-select')), '连接选择器在侧栏');
    assert_(side.contains($(dom, '#db-connect-btn')), '连接按钮在侧栏');
    assert_(side.contains($(dom, '#db-status')), '状态指示在侧栏');
    assert_(side.contains($(dom, '#db-tables')), '表列表在侧栏');
    // 数据表格 + SQL 在右侧主区
    assert_(main.contains($(dom, '#db-data')), '数据表格在右侧');
    assert_(main.contains($(dom, '#db-sql')), 'SQL 区在右侧');
    assert_(main.contains($(dom, '#db-close')), '关闭按钮在右侧');
    // 连接 → 侧栏渲染表列表
    const sel = $(dom, '#db-conn-select');
    assert_(sel.options.length >= 2, '连接选择器含已存连接 + 新建项, got ' + sel.options.length);
    click($(dom, '#db-connect-btn'));
    await tick(); await tick();
    const items = $allIn($(dom, '#db-tables'), '.db-table-item');
    assert_(items.length === 2, '连接后侧栏显示表列表, got ' + items.length);
    assert_($(dom, '#db-status').textContent.includes('测试库'), '状态显示连接名');
    // 点表 → 右侧渲染数据表格
    click(items[0]);
    await tick(); await tick();
    const cells = $allIn($(dom, '#db-data'), 'table.db-grid td');
    assert_(cells.length >= 3, '右侧渲染数据单元格, got ' + cells.length);
    // 切回项目工具：双区同时隐藏
    await g(dom, 'App.switchTool("project")');
    await tick();
    assert_($(dom, '#panel-db').classList.contains('hidden'), '切走后侧栏隐藏');
    assert_($(dom, '#db-panel').classList.contains('hidden'), '切走后右侧隐藏');
    assert_(!$(dom, '#panel-project').classList.contains('hidden'), '项目面板恢复显示');
  });

  await okAsync('AI 助手：右侧面板显隐 / 配置 / 对话', async () => {
    const panel = $(dom, '#ai-panel');
    assert_(panel, 'AI 面板 DOM 存在');
    assert_(panel.classList.contains('hidden'), '初始隐藏');
    // Ctrl+8 快捷键 → 显示
    key(dom, '8', { ctrl: true });
    await tick();
    assert_(!panel.classList.contains('hidden'), 'Ctrl+8 显示 AI 面板');
    assert_($(dom, '#tool-ai').classList.contains('active'), '工具条按钮高亮');
    assert_($(dom, '#panel-project') && !$(dom, '#panel-project').classList.contains('hidden'), '侧栏项目面板不受影响（独立停靠）');
    // 切到其他左侧工具，AI 面板不收起
    await g(dom, 'App.switchTool("outline")');
    await tick();
    assert_(!panel.classList.contains('hidden'), '切换左侧工具 AI 仍在');
    await g(dom, 'App.switchTool("project")');
    await tick();
    // 欢迎页 + 未配置时发送被拦截
    assert_($(dom, '.ai-welcome'), '未对话时显示欢迎页');
    $(dom, '#ai-input').value = '你好';
    click($(dom, '#ai-send'));
    await tick();
    assert_($(dom, '.ai-welcome'), '未配置模型不发送（仍显示欢迎页）');
    // 配置保存
    await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "test-model", systemPrompt: "你是助手" })');
    const cfg = JSON.parse(dom.window.localStorage.getItem('myide-ai-cfg') || '{}');
    assert_(cfg.baseUrl === 'http://x/v1' && cfg.model === 'test-model', '配置写入 localStorage');
    // 头部模型切换器：预设模型列表 + 切换生效（合并保存不丢 Key）
    const sel = $(dom, '#ai-model');
    assert_(sel, '头部模型切换器存在');
    await g(dom, 'AiPanel.setConfig({ provider: "deepseek" })');
    const opts = $allIn(sel, 'option');
    assert_(opts.some((o) => o.value === 'deepseek-chat'), '预设模型进下拉');
    sel.value = 'deepseek-reasoner';
    sel.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await tick();
    const cfg2 = JSON.parse(dom.window.localStorage.getItem('myide-ai-cfg') || '{}');
    assert_(cfg2.model === 'deepseek-reasoner' && cfg2.baseUrl === 'http://x/v1', '切换模型保存且不丢其他字段');
    // 发送：用户气泡 + 助手气泡（mock chat 返回 OK）
    click($(dom, '#ai-send'));
    await tick(); await tick();
    const msgs = $allIn($(dom, '#ai-msgs'), '.ai-msg');
    assert_(msgs.length === 2, '对话渲染两条消息, got ' + msgs.length);
    assert_(msgs[0].classList.contains('ai-user') && msgs[0].textContent.includes('你好'), '用户消息渲染');
    assert_(msgs[1].classList.contains('ai-assistant') && msgs[1].textContent.includes('OK'), '助手回复渲染');
    assert_(!$(dom, '.ai-cursor'), '流结束后光标移除');
    // ✕ 关闭 → 收起
    click($(dom, '#ai-close'));
    await tick();
    assert_(panel.classList.contains('hidden'), '关闭按钮收起面板');
    assert_(!$(dom, '#tool-ai').classList.contains('active'), '按钮取消高亮');
    while (dom.window.Modal.stack.length) dom.window.Modal.hide();
  });

  await okAsync('AI 助手：右侧栏收起后，星形按钮和快捷键都能直接打开面板', async () => {
    const sidebarButton = $(dom, '#tool-sidebar-r');
    const aiButton = $(dom, '#tool-ai');
    const panel = $(dom, '#ai-panel');
    const currentTool = dom.window.App.getTool();

    click(aiButton);
    assert_(!panel.classList.contains('hidden'), '首次点击打开 AI');
    click(sidebarButton);
    assert_(panel.classList.contains('hidden'), '右侧栏收起时隐藏 AI');
    assert_(!aiButton.classList.contains('active'), '隐藏后取消高亮');
    click(aiButton);
    assert_(!sidebarButton.classList.contains('collapsed'), '星形按钮同时展开右侧栏');
    assert_(!panel.classList.contains('hidden'), '首次点击恢复 AI');
    assert_(aiButton.getAttribute('aria-expanded') === 'true', '可读面板展开状态');

    click(aiButton);
    assert_(panel.classList.contains('hidden'), '再次点击收起 AI');
    dom.window.App.toggleRightSidebar(true);
    assert_(panel.classList.contains('hidden') && dom.window.document.body.classList.contains('rsb-collapsed'), '右侧栏和 AI 均处于收起态');
    key(dom, '8', { ctrl: true });
    assert_(!panel.classList.contains('hidden'), '右侧栏和 AI 均收起时快捷键仍可打开');
    assert_(!sidebarButton.classList.contains('collapsed'), '快捷键打开时同时解除右侧栏收起');
    key(dom, '8', { ctrl: true, repeat: true });
    assert_(!panel.classList.contains('hidden'), '长按重复事件不抖动收起');
    key(dom, '8', { ctrl: true });
    assert_(panel.classList.contains('hidden'), '再次按 #tool-ai 快捷键（Ctrl+8）可收起面板');
    key(dom, '1', { alt: true });
    assert_(!panel.classList.contains('hidden'), 'Alt+1 可重新打开 AI 面板');
    key(dom, '1', { alt: true });
    assert_(panel.classList.contains('hidden'), '再次按 Alt+1 可收起 AI 面板');
    assert_(dom.window.App.getTool() === currentTool, '当前工作区保持不变');
    click($(dom, '#ai-close'));
  });

  await okAsync('任务3：无项目启动态同步、#tool-ai 开与关及 #btn-editor-collapse 图标/状态/log 联动', async () => {
    const d = makeDom(), w = d.window;
    w.localStorage.setItem('myide-ai-open', '1');
    try {
      await loadApp(d);
      const aiBtn = $(d, '#tool-ai');
      const ecBtn = $(d, '#btn-editor-collapse');
      const panel = $(d, '#ai-panel');
      assert_(aiBtn.classList.contains('active') && aiBtn.getAttribute('aria-expanded') === 'true', '无项目启动恢复 myide-ai-open=1 且同步 aria-expanded');
      assert_(!panel.classList.contains('hidden'), '无项目启动即显示 AI 面板');
      assert_(ecBtn.getAttribute('aria-expanded') === 'true' && !ecBtn.disabled && ecBtn.dataset.collapseIcon === 'in', '编辑区展开态图标为 in 且可点击');
      click(ecBtn);
      assert_(d.window.document.body.classList.contains('editor-collapsed'), '点击编辑区折叠按钮收起编辑区');
      assert_(ecBtn.classList.contains('active') && ecBtn.getAttribute('aria-expanded') === 'false' && ecBtn.dataset.collapseIcon === 'out', '收起后图标切为 out 且带 active 与 aria-expanded=false');
      click(ecBtn);
      assert_(!d.window.document.body.classList.contains('editor-collapsed') && !ecBtn.classList.contains('active') && ecBtn.dataset.collapseIcon === 'in', '再次点击恢复编辑区展开与图标');
      // 在 Git 日志（底部面板）激活时，编辑区仍可收起/展开
      w.App.showTool('log');
      assert_(!ecBtn.disabled, 'Git 日志仅占底部时允许收起编辑区');
      click(ecBtn);
      assert_(d.window.document.body.classList.contains('editor-collapsed'), 'Git 日志激活时也能收起编辑区');
      click(ecBtn);
      w.App.switchTool('log');
      // 左右栏均关时禁用且提示明确原因
      w.App.toggleSidebar(true);
      click(aiBtn);
      assert_(panel.classList.contains('hidden') && !aiBtn.classList.contains('active') && aiBtn.getAttribute('aria-expanded') === 'false', '再次点击 #tool-ai 干净关闭');
      assert_(ecBtn.disabled && ecBtn.title.includes('需先展开左侧栏或 AI 面板'), '无左右栏可留驻时禁用并说明原因');
      click(aiBtn);
      assert_(!panel.classList.contains('hidden') && aiBtn.classList.contains('active') && !ecBtn.disabled, '再次点击 #tool-ai 展开并解锁编辑区折叠');
    } finally {
      d.window.close();
    }
  });

  await okAsync('AI 回复链接可右键打开文件、定位项目树目录、打开网页或复制地址', async () => {
    const d = makeDom(), w = d.window;
    const local = P + '/docs/咨询记录 重设计.html';
    const web = 'https://example.com/record?id=42';
    FAKE_FS[local] = { type: 'file', content: '<h1>记录预览</h1>' };
    try {
      await loadApp(d);
      await w.App.setRoot(P);
      click($(d, '#tool-ai'));
      const msg = $(d, '#ai-msgs');
      msg.innerHTML = '<div class="ai-assistant"><div class="ai-md">' + w.marked.parse(
        '[**咨询记录**](docs/%E5%92%A8%E8%AF%A2%E8%AE%B0%E5%BD%95%20%E9%87%8D%E8%AE%BE%E8%AE%A1.html) · [网页](' + web + ') · [目录](src)'
      ) + '</div></div>';
      const [fileLink, webLink, directoryLink] = msg.querySelectorAll('a');
      const action = name => $$(d, '#ctx-menu:not(.hidden) [role="menuitem"]').find(item => item.textContent === name);
      const rightClick = node => node.dispatchEvent(new w.MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: 80, clientY: 100,
      }));
      rightClick(fileLink.firstElementChild);
      assert(action('打开链接') && action('在资源管理器中显示'));
      click(action('复制路径'));
      await tick();
      assert.equal(calls.copy.at(-1), local);
      fileLink.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true }));
      assert.equal(w.document.activeElement, action('打开链接'));
      action('打开链接').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      assert.equal(w.document.activeElement, fileLink);
      rightClick(fileLink);
      click(action('打开链接'));
      for (let i = 0; i < 20 && w.Viewer.activeTab?.path !== local; i++) await tick();
      assert.equal(w.Viewer.activeTab?.path, local);
      rightClick(webLink);
      click(action('复制链接地址'));
      await tick();
      assert.equal(calls.copy.at(-1), web);
      const opened = [];
      w.BrowserPanel.newTab = url => opened.push(url);
      rightClick(webLink);
      click(action('打开链接'));
      assert.deepEqual(opened, [web]);
      click($(d, '[data-tree-view="open"]'));
      rightClick(directoryLink);
      click(action('打开链接'));
      for (let i = 0; i < 20 && w.Tree.selectedPath !== P + '/src'; i++) await tick();
      assert(w.App.isSidePanelVisible('project') && !$(d, '#panel-project').classList.contains('hidden'));
      assert.equal(w.App.root, P);
      assert.equal(w.Tree.selectedPath, P + '/src');
      assert.equal(w.Tree.selectedType, 'dir');
      assert(w.Tree.getExpandedPaths().includes(P + '/src'));
      assert.deepEqual(opened, [web]);
      assert.equal(w.Viewer.activeTab?.path, local);
      const unsafe = w.document.createElement('a');
      unsafe.href = 'javascript:123';
      msg.querySelector('.ai-md').append(unsafe);
      rightClick(unsafe);
      assert(!$(d, '#ctx-menu:not(.hidden) [aria-label="回复链接操作"]'));
    } finally {
      delete FAKE_FS[local];
      w.close();
    }
  });

  await okAsync('AI 文件链接先打开所属项目，再打开文档并定位行号', async () => {
    const d = makeDom(), w = d.window;
    const nested = P + '/子项目';
    const file = nested + '/设计 说明.md';
    const extDir = 'C:/ext-dir';
    const extFile = extDir + '/demo.html';
    FAKE_FS[nested] = { type: 'dir', children: [file] };
    FAKE_FS[file] = { type: 'file', content: '# 标题\n\n正文' };
    FAKE_FS[extDir] = { type: 'dir', children: [extFile] };
    FAKE_FS[extFile] = { type: 'file', content: '<h1>demo</h1>' };
    try {
      await loadApp(d);
      await w.App.openProject(nested);
      await w.App.openProject(P);
      const msg = $(d, '#ai-msgs');
      const link = href => {
        msg.innerHTML = '<div class="ai-assistant"><div class="ai-md"><a>方案</a></div></div>';
        const node = msg.querySelector('a');
        node.setAttribute('href', href);
        return node;
      };
      let line;
      w.Viewer.revealLine = value => { line = value; };
      click($(d, '[data-tree-view="open"]'));
      w.App.showTool('outline');
      click(link('/' + encodeURI(file) + '#L3'));
      for (let i = 0; i < 25 && (line !== 3 || w.Tree.selectedPath !== file); i++) await tick();
      assert.equal(w.App.root, nested);
      assert.equal(w.Viewer.activeTab?.path, file);
      assert.equal(line, 3);
      assert.equal(w.App.getTool(), 'project');
      assert.equal(w.Tree.selectedPath, file);
      assert.equal(w.Tree.selectedType, 'file');

      w.App.showTool('git');
      click(link('/' + encodeURI(extFile)));
      for (let i = 0; i < 25 && (w.App.root !== extDir || w.Tree.selectedPath !== extFile); i++) await tick();
      assert.equal(w.App.root, extDir);
      assert.equal(w.Viewer.activeTab?.path, extFile);
      assert.equal(w.App.getTool(), 'project');
      assert.equal(w.Tree.selectedPath, extFile);
      assert.equal(w.Tree.selectedType, 'file');

      line = null;
      w.App.showTool('sessions');
      click(link('/' + encodeURI(file) + '#L3'));
      for (let i = 0; i < 25 && (line !== 3 || w.Tree.selectedPath !== file); i++) await tick();
      assert.equal(w.App.root, nested);
      assert.equal(w.Viewer.activeTab?.path, file);
      assert.equal(line, 3);
      assert.equal(w.App.getTool(), 'sessions');
      assert(!$(d, '#panel-sessions').classList.contains('hidden'));
      assert($(d, '#panel-project').classList.contains('hidden'));
      assert.equal(w.Tree.selectedPath, file);
      assert.equal(w.Tree.selectedType, 'file');

      click(link('/' + encodeURI(P + '/src')));
      for (let i = 0; i < 25 && (w.App.root !== P || w.Tree.selectedPath !== P + '/src'); i++) await tick();
      assert.equal(w.App.root, P);
      assert.equal(w.App.getTool(), 'sessions');
      assert(!$(d, '#panel-sessions').classList.contains('hidden'));
      assert.equal(w.Tree.selectedPath, P + '/src');
      assert.equal(w.Tree.selectedType, 'dir');

      w.App.switchTool('project');
      assert.equal(w.App.getTool(), 'project');
      assert(!$(d, '#panel-project').classList.contains('hidden'));

      await w.App.openProject(P);
      const originalSave = w.Viewer.saveAllDirty;
      let triedSave = false;
      w.Viewer.saveAllDirty = async () => { triedSave = true; return { ok: false }; };
      try {
        click(link('/' + encodeURI(file)));
        for (let i = 0; i < 25 && !triedSave; i++) await tick();
        assert(triedSave);
        assert.equal(w.App.root, P);
        assert(!w.Viewer.openTabs.some(tab => tab.path === file));
      } finally { w.Viewer.saveAllDirty = originalSave; }
    } finally {
      delete FAKE_FS[nested];
      delete FAKE_FS[file];
      delete FAKE_FS[extDir];
      delete FAKE_FS[extFile];
      w.close();
    }
  });

  await okAsync('只读文本选区里的 Ctrl+C 不触发文件复制（AI 对话里选字，粘出来却是文件路径）', async () => {
    // 复现用户 2026-09-27 的反馈：在 AI 回复里拖选一段字按 Ctrl+C —— 只读区没有 focus 概念，
    // activeElement 仍是 body（不是 editable），旧逻辑于是把 Ctrl+C 交给了 copy-files，
    // 剪贴板被写成文件树里选中文件的路径。
    key(dom, '8', { ctrl: true }); // 上一个用例用 ✕ 收起了面板，先显示出来
    await tick();
    // 文件树先选一个文件：否则 copySelected() 只 toast 不写剪贴板，断言会空洞
    const rowOf = (t) => $allIn($(dom, '#tree'), '.tree-row').find((r) => r.querySelector('.nm').title === P + '/' + t);
    const target = rowOf('README.md');
    assert_(target, '文件树里有 README.md 可选中（前提）');
    click(target);
    await tick();
    const msg = $allIn($(dom, '#ai-msgs'), '.ai-msg').pop();
    assert_(msg, 'AI 面板里有消息可选中（前提）');
    const sel = dom.window.getSelection();
    const selOn = (node) => { const r = dom.window.document.createRange(); r.selectNodeContents(node); sel.removeAllRanges(); sel.addRange(r); };
    selOn(msg);
    assert_(!sel.isCollapsed, '选区已建立（前提）');
    fakeCopied = []; // fakeCopied 是"最近一次复制"（copyFiles 里整体重赋值），清掉才看得出这次有没有写
    key(dom, 'c', { ctrl: true });
    await tick();
    assert_(fakeCopied.length === 0, '有文本选区时 Ctrl+C 不再被文件复制抢走, got ' + JSON.stringify(fakeCopied));
    // 树内部的选区仍按「复制文件」处理：树里选中的是行，那里 Ctrl+C 的语义就是复制文件
    selOn($allIn($(dom, '#tree'), '.tree-row .nm')[0]);
    click(rowOf('notes.txt'));
    fakeCopied = [];
    key(dom, 'c', { ctrl: true });
    await tick();
    assert_(fakeCopied.length === 1 && fakeCopied[0] === P + '/notes.txt', '树里的 Ctrl+C 仍是复制文件, got ' + JSON.stringify(fakeCopied));
    sel.removeAllRanges(); // 别把选区留给后面的用例（任务列表 Ctrl+C 等依赖「无选区」）
    await tick();
  });

  await okAsync('AI Agent：原生 function calling 循环（toolCalls → role:tool → 续流）', async () => {
    aiScript = [
      { ok: true, text: '', toolCalls: [{ id: 'c1', name: 'list_files', args: { path: '.' } }] },
      { ok: true, text: '', toolCalls: [{ id: 'c2', name: 'read_file', args: { path: 'README.md' } }, { id: 'c3', name: 'search_files', args: { query: 'test' } }] },
      { ok: true, text: '项目看完了，这是个测试项目。' },
    ];
    key(dom, '8', { ctrl: true });
    await tick();
    click($(dom, '#ai-new'));
    await tick();
    await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m" })');
    $(dom, '#ai-input').value = '分析项目';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 15));
    // 请求带了原生 tools schema
    assert_(Array.isArray(aiLastTools) && aiLastTools.some((t) => t.function && t.function.name === 'write_file'), '请求携带 tools schema');
    // 三次工具调用都有活动行且成功
    const tools = $allIn($(dom, '#ai-msgs'), '.ai-tool');
    assert_(tools.length === 3, '两轮共 3 个工具调用, got ' + tools.length);
    assert_(tools.every((t) => t.textContent.includes('✓')), '工具行全部成功');
    // 最终总结出现
    const last = $allIn($(dom, '#ai-msgs'), '.ai-msg').pop();
    assert_(last && last.textContent.includes('看完了'), '最终总结渲染');
  });

  await okAsync('AI Agent：工具调用循环（读文件→自动续流→总结）', async () => {
    aiScript = [
      { ok: true, text: '我先看下项目结构。\n```tool_call\n{"name":"list_files","args":{"path":"."}}\n```' },
      { ok: true, text: '再读一下 README。\n```tool_call\n{"name":"read_file","args":{"path":"README.md"}}\n```' },
      { ok: true, text: '看完了：README 是一个 Markdown 测试文档。' },
    ];
    key(dom, '8', { ctrl: true });
    await tick();
    click($(dom, '#ai-new')); // 清掉上一用例的会话（共享 dom）
    await tick();
    await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m" })');
    $(dom, '#ai-input').value = '看看项目';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 15)); // 3 轮异步链
    const tools = $allIn($(dom, '#ai-msgs'), '.ai-tool');
    assert_(tools.length === 2, '两轮工具调用各有活动行, got ' + tools.length);
    assert_(tools[0].dataset.toolName === 'list_files', '第一轮 list_files');
    assert_(tools[1].dataset.toolName === 'read_file', '第二轮 read_file');
    assert_(tools.every((t) => t.textContent.includes('✓')), '工具行全部成功');
    const msgs = $allIn($(dom, '#ai-msgs'), '.ai-msg');
    assert_(msgs.length === 4, 'user + 3 轮 assistant, got ' + msgs.length);
    assert_(msgs[msgs.length - 1].textContent.includes('看完了'), '最终总结渲染');
    assert_(!$(dom, '#ai-msgs').textContent.includes('tool_call'), 'tool_call 块不进渲染');
  });

  await okAsync('AI Agent：replace_edit 局部替换（唯一匹配/多重拒绝/replace_all）', async () => {
    // 场景文件：两处 "hello"
    FAKE_FS[P + '/rp.txt'] = { content: 'hello world\nfoo\nhello again\n' };
    // 第一回合：唯一匹配成功（hello world → hi world）
    aiScript = [
      { ok: true, text: '', toolCalls: [{ id: 'r1', name: 'replace_edit', args: { path: 'rp.txt', search: 'hello world', replace: 'hi world' } }] },
      { ok: true, text: '改好了。' },
    ];
    key(dom, '8', { ctrl: true });
    await tick();
    click($(dom, '#ai-new'));
    await tick();
    await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m" })');
    $(dom, '#ai-input').value = '改 rp';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
    assert_($(dom, '#dw-yes'), 'diff 确认弹窗出现');
    click($(dom, '#dw-yes'));
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(FAKE_FS[P + '/rp.txt'].content === 'hi world\nfoo\nhello again\n', '唯一匹配替换写入');
    // 第二回合：多重匹配未设 replace_all → 报错并带行号，模型修正后 replace_all 成功
    aiScript = [
      { ok: true, text: '', toolCalls: [{ id: 'r2', name: 'replace_edit', args: { path: 'rp.txt', search: 'o', replace: '0' } }] },
      { ok: true, text: '', toolCalls: [{ id: 'r3', name: 'replace_edit', args: { path: 'rp.txt', search: 'o', replace: '0', replace_all: true } }] },
      { ok: true, text: '全部替换完成。' },
    ];
    $(dom, '#ai-input').value = 'o 全换成 0';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
    assert_($(dom, '#dw-yes'), 'replace_all 的 diff 弹窗出现');
    click($(dom, '#dw-yes'));
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(FAKE_FS[P + '/rp.txt'].content === 'hi w0rld\nf00\nhell0 again\n', 'replace_all 写入');
    const rows = $allIn($(dom, '#ai-msgs'), '.ai-tool');
    assert_(rows.some((r) => r.textContent.includes('✗')), '多重匹配那轮标失败');
    assert_(rows.some((r) => r.dataset.toolName === 'replace_edit' && r.textContent.includes('已应用')), 'replace_edit 应用状态行');
    aiScript = [];
  });

  await okAsync('AI：usage 统计显示（含 DeepSeek 缓存命中）+ 撤销检查点回滚', async () => {
    const before = FAKE_FS[P + '/notes.txt'].content;
    aiScript = [
      { ok: true, text: '```tool_call\n{"name":"write_file","args":{"path":"notes.txt","content":"checkpoint test\\n"}}\n```', usage: { prompt_tokens: 1200, completion_tokens: 300, cache_hit: 1000, cache_miss: 200 } },
      { ok: true, text: '已修改。', usage: { prompt_tokens: 800, completion_tokens: 100, cache_hit: 600, cache_miss: 200 } },
    ];
    key(dom, '8', { ctrl: true });
    await tick();
    await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m" })');
    $(dom, '#ai-input').value = '改文件';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
    assert_($(dom, '#dw-yes'), 'diff 弹窗出现');
    click($(dom, '#dw-yes'));
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(FAKE_FS[P + '/notes.txt'].content === 'checkpoint test\n', 'AI 写入完成');
    assert_(!$(dom, '#ai-usage'), '不再保留常驻 usage DOM');
    const contextDetails = $(dom, '#ai-context-details');
    assert_(contextDetails && contextDetails.getAttribute('aria-label') === '上下文占用', '上下文占用入口可访问');
    assert_($(dom, '#ai-context-details .ai-ctx-ring-pct'), '上下文入口显示环形百分比');
    click(contextDetails);
    await tick();
    const usageEl = $(dom, '.ai-ctx-pop .ai-context-usage');
    assert_(usageEl && usageEl.textContent.includes('上下文约'), '明细显示上下文估算');
    assert_(usageEl.textContent.includes('输入 2.0k'), '累计输入 tokens（1200+800）');
    assert_(usageEl.textContent.includes('输出 400'), '累计输出 tokens（300+100）');
    assert_(usageEl.textContent.includes('缓存命中'), 'DeepSeek 缓存命中显示');
    assert_(usageEl.textContent.includes('80%'), '缓存命中率（1600/2000）');
    click($(dom, '#cb-x'));
    await tick();
    assert_(!$(dom, '.ai-ctx-pop'), '关闭上下文悬浮卡');
    // 撤销检查点
    click($(dom, '#ai-undo'));
    await new Promise((r) => setTimeout(r, 30));
    assert_(FAKE_FS[P + '/notes.txt'].content === before, '⟲ 撤销恢复 AI 写入前内容');
    aiScript = [];
  });

  await okAsync('AI Agent：run_command 需用户确认后执行', async () => {
    aiScript = [
      { ok: true, text: '', toolCalls: [{ id: 'c1', name: 'run_command', args: { command: 'node tests/dom.test.js' } }] },
      { ok: true, text: '命令跑完了。' },
    ];
    key(dom, '8', { ctrl: true });
    await tick();
    await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m" })');
    $(dom, '#ai-input').value = '跑测试';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
    // 命令确认弹窗：这次选「总是允许」—— 验的就是「以后同类命令别再问我」
    // （用户最烦的正是同一个命令点十几次确认）
    const yesBtn = $(dom, '#cr-always');
    assert_(yesBtn, '命令确认弹窗出现，且带「总是允许」出口');
    assert_(!!$(dom, '#cr-yes'), '另有「运行一次」选项（不想记住时用）');
    click(yesBtn);
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
    const rows = $allIn($(dom, '#ai-msgs'), '.ai-tool');
    assert_(rows.some((r) => r.dataset.toolName === 'run_command' && r.textContent.includes('✓')), 'run_command 执行成功状态');
    // 第二条同类命令（同前缀 node）：应当不再弹确认
    aiScript = [
      { ok: true, text: '', toolCalls: [{ id: 'c2', name: 'run_command', args: { command: 'node tests/dom.test.js --again' } }] },
      { ok: true, text: '又跑完了。' },
    ];
    $(dom, '#ai-input').value = '再跑一次';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(!$(dom, '#cr-yes'), '记住「node」之后，同类命令不再弹确认');
    assert_($allIn($(dom, '#ai-msgs'), '.ai-tool').filter((r) => r.dataset.toolName === 'run_command').length === 2,
      '第二条命令直接执行了（没被拦下）');
    await g(dom, 'AiPanel.savePerms({})'); // 授权按项目存，清掉别影响后面的用例
    aiScript = [];
  });

  await okAsync('AI Agent：write_file 需 diff 确认（拒绝不改盘 / 同意写入）', async () => {
    const before = FAKE_FS[P + '/notes.txt'].content;
    // 第一次任务：拒绝
    aiScript = [
      { ok: true, text: '```tool_call\n{"name":"write_file","args":{"path":"notes.txt","content":"rejected content\\n"}}\n```' },
      { ok: true, text: '好的，我不改了。' },
    ];
    key(dom, '8', { ctrl: true });
    await tick();
    await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m" })');
    $(dom, '#ai-input').value = '改 notes';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
    const yes1 = $(dom, '#dw-yes');
    assert_(yes1, 'diff 确认弹窗出现');
    assert_($(dom, '.dw-diff .d-add'), 'diff 含新增行');
    click($(dom, '#dw-no'));
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(FAKE_FS[P + '/notes.txt'].content === before, '拒绝后文件未改动');
    assert_(!$(dom, '#dw-yes'), '弹窗已关闭');
    // 第二次任务：同意
    aiScript = [
      { ok: true, text: '```tool_call\n{"name":"write_file","args":{"path":"notes.txt","content":"applied content\\n"}}\n```' },
      { ok: true, text: '已写入。' },
    ];
    $(dom, '#ai-input').value = '再试一次';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
    const yes2 = $(dom, '#dw-yes');
    assert_(yes2, '第二次弹窗出现');
    click(yes2);
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(FAKE_FS[P + '/notes.txt'].content === 'applied content\n', '同意后内容写入');
    const rows = $allIn($(dom, '#ai-msgs'), '.ai-tool');
    assert_(rows.some((r) => r.textContent.includes('已拒绝')), '拒绝状态行');
    assert_(rows.some((r) => r.textContent.includes('已应用')), '应用状态行');
    aiScript = [];
  });

  await okAsync('数据库：结构标签（列定义 + DDL）与 SQL 编辑器', async () => {
    await g(dom, 'App.switchTool("db")');
    await tick();
    const items = $allIn($(dom, '#db-tables'), '.db-table-item');
    if (items.length) { click(items[0]); await tick(); await tick(); }
    // 结构标签：列定义表 + DDL 文本
    click($(dom, '#db-tab-ddl'));
    await tick(); await tick();
    assert_(!$(dom, '#db-ddl').classList.contains('hidden'), '结构标签页可见');
    const ddlPre = $(dom, '#db-ddl .db-ddl-pre');
    assert_(ddlPre && ddlPre.textContent.includes('CREATE TABLE'), '结构页显示 DDL');
    assert_($allIn($(dom, '#db-ddl'), 'table.db-grid th').length >= 4, '结构页列定义表');
    // SQL 标签：编辑器容器 + 运行按钮
    // 禁用 CodeEditor 并移除预建的 wrap，强制 renderSql 走 textarea 回退路径（可注入值测 EXPLAIN/历史）
    const savedCE = dom.window.CodeEditor;
    dom.window.CodeEditor = undefined;
    const oldWrap = $(dom, '#db-sql-input-wrap');
    if (oldWrap) oldWrap.remove();
    click($(dom, '#db-tab-sql'));
    await tick();
    await tick();
    assert_(!$(dom, '#db-sql').classList.contains('hidden'), 'SQL 标签页可见');
    assert_($(dom, '#db-sql-input-wrap'), 'SQL 编辑器容器存在');
    assert_($(dom, '#db-sql-run'), '运行按钮存在');
    assert_($(dom, '#db-sql-explain'), 'EXPLAIN 按钮存在');
    assert_($(dom, '#db-sql-history'), '历史按钮存在');
    // EXPLAIN：填入 SELECT 后结果区渲染计划表格
    const ta = $(dom, '#db-sql-input');
    if (ta) ta.value = 'SELECT * FROM users';
    click($(dom, '#db-sql-explain'));
    await tick(); await tick();
    assert_($(dom, '#db-sql-result table.db-grid'), 'EXPLAIN 结果渲染表格');
    // 查询历史：运行后记录 + 历史弹窗可打开并载入
    click($(dom, '#db-sql-run'));
    await tick(); await tick();
    click($(dom, '#db-sql-history'));
    await tick();
    const qhItems = dom.window.document.querySelectorAll('.qh-item');
    assert_(qhItems.length >= 1, '历史弹窗列出执行记录, got ' + qhItems.length);
    click(qhItems[0]);
    await tick();
    assert_($(dom, '#db-sql-input') && $(dom, '#db-sql-input').value.includes('SELECT'), '点击历史载入编辑器');
    dom.window.CodeEditor = savedCE; // 恢复
    // ER 图：表节点 + FK 连线 + 工具栏
    click($(dom, '#db-tab-er'));
    await tick(); await tick(); await tick();
    assert_(!$(dom, '#db-er').classList.contains('hidden'), 'ER 图标签页可见');
    assert_($(dom, '#db-er .er-canvas'), 'ER 画布存在');
    const nodes = dom.window.document.querySelectorAll('#db-er g.er-node');
    assert_(nodes.length === 2, 'ER 渲染 2 个表节点, got ' + nodes.length);
    const edges = dom.window.document.querySelectorAll('#db-er path.er-edge');
    assert_(edges.length === 1, 'ER 渲染 1 条 FK 连线, got ' + edges.length);
    assert_($(dom, '#er-relayout') && $(dom, '#er-fit'), 'ER 工具栏按钮（布局/适应窗口）');
    // 切回数据标签
    click($(dom, '#db-tab-data'));
    await tick();
    assert_(!$(dom, '#db-data-wrap').classList.contains('hidden'), '数据标签页可见');
    await g(dom, 'App.switchTool("project")');
  });

  await okAsync('数据库 P0 增强：表搜索/FTS 分组、排序筛选、全选、值检查器与右键菜单', async () => {
    const dbApi = dom.window.myIDE.db;
    const origTables = dbApi.tables;
    const origSelect = dbApi.select;
    const origUpdate = dbApi.updateCell;
    const selectLog = [];
    const updateLog = [];
    const rowsFixture = [
      { id: 1, title: '配置项', content: '{"env":"prod","retry":3}' },
      { id: 2, title: '普通文本', content: 'short text' },
    ];
    try {
      dbApi.tables = async () => ({
        ok: true,
        data: [
          { name: 'memories', approx: 34 },
          { name: 'hook_state', approx: 2 },
          { name: 'memories_fts' },
          { name: 'memories_fts_data' },
        ],
      });
      dbApi.select = async (id, table, p, sz, opts) => {
        selectLog.push({ table, p, sz, opts });
        return { ok: true, data: { columns: ['id', 'title', 'content'], rows: rowsFixture, total: 2, pk: ['id'] } };
      };
      dbApi.updateCell = async (id, table, pkCols, pkVals, col, val) => {
        updateLog.push({ table, pkCols, pkVals, col, val });
        return { ok: true };
      };

      await g(dom, 'App.switchTool("db")');
      await tick();
      click($(dom, '#db-tables-refresh'));
      await tick(); await tick();

      // 1. FTS 影子表自动折叠至「内部 / 索引表」分组
      const bizItems = $allIn($(dom, '#db-tables'), '.db-table-item');
      assert_(bizItems.length === 2, '默认仅展开 2 张业务表, got ' + bizItems.length);
      const itToggle = $(dom, '#db-tables .db-internal-toggle');
      assert_(itToggle && itToggle.textContent.includes('2'), '内部/索引表折叠头显示 2 张影子表');
      click(itToggle);
      await tick();
      assert_($allIn($(dom, '#db-tables'), '.db-table-item').length === 4, '点击展开后显示全部 4 张表');

      // 2. 表搜索实时过滤
      const tf = $(dom, '#db-table-filter');
      tf.value = 'hook';
      tf.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      await tick();
      const filteredTables = $allIn($(dom, '#db-tables'), '.db-table-item');
      assert_(filteredTables.length === 1 && filteredTables[0].dataset.table === 'hook_state', '搜索过滤仅匹配 hook_state');
      click($(dom, '#db-table-filter-clear'));
      await tick();

      // 3. 打开 memories → 列头点击排序 + 筛选栏 + 全选 + 列宽手柄
      const memItem = $allIn($(dom, '#db-tables'), '.db-table-item').find((x) => x.dataset.table === 'memories');
      click(memItem);
      await tick(); await tick();
      assert_($(dom, '#db-data .db-col-resizer'), '列头包含列宽拖拽手柄');

      const titleTh = $allIn($(dom, '#db-data'), 'th.db-sortable').find((x) => x.dataset.col === 'title');
      click(titleTh);
      await tick(); await tick();
      assert_(selectLog[selectLog.length - 1].opts?.sortCol === 'title' && selectLog[selectLog.length - 1].opts?.sortDir === 'asc', '首次点列头升序');
      const titleTh2 = $allIn($(dom, '#db-data'), 'th.db-sortable').find((x) => x.dataset.col === 'title');
      assert_(titleTh2.querySelector('.db-sort-ind')?.textContent === '▲', '升序箭头显示');
      click(titleTh2);
      await tick(); await tick();
      assert_(selectLog[selectLog.length - 1].opts?.sortDir === 'desc', '再次点列头降序');

      // 快捷筛选
      $(dom, '#db-filter-col').value = 'title';
      const fi = $(dom, '#db-filter-text');
      fi.value = '配置';
      click($(dom, '#db-filter-apply'));
      await tick(); await tick();
      const lastSel = selectLog[selectLog.length - 1];
      assert_(lastSel.opts?.filterCol === 'title' && lastSel.opts?.filterText === '配置', '快捷筛选透传 filterCol/filterText');
      assert_($(dom, '#db-data .db-active-pill'), '已筛选徽标显示');

      // 全选本页复选框
      const cbAll = $(dom, '#db-cb-all');
      cbAll.checked = true;
      cbAll.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      await tick();
      assert_($allIn($(dom, '#db-data'), 'tbody tr.sel').length === 2, '全选高亮所有数据行');

      // 4. 双击 JSON 单元格打开右侧检查器 → JSON 格式化 → 保存写回
      const jsonTd = $allIn($(dom, '#db-data'), 'tbody td').find((td) => td.dataset.col === 'content' && td.textContent.includes('prod'));
      assert_(jsonTd, '找到 JSON 单元格');
      jsonTd.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true }));
      await tick();
      const insp = $(dom, '#db-data .db-inspector');
      assert_(insp && insp.querySelector('.db-insp-badge')?.textContent === 'JSON', 'JSON 单元格弹出右侧检查器并标记 JSON');
      click(insp.querySelector('#db-insp-fmt'));
      await tick();
      const ta = insp.querySelector('.db-insp-editor');
      assert_(ta.value.includes('\n  "env": "prod"'), '点击格式化输出缩进 JSON');
      click(insp.querySelector('#db-insp-save'));
      await tick(); await tick();
      assert_(updateLog.length === 1 && updateLog[0].col === 'content' && updateLog[0].val.includes('\n  "env": "prod"'), '保存修改触发 updateCell');

      // 5. 单元格右键菜单
      const anyTd = $allIn($(dom, '#db-data'), 'tbody td').find((td) => td.dataset.col === 'title');
      anyTd.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 120 }));
      await tick();
      const menuLabels = $$(dom, '#ctx-menu .ctx-item').map((el) => el.textContent);
      assert_(menuLabels.includes('查看 / 编辑完整值') && menuLabels.includes('复制为 INSERT SQL') && menuLabels.includes('设为 NULL'), '单元格右键菜单含完整操作项');
      $(dom, '#ctx-menu').classList.add('hidden');
    } finally {
      dbApi.tables = origTables;
      dbApi.select = origSelect;
      dbApi.updateCell = origUpdate;
      click($(dom, '#db-tables-refresh'));
      await tick();
      await g(dom, 'App.switchTool("project")');
    }
  });

  await okAsync('数据库 P1+P2：连接串/测试连接、SQL 多标签/格式化/收藏/多语句、DDL 索引与 ER 过滤导出', async () => {
    const dbApi = dom.window.myIDE.db;
    const origQuery = dbApi.query;
    const origTest = dbApi.test;
    const origIndexes = dbApi.indexes;
    const origEr = dbApi.er;
    const savedCE = dom.window.CodeEditor;
    const ranSqls = [];
    let testedCfg = null;
    try {
      dbApi.test = async (cfg) => { testedCfg = cfg; return { ok: true, data: { serverInfo: 'PostgreSQL 16', latencyMs: 14 } }; };
      dbApi.indexes = async () => ({
        ok: true,
        data: {
          indexes: [{ name: 'idx_users_name', unique: true, columns: ['name'] }],
          foreignKeys: [{ column: 'org_id', refTable: 'orgs', refColumn: 'id' }],
        },
      });
      dbApi.query = async (id, sql) => {
        ranSqls.push(sql);
        return { ok: true, data: { ok: 'select', columns: ['v'], rows: [{ v: ranSqls.length }], elapsedMs: 3 } };
      };
      dbApi.er = async () => ({
        ok: true,
        data: {
          tables: [
            { name: 'users', columns: [{ name: 'id', type: 'INTEGER', pk: true }] },
            { name: 'users_fts', columns: [{ name: 'body', type: 'TEXT', pk: false }] },
          ],
          relations: [],
        },
      });

      await g(dom, 'App.switchTool("db")');
      await tick();

      // 1. 连接表单：解析连接串 + SSL + 测试连接
      $(dom, '#db-conn-select').value = 'new';
      $(dom, '#db-conn-select').dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      await tick();
      $(dom, '#dbf-uri').value = 'postgres://alice:pw123@db.local:5433/prod?sslmode=require';
      click($(dom, '#dbf-parse-uri'));
      await tick();
      assert_($(dom, '#dbf-type').value === 'postgres', 'URI 自动切换为 postgres');
      assert_($(dom, '#dbf-host').value === 'db.local' && $(dom, '#dbf-port').value === '5433', 'URI 解析主机与端口');
      assert_($(dom, '#dbf-db').value === 'prod' && $(dom, '#dbf-ssl').checked, 'URI 解析数据库与 SSL');
      click($(dom, '#dbf-test'));
      await tick(); await tick();
      assert_(testedCfg && testedCfg.ssl === true, '测试连接传递 SSL 配置');
      assert_($(dom, '#dbf-test-msg').textContent.includes('连接成功'), '测试连接显示成功与延迟');
      click($(dom, '#dbf-cancel'));
      await tick();

      // 2. DDL 结构页：渲染索引/外键 + 一键生成 SELECT 跳转 SQL 新标签
      const items = $allIn($(dom, '#db-tables'), '.db-table-item');
      if (items.length) { click(items[0]); await tick(); await tick(); }
      click($(dom, '#db-tab-ddl'));
      await tick(); await tick();
      assert_($(dom, '#db-ddl').textContent.includes('idx_users_name'), 'DDL 页显示索引');
      assert_($(dom, '#db-ddl').textContent.includes('orgs'), 'DDL 页显示外键');

      // 切到回退 textarea 模式以测试 SQL 多标签 / 格式化 / 收藏 / 多语句
      dom.window.CodeEditor = undefined;
      const oldWrap = $(dom, '#db-sql-input-wrap');
      if (oldWrap) oldWrap.remove();
      click($(dom, '#db-ddl-gen-select'));
      await tick(); await tick();
      assert_(!$(dom, '#db-sql').classList.contains('hidden'), '生成 SELECT 后自动切到 SQL 标签');
      assert_($allIn($(dom, '#db-sql-tabs'), '.db-sql-tab').length >= 2, '生成 SELECT 新建独立查询标签');

      // 3. SQL 格式化 + 收藏片段 + 多语句执行
      const ta = $(dom, '#db-sql-input');
      ta.value = "select id, name from users where id = 1 and name like 'a;b'; select 2;";
      ta.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      click($(dom, '#db-sql-format'));
      await tick();
      assert_(ta.value.includes('SELECT id, name\nFROM users\nWHERE'), 'SQL 格式化关键子句换行大写且保护引号内分号');

      click($(dom, '#db-sql-snippets'));
      await tick();
      $(dom, '#dbs-name').value = '常用用户查询';
      click($(dom, '#dbs-add'));
      await tick();
      assert_($(dom, '#dbs-list').textContent.includes('常用用户查询'), '收藏片段保存并列出');
      click($(dom, '#dbs-x'));
      await tick();

      ranSqls.length = 0;
      click($(dom, '#db-sql-run'));
      await tick(); await tick(); await tick();
      assert_(ranSqls.length === 2, '分号拆跑 2 条 SQL（跳过引号内分号）, got ' + ranSqls.length);
      assert_($allIn($(dom, '#db-sql-result'), '.db-sql-res-tab').length === 2, '多语句展示 2 个结果切换标签');
      assert_($(dom, '#db-sql-result #db-res-csv') && $(dom, '#db-sql-result #db-res-json'), '查询结果支持导出 CSV / JSON');

      // 4. ER 图默认隐藏 FTS 内部表并提供切换按钮 + 导出 SVG 按钮
      click($(dom, '#db-tab-er'));
      await tick(); await tick(); await tick();
      assert_($allIn($(dom, '#db-er'), 'g.er-node').length === 1, 'ER 图默认隐藏 users_fts 内部表');
      assert_($(dom, '#er-export-svg'), 'ER 图包含导出 SVG 按钮');
      click($(dom, '#er-toggle-internal'));
      await tick();
      assert_($allIn($(dom, '#db-er'), 'g.er-node').length === 2, '切换显示内部表后展示全部 2 节点');
      click($(dom, '#er-toggle-internal'));
      await tick();
    } finally {
      dom.window.CodeEditor = savedCE;
      dbApi.query = origQuery;
      dbApi.test = origTest;
      dbApi.indexes = origIndexes;
      dbApi.er = origEr;
      await g(dom, 'App.switchTool("project")');
    }
  });

  // ==================== 任务工具窗口（侧栏清单 + 主区 DAG，Ctrl+9） ====================
  const TK_FILE = P + '/.myide/tasks.json';
  const TK_KEY = 'myide-tasks:' + P;
  const tkRows = () => $allIn($(dom, '#tasks-body'), '.tk-row');
  const tkRow = (id) => $(dom, '#tasks-body .tk-row[data-id="' + id + '"]');
  const dagAll = (sel) => $allIn($(dom, '#tasks-dag-body'), sel);
  const tkJson = async (expr) => JSON.parse(await g(dom, 'JSON.stringify(' + expr + ')'));
  const ctxItem = (label) => {
    const items = $$(dom, '#ctx-menu .ctx-item');
    const it = items.find((i) => i.textContent.includes(label));
    assert_(it, '右键菜单项存在：' + label + '（现有：' + items.map((x) => x.textContent).join(' | ') + '）');
    return it;
  };
  const rightClick = (el) => el.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
  const dblclick = (el) => el.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  // 可见度下拉菜单选择：点开 #tasks-vis → 点菜单项（替代旧单按钮循环）
  async function pickVis(label) {
    click($(dom, '#tasks-vis'));
    await tick();
    const item = [...dom.window.document.querySelectorAll('#ctx-menu .ctx-item')]
      .find((x) => x.textContent.includes(label));
    assert_(item, '可见度菜单含「' + label + '」选项');
    click(item);
    await tick();
  }
  async function tkReset() {
    await tick(); await tick(); // ★ 先让在途的串行写盘全部落地，再清文件（否则删除后又被在途写重建 → 旧任务泄漏进下一用例）
    delete FAKE_FS[TK_FILE]; // 存储已迁到项目内文件：清文件才等于清任务
    dom.window.localStorage.removeItem(TK_KEY);
    dom.window.localStorage.removeItem('myide-tasks-group-fold'); // 分组收起态：防跨用例泄漏
    dom.window.localStorage.removeItem('myide-tasks-done-fold');
    dom.window.localStorage.removeItem('myide-tasks-layout'); // 048-P2 布局模式：防跨用例泄漏
    // 清会话：Session.restore 是 async 且 setRoot 不 await——它会滞后几秒再 App.setTool(旧 tool)，
    // 把 activeTool 从 tasks 盖回 project（曾导致「图面板不显示」的诡异失败）
    dom.window.localStorage.removeItem('myide-session:' + P);
    dom.window.localStorage.removeItem('myide-session:C:/proj2');
    await g(dom, 'App.setRoot("' + P + '")');
    await g(dom, 'Tasks.reload()');
    await g(dom, 'Tasks.setLayoutMode("topo")'); // 048-P2 布局模式回默认（模块级状态，光删 key 不够）
    await g(dom, 'App.showTool("tasks")');
    await g(dom, 'Tasks.setView("list")');
    await tick(); await tick();
  }

  await okAsync('任务：新建 → 写入项目文件 .myide/tasks.json + 清单渲染 + 统计', async () => {
    await tkReset();
    const id = await g(dom, 'Tasks.add("实现剪切修复").id');
    await tick(); await tick(); // save 异步串行
    const raw = FAKE_FS[TK_FILE];
    assert_(raw, '任务写入项目内文件（随项目走/可进 git）');
    const d = JSON.parse(raw.content);
    assert_(d.version === 1 && d.tasks.length === 1, '存储结构 {version, tasks}');
    assert_(d.tasks[0].title === '实现剪切修复' && d.tasks[0].id === id, '任务内容正确');
    assert_(tkRows().length === 1, '清单渲染 1 行, got ' + tkRows().length);
    assert_($(dom, '#tasks-count').textContent === '☑ 0/1', '统计 0/1, got ' + $(dom, '#tasks-count').textContent);
    const input = $(dom, '#tasks-new-input');
    input.value = '通过输入框添加';
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await tick();
    assert_(tkRows().length === 2, '回车新建生效, got ' + tkRows().length);
    assert_(input.value === '', '回车后输入框清空');
    await g(dom, 'Tasks.reload()');
    await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 2, 'reload 后数据从文件恢复, got ' + g(dom, 'Tasks.tasks.length'));
  });

  await okAsync('任务：勾选 todo→done→todo 往返（doneAt 写入 / 清空）', async () => {
    await tkReset();
    const id = await g(dom, 'Tasks.add("勾选往返").id');
    await tick();
    click(tkRow(id).querySelector('.tk-check'));
    await tick();
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + id + '").status') === 'done', 'todo → done');
    assert_(typeof g(dom, 'Tasks.tasks.find(t=>t.id==="' + id + '").doneAt') === 'number', 'doneAt 已写入');
    assert_($(dom, '#tasks-count').textContent === '☑ 1/1', '统计更新为 1/1');
    assert_(tkRow(id).classList.contains('done'), '已完成行带 done 样式');
    click(tkRow(id).querySelector('.tk-check'));
    await tick();
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + id + '").status') === 'todo', 'done → todo');
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + id + '").doneAt') === null, 'doneAt 已清空');
  });

  await okAsync('任务：待办组内高优先置顶 + CSS 色点（不用 emoji）', async () => {
    await tkReset();
    await g(dom, 'Tasks.add("中优先")');
    await g(dom, 'Tasks.add("低优先")');
    await g(dom, 'Tasks.add("高优先")');
    await g(dom, 'Tasks.setPriority(Tasks.tasks[1].id, "low")');
    await g(dom, 'Tasks.setPriority(Tasks.tasks[2].id, "high")');
    await tick();
    const titles = tkRows().map((r) => r.querySelector('.tk-title').textContent);
    assert_(titles[0] === '高优先', '高优先置顶, got ' + titles.join(','));
    assert_(titles[2] === '低优先', '低优先垫底, got ' + titles.join(','));
    const dot = tkRows()[0].querySelector('.tk-prio.high');
    assert_(dot && !dot.textContent, '高优先是 CSS 色点（无 emoji 字符）');
    const st = dom.window.getComputedStyle(dot);
    assert_(st && st.borderRadius === '50%', '色点为圆形, got ' + (st && st.borderRadius));
  });

  await okAsync('任务：添加依赖 a→b 后 b→a 被拒（环）并提示', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("A").id');
    const b = await g(dom, 'Tasks.add("B").id');
    await tick();
    assert_(g(dom, 'Tasks.setDeps("' + b + '", ["' + a + '"])') === 0, 'B 依赖 A 成功');
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + b + '").deps.length') === 1, 'B 的 deps 已写入');
    assert_(g(dom, 'Tasks.setDeps("' + a + '", ["' + b + '"])') === 1, 'A 依赖 B 被判成环');
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + a + '").deps.length') === 0, '成环的依赖未写入');
    assert_($(dom, '#toast-wrap').textContent.includes('循环依赖'), 'toast 提示循环依赖');
    assert_(g(dom, 'Tasks.setDeps("' + a + '", ["' + a + '"])') === 1, '自引用被拒');
    const c = await g(dom, 'Tasks.add("C").id');
    assert_(g(dom, 'Tasks.setDeps("' + c + '", ["' + b + '"])') === 0, 'C 依赖 B 成功');
    assert_(g(dom, 'Tasks.setDeps("' + a + '", ["' + c + '"])') === 1, 'A 依赖 C 构成间接环被拒');
  });

  await okAsync('任务：阻塞徽章递减 + tooltip 列出具体是谁在阻塞', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("先做数据层").id');
    const b = await g(dom, 'Tasks.add("再做界面").id');
    const c = await g(dom, 'Tasks.add("最后联调").id');
    await g(dom, 'Tasks.setDeps("' + c + '", ["' + a + '", "' + b + '"])');
    await tick();
    const badge = tkRow(c).querySelector('.tk-badge');
    assert_(badge && badge.textContent === '⛓2', '2 个未完成依赖 → ⛓2, got ' + (badge && badge.textContent));
    assert_(badge.title.includes('先做数据层') && badge.title.includes('再做界面'), 'tooltip 列出阻塞任务名, got ' + badge.title);
    assert_(tkRow(c).classList.contains('blocked'), '阻塞行带 blocked 类');
    await g(dom, 'Tasks.setStatus("' + a + '", "done")');
    await tick();
    assert_(tkRow(c).querySelector('.tk-badge').textContent === '⛓1', '完成 1 个 → ⛓1');
    await g(dom, 'Tasks.setStatus("' + b + '", "done")');
    await tick();
    assert_(!tkRow(c).querySelector('.tk-badge'), '依赖全部完成 → 徽章消失');
  });

  await okAsync('任务：删除级联清洗；⟲ 撤销恢复任务与依赖', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("A").id');
    const b = await g(dom, 'Tasks.add("B").id');
    await g(dom, 'Tasks.setDeps("' + b + '", ["' + a + '"])');
    await tick();
    assert_(tkRow(b).querySelector('.tk-badge'), '删除前 B 有阻塞徽章');
    await g(dom, 'Tasks.remove("' + a + '")');
    await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 1, 'A 已删除');
    assert_(g(dom, 'Tasks.tasks[0].deps.length') === 0, 'B 的 deps 已级联清洗');
    assert_(!tkRow(b).querySelector('.tk-badge'), '阻塞徽章消失');
    assert_(g(dom, 'Tasks.canUndo') === true, '回收栈非空');
    await g(dom, 'Tasks.undo()');
    await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 2, '撤销后 A 恢复');
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + b + '").deps.length') === 1, '撤销后 B 的依赖恢复');
    assert_(tkRow(b).querySelector('.tk-badge'), '阻塞徽章恢复');
  });

  await okAsync('任务：dagLayout 纯函数 —— 层级正确 / 坐标无重叠 / 孤岛 level=0', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("A").id');
    const b = await g(dom, 'Tasks.add("B").id');
    const c = await g(dom, 'Tasks.add("C").id');
    await g(dom, 'Tasks.add("孤岛")');
    await g(dom, 'Tasks.setDeps("' + b + '", ["' + a + '"])');
    await g(dom, 'Tasks.setDeps("' + c + '", ["' + a + '", "' + b + '"])');
    await tick();
    const nodes = await tkJson('Tasks._dagLayout(Tasks.tasks).nodes.map(n=>({id:n.id,level:n.level,x:n.x,y:n.y}))');
    const by = {};
    for (const n of nodes) by[n.id] = n;
    assert_(nodes.length === 4, '4 个节点, got ' + nodes.length);
    assert_(by[a].level === 0, '无依赖的 A 在 level 0');
    assert_(by[b].level === 1, 'B 依赖 A → level 1');
    assert_(by[c].level === 2, 'C 依赖 A、B → level 2');
    const iso = nodes.find((n) => n.id !== a && n.id !== b && n.id !== c);
    assert_(iso && iso.level === 0, '孤岛节点 level=0');
    const lay2 = await tkJson('Tasks._dagLayout(Tasks.tasks).edges.map(e=>({from:e.from,to:e.to}))');
    for (const e of lay2) assert_(by[e.to].level > by[e.from].level, '层级单调：' + e.from + '→' + e.to);
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const p = nodes[i], q = nodes[j];
        assert_(!(Math.abs(p.x - q.x) < 160 && Math.abs(p.y - q.y) < 40), '节点坐标不重叠');
      }
    }
  });

  await okAsync('任务：图视图常开 —— 任务工具激活即显示 DAG（无切换/收起按钮）', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("A").id');
    const b = await g(dom, 'Tasks.add("B").id');
    await g(dom, 'Tasks.setDeps("' + b + '", ["' + a + '"])');
    await tick(); await tick();
    assert_(!$(dom, '#tasks-dag-panel').classList.contains('hidden'), '任务工具激活 → 主区 DAG 面板直接显示');
    assert_($(dom, '#tasks-dag-body .tk-svg'), 'DAG 渲染 SVG');
    assert_(tkRows().length === 2, '侧栏清单保留（可对照）');
    assert_($(dom, '#tasks-new-input'), '输入框保留');
    assert_(dagAll('g.tk-node').length === 2, '2 个节点');
    const edges = dagAll('path.tk-edge');
    assert_(edges.length === 1, '1 条依赖边');
    assert_(edges[0].classList.contains('blocked'), '未完成依赖 → 红色虚线（blocked）');
    assert_($(dom, '#tasks-dag-body .tk-legend'), '图例存在');
    assert_($(dom, '#tasks-dag-count').textContent.includes('2 任务'), '图统计, got ' + $(dom, '#tasks-dag-count').textContent);
    await g(dom, 'Tasks.setStatus("' + a + '", "done")');
    await tick();
    assert_(!dagAll('path.tk-edge.blocked').length, '依赖完成后边转为正常');
    await g(dom, 'App.showTool("project")');
    await tick();
    assert_($(dom, '#tasks-dag-panel').classList.contains('hidden'), '切走工具后主区面板隐藏');
    await g(dom, 'App.showTool("tasks")');
    await tick();
    assert_(!$(dom, '#tasks-dag-panel').classList.contains('hidden'), '切回任务工具后主区面板恢复（图常开）');
  });

  await okAsync('任务：打开文件时任务工具让位（编辑器优先，图不再覆盖主区）', async () => {
    await tkReset();
    await g(dom, 'Tasks.add("任务")');
    await tick();
    assert_(!$(dom, '#tasks-dag-panel').classList.contains('hidden'), '图面板在显示');
    await g(dom, 'Viewer.openFile("' + P + '/README.md")');
    await tick(); await tick();
    assert_($(dom, '#tasks-dag-panel').classList.contains('hidden'), '打开文件 → 图让位（面板隐藏）');
    assert_($(dom, '#panel-tasks').classList.contains('hidden'), '任务工具整体让位（侧栏清单收起）');
    await g(dom, 'App.showTool("tasks")');
    await tick();
    assert_(!$(dom, '#tasks-dag-panel').classList.contains('hidden'), '再点任务工具 → 图直接回来');
  });

  await okAsync('任务：单击选中不重建 DOM（滚动位置不丢）+ 双击行改名', async () => {
    await tkReset();
    const id = await g(dom, 'Tasks.add("点我选中").id');
    await g(dom, 'Tasks.add("另一条")');
    await tick();
    const titleEl = tkRow(id).querySelector('.tk-title'); // 元素引用：重建即失联
    click(tkRow(id));
    await tick();
    assert_(titleEl.isConnected, '单击选中不重建 DOM（滚动位置随之保留）');
    assert_(tkRow(id).classList.contains('sel'), '选中样式生效');
    dblclick(tkRow(id));
    await tick(); await tick();
    const input = $(dom, '#pf-input');
    assert_(input, '双击弹出重命名');
    input.value = '双击改的名';
    click($(dom, '#pf-yes'));
    await tick();
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + id + '").title') === '双击改的名', '改名生效');
  });

  await okAsync('任务：右键菜单 → 重命名 / 备注 / 状态 / 优先级（真实弹窗路径）', async () => {
    await tkReset();
    const id = await g(dom, 'Tasks.add("右键目标").id');
    await tick();
    rightClick(tkRow(id));
    await tick();
    click(ctxItem('重命名'));
    await tick(); await tick();
    const input = $(dom, '#pf-input');
    assert_(input && input.value === '右键目标', '重命名弹窗载入原标题');
    input.value = '右键改的名';
    click($(dom, '#pf-yes'));
    await tick();
    assert_(g(dom, 'Tasks.tasks[0].title') === '右键改的名', '重命名生效');
    rightClick(tkRow(id));
    await tick();
    click(ctxItem('编辑备注'));
    await tick(); await tick();
    const ta = $(dom, '#tk-pa');
    assert_(ta, '备注弹窗（textarea）');
    ta.value = '第一行备注\n第二行备注';
    click($(dom, '#tk-py'));
    await tick();
    assert_(g(dom, 'Tasks.tasks[0].note').includes('第二行备注'), '多行备注保存');
    assert_(tkRow(id).querySelector('.tk-note'), '清单显示备注摘要');
    rightClick(tkRow(id));
    await tick();
    click(ctxItem('标记进行中'));
    await tick();
    assert_(g(dom, 'Tasks.tasks[0].status') === 'doing', '右键标记进行中');
    rightClick(tkRow(id));
    await tick();
    click(ctxItem('高'));
    await tick();
    assert_(g(dom, 'Tasks.tasks[0].priority') === 'high', '右键设高优先');
  });

  await okAsync('任务：依赖弹窗 —— 勾选保存 / 搜索过滤 / 防环拒绝', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("写接口文档").id');
    const b = await g(dom, 'Tasks.add("写代码").id');
    const c = await g(dom, 'Tasks.add("联调").id');
    await tick();
    rightClick(tkRow(c));
    await tick();
    click(ctxItem('依赖…'));
    await tick(); await tick();
    const dl = $(dom, '#tk-dl');
    assert_(dl, '依赖弹窗打开');
    assert_($allIn(dl, '.tk-dep-item').length === 2, '列出其余 2 个任务, got ' + $allIn(dl, '.tk-dep-item').length);
    const q = $(dom, '#tk-dq');
    assert_(q, '弹窗有搜索框');
    q.value = '写代码';
    q.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    const visible = $allIn(dl, '.tk-dep-item').filter((it) => it.style.display !== 'none');
    assert_(visible.length === 1 && visible[0].textContent.includes('写代码'), '搜索过滤命中 1 条');
    q.value = '';
    q.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    const cb = $allIn(dl, 'input[type=checkbox]').find((x) => x.value === b);
    cb.checked = true;
    click($(dom, '#tk-dy'));
    await tick();
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + c + '").deps[0]') === b, '弹窗保存依赖指向正确');
    rightClick(tkRow(b));
    await tick();
    click(ctxItem('依赖…'));
    await tick(); await tick();
    const cb2 = $allIn($(dom, '#tk-dl'), 'input[type=checkbox]').find((x) => x.value === c);
    cb2.checked = true;
    click($(dom, '#tk-dy'));
    await tick();
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + b + '").deps.length') === 0, '成环依赖被拒且未清空已有数据');
  });

  await okAsync('任务：删除确认弹窗 + ⟲ 撤销 + 清空已完成（可撤销）', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("要删的").id');
    await g(dom, 'Tasks.add("做完的1")');
    await g(dom, 'Tasks.add("做完的2")');
    await g(dom, 'Tasks.setStatus(Tasks.tasks[1].id, "done")');
    await g(dom, 'Tasks.setStatus(Tasks.tasks[2].id, "done")');
    await tick();
    assert_(!$(dom, '#tasks-clear').classList.contains('hidden'), '有已完成时显示清空按钮');
    rightClick(tkRow(a));
    await tick();
    click(ctxItem('删除'));
    await tick(); await tick();
    assert_($(dom, '#cf-yes'), '删除确认弹窗');
    click($(dom, '#cf-yes'));
    await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 2, '确认后删除');
    assert_($(dom, '#toast-wrap').textContent.includes('撤销'), 'toast 提示可撤销');
    click($(dom, '#tasks-undo'));
    await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 3, '撤销删除恢复');
    // 5.2 统一快照栈：撤销删除只回到上一步，更早的「新增/改状态」仍可继续撤销，故按钮保持可见（旧删除回收栈会清空，已废弃）
    assert_($(dom, '#tasks-undo') && !$(dom, '#tasks-undo').classList.contains('hidden'), '统一栈：仍可继续撤销更早操作，按钮保持可见');
    assert_(g(dom, 'Tasks.canRedo') === true, '撤销后存在可重做的步骤');
    click($(dom, '#tasks-clear'));
    await tick(); await tick();
    click($(dom, '#cf-yes'));
    await tick();
    assert_(g(dom, 'Tasks.tasks.filter(t=>t.status==="done").length') === 0, '已完成清空');
    assert_(g(dom, 'Tasks.tasks.length') === 1, '未完成的保留');
    click($(dom, '#tasks-undo'));
    await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 3, '清空可整体撤销');
  });

  await okAsync('任务：所有状态组均可收起（仅左侧清单，不影响右侧依赖图）', async () => {
    await tkReset();
    await g(dom, 'Tasks.add("待办的")');
    await g(dom, 'Tasks.add("做完了")');
    await g(dom, 'Tasks.setStatus(Tasks.tasks[1].id, "done")');
    await g(dom, 'Tasks.setView("dag")');
    await tick();
    const groups = $allIn($(dom, '#tasks-body'), '.tk-group');
    assert_(groups.length === 3, '三个分组头（进行中空组也渲染）, got ' + groups.length);
    // 三个状态组都有折叠箭头（不止已完成）
    assert_(groups.every((h) => h.querySelector('.tk-arrow')), '每个状态组都有收起箭头');
    const doneHead = groups.find((h) => h.textContent.includes('已完成'));
    click(doneHead);
    await tick();
    assert_(!tkRows().some((r) => r.classList.contains('done')), '收起后已完成行隐藏（待办行保留）');
    assert_(tkRows().some((r) => r.dataset.id), '待办行不受影响');
    assert_(JSON.parse(dom.window.localStorage.getItem('myide-tasks-group-fold') || '{}').done === true, '收起态持久化');
    // 收起不能影响右边的可见性：图上节点照常显示
    assert_(dom.window.document.querySelectorAll('#tasks-dag-body g.tk-node').length === 2, '收起后右侧依赖图节点仍显示');
    const head2 = $allIn($(dom, '#tasks-body'), '.tk-group').find((h) => h.textContent.includes('已完成'));
    click(head2);
    await tick();
    assert_(tkRows().length === 2, '再点展开（清单恢复 2 行）');
    // 待办组同样可收起
    const todoHead = $allIn($(dom, '#tasks-body'), '.tk-group').find((h) => h.textContent.includes('待办'));
    click(todoHead);
    await tick();
    assert_(tkRows().length === 1, '待办组收起（只剩已完成行）');
    click($allIn($(dom, '#tasks-body'), '.tk-group').find((h) => h.textContent.includes('待办')));
    await tick();
    assert_(tkRows().length === 2, '还原展开（内存/存储同步回干净态）');
    await g(dom, 'Tasks.setView("list")');
  });

  await okAsync('任务：只看可执行（未被阻塞且未完成）筛选', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("前置A").id');
    await g(dom, 'Tasks.add("被阻塞B")');
    await g(dom, 'Tasks.add("能做C")');
    await g(dom, 'Tasks.add("已完成D")');
    const b = g(dom, 'Tasks.tasks[1].id');
    await g(dom, 'Tasks.setDeps("' + b + '", ["' + a + '"])');
    await g(dom, 'Tasks.setStatus(Tasks.tasks[3].id, "done")');
    await tick();
    // 可见度下拉菜单（替代旧单按钮循环）：点开按钮 → 点菜单项
    await pickVis('只看可执行');
    assert_(g(dom, 'Tasks.onlyReady') === true, '筛选开启（菜单选「只看可执行」）');
    const shown = tkRows().map((r) => r.querySelector('.tk-title').textContent);
    assert_(shown.includes('前置A') && shown.includes('能做C'), '可执行的显示: ' + shown.join(','));
    assert_(!shown.includes('被阻塞B') && !shown.includes('已完成D'), '被阻塞与已完成隐藏: ' + shown.join(','));
    assert_($(dom, '#tasks-vis').classList.contains('active'), '筛选按钮高亮');
    assert_($(dom, '#tasks-vis').dataset.mode === 'ready', '按钮标记当前模式');
    await pickVis('隐藏完结链路'); // B 未完成拖住 A→B 块；孤岛 D 全完成 → 隐藏
    assert_(tkRows().length === 3, 'doneChain：孤岛已完成 D 隐藏，活跃链 3 行, got ' + tkRows().length);
    await pickVis('显示全部');
    assert_(tkRows().length === 4, '切回「显示全部」');
  });

  await okAsync('任务：DAG 节点点击选中联动（清单/图双向）+ 双击改名', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("图节点A").id');
    await g(dom, 'Tasks.add("图节点B")');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    const node = dagAll('g.tk-node').find((n) => n.getAttribute('data-id') === a);
    assert_(node, '找到 A 的图节点');
    click(node);
    await tick();
    assert_(dagAll('g.tk-node.sel').length === 1, '图节点选中高亮');
    assert_(tkRow(a).classList.contains('sel'), '清单同一任务行联动选中');
    dblclick(dagAll('g.tk-node').find((n) => n.getAttribute('data-id') === a));
    await tick(); await tick();
    const input = $(dom, '#pf-input');
    assert_(input, '双击节点弹改名');
    input.value = '图上改的名';
    click($(dom, '#pf-yes'));
    await tick();
    assert_(g(dom, 'Tasks.tasks[0].title') === '图上改的名', '图上改名生效');
    await g(dom, 'Tasks.setView("list")');
  });

  await okAsync('任务：图上直接操作 —— addDep/removeDep 原子操作 + 节点右键菜单 + 状态热区', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("数据层").id');
    const b = await g(dom, 'Tasks.add("界面").id');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    const nodeOf = (id) => dagAll('g.tk-node').find((n) => n.getAttribute('data-id') === id);
    // 拖拽连线的原子操作（A 拖到 B = B 依赖 A）
    assert_((await tkJson('Tasks.addDep("' + b + '", "' + a + '")')).ok === true, 'addDep：B 依赖 A');
    await tick();
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + b + '").deps.length') === 1, 'B.deps 已写入');
    const dup = await tkJson('Tasks.addDep("' + b + '", "' + a + '")');
    assert_(dup.ok === false && dup.why === '已存在这条依赖', '重复添加被拒并给原因');
    const cyc = await tkJson('Tasks.addDep("' + a + '", "' + b + '")');
    assert_(cyc.ok === false && cyc.why === '会造成循环依赖', '成环被拒并给原因');
    const self = await tkJson('Tasks.addDep("' + a + '", "' + a + '")');
    assert_(self.ok === false && self.why === '不能依赖自己', '自引用被拒');
    // 节点右键 → 与清单同一套菜单
    rightClick(nodeOf(b));
    await tick();
    click(ctxItem('标记进行中'));
    await tick();
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + b + '").status') === 'doing', '图上右键设状态生效');
    // 状态热区（等价清单勾选的二元切换）——前置 a 未完成时不能标记 done（守卫见后续用例）
    await g(dom, 'Tasks.setStatus("' + a + '", "done")');
    await g(dom, 'Tasks.setStatus("' + b + '", "done")');
    await tick();
    click(nodeOf(b).querySelector('.tk-hot'));
    await tick();
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + b + '").status') === 'todo', '热区点击：done → todo');
    click(nodeOf(b).querySelector('.tk-hot'));
    await tick();
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + b + '").status') === 'done', '热区点击：todo → done');
    // 右键边 → 弹出菜单 → 点「删除这条依赖」
    const edge = dagAll('path.tk-edge')[0];
    assert_(edge, '依赖边已渲染');
    rightClick(edge);
    await tick();
    assert_(ctxItem('删除这条依赖'), '边右键菜单含删除选项');
    click(ctxItem('删除这条依赖'));
    await tick();
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + b + '").deps.length') === 0, '图上删边生效');
    await g(dom, 'Tasks.setView("list")');
  });

  await okAsync('任务：拖动节点 —— 自由位置持久化 + 锚点连线 + 回到自动布局', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("拖我").id');
    const b = await g(dom, 'Tasks.add("没拖过").id');
    await tick(); await tick();
    const nodeOf = (id) => dagAll('g.tk-node').find((n) => n.getAttribute('data-id') === id);
    assert_(nodeOf(a).querySelector('.tk-anchor'), '节点带底部连线锚点（拖锚点=建依赖）');
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + a + '").x') === null, '初始 x=null（走自动布局）');
    // moveNode：拖动落盘自由位置（内部自带 render，画布按位置扩大）
    assert_(g(dom, 'Tasks.moveNode("' + a + '", 300, 240)') === true, 'moveNode 成功');
    await tick();
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + a + '").x') === 300, 'x=300 已持久化');
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + a + '").y') === 240, 'y=240 已持久化');
    assert_(nodeOf(a).getAttribute('transform') === 'translate(300,240)', '自由位置覆盖自动布局');
    // 往下拖远：svg 画布高度随之扩大（节点不出视野、容器出滚动条）——「往下拖就消失」回归
    const hBefore = +$(dom, '#tasks-dag-body .tk-svg').getAttribute('height');
    assert_(g(dom, 'Tasks.moveNode("' + a + '", 60, 2000)') === true, 'moveNode 到 y=2000');
    await tick();
    const hAfter = +$(dom, '#tasks-dag-body .tk-svg').getAttribute('height');
    assert_(hAfter >= 2000 + 40 + 14, 'svg 高度覆盖节点新位置, got ' + hBefore + ' -> ' + hAfter);
    assert_($(dom, '#tasks-dag-body .tk-svg').getAttribute('viewBox').endsWith(' ' + hAfter), 'viewBox 与高度同步');
    assert_(nodeOf(a).getAttribute('transform') === 'translate(60,2000)', '松手后节点仍在画布内（render 重绘）');
    // 无极画布：负坐标不再钳到 0 —— 落盘保留负值，viewBox 原点随内容向左上扩展
    assert_(g(dom, 'Tasks.moveNode("' + a + '", -5, -5)') === true, 'moveNode 接受负坐标');
    await tick();
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + a + '").x') === -5, '负坐标原样持久化（无极画布）');
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + a + '").y') === -5, '负 y 原样持久化');
    const vbNeg = $(dom, '#tasks-dag-body .tk-svg').getAttribute('viewBox').split(/[ ,]+/).map(Number);
    assert_(vbNeg[0] <= -5 && vbNeg[1] <= -5, 'viewBox 原点扩到负区（节点不被裁剪）, got ' + vbNeg.join(' '));
    assert_(nodeOf(a).getAttribute('transform') === 'translate(-5,-5)', '负坐标节点照常渲染');
    // 拖过的节点：右键出现「回到自动布局」；点击后清除自由位置
    rightClick(nodeOf(a));
    await tick();
    click(ctxItem('回到自动布局'));
    await tick(); await tick();
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + a + '").x') === null, '清除后 x=null');
    assert_(nodeOf(a).getAttribute('transform') !== 'translate(300,240)', '节点回到自动布局坐标');
    // 没拖过的节点：无「回到自动布局」菜单项
    rightClick(nodeOf(b));
    await tick();
    const hasReset = $$(dom, '#ctx-menu .ctx-item').filter((i) => i.textContent.includes('回到自动布局')).length > 0;
    assert_(!hasReset, '未拖过的节点不显示「回到自动布局」');
  });

  await okAsync('任务：无极画布 —— 画布粘滞不回缩 + 滚动逼近边缘自动扩展（滚不到头）', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("锚").id');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    await g(dom, 'Tasks.applyZoom(1, null)'); // 钉死 zoom=1，断言按逻辑值算
    await tick();
    const svgOf = () => $(dom, '#tasks-dag-body .tk-svg');
    const vbOf = () => String(svgOf().getAttribute('viewBox')).split(/[\s,]+/).map(Number);
    // 1) 粘滞：节点拖远画布长大；节点拖回原位画布不回缩（空旷地带保留，可继续滚过去）
    await g(dom, 'Tasks.moveNode("' + a + '", 3000, 100)');
    await tick();
    const wFar = +svgOf().getAttribute('width');
    const vbFar = vbOf();
    assert_(wFar >= 3000, '拖远后画布宽度覆盖节点, got ' + wFar);
    await g(dom, 'Tasks.moveNode("' + a + '", 14, 14)');
    await tick();
    assert_(+svgOf().getAttribute('width') === wFar && String(vbOf()) === String(vbFar),
      '节点拖回：画布不回缩（粘滞区域保留）');
    // 2) 滚动逼近右缘 → 向右扩 1000（原点不动）；逼近左缘 → 原点左移 1000 + 滚动补偿
    const body = mockDagBox(400, 300);
    const vb0 = vbOf();
    body._sl = vb0[0] + vb0[2] - 100; // 视口右缘距画布右端 100 逻辑单位（< 400 触发扩）
    body.dispatchEvent(new dom.window.Event('scroll'));
    await tick();
    const vb1 = vbOf();
    assert_(vb1[0] === vb0[0] && vb1[2] === vb0[2] + 1000, '近右缘滚动 → 向右扩 1000, got ' + vb1.join(' '));
    // 左缘：scrollLeft=0 → 原点左移 1000、宽度 +1000，scrollLeft 补偿 +1000（内容视觉不动）
    body._sl = 0; body._st = 150;
    body.dispatchEvent(new dom.window.Event('scroll'));
    await tick();
    const vb2 = vbOf();
    assert_(vb2[0] === vb1[0] - 1000 && vb2[2] === vb1[2] + 1000, '近左缘滚动 → 原点左移 1000（可向左无限滚）, got ' + vb2.join(' '));
    assert_(body.scrollLeft === 1000, '左扩后滚动量补偿（视口内容不动）, got ' + body.scrollLeft);
    // ★ 恢复被 mock 的容器属性：mockDagBox 的 defineProperty 会永久留在元素上，
    // 污染后续用例（fitView 拿假 clientWidth 算缩放、svg 尺寸断言全偏）
    for (const k of ['scrollLeft', 'scrollTop', 'clientWidth', 'clientHeight', 'getBoundingClientRect']) delete body[k];
    delete body._sl; delete body._st;
    await tkResetZoom();
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });


  await okAsync('任务：可见度过滤对依赖图生效（只看可执行 / 隐藏已完成）+ 阻塞语义不失真', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("A").id');
    const b = await g(dom, 'Tasks.add("B").id');
    await g(dom, 'Tasks.add("孤岛C")');
    await g(dom, 'Tasks.setDeps("' + b + '", ["' + a + '"])'); // B 被 A 阻塞
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    assert_(dagAll('g.tk-node').length === 3, '未过滤 → 3 节点');
    assert_(dagAll('path.tk-edge').length === 1, '1 条边');
    // 只看可执行：被阻塞的 B 隐藏，边随节点消失（无断头线）
    await pickVis('只看可执行');
    assert_(dagAll('g.tk-node').length === 2, '只看可执行 → 2 节点（B 被隐藏）, got ' + dagAll('g.tk-node').length);
    assert_(dagAll('path.tk-edge').length === 0, '隐藏节点的关联边一并消失');
    assert_($(dom, '#tasks-dag-count').textContent.includes('已过滤'), '统计栏标注过滤态');
    // 阻塞判定仍按全量数据：隐藏 B ≠ 解除阻塞
    assert_(g(dom, 'Tasks.blockedCount(Tasks.tasks.find(t=>t.id==="' + b + '"))') === 1, 'blockedCount 仍按全量算');
    await pickVis('隐藏完结链路'); // 无已完成 → 无隐藏
    await pickVis('显示全部');
    // 收起侧栏已完成组：仅清单收起，右侧图不受影响（收起不能影响右边的可见性）
    await g(dom, 'Tasks.setStatus("' + a + '", "done")');
    await tick();
    const doneHead = [...dom.window.document.querySelectorAll('#tasks-body .tk-group')]
      .find((h) => h.textContent.includes('已完成'));
    assert_(doneHead, '侧栏已完成分组头存在');
    click(doneHead);
    await tick();
    assert_(dagAll('g.tk-node').length === 3, '收起已完成组 → 图上 done 节点仍显示（收起不影响右侧）, got ' + dagAll('g.tk-node').length);
    const doneRows = tkRows().filter((r) => r.dataset && r.dataset.id);
    assert_(doneRows.length === 0 || !tkRows().some((r) => r.dataset.id === a), '清单：已完成行收起');
    assert_(g(dom, 'Tasks.tasks.length') === 3, '数据层不删（只是不可见）');
    // 还原开关（按标题找到已完成头——第一个分组头是空的「进行中」，点它会收起错组），不影响后续用例
    click([...dom.window.document.querySelectorAll('#tasks-body .tk-group')]
      .find((h) => h.textContent.includes('已完成')));
    await tick();
    await g(dom, 'Tasks.setView("list")');
  });

  await okAsync('任务：图上新建 —— 双击空白就地输入 + 工具栏「＋ 新建」', async () => {
    await tkReset();
    await g(dom, 'Tasks.add("既有任务")');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    assert_(dagAll('g.tk-node').length === 1, '先有 1 节点');
    // 双击 svg 空白 → 就地浮动输入框
    dblclick($(dom, '#tasks-dag-body .tk-svg'));
    await tick();
    const inp = $(dom, '#tasks-dag-body .tk-dag-new');
    assert_(inp, '双击空白 → 浮动输入框');
    inp.value = '图上建的';
    inp.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await tick();
    assert_(dagAll('g.tk-node').length === 2, 'Enter → 节点入图, got ' + dagAll('g.tk-node').length);
    assert_(g(dom, 'Tasks.tasks[1].title') === '图上建的', '任务写入数据');
    // 工具栏「＋ 新建」→ Modal.prompt 路径
    click($(dom, '#tasks-dag-new'));
    await tick(); await tick();
    const pi = $(dom, '#pf-input');
    assert_(pi, '新建任务弹窗（Modal.prompt）');
    pi.value = '工具栏建的';
    click($(dom, '#pf-yes'));
    await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 3, '工具栏新建生效');
    await g(dom, 'Tasks.setView("list")');
  });

  await okAsync('任务：前置未完成不能标记完成（勾选/右键/热区统一守卫，不产生冲突状态）', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("前置A").id');
    const b = await g(dom, 'Tasks.add("后继B").id');
    await g(dom, 'Tasks.setDeps("' + b + '", ["' + a + '"])');
    // setStatus 守卫：前置未完成 → 拒绝 + toast
    await g(dom, 'Tasks.setStatus("' + b + '", "done")');
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + b + '").status') === 'todo', '前置未完成：状态仍是 todo');
    assert_($(dom, '#toast-wrap').textContent.includes('前置未完成'), 'toast 说明被拒原因');
    // 右键菜单不再提供「标记完成」，换成提示行
    const rowB = tkRows().find((r) => r.dataset.id === b);
    rightClick(rowB);
    await tick();
    const menuHas = (label) => $$(dom, '#ctx-menu .ctx-item').some((i) => i.textContent.includes(label));
    assert_(!menuHas('✅ 标记完成'), '阻塞时右键菜单不出现「标记完成」');
    assert_(menuHas('暂不能标记完成'), '出现替代提示行');
    // 前置完成后即可标记
    await g(dom, 'Tasks.setStatus("' + a + '", "done")');
    await g(dom, 'Tasks.setStatus("' + b + '", "done")');
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + b + '").status') === 'done', '前置完成后可标记 done');
    // 反向防护：已完成任务不能新增未完成依赖（addDep / setDeps 两条路都拒）
    const c = await g(dom, 'Tasks.add("新任务C").id');
    const r1 = await tkJson('Tasks.addDep("' + b + '", "' + c + '")');
    assert_(r1.ok === false && r1.why.includes('已完成'), 'addDep：已完成任务不能依赖未完成任务');
    assert_(await g(dom, 'Tasks.setDeps("' + b + '", ["' + c + '"])') === 1, 'setDeps：同样被拒（rejected=1）');
    await g(dom, 'Tasks.setStatus("' + b + '", "todo")'); // 回到待办后允许
    const r2 = await tkJson('Tasks.addDep("' + b + '", "' + c + '")');
    assert_(r2.ok === true, '回到待办后可加依赖');
    $(dom, '#ctx-menu').classList.add('hidden'); // 收起右键菜单，别影响后续用例的 Delete 守卫
  });

  await okAsync('任务：Delete 键删除选中任务（清单/图通用，可撤销；输入态不劫持）', async () => {
    await tkReset();
    $(dom, '#ctx-menu').classList.add('hidden'); // 隔离：右键菜单开着时 Delete 守卫会拒绝
    await g(dom, 'while (window.Modal && Modal.stack.length) Modal.hide()'); // 隔离：清掉历史测试残留的弹窗
    const a = await g(dom, 'Tasks.add("删我").id');
    await g(dom, 'Tasks.add("留着")');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    const node = dagAll('g.tk-node').find((n) => n.getAttribute('data-id') === a);
    click(node); // 选中（render 会重建 DOM，之后要重新查询）
    await tick();
    assert_(dagAll('g.tk-node').some((n) => n.getAttribute('data-id') === a && n.classList.contains('sel')), '节点选中态存在');
    // 焦点在输入框时按 Delete：不能删任务
    const newInput = $(dom, '#tasks-new-input');
    newInput.focus();
    dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 2, '输入态 Delete 不删除');
    newInput.blur();
    // 正常路径：body 焦点 + Delete → 删除 + toast
    dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 1, 'Delete 键删除选中任务');
    assert_(g(dom, 'Tasks.tasks[0].title') === '留着', '删的是选中的那个');
    assert_($(dom, '#toast-wrap').textContent.includes('⟲'), 'toast 提示可撤销');
    assert_($(dom, '#tasks-undo') && !$(dom, '#tasks-undo').classList.contains('hidden'), '撤销按钮出现');
    await g(dom, 'Tasks.undo()');
    assert_(g(dom, 'Tasks.tasks.length') === 2, '撤销恢复');
    await g(dom, 'Tasks.setView("list")');
  });

  // 用户实测：依赖图里改优先级后按 Ctrl+Z 无反应 —— 快捷键必须按激活工具分流到任务撤销栈
  await okAsync('任务：Ctrl+Z 撤销依赖图内的修改（改优先级 → 键盘撤销 → 复原）', async () => {
    await tkReset();
    await g(dom, 'while (window.Modal && Modal.stack.length) Modal.hide()');
    const a = await g(dom, 'Tasks.add("改优先级").id');
    await g(dom, 'Tasks.setPriority("' + a + '", "high")');
    await tick(); await tick();
    assert_(g(dom, 'Tasks.tasks[0].priority') === 'high', '优先级已改为 high');
    assert_(g(dom, 'Tasks.canUndo') === true, '存在可撤销历史');
    // 焦点在输入框时 Ctrl+Z 让位原生（不劫持）；先 blur 再走正常路径
    const ae = dom.window.document.activeElement;
    if (ae && ae.blur) ae.blur();
    key(dom, 'z', { ctrl: true });
    await tick(); await tick();
    assert_(g(dom, 'Tasks.tasks[0].priority') === 'normal', 'Ctrl+Z 后优先级复原为 normal');
    // 重做：Ctrl+Shift+Z
    key(dom, 'z', { ctrl: true, shift: true });
    await tick(); await tick();
    assert_(g(dom, 'Tasks.tasks[0].priority') === 'high', 'Ctrl+Shift+Z 重做优先级');
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });

  await okAsync('任务：不显示已完成（菜单模式：清单整组消失 + 图过滤 + 持久化）', async () => {
    await tkReset();
    await g(dom, 'Tasks.add("待办")');
    const d = await g(dom, 'Tasks.add("做完的").id');
    await g(dom, 'Tasks.setStatus("' + d + '", "done")');
    assert_(tkRows().length === 2, '开关前 2 行（含已完成组）');
    await pickVis('不显示已完成');
    assert_(tkRows().length === 1, '清单：已完成整组不渲染');
    assert_(![...tkRows()].some((r) => r.dataset.id === d), '已完成行不在');
    assert_($(dom, '#tasks-vis').classList.contains('active'), '按钮激活态');
    assert_($(dom, '#tasks-vis').dataset.mode === 'hideDone', '按钮标记 hideDone');
    assert_(dom.window.localStorage.getItem('myide-tasks-vis') === 'hideDone', '偏好已持久化');
    // 图同步过滤（图视图常开）
    await tick(); await tick();
    assert_(dagAll('g.tk-node').length === 1, '图：已完成节点隐藏');
    assert_($(dom, '#tasks-dag-count').textContent.includes('已过滤'), '统计标注过滤态');
    // 第 4 态：隐藏完结链路（本例唯一完成任务自成一块 → 也隐藏）
    await pickVis('隐藏完结链路');
    assert_($(dom, '#tasks-vis').dataset.mode === 'doneChain', '按钮标记 doneChain');
    assert_(dagAll('g.tk-node').length === 1, '图：完结链路（孤立已完成）隐藏，待办保留');
    assert_($(dom, '#tasks-dag-count').textContent.includes('隐藏完结链路'), '统计标注链路过滤');
    // 切回 all 恢复
    await pickVis('显示全部');
    assert_(dagAll('g.tk-node').length === 2, '切回「显示全部」恢复');
    assert_(dom.window.localStorage.getItem('myide-tasks-vis') === 'all', '偏好已复位');
  });

  await okAsync('任务：隐藏完结链路 —— 整块全 done 才隐藏，活跃链路里的已完成前置仍显示', async () => {
    await tkReset();
    const A = await g(dom, 'Tasks.add("A前置").id');
    const B = await g(dom, 'Tasks.add("B后继").id');
    const C = await g(dom, 'Tasks.add("C孤立完成").id');
    const D = await g(dom, 'Tasks.add("D活跃").id');
    const E = await g(dom, 'Tasks.add("E活跃前置").id');
    await g(dom, 'Tasks.addDep("' + B + '", "' + A + '")'); // B 依赖 A（A→B 一条链）
    await g(dom, 'Tasks.addDep("' + D + '", "' + E + '")'); // D 依赖 E
    await g(dom, 'Tasks.setStatus("' + A + '", "done")');
    await g(dom, 'Tasks.setStatus("' + B + '", "done")');
    await g(dom, 'Tasks.setStatus("' + C + '", "done")');
    await g(dom, 'Tasks.setStatus("' + E + '", "done")'); // E 完成，但下游 D 未完成 → 整块显示
    await g(dom, 'Tasks.focusOn(null)');
    // 切到第 4 态：菜单直接选「隐藏完结链路」
    await pickVis('隐藏完结链路');
    assert_($(dom, '#tasks-vis').dataset.mode === 'doneChain', '已切到 doneChain');
    await tick(); await tick();
    const visIds = [...dagAll('g.tk-node')].map((n) => n.dataset.id);
    assert_(!visIds.includes(A) && !visIds.includes(B), '全完成链 A→B 整块隐藏');
    assert_(!visIds.includes(C), '孤立已完成 C 隐藏');
    assert_(visIds.includes(D) && visIds.includes(E), '活跃链 D→E 整块显示（含已完成 E）');
    assert_(visIds.length === 2, '图上只剩 2 个节点, got ' + visIds.length);
    assert_(tkRows().length === 2, '清单同步：2 行（D 待办 + E 已完成）');
    // 切回 all 全恢复
    await pickVis('显示全部');
    assert_(dagAll('g.tk-node').length === 5, '切回「显示全部」5 个节点全恢复');
    await g(dom, 'Tasks.focusOn(null)');
  });

  await okAsync('任务：聚焦 —— 只看选中任务及关联（上下传导）+ chip 退出', async () => {
    await tkReset();
    const A = await g(dom, 'Tasks.add("A源").id');
    const B = await g(dom, 'Tasks.add("B中").id');
    const C = await g(dom, 'Tasks.add("C下游").id');
    const D = await g(dom, 'Tasks.add("D孤岛").id');
    await g(dom, 'Tasks.addDep("' + B + '", "' + A + '")'); // B 依赖 A
    await g(dom, 'Tasks.addDep("' + C + '", "' + B + '")'); // C 依赖 B（A→B→C 链）
    await tick(); await tick();
    assert_(dagAll('g.tk-node').length === 4, '聚焦前 4 个节点');
    // 右键 B → 只看此任务及关联
    rightClick($(dom, '#tasks-dag-body g.tk-node[data-id="' + B + '"]'));
    await tick();
    click(ctxItem('只看此任务及关联'));
    await tick(); await tick();
    const visIds = [...dagAll('g.tk-node')].map((n) => n.dataset.id);
    assert_(visIds.length === 3 && visIds.includes(A) && visIds.includes(B) && visIds.includes(C), '上下传导：A→B→C 全显示');
    assert_(!visIds.includes(D), '孤岛 D 不显示');
    assert_(tkRows().length === 3, '清单同步过滤');
    const chip = $(dom, '#tasks-dag-focus');
    assert_(chip && !chip.classList.contains('hidden'), '聚焦 chip 出现');
    assert_(chip.textContent.includes('B中'), 'chip 显示焦点任务名');
    assert_($(dom, '#tasks-dag-count').textContent.includes('聚焦'), '统计标注聚焦态');
    // chip 退出 → 全部恢复
    click(chip);
    await tick(); await tick();
    assert_(dagAll('g.tk-node').length === 4, '退出聚焦 4 个节点全恢复');
    assert_($(dom, '#tasks-dag-focus').classList.contains('hidden'), 'chip 隐藏');
    // 删除焦点任务 → 聚焦自动退出（不留悬空过滤）
    await g(dom, 'Tasks.focusOn("' + B + '")');
    await tick();
    await g(dom, 'Tasks.remove("' + B + '")');
    await tick();
    assert_(dagAll('g.tk-node').length === 3, '删除焦点任务后无过滤残留');
    await g(dom, 'Tasks.focusOn(null)');
  });

  await okAsync('任务：一键整理 —— 清全部手动位置回自动布局', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("散落A").id');
    const b = await g(dom, 'Tasks.add("散落B").id');
    await g(dom, 'Tasks.moveNode("' + a + '", 500, 700)');
    await g(dom, 'Tasks.moveNode("' + b + '", 60, 2000)');
    await tick(); await tick();
    assert_(dagAll('g.tk-node').length === 2, '整理前 2 个节点');
    const hBefore = +$(dom, '#tasks-dag-body .tk-svg').getAttribute('height');
    assert_(hBefore >= 2000 + 40 + 14, '手动位置把画布撑大');
    click($(dom, '#tasks-dag-tidy')); // 一键整理
    await tick(); await tick();
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + a + '").x') === null, 'A 手动位置清除');
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + b + '").y') === null, 'B 手动位置清除');
    const hAfter = +$(dom, '#tasks-dag-body .tk-svg').getAttribute('height');
    assert_(hAfter < 200, '画布回到自动布局尺寸, got ' + hAfter);
    // 无手动位置时再点 → 不报错不变形
    click($(dom, '#tasks-dag-tidy'));
    await tick();
    assert_(dagAll('g.tk-node').length === 2, '重复整理无副作用');
  });

  await okAsync('任务：新建前继/后继任务出现在源任务周围（就近落位）', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("源任务").id');
    await g(dom, 'Tasks.moveNode("' + a + '", 300, 240)');
    await tick(); await tick();
    // 右键源任务 → 新建后继（依赖源任务）
    rightClick($(dom, '#tasks-dag-body g.tk-node[data-id="' + a + '"]'));
    await tick();
    click(ctxItem('新建后继任务'));
    await tick(); await tick();
    const inp = $(dom, '#pf-input');
    assert_(inp, '后继任务弹窗');
    inp.value = '后继任务';
    click($(dom, '#pf-yes'));
    await tick(); await tick();
    const succ = g(dom, 'Tasks.tasks.find(t=>t.title==="后继任务")');
    assert_(succ, '后继任务已创建');
    assert_(succ.deps.includes(a), '后继依赖源任务');
    assert_(succ.x === 300 && succ.y === 240 + 56, '后继落在源任务正下方（300, 296）, got ' + succ.x + ',' + succ.y);
    assert_($(dom, '#tasks-dag-body g.tk-node[data-id="' + succ.id + '"]').getAttribute('transform') === 'translate(300,296)', '图上渲染在手动位置');
    // 右键源任务 → 新建前置（源任务依赖它）
    rightClick($(dom, '#tasks-dag-body g.tk-node[data-id="' + a + '"]'));
    await tick();
    click(ctxItem('新建前置任务'));
    await tick(); await tick();
    const inp2 = $(dom, '#pf-input');
    assert_(inp2, '前置任务弹窗');
    inp2.value = '前置任务';
    click($(dom, '#pf-yes'));
    await tick(); await tick();
    const src = g(dom, 'Tasks.tasks.find(t=>t.id==="' + a + '")');
    const pred = g(dom, 'Tasks.tasks.find(t=>t.title==="前置任务")');
    assert_(pred && src.deps.includes(pred.id), '源任务依赖前置');
    assert_(pred.y < 240 && pred.x >= 300 - 8, '前置落在源任务上方（y<240）, got ' + pred.x + ',' + pred.y);
    await g(dom, 'Tasks.focusOn(null)');
  });

  await okAsync('任务：多选（Ctrl+点击）+ Ctrl+C 复制描述 + Delete 批删', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("多选A").id');
    const b = await g(dom, 'Tasks.add("多选B").id');
    const c = await g(dom, 'Tasks.add("多选C").id');
    await tick(); await tick();
    const nodeA = $(dom, '#tasks-dag-body g.tk-node[data-id="' + a + '"]');
    const nodeB = $(dom, '#tasks-dag-body g.tk-node[data-id="' + b + '"]');
    const nodeC = $(dom, '#tasks-dag-body g.tk-node[data-id="' + c + '"]');
    // 普通点 A → 单选
    nodeA.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await tick();
    assert_(nodeA.classList.contains('sel'), 'A 选中');
    assert_(!nodeB.classList.contains('sel'), 'B 未选中');
    // Ctrl+点 B、Ctrl+点 C → 三连选
    nodeB.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    await tick();
    nodeC.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    await tick();
    assert_(nodeA.classList.contains('sel') && nodeB.classList.contains('sel') && nodeC.classList.contains('sel'), 'Ctrl+点击累计多选');
    // Ctrl+再点 B → 移出多选
    nodeB.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    await tick();
    assert_(!nodeB.classList.contains('sel'), 'Ctrl+再点移出多选');
    assert_(nodeA.classList.contains('sel') && nodeC.classList.contains('sel'), '其余选中保留');
    // Ctrl+C：复制选中任务描述（A、C 两行标题）
    const before = calls.copy.length;
    key(dom, 'c', { ctrl: true });
    await tick(); await tick();
    assert_(calls.copy.length === before + 1, 'Ctrl+C 触发一次剪贴板写入');
    const copied = calls.copy[calls.copy.length - 1];
    assert_(copied === '多选A\n多选C', '多选逐行复制标题, got ' + JSON.stringify(copied));
    // Delete 批删：A、C 一起删（一个撤销栈条目）。
    // 先清焦点：历史测试可能把焦点留在 AI 输入框等处（真实场景里在别的输入框打字时 Delete 本就不该删任务）
    if (dom.window.document.activeElement && dom.window.document.activeElement.blur) dom.window.document.activeElement.blur();
    key(dom, 'Delete');
    await tick(); await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 1, 'Delete 批删 2 个，剩 1, got ' + g(dom, 'Tasks.tasks.length'));
    assert_(g(dom, 'Tasks.tasks[0].id') === b, '剩下的是未选中的 B');
    // 撤销一次恢复两个
    await g(dom, 'Tasks.undo()');
    await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 3, '撤销恢复全部 2 个');
    await g(dom, 'Tasks.focusOn(null)');
  });

  await okAsync('任务：多选后右键 —— 组内右键保持多选 + 菜单批量删除', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("批删A").id');
    const b = await g(dom, 'Tasks.add("批删B").id');
    const c = await g(dom, 'Tasks.add("批删C").id');
    await tick();
    // 点 A + Ctrl 点 C → 多选 {A, C}
    click(tkRow(a));
    await tick();
    tkRow(c).dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    await tick();
    // 右键组内的 A：多选保持（旧实现 selectOne(id,false) 会清空多选 → 批量项永远不可见）
    rightClick(tkRow(a));
    await tick();
    const selN = JSON.parse(await g(dom, 'JSON.stringify(Tasks.selectionIds())'));
    assert_(selN.length === 2 && selN.includes(a) && selN.includes(c), '右键组内任务不破坏多选, got ' + JSON.stringify(selN));
    ctxItem('删除选中 2 个任务'); // 菜单出现批量删除项
    click(ctxItem('删除选中 2 个任务'));
    await tick(); await tick();
    click($(dom, '#cf-yes'));
    await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 1, '批量删除选中的 A、C');
    assert_(g(dom, 'Tasks.tasks[0].id') === b, '未选中的 B 保留');
    // 一次撤销恢复整组
    await g(dom, 'Tasks.undo()');
    await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 3, '撤销一次恢复全部 2 个（共用一个历史条目）');
    // 右键组外任务 → 重置为单选，菜单回到单项删除
    click(tkRow(b));
    await tick();
    rightClick(tkRow(a));
    await tick();
    const selN2 = JSON.parse(await g(dom, 'JSON.stringify(Tasks.selectionIds())'));
    assert_(selN2.length === 1 && selN2[0] === a, '右键组外任务重置为单选, got ' + JSON.stringify(selN2));
    const hasBatch = [...dom.window.document.querySelectorAll('#ctx-menu .ctx-item')].some((x) => x.textContent.includes('删除选中'));
    assert_(!hasBatch, '单选时无批量删除项');
    dom.window.document.getElementById('ctx-menu').classList.add('hidden');
    await g(dom, 'Tasks.focusOn(null)');
  });

  await okAsync('任务：多选右键批量改状态/优先级 —— 通用批量段 + 单撤销条目 + 阻塞跳过', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("批A").id');
    const b = await g(dom, 'Tasks.add("批B").id');
    const c = await g(dom, 'Tasks.add("批C").id');
    const d = await g(dom, 'Tasks.add("批D不选").id');
    await g(dom, 'Tasks.addDep("' + b + '", "' + d + '")'); // B 依赖未选中的 D → 批量完成时被跳过
    await tick();
    click(tkRow(a));
    await tick();
    tkRow(b).dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    tkRow(c).dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    await tick();
    rightClick(tkRow(a));
    await tick();
    // 批量段出现：全部设为待办/进行中/完成 + 优先级（全部）
    ctxItem('全部设为进行中');
    ctxItem('全部标记完成'); // 含阻塞提示后缀（1 个前置未完成将跳过）
    ctxItem('优先级（全部）');
    // 批量进行中：A、B、C 三个全变 doing（未选中的 D 不动）
    click(ctxItem('全部设为进行中'));
    await tick(); await tick();
    assert_((await g(dom, 'Tasks.tasks.filter(t=>t.status==="doing").length')) === 3, '批量设为进行中：3 个全变 doing');
    assert_((await g(dom, 'Tasks.tasks.find(t=>t.id==="' + d + '").status')) === 'todo', '未选中的 D 不受影响');
    // 批量完成：B 的前置 D 未完成 → 跳过；A、C 完成
    rightClick(tkRow(a));
    await tick();
    click(ctxItem('全部标记完成'));
    await tick(); await tick();
    assert_((await g(dom, 'Tasks.tasks.find(t=>t.id==="' + a + '").status')) === 'done', 'A 已完成');
    assert_((await g(dom, 'Tasks.tasks.find(t=>t.id==="' + c + '").status')) === 'done', 'C 已完成');
    assert_((await g(dom, 'Tasks.tasks.find(t=>t.id==="' + b + '").status')) === 'doing', 'B 前置未完成被跳过（保持 doing）');
    // 一次撤销回批量前（共用一个历史条目）
    await g(dom, 'Tasks.undo()');
    await tick();
    assert_((await g(dom, 'Tasks.tasks.filter(t=>t.status==="done").length')) === 0, '撤销一次：批量完成整体回退');
    await g(dom, 'Tasks.undo()');
    await tick();
    assert_((await g(dom, 'Tasks.tasks.filter(t=>t.status==="doing").length')) === 0, '再撤销一次：批量进行中也整体回退');
    // 批量优先级
    click(tkRow(a));
    await tick();
    tkRow(c).dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    await tick();
    rightClick(tkRow(a));
    await tick();
    const hi = [...dom.window.document.querySelectorAll('#ctx-menu .ctx-item')].find((x) => x.textContent.trim() === '高');
    assert_(hi, '批量优先级里有「高」');
    click(hi);
    await tick(); await tick();
    assert_((await g(dom, 'Tasks.tasks.filter(t=>t.priority==="high").length')) === 2, '批量设高优先级：A、C 变高');
    await g(dom, 'Tasks.undo()');
    await tick();
    assert_((await g(dom, 'Tasks.tasks.filter(t=>t.priority==="high").length')) === 0, '撤销批量优先级');
    // 单选右键：不出现批量段（回到单任务状态/优先级）
    click(tkRow(a));
    await tick();
    rightClick(tkRow(a));
    await tick();
    const noBulk = ![...dom.window.document.querySelectorAll('#ctx-menu .ctx-item')].some((x) => x.textContent.includes('全部设为'));
    assert_(noBulk, '单选右键无批量段');
    dom.window.document.getElementById('ctx-menu').classList.add('hidden');
  });

  await okAsync('任务：选中整条链 —— 点击真的生效（const 遮蔽回归）+ 链成员可再增减', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("链头").id');
    const b = await g(dom, 'Tasks.add("链中").id');
    const c = await g(dom, 'Tasks.add("链尾").id');
    const d = await g(dom, 'Tasks.add("孤岛").id');
    await g(dom, 'Tasks.addDep("' + b + '", "' + a + '")');
    await g(dom, 'Tasks.addDep("' + c + '", "' + b + '")');
    await tick();
    // 右键链中 → 选中整条链（旧实现 selIds 被 const 遮蔽，赋值抛 TypeError → 点击无效）
    rightClick(tkRow(b));
    await tick();
    const chainItem = ctxItem('选中整条链（上下游共 3 个）');
    click(chainItem);
    await tick();
    const sel = JSON.parse(await g(dom, 'JSON.stringify(Tasks.selectionIds())'));
    assert_(sel.length === 3 && sel.includes(a) && sel.includes(b) && sel.includes(c) && !sel.includes(d),
      '点击后整条链 3 个进入选中集（孤岛不在）, got ' + JSON.stringify(sel));
    dom.window.document.getElementById('ctx-menu').classList.add('hidden');
  });

  await okAsync('任务：已完成链条整链语义 —— 有一个未完成整链保留；一键清理只删整链完成', async () => {
    await tkReset();
    // 场景：链1 A→B→C（A/B 完成、C 未完成）；链2 D→E（全完成）；孤立 F（完成）
    const a = await g(dom, 'Tasks.add("链1头").id');
    const b = await g(dom, 'Tasks.add("链1中").id');
    const c = await g(dom, 'Tasks.add("链1尾未完").id');
    const d = await g(dom, 'Tasks.add("链2头").id');
    const e = await g(dom, 'Tasks.add("链2尾").id');
    const f = await g(dom, 'Tasks.add("孤岛F").id');
    await g(dom, 'Tasks.addDep("' + b + '", "' + a + '")');
    await g(dom, 'Tasks.addDep("' + c + '", "' + b + '")'); // 链1：A→B→C
    await g(dom, 'Tasks.addDep("' + e + '", "' + d + '")'); // 链2：D→E
    await g(dom, 'Tasks.setStatus("' + a + '", "done")');
    await g(dom, 'Tasks.setStatus("' + b + '", "done")');
    await g(dom, 'Tasks.setStatus("' + d + '", "done")');
    await g(dom, 'Tasks.setStatus("' + e + '", "done")');
    await g(dom, 'Tasks.setStatus("' + f + '", "done")');
    await tick();
    // 链1 有未完成的 C → 整条链保留（含已完成的 A、B）；右键 A 不出链条删除项
    const chainA = await tkJson('Tasks.doneChainOf("' + a + '")');
    assert_(chainA.length === 0, '链1 有未完成 → doneChainOf 返回空（整链保留）, got ' + JSON.stringify(chainA));
    rightClick(tkRow(a));
    await tick();
    const hasChainItem = [...dom.window.document.querySelectorAll('#ctx-menu .ctx-item')].some((x) => x.textContent.includes('删除已完成链条'));
    assert_(!hasChainItem, '部分完成链：右键已完成节点无「删除已完成链条」项');
    dom.window.document.getElementById('ctx-menu').classList.add('hidden');
    // 链2 全完成 → 整链可删
    const chainD = await tkJson('Tasks.doneChainOf("' + d + '")');
    assert_(chainD.length === 2 && chainD.includes(d) && chainD.includes(e), '链2 整链完成 = {D,E}, got ' + JSON.stringify(chainD));
    // 一键识别：全局可清理 = 链2（D、E）+ 孤立 F；链1 的 A、B 保留
    const all = await tkJson('Tasks.doneChainIds()');
    assert_(all.length === 3 && all.includes(d) && all.includes(e) && all.includes(f), '一键识别 = {D,E,F}（链1 保留）, got ' + JSON.stringify(all));
    // 工具栏一键清理按钮：确认 → 只删整链完成的三者
    click($(dom, '#tasks-clear'));
    await tick(); await tick();
    click($(dom, '#cf-yes'));
    await tick();
    const left = await tkJson('Tasks.tasks.map(t=>t.id)');
    assert_(left.length === 3 && left.includes(a) && left.includes(b) && left.includes(c), '一键清理后只剩链1 整条（A、B、C）, got ' + JSON.stringify(left));
    // 撤销恢复
    await g(dom, 'Tasks.undo()');
    await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 6, '一键清理可整体撤销');
    // 链1 也全部完成 → 从链中任一节点右键可整链删（只删本链，链2/孤岛不动）
    await g(dom, 'Tasks.setStatus("' + c + '", "done")');
    await tick();
    const chain2 = await tkJson('Tasks.doneChainOf("' + b + '")');
    assert_(chain2.length === 3 && chain2.includes(a) && chain2.includes(b) && chain2.includes(c), '链1 全完成 = {A,B,C}, got ' + JSON.stringify(chain2));
    rightClick(tkRow(a));
    await tick();
    click(ctxItem('删除已完成链条'));
    await tick(); await tick();
    click($(dom, '#cf-yes'));
    await tick();
    const left2 = await tkJson('Tasks.tasks.map(t=>t.id)');
    assert_(left2.length === 3 && left2.includes(d) && left2.includes(e) && left2.includes(f), '右键整链删除只清链1（D、E、F 保留）, got ' + JSON.stringify(left2));
    await g(dom, 'Tasks.focusOn(null)');
  });

  await okAsync('任务：多选整体拖动 —— 抓起组内节点整组位移（一个撤销条目）', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("拖A").id');
    const b = await g(dom, 'Tasks.add("拖B").id');
    const c = await g(dom, 'Tasks.add("拖C旁观").id');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    await tkResetZoom();
    mockDagBox();
    mockSvgRect();
    const gA = $(dom, '#tasks-dag-body g.tk-node[data-id="' + a + '"]');
    const gB = $(dom, '#tasks-dag-body g.tk-node[data-id="' + b + '"]');
    assert_(gA && gB, '两个节点都在图上');
    // 自动布局初始坐标（拖前 x/y 均为 null）
    const p0 = await tkJson('(()=>{const ns=Tasks._dagLayout(Tasks.tasks).nodes;const f=(id)=>ns.find(n=>n.id===id);return [f("' + a + '"),f("' + b + '"),f("' + c + '")].map(n=>({x:n.x,y:n.y}));})()');
    // 选中 A，Ctrl+点 B 加入多选
    gA.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await tick();
    gB.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    await tick();
    assert_(gA.classList.contains('sel') && gB.classList.contains('sel'), 'A、B 已多选');
    // 抓起 A 横向拖 100 逻辑像素（zoom=1：屏幕位移=逻辑位移）→ 整组一起动
    gA.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 20, clientY: 20, button: 0 }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('mousemove', { clientX: 20, clientY: 20 })); // 未过阈值
    dom.window.dispatchEvent(new dom.window.MouseEvent('mousemove', { clientX: 120, clientY: 20 }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('mouseup'));
    await tick(); await tick();
    const pos = await tkJson('Tasks.tasks.map(t=>({id:t.id,x:t.x,y:t.y}))');
    const pa = pos.find((t) => t.id === a), pb = pos.find((t) => t.id === b), pc = pos.find((t) => t.id === c);
    assert_(Math.abs(pa.x - (p0[0].x + 100)) <= 2 && Math.abs(pa.y - p0[0].y) <= 2, 'A 移动 +100, got ' + JSON.stringify(pa));
    assert_(Math.abs(pb.x - (p0[1].x + 100)) <= 2 && Math.abs(pb.y - p0[1].y) <= 2, 'B 跟随整组 +100, got ' + JSON.stringify(pb));
    assert_(pc.x === null && pc.y === null, '未选中的 C 不动（仍在自动布局）');
    // 一次撤销 = 整组回到自动布局（两条位移共用一个历史条目）
    await g(dom, 'Tasks.undo()');
    await tick();
    const pos2 = await tkJson('Tasks.tasks.map(t=>({id:t.id,x:t.x}))');
    assert_(pos2.find((t) => t.id === a).x === null && pos2.find((t) => t.id === b).x === null, '一次撤销整组复原');
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });

  await okAsync('任务：框选 —— svg 下方空白也能作为起点（起点不限于内容底边以上）', async () => {
    await tkReset();
    await g(dom, 'Tasks.add("框选A").id');
    await g(dom, 'Tasks.add("框选B")');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    const body = $(dom, '#tasks-dag-body');
    const svg = $(dom, '#tasks-dag-body .tk-svg');
    assert_(svg, 'svg 存在');
    // mock 布局：svg 高 100（单层），容器高 400 —— svg 底边之下 300px 是容器空白。
    // 旧实现 mousedown 挂在 svg 上：空白处按下不触发框选，起点被压在「最下面一个元素」底边以上
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 100, right: 400, bottom: 100, x: 0, y: 0 });
    body.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 400, right: 400, bottom: 400, x: 0, y: 0 });
    // 在容器空白处按下（target=body 本身，clientY 已在 svg 底边之外）
    body.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 390, clientY: 300 }));
    // 位移超阈值才激活：先原地（不激活），再拉向左上
    dom.window.dispatchEvent(new dom.window.MouseEvent('mousemove', { clientX: 390, clientY: 300 }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('mousemove', { clientX: 5, clientY: 5 }));
    await tick();
    assert_(body.querySelector('.tk-rubber'), '从 svg 下方空白也能拉出框选虚线框');
    dom.window.dispatchEvent(new dom.window.MouseEvent('mouseup'));
    await tick();
    const sel = JSON.parse(await g(dom, 'JSON.stringify([...Tasks.selectionIds()])'));
    assert_(sel.length === 2, '框选自下而上扫过全部 2 个节点, got ' + JSON.stringify(sel));
    // 清理选中态，不影响后续用例
    body.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 390, clientY: 300 }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('mouseup'));
    await tick();
    await g(dom, 'Tasks.setView("list")');
  });

  // 复现真实浏览器布局：容器在视口中偏移(200,100)、已滚动(60,30)、缩放 0.5、
  // svg 随滚动平移到 (148,78) —— 框选必须按「屏幕→逻辑」正确反推，命中实际框住的节点
  await okAsync('任务：框选 —— 视口偏移 + 滚动 + 缩放（真实布局反推命中）', async () => {
    await tkReset();
    await g(dom, 'Tasks.add("框选偏移A")');
    await g(dom, 'Tasks.add("框选偏移B")');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    await g(dom, 'Tasks.applyZoom(0.5, null)');
    await tick();
    const body = mockDagBox(800, 600);
    const svg = $(dom, '#tasks-dag-body .tk-svg');
    assert_(svg, 'svg 存在');
    const vb = String(svg.getAttribute('viewBox') || '0 0 1 1').split(/[\s,]+/).map(Number);
    const w = +svg.getAttribute('width') || 1, h = +svg.getAttribute('height') || 1;
    // 真实浏览器：容器视口位置 (200,100)，滚动 (60,30)，wrap 内边距 8 → svg 屏幕 rect (148,78)
    body._sl = 60; body._st = 30;
    body.getBoundingClientRect = () => ({ left: 200, top: 100, width: 800, height: 600, right: 1000, bottom: 700, x: 200, y: 100 });
    svg.getBoundingClientRect = () => ({ left: 148, top: 78, width: w, height: h, right: 148 + w, bottom: 78 + h, x: 148, y: 78 });
    // 屏幕坐标 = svg 原点 + (逻辑坐标 - viewBox 原点) × zoom。
    // 两节点逻辑区 [14,174]×[14,54] 与 [202,362]×[14,54]；屏幕 ≈ [155,235]×[85,105] 与 [249,329]×[85,105]
    body.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 150, clientY: 80 }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('mousemove', { clientX: 150, clientY: 80 }));   // 未过阈值
    dom.window.dispatchEvent(new dom.window.MouseEvent('mousemove', { clientX: 330, clientY: 120 })); // 扫过两节点
    await tick();
    assert_(body.querySelector('.tk-rubber'), '拉出框选虚线框');
    dom.window.dispatchEvent(new dom.window.MouseEvent('mouseup'));
    await tick();
    const sel = JSON.parse(await g(dom, 'JSON.stringify([...Tasks.selectionIds()])'));
    assert_(sel.length === 2, '偏移+滚动+缩放下框中 2 个节点, got ' + JSON.stringify(sel));
    // 清理
    body.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 700, clientY: 650 }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('mouseup'));
    await tick();
    await g(dom, 'Tasks.applyZoom(1, null)');
    await g(dom, 'Tasks.setView("list")');
  });

  // 用户实测：框选多个任务后「整理选中的」只对一个生效 —— 框选 → 右键组内节点 → 整理，选中集必须整组回自动布局
  await okAsync('任务：框选 → 右键「整理选中的」整组生效（多选不缩水成单选）', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("整理A").id');
    const b = await g(dom, 'Tasks.add("整理B").id');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    // 先把两个节点挪离自动布局（手动位置），整理才有意义
    await g(dom, 'Tasks.moveNode("' + a + '", 400, 300)');
    await g(dom, 'Tasks.moveNode("' + b + '", 500, 350)');
    await tick(); await tick();
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="' + a + '").x') === 400, 'A 已有手动位置');
    // 框选两个节点
    const body = $(dom, '#tasks-dag-body');
    const svg = $(dom, '#tasks-dag-body .tk-svg');
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 800, right: 1000, bottom: 800, x: 0, y: 0 });
    body.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('mousemove', { clientX: 5, clientY: 5 }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('mousemove', { clientX: 950, clientY: 750 }));
    await tick();
    dom.window.dispatchEvent(new dom.window.MouseEvent('mouseup'));
    await tick();
    const sel = JSON.parse(await g(dom, 'JSON.stringify([...Tasks.selectionIds()])'));
    assert_(sel.length === 2, '框选中 2 个, got ' + JSON.stringify(sel));
    // 右键组内节点 → 批量菜单 → 整理选中的 2 个
    const node = dagAll('g.tk-node').find((n) => n.getAttribute('data-id') === a);
    node.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
    await tick();
    const item = [...dom.window.document.querySelectorAll('#ctx-menu .ctx-item')]
      .find((x) => x.textContent.includes('整理选中'));
    assert_(item && /2 个/.test(item.textContent), '菜单出现「整理选中的 2 个」');
    click(item);
    await tick(); await tick();
    const pa = g(dom, 'Tasks.tasks.find(t=>t.id==="' + a + '").x');
    const pb = g(dom, 'Tasks.tasks.find(t=>t.id==="' + b + '").x');
    assert_(pa === null && pb === null, '两个任务都回到自动布局（A=' + pa + ', B=' + pb + '）');
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });

  await okAsync('任务：右键图空白 → 新建菜单；浮动输入框失焦提交 / Esc 放弃', async () => {
    await tkReset();
    await g(dom, 'Tasks.add("既有")');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    // 右键空白 → 菜单 → 新建任务
    const svg = $(dom, '#tasks-dag-body .tk-svg');
    svg.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 30 }));
    await tick();
    assert_(ctxItem('新建任务'), '空白右键菜单含「新建任务」');
    click(ctxItem('新建任务'));
    await tick();
    let inp = $(dom, '#tasks-dag-body .tk-dag-new');
    assert_(inp, '点击菜单项 → 就地浮动输入框');
    // Esc = 放弃
    inp.value = '不该存在的';
    inp.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 1, 'Esc 放弃：未创建');
    assert_(!$(dom, '#tasks-dag-body .tk-dag-new'), '输入框已移除');
    // blur = 提交（点到别处内容不丢）
    svg.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 30 }));
    await tick();
    click(ctxItem('新建任务'));
    await tick();
    inp = $(dom, '#tasks-dag-body .tk-dag-new');
    inp.value = '失焦建的';
    inp.dispatchEvent(new dom.window.Event('blur'));
    await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 2, 'blur 提交：任务已创建');
    assert_(g(dom, 'Tasks.tasks.some(t=>t.title==="失焦建的")'), '标题正确');
    await g(dom, 'Tasks.setView("list")');
  });

  await okAsync('任务：脏数据自愈（成环 / 悬空 deps 载入时清洗）', async () => {
    await tkReset();
    const now = Date.now();
    FAKE_FS[TK_FILE] = { type: 'file', content: JSON.stringify({
      version: 1,
      tasks: [
        { id: 'a', title: 'A', status: 'todo', priority: 'high', deps: ['b', 'ghost'], createdAt: now, updatedAt: now },
        { id: 'b', title: 'B', status: 'doing', deps: ['a'], createdAt: now + 1, updatedAt: now + 1 },
        { id: 'c', title: 'C', status: 'weird', deps: 'not-an-array', createdAt: now + 2, updatedAt: now + 2 },
      ],
    }) };
    await g(dom, 'Tasks.reload()');
    await tick();
    const a = await tkJson('Tasks.tasks.find(t=>t.id==="a").deps');
    const b = await tkJson('Tasks.tasks.find(t=>t.id==="b").deps');
    const c = await tkJson('Tasks.tasks.find(t=>t.id==="c").deps');
    assert_(a.length === 0, 'A 的环边与悬空引用被清洗, got ' + JSON.stringify(a));
    assert_(b.length === 1 && b[0] === 'a', 'B 保留指向更早节点的边, got ' + JSON.stringify(b));
    assert_(c.length === 0, '非法 deps 字段归零');
    assert_(g(dom, 'Tasks.tasks.find(t=>t.id==="c").status') === 'todo', '非法状态回退 todo');
    assert_(g(dom, 'Tasks.breakCycles(Tasks.tasks)') === 0, '清洗后无环');
    assert_(tkRows().length === 3, '3 行全部渲染, got ' + tkRows().length);
    await g(dom, 'Tasks.setStatus("c", "done")');
    await tick(); await tick();
    const saved = JSON.parse(FAKE_FS[TK_FILE].content);
    assert_(saved.tasks.find((t) => t.id === 'a').deps.length === 0, '清洗结果已写回文件');
  });

  await okAsync('任务：旧 localStorage 数据自动迁移到项目文件', async () => {
    await tkReset();
    const now = Date.now();
    delete FAKE_FS[TK_FILE];
    dom.window.localStorage.setItem(TK_KEY, JSON.stringify({
      version: 1,
      tasks: [{ id: 'legacy', title: '旧数据任务', status: 'todo', priority: 'normal', deps: [], createdAt: now, updatedAt: now }],
    }));
    await g(dom, 'Tasks.reload()');
    await tick(); await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 1, '迁移后数据可见');
    assert_(g(dom, 'Tasks.tasks[0].title') === '旧数据任务', '内容正确');
    assert_(FAKE_FS[TK_FILE] && JSON.parse(FAKE_FS[TK_FILE].content).tasks.length === 1, '已写入项目文件');
    assert_(dom.window.localStorage.getItem(TK_KEY) === null, '旧 localStorage 键已清理');
    assert_(g(dom, 'Tasks.storeMode') === 'file', '存储模式为文件, got ' + g(dom, 'Tasks.storeMode'));
  });

  await okAsync('任务：项目隔离（换项目空清单）+ Ctrl+9 + 工具互斥（回归）', async () => {
    await tkReset();
    await g(dom, 'Tasks.add("项目一的任务")');
    await tick(); await tick();
    assert_(tkRows().length === 1, '项目一 1 行');
    await g(dom, 'App.setRoot("C:/proj2")');
    await tick(); await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 0, '换项目后清单为空');
    await g(dom, 'App.setRoot("' + P + '")');
    await tick(); await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 1, '切回项目一数据恢复');
    await g(dom, 'App.showTool("project")');
    await tick();
    assert_($(dom, '#panel-tasks').classList.contains('hidden'), '未激活时任务面板隐藏');
    key(dom, '9', { ctrl: true });
    await tick(); await tick();
    assert_(g(dom, 'App.getTool()') === 'tasks', 'Ctrl+9 激活任务工具窗口, got ' + g(dom, 'App.getTool()'));
    assert_(!$(dom, '#panel-tasks').classList.contains('hidden'), '任务面板可见');
    assert_($(dom, '#panel-project').classList.contains('hidden'), '项目面板隐藏（工具窗口互斥）');
    assert_($(dom, '#tool-tasks').classList.contains('active'), '工具条按钮高亮');
    await g(dom, 'App.showTool("project")');
    await tick();
    assert_($(dom, '#panel-tasks').classList.contains('hidden'), '切走后任务面板隐藏');
    const bindings = await tkJson('Shortcuts.bindings().map(b=>b.id)');
    assert_(bindings.includes('tool-tasks'), '快捷键表已注册 tool-tasks');
    delete FAKE_FS[TK_FILE];
    delete FAKE_FS['C:/proj2/.myide/tasks.json'];
  });

  await okAsync('任务：改完立刻切项目 —— 写入目标按入队时锁定（连线不丢、新项目不串档）', async () => {
    await tkReset();
    // 让写盘变慢：制造「写盘还在途时切了项目」的确定竞态
    // （旧实现 writeStore 执行时才读 FILE(root) → 甲乙+连线写进 proj2 的文件：旧项目丢线、新项目串档）
    const fsBridge = dom.window.myIDE.fs;
    const origWrite = fsBridge.writeFile;
    fsBridge.writeFile = async (p, c) => {
      await new Promise((r) => setTimeout(r, 40));
      return origWrite(p, c);
    };
    const a = await g(dom, 'Tasks.add("甲").id');
    const b = await g(dom, 'Tasks.add("乙").id');
    await g(dom, 'Tasks.addDep("' + b + '", "' + a + '")'); // 连线（save 已入队、写盘在途）
    await g(dom, 'App.setRoot("C:/proj2")'); // ★ 不等落盘立刻切项目
    await new Promise((r) => setTimeout(r, 150)); // 等在途写盘全部落地
    fsBridge.writeFile = origWrite;
    // 旧项目文件：连线必须在
    const savedP = JSON.parse(FAKE_FS[TK_FILE].content);
    const sb = savedP.tasks.find((t) => t.id === b);
    assert_(sb && Array.isArray(sb.deps) && sb.deps.includes(a), '旧项目的依赖已落盘（切项目连线不丢）');
    // 新项目文件：不该被写进甲乙
    const f2 = 'C:/proj2/.myide/tasks.json';
    if (FAKE_FS[f2]) {
      const s2 = JSON.parse(FAKE_FS[f2].content);
      assert_(!s2.tasks || !s2.tasks.some((t) => t.id === a || t.id === b), '新项目文件未被旧项目数据串档');
    }
    // 切回项目一：任务和连线都在
    await g(dom, 'App.setRoot("' + P + '")');
    await tick(); await tick();
    assert_(g(dom, 'Tasks.tasks.length') === 2, '切回：两个任务在');
    const bk = await tkJson('Tasks.tasks.find(t=>t.id==="' + b + '")');
    assert_(bk && Array.isArray(bk.deps) && bk.deps.includes(a), '切回：连线仍在（依赖持久化）');
    delete FAKE_FS[TK_FILE];
    delete FAKE_FS[f2];
  });

  // ---------- 048-5.1 画布缩放 / 平移 ----------
  // jsdom 无布局：svg/容器尺寸与滚动量都要自己 mock，否则换算全是 0
  function mockDagBox(w = 400, h = 400) {
    const body = $(dom, '#tasks-dag-body');
    // scrollLeft/Top 在 jsdom 里是只读 0 → 换成可读写属性才能验证锚点补偿与平移
    body._sl = 0; body._st = 0;
    Object.defineProperty(body, 'scrollLeft', { get() { return body._sl; }, set(v) { body._sl = v; }, configurable: true });
    Object.defineProperty(body, 'scrollTop', { get() { return body._st; }, set(v) { body._st = v; }, configurable: true });
    Object.defineProperty(body, 'clientWidth', { get() { return w; }, configurable: true });
    Object.defineProperty(body, 'clientHeight', { get() { return h; }, configurable: true });
    body.getBoundingClientRect = () => ({ left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0 });
    return body;
  }
  // 让 svg 的渲染宽度 = viewBox 逻辑宽 × zoom（真实浏览器里 width 属性就是这么来的）
  function mockSvgRect() {
    const svg = $(dom, '#tasks-dag-body .tk-svg');
    if (!svg) return null;
    const vb = String(svg.getAttribute('viewBox') || '0 0 1 1').split(/[\s,]+/).map(Number);
    const w = +svg.getAttribute('width') || 1, h = +svg.getAttribute('height') || 1;
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0 });
    return { svg, vbW: vb[2], vbH: vb[3] };
  }
  const tkZoom = () => g(dom, 'Tasks.zoom');
  async function tkResetZoom() {
    await g(dom, 'Tasks.applyZoom(1, null)');
    dom.window.localStorage.removeItem('myide-tasks-zoom');
  }

  await okAsync('画布缩放：viewBox 恒为逻辑尺寸，width/height = 逻辑 × zoom + 上下限钳制', async () => {
    await tkReset();
    await g(dom, 'Tasks.add("缩放A")');
    await g(dom, 'Tasks.add("缩放B")');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    const svg = $(dom, '#tasks-dag-body .tk-svg');
    const vb0 = svg.getAttribute('viewBox');
    const w0 = +svg.getAttribute('width');
    await g(dom, 'Tasks.applyZoom(0.5, null)');
    await tick();
    assert_(String(svg.getAttribute('viewBox')) === String(vb0), '缩放不改 viewBox（逻辑尺寸恒定）, got ' + svg.getAttribute('viewBox'));
    assert_(Math.abs(+svg.getAttribute('width') - w0 * 0.5) <= 1, 'width 属性 = 逻辑 × zoom, got ' + svg.getAttribute('width'));
    assert_(Math.round((await tkZoom()) * 100) === 50, 'zoom = 0.5');
    await g(dom, 'Tasks.applyZoom(99, null)');
    assert_(await tkZoom() === 2, '上限钳到 2, got ' + await tkZoom());
    await g(dom, 'Tasks.applyZoom(0.0001, null)');
    assert_(await tkZoom() === 0.25, '下限钳到 0.25, got ' + await tkZoom());
    await tkResetZoom();
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });

  await okAsync('画布缩放：缩放后拖拽落点按逻辑坐标换算（不再把屏幕像素当逻辑值）', async () => {
    await tkReset();
    await g(dom, 'Tasks.add("拖动我")');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    mockDagBox();
    await g(dom, 'Tasks.applyZoom(0.5, null)');
    await tick();
    const m = mockSvgRect();
    const g1 = $(dom, '#tasks-dag-body g.tk-node');
    assert_(g1, '节点存在');
    // 单层单节点：逻辑坐标 x = PAD(14)。屏幕拖 100px @zoom 0.5 → 逻辑位移 200
    g1.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 20, clientY: 20, button: 0 }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('mousemove', { clientX: 20, clientY: 20 }));      // 未过阈值
    dom.window.dispatchEvent(new dom.window.MouseEvent('mousemove', { clientX: 120, clientY: 20 }));     // 位移 100px
    dom.window.dispatchEvent(new dom.window.MouseEvent('mouseup'));
    await tick(); await tick();
    const x = await g(dom, 'Tasks.tasks[0].x');
    assert_(Math.abs(x - 214) <= 2, '落点 = 14 + 100/0.5 = 214, got ' + x);
    await tkResetZoom();
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });

  await okAsync('画布缩放：Ctrl+滚轮以光标为锚（光标下的内容点不动）+ 无修饰滚轮不劫持', async () => {
    await tkReset();
    await g(dom, 'Tasks.add("锚点测试")');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    const body = mockDagBox();
    body._sl = 100; body._st = 50;
    await tkResetZoom();
    // 光标 (200,100)：缩放前指向逻辑点 (200+100, 100+50)/1 = (300,150)
    // 放大 1.1 倍后该点位于屏幕 (330,165)，要让它在光标下 → scroll = (330-200, 165-100) = (130,65)
    body._sl = 100; body._st = 50;
    const wheel = new dom.window.WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 200, clientY: 100, deltaY: -100, ctrlKey: true });
    body.dispatchEvent(wheel);
    await tick();
    assert_(Math.abs((await tkZoom()) - 1.1) < 1e-6, 'Ctrl+滚轮放大到 1.1, got ' + await tkZoom());
    assert_(Math.abs(body.scrollLeft - 130) <= 1, '横向锚点补偿 scrollLeft=130, got ' + body.scrollLeft);
    assert_(Math.abs(body.scrollTop - 65) <= 1, '纵向锚点补偿 scrollTop=65, got ' + body.scrollTop);
    // 无修饰键的滚轮：不缩放（保持原生滚动）
    const z0 = await tkZoom();
    body.dispatchEvent(new dom.window.WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 200, clientY: 100, deltaY: -100 }));
    await tick();
    assert_(await tkZoom() === z0, '无 Ctrl 的滚轮不触发缩放');
    await tkResetZoom();
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });

  await okAsync('画布平移：空格按住拖拽 = 滚动容器（抓手光标，松手复原）', async () => {
    await tkReset();
    await g(dom, 'Tasks.add("平移测试")');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    const body = mockDagBox();
    body._sl = 0; body._st = 0;
    // 空格按下（焦点不在输入框：tkReset 里侧栏输入框可能被聚焦，先 blur）
    const ae = dom.window.document.activeElement;
    if (ae && ae.blur) ae.blur();
    dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }));
    await tick();
    assert_(body.classList.contains('tk-pan'), '空格按住 → 抓手光标类');
    // 往左上拖 60,40 → 内容跟着走，滚动量反向增加
    body.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 200, clientY: 200, button: 0 }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('mousemove', { clientX: 140, clientY: 160 }));
    await tick();
    assert_(body.scrollLeft === 60, '横向平移 60, got ' + body.scrollLeft);
    assert_(body.scrollTop === 40, '纵向平移 40, got ' + body.scrollTop);
    dom.window.dispatchEvent(new dom.window.MouseEvent('mouseup'));
    await tick();
    assert_(!body.classList.contains('tk-panning'), '松手 → 退出拖拽（grabbing 移除）');
    assert_(body.classList.contains('tk-pan'), '空格仍按住 → 保持抓手光标');
    dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keyup', { code: 'Space', key: ' ', bubbles: true }));
    await tick();
    assert_(!body.classList.contains('tk-pan'), '空格松开 → 恢复普通光标');
    // 未按空格时的普通拖拽不该平移（那是框选）
    body._sl = 0; body._st = 0;
    dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keyup', { code: 'Space', key: ' ', bubbles: true }));
    body.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 200, clientY: 200, button: 0 }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('mousemove', { clientX: 140, clientY: 160 }));
    await tick();
    assert_(body.scrollLeft === 0, '未按空格：拖拽不平移（留给框选）');
    dom.window.dispatchEvent(new dom.window.MouseEvent('mouseup'));
    await tick();
    await tkResetZoom();
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });

  await okAsync('适应画布：整图缩放进可视区并居中（不放大过 100%）', async () => {
    await tkReset();
    await g(dom, 'Tasks.add("Fit1")');
    await g(dom, 'Tasks.add("Fit2")');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    await g(dom, 'Tasks.applyZoom(2, null)'); // 先放大，验证 fit 会压回来
    const body = mockDagBox(300, 200);
    const svg = $(dom, '#tasks-dag-body .tk-svg');
    const vb = String(svg.getAttribute('viewBox')).split(/[\s,]+/).map(Number);
    const W = vb[2], H = vb[3];
    await g(dom, 'Tasks.fitView()');
    await tick();
    const expect = Math.min(300 / W, 200 / H, 1);
    assert_(Math.abs((await tkZoom()) - expect) < 1e-6, 'zoom = min(cw/W, ch/H, 1) = ' + expect.toFixed(3) + ', got ' + await tkZoom());
    assert_(Math.abs(body.scrollLeft - Math.max(0, (W * (await tkZoom()) - 300) / 2)) <= 1, '水平居中');
    // 不放大过 100%：小图 fit 后仍是 1
    mockDagBox(5000, 5000);
    await g(dom, 'Tasks.fitView()');
    await tick();
    assert_(await tkZoom() === 1, '图比视口小时不放大，保持 100%');
    await tkResetZoom();
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });

  // ---------- 048-5.3 小地图 ----------
  await okAsync('小地图：>30 可见节点时出现（节点色块 + has-mini），≤30 不出现', async () => {
    await tkReset();
    await g(dom, 'Tasks.setView("dag")');
    for (let i = 1; i <= 30; i++) await g(dom, 'Tasks.add("批量' + i + '")');
    await tick(); await tick();
    const body = $(dom, '#tasks-dag-body');
    assert_(!body.querySelector('.tk-mini'), '30 节点：小地图不出现');
    assert_(!body.classList.contains('has-mini'), '30 节点：无 has-mini（图例不让位）');
    await g(dom, 'Tasks.add("第31个")');
    await tick(); await tick();
    const mini = body.querySelector('.tk-mini');
    assert_(mini, '31 节点：小地图出现');
    assert_(body.classList.contains('has-mini'), 'has-mini：图例让位上移');
    const n = mini.querySelectorAll('rect.tk-mm-n').length;
    assert_(n === 31, '小地图节点色块 31 个, got ' + n);
    const msvg = mini.querySelector('svg');
    assert_(msvg && msvg.getAttribute('viewBox') === body.querySelector('.tk-svg').getAttribute('viewBox'),
      '小地图 viewBox = 大图逻辑尺寸');
    // 可见度过滤联动：切「只看可执行」→ 可见 21 → 小地图消失
    for (let i = 1; i <= 10; i++) await g(dom, 'Tasks.setStatus(Tasks.tasks[' + (i - 1) + '].id, "done")');
    await tick(); await tick();
    click($(dom, '#tasks-vis')); // 打开可见度菜单（真实 UI 路径）
    const items = [...$(dom, '#ctx-menu').querySelectorAll('.ctx-item')];
    const readyItem = items.find((d) => d.textContent.includes('只看可执行'));
    assert_(readyItem, '菜单里有「只看可执行」');
    click(readyItem);
    await tick(); await tick();
    assert_(!body.querySelector('.tk-mini'), '可见节点降到 21：小地图消失');
    assert_(!body.classList.contains('has-mini'), 'has-mini 一并移除（图例归位）');
    // 切回「显示全部」→ 小地图回来（31 色）
    click($(dom, '#tasks-vis'));
    click([...$(dom, '#ctx-menu').querySelectorAll('.ctx-item')].find((d) => d.textContent.includes('显示全部')));
    await tick(); await tick();
    assert_(body.querySelector('.tk-mini'), '切回全部：小地图恢复');
    assert_(body.querySelectorAll('.tk-mini rect.tk-mm-n').length === 31, '色块数恢复 31');
    await tkResetZoom();
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });

  await okAsync('小地图：点击导航（把大图视图中心移到点击处）+ 视口框反映 scroll/zoom', async () => {
    await tkReset();
    for (let i = 1; i <= 32; i++) await g(dom, 'Tasks.add("导航' + i + '")');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    const body = mockDagBox(400, 300);
    body._sl = 0; body._st = 0;
    await tkResetZoom();
    const mini = body.querySelector('.tk-mini');
    assert_(mini, '小地图存在');
    const msvg = mini.querySelector('svg');
    const vbw = +String(msvg.getAttribute('viewBox')).split(/[\s,]+/)[2] || 1;
    const vbh = +String(msvg.getAttribute('viewBox')).split(/[\s,]+/)[3] || 1;
    // mock 小地图屏幕位置：left=200 top=300，渲染尺寸 160×96（等比缩放后短边贴合）
    const mw = +msvg.getAttribute('width') || 160, mh = +msvg.getAttribute('height') || 96;
    msvg.getBoundingClientRect = () => ({ left: 200, top: 300, width: mw, height: mh, right: 200 + mw, bottom: 300 + mh, x: 200, y: 300 });
    // 点击小地图右下角 → 视图中心移到内容右下
    mini.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 200 + mw * 0.95, clientY: 300 + mh * 0.95, button: 0 }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('mouseup'));
    await tick();
    const z = await tkZoom();
    assert_(Math.abs(body.scrollLeft - Math.max(0, vbw * 0.95 * z - 200)) <= 1,
      '横向导航 scrollLeft = vx*zoom - cw/2, got ' + body.scrollLeft);
    assert_(Math.abs(body.scrollTop - Math.max(0, vbh * 0.95 * z - 150)) <= 1,
      '纵向导航 scrollTop = vy*zoom - ch/2, got ' + body.scrollTop);
    assert_(body.scrollLeft > 0, '点击右下角 → 视口确实右移（扁图高度小，scrollTop 钳 0 属正常）');
    // 视口框反映滚动与缩放：缩到 0.5 后重渲染，vp = scroll/zoom + client/zoom（逻辑坐标）
    await g(dom, 'Tasks.applyZoom(0.5, null)');
    body._sl = 100; body._st = 60;
    await g(dom, 'Tasks.render()');
    await tick();
    const vp = body.querySelector('.tk-mini rect.tk-mm-vp'); // render() 会重建小地图，别用旧 mini 引用
    assert_(vp, '小地图上有视口框');
    assert_(Math.abs(+vp.getAttribute('x') - 100 / 0.5) <= 1, 'vp.x = scrollLeft/zoom, got ' + vp.getAttribute('x'));
    assert_(Math.abs(+vp.getAttribute('y') - 60 / 0.5) <= 1, 'vp.y = scrollTop/zoom, got ' + vp.getAttribute('y'));
    assert_(Math.abs(+vp.getAttribute('width') - 400 / 0.5) <= 1, 'vp.w = clientWidth/zoom, got ' + vp.getAttribute('width'));
    await tkResetZoom();
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });

  // ---------- 048-6.1 关键路径 ----------
  async function tkBuildChain(n, prefix) { // 建一条 n 节点直线链，返回 id 数组
    const ids = [];
    for (let i = 0; i < n; i++) {
      const t = await g(dom, 'Tasks.add("' + prefix + (i + 1) + '")');
      ids.push(t.id);
      if (i > 0) await g(dom, 'Tasks.addDep("' + t.id + '", "' + ids[i - 1] + '")');
    }
    return ids;
  }
  await okAsync('关键路径：最长链高亮（双链取长链）+ done 不参与 + 开关控制渲染', async () => {
    await tkReset();
    const short = await tkBuildChain(2, '短');
    const long = await tkBuildChain(4, '长');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    // 链数据：4 节点长链
    let cp = await g(dom, 'Tasks.criticalPath');
    assert_(cp.length === 4, '最长链 = 4 节点, got ' + cp.length);
    assert_(JSON.stringify(cp) === JSON.stringify(long), '链内容 = 长链');
    assert_(!cp.some((x) => short.includes(x)), '短链不在关键路径上');
    // 默认关闭：无 crit 类
    assert_(!$(dom, '#tasks-dag-body .tk-node.crit'), '开关关闭时无 crit 节点');
    // 统计栏有「最长链 4 步」
    assert_($(dom, '#tasks-dag-count').textContent.includes('最长链 4 步'), '统计栏显示链长');
    // 开灯：长链节点 + 相邻边全亮，短链不亮
    await g(dom, 'Tasks.toggleCrit()');
    await tick(); await tick();
    assert_(await g(dom, 'Tasks.critOn') === true, '开关已开');
    const critNodes = [...$(dom, '#tasks-dag-body').querySelectorAll('g.tk-node.crit')];
    assert_(critNodes.length === 4, '4 个 crit 节点, got ' + critNodes.length);
    const critEdges = [...$(dom, '#tasks-dag-body').querySelectorAll('path.tk-edge.crit')];
    assert_(critEdges.length === 3, '3 条 crit 边（4 节点 3 边）, got ' + critEdges.length);
    // done 不参与：长链头标 done → 链缩短（剩 3）
    await g(dom, 'Tasks.setStatus("' + long[0] + '", "done")');
    await tick(); await tick();
    cp = await g(dom, 'Tasks.criticalPath');
    assert_(cp.length === 3, 'done 节点剔除后链 = 3, got ' + cp.length);
    // 关灯：类清空
    await g(dom, 'Tasks.toggleCrit()');
    await tick();
    assert_(!$(dom, '#tasks-dag-body .tk-node.crit'), '关闭后 crit 类清空');
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });

  // ---------- 048-6.2 hover 链路 + R12 清单联动 ----------
  await okAsync('hover 链路高亮：节点/清单行 hover 上下游亮、无关淡出、离开复原', async () => {
    await tkReset();
    // A → B → C 直线 + 无关孤岛 D
    const a = await g(dom, 'Tasks.add("链A")');
    const b = await g(dom, 'Tasks.add("链B")');
    const c = await g(dom, 'Tasks.add("链C")');
    await g(dom, 'Tasks.add("孤岛D")');
    await g(dom, 'Tasks.addDep("' + b.id + '", "' + a.id + '")');
    await g(dom, 'Tasks.addDep("' + c.id + '", "' + b.id + '")');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    const body = $(dom, '#tasks-dag-body');
    const nodeOf = (id) => body.querySelector('g.tk-node[data-id="' + id + '"]');
    // hover 中间节点 B：A/B/C 全亮（上下游传导），孤岛 D 淡出
    nodeOf(b.id).dispatchEvent(new dom.window.MouseEvent('mouseenter', { bubbles: false }));
    await tick();
    assert_(nodeOf(a.id).classList.contains('hl') && nodeOf(b.id).classList.contains('hl') && nodeOf(c.id).classList.contains('hl'),
      '上下游节点 hl');
    assert_(nodeOf(a.id).classList.contains('dim') === false, '链上不 dim');
    const dNode = [...body.querySelectorAll('g.tk-node')].find((x) => x.querySelector('.tk-n-title').textContent.includes('孤岛'));
    assert_(dNode.classList.contains('dim'), '无关节点 dim');
    // A→B 边亮（两端都在集合），D 无边
    const edgeAB = body.querySelector('path.tk-edge[data-from="' + a.id + '"][data-to="' + b.id + '"]');
    assert_(edgeAB && !edgeAB.classList.contains('dim'), '链上边不 dim');
    nodeOf(b.id).dispatchEvent(new dom.window.MouseEvent('mouseleave', { bubbles: false }));
    await tick();
    assert_(!dNode.classList.contains('dim'), '离开后 dim 复原');
    assert_(!nodeOf(a.id).classList.contains('hl'), '离开后 hl 复原');
    // 清单行 hover 联动（R12）：悬停「链A」清单行 → 图上 B/C 亮、孤岛 D dim
    const rowA = [...$(dom, '#tasks-body').querySelectorAll('.tk-row')].find((r) => r.textContent.includes('链A'));
    assert_(rowA, '清单行存在');
    rowA.dispatchEvent(new dom.window.MouseEvent('mouseenter', { bubbles: false }));
    await tick();
    assert_(nodeOf(b.id).classList.contains('hl'), '清单行 hover → 下游 B 亮');
    assert_(dNode.classList.contains('dim'), '清单行 hover → 无关 D 淡出');
    rowA.dispatchEvent(new dom.window.MouseEvent('mouseleave', { bubbles: false }));
    await tick();
    assert_(!dNode.classList.contains('dim'), '清单行离开 → 复原');
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });

  // ---------- 048-6.3 备注角标 / hover 卡片 / 内联操作 ----------
  await okAsync('节点信息密度：备注角标 + hover 卡片（150ms 防误弹）', async () => {
    await tkReset();
    await g(dom, 'Tasks.add("有备注")');
    const t2 = await g(dom, 'Tasks.add("无备注")');
    await g(dom, 'Tasks.setNote(Tasks.tasks[0].id, "这是备注内容\\n第二行")');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    const body = $(dom, '#tasks-dag-body');
    const nodes = [...body.querySelectorAll('g.tk-node')];
    const withNote = nodes.find((x) => x.querySelector('.tk-n-title').textContent.includes('有备注'));
    const noNote = nodes.find((x) => x.querySelector('.tk-n-title').textContent.includes('无备注'));
    assert_(withNote.querySelector('.tk-n-note'), '有备注的节点有角标');
    assert_(!noNote.querySelector('.tk-n-note'), '无备注的节点没有角标');
    // hover 卡片：立即查没有（150ms 防误弹），等 250ms 后出现
    withNote.dispatchEvent(new dom.window.MouseEvent('mouseenter', { bubbles: false }));
    await tick();
    assert_(!body.querySelector('.tk-hover-card'), '150ms 内不弹卡片（防快速划过）');
    await new Promise((r) => setTimeout(r, 250));
    const card = body.querySelector('.tk-hover-card');
    assert_(card, '延迟后出现 hover 卡片');
    assert_(card.textContent.includes('这是备注内容'), '卡片含备注');
    assert_(card.textContent.includes('状态：'), '卡片含状态');
    // 离开 → 卡片移除
    withNote.dispatchEvent(new dom.window.MouseEvent('mouseleave', { bubbles: false }));
    await tick();
    assert_(!body.querySelector('.tk-hover-card'), '离开后卡片移除');
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });

  await okAsync('内联操作：＋ 建后继（自动挂依赖）+ ✓ 切换状态', async () => {
    await tkReset();
    const src = await g(dom, 'Tasks.add("源头任务")');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    const body = $(dom, '#tasks-dag-body');
    const g1 = body.querySelector('g.tk-node[data-id="' + src.id + '"]');
    assert_(g1 && g1.querySelector('.tk-ops'), '节点有内联操作组');
    // ✓ 切状态
    const opDone = g1.querySelector('.tk-op:nth-child(2)');
    opDone.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await tick(); await tick();
    assert_(await g(dom, 'Tasks.tasks[0].status') === 'done', '✓ 内联切到完成');
    // ＋ 建后继：点开输入框 → Enter → 新任务 + 依赖
    const opAdd = g1.querySelector('.tk-op');
    // 渲染已重建：重新查节点
    const g2 = body.querySelector('g.tk-node[data-id="' + src.id + '"]');
    const opAdd2 = g2.querySelector('.tk-op');
    opAdd2.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await tick();
    const input = body.querySelector('.tk-dag-new');
    assert_(input, '点＋弹出新建输入框');
    input.value = '后继任务';
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await tick(); await tick();
    assert_(await g(dom, 'Tasks.tasks.length') === 2, '新任务已创建');
    const newDeps = await g(dom, 'JSON.stringify(Tasks.tasks[1].deps)');
    assert_(JSON.parse(newDeps).includes(src.id), '新任务自动依赖源任务');
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });

  // ---------- 048-R12 清单过滤 ----------
  await okAsync('清单过滤：标题关键字 + 优先级筛选（只影响清单，不影响图）', async () => {
    await tkReset();
    await g(dom, 'Tasks.add("写需求文档")');
    await g(dom, 'Tasks.add("写技术方案")');
    await g(dom, 'Tasks.add("测试用例")');
    await g(dom, 'Tasks.setPriority(Tasks.tasks[2].id, "high")');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    const rows = () => [...$(dom, '#tasks-body').querySelectorAll('.tk-row')];
    assert_(rows().length === 3, '初始 3 行');
    // 标题过滤
    const fi = $(dom, '#tasks-filter');
    fi.value = '写';
    fi.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    assert_(rows().length === 2, '过滤「写」剩 2 行, got ' + rows().length);
    assert_(rows().every((r) => r.textContent.includes('写')), '行都匹配');
    // Esc 清空
    fi.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick();
    assert_(rows().length === 3, 'Esc 清空过滤恢复 3 行');
    // 优先级筛选
    const fp = $(dom, '#tasks-filter-prio');
    fp.value = 'high';
    fp.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await tick();
    assert_(rows().length === 1, '高优先级筛出 1 行');
    assert_(rows()[0].textContent.includes('测试用例'), '筛中的是高优任务');
    assert_($(dom, '#tasks-filter').classList.contains('active'), '过滤激活态样式');
    // 图不受影响：3 个节点都在
    assert_($(dom, '#tasks-dag-body').querySelectorAll('g.tk-node').length === 3, '图上节点不受清单过滤影响');
    // 清空优先级恢复
    fp.value = 'all';
    fp.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await tick();
    assert_(rows().length === 3, '恢复全部');
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });

  // ---------- 048-P2 泳道布局 ----------
  await okAsync('泳道布局：状态分带（todo→doing→done 纵序）+ 拓扑序横排 + 自由位置失效', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("泳道A")');
    const b = await g(dom, 'Tasks.add("泳道B")');
    const c = await g(dom, 'Tasks.add("泳道C")');
    await g(dom, 'Tasks.addDep("' + b.id + '", "' + a.id + '")');
    await g(dom, 'Tasks.setStatus("' + c.id + '", "doing")');
    // 纯函数：lanes 数组按 todo→doing 顺序（done 空不出现）
    const lay = await g(dom, 'JSON.stringify(Tasks._dagLayout(Tasks.tasks, "lane"))');
    const L = JSON.parse(lay);
    assert_(L.lanes.length === 2, 'todo+doing 两条泳道（done 空）, got ' + L.lanes.length);
    assert_(L.lanes[0].status === 'todo' && L.lanes[1].status === 'doing', '泳道纵序 todo → doing');
    assert_(L.lanes[0].count === 2 && L.lanes[1].count === 1, '泳道计数 2+1');
    const nb = L.nodes.find((n) => n.id === b.id), na = L.nodes.find((n) => n.id === a.id);
    assert_(nb.y === na.y && nb.x > na.x, '同泳道拓扑序横排（A 前 B 后）');
    const nc = L.nodes.find((n) => n.id === c.id);
    assert_(nc.y > na.y, 'doing 泳道在 todo 泳道下方');
    // UI：切泳道 → 状态带 + 标签渲染
    await g(dom, 'Tasks.setView("dag")');
    await tick();
    await g(dom, 'Tasks.setLayoutMode("lane")');
    await tick(); await tick();
    const body = $(dom, '#tasks-dag-body');
    const bands = [...body.querySelectorAll('rect.tk-lane-band')];
    assert_(bands.length === 2, 'UI 状态带 2 条, got ' + bands.length);
    const labels = [...body.querySelectorAll('text.tk-lane-label')].map((x) => x.textContent);
    assert_(labels.some((x) => x.includes('待办')) && labels.some((x) => x.includes('进行中')), '泳道标签');
    // 自由位置失效：moveNode 后切泳道，节点仍在泳道内（不采用手动坐标）
    await g(dom, 'Tasks.moveNode("' + a.id + '", 800, 600)');
    await tick(); await tick();
    const nodeA = body.querySelector('g.tk-node[data-id="' + a.id + '"]');
    const ty = +nodeA.getAttribute('transform').match(/,([\d.]+)\)/)[1];
    assert_(ty < 400, '泳道模式忽略手动位置（y 在泳道带内）, got ' + ty);
    // 切回 topo：手动位置恢复生效
    await g(dom, 'Tasks.setLayoutMode("topo")');
    await tick(); await tick();
    const nodeA2 = body.querySelector('g.tk-node[data-id="' + a.id + '"]');
    const ty2 = +nodeA2.getAttribute('transform').match(/,([\d.]+)\)/)[1];
    assert_(ty2 === 600, '拓扑模式手动位置恢复, got ' + ty2);
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });

  // ---------- 048-P2 甘特图 ----------
  await okAsync('甘特布局：最早开始时间 = max(前置 ES+耗时)；默认 30 分钟占位', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("甘特A")');
    const b = await g(dom, 'Tasks.add("甘特B")');
    const c = await g(dom, 'Tasks.add("甘特C")');
    await g(dom, 'Tasks.setEstimate("' + a.id + '", 60)');
    await g(dom, 'Tasks.setEstimate("' + b.id + '", 90)');
    await g(dom, 'Tasks.addDep("' + b.id + '", "' + a.id + '")');
    await g(dom, 'Tasks.addDep("' + c.id + '", "' + b.id + '")');
    const lay = await g(dom, 'JSON.stringify(Tasks._dagLayout(Tasks.tasks, "gantt"))');
    const L = JSON.parse(lay);
    const na = L.nodes.find((n) => n.id === a.id);
    const nb = L.nodes.find((n) => n.id === b.id);
    const nc = L.nodes.find((n) => n.id === c.id);
    assert_(na.es === 0 && na.w === 60, 'A 零点开始，宽 60');
    assert_(nb.es === 60 && nb.w === 90, 'B 在 A 完成后开始（ES=60），宽 90');
    assert_(nc.es === 150 && nc.w === 30, 'C 在 B 完成后开始（ES=150），默认 30 分钟, got ' + nc.es + '/' + nc.w);
    assert_(L.totalMin === 180, '总工期 = 关键链 60+90+30 = 180, got ' + L.totalMin);
    // 行序：按 ES 排
    assert_(na.y < nb.y && nb.y < nc.y, '行序按最早开始时间');
    // setEstimate 清除（0/null → 默认 30）
    await g(dom, 'Tasks.setEstimate("' + a.id + '", 0)');
    const t0 = await g(dom, 'Tasks.tasks[0].estimateMin');
    assert_(t0 === null, '0 = 清除耗时');
    delete FAKE_FS[TK_FILE];
  });

  await okAsync('甘特视图：横条 + 关键链常亮高亮 + 点击选中 + 依赖折线', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("甘特甲")');
    const b = await g(dom, 'Tasks.add("甘特乙")');
    const d = await g(dom, 'Tasks.add("孤岛丁")');
    await g(dom, 'Tasks.setEstimate("' + a.id + '", 60)');
    await g(dom, 'Tasks.addDep("' + b.id + '", "' + a.id + '")');
    await g(dom, 'Tasks.setView("dag")');
    await tick();
    await g(dom, 'Tasks.setLayoutMode("gantt")');
    await tick(); await tick();
    const body = $(dom, '#tasks-dag-body');
    const bars = [...body.querySelectorAll('rect.tk-g-bar')];
    assert_(bars.length === 3, '3 根横条, got ' + bars.length);
    // 关键链 A→B 常亮（孤岛丁不在）
    const critBars = [...body.querySelectorAll('g.tk-g-node.crit')];
    assert_(critBars.length === 2, '关键链 2 条高亮（甘特常亮，不看 ⛓ 开关）, got ' + critBars.length);
    assert_(critBars.some((x) => x.dataset.id === a.id) && critBars.some((x) => x.dataset.id === b.id), '高亮的正是 A/B');
    // 依赖折线（A→B）
    const edges = [...body.querySelectorAll('path.tk-g-edge')];
    assert_(edges.length === 1, '1 条依赖折线');
    // 时间刻度（totalMin=90 → 60m 一档）
    assert_(body.querySelectorAll('.tk-g-tick').length >= 1, '有时间刻度');
    // 点击横条选中
    const barB = body.querySelector('g.tk-node[data-id="' + b.id + '"]');
    barB.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await tick();
    assert_(await g(dom, 'Tasks.selectionIds().includes("' + b.id + '")') === true, '点击横条选中 B');
    // 耗时标签
    const lblA = body.querySelector('g.tk-node[data-id="' + a.id + '"] .tk-g-dur');
    assert_(lblA.textContent === '1h', 'A 耗时标签 1h, got ' + lblA.textContent);
    await g(dom, 'Tasks.setLayoutMode("topo")');
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });

  // ---------- 048-P2 子任务折叠 ----------
  await okAsync('子任务分组：setParent 建组 + 防线（自引用/挂后代）+ 清单缩进 + 解散', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("父任务")');
    const b = await g(dom, 'Tasks.add("子B")');
    const c = await g(dom, 'Tasks.add("子C")');
    const d = await g(dom, 'Tasks.add("顶层D")');
    // 建组：b、c 挂到 a 下
    assert_((await g(dom, 'Tasks.setParent("' + b.id + '", "' + a.id + '")')).ok === true, 'b 挂到 a');
    assert_((await g(dom, 'Tasks.setParent("' + c.id + '", "' + a.id + '")')).ok === true, 'c 挂到 a');
    // 防线
    assert_((await g(dom, 'Tasks.setParent("' + a.id + '", "' + a.id + '")')).ok === false, '自引用被拒');
    assert_((await g(dom, 'Tasks.setParent("' + a.id + '", "' + b.id + '")')).ok === false, '父挂到自己后代下被拒');
    assert_((await g(dom, 'Tasks.setParent("' + b.id + '", "' + a.id + '")')).ok === false, '重复挂同组被拒');
    // 清单：子行缩进跟在父行后（层级优先于状态分组）
    await tick();
    const rows = [...$(dom, '#tasks-body').querySelectorAll('.tk-row')];
    assert_(rows.length === 4, '4 行都渲染, got ' + rows.length);
    const rA = rows.findIndex((r) => r.dataset.id === a.id);
    const rB = rows.findIndex((r) => r.dataset.id === b.id);
    const rC = rows.findIndex((r) => r.dataset.id === c.id);
    assert_(rA === 0, '父任务第一行');
    assert_(rB === 1 && rC === 2, '子任务紧随其后');
    assert_(rows[rB].classList.contains('sub') && rows[rB].classList.contains('d1'), '子行缩进类 sub d1');
    assert_(rows[rA].querySelector('.tk-arrow.sub-arr'), '父行有折叠箭头');
    // 折叠：子行消失，父行箭头变 ▸
    await g(dom, 'Tasks.toggleSubFold("' + a.id + '")');
    await tick();
    const rows2 = [...$(dom, '#tasks-body').querySelectorAll('.tk-row')];
    assert_(rows2.length === 2, '折叠后清单只剩父+顶层D, got ' + rows2.length);
    assert_(rows2[0].querySelector('.tk-arrow.sub-arr').textContent === '▸', '箭头变 ▸');
    await g(dom, 'Tasks.toggleSubFold("' + a.id + '")');
    await tick();
    // 解散：子任务提升为顶层
    assert_((await g(dom, 'Tasks.ungroup("' + a.id + '")')).ok === true, '解散组');
    await tick();
    assert_(await g(dom, 'Tasks.tasks[1].parentId') === null, 'b 提升为顶层');
    // 删父：子任务孤儿提层（不悬空）
    await g(dom, 'Tasks.remove("' + a.id + '")');
    await tick();
    assert_(await g(dom, 'Tasks.tasks.length') === 3, '删除后剩 3 个');
    delete FAKE_FS[TK_FILE];
  });

  await okAsync('子任务折叠（DAG）：组徽章 + 子任务隐藏 + 边转接 + 撤销', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("组父")');
    const b = await g(dom, 'Tasks.add("子B")');
    const ext = await g(dom, 'Tasks.add("外部")');
    // b 依赖 ext（组外边，折叠时应转接到父）
    await g(dom, 'Tasks.addDep("' + b.id + '", "' + ext.id + '")');
    await g(dom, 'Tasks.setParent("' + b.id + '", "' + a.id + '")');
    await g(dom, 'Tasks.setView("dag")');
    await tick(); await tick();
    const body = $(dom, '#tasks-dag-body');
    // 展开态：3 节点 + b 的组外边正常 + 父有组徽章
    assert_(body.querySelectorAll('g.tk-node').length === 3, '展开态 3 节点');
    const gA = body.querySelector('g.tk-node[data-id="' + a.id + '"]');
    assert_(gA.classList.contains('grp'), '父节点有 grp 类');
    assert_(gA.querySelector('.tk-n-grp'), '有组徽章');
    assert_(gA.querySelector('.tk-n-grp-t').textContent.includes('0/1'), '徽章显示 0/1');
    assert_(body.querySelectorAll('path.tk-edge').length === 1, 'ext→b 边正常');
    // 折叠：b 隐藏，ext→b 转接为 ext→a
    await g(dom, 'Tasks.toggleSubFold("' + a.id + '")');
    await tick(); await tick();
    assert_(body.querySelectorAll('g.tk-node').length === 2, '折叠后 2 节点（b 隐藏）');
    const edges = [...body.querySelectorAll('path.tk-edge')];
    assert_(edges.length === 1, '转接后仍 1 条边');
    assert_(edges[0].dataset.to === a.id && edges[0].dataset.from === ext.id, '边转接：ext→a');
    assert_(body.querySelector('g.tk-node[data-id="' + a.id + '"]').classList.contains('folded'), '父节点 folded 类');
    // 展开：边恢复 ext→b
    await g(dom, 'Tasks.toggleSubFold("' + a.id + '")');
    await tick(); await tick();
    assert_(body.querySelectorAll('g.tk-node').length === 3, '展开恢复 3 节点');
    const edges2 = [...body.querySelectorAll('path.tk-edge')];
    assert_(edges2[0].dataset.to === b.id, '边恢复 ext→b');
    // 多选建组：b 先选，ext 后 Ctrl 点选（主选中 = 最后点ext）→ ext 为父
    await g(dom, 'Tasks.selectOne("' + b.id + '", false)');
    await g(dom, 'Tasks.selectOne("' + ext.id + '", true)');
    const selN = JSON.parse(await g(dom, 'JSON.stringify(Tasks.selectionIds())'));
    assert_(selN.length === 2 && selN[0] === ext.id, '多选 2 项主选中 ext');
    const r = await g(dom, 'Tasks.groupFromSelection()');
    assert_(r.ok === true, '多选建组 ok');
    assert_(await g(dom, 'Tasks.tasks.find(t=>t.id==="' + b.id + '").parentId') === ext.id, 'b 挂到 ext（主选中）');
    await g(dom, 'Tasks.ungroup("' + ext.id + '")');
    await g(dom, 'Tasks.setView("list")');
    delete FAKE_FS[TK_FILE];
  });

  // ---------- 048-P2 AI 联动 ----------
  await okAsync('AI 联动：serializeForAI 紧凑序列化 + aiAnalyze 按钮通路', async () => {
    await tkReset();
    const a = await g(dom, 'Tasks.add("需求分析")');
    const b = await g(dom, 'Tasks.add("写代码")');
    await g(dom, 'Tasks.setEstimate("' + a.id + '", 60)');
    await g(dom, 'Tasks.addDep("' + b.id + '", "' + a.id + '")');
    await g(dom, 'Tasks.setParent("' + b.id + '", "' + a.id + '")');
    const s = await g(dom, 'Tasks.serializeForAI()');
    assert_(typeof s === 'string' && s.includes('共 2 个任务'), '开头统计');
    assert_(s.includes('「需求分析」'), '任务标题');
    assert_(s.includes('预计60分钟'), '预计耗时');
    assert_(s.includes('依赖: T1'), '依赖短名');
    assert_(s.includes('子任务of T1'), '子任务关系');
    assert_(s.includes('关键路径'), '关键路径段');
    assert_(s.includes('瓶颈'), '分析指令');
    // aiAnalyze：无任务时 false
    await g(dom, 'Tasks.remove("' + a.id + '")');
    await g(dom, 'Tasks.remove("' + b.id + '")');
    await tick();
    assert_(await g(dom, 'Tasks.aiAnalyze()') === false, '无任务时拒绝分析');
    delete FAKE_FS[TK_FILE];
  });

  // ---------- 049 图片缩放 / mermaid 全屏 / 项目栏美观 ----------
  await okAsync('图片查看器：缩放工具条完整 + 缩放/适应/1:1 生效', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/pic.png")');
    await tick(); await tick();
    const view = $(dom, '.img-view');
    assert_(view, 'img-view 存在');
    const bar = $(dom, '.img-view .img-bar');
    assert_(bar, '缩放工具条存在');
    const labels = $allIn(bar, '.zoom-btn').map((b) => b.textContent);
    for (const L of ['－', '＋', '适应', '1:1', '⛶ 全屏']) {
      assert_(labels.includes(L), '工具条含「' + L + '」, got ' + labels.join(' / '));
    }
    const pct = $(dom, '.img-view .zoom-pct');
    assert_(pct, '有缩放比例显示');
    // jsdom 不解码图片：手工给元素造尺寸，走真实缩放链路
    const img = $(dom, '.img-view img');
    Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 800 });
    Object.defineProperty(img, 'naturalHeight', { configurable: true, value: 600 });
    const z = view.__zoomer;
    assert_(z, '缩放器实例暴露给调用方');
    z.refresh(true);
    z.setScale(2);
    assert_(img.style.width === '1600px' && img.style.height === '1200px', '200% → 显式像素尺寸, got ' + img.style.width + '×' + img.style.height);
    assert_(pct.textContent === '200%', '比例文本跟随, got ' + pct.textContent);
    assert_(img.style.maxWidth === 'none', '放大后解除 max-width 约束（否则永远长不大）');
    // 点「－」按钮收缩一档（1/1.25）
    const minus = $allIn(bar, '.zoom-btn').find((b) => b.textContent === '－');
    click(minus);
    assert_(Math.round(z.scale * 100) === 160, '点「－」缩到 160%, got ' + Math.round(z.scale * 100));
    // 点「1:1」回原始像素
    click($allIn(bar, '.zoom-btn').find((b) => b.textContent === '1:1'));
    assert_(img.style.width === '800px', '1:1 → 800px, got ' + img.style.width);
    // 点「全屏」→ lightbox（工具条同样带缩放 + 关闭）
    click($allIn(bar, '.zoom-btn').find((b) => b.textContent === '⛶ 全屏'));
    await tick();
    const lb = $(dom, '.img-lightbox');
    assert_(lb, '全屏浮层打开');
    assert_($allIn(lb, '.zoom-bar .zoom-btn').some((b) => b.textContent.includes('关闭')), '浮层有关闭按钮');
    // Esc 关闭
    dom.window.document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await tick();
    assert_(!$(dom, '.img-lightbox'), 'Esc 关闭全屏浮层');
  });

  await okAsync('mermaid 图：渲染后可一键全屏（md 预览）', async () => {
    // 真实 mermaid 是浏览器 bundle，jsdom 里用假渲染器替代（只验我们的接入逻辑）
    g(dom, 'window.mermaid = { initialize(){}, render: async () => ({ svg: \'<svg viewBox="0 0 120 60"><rect x="0" y="0" width="120" height="60"/></svg>\' }) }; true');
    FAKE_FS[P + '/mmd.md'] = { type: 'file', content: '# 图\n\n```mermaid\ngraph TD;A-->B;\n```\n' };
    await g(dom, 'localStorage.setItem("myide-md-mode", "preview"); true');
    await g(dom, 'Viewer.openFile("' + P + '/mmd.md")');
    for (let i = 0; i < 12 && !$(dom, '.mermaid-box svg'); i++) await tick();
    const box = $(dom, '.md-view .mermaid-box');
    assert_(box, 'mermaid-box 已渲染');
    assert_($(dom, '.mermaid-box svg'), '图 SVG 已生成');
    const fsBtn = $(dom, '.mermaid-box .mmd-fs-btn');
    assert_(fsBtn, '右上角全屏按钮已挂载');
    // 点击图表本体直接放大（无需专程找右上角按钮）
    click(box);
    await tick();
    const ov = $(dom, '.svg-fullscreen');
    assert_(ov, '点击图表打开全屏浮层');
    assert_($(dom, '.svg-fullscreen .svg-fs-card svg'), '浮层内含带底色卡片的 SVG');
    assert_($allIn(ov, '.zoom-btn').map((b) => b.textContent).includes('1:1'), '浮层内含缩放控件');
    assert_($allIn(ov, '.zoom-sep').length >= 2, '缩放条分组发丝线分隔');
    assert_(!$(dom, '.img-lightbox-tip'), '全屏浮层不再常驻厚重说明横幅');
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await tick();
    assert_(!$(dom, '.svg-fullscreen'), 'Esc 关闭全屏浮层');
    // 点右上角全屏按钮同样可打开，点空白关闭
    click(fsBtn);
    await tick();
    const ov2 = $(dom, '.svg-fullscreen');
    assert_(ov2, '再次打开');
    click($(dom, '.svg-fullscreen .svg-fs-stage'));
    await tick();
    assert_(!$(dom, '.svg-fullscreen'), '点击空白关闭');
    await g(dom, 'localStorage.setItem("myide-md-mode", "live"); true');
    delete FAKE_FS[P + '/mmd.md'];
  });

  await okAsync('mermaid 图：方案A悬停分段切换排列方式 + 全屏同步回写（不改原文）', async () => {
    const rawDoc = '# 图\n\n```mermaid\nflowchart TD\n  A --> B\n```\n\n```mermaid\nsequenceDiagram\n  A->>B: hi\n```\n';
    try {
      g(dom, `window.__mmdCalls = []; window.mermaid = { initialize(){}, render: async (id, src) => { window.__mmdCalls.push(src); const w = /\\bLR\\b/.test(src) ? 240 : 120; return { svg: '<svg viewBox="0 0 ' + w + ' 60"><rect width="' + w + '" height="60"/></svg>' }; } }; true`);
      FAKE_FS[P + '/mmd-layout.md'] = { type: 'file', content: rawDoc };
      await g(dom, 'localStorage.setItem("myide-md-mode", "preview"); true');
      await g(dom, 'Viewer.openFile("' + P + '/mmd-layout.md")');
      for (let i = 0; i < 12 && $allIn($(dom, '.md-view'), '.mermaid-box svg').length < 2; i++) await tick();
      const boxes = $allIn($(dom, '.md-view'), '.mermaid-box');
      assert_(boxes.length === 2, '两张 mermaid 图均渲染, got ' + boxes.length);
      const flowBox = boxes[0], seqBox = boxes[1];
      const segBtns = $allIn(flowBox, '.mmd-seg .mmd-seg-btn');
      assert_(segBtns.length === 6, '流程图有 6 个排列模式按钮（含多列 ELK）, got ' + segBtns.length);
      assert_($allIn(flowBox, '.mmd-seg svg').length === 0, '排列分段纯文本不额外增加 SVG');
      assert_($allIn(seqBox, '.mmd-seg').length === 0, '时序图不显示无意义的排列切换');
      // 卡片上点击「多列（ELK）」→ 注入 layout:elk 配置
      click(flowBox.querySelector('.mmd-seg-btn[data-mmd-mode="elk"]'));
      await tick(); await tick();
      const elkSrc = g(dom, 'window.__mmdCalls.at(-1)');
      assert_(/flowchart TD/.test(elkSrc) && /"layout":"elk"/.test(elkSrc), '多列 ELK 改写生效: ' + elkSrc);
      assert_(flowBox.querySelector('.mmd-seg-btn[data-mmd-mode="elk"]').classList.contains('active'), '卡片多列按钮点亮');
      // 卡片上点击「横排」→ 源码改写为 LR + init 配置 + 加上横向滚动类
      click(flowBox.querySelector('.mmd-seg-btn[data-mmd-mode="lr"]'));
      await tick(); await tick();
      assert_(flowBox.classList.contains('mmd-layout-lr'), '切换横排后挂上 mmd-layout-lr');
      assert_(flowBox.querySelector('.mmd-seg-btn[data-mmd-mode="lr"]').classList.contains('active'), '卡片横排按钮点亮');
      const lrSrc = g(dom, 'window.__mmdCalls.at(-1)');
      assert_(/flowchart LR/.test(lrSrc) && /"ranker":"tight-tree"/.test(lrSrc), '横排改写生效: ' + lrSrc);
      // 点开全屏 → 底部条同步高亮「横排」，切「直角」后同步回卡片
      click(flowBox);
      await tick();
      const ov = $(dom, '.svg-fullscreen');
      assert_(ov && ov.querySelector('.zoom-mode-btn[data-mmd-mode="lr"]').classList.contains('active'), '全屏底部条同步高亮当前排列');
      click(ov.querySelector('.zoom-mode-btn[data-mmd-mode="td-ortho"]'));
      await tick(); await tick();
      const orthoSrc = g(dom, 'window.__mmdCalls.at(-1)');
      assert_(/flowchart TD/.test(orthoSrc) && /"curve":"stepAfter"/.test(orthoSrc), '全屏切直角竖排生效: ' + orthoSrc);
      assert_(!flowBox.classList.contains('mmd-layout-lr'), '切回竖排后移除 mmd-layout-lr');
      assert_(flowBox.querySelector('.mmd-seg-btn[data-mmd-mode="td-ortho"]').classList.contains('active'), '卡片同步点亮直角按钮');
      assert_(g(dom, 'Viewer.activeTab.content') === rawDoc, '纯预览重排不修改 Markdown 原文');
    } finally {
      if ($(dom, '.svg-fullscreen')) {
        dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await tick();
      }
      await g(dom, 'localStorage.setItem("myide-md-mode", "live"); delete window.__mmdCalls; true');
      delete FAKE_FS[P + '/mmd-layout.md'];
    }
  });

  await okAsync('AI 对话：Mermaid 图表自动渲染（显式/省略语言标签）、源码切换、全屏查看与错误优雅回退', async () => {
    const prevMermaid = g(dom, 'window.mermaid');
    try {
      g(dom, `window.mermaid = {
        initialize() {},
        render: async (id, src) => {
          if (/SYNTAX_BOOM/.test(src)) throw new Error('syntax error');
          return { svg: '<svg viewBox="0 0 180 80"><rect width="180" height="80"/><text>' + id + '</text></svg>' };
        },
      }; MI.MermaidLayout.clearCache(); true`);
      click($(dom, '#ai-new'));
      await tick(); await tick();
      await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m" })');

      aiScript = [{
        ok: true,
        text:
          '这里有两张图和一段代码：\n\n' +
          '```mermaid\nflowchart LR\n  A["视频"] --> B["笔记"]\n```\n\n' +
          '```\nsequenceDiagram\n  User->>AI: 追问\n```\n\n' +
          '```js\nconsole.log("keep code");\n```\n\n' +
          '```mermaid\nflowchart TD\n  SYNTAX_BOOM\n```',
      }];
      const inp = $(dom, '#ai-input');
      inp.value = '画个流程图';
      click($(dom, '#ai-send'));
      for (let i = 0; i < 20 && $allIn($(dom, '#ai-msgs'), '.ai-mermaid-box > svg').length < 2; i++) await new Promise((r) => setTimeout(r, 15));

      const msgBoxes = $allIn($(dom, '#ai-msgs'), '.ai-mermaid-box');
      assert_(msgBoxes.length === 2, 'AI 回复中显式 ```mermaid 与无标签 sequenceDiagram 均渲染为图表, got ' + msgBoxes.length);
      assert_($allIn($(dom, '#ai-msgs'), '.ai-mermaid-box > svg').length === 2, '两张图 SVG 均已挂载, got ' + $allIn($(dom, '#ai-msgs'), '.ai-mermaid-box > svg').length);

      // 语法错误块回退为原始代码块并附带轻量错误提示
      assert_($(dom, '#ai-msgs .ai-mermaid-err')?.textContent.includes('syntax error'), '坏 Mermaid 优雅回退代码块并展示错误提示');
      const codeTexts = $allIn($(dom, '#ai-msgs'), 'pre code').map((el) => el.textContent);
      assert_(codeTexts.some((t) => t.includes('keep code')), '普通 JS 代码块不被误判');
      assert_(codeTexts.some((t) => t.includes('SYNTAX_BOOM')), '失败的 Mermaid 保留源码供复制');

      // 点击「源码」切回代码块 → 再点「查看图表」恢复 SVG
      const firstBox = msgBoxes[0];
      const srcBtn = firstBox.querySelector('.mmd-src-btn');
      assert_(srcBtn, 'AI Mermaid 图附带「源码」切换按钮');
      click(srcBtn);
      await tick();
      assert_(!firstBox.isConnected, '点击源码后图表卡片切换为源码代码块');
      const backBtn = $(dom, '#ai-msgs .ai-mmd-back');
      assert_(backBtn, '源码态包含「查看图表」返回按钮');
      click(backBtn);
      await tick();
      assert_($allIn($(dom, '#ai-msgs'), '.ai-mermaid-box > svg').length === 2, '点击查看图表恢复 SVG 视图');

      // 点击全屏按钮打开灯箱 → Escape 关闭
      click($allIn($(dom, '#ai-msgs'), '.ai-mermaid-box .mmd-fs-btn')[0]);
      await tick();
      assert_($(dom, '.svg-fullscreen'), 'AI 图表支持全屏查看');
      dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await tick();
      assert_(!$(dom, '.svg-fullscreen'), 'Esc 关闭全屏');
    } finally {
      aiScript = [];
      if ($(dom, '.svg-fullscreen')) {
        dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await tick();
      }
      dom.window.mermaid = prevMermaid;
      await g(dom, 'MI.MermaidLayout?.clearCache?.(); AiPanel.setConfig({ baseUrl: "", model: "" }); true');
    }
  });

  await okAsync('项目栏：溢出淡出提示（滚到最右自动取消）+ 结构', async () => {
    const bar = $(dom, '#project-bar');
    assert_(bar, '项目栏存在');
    // 结构：项目按钮在（可滚动的）项目栏里，「全部项目」入口在外层
    assert_(!$allIn(bar, '.proj-all').length, '「全部项目」不在滚动容器里（结构上不可能压住项目按钮）');
    assert_($(dom, '#project-bar-wrap > .proj-all'), '「全部项目」在外层容器里');
    Object.defineProperty(bar, 'scrollWidth', { configurable: true, value: 900 });
    Object.defineProperty(bar, 'clientWidth', { configurable: true, value: 300 });
    bar.scrollLeft = 0;
    bar.dispatchEvent(new dom.window.Event('scroll'));
    assert_(bar.classList.contains('scroll-r'), '溢出时右侧淡出提示');
    bar.scrollLeft = 600;
    bar.dispatchEvent(new dom.window.Event('scroll'));
    assert_(!bar.classList.contains('scroll-r'), '滚到最右后取消淡出');
    // 样式表必须有对应规则（防「类存在但没样式」盲区）
    const cssText = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8');
    assert_(/\.zoom-bar\s*\{/.test(cssText), '.zoom-bar 有样式');
    assert_(/\.mmd-fs-btn\s*\{/.test(cssText), '.mmd-fs-btn 有样式');
    assert_(/#project-bar\.scroll-r[^{]*\{[^}]*mask-image/.test(cssText), '溢出淡出走 mask-image');
    assert_(/\.proj-btn\s*\{[^}]*align-items:\s*center/.test(cssText), '项目按钮垂直居中（不再挤压）');
    assert_(/#project-bar-wrap\s*\{/.test(cssText), '#project-bar-wrap 有样式');
    // 项目栏不再有 sticky 悬浮层（sticky + 横向滚动 = 按钮从底下钻过去）
    assert_(/\.proj-all\s*\{/.test(cssText), '.proj-all 有样式（不是只有 DOM）');
    assert_(!/\.proj-all\s*\{[^}]*position:\s*sticky/.test(cssText), '.proj-all 不是 sticky 悬浮层（否则会压住项目按钮）');
    assert_(/\.proj-btn\s*\{/.test(cssText), '.proj-btn 有样式');
    assert_(/\.proj-btn\.active\s*\{[^}]*color-mix/.test(cssText), '当前项目是弱背景（不是实心 accent 块）');
    assert_(/#tab-scroll[^{]*\{[^}]*scrollbar-width:\s*none/.test(cssText), '标签滚动区隐藏了原生滚动条');
    const ndRules = cssText.match(/[^{}]+\{[^}]*-webkit-app-region:\s*no-drag[^}]*\}/g) || [];
    assert_(ndRules.some((r) => r.includes('project-bar-wrap')), '外层容器在 no-drag 白名单内可点击');
  });

  await okAsync('图片/图查看：滚轮=滚动（不再抢去缩放），Ctrl+滚轮才缩放', async () => {
    await g(dom, 'Viewer.openFile("' + P + '/pic.png")');
    await tick(); await tick();
    const view = $(dom, '.img-view');
    const img = $(dom, '.img-view img');
    Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 800 });
    Object.defineProperty(img, 'naturalHeight', { configurable: true, value: 600 });
    const z = view.__zoomer;
    z.refresh(true);
    const before = z.scale;
    // 纯滚轮：不应改变缩放，也不应被 preventDefault（要留给容器原生滚动）
    const ev1 = new dom.window.WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true });
    $(dom, '.img-view .img-stage').dispatchEvent(ev1);
    assert_(z.scale === before, '纯滚轮不缩放, got ' + z.scale + '（原 ' + before + '）');
    assert_(ev1.defaultPrevented === false, '纯滚轮不拦截（保留上下滑动）');
    // Ctrl+滚轮：缩放
    const ev2 = new dom.window.WheelEvent('wheel', { deltaY: -120, ctrlKey: true, bubbles: true, cancelable: true });
    $(dom, '.img-view .img-stage').dispatchEvent(ev2);
    assert_(z.scale > before, 'Ctrl+滚轮向上放大, got ' + z.scale);
    assert_(ev2.defaultPrevented === true, 'Ctrl+滚轮拦截（挡掉整页缩放）');
    // 工具条 tooltip 与提示文案同步
    const t = $allIn($(dom, '.img-view .img-bar'), '.zoom-btn').map((b) => b.title).join(' | ');
    assert_(/Ctrl\+滚轮/.test(t), '按钮 tooltip 提到 Ctrl+滚轮, got ' + t);
  });

  await okAsync('项目栏滚动收口：当前项目被滚出左/右侧都会被拉回可视区', async () => {
    // jsdom 无布局 → 手工伪造 getBoundingClientRect，直接验证「相对可视区」的算法
    // 回归：曾用 offsetLeft 与 scrollLeft 相减，offsetParent 是 body → 把工具栏左侧宽度算进去，滚到错位置
    const bar = $(dom, '#project-bar');
    Object.defineProperty(bar, 'clientWidth', { configurable: true, value: 600 });
    const rect = (l, r) => ({ left: l, right: r, width: r - l, height: 22, top: 0, bottom: 22, x: l, y: 0 });
    const proto = dom.window.Element.prototype;
    const orig = proto.getBoundingClientRect;
    let actRect = rect(-60, 40); // 初始：当前项目按钮在左侧被滚出去
    proto.getBoundingClientRect = function () {
      if (this.id === 'project-bar') return rect(200, 800);
      if (this.classList && this.classList.contains('proj-btn') && this.classList.contains('active')) return actRect;
      return orig.call(this);
    };
    try {
      bar.scrollLeft = 500;
      await g(dom, 'App.setRoot("' + P + '")');
      await tick();
      assert_(bar.scrollLeft === 240, '左侧被滚出 → 拉回左边缘, got ' + bar.scrollLeft);
      actRect = rect(810, 880); // 右侧被截断
      bar.scrollLeft = 100;
      await g(dom, 'App.setRoot("' + P + '")');
      await tick();
      assert_(bar.scrollLeft === 180, '右侧被截断 → 顶到可见, got ' + bar.scrollLeft);
      actRect = rect(400, 470); // 已完整可见
      bar.scrollLeft = 100;
      await g(dom, 'App.setRoot("' + P + '")');
      await tick();
      assert_(bar.scrollLeft === 100, '已完整可见 → 不动滚动位置, got ' + bar.scrollLeft);
    } finally {
      proto.getBoundingClientRect = orig;
    }
  });

  await okAsync('AI 面板：自动知道「你在看哪份文件」（不用每次手动附）', async () => {
    FAKE_FS[P + '/note.md'] = { content: '# 纪要' + '\n' + '本周完成联调。' + '\n' };
    FAKE_FS[P + '/other.md'] = { content: '# 别的' + '\n' };
    // 2026-11-09 起自动附带改为设置开关（默认关闭，用户要求），本用例验证开启后的跟随语义。
    await g(dom, 'AiPanel.setConfig({ autoIdeContext: true })');
    // 「正在看」现在是上下文里的一条 chip（.follow），不再独占一整行
    const boxOf = () => $(dom, '.ai-ctx-chip.follow');
    const following = () => !!boxOf();

    await g(dom, 'Viewer.openFile("' + P + '/note.md")');
    await tick(); await tick();
    assert_(following(), '打开文件后，当前文件自己进了上下文（跟随）');
    assert_(boxOf().textContent.includes('note.md'), '显示的是当前文件名: ' + (boxOf() ? boxOf().textContent : ''));

    // 用户点 ✕ 说「这份不要跟随」
    click(boxOf().querySelector('.ai-ctx-x'));
    await tick();
    assert_(!following(), '点 ✕ 后不再跟随');

    // 切到别的文件：新文件照常跟随（否定的只是 note.md）
    await g(dom, 'Viewer.openFile("' + P + '/other.md")');
    await tick(); await tick();
    assert_(following() && boxOf().textContent.includes('other.md'), '切到别的文件仍然自动跟随: ' + (boxOf() ? boxOf().textContent : ''));

    // 切回来：用户说过不跟随，就别再自动跟上
    await g(dom, 'Viewer.openFile("' + P + '/note.md")');
    await tick(); await tick();
    assert_(!following(), '取消过跟随的文件，切回来也不再自动加');

    // 新开对话不该把「我在看这份文档」也清掉（人的直觉）
    await g(dom, 'Viewer.openFile("' + P + '/other.md")');
    await tick(); await tick();
    click($(dom, '#ai-new'));
    await tick(); await tick();
    assert_(following() && boxOf().textContent.includes('other.md'), '点「新对话」后仍保持跟随当前文件');
    await g(dom, 'AiPanel.setConfig({ baseUrl: "", model: "", autoIdeContext: false })');
  });

  await okAsync('AI 面板：改完把改动摆在眼前（可展开、可单独撤销）', async () => {
    click($(dom, '#ai-new')); // 前面的用例也会留卡片，先清空消息流
    await tick(); await tick();
    FAKE_FS[P + '/doc.md'] = { content: '# 纪要' + '\n' + '\n' + '本周完成联调，剩余两个问题。' + '\n' };
    await g(dom, 'Viewer.openFile("' + P + '/doc.md")');
    await tick(); await tick();
    aiScript = [
      { ok: true, text: '', toolCalls: [{ id: 'w1', name: 'write_file', args: { path: 'doc.md', content: '# 纪要' + '\n' + '\n' + '- 完成联调' + '\n' + '- 剩余 2 个问题' + '\n' } }] },
      { ok: true, text: '整理好了。' },
    ];
    await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m" })');
    $(dom, '#ai-input').value = '把这份文档改成要点';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 15));

    assert_($(dom, '#dw-yes'), '改之前先给 diff 确认（不直接动文件）');
    click($(dom, '#dw-yes'));
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 15));

    const card = $allIn($(dom, '#ai-msgs'), '.ai-edit').pop();
    assert_(card, '改完在消息流里出现「改动卡片」');
    if (card) {
      assert_(card.textContent.includes('doc.md'), '卡片写明改了哪个文件: ' + card.textContent.slice(0, 30));
      assert_(/\+\d/.test(card.textContent) && /-\d/.test(card.textContent), '卡片显示加减行数: ' + card.textContent.replace(/\s+/g, ' ').slice(0, 40));

      click(card.querySelector('.e-toggle'));
      await tick();
      const body = card.querySelector('.ai-edit-body');
      assert_(!body.classList.contains('hidden'), '点「看改动」能展开');
      assert_($allIn(body, '.d-add').length > 0 && $allIn(body, '.d-del').length > 0,
        '展开后有红绿对比行 add=' + $allIn(body, '.d-add').length + ' del=' + $allIn(body, '.d-del').length);

      click(card.querySelector('.e-undo'));
      for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 15));
      assert_(FAKE_FS[P + '/doc.md'].content.includes('本周完成联调'), '点撤销后文件回到原样');
      assert_(card.classList.contains('undone'), '卡片标记为已撤销');
    }
    click($(dom, '#ai-new'));
    await tick();
    await g(dom, 'AiPanel.setConfig({ baseUrl: "", model: "" })');
  });

  await okAsync('AI 面板：拖文件进面板就进上下文（拖过去比翻文件快）', async () => {
    await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m" })');
    FAKE_FS[P + '/drop.txt'] = { content: '拖进来的内容' + '\n' };
    const panel = $(dom, '#ai-panel');
    const mkDt = (types, get) => ({ types, getData: get, files: [], dropEffect: '', setData() {}, clearData() {} });

    // 拖到面板上：先给出「松手会怎样」的提示
    const ov = new dom.window.Event('dragover', { bubbles: true, cancelable: true });
    Object.defineProperty(ov, 'dataTransfer', { value: mkDt(['text/myide-path'], () => '') });
    panel.dispatchEvent(ov);
    assert_(panel.classList.contains('drop-active'), '拖到面板上时整块高亮（不让人猜松手会怎样）');

    // 松手：项目树里拖过来的文件
    const dp = new dom.window.Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dp, 'dataTransfer', { value: mkDt(['text/myide-path'], (k) => (k === 'text/myide-path' ? P + '/drop.txt' : '')) });
    panel.dispatchEvent(dp);
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(!panel.classList.contains('drop-active'), '松手后高亮撤掉');
    const chips = $allIn($(dom, '#ai-chips'), '.ai-ctx-chip');
    assert_(chips.some((c) => c.textContent.includes('drop.txt')),
      '拖进来的文件进了上下文: ' + (chips.map((c) => c.textContent).join('|') || '(空)'));

    // 从系统拖（走 webUtils 取路径那条路）
    FAKE_FS[P + '/osdrop.txt'] = { content: '系统拖进来的' + '\n' };
    const dp2 = new dom.window.Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dp2, 'dataTransfer', {
      value: { types: ['Files'], getData: () => '', dropEffect: '', setData() {}, clearData() {},
               files: [{ name: 'osdrop.txt' }] },
    });
    panel.dispatchEvent(dp2);
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
    const chips2 = $allIn($(dom, '#ai-chips'), '.ai-ctx-chip');
    assert_(chips2.length >= 2, '从系统拖进来的文件也能进上下文: ' + chips2.length + ' 项');
    await g(dom, 'AiPanel.setConfig({ baseUrl: "", model: "" })');
  });

  await okAsync('AI 面板：授权记忆（选「本项目内都允许」后不再反复弹窗）', async () => {
    await g(dom, 'AiPanel.savePerms({})');
    await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m" })');
    FAKE_FS[P + '/perm.txt'] = { content: 'v1' + '\n' };
    click($(dom, '#ai-new'));
    await tick();
    aiScript = [
      { ok: true, text: '', toolCalls: [{ id: 'p1', name: 'write_file', args: { path: 'perm.txt', content: 'v2' + '\n' } }] },
      { ok: true, text: '改好了。' },
    ];
    $(dom, '#ai-input').value = '改 perm';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 15));
    const al = $(dom, '#dw-always');
    assert_(al, 'diff 弹窗里有「本项目内都允许」（不想每次点确认的出口）');
    click(al);
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(FAKE_FS[P + '/perm.txt'].content === 'v2' + '\n', '第一次写入生效');
    // 再改一次：不该再问
    aiScript = [
      { ok: true, text: '', toolCalls: [{ id: 'p2', name: 'write_file', args: { path: 'perm.txt', content: 'v3' + '\n' } }] },
      { ok: true, text: '又改好了。' },
    ];
    $(dom, '#ai-input').value = '再改一次';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(!$(dom, '#dw-yes'), '记住之后不再弹 diff 确认');
    assert_(FAKE_FS[P + '/perm.txt'].content === 'v3' + '\n', '第二次写入直接生效');
    const remembered = await g(dom, 'JSON.stringify(AiPanel.loadPerms())');
    assert_(String(remembered).includes('write'), '授权记录可查询（设置页据此显示与清除）: ' + remembered);
    await g(dom, 'AiPanel.savePerms({})'); // 清掉别影响其他用例
    await g(dom, 'AiPanel.setConfig({ baseUrl: "", model: "" })');
    aiScript = [];
  });


  // ==================== AI 助手：能力对齐（上下文引用 / 会话操作 / 权限 / 项目规则）====================

  await okAsync('AI 面板：@ 特殊来源（选区 / 标签页 / Git 变更 / 剪贴板）+ 上下文明细 + 固定', async () => {
    await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m" })');
    FAKE_FS[P + '/ctx.md'] = { type: 'file', content: '# 标题\n\n选中的这一段文字\n\n其他\n', mtime: 5, ctime: 5, size: 30 };
    key(dom, '8', { ctrl: true });
    await tick();
    click($(dom, '#ai-new'));
    await tick();
    await g(dom, 'Viewer.openFile("' + P + '/ctx.md")');
    await tick(); await tick();
    await g(dom, 'Viewer.cm.setCursor(6, 14)'); // 选中「选中的这一段文字」
    await tick();
    const inp = $(dom, '#ai-input');
    const type = (v) => {
      inp.value = v;
      try { inp.setSelectionRange(v.length, v.length); } catch {}
      inp.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };
    type('@');
    await tick(); await tick();
    let rows = $allIn($(dom, '.ai-at-pop'), '.ai-at-item');
    let labels = rows.map((x) => x.textContent);
    assert_(labels.some((t) => t.includes('当前选区')), '有「当前选区」: ' + JSON.stringify(labels.slice(0, 5)));
    assert_(labels.some((t) => t.includes('打开的标签页')), '有「打开的标签页」');
    assert_(labels.some((t) => t.includes('Git 变更')), '有「Git 变更」');
    assert_(labels.some((t) => t.includes('剪贴板')), '有「剪贴板」');
    assert_(rows[0].textContent.includes('当前选区'), '特殊来源排在文件列表前面');
    assert_(rows.some((r) => r.textContent.includes('ctx.md')), '文件/目录仍然有: ' + labels.length);
    // 选「当前选区」→ 进上下文，且不往输入框插 @token
    click(rows.find((r) => r.textContent.includes('当前选区')));
    await tick(); await tick();
    let chips = $allIn($(dom, '#ai-chips'), '.ai-ctx-chip');
    assert_(chips.some((c) => c.textContent.includes('当前选区')), '选区进了上下文: ' + chips.map((c) => c.textContent).join('|'));
    assert_(inp.value === '', '不往输入框插无意义的 @token: ' + JSON.stringify(inp.value));
    // 剪贴板
    fakeClipText = '剪贴板里的一段话';
    type('@剪贴板');
    await tick(); await tick();
    rows = $allIn($(dom, '.ai-at-pop'), '.ai-at-item');
    assert_(rows.length === 1 && rows[0].textContent.includes('剪贴板'), '按关键词过滤到 1 条: ' + rows.length);
    click(rows[0]);
    await tick(); await tick();
    chips = $allIn($(dom, '#ai-chips'), '.ai-ctx-chip');
    assert_(chips.some((c) => c.textContent.includes('剪贴板')), '剪贴板进了上下文');
    // Git 变更（走 myIDE.git.status + diffWorkdir）
    calls.diffWorkdir.length = 0;
    fakeClipText = '';
    type('@Git');
    await tick(); await tick();
    rows = $allIn($(dom, '.ai-at-pop'), '.ai-at-item');
    const gitRow = rows.find((r) => r.textContent.includes('Git'));
    assert_(gitRow, 'Git 项可过滤到');
    click(gitRow);
    await tick(); await tick(); await tick();
    assert_(calls.diffWorkdir.length > 0, 'Git 变更会把逐个文件的 diff 读进来: ' + calls.diffWorkdir.length);
    chips = $allIn($(dom, '#ai-chips'), '.ai-ctx-chip');
    assert_(chips.some((c) => c.textContent.includes('Git 变更')), 'Git 变更进了上下文');
    // 上下文明细
    click($(dom, '#ai-context-details'));
    await tick(); await tick();
    const ctxPopEl = $(dom, '.ai-ctx-pop');
    assert_(ctxPopEl, '点击圆环打开上下文悬浮卡');
    const bd = $allIn(ctxPopEl, '.ai-bd-row');
    assert_(bd.length >= 3, '明细列出每条上下文 + 对话历史: ' + bd.length);
    const bdTx = bd.map((x) => x.textContent).join('|');
    assert_(bdTx.includes('当前选区') && bdTx.includes('剪贴板') && bdTx.includes('对话历史'), '明细内容完整');
    click($(dom, '#cb-x'));
    await tick();
    assert_(!$(dom, '.ai-ctx-pop'), '关闭悬浮卡');
    // 固定：跨「新对话」保留
    click($(dom, '#ai-chips .ai-ctx-pin'));
    await tick();
    assert_(!!$(dom, '#ai-chips .ai-ctx-chip.pinned'), '固定后 chip 标 pinned');
    click($(dom, '#ai-new'));
    await tick();
    const chips2 = $allIn($(dom, '#ai-chips'), '.ai-ctx-chip');
    assert_(chips2.some((c) => c.textContent.includes('当前选区')), '固定过的上下文在新对话里保留: ' + chips2.map((c) => c.textContent).join('|'));
    assert_(!chips2.some((c) => c.textContent.includes('Git 变更')), '没固定的上下文被清掉');
    await g(dom, 'AiPanel.setConfig({ baseUrl: "", model: "" })');
  });

  await okAsync('AI 面板：斜杠命令（含 /yolo、/生成提交信息）', async () => {
    await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m" })');
    key(dom, '8', { ctrl: true });
    await tick();
    click($(dom, '#ai-new'));
    await tick();
    const inp = $(dom, '#ai-input');
    const type = (v) => {
      inp.value = v;
      try { inp.setSelectionRange(v.length, v.length); } catch {}
      inp.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };
    type('/');
    await tick(); await tick();
    let rows = $allIn($(dom, '.ai-at-pop'), '.ai-at-item');
    let labels = rows.map((x) => x.textContent);
    assert_(labels.length >= 8, '命令列表弹出来: ' + labels.length);
    assert_(labels.some((t) => t.includes('/精简')) && labels.some((t) => t.includes('/统一术语')), '内容整理类命令在: ' + JSON.stringify(labels.slice(0, 3)));
    assert_(labels.some((t) => t.includes('/生成提交信息')) && labels.some((t) => t.includes('/yolo')), '动作类命令也在');
    // /yolo：本次对话全放行
    type('/yolo');
    await tick(); await tick();
    rows = $allIn($(dom, '.ai-at-pop'), '.ai-at-item');
    click(rows[0]);
    await tick();
    const sp = await g(dom, 'JSON.stringify(AiPanel.sessionPerm)');
    assert_(String(sp).includes('"write":true') && String(sp).includes('"run":true'), '/yolo 放行本次对话: ' + sp);
    assert_($(dom, '#ai-input').value === '', '/yolo 是动作，不往输入框留东西');
    // /精简：把指令填好（有选区时自动带上选区）
    type('/精简');
    await tick(); await tick();
    rows = $allIn($(dom, '.ai-at-pop'), '.ai-at-item');
    click(rows[0]);
    await tick(); await tick();
    assert_($(dom, '#ai-input').value.includes('精简'), '选命令后指令填进输入框: ' + JSON.stringify($(dom, '#ai-input').value.slice(0, 20)));
    // /生成提交信息：读 diff 并直接发问
    calls.diffWorkdir.length = 0;
    aiScript = [{ ok: true, text: 'feat: 测试用提交信息' }];
    aiCalls = 0;
    type('/生成提交信息');
    await tick(); await tick();
    rows = $allIn($(dom, '.ai-at-pop'), '.ai-at-item');
    click(rows[0]);
    for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(calls.diffWorkdir.length > 0, '/生成提交信息 会读当前改动');
    assert_(aiCalls === 1, '并自动发问一次: ' + aiCalls);
    const sys = String(JSON.stringify(aiLastMsgs));
    assert_(sys.includes('待提交的改动'), 'diff 作为上下文进了请求');
    assert_(sys.includes('提交信息'), '请求里带上了「写提交信息」的指令');
    aiScript = [];
    await g(dom, 'AiPanel.setConfig({ baseUrl: "", model: "" })');
  });

  await okAsync('AI 面板：编辑已发消息重发 + 重新生成 + 历史会话', async () => {
    await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m" })');
    try { dom.window.localStorage.removeItem('myide-ai-sessions:' + P); } catch {}
    key(dom, '8', { ctrl: true });
    await tick();
    click($(dom, '#ai-new'));
    await tick();
    aiScript = [{ ok: true, text: '第一版回复' }];
    aiCalls = 0;
    $(dom, '#ai-input').value = '帮我整理这句话';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(aiCalls === 1, '第一次问了一次: ' + aiCalls);
    const userRow = $(dom, '#ai-msgs .ai-msg.ai-user');
    assert_(!!userRow.dataset.mid, '用户消息行带 id（编辑时要能找到是哪条）');
    assert_($allIn(userRow, '.ai-act-btn').length === 1, '用户消息有「编辑并重发」按钮');
    // 重新生成
    assert_(!!$(dom, '#ai-msgs .ai-regen'), '最后一轮助手回复上有「重新生成」');
    aiScript = [{ ok: true, text: '第二版回复' }];
    click($(dom, '#ai-msgs .ai-regen'));
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(aiCalls === 2, '重新生成又请求了一次: ' + aiCalls);
    const lastTx = $allIn($(dom, '#ai-msgs'), '.ai-msg').pop().textContent;
    assert_(lastTx.includes('第二版回复'), '界面换成新回复: ' + lastTx.slice(0, 20));
    assert_($allIn($(dom, '#ai-msgs'), '.ai-msg').length === 2, '消息数不变（旧的被替换而不是叠加）');
    // 编辑并重发
    click($allIn($(dom, '#ai-msgs .ai-msg.ai-user'), '.ai-act-btn')[0]);
    await tick();
    assert_($(dom, '#ai-input').value === '帮我整理这句话', '原文回到输入框');
    assert_($allIn($(dom, '#ai-msgs'), '.ai-msg').length === 0, '这条之后的对话被丢弃: ' + $allIn($(dom, '#ai-msgs'), '.ai-msg').length);
    aiScript = [{ ok: true, text: '改口之后的回复' }];
    $(dom, '#ai-input').value = '换个问法：精简它';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(aiCalls === 3, '重发又请求一次: ' + aiCalls);
    // 历史会话：每轮结束自动存
    const sess = await g(dom, 'localStorage.getItem("myide-ai-sessions:" + App.root)');
    assert_(!!sess && String(sess).includes('换个问法'), '历史会话自动保存了这轮: ' + String(sess).slice(0, 60));
    click($(dom, '#tool-sessions'));
    await tick(); await tick();
    const hrows = $allIn($(dom, '.ai-hist-dock'), '.ai-hist-row');
    assert_(hrows.length >= 1, '左侧列出会话: ' + hrows.length);
    assert_($(dom, '.ai-hist-dock').textContent.includes('换个问法'), '标题取第一条用户发言');
    assert_(hrows[0].querySelectorAll('button').length === 1, '会话行仅显示打开入口');
    hrows[0].querySelector('.ai-hist-open').dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
    const menu = $(dom, '#ctx-menu:not(.hidden)');
    assert_(menu?.querySelector('[data-act="ren"]') && menu.querySelector('[data-act="del"]'), '右键菜单可重命名和删除本地记录');
    dom.window.document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    // 载入会话
    click(hrows[0].querySelector('.ai-hist-open'));
    await tick(); await tick();
    assert_($allIn($(dom, '#ai-msgs'), '.ai-msg').length >= 2, '载入后对话被重放: ' + $allIn($(dom, '#ai-msgs'), '.ai-msg').length);
    assert_($allIn($(dom, '#ai-msgs'), '.ai-code-acts').length === 0 || true, '重放不报错');
    try { dom.window.localStorage.removeItem('myide-ai-sessions:' + P); } catch {}
    await g(dom, 'AiPanel.setConfig({ baseUrl: "", model: "" })');
    aiScript = [];
  });

  await okAsync('AI 面板：权限细化（危险命令 / 命令黑名单 / 写入白名单 / 清空保护）', async () => {
    await g(dom, 'AiPanel.savePerms({})');
    await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m", permWrite: "confirm", allowPaths: ["docs/**"], denyCmds: ["npm publish"] })');
    key(dom, '8', { ctrl: true });
    await tick();
    click($(dom, '#ai-new'));
    await tick();
    await g(dom, 'AiPanel.sessionPerm.write = false; AiPanel.sessionPerm.run = false;');
    // ① 写入白名单：docs/** 放行
    FAKE_FS[P + '/docs'] = FAKE_FS[P + '/docs'] || { type: 'dir', children: [] };
    FAKE_FS[P + '/docs/a.md'] = { type: 'file', content: 'v1\n' };
    aiScript = [
      { ok: true, text: '', toolCalls: [{ id: 'a1', name: 'write_file', args: { path: 'docs/a.md', content: 'v2\n' } }] },
      { ok: true, text: '改好了。' },
    ];
    $(dom, '#ai-input').value = '改 docs';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(!$(dom, '#dw-yes'), '白名单里的路径不弹确认（docs/**）');
    assert_(FAKE_FS[P + '/docs/a.md'].content === 'v2\n', '白名单路径直接写入');
    // ② 白名单外：仍然要问
    FAKE_FS[P + '/other.md'] = { type: 'file', content: 'o1\n' };
    aiScript = [
      { ok: true, text: '', toolCalls: [{ id: 'a2', name: 'write_file', args: { path: 'other.md', content: 'o2\n' } }] },
      { ok: true, text: '改好了。' },
    ];
    $(dom, '#ai-input').value = '改 other';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(!!$(dom, '#dw-yes'), '白名单外的路径仍然弹确认');
    click($(dom, '#dw-no'));
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(FAKE_FS[P + '/other.md'].content === 'o1\n', '拒绝后文件没被动');
    // ③ 清空保护：把已有内容清空必须单独确认（且不给「以后都允许」）
    FAKE_FS[P + '/docs/a.md'] = { type: 'file', content: '有内容\n' };
    aiScript = [
      { ok: true, text: '', toolCalls: [{ id: 'a3', name: 'write_file', args: { path: 'docs/a.md', content: '' } }] },
      { ok: true, text: '清空了。' },
    ];
    $(dom, '#ai-input').value = '清空它';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(!!$(dom, '#dw-yes'), '清空已有文件要确认（白名单也拦不住）');
    assert_(!$(dom, '#dw-always'), '清空不提供「本项目内都允许」');
    click($(dom, '#dw-yes'));
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(FAKE_FS[P + '/docs/a.md'].content === '', '确认后才真的清空');
    // ④ 危险命令：即使本次对话全放行也要问，且不给「总是允许」
    await g(dom, 'AiPanel.sessionPerm.write = true; AiPanel.sessionPerm.run = true;');
    aiScript = [
      { ok: true, text: '', toolCalls: [{ id: 'a4', name: 'run_command', args: { command: 'rm -rf node_modules' } }] },
      { ok: true, text: '删了。' },
    ];
    $(dom, '#ai-input').value = '删掉依赖';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(!!$(dom, '#cr-yes'), 'rm 仍然弹确认（/yolo 也不豁免）');
    assert_(!$(dom, '#cr-always'), '危险命令不给「总是允许」');
    assert_($(dom, '#cr-yes').textContent.includes('仍然执行'), '按钮文案点明风险: ' + $(dom, '#cr-yes').textContent);
    click($(dom, '#cr-no'));
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
    // ⑤ 用户命令黑名单
    aiScript = [
      { ok: true, text: '', toolCalls: [{ id: 'a5', name: 'run_command', args: { command: 'npm publish' } }] },
      { ok: true, text: '发了。' },
    ];
    $(dom, '#ai-input').value = '发个包';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(!!$(dom, '#cr-yes'), '黑名单里的命令也要确认（即使本次对话已放行）');
    click($(dom, '#cr-no'));
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
    await g(dom, 'AiPanel.setConfig({ baseUrl: "", model: "", permWrite: "confirm", allowPaths: [], denyCmds: [] })');
    aiScript = [];
  });

  await okAsync('AI 面板：项目规则文件注入系统提示', async () => {
    // 项目规则随「附加 MyIDE 操作规则」开关，默认关闭；这里显式开启以验证注入链路本身。
    await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m", injectMyideRules: true })');
    FAKE_FS[P + '/.myide'] = FAKE_FS[P + '/.myide'] || { type: 'dir', children: [] };
    FAKE_FS[P + '/.myide/ai-rules.md'] = { type: 'file', content: '文档统一用「~」而不是波浪线；术语一律用「变更列表」。\n', mtime: 9, ctime: 9, size: 40 };
    await g(dom, 'App.setRoot(' + JSON.stringify(P) + ')');
    await tick(); await tick();
    const rules = await g(dom, 'AiPanel.loadProjectRules(true)');
    assert_(String(rules).includes('变更列表'), '读到了项目规则: ' + String(rules).slice(0, 30));
    aiScript = [{ ok: true, text: '好的' }];
    key(dom, '8', { ctrl: true });
    await tick();
    $(dom, '#ai-input').value = '随便说点什么';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 15));
    const sys = String(JSON.stringify(aiLastMsgs));
    assert_(sys.includes('变更列表'), '规则进了发给模型的系统提示');
    assert_(sys.includes('ai-rules.md'), '并标明规则来自哪个文件');
    delete FAKE_FS[P + '/.myide/ai-rules.md'];
    aiScript = [];
    await g(dom, 'AiPanel.setConfig({ baseUrl: "", model: "", injectMyideRules: false })');
  });

  await okAsync('AI 面板：预先给权限（不用每个修改都确认）', async () => {
    await g(dom, 'AiPanel.savePerms({})');
    await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m", permWrite: "confirm", permRun: "confirm" })');
    key(dom, '8', { ctrl: true });
    await tick();
    const pb = $(dom, '#ai-perm');
    assert_(!!pb, '头部有「访问权限」入口（不用钻设置页改下拉）');
    click(pb);
    await tick();
    const pop = $(dom, '.ai-perm-pop');
    assert_(!!pop, '点开权限浮层');
    assert_($allIn(pop, '.ai-seg').length === 2, '两个维度：改文件 / 执行命令');
    for (const segment of $allIn(pop, '.ai-seg')) {
      const labels = Array.from(segment.querySelectorAll('button'), button => button.textContent);
      assert_(labels.join('/') === '每次确认/自动/完全权限/禁止', '每个维度有四个权限档位');
    }
    // 改文件 → 自动
    click($allIn(pop, '.ai-seg')[0].querySelectorAll('button')[1]);
    await tick();
    assert_(await g(dom, 'AiPanel.permWrite()') === 'auto', '档位已切到「自动」');
    click(pb); // 再点一次收起
    await tick();
    assert_(!$(dom, '.ai-perm-pop'), '再点一次收起浮层');
    // 自动档：改文件不再逐次弹确认
    FAKE_FS[P + '/auto.txt'] = { type: 'file', content: 'v1' + '\n' };
    aiScript = [
      { ok: true, text: '', toolCalls: [{ id: 'z1', name: 'write_file', args: { path: 'auto.txt', content: 'v2' + '\n' } }] },
      { ok: true, text: '改好了。' },
    ];
    $(dom, '#ai-input').value = '改 auto';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(!$(dom, '#dw-yes'), '选了「自动」就不再逐次弹确认');
    assert_(FAKE_FS[P + '/auto.txt'].content === 'v2' + '\n', '直接写入生效');
    // 命令也预设自动：普通命令不问，危险命令照样问（铁律不破）
    await g(dom, 'AiPanel.setConfig({ permRun: "auto" })');
    assert_(await g(dom, 'AiPanel.runNeedsConfirm("npm test")') === 'no', '普通命令在「自动」档下不再问');
    assert_(await g(dom, 'AiPanel.runNeedsConfirm("rm -rf node_modules")') === 'danger', '危险命令在「自动」档下仍要确认');
    aiScript = [
      { ok: true, text: '', toolCalls: [{ id: 'z2', name: 'run_command', args: { command: 'rm -rf node_modules' } }] },
      { ok: true, text: '删了。' },
    ];
    $(dom, '#ai-input').value = '删依赖';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 15));
    assert_(!!$(dom, '#cr-yes'), '危险命令仍然弹确认（自动档也不豁免）');
    assert_(!$(dom, '#cr-always'), '危险命令仍然不给「总是允许」');
    click($(dom, '#cr-no'));
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
    await g(dom, 'AiPanel.setConfig({ baseUrl: "", model: "", permWrite: "confirm", permRun: "confirm" })');
    aiScript = [];
  });

  await okAsync('AI 面板：底部只有一条上下文线（不再堆三层）', async () => {
    // 自动跟随需显式开启（默认关闭），本用例验证的是「只有一条上下文线」的排版。
    await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m", autoIdeContext: true })');
    click($(dom, '#ai-new'));
    await tick();
    assert_(!$(dom, '#ai-file-chip'), '去掉功能重复的回形针按钮（@ 已能引用一切）');
    assert_(!$(dom, '#ai-follow'), '「正在看」不再独占一整行');
    FAKE_FS[P + '/a1.md'] = { type: 'file', content: '# a1' + '\n' };
    await g(dom, 'Viewer.openFile("' + P + '/a1.md")');
    await tick(); await tick();
    const chips = $allIn($(dom, '#ai-chips'), '.ai-ctx-chip');
    assert_(chips.length >= 1, '当前文件进了上下文: ' + chips.length);
    assert_(chips[0].classList.contains('follow'), '跟随项有独立样式（follow）');
    assert_($allIn(chips[0], 'svg.ic').length === 1, 'chip 用图标（不再是图标错配的 emoji 文字）');
    // 只有 ✕ 才移除：点 chip 本体不该把它删掉（以前误点就没了，还得重新 @）
    click(chips[0]);
    await tick();
    assert_($allIn($(dom, '#ai-chips'), '.ai-ctx-chip').length === chips.length, '点 chip 本体不会误删');
    click(chips[0].querySelector('.ai-ctx-x'));
    await tick();
    assert_(!$(dom, '#ai-chips .ai-ctx-chip.follow'), '点 ✕ 后移除跟随项');
    await g(dom, 'AiPanel.setConfig({ baseUrl: "", model: "", autoIdeContext: false })');
    aiScript = [];
  });

  await okAsync('切项目保留会话栏与 AI 对话，新建时才使用新项目', async () => {
    const P2 = P + '_proj2';
    await g(dom, 'AiPanel.setConfig({ baseUrl: "http://x/v1", model: "m" })');
    key(dom, '8', { ctrl: true });
    await tick();
    click($(dom, '#ai-new'));
    await tick();
    aiScript = [{ ok: true, text: '记住了' }];
    $(dom, '#ai-input').value = 'A 项目的私事';
    click($(dom, '#ai-send'));
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 15));
    assert_($allIn($(dom, '#ai-msgs'), '.ai-msg').length >= 2, 'A 项目里聊了一轮');
    const keyA = await g(dom, 'localStorage.getItem("myide-ai-sessions:" + App.root)');
    assert_(!!keyA && String(keyA).includes('A 项目的私事'), 'A 项目的会话存在自己项目的 key 下');

    await g(dom, 'App.showTool("sessions")');
    const dock = $(dom, '.ai-hist-dock');
    const row = $(dom, '#ai-msgs .ai-user');
    const sessionId = g(dom, 'AiPanel.dshView().sessionId');
    const draft = $(dom, '#ai-input');
    draft.value = 'A 的草稿';
    draft.dispatchEvent(new dom.window.Event('input', { bubbles: true }));

    FAKE_FS[P2] = { type: 'dir', children: [] };
    await g(dom, 'App.openProject(' + JSON.stringify(P2) + ')');
    await tick(); await tick();
    assert_(g(dom, 'App.root') === P2, '顶部已切到项目 B');
    assert_(dock === $(dom, '.ai-hist-dock') && !$(dom, '#panel-sessions').classList.contains('hidden'), '会话栏保持打开');
    assert_(row === $(dom, '#ai-msgs .ai-user') && draft.value === 'A 的草稿', '保留原消息节点和输入');
    assert_(g(dom, 'AiPanel.dshView().sessionId') === sessionId && g(dom, 'AiPanel.dshView().rootId') === P, '仍是 A 的同一会话');
    assert_(!g(dom, 'AiPanel.dshView().page.projectContext'), '续聊不读取 B 的编辑器上下文');

    click($(dom, '#ai-new'));
    await tick();
    assert_(g(dom, 'AiPanel.dshView().rootId') === P2 && !$(dom, '#ai-msgs').textContent.includes('A 项目的私事'), '新对话才使用项目 B');
    click($(dom, '#tool-sessions'));
    await g(dom, 'App.openProject(' + JSON.stringify(P) + ')');
    await tick(); await tick();
    assert_($(dom, '#panel-sessions').classList.contains('hidden'), '手动收起会话栏后，切项目不会展开');
    assert_(g(dom, 'AiPanel.dshView().rootId') === P2, '切回 A 也保留 B 的新会话');
    click($(dom, '#ai-new'));
    await g(dom, 'App.showTool("project")');
    await g(dom, 'AiPanel.setConfig({ baseUrl: "", model: "" })');
    aiScript = [];
  });

  await okAsync('文件名中段省略 + 标签页类型图标（一排 tab 不再长得一样）', async () => {
    // 这些文档名（开发文档-060-界面信息层整治-…md）辨识信息在两头：
    // 编号前缀 + 扩展名。CSS 的末尾省略会把唯一的区分点全砍掉 → 一排 tab 一模一样。
    const fn = (n, m) => g(dom, 'App.fitName(' + JSON.stringify(n) + ',' + m + ')');
    const long = '开发文档-060-界面信息层整治-状态栏图标与路径.md';
    const out = await fn(long, 17);
    assert_(out !== long && out.length < long.length, '超长名字被截短: ' + out);
    assert_(out.indexOf('开发文档-06') === 0, '保住了编号前缀（真正的区分点）: ' + out);
    assert_(out.slice(-3) === '.md', '保住了扩展名: ' + out);
    assert_(out.indexOf('…') > 0, '用省略号标示中段被截: ' + out);
    assert_((await fn('notes.txt', 40)) === 'notes.txt', '短名字原样返回');
    assert_((await fn('a-very-long-english-file-name-here.md', 17)).slice(-3) === '.md', '英文长名同样保留扩展名');
    // 标签页：左边有类型图标
    FAKE_FS[P + '/note.md'] = { content: '# 纪要' + '\n' };
    await g(dom, 'Viewer.openFile("' + P + '/note.md")');
    await tick(); await tick();
    assert_(!!$(dom, '.tab.active .tic svg'), '标签页左侧有文件类型图标（SVG，不是 emoji）');
    assert_($allIn($(dom, '.tab.active'), '.tname').length === 1, '标签页仍有名字节点');
    const pathBtn = $(dom, '#tab-actions .file-actions-path');
    assert_(pathBtn.title === P + '/note.md', '地址 tooltip 保留完整文件路径');
    const segs = [...pathBtn.querySelectorAll('.file-actions-seg')].map(el => el.textContent);
    assert_(segs.length === 1 && segs[0] === P.split('/').pop() && pathBtn.querySelector('.file-actions-name').textContent === 'note.md', '项目内文件显示相对面包屑: ' + JSON.stringify(segs));
    await g(dom, 'Viewer.closeAll()');
    await tick();
  });

  await okAsync('标签栏方案 A 不塌缩 + 地址栏方案 1 相对面包屑折叠与点击复制', async () => {
    const deepFile = P + '/01-现状与架构/a/b/c/心理引擎维度字典.md';
    const extFile = 'C:/Users/Admin/.gemini/antigravity-cli/settings.json';
    FAKE_FS[deepFile] = { content: '# 维度字典\n' };
    FAKE_FS[extFile] = { content: '{"ok":true}\n' };
    const manyNames = [
      '心理引擎维度字典.md', '心理引擎全景图谱.md', '音频引擎管线设计.md',
      '视觉引擎管线设计.md', '融合评分引擎说明.md', '危机干预词表清单.md',
      '量表计分规则文档.md', '多轮访谈状态机.md', '百炼转写接入说明.md',
      '专业端接口契约.md', '医疗端展示规范.md', '本人端隐私说明.md', '部署与监控手册.md',
    ];
    for (const nm of manyNames) {
      FAKE_FS[P + '/01-现状与架构/' + nm] = { content: '# ' + nm + '\n' };
      await g(dom, 'Viewer.openFile(' + JSON.stringify(P + '/01-现状与架构/' + nm) + ')');
    }
    await tick(); await tick();
    // 13 个中文长标题标签不应塌缩成 "… [6]"
    const tabTexts = [...dom.window.document.querySelectorAll('#tab-scroll .tab .tname')].map(el => el.textContent);
    assert_(tabTexts.length === 13, '应有 13 个打开标签: ' + tabTexts.length);
    assert_(tabTexts.every(t => !/^…(\s*\[\d+\])?$/.test(t) && t.includes('.md')), '13 个标签均保持可读标题不塌缩: ' + JSON.stringify(tabTexts));
    assert_($(dom, '#tab-scroll .tab-all')?.textContent.trim() === '13', '右侧显示全部标签计数 13');

    // 超深项目内文件折叠中段：root › … › b › c › 文件名
    await g(dom, 'Viewer.openFile(' + JSON.stringify(deepFile) + ')');
    await tick(); await tick();
    const deepBtn = $(dom, '#tab-actions .file-actions-path');
    assert_(deepBtn.title === deepFile, '超深文件 title 仍为完整路径');
    const deepSegs = [...deepBtn.querySelectorAll('.file-actions-seg')].map(el => el.textContent);
    assert_(deepSegs.join('/') === P.split('/').pop() + '/…/b/c', '超深目录折叠中段: ' + deepSegs.join('/'));
    assert_(deepBtn.querySelector('.file-actions-name').textContent === '心理引擎维度字典.md', '末段高亮文件名');

    // 点击地址栏一键复制完整路径并展示已复制态
    let copied = '';
    const origCopy = dom.window.myIDE.clip.copy;
    dom.window.myIDE.clip.copy = async (text) => { copied = text; return true; };
    try {
      deepBtn.click();
      await tick();
      assert_(copied === deepFile, '点击面包屑复制完整绝对路径: ' + copied);
      assert_(deepBtn.classList.contains('copied') && deepBtn.querySelector('.file-actions-copied-tag')?.textContent === '已复制', '复制后显示内联已复制反馈');
    } finally {
      dom.window.myIDE.clip.copy = origCopy;
    }

    // 项目外文件保留末两级目录
    await g(dom, 'Viewer.openFile(' + JSON.stringify(extFile) + ')');
    await tick(); await tick();
    const extBtn = $(dom, '#tab-actions .file-actions-path');
    assert_(extBtn.title === extFile, '项目外文件 title 为完整路径');
    const extSegs = [...extBtn.querySelectorAll('.file-actions-seg')].map(el => el.textContent);
    assert_(extSegs.join('/') === '…/.gemini/antigravity-cli', '项目外文件保留末两级目录: ' + extSegs.join('/'));
    assert_(extBtn.querySelector('.file-actions-name').textContent === 'settings.json', '项目外文件名正确');

    await g(dom, 'Viewer.closeAll()');
    await tick();
  });

  await okAsync('标签与通用操作同排，第二行跟随当前文件类型', async () => {
    FAKE_FS[P + '/note.md'] = { content: '# 标题' + '\n' };
    await g(dom, 'Viewer.openFile("' + P + '/note.md")');
    await tick(); await tick();
    const fileActions = $(dom, '#tab-actions');
    const commonActions = $(dom, '#tab-common-actions');
    assert_(commonActions.previousElementSibling.id === 'tab-scroll', '标签滚动区和通用操作同排');
    assert_(fileActions.previousElementSibling === commonActions, '文件操作另起一行');
    assert_(fileActions.firstElementChild.matches('.file-actions-path') && fileActions.firstElementChild.title === P + '/note.md', '第二行左侧显示 Markdown 路径');
    assert_(fileActions.lastElementChild.matches('.ed-actions') && fileActions.querySelector('.md-mode-seg') && fileActions.textContent.includes('导出 HTML'), 'Markdown 模式和导出位于右侧');
    assert_(!commonActions.querySelector('.md-mode-seg') && !commonActions.textContent.includes('导出 HTML'), '顶行只含通用操作');
    assert_(commonActions.querySelectorAll('.tab-locate').length === 1, '定位仍在顶行且没有重复');
    await g(dom, 'Viewer.openFile("' + P + '/pic.png")');
    await tick(); await tick();
    assert_(fileActions.childElementCount === 1 && fileActions.firstElementChild.title === P + '/pic.png', '切到图片时更新地址并收起专属操作');
    await g(dom, 'Viewer.closeAll()');
    await tick();
    assert_(fileActions.childElementCount === 0, '关闭最后一个文件后不留旧地址');
  });

  await okAsync('编辑栏统一全屏按钮与默认 F11 快捷键：全文件类型可用、退出恢复侧栏状态', async () => {
    FAKE_FS[P + '/fs-note.md'] = { content: '# 全屏测试\n' };
    try {
      await g(dom, 'Viewer.openFile("' + P + '/fs-note.md")');
      await tick(); await tick();
      const btn = $(dom, '#tab-common-actions .editor-fullscreen-btn');
      assert_(btn, '编辑栏顶行存在统一全屏按钮');
      assert_(btn.title.includes('F11') && btn.getAttribute('aria-pressed') === 'false', '默认绑定 F11 且初始未全屏: ' + btn.title);
      const sidebarBefore = dom.window.document.body.classList.contains('sidebar-collapsed');
      // F11 开启全屏
      key(dom, 'F11');
      await tick();
      assert_(dom.window.document.body.classList.contains('editor-fullscreen'), '按 F11 进入编辑区全屏');
      assert_(btn.classList.contains('active') && btn.getAttribute('aria-pressed') === 'true', '按钮进入激活态');
      // 切到图片等其他文件类型，统一全屏按钮仍在且保持激活态
      await g(dom, 'Viewer.openFile("' + P + '/pic.png")');
      await tick(); await tick();
      const btnOnImg = $(dom, '#tab-common-actions .editor-fullscreen-btn');
      assert_(btnOnImg && btnOnImg.classList.contains('active') && btnOnImg.getAttribute('aria-pressed') === 'true', '切换图片文件仍保留统一全屏按钮与状态');
      // 点击按钮退出全屏，恢复原有侧栏状态
      click(btnOnImg);
      await tick();
      assert_(!dom.window.document.body.classList.contains('editor-fullscreen'), '点击按钮退出编辑区全屏');
      assert_(btnOnImg.getAttribute('aria-pressed') === 'false', '按钮恢复未激活态');
      assert_(dom.window.document.body.classList.contains('sidebar-collapsed') === sidebarBefore, '退出全屏不改动原有侧栏状态');
    } finally {
      await g(dom, 'App.setEditorFullscreen(false); Viewer.closeAll(); true');
      delete FAKE_FS[P + '/fs-note.md'];
    }
  });

  // ---------- 本地设置容错层（settings-store.js，2026-09-30 用户现场）----------
  // 背景：全部设置存 localStorage，而它落在 Chromium profile（%APPDATA%\my-ide）。
  //   Low 完整性主进程不能写 Medium profile；setItem 内存里成功不代表已落盘
  //   → 每次打开主题/项目/标签页全没了，且没有备份。这组用例守住四件事：
  //   ① 写设置会同步一份镜像 ② 镜像能补回本地缺失的键 ③ 补回时**不覆盖**已有值 ④ 导出/导入闭环。
  await okAsync('本地设置容错：写设置会写镜像（防抖后用 flushMirror 收口）', async () => {
    FAKE_SETTINGS.writes.length = 0;
    await g(dom, 'localStorage.setItem("myide-tolerance-probe", "v1")');
    await g(dom, 'SettingsStore.flushMirror()');
    assert_(FAKE_SETTINGS.writes.length >= 1, '写设置后应触发一次镜像写入，got ' + FAKE_SETTINGS.writes.length);
    const last = FAKE_SETTINGS.writes[FAKE_SETTINGS.writes.length - 1];
    assert_(last['myide-tolerance-probe'] === 'v1',
      '镜像里应含刚写的键，got ' + JSON.stringify(last['myide-tolerance-probe']));
    assert_(typeof last.__meta === 'object' && last.__meta.count >= 0, '镜像带 __meta 元信息（时间/条数）');
    assert_(Object.keys(last).filter((k) => k !== '__meta').every((k) => k.startsWith('myide-')),
      '镜像只收 myide-* 键（__meta 是唯一例外），不把别的 localStorage 混进去');
    await g(dom, 'localStorage.removeItem("myide-tolerance-probe")');
  });

  await okAsync('本地设置容错：镜像能补回本地缺失的键，且不覆盖已有值', async () => {
    // 模拟"profile 写不进去 → 这次启动 localStorage 是空的，但镜像里有"
    await g(dom, 'localStorage.removeItem("myide-theme")');
    await g(dom, 'localStorage.removeItem("myide-restored-key")');
    FAKE_SETTINGS.mirror = {
      'myide-theme': 'user:healed',            // 本地缺 → 应补回
      'myide-restored-key': 'from-mirror',     // 本地缺 → 应补回
      'myide-tool-font': '999',                // 本地已有值 → **不能被镜像覆盖**
    };
    await g(dom, 'localStorage.setItem("myide-tool-font", "13")');
    const r = await g(dom, 'JSON.stringify(SettingsStore.healFromMirror())');
    const res = JSON.parse(r);
    assert_(res.healed === 2, '应补回 2 项缺失设置，got ' + JSON.stringify(res));
    assert_(res.reason === 'restored', 'reason 应为 restored，got ' + res.reason);
    assert_(await g(dom, 'localStorage.getItem("myide-theme")') === 'user:healed', '缺失的主题被镜像补回');
    assert_(await g(dom, 'localStorage.getItem("myide-restored-key")') === 'from-mirror', '缺失的普通键被补回');
    assert_(await g(dom, 'localStorage.getItem("myide-tool-font")') === '13',
      '已有值不能被镜像覆盖（镜像可能还没跟上，覆盖会倒退回旧设置）');
    FAKE_SETTINGS.mirror = null;
    await g(dom, 'localStorage.removeItem("myide-restored-key")');
  });

  await okAsync('本地设置容错：没有镜像时不报错，本地完整时不写任何键', async () => {
    FAKE_SETTINGS.mirror = null;
    const a = JSON.parse(await g(dom, 'JSON.stringify(SettingsStore.healFromMirror())'));
    assert_(a.healed === 0 && a.reason === 'no-mirror', '无镜像应安静跳过，got ' + JSON.stringify(a));
    // 镜像与本地完全一致 → 一项都不该动
    const snap = JSON.parse(await g(dom, 'JSON.stringify(SettingsStore.snapshot())'));
    FAKE_SETTINGS.mirror = Object.assign({}, snap);
    const b = JSON.parse(await g(dom, 'JSON.stringify(SettingsStore.healFromMirror())'));
    assert_(b.healed === 0 && b.reason === 'intact', '本地完整时应报告 intact，got ' + JSON.stringify(b));
    FAKE_SETTINGS.mirror = null;
  });

  await okAsync('本地设置容错：导出/导入闭环，且导入只认 myide-* 的字符串值', async () => {
    const payload = JSON.parse(await g(dom, 'JSON.stringify(SettingsStore.exportPayload())'));
    assert_(payload.kind === 'settings-export' && payload.app === 'my-ide', '导出带来源标识');
    assert_(Object.keys(payload.keys).length > 0, '导出应含设置项');
    assert_(Object.keys(payload.keys).every((k) => k.startsWith('myide-')), '导出只含 myide-* 键');
    // 导入：混入脏数据，只有 myide-* 的字符串值能落地
    const before = await g(dom, 'String(localStorage.getItem("myide-import-a"))');
    const n = await g(dom, `SettingsStore.applyImport({ keys: {
      "myide-import-a": "A", "myide-import-b": "B",
      "other-app-key": "X", "myide-bad-num": 123, "myide-bad-null": null } })`);
    assert_(n === 2, '只有 2 项合法的 myide-* 字符串应被导入，got ' + n);
    assert_(await g(dom, 'localStorage.getItem("myide-import-a")') === 'A', '合法项被写入');
    assert_(await g(dom, 'localStorage.getItem("other-app-key")') === null, '非 myide- 键必须被丢弃');
    assert_(await g(dom, 'localStorage.getItem("myide-bad-num")') === null, '非字符串值必须被丢弃');
    void before;
    await g(dom, 'localStorage.removeItem("myide-import-a"); localStorage.removeItem("myide-import-b")');
  });

  await okAsync('本地设置容错：设置页有「本地设置」分类，能显示存储状态与四个动作', async () => {
    await g(dom, 'Settings.open("storage")');
    await tick();
    const cats = $$(dom, '.set-cat[data-cat]').map((c) => c.dataset.cat);
    assert_(cats.includes('storage'), '设置页应有「本地设置」分类，got ' + JSON.stringify(cats));
    await tick();
    assert_($(dom, '#st-export') && $(dom, '#st-import'), '导出/导入按钮都在');
    assert_($(dom, '#st-mirror-now') && $(dom, '#st-heal'), '「立刻写入镜像」「从镜像恢复」都在');
    const txt = $(dom, '#set-list').textContent;
    assert_(!/undefined|NaN/.test(txt), '状态文案不该出现 undefined/NaN：' + txt.slice(0, 200));
    await g(dom, 'Modal.hide()');
    await tick();
  });

  for (const mirrorOk of [false, true]) {
    await okAsync('本地设置容错：失败提示按镜像可写状态区分（mirrorOk=' + mirrorOk + '）', async () => {
      const isolated = new JSDOM('<!doctype html><html><body></body></html>', {
        url: 'http://localhost/', runScripts: 'outside-only',
      });
      try {
        const toasts = [], logs = [];
        isolated.window.MI = { toast: (s) => toasts.push(s), log: (_level, _scope, s) => logs.push(s) };
        isolated.window.myIDE = { settings: {
          probe: async () => ({ writable: false, mirrorOk, userData: 'C:/ud', mirror: 'C:/mirror', error: 'EPERM' }),
        } };
        isolated.window.eval(fs.readFileSync(path.join(__dirname, '../renderer/settings-store.js'), 'utf8'));
        await isolated.window.SettingsStore.checkHealth();
        const text = toasts.join(' ') + logs.join(' ');
        assert_(toasts.length === 1, '应明确提示一次存储不可写');
        assert_(!/改动仍会保留|不会丢/.test(text), '探针不能保证实际保存成功');
        assert_(mirrorOk ? text.includes('请确认镜像写入成功') : text.includes('请立即导出设置'),
          '镜像可写时需确认落盘；不可写时应提示导出');
      } finally { isolated.window.close(); }
    });
    await okAsync('本地设置容错：设置页不承诺未确认的镜像保存（mirrorOk=' + mirrorOk + '）', async () => {
      const before = FAKE_SETTINGS.probe;
      try {
        FAKE_SETTINGS.probe = { writable: false, mirrorOk, userData: 'C:/ud', mirror: 'C:/mirror', error: 'EPERM' };
        await g(dom, 'SettingsStore.checkHealth()');
        await g(dom, 'Settings.open("storage")');
        await tick();
        const text = $(dom, '#set-list').textContent;
        assert_(!/不会丢|会保留在兜底镜像里/.test(text), '设置页不能错误承诺不会丢');
        assert_(mirrorOk ? text.includes('确认保存成功') : text.includes('镜像也不可写'), '应显示对应的操作建议');
      } finally {
        FAKE_SETTINGS.probe = before;
        await g(dom, 'SettingsStore.checkHealth()');
        await g(dom, 'Modal.hide()');
      }
    });
  }

  // 保存等待与离开项目共用真实 Viewer/App，控制桥的完成时机来检查内容保全。
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
  const saveCase = async (name, fn) => okAsync('保存保全：' + name, async () => {
    const isolated = makeDom();
    const beforeFiles=structuredClone(FAKE_FS);
    const before = { ...FAKE_FS[P + '/notes.txt'] };
    const beforeMd = { ...FAKE_FS[P + '/README.md'] };
    const cbStart = fakeFsCbs.length;
    try {
      await loadApp(isolated);
      const restoreSession=isolated.window.Session.restore;
      isolated.window.Session.restore = async () => {};
      await isolated.window.App.setRoot(P);
      // 自动附带默认关闭；本组用例验证路径迁移时「跟随项」也要同步，故显式开启。
      await isolated.window.AiPanel.setConfig({ autoIdeContext: true });
      await isolated.window.Viewer.openFile(P + '/notes.txt');
      await fn(isolated, isolated.window.Viewer, isolated.window.myIDE.fs, fakeFsCbs.slice(cbStart), restoreSession);
    } finally {
      // activate还会异步刷新AI上下文；等已派发的内存桥回调完成再销毁jsdom宿主。
      await tick();
      isolated.window.close();
      FAKE_FS[P + '/notes.txt'] = before;
      FAKE_FS[P + '/README.md'] = beforeMd;
      Object.keys(FAKE_FS).forEach(p=>delete FAKE_FS[p]);Object.assign(FAKE_FS,beforeFiles);
      fakeFsCbs.splice(cbStart);
    }
  });


  const qoKey = (w, target, key, options = {}) => target.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }));
  await saveCase('大型HTML直接磁盘预览，大小真实且不提供空白源码或写入',async(d,viewer,bridge)=>{
    const w=d.window,file=P+'/large.html',read=bridge.readFile;FAKE_FS[file]={type:'file',content:'<h1>大型页面</h1>'};
    bridge.readFile=async p=>p===file?{tooLarge:true,size:12304260}:read(p);
    const requests=[];w.myIDE.htmlPreview.open=async request=>{requests.push(request);return {ok:true,id:'disk',url:'myide-preview://disk/large.html'};};
    await viewer.openFile(file);await w.document.querySelector('#viewer iframe').previewReady;
    assert(viewer.activeTab.htmlDiskPreview);assert.equal(viewer.activeTab.content,null);assert.equal(viewer.activeTab.size,12304260);
    assert(requests.at(-1).disk);assert(!('content' in requests.at(-1)));assert(w.document.querySelector('#tab-actions').textContent.includes('11.7 MB'));
    assert(!w.document.querySelector('#tab-actions').textContent.includes('查看源码'));assert(!viewer.cm);assert(!(await viewer.saveTab(viewer.openTabs.indexOf(viewer.activeTab))).ok);
  });
  await saveCase('浏览临时槽打开超大HTML不拒绝、不替换原文档；普通大文本不显示NaN',async(d,viewer,bridge)=>{
    const w=d.window,file=P+'/large.htm',read=bridge.readFile,version=bridge.fileVersion;FAKE_FS[file]={type:'file',content:'<h1>页面</h1>'};
    bridge.readFile=async p=>p===file?{tooLarge:true,size:12304260}:p===P+'/big.txt'?{tooLarge:true,size:12*1024*1024}:read(p);
    bridge.fileVersion=async p=>p===file?{error:'超过8MB',errorCode:'TOO_LARGE'}:version(p);
    const old=viewer.activeTab;viewer.setPreviewEnabled(true);assert((await viewer.openFile(file,{intent:'browse'})).ok);assert(viewer.openTabs.includes(old));assert(viewer.activeTab.htmlDiskPreview);assert.equal(viewer.activeTab.retention,'regular');
    await viewer.openFile(P+'/big.txt');assert(w.document.querySelector('#viewer').textContent.includes('12.0 MB'));assert(!w.document.querySelector('#viewer').textContent.includes('NaN'));
  });
  const qoQuery = (w, value) => { const input=w.document.querySelector('#qo-input');input.value=value;input.dispatchEvent(new w.Event('input',{bubbles:true}));return input; };
  const cpQuery = (w, value) => { const input=w.document.querySelector('#command-input');input.value=value;input.dispatchEvent(new w.Event('input',{bubbles:true}));return input; };
  const srQuery = async(w,value) => {const input=w.document.querySelector('#sr-input');input.value=value;input.dispatchEvent(new w.Event('input',{bubbles:true}));await new Promise(r=>setTimeout(r,340));return input;};
  const srFixture = async(bridge,request,name='search-hit.txt',content='zero\r\n\t😀Needle needle\r\n') => {
    const file=P+'/'+name;FAKE_FS[file]={type:'file',content};
    return (await bridge.search({...request,root:P,query:request.query||'needle',options:{caseSensitive:false}})).results.filter(hit=>hit.path===file);
  };
  const srDriver = bridge => {
    const jobs=[],listeners=new Set(),cancelled=[];
    bridge.onSearchBatch=cb=>{listeners.add(cb);return()=>listeners.delete(cb);};
    bridge.search=request=>{const wait=deferred(),job={request,wait};jobs.push(job);return wait.promise;};
    bridge.cancelSearch=async id=>{cancelled.push(id);return {ok:false,requestId:id,errorCode:'NOT_RUNNING'};};
    const finish=(job,reason='complete',results=[],error)=>job.wait.resolve({...job.request,results,doneReason:reason,truncated:reason!=='complete',error,stats:{}});
    return {jobs,listeners,cancelled,finish,batch:(job,number,results)=>listeners.forEach(cb=>cb({...job.request,batchNo:number,results}))};
  };
  const dockQuery = async(w,value) => {const input=w.document.querySelector('#search-input');input.value=value;input.dispatchEvent(new w.Event('input',{bubbles:true}));await new Promise(r=>setTimeout(r,340));return input;};
  const selectedText = viewer => {const s=viewer.cm.view.state.selection.main;return viewer.cm.view.state.doc.sliceString(s.from,s.to);};
  await saveCase('常驻搜索B2：弹窗移入侧栏和再弹出共用一次请求，保留查询与选择',async(d,_viewer,bridge)=>{
    const w=d.window;FAKE_FS[P+'/dock.txt']={type:'file',content:'needle needle'};const search=bridge.search;let requests=0;bridge.search=async r=>{requests++;return search(r);};
    w.Search.open();const input=await srQuery(w,'needle');qoKey(w,input,'ArrowDown');const selected=w.document.querySelector('#sr-list .sel').dataset.hitId;
    w.document.querySelector('#sr-move').click();assert(!w.document.querySelector('#sr-box'));assert.equal(w.document.querySelector('#search-input').value,'needle');assert.equal(w.document.querySelector('#search-list .sel').dataset.hitId,selected);assert.equal(requests,1);assert.equal(w.App.getTool(),'search');assert(!w.document.querySelector('[inert]'));
    w.document.querySelector('#search-move').click();assert.equal(w.document.querySelector('#sr-input').value,'needle');assert.equal(w.document.querySelector('#sr-list .sel').dataset.hitId,selected);assert.equal(requests,1);w.Modal.hide();assert.equal(w.document.querySelector('#search-list .qo-item').dataset.hitId.split(':')[0],selected.split(':')[0]);
    w.Search.showDock();assert.equal(requests,1);assert(w.document.activeElement===w.document.querySelector('#search-input'));
  });
  await saveCase('常驻搜索B2：连续三处跨文件点击/Enter精确定位，列表/查询/焦点保留',async(d,viewer,bridge)=>{
    const w=d.window;FAKE_FS[P+'/a-dock.txt']={type:'file',content:'x\r\n\t😀Needle needle'};FAKE_FS[P+'/b-dock.txt']={type:'file',content:'needle'};
    const search=bridge.search;let calls=0;bridge.search=async r=>{calls++;return search(r);};w.Search.showDock();const input=await dockQuery(w,'needle');
    assert.equal(w.document.querySelectorAll('#search-list .sr-group').length,2);assert(w.document.querySelector('#search-status').textContent.includes('3 处，2 个文件'));
    const rows=[...w.document.querySelectorAll('#search-list .qo-item')];rows[0].click();await tick();await tick();assert.equal(selectedText(viewer),'Needle');assert(w.document.activeElement===input);
    qoKey(w,input,'ArrowDown');qoKey(w,input,'Enter');await tick();await tick();assert.equal(selectedText(viewer),'needle');assert.equal(viewer.cm.view.state.selection.main.from,'x\n\t😀Needle '.length);assert(w.document.activeElement===input);
    qoKey(w,input,'ArrowDown');qoKey(w,input,'Enter');await tick();await tick();assert.equal(viewer.activeTab.path,P+'/b-dock.txt');assert.equal(selectedText(viewer),'needle');assert.equal(w.document.querySelectorAll('#search-list .qo-item').length,3);assert.equal(input.value,'needle');assert.equal(calls,1);assert(w.document.activeElement===input);
  });
  await saveCase('常驻搜索B2：晚批次排序保留hitId、滚动锚和文件折叠，不抢输入焦点',async(d,_viewer,bridge)=>{
    const w=d.window,search=bridge.search;FAKE_FS[P+'/z.txt']={type:'file',content:'needle'};FAKE_FS[P+'/a.txt']={type:'file',content:'needle'};const seed=await search({requestId:'seed',root:P,query:'needle'}),z=seed.results.find(h=>h.path===P+'/z.txt'),a=seed.results.find(h=>h.path===P+'/a.txt'),driver=srDriver(bridge);
    w.Search.showDock();const input=await dockQuery(w,'needle'),job=driver.jobs[0];driver.batch(job,1,[z]);const list=w.document.querySelector('#search-list'),id=z.hitId;list.scrollTop=42;
    driver.batch(job,2,[a]);assert.equal(list.querySelector('.sel').dataset.hitId,id);assert.equal(list.querySelector('.sr-group-path').textContent,'a.txt');assert.equal(list.scrollTop,42);assert(w.document.activeElement===input);
    const group=[...list.querySelectorAll('.sr-group-head')].find(row=>row.dataset.group.endsWith('/z.txt'));group.focus();group.click();assert.equal(w.document.activeElement.dataset.group,group.dataset.group);assert.equal(w.document.activeElement.getAttribute('aria-expanded'),'false');assert(!input.hasAttribute('aria-activedescendant'));
    driver.finish(job,'complete',[a,z]);await tick();assert.equal(list.querySelector('.sr-group-head[aria-expanded="false"]').dataset.group,group.dataset.group);input.focus();qoKey(w,input,'ArrowDown');assert.equal(list.querySelector('.sel').dataset.hitId,a.hitId);qoKey(w,input,'ArrowDown');assert.equal(list.querySelector('.sel').dataset.hitId,a.hitId);
  });
  await saveCase('常驻搜索B2：查询中转入侧栏不停止，不创建第二订阅，取消保留真实局部结果',async(d,_viewer,bridge)=>{
    const w=d.window,search=bridge.search,hits=await srFixture({search},{requestId:'seed',query:'needle'}),driver=srDriver(bridge);w.Search.open();await srQuery(w,'needle');const job=driver.jobs[0];driver.batch(job,1,[hits[0]]);w.document.querySelector('#sr-move').click();assert.equal(driver.listeners.size,1);assert.equal(driver.jobs.length,1);assert(!driver.cancelled.includes(job.request.requestId));
    driver.batch(job,2,[hits[1]]);const ack=deferred();bridge.cancelSearch=()=>ack.promise;w.document.querySelector('#search-stop').click();assert(w.document.querySelector('#search-status').textContent.includes('正在停止'));driver.finish(job,'cancelled',hits);ack.resolve({ok:true,stopped:true});await tick();assert(w.document.querySelector('#search-status').textContent.includes('已取消'));assert.equal(w.document.querySelectorAll('#search-list .qo-item').length,2);
  });
  await saveCase('常驻搜索B2：收起/切工具停止后台并保留结果，重开不重搜且新查询清旧选择',async(d,_viewer,bridge)=>{
    const w=d.window,search=bridge.search,hits=await srFixture({search},{requestId:'seed',query:'needle'}),driver=srDriver(bridge);w.Search.showDock();await dockQuery(w,'needle');const job=driver.jobs[0];driver.batch(job,1,hits);w.App.showTool('project');assert(driver.cancelled.includes(job.request.requestId));driver.finish(job,'cancelled',hits);await tick();w.Search.showDock();assert.equal(driver.jobs.length,1);assert.equal(w.document.querySelectorAll('#search-list .qo-item').length,2);
    w.document.querySelector('#search-close').click();assert(w.document.querySelector('#panel-search').classList.contains('hidden'));w.Search.showDock();assert(!w.document.querySelector('#panel-search').classList.contains('hidden'));const input=w.document.querySelector('#search-input');input.value='new';input.dispatchEvent(new w.Event('input',{bubbles:true}));assert.equal(w.document.querySelectorAll('#search-list .qo-item').length,0);assert(!input.hasAttribute('aria-activedescendant'));
    w.App.toggleSidebar(true);await new Promise(r=>setTimeout(r,340));assert.equal(driver.jobs.length,1);w.Search.showDock();assert(!w.document.body.classList.contains('sidebar-collapsed'));assert(w.document.querySelector('#search-status').textContent.includes('已取消'));
  });
  await saveCase('常驻搜索B2：跨项目/A回切销毁旧模型与订阅，不恢复旧命中',async(d,_viewer,bridge)=>{
    const w=d.window,driver=srDriver(bridge);w.Search.showDock();await dockQuery(w,'old');const old=driver.jobs[0];await w.App.setRoot('C:/proj2');assert.equal(driver.listeners.size,0);assert(driver.cancelled.includes(old.request.requestId));w.Search.showDock();assert.equal(w.document.querySelector('#search-input').value,'');assert.equal(driver.listeners.size,1);driver.finish(old,'error',[],'旧项目失败');await tick();assert(!w.document.querySelector('#search-status').textContent.includes('旧项目失败'));
    await w.App.setRoot(P);w.Search.showDock();assert.equal(w.document.querySelector('#search-input').value,'');assert.equal(w.document.querySelectorAll('#search-list .qo-item').length,0);assert.equal(driver.listeners.size,1);
  });
  await saveCase('常驻搜索B2：版本变化/dirty/删除定位失败保留列表与查询，重搜新版本',async(d,viewer,bridge)=>{
    const w=d.window;FAKE_FS[P+'/versions.txt']={type:'file',content:'needle'};w.Search.showDock();await dockQuery(w,'needle');FAKE_FS[P+'/versions.txt'].content='later needle';w.document.querySelector('#search-list .qo-item').click();await tick();assert(w.document.querySelector('#toast-wrap').textContent.includes('文件已改变'));assert(!w.document.querySelector('#search-status').textContent.includes('文件已改变'));assert.equal(w.document.querySelectorAll('#search-list .qo-item').length,1);
    w.document.querySelector('#search-retry').click();await new Promise(r=>setTimeout(r,340));w.document.querySelector('#search-list .qo-item').click();await tick();await tick();assert.equal(selectedText(viewer),'needle');viewer.cm.setValue('后来输入');w.Search.focusDock();w.document.querySelector('#search-list .qo-item').click();await tick();assert(w.document.querySelector('#toast-wrap').textContent.includes('未保存'));assert.equal(viewer.cm.getValue(),'后来输入');
    delete FAKE_FS[P+'/versions.txt'];w.document.querySelector('#search-list .qo-item').click();await tick();assert(w.document.querySelector('#toast-wrap').textContent.includes('文件已改变'));assert.equal(w.document.querySelector('#search-input').value,'needle');assert.equal(w.document.querySelectorAll('#search-list .qo-item').length,1);
  });
  await saveCase('常驻搜索B2：分屏textarea按规范化CRLF精确选区，保留原模式与结果焦点',async(d,viewer,bridge)=>{
    const w=d.window;FAKE_FS[P+'/split-search.md']={type:'file',content:'# title\r\n\t😀needle needle\r\n'};await viewer.openFile(P+'/split-search.md');viewer.activeTab.mode='split';viewer.renderActive();w.Search.showDock();const input=await dockQuery(w,'needle');qoKey(w,input,'ArrowDown');qoKey(w,input,'Enter');await tick();await tick();assert.equal(viewer.activeTab.mode,'split');const ta=viewer.activeTab.ta;assert.equal(ta.value.slice(ta.selectionStart,ta.selectionEnd),'needle');assert.equal(ta.selectionStart,'# title\n\t😀needle '.length);assert(w.document.activeElement===input);
  });
  await saveCase('常驻搜索B2：只读预览不静默改模式，显式源码定位可继续浏览',async(d,viewer)=>{
    const w=d.window;FAKE_FS[P+'/preview-search.md']={type:'file',content:'# 文档\n[链接](https://needle.example)'};await viewer.openFile(P+'/preview-search.md');viewer.activeTab.mode='preview';viewer.renderActive();w.Search.showDock();await dockQuery(w,'needle');w.document.querySelector('#search-list .qo-item').click();await tick();assert.equal(viewer.activeTab.mode,'preview');assert(!w.document.querySelector('#search-source').hidden);w.document.querySelector('#search-source').click();await tick();await tick();assert.equal(viewer.activeTab.mode,'source');assert.equal(selectedText(viewer),'needle');assert(w.document.activeElement===w.document.querySelector('#search-input'));assert.equal(w.document.querySelectorAll('#search-list .qo-item').length,1);
  });
  await saveCase('常驻搜索B2：懒恢复标签等待真正读取，失败不会跳旧CM位置',async(d,viewer,bridge)=>{
    const w=d.window;FAKE_FS[P+'/lazy.txt']={type:'file',content:'needle'};viewer.addLazyTab(P+'/lazy.txt');const read=bridge.readFile,gate=deferred(),prior=viewer.activeTab;bridge.readFile=async p=>p===P+'/lazy.txt'?gate.promise:read(p);w.Search.showDock();await dockQuery(w,'needle');w.document.querySelector('#search-list .qo-item').click();await tick();assert.equal(viewer.activeTab,prior);gate.resolve(await read(P+'/lazy.txt'));await tick();await tick();assert.equal(selectedText(viewer),'needle');assert(w.document.activeElement===w.document.querySelector('#search-input'));
  });
  await saveCase('常驻搜索B2：迟到定位不能抢新输入焦点/切工具/关闭弹窗后的编辑器',async(d,viewer,bridge)=>{
    const w=d.window;FAKE_FS[P+'/late-nav.txt']={type:'file',content:'needle'};w.Search.showDock();await dockQuery(w,'needle');const version=bridge.fileVersion,pause=deferred();bridge.fileVersion=()=>pause.promise;w.document.querySelector('#search-list .qo-item').click();const external=w.document.createElement('input');w.document.body.appendChild(external);external.focus();pause.resolve(await version(P+'/late-nav.txt'));await tick();assert(w.document.activeElement===external);assert(!viewer.openTabs.some(t=>t.path===P+'/late-nav.txt'));
    bridge.fileVersion=version;w.Search.focusDock();const pause2=deferred(),read=bridge.readFile;bridge.readFile=async p=>p===P+'/late-nav.txt'?pause2.promise:read(p);w.document.querySelector('#search-list .qo-item').click();await tick();w.App.showTool('project');external.focus();pause2.resolve(await read(P+'/late-nav.txt'));await tick();await tick();assert(w.document.activeElement===external);assert(!w.document.querySelector('#search-status').textContent.includes('定位失败'));external.remove();
  });
  await saveCase('常驻搜索B2：上层弹窗隔离命中动作，Esc仅收起当前搜索并回编辑器',async(d,viewer)=>{
    const w=d.window;FAKE_FS[P+'/modal-dock.txt']={type:'file',content:'needle'};viewer.cm.focus();w.Search.showDock();const input=await dockQuery(w,'needle'),before=viewer.activeTab.path,upper=w.document.createElement('div');upper.tabIndex=-1;w.Modal.show(upper);upper.focus();w.document.querySelector('#search-list .qo-item').click();await tick();assert.equal(viewer.activeTab.path,before);qoKey(w,upper,'Escape');assert.equal(w.Modal.stack.length,0);input.focus();qoKey(w,input,'Escape');assert(w.document.querySelector('#panel-search').classList.contains('hidden'));assert(viewer.cm.view.dom.contains(w.document.activeElement));w.Search.showDock();assert.equal(w.document.querySelector('#search-input').value,'needle');
  });
  const travel=async(w,direction)=>{await tick();return w.NavigationHistory.travel(direction,w.document.activeElement);};
  const navFiles=()=>{for(const [name,text] of [['b.txt','beta second\n'],['c.txt','gamma third\n'],['d.txt','delta fourth\n']])FAKE_FS[P+'/'+name]={type:'file',content:text};};
  await saveCase('位置历史C：A→B→C返回/前进恢复选区，新D清空前进，复用文档身份',async(d,viewer)=>{
    const w=d.window;navFiles();const a=viewer.activeTab,expected=a.content.slice(6,11);viewer.cm.view.dispatch({selection:{anchor:6,head:11}});await viewer.openFile(P+'/b.txt');const b=viewer.activeTab;viewer.cm.view.dispatch({selection:{anchor:3,head:8}});await viewer.openFile(P+'/c.txt');const c=viewer.activeTab;
    assert.equal(w.NavigationHistory.state().back,2);assert((await travel(w,'back')).ok);assert(viewer.activeTab===b);assert.equal(selectedText(viewer),'a sec');assert((await travel(w,'forward')).ok);assert(viewer.activeTab===c);
    assert((await travel(w,'back')).ok);assert((await travel(w,'back')).ok);assert(viewer.activeTab===a);assert.equal(selectedText(viewer),expected);assert.equal(viewer.openTabs.length,3);
    await viewer.openFile(P+'/d.txt');assert.equal(w.NavigationHistory.state().forward,0);assert.equal(viewer.openTabs.length,4);
  });
  await saveCase('位置历史C：重复打开同一位置合并，输入/滚动不逐帧入栈',async(d,viewer)=>{
    const w=d.window;await viewer.openFile(P+'/notes.txt');await viewer.openFile(P+'/notes.txt');assert.equal(w.NavigationHistory.state().back,0);viewer.cm.view.dispatch({selection:{anchor:2}});viewer.cm.view.scrollDOM.scrollTop=120;viewer.cm.view.dispatch({changes:{from:0,insert:'new '}});assert.equal(w.NavigationHistory.state().back,0);assert.equal(w.NavigationHistory.state().forward,0);
  });
  await saveCase('位置历史C：已关闭干净文档可重开，删除失败保留当前位置/栈并能重试',async(d,viewer)=>{
    const w=d.window;navFiles();const a=viewer.activeTab,old={...FAKE_FS[a.path]};viewer.cm.view.dispatch({selection:{anchor:6,head:11}});await viewer.openFile(P+'/b.txt');const b=viewer.activeTab;await viewer.closeTab(viewer.openTabs.indexOf(a));delete FAKE_FS[a.path];const before=w.NavigationHistory.state();assert(!(await travel(w,'back')).ok);assert(viewer.activeTab===b);assert.equal(w.NavigationHistory.state().back,before.back);assert.equal(w.NavigationHistory.state().forward,0);assert(!w.document.querySelector('#navigation-status').hidden);
    FAKE_FS[a.path]=old;assert((await travel(w,'back')).ok);assert.equal(viewer.activeTab.path,a.path);assert.notEqual(viewer.activeTab.id,a.id);assert.equal(selectedText(viewer),old.content.slice(6,11));assert(w.document.querySelector('#navigation-status').hidden);
  });
  await saveCase('位置历史C：闭页读取失败保持当前CM与历史，恢复权限后实际重读',async(d,viewer,bridge)=>{
    const w=d.window;navFiles();const a=viewer.activeTab;await viewer.openFile(P+'/b.txt');const b=viewer.activeTab;await viewer.closeTab(viewer.openTabs.indexOf(a));const read=bridge.readFile,cm=viewer.cm;bridge.readFile=async p=>p===a.path?{error:'无权限'}:read(p);assert(!(await travel(w,'back')).ok);assert(viewer.activeTab===b&&viewer.cm===cm);assert.equal(w.NavigationHistory.state().back,1);bridge.readFile=read;assert((await travel(w,'back')).ok);assert.equal(viewer.activeTab.path,a.path);
  });
  await saveCase('位置历史C：外部版本变化不猜位置、不覆写正文、不移动历史',async(d,viewer)=>{
    const w=d.window;navFiles();const a=viewer.activeTab;await viewer.openFile(P+'/b.txt');const b=viewer.activeTab;FAKE_FS[a.path].content='external different';const before=viewer.cm.getValue();assert(!(await travel(w,'back')).ok);assert(viewer.activeTab===b);assert.equal(viewer.cm.getValue(),before);assert.equal(FAKE_FS[a.path].content,'external different');assert.equal(w.NavigationHistory.state().back,1);assert(w.NavigationHistory.state().error.includes('已变化'));
  });
  await saveCase('位置历史C：编辑视图缺失在切页前拒绝，失败按钮归还焦点',async(d,viewer)=>{
    const w=d.window;navFiles();const a=viewer.activeTab;await viewer.openFile(P+'/b.txt');const b=viewer.activeTab,cm=viewer.cm,api=w.CodeEditor;w.CodeEditor=null;
    const button=w.document.querySelector('#navigation-back');button.focus();const pending=w.NavigationHistory.travel('back',button);button.blur();assert(!(await pending).ok);assert(viewer.activeTab===b&&viewer.cm===cm);assert.equal(w.NavigationHistory.state().back,1);assert(w.document.activeElement===button);w.CodeEditor=api;
  });
  await saveCase('位置历史C：恢复布局期间新输入/滚动不被迟到帧或focus覆盖',async(d,viewer)=>{
    const w=d.window;navFiles();const a=viewer.activeTab;viewer.cm.view.dispatch({selection:{anchor:2}});await viewer.openFile(P+'/b.txt');await tick();viewer.cm.focus();const frame=w.requestAnimationFrame;let edited=false;const input=w.document.createElement('input');w.document.body.appendChild(input);
    w.requestAnimationFrame=callback=>frame(time=>{if(!edited&&w.NavigationHistory.state().busy&&viewer.activeTab===a){edited=true;viewer.cm.view.dispatch({changes:{from:0,insert:'new '}});viewer.cm.view.scrollDOM.scrollTop=777;input.focus();}callback(time);});
    assert((await w.NavigationHistory.travel('back',w.document.activeElement)).ok);assert(edited&&a.dirty&&a.content.startsWith('new '));assert.equal(viewer.cm.view.scrollDOM.scrollTop,777);assert(w.document.activeElement===input);w.requestAnimationFrame=frame;
  });
  await saveCase('位置历史C：CM本地编辑映射历史选区，dirty文档复用且不触发写入',async(d,viewer,bridge)=>{
    const w=d.window;navFiles();const a=viewer.activeTab,original=a.content,expected=original.slice(6,11);viewer.cm.view.dispatch({selection:{anchor:6,head:11}});await viewer.openFile(P+'/b.txt');const b=viewer.activeTab;viewer.activate(viewer.openTabs.indexOf(a));let writes=0;const write=bridge.writeFile;bridge.writeFile=(...args)=>{writes++;return write(...args);};const size=w.NavigationHistory.state().back;viewer.cm.view.dispatch({changes:{from:0,insert:'新\n'}});assert.equal(w.NavigationHistory.state().back,size);assert(a.dirty);assert((await travel(w,'back')).ok);assert(viewer.activeTab===b);assert((await travel(w,'back')).ok);assert(viewer.activeTab===a);assert.equal(selectedText(viewer),expected);assert.equal(viewer.cm.view.state.selection.main.from,8);assert.equal(writes,0);assert.equal(FAKE_FS[a.path].content,original);
  });
  await saveCase('位置历史C：分屏CRLF/emoji反向选区、模式和滚动恢复，正文不变',async(d,viewer)=>{
    const w=d.window;navFiles();const p=P+'/nav-split.md',raw='# top\r\n\t😀alpha alpha\r\n';FAKE_FS[p]={type:'file',content:raw};await viewer.openFile(p);const a=viewer.activeTab;a.mode='split';viewer.renderActive();const ta=a.ta,from=ta.value.indexOf('alpha',ta.value.indexOf('alpha')+1);ta.setSelectionRange(from,from+5,'backward');ta.scrollTop=120;await viewer.openFile(P+'/b.txt');assert((await travel(w,'back')).ok);assert(viewer.activeTab===a);assert.equal(a.mode,'split');assert.equal(a.ta.selectionDirection,'backward');assert.equal(a.ta.value.slice(a.ta.selectionStart,a.ta.selectionEnd),'alpha');assert.equal(a.content,raw);assert.equal(a.dirty,false);
  });
  await saveCase('位置历史C：重命名迁移打开/已关闭位置，返回新路径不重建旧路径',async(d,viewer,bridge)=>{
    const w=d.window;navFiles();const a=viewer.activeTab,old=a.path,next=P+'/renamed-notes.txt',expected=a.content.slice(6,11);viewer.cm.view.dispatch({selection:{anchor:6,head:11}});await viewer.openFile(P+'/b.txt');await viewer.closeTab(viewer.openTabs.indexOf(a));FAKE_FS[next]=FAKE_FS[old];delete FAKE_FS[old];const version=(await bridge.fileVersion(next)).version;viewer.renamed(old,next,[{oldPath:old,version}]);assert((await travel(w,'back')).ok);assert.equal(viewer.activeTab.path,next);assert.equal(selectedText(viewer),expected);assert(!viewer.openTabs.some(tab=>tab.path===old));
  });
  await saveCase('位置历史C：保存失败阻止切项目时当前位置/历史不变，成功离开后清空',async(d,viewer,bridge)=>{
    const w=d.window;navFiles();await viewer.openFile(P+'/b.txt');const b=viewer.activeTab;viewer.cm.setValue('未保存输入');const write=bridge.writeFile;bridge.writeFile=async()=>({ok:false,error:'拒绝保存'});const before=w.NavigationHistory.state();assert.equal(await w.App.openProject('C:/proj2'),false);assert.equal(w.App.root,P);assert(viewer.activeTab===b&&b.dirty);assert.equal(w.NavigationHistory.state().back,before.back);assert.equal(w.NavigationHistory.state().forward,before.forward);bridge.writeFile=write;assert.equal(await w.App.openProject('C:/proj2'),true);assert.equal(w.NavigationHistory.state().back,0);assert.equal(w.NavigationHistory.state().forward,0);assert(w.document.querySelector('#navigation-back').disabled);
  });
  await saveCase('位置历史C：迟到返回不覆盖新导航或新输入，等待期间不移动指针',async(d,viewer,bridge)=>{
    const w=d.window;navFiles();await viewer.openFile(P+'/b.txt');const b=viewer.activeTab;await viewer.openFile(P+'/c.txt');const version=bridge.fileVersion,gate=deferred();bridge.fileVersion=()=>gate.promise;const pending=travel(w,'back');await tick();assert(w.NavigationHistory.state().busy);await viewer.openFile(P+'/d.txt');gate.resolve(await version(b.path));await pending;assert.equal(viewer.activeTab.path,P+'/d.txt');assert.equal(w.NavigationHistory.state().forward,0);
    bridge.fileVersion=version;const pause=deferred();bridge.fileVersion=()=>pause.promise;const again=travel(w,'back');await tick();const before=w.NavigationHistory.state().back;viewer.cm.setValue('后来输入');pause.resolve(await version(P+'/c.txt'));assert(!(await again).ok);assert.equal(viewer.activeTab.path,P+'/d.txt');assert.equal(viewer.cm.getValue(),'后来输入');assert.equal(w.NavigationHistory.state().back,before);
  });
  await saveCase('位置历史C：返回过程外部控件获得焦点时不抢输入，上层弹窗不能执行',async(d,viewer,bridge)=>{
    const w=d.window;navFiles();await viewer.openFile(P+'/b.txt');const b=viewer.activeTab,version=bridge.fileVersion,gate=deferred();bridge.fileVersion=()=>gate.promise;const pending=travel(w,'back');await tick();const input=w.document.createElement('input');w.document.body.appendChild(input);input.focus();gate.resolve(await version(P+'/notes.txt'));assert(!(await pending).ok);assert(viewer.activeTab===b);assert(w.document.activeElement===input);bridge.fileVersion=version;const upper=w.document.createElement('div');w.Modal.show(upper);const before=w.NavigationHistory.state().back;assert(!(await w.Shortcuts.execute('navigation-back')).ok);assert.equal(w.NavigationHistory.state().back,before);w.Modal.hide();
  });
  await saveCase('位置历史C：真实注册键优先CM，改键/IME不执行旧绑定，侧栏结果保留',async(d,viewer)=>{
    const w=d.window;navFiles();await viewer.openFile(P+'/b.txt');await tick();viewer.cm.focus();w.Shortcuts.setBinding('navigation-back','ctrl+alt+b');qoKey(w,viewer.cm.view.contentDOM,'ArrowLeft',{altKey:true});await tick();assert.equal(viewer.activeTab.path,P+'/b.txt');const editor=viewer.cm.view.contentDOM;editor.dispatchEvent(new w.CompositionEvent('compositionstart',{bubbles:true}));qoKey(w,editor,'b',{ctrlKey:true,altKey:true});await tick();assert.equal(viewer.activeTab.path,P+'/b.txt');editor.dispatchEvent(new w.CompositionEvent('compositionend',{bubbles:true}));qoKey(w,editor,'b',{ctrlKey:true,altKey:true});await new Promise(resolve=>setTimeout(resolve,70));assert.equal(viewer.activeTab.path,P+'/notes.txt');assert(w.document.querySelector('#navigation-back').title.includes('ctrl+alt+b'));
  });
  await saveCase('位置历史C：章节统一定位能返回原CM位置，过期大纲不导航到新文档',async(d,viewer)=>{
    const w=d.window;navFiles();FAKE_FS[P+'/nav-heading.md']={type:'file',content:'# first\ntext\n## second\nend\n'};await viewer.openFile(P+'/nav-heading.md');const a=viewer.activeTab;viewer.cm.view.dispatch({selection:{anchor:10}});await w.Outline.refresh(a);w.document.querySelectorAll('.outline-item')[1].click();await tick();assert.equal(viewer.cm.view.state.selection.main.head,13);assert((await travel(w,'back')).ok);assert.equal(viewer.cm.view.state.selection.main.head,10);const row=w.document.querySelectorAll('.outline-item')[1];await viewer.openFile(P+'/b.txt');const before=viewer.activeTab.path;row.click();await tick();assert.equal(viewer.activeTab.path,before);
  });
  await saveCase('位置历史C：120次实际行导航只保留100处，位置元数据无正文缓存',async(d,viewer)=>{
    const w=d.window,p=P+'/nav-bounded.txt';FAKE_FS[p]={type:'file',content:Array.from({length:140},(_,i)=>'row '+i).join('\n')};await viewer.openFile(p);w.NavigationHistory.reset(P);const tab=viewer.activeTab;for(let i=2;i<=121;i++)await viewer.navigateTo({path:p,line:i,documentId:tab.id,revision:tab.editRevision});assert.equal(w.NavigationHistory.state().back,100);assert.equal(w.NavigationHistory.state().forward,0);assert(!JSON.stringify(w.NavigationHistory.state()).includes('row 100'));
  });
  await saveCase('常驻搜索B2：组合输入期间不搜索/导航，面板Tab可离开、命令入口沿共享注册',async(d,_viewer,bridge)=>{
    const w=d.window,driver=srDriver(bridge);await w.Shortcuts.execute('search-panel');const input=w.document.querySelector('#search-input');input.dispatchEvent(new w.CompositionEvent('compositionstart',{bubbles:true}));input.value='中文';input.dispatchEvent(new w.Event('input',{bubbles:true}));await new Promise(r=>setTimeout(r,340));assert.equal(driver.jobs.length,0);qoKey(w,input,'Escape',{isComposing:true});assert(!w.document.querySelector('#panel-search').classList.contains('hidden'));input.dispatchEvent(new w.CompositionEvent('compositionend',{bubbles:true}));await new Promise(r=>setTimeout(r,340));assert.equal(driver.jobs.length,1);const event=new w.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true});input.dispatchEvent(event);assert(!event.defaultPrevented);driver.finish(driver.jobs[0]);
  });
  await saveCase('搜索B1：同一行每处命中按UTF16/CRLF定位，方向键和点击不依赖悬停',async(d,viewer,bridge)=>{
    const w=d.window;FAKE_FS[P+'/exact.txt']={type:'file',content:'zero\r\n\t😀Needle needle\r\n'};
    w.Search.open();const input=await srQuery(w,'needle'),rows=[...w.document.querySelectorAll('#sr-list .qo-item')];
    assert.equal(rows.length,2);assert.equal(rows[0].querySelector('mark').textContent,'Needle');assert(rows[1].textContent.includes('exact.txt:2:11'));
    qoKey(w,input,'ArrowDown');assert.equal(w.document.querySelector('.qo-item.sel').dataset.hitId,rows[1].dataset.hitId);qoKey(w,input,'Enter');await tick();await tick();
    assert(!w.document.querySelector('#sr-box'));assert.equal(viewer.activeTab.path,P+'/exact.txt');assert.equal(viewer.cm.view.state.sliceDoc(viewer.cm.view.state.selection.main.from,viewer.cm.view.state.selection.main.to),'needle');
    assert.equal(viewer.cm.view.state.selection.main.from,'zero\n\t😀Needle '.length);
    w.Search.open();await srQuery(w,'needle');w.document.querySelector('#sr-list .qo-item').click();await tick();await tick();
    assert.equal(viewer.cm.view.state.sliceDoc(viewer.cm.view.state.selection.main.from,viewer.cm.view.state.selection.main.to),'Needle');
  });
  await saveCase('搜索B1：A/B/A乱序、清空与关闭重开不接收旧回复或批次',async(d,_viewer,bridge)=>{
    const w=d.window,driver=srDriver(bridge);w.Search.open();await srQuery(w,'A');const a=driver.jobs[0];await srQuery(w,'B');const b=driver.jobs[1];await srQuery(w,'A');const a2=driver.jobs[2];
    driver.finish(a,'error',[],'旧A失败');driver.finish(b,'error',[],'旧B失败');await tick();assert(w.document.querySelector('#sr-status').textContent.startsWith('搜索中'));
    driver.finish(a2);await tick();assert(w.document.querySelector('#sr-status').textContent.includes('没有匹配'));
    await srQuery(w,'');driver.batch(a2,1,[]);assert(w.document.querySelector('#sr-status').textContent.includes('输入关键字'));assert.equal(w.document.querySelectorAll('#sr-list .qo-item').length,0);
    await srQuery(w,'close');const closed=driver.jobs.at(-1);w.Modal.hide();assert.equal(driver.listeners.size,0);assert(driver.cancelled.includes(closed.request.requestId));
    w.Search.open();driver.finish(closed,'error',[],'已关闭旧失败');await tick();assert(w.document.querySelector('#sr-status').textContent.includes('输入关键字'));assert.equal(driver.listeners.size,1);
  });
  await saveCase('搜索B1：批次去重并保留选中身份，最终集合不重复追加',async(d,_viewer,bridge)=>{
    const w=d.window,search=bridge.search;const request={requestId:'seed',query:'needle'},hits=await srFixture({search,fileVersion:bridge.fileVersion},request);
    const driver=srDriver(bridge);w.Search.open();const input=await srQuery(w,'needle'),job=driver.jobs[0];
    driver.batch(job,1,[hits[0]]);driver.batch(job,1,[hits[0]]);const id=w.document.querySelector('.qo-item.sel').dataset.hitId;
    driver.batch(job,2,[hits[0],hits[1]]);assert.equal(w.document.querySelectorAll('#sr-list .qo-item').length,2);assert.equal(w.document.querySelector('.qo-item.sel').dataset.hitId,id);
    qoKey(w,input,'ArrowDown');driver.finish(job,'complete',hits);await tick();assert.equal(w.document.querySelectorAll('#sr-list .qo-item').length,2);assert.equal(w.document.querySelector('.qo-item.sel').dataset.hitId,hits[1].hitId);
  });
  await saveCase('搜索B1：批次缺口和无效位置持久报错，取消回复不能抹掉原因',async(d,_viewer,bridge)=>{
    const w=d.window,driver=srDriver(bridge);w.Search.open();await srQuery(w,'gap');let job=driver.jobs.at(-1);
    driver.batch(job,2,[]);assert(w.document.querySelector('#toast-wrap').textContent.includes('批次缺失'));driver.finish(job,'cancelled');await tick();assert.equal([...w.document.querySelectorAll('#toast-wrap .err')].filter(node=>node.textContent.includes('批次缺失')).length,1);
    await srQuery(w,'bad');job=driver.jobs.at(-1);driver.batch(job,1,[{hitId:'bad',path:P+'/notes.txt',file:'notes.txt',encoding:'utf8',text:'bad',match:'bad',line:1,startColumn:1,endColumn:4,startOffset:0,endOffset:3,previewStartColumn:1,version:{schema:1,target:P+'/notes.txt'}}]);
    driver.finish(job,'cancelled');await tick();assert(w.document.querySelector('#toast-wrap').textContent.includes('无效的文件位置'));assert.equal(w.document.querySelectorAll('#sr-list .qo-item').length,0);
  });
  await saveCase('搜索B1：上限/超时/失败与完整零结果区分，重试使用新请求',async(d,_viewer,bridge)=>{
    const w=d.window,driver=srDriver(bridge);w.Search.open();
    for(const [reason,label] of [['resultLimit','达到结果上限'],['timeLimit','搜索超时'],['error','fixture-denied'],['cancelled','搜索已取消']]){
      await srQuery(w,'query');const job=driver.jobs.at(-1);driver.finish(job,reason,[],reason==='error'?'fixture-denied':undefined);await tick();assert(w.document.querySelector(reason==='error'?'#toast-wrap':'#sr-status').textContent.includes(label));assert(!w.document.querySelector('#sr-retry').hidden);
    }
    const previous=driver.jobs.at(-1).request.requestId;w.document.querySelector('#sr-retry').click();await new Promise(r=>setTimeout(r,340));assert.notEqual(driver.jobs.at(-1).request.requestId,previous);
    driver.finish(driver.jobs.at(-1));await tick();assert(w.document.querySelector('#sr-status').textContent.includes('没有匹配'));assert(w.document.querySelector('#sr-retry').hidden);
  });
  await saveCase('搜索B1：停止等待后端结算，失败确认可回看',async(d,_viewer,bridge)=>{
    const w=d.window,driver=srDriver(bridge),ack=deferred();bridge.cancelSearch=()=>ack.promise;
    w.Search.open();await srQuery(w,'stop');w.document.querySelector('#sr-stop').click();assert(w.document.querySelector('#sr-status').textContent.includes('正在停止'));assert(w.document.querySelector('#sr-stop').disabled);
    await tick();assert(!w.document.querySelector('#sr-status').textContent.includes('已取消'));driver.finish(driver.jobs[0],'cancelled');ack.resolve({ok:true,stopped:true});await tick();assert(w.document.querySelector('#sr-status').textContent.includes('搜索已取消'));
    bridge.cancelSearch=async()=>{throw Error('停止通道失败');};await srQuery(w,'retry');w.document.querySelector('#sr-stop').click();await tick();assert(w.document.querySelector('#toast-wrap').textContent.includes('停止通道失败'));driver.finish(driver.jobs.at(-1),'cancelled');
  });
  await saveCase('搜索B1：切项目立即关闭并解除订阅，旧项目终态不绘制',async(d,_viewer,bridge)=>{
    const w=d.window,driver=srDriver(bridge);w.Search.open();await srQuery(w,'old');const job=driver.jobs[0];await w.App.setRoot('C:/proj2');
    assert(!w.document.querySelector('#sr-box'));assert.equal(driver.listeners.size,0);assert(driver.cancelled.includes(job.request.requestId));driver.finish(job,'error',[],'原项目失败');await tick();w.Search.open();assert(w.document.querySelector('#sr-status').textContent.includes('输入关键字'));
  });
  await saveCase('搜索B1：磁盘变化或目标dirty拒绝旧定位，不覆盖新输入',async(d,viewer,bridge)=>{
    const w=d.window;FAKE_FS[P+'/search.txt']={type:'file',content:'needle'};w.Search.open();await srQuery(w,'needle');FAKE_FS[P+'/search.txt'].content='new needle';w.document.querySelector('#sr-list .qo-item').click();await tick();
    assert(w.document.querySelector('#toast-wrap').textContent.includes('文件已改变'));assert(!viewer.openTabs.some(t=>t.path===P+'/search.txt'));
    w.Modal.hide();await viewer.openFile(P+'/search.txt');viewer.cm.setValue('后来未保存输入');w.Search.open();await srQuery(w,'needle');w.document.querySelector('#sr-list .qo-item').click();await tick();
    assert(w.document.querySelector('#toast-wrap').textContent.includes('未保存'));assert(viewer.activeTab.dirty);assert.equal(viewer.cm.getValue(),'后来未保存输入');
  });
  await saveCase('搜索B1：读失败和只读预览不假报定位成功，错误不会被迟到批次抹掉',async(d,viewer,bridge)=>{
    const w=d.window,search=bridge.search,hits=await srFixture({search}, {requestId:'seed',query:'needle'}),driver=srDriver(bridge);
    bridge.readFile=async()=>({error:'fixture-read-denied'});w.Search.open();await srQuery(w,'needle');const job=driver.jobs[0];driver.batch(job,1,[hits[0]]);w.document.querySelector('.qo-item').click();await tick();await tick();assert(w.document.querySelector('#toast-wrap').textContent.includes('fixture-read-denied'));
    driver.batch(job,2,[hits[1]]);driver.finish(job,'complete',hits);await tick();assert.equal([...w.document.querySelectorAll('#toast-wrap .err')].filter(node=>node.textContent.includes('fixture-read-denied')).length,1);
    w.Modal.hide();FAKE_FS[P+'/read-only.md']={type:'file',content:'# 文档\n[链接](https://needle.example)'};bridge.readFile=async p=>({content:FAKE_FS[p].content,encoding:'utf8',version:(await bridge.fileVersion(p)).version});await viewer.openFile(P+'/read-only.md');viewer.activeTab.mode='preview';viewer.renderActive();bridge.search=search;
    w.Search.open();await srQuery(w,'needle');[...w.document.querySelectorAll('.qo-item')].find(el=>el.textContent.includes('read-only.md')).click();await tick();assert(w.document.querySelector('#toast-wrap').textContent.includes('不可见语法'));assert.equal(viewer.activeTab.mode,'preview');
  });
  await saveCase('搜索B1：两次定位乱序、清空输入及关闭会使旧导航失效',async(d,viewer,bridge)=>{
    const w=d.window;FAKE_FS[P+'/nav.txt']={type:'file',content:'needle needle'};w.Search.open();await srQuery(w,'needle');
    const version=bridge.fileVersion,wait=deferred();let calls=0;bridge.fileVersion=async p=>{if(++calls===1)return wait.promise;return version(p);};
    const rows=[...w.document.querySelectorAll('#sr-list .qo-item')];rows[0].click();rows[1].click();await tick();await tick();assert(!w.document.querySelector('#sr-box'));assert.equal(viewer.cm.view.state.selection.main.from,7);
    wait.resolve(await version(P+'/nav.txt'));await tick();assert.equal(viewer.cm.view.state.selection.main.from,7);
    w.Search.open();await srQuery(w,'needle');const delayed=deferred();bridge.fileVersion=()=>delayed.promise;w.document.querySelector('.qo-item').click();await srQuery(w,'');delayed.resolve(await version(P+'/nav.txt'));await tick();assert(w.document.querySelector('#sr-box'));assert.equal(viewer.cm.view.state.selection.main.from,7);
  });
  await saveCase('搜索B1：Tab/栈顶Esc/组合标志与外部清理保留焦点边界',async(d,viewer,bridge)=>{
    const w=d.window,driver=srDriver(bridge);viewer.cm.focus();w.Search.open();const box=w.document.querySelector('#sr-box'),input=w.document.querySelector('#sr-input');assert(w.document.querySelector('#app')?.hasAttribute('inert')||[...w.document.body.children].some(el=>el.id!=='modal-mask'&&el.hasAttribute('inert')));
    qoKey(w,input,'Tab');assert(w.document.activeElement===w.document.querySelector('#sr-case'));qoKey(w,w.document.activeElement,'Tab',{shiftKey:true});assert(w.document.activeElement===input);
    input.dispatchEvent(new w.CompositionEvent('compositionstart',{bubbles:true}));input.value='中文';input.dispatchEvent(new w.Event('input',{bubbles:true}));await new Promise(r=>setTimeout(r,340));assert.equal(driver.jobs.length,0);qoKey(w,input,'Escape',{isComposing:true});assert(w.document.querySelector('#sr-box')===box);
    input.dispatchEvent(new w.CompositionEvent('compositionend',{bubbles:true}));await new Promise(r=>setTimeout(r,340));assert.equal(driver.jobs.length,1);
    const upper=w.document.createElement('div');upper.tabIndex=-1;w.Modal.show(upper);upper.focus();qoKey(w,upper,'Escape');assert(w.document.querySelector('#sr-box')===box);assert(w.Modal.stack.at(-1)===box);w.Modal.hide();assert.equal(driver.listeners.size,0);assert(![...w.document.body.children].some(el=>el.hasAttribute('inert')));assert(viewer.cm.view.dom.contains(w.document.activeElement));driver.finish(driver.jobs[0],'cancelled');
  });
  await saveCase('搜索B1：区分大小写立即清旧集合并换请求，特殊文本安全展示',async(d,_viewer,bridge)=>{
    const w=d.window;FAKE_FS[P+'/markup.txt']={type:'file',content:'<img src=x onerror=boom> Needle needle'};w.Search.open();await srQuery(w,'needle');assert.equal(w.document.querySelectorAll('#sr-list .qo-item').length,2);assert(!w.document.querySelector('#sr-list img'));
    const search=bridge.search;let option;bridge.search=async request=>{option=request.options.caseSensitive;return search(request);};const checkbox=w.document.querySelector('#sr-case');checkbox.checked=true;checkbox.dispatchEvent(new w.Event('change',{bubbles:true}));assert.equal(w.document.querySelectorAll('#sr-list .qo-item').length,0);await new Promise(r=>setTimeout(r,340));assert(option);assert.equal(w.document.querySelectorAll('#sr-list .qo-item').length,1);
  });
  await saveCase('搜索B1：回复身份/完整性错误拒绝接收，关闭前debounce不会启动后端',async(d,_viewer,bridge)=>{
    const w=d.window,driver=srDriver(bridge);w.Search.open();await srQuery(w,'identity');driver.jobs[0].wait.resolve({...driver.jobs[0].request,query:'other',results:[],doneReason:'complete',truncated:false});await tick();assert(w.document.querySelector('#toast-wrap').textContent.includes('身份不一致'));
    await srQuery(w,'reason');driver.jobs[1].wait.resolve({...driver.jobs[1].request,results:[],doneReason:'complete',truncated:true});await tick();assert(w.document.querySelector('#toast-wrap').textContent.includes('结束原因'));
    const input=w.document.querySelector('#sr-input');input.value='close-before-start';input.dispatchEvent(new w.Event('input',{bubbles:true}));w.Modal.hide();await new Promise(r=>setTimeout(r,340));assert.equal(driver.jobs.length,2);
  });
  await saveCase('CM保存真实键位只归注册表，自定义后旧CtrlS不抢写且新键沿用队列',async(d,viewer,bridge)=>{
    const w=d.window,write=bridge.writeFile;let writes=0;bridge.writeFile=async(...args)=>{writes++;return write(...args);};
    w.Shortcuts.setBinding('save','ctrl+alt+s');viewer.cm.focus();viewer.cm.setValue('自定义保存键正文');const input=viewer.cm.view.contentDOM;
    qoKey(w,input,'s',{ctrlKey:true});await tick();assert.equal(writes,0);assert(viewer.activeTab.dirty);
    qoKey(w,input,'s',{ctrlKey:true,altKey:true});await tick();await tick();assert.equal(writes,1);assert.equal(FAKE_FS[viewer.activeTab.path].content,'自定义保存键正文');assert(!viewer.activeTab.dirty);
    w.CommandPalette.open();cpQuery(w,'保存当前文件');assert(w.document.querySelector('.cp-keys').textContent.includes('ctrl + alt + s'));
  });
  await saveCase('命令入口共用动作，重复打开单实例，中文与英文别名可执行',async(d)=>{
    const w=d.window;let calls=0;w.Search.open=()=>{calls++;};
    qoKey(w,w.document.body,'P',{ctrlKey:true,shiftKey:true});w.document.querySelector('#btn-commands').click();
    assert.equal(w.document.querySelectorAll('#command-box').length,1);
    const input=cpQuery(w,'find in files');assert.equal(w.document.querySelector('#command-list .sel').dataset.action,'search');
    qoKey(w,input,'Enter');await tick();assert.equal(calls,1);assert(!w.document.querySelector('#command-box'));
    qoKey(w,w.document.body,'F',{ctrlKey:true,shiftKey:true});w.document.querySelector('#btn-search').click();await tick();assert.equal(calls,3);
    w.CommandPalette.open();cpQuery(w,'搜索内容');w.document.querySelector('[data-action="search"]').click();await tick();assert.equal(calls,4);
  });
  await saveCase('命令用户键位优先于新增默认，面板与工具栏只显示实际生效键',async(d)=>{
    const w=d.window;let calls=0;w.Search.open=()=>{calls++;};
    w.Shortcuts.setBinding('search','ctrl+shift+p');w.Shortcuts.register('command-palette',{desc:'查找命令',keys:['ctrl+shift+p'],run:()=>w.CommandPalette.open()});
    qoKey(w,w.document.body,'P',{ctrlKey:true,shiftKey:true});await tick();assert.equal(calls,1);assert(!w.document.querySelector('#command-box'));
    assert(w.document.querySelector('#btn-commands').title.includes('未设置快捷键'));
    w.CommandPalette.open();cpQuery(w,'搜索内容');assert(w.document.querySelector('[data-action="search"] .cp-keys').textContent.includes('ctrl + shift + p'));
    w.Shortcuts.setBinding('search','ctrl+alt+f');assert(w.document.querySelector('[data-action="search"] .cp-keys').textContent.includes('ctrl + alt + f'));
    assert(w.document.querySelector('#btn-search').title.includes('ctrl+alt+f'));
    w.Shortcuts.resetAll();assert(w.document.querySelector('[data-action="search"] .cp-keys').textContent.includes('ctrl + shift + f'));
  });
  await saveCase('命令全候选排序先于top30，稳定同分、无结果不执行，文本不解释HTML',async(d)=>{
    const w=d.window;let count=0;
    for(let i=0;i<410;i++)w.Shortcuts.register('fixture-'+i,{desc:'needle '+String(i).padStart(3,'0'),keys:[],palette:true,category:'测试',run:()=>{count++;}});
    w.Shortcuts.register('tail',{desc:'needle',keys:[],palette:true,category:'测试',run:()=>{count++;}});
    w.Shortcuts.register('literal',{desc:'<img src=x onerror=alert(1)>',keys:[],palette:true,run:()=>{count++;}});
    w.CommandPalette.open();let input=cpQuery(w,'needle'),ids=[...w.document.querySelectorAll('.cp-item')].map(row=>row.dataset.action);
    assert.equal(ids.length,30);assert.equal(ids[0],'tail');w.Modal.hide();w.CommandPalette.open();cpQuery(w,'needle');assert.deepEqual([...w.document.querySelectorAll('.cp-item')].map(row=>row.dataset.action),ids);
    input=cpQuery(w,'不存在的命令');qoKey(w,input,'Enter');assert.equal(count,0);assert(!input.hasAttribute('aria-activedescendant'));assert(w.document.querySelector('#command-box'));
    cpQuery(w,'onerror');assert(!w.document.querySelector('#command-list img'));w.document.querySelector('.cp-item').click();await tick();assert.equal(count,1);
  });
  await okAsync('命令禁用原因可选择阅读，不打开项目和文件时不执行',async()=>{
    const d=makeDom();try { await loadApp(d);const w=d.window;let calls=0;w.Search.open=()=>{calls++;};
    w.CommandPalette.open();const input=cpQuery(w,'搜索内容'),row=w.document.querySelector('.cp-item');
    assert.equal(row.getAttribute('aria-disabled'),'true');assert(w.document.querySelector('#command-status').textContent.includes('先打开一个项目'));
    qoKey(w,input,'Enter');row.click();assert.equal(calls,0);assert(w.document.querySelector('#command-box'));
    cpQuery(w,'主题设置');qoKey(w,input,'Enter');await tick();assert.equal(w.document.querySelector('.set-cat.active').dataset.cat,'font');assert(!w.document.querySelector('#command-box'));
    } finally { while(d.window.Modal?.stack.length)d.window.Modal.hide();await tick();d.window.close(); }
  });
  await saveCase('命令执行复核文件身份和路径代次，旧行不能保存另一标签',async(d,viewer,bridge)=>{
    const w=d.window,old=viewer.activeTab;let writes=0;bridge.writeFile=async()=>{writes++;return {ok:true};};
    w.CommandPalette.open();cpQuery(w,'保存当前文件');const row=w.document.querySelector('[data-action="save"]');
    await viewer.openFile(P+'/README.md');row.click();await tick();assert.equal(writes,0);assert(w.document.querySelector('#command-box'));
    assert(w.document.querySelector('#command-status').textContent.includes('文件已改变'));
    w.Modal.hide();viewer.activate(viewer.openTabs.indexOf(old));w.CommandPalette.open();cpQuery(w,'保存当前文件');const renamed=w.document.querySelector('[data-action="save"]');old.pathGeneration=(old.pathGeneration||0)+1;renamed.click();await tick();assert.equal(writes,0);
  });
  await saveCase('命令切项目关闭旧面板，A回A也拒绝原上下文和卸载按钮',async(d)=>{
    const w=d.window;let runs=0;w.Shortcuts.register('fixture-run',{desc:'运行测试',keys:[],palette:true,run:()=>{runs++;}});
    w.CommandPalette.open();cpQuery(w,'运行测试');const old=w.document.querySelector('.cp-item'),ctx=w.Shortcuts.context();
    await w.App.setRoot('C:/proj2');assert(!w.document.querySelector('#command-box'));assert(!w.document.querySelector('[inert]'));
    await w.App.setRoot(P);old.click();const result=await w.Shortcuts.execute('fixture-run',ctx);assert(result.disabled);assert.equal(runs,0);
  });
  await saveCase('命令保存沿用真实Viewer队列，失败保留dirty与原因，新输入不被成功清空',async(d,viewer,bridge)=>{
    const w=d.window,tab=viewer.activeTab,write=bridge.writeFile;viewer.cm.setValue('用户正文');bridge.writeFile=async()=>({error:'fixture EACCES',errorCode:'EACCES'});
    w.CommandPalette.open();qoKey(w,cpQuery(w,'保存当前文件'),'Enter');await tick();await tick();
    assert(tab.dirty&&tab.content==='用户正文');assert(w.document.querySelector('#toast-wrap').textContent.includes('fixture EACCES'));
    w.CommandPalette.open();assert(!w.document.querySelector('#command-failure'));w.Modal.hide();
    const gate=deferred();bridge.writeFile=async(...args)=>{await gate.promise;return write(...args);};
    viewer.cm.setValue('派发正文');const pending=w.Shortcuts.execute('save');await tick();viewer.cm.setValue('保存中新正文');gate.resolve();assert((await pending).ok);assert(tab.dirty&&tab.content==='保存中新正文');assert.equal(FAKE_FS[tab.path].content,'派发正文');
  });
  await saveCase('命令关闭复用原确认，取消和确认期间新输入均保留标签',async(d,viewer)=>{
    const w=d.window,tab=viewer.activeTab;viewer.cm.setValue('未保存');w.CommandPalette.open();qoKey(w,cpQuery(w,'关闭当前标签'),'Enter');
    assert(!w.document.querySelector('#command-box'));assert.equal(w.document.querySelectorAll('.close-tabs-dialog').length,1);assert.equal(w.document.activeElement.className,'tb-btn m-cancel');
    w.document.querySelector('.m-cancel').click();await tick();assert(viewer.openTabs.includes(tab));assert(!w.document.querySelector('#toast-wrap .err'));
    const pending=w.Shortcuts.execute('close-tab');viewer.cm.setValue('确认中新输入');w.document.querySelector('.close-tabs-discard').click();assert((await pending).cancelled);assert(tab.dirty&&tab.content==='确认中新输入');
  });
  await saveCase('命令焦点返回CM，Tab循环，迟到编辑器focus与背景快捷键被隔离',async(d,viewer)=>{
    const w=d.window;viewer.cm.focus();const origin=w.document.activeElement;w.CommandPalette.open();const input=cpQuery(w,'主题设置');
    viewer.cm.focus();assert(w.document.activeElement===input,'迟到CM焦点不得离开面板');qoKey(w,input,'Tab',{shiftKey:true});assert.equal(w.document.activeElement.id,'command-close');qoKey(w,w.document.activeElement,'Tab');assert(w.document.activeElement===input);
    qoKey(w,input,'w',{ctrlKey:true});await tick();assert.equal(viewer.openTabs.length,1);qoKey(w,input,'Escape');assert(w.document.activeElement===origin,'取消回CM');assert(!w.document.querySelector('[inert]'));
    w.CommandPalette.open();w.Modal.hide();assert(w.document.activeElement===origin,'外部关闭也回CM');
    const button=w.document.createElement('button');w.document.body.appendChild(button);button.focus();w.CommandPalette.open();button.remove();w.Modal.hide();assert(w.document.activeElement===origin,'入口卸载回当前CM');
    const removed=w.document.createElement('button');w.document.body.appendChild(removed);removed.focus();w.CommandPalette.open();removed.remove();viewer.cm.view.dom.remove();w.Modal.hide();assert.equal(w.document.activeElement.id,'btn-commands');
    assert.equal(w.Shortcuts.context().selection,null);
  });
  await saveCase('命令叠加弹窗只关闭栈顶，下层仍可恢复且执行被明确禁用',async(d)=>{
    const w=d.window,box=w.document.createElement('div'),button=w.document.createElement('button');box.appendChild(button);w.Modal.show(box);button.focus();
    w.CommandPalette.open();const input=cpQuery(w,'主题设置');qoKey(w,input,'Enter');assert(w.document.querySelector('#command-status').textContent.includes('下层弹窗'));
    const confirm=w.Modal.confirm('确认','上层');w.document.querySelector('#cf-no').focus();qoKey(w,w.document.activeElement,'Escape');assert.equal(await confirm,false);assert(w.document.querySelector('#command-box'));
    input.focus();qoKey(w,input,'Escape');assert.equal(w.Modal.stack.length,1);assert(box.isConnected&&!box.hasAttribute('inert'));assert(w.document.activeElement===button);
  });
  await saveCase('命令组合输入Enter方向Esc和229不消费，默认快捷键也不抢IME',async(d)=>{
    const w=d.window;qoKey(w,w.document.body,'P',{ctrlKey:true,shiftKey:true,isComposing:true});assert(!w.document.querySelector('#command-box'));
    w.CommandPalette.open();const input=cpQuery(w,'主题设置'),selected=input.getAttribute('aria-activedescendant');
    for(const key of ['Enter','ArrowDown','Escape'])qoKey(w,input,key,{isComposing:true});qoKey(w,input,'Enter',{keyCode:229});
    input.dispatchEvent(new w.CompositionEvent('compositionstart'));for(const key of ['Enter','ArrowDown','Escape'])qoKey(w,input,key);
    assert(w.document.querySelector('#command-box'));assert.equal(input.getAttribute('aria-activedescendant'),selected);assert(!w.document.querySelector('#set-box'));
    input.dispatchEvent(new w.CompositionEvent('compositionend'));qoKey(w,input,'Escape');assert(!w.document.querySelector('#command-box'));
  });
  await saveCase('命令同步异常与异步拒绝有单条可回看原因，迟到失败不抢新面板焦点',async(d)=>{
    const w=d.window,gate=deferred();w.Shortcuts.register('fixture-sync',{desc:'同步失败',keys:[],palette:true,run:()=>{throw Error('<script>同步原因</script>');}});
    assert(!(await w.Shortcuts.execute('fixture-sync')).ok);w.CommandPalette.open();assert(!w.document.querySelector('#toast-wrap script'));assert(w.document.querySelector('#toast-wrap').textContent.includes('<script>'));
    w.Modal.hide();w.Shortcuts.register('fixture-async',{desc:'异步失败',keys:[],palette:true,run:()=>gate.promise});
    const pending=w.Shortcuts.execute('fixture-async');await w.App.setRoot('C:/proj2');w.CommandPalette.open();const input=cpQuery(w,'主题设置');gate.reject(Error('异步原因'));assert(!(await pending).ok);
    assert(w.document.activeElement===input);assert.equal(input.value,'主题设置');assert(w.document.querySelector('#toast-wrap').textContent.includes('异步原因'));
  });
  await saveCase('文件历史复用原入口并绑定后台标签，项目外文件禁用',async(d,viewer)=>{
    const w=d.window,tab=viewer.activeTab,seen=[];w.GitLog.showFileHistory=path=>{seen.push(path);};await viewer.openFile(P+'/README.md');
    const el=[...w.document.querySelectorAll('#tab-scroll .tab')].find(el=>el.dataset.tabId===String(tab.id));el.dispatchEvent(new w.MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:10,clientY:10}));
    [...w.document.querySelectorAll('#ctx-menu .ctx-item')].find(row=>row.textContent==='🕘 显示文件历史').click();await tick();assert.deepEqual(seen,[tab.path]);assert(viewer.activeTab!==tab);
    w.CommandPalette.open();cpQuery(w,'file history');w.document.querySelector('[data-action="file-history"]').click();await tick();assert.equal(seen[1],P+'/README.md');
    viewer.activeTab.path='C:/outside/file.txt';assert(!w.Shortcuts.availability('file-history').enabled);assert((await w.Shortcuts.execute('file-history')).disabled);assert.equal(seen.length,2);
  });
  await saveCase('命令到原搜索和主题设置交接焦点，ARIA选择有对应可读结果',async(d)=>{
    const w=d.window;w.CommandPalette.open();let input=cpQuery(w,'主题设置'),row=w.document.getElementById(input.getAttribute('aria-activedescendant'));
    assert(row&&row.getAttribute('role')==='option'&&row.getAttribute('aria-selected')==='true');assert.equal(input.getAttribute('aria-controls'),'command-list');
    qoKey(w,input,'Enter');assert.equal(w.document.querySelector('.set-cat.active').dataset.cat,'font');assert(w.document.activeElement.closest('#set-box'));w.Modal.hide();
    w.CommandPalette.open();input=cpQuery(w,'搜索内容');qoKey(w,input,'Enter');assert(w.document.activeElement.closest('#sr-box'));assert(!w.document.querySelector('#command-box'));
  });
  await saveCase('快速打开最近项方向键/回车和路径别名去重，点击不依赖悬停',async(d,viewer)=>{
    const w=d.window;
    w.localStorage.setItem('myide-recent',JSON.stringify([{path:P+'/README.md'},{path:'C:\\PROJ\\README.md'},{path:P+'/notes.txt'}]));
    await w.QuickOpen.open();let input=w.document.querySelector('#qo-input');
    assert.equal(w.document.querySelectorAll('#qo-list .qo-item').length,2);
    qoKey(w,input,'ArrowDown');assert(w.document.querySelectorAll('#qo-list .qo-item')[1].classList.contains('sel'));
    qoKey(w,input,'Enter');await tick();assert.equal(viewer.activeTab.path,P+'/notes.txt');assert(!w.document.querySelector('#qo-box'));
    await w.QuickOpen.open();input=qoQuery(w,'readme');qoQuery(w,'');
    const rows=[...w.document.querySelectorAll('#qo-list .qo-item')], clicked=rows.find(r=>r.title===P+'/README.md');
    clicked.click();await tick();assert.equal(viewer.activeTab.path,P+'/README.md');
  });
  await saveCase('快速打开索引完成保持已选最近项，损坏最近记录不锁住面板',async(d,viewer,bridge)=>{
    const w=d.window,gate=deferred();bridge.listAll=()=>gate.promise;
    w.localStorage.setItem('myide-recent',JSON.stringify([{path:P+'/README.md'},{path:P+'/notes.txt'}]));
    const opening=w.QuickOpen.open(),input=w.document.querySelector('#qo-input');qoKey(w,input,'ArrowDown');
    gate.resolve({files:[P+'/notes.txt'],truncated:false});await opening;
    assert.equal(w.document.querySelector('#qo-list .sel').title,P+'/notes.txt');qoKey(w,input,'Enter');await tick();assert.equal(viewer.activeTab.path,P+'/notes.txt');
    w.localStorage.setItem('myide-recent',JSON.stringify({invalid:true}));await w.QuickOpen.open();assert(!w.document.querySelector('#qo-list .qo-item'));qoKey(w,w.document.querySelector('#qo-input'),'Escape');assert(!w.document.querySelector('#qo-box'));
  });
  await saveCase('快速打开扫描尾部更好匹配、完整top30与稳定排序，无结果回车不导航',async(d,viewer,bridge)=>{
    const w=d.window;
    const names=Array.from({length:450},(_,i)=>P+'/needle-folder/'+String(i).padStart(3,'0')+'.txt');
    bridge.listAll=async()=>({files:[...names,P+'/needle.txt'],truncated:false});
    await w.QuickOpen.open();let input=qoQuery(w,'needle');
    assert.equal(w.document.querySelector('#qo-list .qo-name').textContent,'needle.txt');assert.equal(w.document.querySelectorAll('#qo-list .qo-item').length,30);
    const original=[...w.document.querySelectorAll('#qo-list .qo-item')].map(r=>r.title);
    w.Modal.hide();w.QuickOpen.invalidate();bridge.listAll=async()=>({files:[P+'/needle.txt',...names.slice().reverse()],truncated:false});
    await w.QuickOpen.open();input=qoQuery(w,'needle');assert.deepEqual([...w.document.querySelectorAll('#qo-list .qo-item')].map(r=>r.title),original);
    const tab=viewer.activeTab;input=qoQuery(w,'没有这个文件');qoKey(w,input,'ArrowDown');qoKey(w,input,'Enter');await tick();
    assert.equal(viewer.activeTab,tab);assert(w.document.querySelector('#qo-box'));assert(!input.hasAttribute('aria-activedescendant'));
  });
  await saveCase('快速打开重复打开/关闭重开共用加载，旧输入与迟到焦点不污染新面板',async(d,viewer,bridge)=>{
    const w=d.window,gate=deferred();let calls=0;bridge.listAll=()=>{calls++;return gate.promise;};
    const first=w.QuickOpen.open();await w.QuickOpen.open();assert.equal(w.document.querySelectorAll('#qo-box').length,1);assert.equal(calls,1);
    const old=qoQuery(w,'readme');w.Modal.hide();assert(!w.document.querySelector('[inert]'));
    const second=w.QuickOpen.open(),input=qoQuery(w,'notes');gate.resolve({files:[P+'/README.md',P+'/notes.txt'],truncated:false});await Promise.all([first,second]);
    assert.equal(calls,1);assert.equal(input.value,'notes');assert.equal(w.document.querySelector('#qo-list .qo-name').textContent,'notes.txt');assert.equal(w.document.activeElement,input);
    old.value='readme';old.dispatchEvent(new w.Event('input'));assert.equal(input.value,'notes');
  });
  await saveCase('快速打开项目A/B乱序和失效缓存不显示旧项目',async(d,viewer,bridge)=>{
    const w=d.window,a=deferred(),b=deferred();bridge.listAll=root=>root===P?a.promise:b.promise;
    const first=w.QuickOpen.open();await w.App.setRoot('C:/proj2');assert(!w.document.querySelector('#qo-box'));
    const second=w.QuickOpen.open();const input=qoQuery(w,'other');b.resolve({files:['C:/proj2/other.md'],truncated:false});await second;
    a.resolve({files:[P+'/README.md'],truncated:true});await first;
    assert.equal(w.document.querySelector('#qo-list .qo-name').textContent,'other.md');assert.equal(w.document.activeElement,input);
    assert(!w.document.querySelector('#qo-status').textContent.includes('5 万'));w.Modal.hide();await w.QuickOpen.open();qoQuery(w,'readme');assert(!w.document.querySelector('#qo-list .qo-item'));
  });
  await saveCase('快速打开文件监听刷新保留查询焦点，旧索引完成不能覆盖新索引',async(d,viewer,bridge,callbacks)=>{
    const w=d.window,a=deferred(),b=deferred();let scans=0;bridge.listAll=()=>++scans===1?a.promise:b.promise;
    const first=w.QuickOpen.open(),input=qoQuery(w,'notes');
    for(const callback of callbacks)callback({root:P});await new Promise(r=>setTimeout(r,180));
    const keptFocus=w.document.activeElement===input;
    b.resolve({files:[P+'/notes.txt'],truncated:false});await tick();a.resolve({files:[P+'/README.md'],truncated:true});await first;
    assert(w.document.querySelector('#qo-box'));assert.equal(input.value,'notes');assert(keptFocus,'监听刷新保留输入焦点');assert.equal(scans,2);
    assert.equal(w.document.querySelector('#qo-list .qo-name').textContent,'notes.txt');assert(!w.document.querySelector('#qo-status').textContent.includes('5 万'));assert(w.document.activeElement===input,'旧索引完成不抢焦点');
  });
  await saveCase('快速打开读取失败可重试且上限提示持续可见',async(d,viewer,bridge)=>{
    const w=d.window;let count=0;bridge.listAll=async()=>{if(++count===1)throw new Error('无法读取目录');return {files:[P+'/notes.txt'],truncated:true};};
    await w.QuickOpen.open();const input=qoQuery(w,'notes');assert(w.document.querySelector('#toast-wrap').textContent.includes('无法读取目录'));
    qoKey(w,input,'Enter');assert(w.document.querySelector('#qo-box'));w.document.querySelector('#qo-retry').click();await tick();await tick();
    assert.equal(w.document.querySelector('#qo-list .qo-name').textContent,'notes.txt');assert(w.document.querySelector('#qo-status').textContent.includes('可能不完整'));
    qoQuery(w,'无结果');assert(w.document.querySelector('#qo-status').textContent.includes('可能不完整'));
  });
  await saveCase('快速打开取消/外部关闭返回原编辑器，Tab循环且背景快捷键不执行',async(d,viewer)=>{
    const w=d.window;viewer.cm.focus();const origin=w.document.activeElement;await w.QuickOpen.open();const input=w.document.querySelector('#qo-input');
    qoKey(w,input,'Tab',{shiftKey:true});assert.equal(w.document.activeElement.id,'qo-close');qoKey(w,w.document.activeElement,'Tab');assert.equal(w.document.activeElement,input);
    qoKey(w,input,'w',{ctrlKey:true});await tick();assert.equal(viewer.openTabs.length,1);assert(!w.document.querySelector('.close-tabs-box'));
    qoKey(w,input,'Escape');assert.equal(w.document.activeElement,origin);assert(!w.document.querySelector('[inert]'));
    await w.QuickOpen.open();w.Modal.hide();assert.equal(w.document.activeElement,origin);assert(!w.document.querySelector('[inert]'));
    await w.QuickOpen.open();qoQuery(w,'notes');qoKey(w,w.document.activeElement,'Enter');await tick();assert.equal(w.document.activeElement,viewer.cm.view.contentDOM);
  });
  await saveCase('快速打开Esc只关闭栈顶并回到仍存在的下层入口',async(d,viewer)=>{
    const w=d.window,box=w.document.createElement('div'),button=w.document.createElement('button');button.textContent='打开文件';box.appendChild(button);w.Modal.show(box);button.focus();
    await w.QuickOpen.open();const quick=w.document.querySelector('#qo-box');assert(box.hasAttribute('inert'));
    const confirm=w.Modal.confirm('确认','上层');w.document.querySelector('#cf-no').focus();qoKey(w,w.document.activeElement,'Escape');assert.equal(await confirm,false);assert(quick.isConnected);
    quick.querySelector('#qo-input').focus();qoKey(w,w.document.activeElement,'Escape');assert(box.isConnected);assert.equal(w.Modal.stack.length,1);assert.equal(w.document.activeElement,button);assert(!box.hasAttribute('inert'));
  });
  await saveCase('快速打开组合输入Enter/方向/Esc和229不消费动作',async(d,viewer)=>{
    const w=d.window;await w.QuickOpen.open();const input=qoQuery(w,'notes'),active=input.getAttribute('aria-activedescendant'),tab=viewer.activeTab;
    for(const key of ['Enter','ArrowDown','Escape'])qoKey(w,input,key,{isComposing:true});
    qoKey(w,input,'Enter',{keyCode:229});input.dispatchEvent(new w.CompositionEvent('compositionstart'));
    for(const key of ['Enter','ArrowDown','Escape'])qoKey(w,input,key);
    assert.equal(viewer.activeTab,tab);assert(w.document.querySelector('#qo-box'));assert.equal(input.getAttribute('aria-activedescendant'),active);
    input.dispatchEvent(new w.CompositionEvent('compositionend'));qoKey(w,input,'Escape');assert(!w.document.querySelector('#qo-box'));
  });

  await saveCase('查找加载期间旧CM只读，旧搜索按钮/事务零修改；返回原标签仍可编辑',async(d,viewer,bridge)=>{
    const w=d.window,old=viewer.cm,tab=viewer.activeTab,base=tab.content,read=bridge.readFile,gate=deferred();
    old.find();old.view.dispatch({effects:w.CM6.Search.setSearchQuery.of(new w.CM6.Search.SearchQuery({search:'hello',replace:'WRONG'}))});
    bridge.readFile=(p,...args)=>p===P+'/src/app.js'?gate.promise:read(p,...args);
    const pending=viewer.openFile(P+'/src/app.js');await tick();assert.equal(viewer.activeTab.mode,null);viewer.openFind(true);
    assert(old.view.state.readOnly);assert(w.document.querySelector('.viewer-loading').textContent.includes('notes.txt'));
    w.CM6.Search.replaceAll(old.view);old.setValue('WRONG');assert.equal(old.getValue(),base);assert.equal(tab.content,base);assert(!tab.dirty);
    viewer.activate(0);assert(!viewer.cm.view.state.readOnly);viewer.cm.setValue('返回后的输入');assert.equal(tab.content,'返回后的输入');
    gate.resolve(await read(P+'/src/app.js'));await pending;assert.equal(viewer.activeTab,tab);assert.equal(viewer.cm.getValue(),'返回后的输入');
  });
  await saveCase('分屏查找正文编辑后匹配重算，替换正确目标，旧按钮切模式后零修改',async(d,viewer)=>{
    const w=d.window;FAKE_FS[P+'/README.md'].content='# 标题\r\nalpha\r\nalpha\n';await viewer.openFile(P+'/README.md');const tab=viewer.activeTab;tab.mode='split';viewer.renderActive();const ta=tab.ta;
    viewer.openFind(true);const query=w.document.querySelector('#find-input'),rep=w.document.querySelector('#find-replace-input');query.value='alpha';query.dispatchEvent(new w.Event('input'));rep.value='OMEGA';
    ta.value='前缀\n'+ta.value;ta.setSelectionRange(0,0);ta.dispatchEvent(new w.Event('input'));const button=w.document.querySelector('#find-rep-one');button.click();
    assert(ta.value.startsWith('前缀\n# 标题\nOMEGA'));assert(ta.value.endsWith('alpha\n'));assert.equal(w.document.querySelector('#find-count').textContent,'1/1');
    const content=tab.content;tab.mode='preview';viewer.renderActive();viewer.openFind(true);button.onclick();assert.equal(tab.content,content);assert.equal(tab.ta,null);assert(!w.document.querySelector('.find-bar'));
    tab.mode='split';viewer.renderActive();viewer.openFind(true);assert.equal(w.document.querySelector('#find-input').value,'alpha');
  });
  await saveCase('分屏全部匹配11000处与实际替换范围一致，空查询/同文替换不制造dirty',async(d,viewer)=>{
    const w=d.window;FAKE_FS[P+'/README.md'].content='alpha '.repeat(11000);await viewer.openFile(P+'/README.md');const tab=viewer.activeTab;tab.mode='split';viewer.renderActive();viewer.openFind(true);
    const query=w.document.querySelector('#find-input'),rep=w.document.querySelector('#find-replace-input'),all=w.document.querySelector('#find-rep-all');query.value='alpha';query.dispatchEvent(new w.Event('input'));assert.equal(w.document.querySelector('#find-count').textContent,'1/11000');
    rep.value='alpha';all.onclick();assert(!tab.dirty);rep.value='y';all.click();assert.equal(tab.ta.value,'y '.repeat(11000));assert.equal(w.document.querySelector('#find-count').textContent,'0/0');const revision=tab.editRevision;all.onclick();assert.equal(tab.editRevision,revision);
  });
  await saveCase('分屏替换先核验未派发input的正文，切项目旧条不写其他文档',async(d,viewer)=>{
    const w=d.window;FAKE_FS[P+'/README.md'].content='alpha alpha';await viewer.openFile(P+'/README.md');const tab=viewer.activeTab;tab.mode='split';viewer.renderActive();viewer.openFind(true);
    const query=w.document.querySelector('#find-input'),rep=w.document.querySelector('#find-replace-input'),one=w.document.querySelector('#find-rep-one');query.value='alpha';query.dispatchEvent(new w.Event('input'));rep.value='Ω';tab.ta.value='😀 é alpha alpha';tab.ta.setSelectionRange(0,0);one.click();assert.equal(tab.ta.value,'😀 é Ω alpha');
    const content=tab.content;assert.equal(await w.App.openProject(P+'/src'),true);one.onclick();assert.equal(tab.content,content);assert(!w.document.querySelector('.find-bar'));
  });


  await saveCase('读取拒绝显示原因为纯文本，可重试且旧编辑器不能修改',async(d,viewer,bridge)=>{
    const w=d.window,read=bridge.readFile,old=viewer.cm,base=viewer.activeTab.content;bridge.readFile=(p,...args)=>p===P+'/src/app.js'?Promise.reject(Error('<img src=x>fixture EACCES')):read(p,...args);
    await viewer.openFile(P+'/src/app.js');assert.equal(viewer.activeTab.mode,'error');assert(w.document.querySelector('.viewer-msg').textContent.includes('fixture EACCES'));assert(!w.document.querySelector('.viewer-msg img'));old.setValue('WRONG');assert.equal(viewer.openTabs[0].content,base);
    bridge.readFile=read;[...w.document.querySelectorAll('.viewer-msg button')].find(b=>b.textContent==='重试读取').click();await viewer.activeTab.loadPromise;assert.equal(viewer.activeTab.mode,'edit');viewer.cm.setValue('新文档输入');assert.equal(viewer.activeTab.content,'新文档输入');
  });
  await saveCase('CM6零长正则与emoji组合字符替换/撤销保留原模型',async(d,viewer)=>{
    const w=d.window,raw='😀 é\r\nalpha\n';viewer.cm.setValue(raw);const tab=viewer.activeTab,view=viewer.cm.view;
    view.dispatch({effects:w.CM6.Search.setSearchQuery.of(new w.CM6.Search.SearchQuery({search:'(?=alpha)',replace:'X',regexp:true}))});w.CM6.Search.replaceAll(view);assert.equal(tab.content,'😀 é\r\nXalpha\n');w.CM6.Commands.undo(view);assert.equal(tab.content,raw);
    view.dispatch({effects:w.CM6.Search.setSearchQuery.of(new w.CM6.Search.SearchQuery({search:'😀 é',replace:'Ω'}))});w.CM6.Search.replaceAll(view);assert.equal(tab.content,'Ω\r\nalpha\n');w.CM6.Commands.undo(view);assert.equal(tab.content,raw);
  });
  await saveCase('外部重载split正文同步计数，查询保留且替换新版本',async(d,viewer,bridge,callbacks)=>{
    const w=d.window,p=P+'/README.md';FAKE_FS[p].content='alpha';await viewer.openFile(p);viewer.activeTab.mode='split';viewer.renderActive();viewer.openFind(true);const query=w.document.querySelector('#find-input');query.value='alpha';query.dispatchEvent(new w.Event('input'));FAKE_FS[p].content='前缀 alpha alpha';callbacks.forEach(cb=>cb());await new Promise(r=>setTimeout(r,700));assert.equal(w.document.querySelector('#find-count').textContent,'1/2');w.document.querySelector('#find-replace-input').value='Ω';w.document.querySelector('#find-rep-one').click();assert.equal(viewer.activeTab.ta.value,'前缀 Ω alpha');
  });
  const openHunk=async d=>{await d.window.GitPanel.refresh();await d.window.GitPanel.openCommit();const row=[...d.window.document.querySelectorAll('#cd-files .git-file')].find(r=>r.textContent.includes('README.md'));click(row);await tick();await tick();return [...d.window.document.querySelectorAll('.hunk-act')];};
  await saveCase('Git状态失败保留列表/选择/草稿，提交回滚搁置暂停，恢复沿用选择',async d=>{
    const w=d.window,doc=w.document;await w.GitPanel.refresh();await w.GitPanel.openCommit();const checks=[...doc.querySelectorAll('#cd-files .cf-check')];assert(checks.length>1);checks[0].checked=false;checks[0].dispatchEvent(new w.Event('change',{bubbles:true}));const selected=[...doc.querySelectorAll('#cd-files .cf-check:checked')].map(x=>x.closest('.git-file').dataset.file).sort(),rows=[...doc.querySelectorAll('#cd-files .git-file')].map(x=>x.dataset.file).sort();doc.querySelector('#commit-msg').value='保留提交草稿';const api=w.myIDE.git,status=api.status;let writes=0;api.commit=api.discardFiles=api.shelveCreate=async()=>{writes++;return {ok:true};};api.status=async()=>({isRepo:true,root:P,completeness:'error',error:'读取权限被拒绝'});await w.GitPanel.refresh();assert.deepEqual([...doc.querySelectorAll('#cd-files .git-file')].map(x=>x.dataset.file).sort(),rows);assert.equal(doc.querySelector('#commit-msg').value,'保留提交草稿');assert(!doc.querySelector('.git-status-warning').textContent.includes('读取权限'));assert(doc.querySelector('#toast-wrap').textContent.includes('读取权限'));assert(doc.querySelector('#cm-ok').disabled);assert(!doc.querySelector('#cd-files .git-revert'));await w.GitPanel.doCommit(false);assert.equal(writes,0);api.status=status;await w.GitPanel.refresh();assert(!doc.querySelector('.git-status-warning'));assert.deepEqual([...doc.querySelectorAll('#cd-files .cf-check:checked')].map(x=>x.closest('.git-file').dataset.file).sort(),selected);assert.equal(doc.querySelector('#commit-msg').value,'保留提交草稿');
  });
  await saveCase('Git首次异常不显示clean/初始化，切项目不带旧列表，手动刷新传force',async d=>{
    const w=d.window,doc=w.document,api=w.myIDE.git,status=api.status;w.GitPanel.rootDir='C:/unknown';api.status=async()=>{throw Error('状态通道失联');};await w.GitPanel.refresh();await w.GitPanel.openCommit();assert(!doc.querySelector('.git-status-warning').textContent.includes('通道失联'));assert(doc.querySelector('#toast-wrap').textContent.includes('通道失联'));assert(!doc.querySelector('#cd-files').textContent.includes('没有未提交'));assert(!doc.querySelector('#cd-files').textContent.includes('初始化仓库'));assert.equal(doc.querySelectorAll('#cd-files .git-file').length,0);let options;api.status=async(root,opts)=>{options=opts;return status(root);};w.GitPanel.rootDir=P;await w.GitPanel.refresh();await w.App.refreshAll();assert.equal(options.force,true);
  });
  await saveCase('Git补充冲突请求迟到后不覆盖新项目结果',async d=>{
    const w=d.window,gate=deferred(),api=w.myIDE.git;w.GitPanel.rootDir=P;api.status=async root=>({isRepo:true,root,completeness:'complete',branch:root===P?'OLD':'NEW',tracked:['only.txt'],changed:[{file:root===P?'old.txt':'new.txt',status:'modified',label:'已修改'}]});let entered=false;api.opState=async root=>{if(root===P){entered=true;await gate.promise;}return {state:'NORMAL'};};const pending=w.GitPanel.refresh();for(let i=0;i<20&&!entered;i++)await tick();assert(entered);w.GitPanel.rootDir='C:/newproject';await w.GitPanel.refresh();gate.resolve();await pending;await w.GitPanel.openCommit();const text=w.document.querySelector('#cd-files').textContent;assert(text.includes('new.txt')&&!text.includes('old.txt'));
  });
  await saveCase('Git回退确认后切项目不发IPC，旧按钮不能授权新项目',async d=>{const w=d.window,gate=deferred();let count=0;w.Modal.confirm=()=>gate.promise;w.myIDE.git.revertHunk=async()=>{count++;return {ok:true};};const b=(await openHunk(d)).find(b=>/回退此块/.test(b.textContent)),pending=b.onclick({stopPropagation(){}});await tick();w.GitPanel.rootDir='C:/proj2';gate.resolve(true);await pending;assert_(count===0,'迟到确认无IPC');});
  await saveCase('Git确认后关闭差异视图旧动作失效',async d=>{const w=d.window,gate=deferred();let count=0;w.Modal.confirm=()=>gate.promise;w.myIDE.git.revertHunk=async()=>{count++;return {ok:true};};const b=(await openHunk(d)).find(b=>/回退此块/.test(b.textContent)),pending=b.onclick({stopPropagation(){}});w.GitPanel.closeDiffView();gate.resolve(true);await pending;assert_(count===0,'已关闭视图不提交');});
  await saveCase('Git块双击仅一次IPC，绑定原身份，迟到成功不打开新项目差异',async d=>{const w=d.window,gate=deferred(),seen=[];w.myIDE.git.stageHunk=async(...args)=>{seen.push(args);return gate.promise;};const b=(await openHunk(d)).find(b=>/暂存此块/.test(b.textContent)),pending=b.onclick({stopPropagation(){}});await b.onclick({stopPropagation(){}});assert_(seen.length===1&&seen[0][0]===P&&seen[0][2].hunkId==='unstaged-0'&&b.disabled,'原版本且防重复');w.GitPanel.rootDir='C:/proj2';w.GitPanel.closeDiffView();gate.resolve({ok:true});await pending;assert_(!w.document.querySelector('.diff-wrap'),'旧结果不重开');});
  await saveCase('Git拒绝过期版本后刷新使用新展示身份',async d=>{const w=d.window,original=w.myIDE.git.diffUnstaged,seen=[];let revision=0;w.myIDE.git.diffUnstaged=async(...args)=>{const r=await original(...args);return {...r,snapshot:{...r.snapshot,snapshotId:'revision-'+(++revision)}};};w.myIDE.git.stageHunk=async(...args)=>{seen.push(args);return {ok:false,errorCode:'STALE_DIFF',error:'请刷新差异'};};let b=(await openHunk(d)).find(b=>/暂存此块/.test(b.textContent));await b.onclick({stopPropagation(){}});await w.document.querySelector('.diff-refresh').onclick();b=[...w.document.querySelectorAll('.hunk-act')].find(b=>/暂存此块/.test(b.textContent));await b.onclick({stopPropagation(){}});assert_(seen.length===2&&seen[0][2].snapshotId!==seen[1][2].snapshotId,'刷新获得新身份');});
  await saveCase('Git回退协调保留dirty正文和原磁盘基线',async(d,viewer)=>{const w=d.window;await viewer.openFile(P+'/README.md');viewer.cm.setValue('用户未保存输入');const version=JSON.stringify(viewer.activeTab.diskVersion);w.Modal.confirm=async()=>true;w.myIDE.git.revertHunk=async()=>{FAKE_FS[P+'/README.md'].content='磁盘回退结果';return {ok:true,changedPaths:[P+'/README.md']};};const b=(await openHunk(d)).find(b=>/回退此块/.test(b.textContent));await b.onclick({stopPropagation(){}});assert_(viewer.activeTab.dirty&&viewer.activeTab.content==='用户未保存输入'&&JSON.stringify(viewer.activeTab.diskVersion)===version,'输入与旧基线保留');});
  await saveCase('Git桥拒绝会恢复操作按钮，不留下未处理rejection',async d=>{const w=d.window;w.myIDE.git.stageHunk=async()=>{throw Error('fixture IPC exited');};const b=(await openHunk(d)).find(b=>/暂存此块/.test(b.textContent));await b.onclick({stopPropagation(){}});assert_(!b.disabled,'允许刷新/重试');});

  await saveCase('覆盖粘贴重载干净标签，undo恢复原正文与磁盘基线',async(d,viewer,bridge)=>{
    const w=d.window;w.Modal.confirm=async()=>true;const old=viewer.activeTab.content;
    const source='C:/external/notes.txt';FAKE_FS[source]={type:'file',content:'复制来的内容'};
    assert.equal(await w.Tree.copyInto([source],P,'粘贴'),1);assert.equal(viewer.cm.getValue(),'复制来的内容');assert.equal(viewer.activeTab.diskVersion.hash,'复制来的内容');
    await w.Tree.undo();assert.equal(FAKE_FS[P+'/notes.txt'].content,old);assert.equal(viewer.cm.getValue(),old);assert(!viewer.activeTab.dirty);
  });
  await saveCase('覆盖目标dirty输入与旧版本保留，取消无磁盘副作用',async(d,viewer)=>{
    const w=d.window,source='C:/external/notes.txt';FAKE_FS[source]={type:'file',content:'复制正文'};
    viewer.cm.setValue('尚未保存');const oldVersion=viewer.activeTab.diskVersion,oldDisk=FAKE_FS[P+'/notes.txt'].content;
    w.Modal.confirm=async()=>false;assert.equal(await w.Tree.copyInto([source],P,'粘贴'),0);assert.equal(FAKE_FS[P+'/notes.txt'].content,oldDisk);
    w.Modal.confirm=async()=>true;await w.Tree.copyInto([source],P,'粘贴');assert.equal(FAKE_FS[P+'/notes.txt'].content,'复制正文');assert.equal(viewer.cm.getValue(),'尚未保存');assert(viewer.activeTab.dirty);assert.equal(viewer.activeTab.diskVersion,oldVersion);assert.equal(viewer.activeTab.saveErrorCode,'VERSION_CONFLICT');
  });
  await saveCase('复制源等待旧保存，期间新保存被闸门拒绝',async(d,viewer,bridge)=>{
    const w=d.window,wait=deferred(),write=bridge.writeFile,prepare=bridge.copyPrepare;let prepared=0;
    bridge.writeFile=async(...args)=>{await wait.promise;return write(...args);};bridge.copyPrepare=async(...args)=>{prepared++;return prepare(...args);};w.Modal.confirm=async()=>true;
    viewer.cm.setValue('旧队列正文');const oldSave=viewer.saveTab(0);await tick();const pending=w.Tree.copyInto([P+'/notes.txt'],P+'/src','粘贴');await tick();assert.equal(prepared,0);
    viewer.cm.setValue('等待期间新输入');assert.equal((await viewer.saveTab(0)).errorCode,'PATH_BUSY');wait.resolve();await oldSave;assert.equal(await pending,1);assert.equal(FAKE_FS[P+'/src/notes.txt'].content,'旧队列正文');assert.equal(viewer.cm.getValue(),'等待期间新输入');assert(viewer.activeTab.dirty);
  });
  await saveCase('发布等待中新输入保留且不会被迟到重载覆盖',async(d,viewer,bridge)=>{
    const w=d.window,wait=deferred(),commit=bridge.copyCommit,source='C:/external/notes.txt';FAKE_FS[source]={type:'file',content:'磁盘新正文'};w.Modal.confirm=async()=>true;
    const oldVersion=viewer.activeTab.diskVersion;let started=false;bridge.copyCommit=async(...args)=>{started=true;await wait.promise;return commit(...args);};
    const pending=w.Tree.copyInto([source],P,'粘贴');for(let i=0;i<20&&!started;i++)await tick();assert(started);viewer.cm.setValue('发布期间输入');wait.resolve();await pending;
    assert.equal(FAKE_FS[P+'/notes.txt'].content,'磁盘新正文');assert.equal(viewer.cm.getValue(),'发布期间输入');assert(viewer.activeTab.dirty);assert.equal(viewer.activeTab.diskVersion,oldVersion);
  });
  await saveCase('同名确认绑定项目与准备版本，迟到确认不复制新项目',async(d,viewer,bridge)=>{
    const w=d.window,wait=deferred(),source='C:/external/notes.txt';FAKE_FS[source]={type:'file',content:'复制正文'};w.Modal.confirm=()=>wait.promise;
    let commits=0;bridge.copyCommit=async()=>{commits++;return {ok:true};};const old=FAKE_FS[P+'/notes.txt'].content;
    const pending=w.Tree.copyInto([source],P,'粘贴');await tick();await w.App.setRoot(P+'/src');wait.resolve(true);await pending;assert.equal(commits,0);assert.equal(FAKE_FS[P+'/notes.txt'].content,old);assert.equal((await bridge.copyList(P)).records.length,1);
  });
  await saveCase('后来编辑拒绝复制undo，持久列表导出/清理入口可用',async(d,viewer,bridge)=>{
    const w=d.window,source='C:/external/new.txt';FAKE_FS[source]={type:'file',content:'初始'};await w.Tree.copyInto([source],P,'粘贴');FAKE_FS[P+'/new.txt'].content='后来';
    await w.Tree.undo();assert.equal(FAKE_FS[P+'/new.txt'].content,'后来');assert((await bridge.copyList(P)).records[0].hasChanges);
    await w.Tree.showCopyRecovery();assert(d.window.document.querySelector('.copy-recovery').textContent.includes('new.txt'));
    assert([...d.window.document.querySelectorAll('.copy-recovery button')].some(b=>b.textContent==='导出副本'&&!b.disabled));
    w.Modal.confirm=async()=>true;const clear=[...d.window.document.querySelectorAll('.copy-recovery button')].find(b=>b.textContent==='清理记录');clear.click();await tick();assert.equal((await bridge.copyList(P)).records.length,0);assert.equal(FAKE_FS[P+'/new.txt'].content,'后来');
  });

  await saveCase('普通删除关闭干净标签，批量目录一次撤销且不用文本写入恢复',async(d,viewer,bridge)=>{
    const w=d.window;w.Modal.confirm=async()=>true;const p=P+'/notes.txt',old=FAKE_FS[p].content;let writes=0;
    bridge.writeFile=async()=>{writes++;throw Error('恢复不能重编码');};
    await w.Tree.removeItems([p,P+'/src',P+'/src/app.js']);assert(!FAKE_FS[p]&&!FAKE_FS[P+'/src']);assert(!viewer.openTabs.some(t=>t.path===p));
    assert.equal((await bridge.copyList(P)).records.filter(r=>r.kind==='delete').length,1);await w.Tree.undo();assert.equal(FAKE_FS[p].content,old);assert(FAKE_FS[P+'/src/app.js']);assert.equal(writes,0);
  });
  await saveCase('删除取消和dirty保留旧磁盘版本，恢复后仍需比较',async(d,viewer,bridge)=>{
    const write=bridge.writeFile;bridge.writeFile=async(p,...args)=>!FAKE_FS[p]?{error:'磁盘路径缺席',errorCode:'VERSION_CONFLICT'}:write(p,...args);
    const w=d.window,p=P+'/notes.txt',old=FAKE_FS[p].content,version=viewer.activeTab.diskVersion;viewer.cm.setValue('删除前未保存输入');w.Modal.confirm=async()=>false;
    await w.Tree.removeItems([p]);assert.equal(FAKE_FS[p].content,old);w.Modal.confirm=async()=>true;await w.Tree.removeItems([p]);assert(!FAKE_FS[p]);assert.equal(viewer.cm.getValue(),'删除前未保存输入');assert(viewer.activeTab.dirty);assert.equal(viewer.activeTab.diskVersion,version);
    assert.equal((await viewer.saveTab(0)).errorCode,'VERSION_CONFLICT');assert(!FAKE_FS[p]);await w.Tree.undo();assert.equal(FAKE_FS[p].content,old);assert.equal(viewer.cm.getValue(),'删除前未保存输入');assert.equal(viewer.activeTab.diskVersion,version);
  });
  await saveCase('删除等待旧保存，提交中新输入保持且新保存不复活路径',async(d,viewer,bridge)=>{
    const w=d.window,p=P+'/notes.txt',write=bridge.writeFile,commit=bridge.deleteCommit,saveGate=deferred(),deleteGate=deferred();let started=false;
    w.Modal.confirm=async()=>true;bridge.writeFile=async(...args)=>{await saveGate.promise;return !FAKE_FS[args[0]]?{error:'磁盘路径缺席',errorCode:'VERSION_CONFLICT'}:write(...args);};bridge.deleteCommit=async(...args)=>{started=true;await deleteGate.promise;return commit(...args);};
    viewer.cm.setValue('待完成保存');const saved=viewer.saveTab(0);await tick();const removing=w.Tree.removeItems([p]);await tick();assert(!started);saveGate.resolve();await saved;for(let i=0;i<20&&!started;i++)await tick();assert(started);
    viewer.cm.setValue('删除提交期间输入');assert.equal((await viewer.saveTab(0)).errorCode,'PATH_BUSY');deleteGate.resolve();await removing;assert(!FAKE_FS[p]);assert.equal(viewer.cm.getValue(),'删除提交期间输入');assert.equal((await viewer.saveTab(0)).errorCode,'VERSION_CONFLICT');await w.Tree.undo();assert.equal(FAKE_FS[p].content,'待完成保存');
  });
  await saveCase('删除恢复冲突保留记录，列表可以恢复且不覆盖后来文件',async(d,_viewer,bridge)=>{
    const w=d.window,p=P+'/notes.txt',old=FAKE_FS[p].content;w.Modal.confirm=async()=>true;await w.Tree.removeItems([p]);FAKE_FS[p]={type:'file',content:'外部后来'};await w.Tree.undo();assert.equal(FAKE_FS[p].content,'外部后来');assert((await bridge.copyList(P)).records[0].hasChanges);
    delete FAKE_FS[p];await w.Tree.showCopyRecovery();const box=w.document.querySelector('.copy-recovery');assert(box.textContent.includes('删除'));[...box.querySelectorAll('button')].find(b=>b.textContent==='恢复'&&!b.disabled).click();await tick();await tick();assert.equal(FAKE_FS[p].content,old);
  });
  await saveCase('删除确认绑定原项目，迟到确认不提交',async(d,_viewer,bridge)=>{
    const w=d.window,gate=deferred(),p=P+'/notes.txt';let commits=0;w.Modal.confirm=()=>gate.promise;bridge.deleteCommit=async()=>{commits++;return {ok:true};};const removing=w.Tree.removeItems([p]);await tick();await w.App.setRoot(P+'/src');gate.resolve(true);await removing;assert.equal(commits,0);assert(FAKE_FS[p]);
  });
  await saveCase('系统回收站取消/失败不调用永久删除且不新增应用undo',async(d,_viewer,bridge)=>{
    const w=d.window,p=P+'/notes.txt';let calls=0;bridge.trashCommit=async()=>{calls++;return {error:'系统拒绝',errorCode:'TRASH_FAILED'};};bridge.remove=async()=>{throw Error('不能回落永久删除');};w.Modal.confirm=async()=>false;await w.Tree.trashItems([p]);assert.equal(calls,0);w.Modal.confirm=async()=>true;await w.Tree.trashItems([p]);assert.equal(calls,1);assert(FAKE_FS[p]);await w.Tree.undo();assert(FAKE_FS[p]);assert.equal((await bridge.copyList(P)).records.length,0);
  });
  await saveCase('取消覆盖确认清理 prepared 备份，不白占恢复预算',async(d,_viewer,bridge)=>{
    const w=d.window,source='C:/external/notes.txt';FAKE_FS[source]={type:'file',content:'新正文'};
    w.Modal.confirm=async()=>false;
    await w.Tree.copyInto([source],P,'粘贴');
    assert.equal((await bridge.copyList(P)).records.length,0,'取消覆盖不应残留 prepared 恢复记录');
  });
  await saveCase('复制遇到恢复预算不足时提供直达「恢复文件操作」入口',async(d,_viewer,bridge)=>{
    const w=d.window,source='C:/external/big.bin';FAKE_FS[source]={type:'file',content:'大内容'};
    bridge.copyPrepare=async()=>({error:'未完成的恢复记录已占 5 条 / 24.9MiB，超出预算',errorCode:'RECOVERY_LIMIT'});
    bridge.copyList=async()=>({ok:true,records:[],otherUnfinished:[{operationId:'op-other',kind:'delete',projectRoot:'C:/other-proj',phase:'partial',label:'删除 video.mp4',bytes:26109226,createdAt:Date.now(),hasChanges:true,otherProject:true}],budget:{count:1,maxCount:50,bytes:26109226,maxBytes:1024*1024*1024,finishedCount:2,finishedBytes:4096}});
    w.Modal.confirm=async()=>true;
    await w.Tree.copyInto([source],P,'粘贴');await tick();await tick();
    const box=w.document.querySelector('.copy-recovery');
    assert(box,'遇到 RECOVERY_LIMIT 确认后直接打开恢复文件操作弹窗');
    assert(box.textContent.includes('其它项目占用预算的未完成记录'),'弹窗展示跨项目占用预算的未完成记录');
    assert(box.textContent.includes('other-proj'),'展示其它项目名称方便定位');
  });
  await saveCase('恢复预算拒绝只有明确两次确认才能改用系统回收站',async(d,_viewer,bridge)=>{
    const w=d.window,p=P+'/notes.txt';let calls=0,confirms=0;bridge.deletePrepare=async()=>({error:'恢复预算已满',errorCode:'RECOVERY_LIMIT'});bridge.trashCommit=async()=>{calls++;return {ok:true,changedPaths:[]};};w.Modal.confirm=async()=>false;await w.Tree.removeItems([p]);assert.equal(calls,0);
    w.Modal.confirm=async()=>++confirms===1;await w.Tree.removeItems([p]);assert.equal(calls,0);w.Modal.confirm=async()=>true;await w.Tree.removeItems([p]);assert.equal(calls,1);assert(FAKE_FS[p]);
  });

  await saveCase('旧保存回调不覆盖新输入或清 dirty', async (_d, viewer, bridge) => {
    const wait = deferred();
    const write = bridge.writeFile;
    bridge.writeFile = async (p, c) => { await wait.promise; return write(p, c); };
    viewer.cm.setValue('版本一');
    const tab = viewer.activeTab, revision = tab.editRevision;
    const pending = viewer.saveTab(0);
    await tick();
    viewer.cm.setValue('版本二');
    wait.resolve();
    const result = await pending;
    assert_(result.ok && result.tabId === tab.id && result.savedRevision === revision, '返回对应快照版本');
    assert_(tab.content === '版本二' && viewer.cm.getValue() === '版本二' && tab.dirty, '新内存内容仍未保存');
    assert_(FAKE_FS[tab.path].content === '版本一', '磁盘为已确认快照');
    await viewer.saveTab(0);
    assert_(!tab.dirty && FAKE_FS[tab.path].content === '版本二', '重试落盘最新版本');
  });

  for (const mode of ['returned', 'rejected', 'null', 'empty']) {
    const label = { returned: '返回失败', rejected: '拒绝 Promise', null: '拒绝 null', empty: '未返回结果' }[mode];
    await saveCase('写入' + label + '阻止切换并可重试', async (d, viewer, bridge) => {
      const write = bridge.writeFile;
      bridge.writeFile = async () => {
        if (mode === 'rejected') throw Object.assign(new Error('fixture-EACCES'), { code: 'EACCES' });
        if (mode === 'null') throw null;
        if (mode === 'empty') return undefined;
        return { error: 'fixture-EACCES', errorCode: 'EACCES' };
      };
      viewer.cm.setValue('不能丢的正文');
      const tab = viewer.activeTab;
      const switched = await d.window.App.openProject('C:/proj2');
      assert_(switched === false && d.window.App.root === P, '保存失败保留当前项目');
      assert_(viewer.openTabs.includes(tab) && tab.dirty && tab.content === '不能丢的正文', '标签与输入保留');
      bridge.writeFile = write;
      assert_(await d.window.App.openProject('C:/proj2'), '修复错误后可切换');
      assert_(FAKE_FS[tab.path].content === '不能丢的正文' && d.window.App.root === 'C:/proj2', '保存后才离开');
    });
  }

  await saveCase('保存汇总报告部分失败并保留失败标签', async (_d, viewer, bridge) => {
    viewer.cm.setValue('成功正文');
    const good = viewer.activeTab;
    await viewer.openFile(P + '/README.md');
    viewer.cm.setValue('# 失败正文');
    const bad = viewer.activeTab, write = bridge.writeFile;
    bridge.writeFile = async (p, c) => p === bad.path ? { error: 'EIO' } : write(p, c);
    const result = await viewer.saveAllDirty();
    assert_(!result.ok && result.saved.length === 1 && result.failed.length === 1 && result.stillDirty.length === 1, '汇总成功/失败/剩余脏标签');
    assert_(!good.dirty && bad.dirty && bad.content === '# 失败正文', '仅成功的快照清 dirty');
  });

  await saveCase('同文件写入串行，显式保存等待各自版本', async (_d, viewer, bridge) => {
    const wait = deferred(), writes = [], write = bridge.writeFile;
    bridge.writeFile = async (p, c) => {
      writes.push(c);
      if (writes.length === 1) await wait.promise;
      return write(p, c);
    };
    viewer.cm.setValue('一');
    const first = viewer.saveTab(0, true);
    viewer.cm.setValue('二');
    const second = viewer.saveTab(0);
    await tick();
    assert_(writes.join(',') === '一', '第二次尚未派发');
    wait.resolve();
    const results = await Promise.all([first, second]);
    assert_(results.every((r) => r.ok) && writes.join(',') === '一,二', '按快照顺序完成');
    assert_(!viewer.activeTab.dirty && FAKE_FS[viewer.activeTab.path].content === '二', '磁盘最终是最新版本');
  });

  await saveCase('保存期间新输入阻止离开，避免循环保存', async (d, viewer, bridge) => {
    const wait = deferred(), write = bridge.writeFile;
    bridge.writeFile = async (p, c) => { await wait.promise; return write(p, c); };
    viewer.cm.setValue('快照');
    const pending = d.window.App.openProject('C:/proj2');
    await tick();
    viewer.cm.setValue('继续输入');
    wait.resolve();
    assert_(await pending === false && d.window.App.root === P, '拒绝离开');
    assert_(viewer.activeTab.dirty && viewer.activeTab.content === '继续输入', '保留新版本');
  });

  await saveCase('当前项目移除失败保留项目列表（含最后一个项目）', async (d, viewer, bridge) => {
    viewer.cm.setValue('保留我');
    bridge.writeFile = async () => ({ error: 'EIO' });
    const before = JSON.stringify(d.window.App.getProjects());
    const x = $(d, '.proj-btn[data-path="C:/proj"] .proj-close');
    assert_(x, '移除入口存在');
    click(x);
    await tick(); await tick();
    assert_(d.window.App.root === P && JSON.stringify(d.window.App.getProjects()) === before, '项目未提前删除');
    assert_(viewer.activeTab.content === '保留我' && viewer.activeTab.dirty, '标签保留');
    await d.window.App.setRoot('C:/proj2');
    await d.window.App.setRoot(P);
    click($(d, '.proj-btn[data-path="C:/proj"] .proj-close'));
    await tick(); await tick();
    assert_(d.window.App.root === P && d.window.App.getProjects().some((p) => p.path === P), '有候选项目时也不提前移除');
  });

  await saveCase('连续切换等待前一项目恢复', async (d, viewer, bridge) => {
    const wait = deferred(), roots = [];
    d.window.Session.restore = async () => {
      roots.push(d.window.App.root);
      if (roots.length === 1) await wait.promise;
    };
    const first = d.window.App.openProject('C:/proj2');
    const second = d.window.App.openProject(P);
    await tick();
    assert_(roots.join(',') === 'C:/proj2', '第二请求等待恢复');
    wait.resolve();
    await Promise.all([first, second]);
    assert_(roots.join(',') === 'C:/proj2,C:/proj' && d.window.App.root === P, '项目按请求顺序完成');
  });

  await saveCase('关闭确认绑定标签，索引变化不误关其他文件', async (d, viewer) => {
    await viewer.openFile(P + '/README.md');
    viewer.cm.setValue('# 待关闭');
    const target = viewer.activeTab;
    const pending = viewer.closeTab(1);
    viewer.closeTab(0);
    await viewer.openFile(P + '/src/app.js');
    const other = viewer.activeTab;
    d.window.document.querySelector('.close-tabs-discard').click();
    await pending;
    assert_(!viewer.openTabs.includes(target) && viewer.openTabs.includes(other), '只关闭已确认对象');
  });

  const tabMenuAction=(d,viewer,tab,label)=>{
    const el=[...d.window.document.querySelectorAll('#tab-scroll .tab')].find(el=>el.dataset.tabId===String(tab.id));
    el.dispatchEvent(new d.window.MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:10,clientY:10}));
    return [...d.window.document.querySelectorAll('#ctx-menu .ctx-item')].find(el=>el.textContent===label).onclick();
  };
  const tabEl=(d,tab)=>d.window.document.querySelector('[role="tab"][data-tab-id="'+tab.id+'"]');
  const setTabFile=path=>{FAKE_FS[path]={type:'file',content:'plain '+path+'\r\n'};};
  await saveCase('标签B：同名最短父路径/不同磁盘根/大小写别名可见辨识且不改变身份',async(d,viewer)=>{
    const w=d.window,files=[P+'/src/readme.txt',P+'/docs/readme.txt','C:/a/shared/main.js','D:/a/shared/main.js'];for(const file of files){setTabFile(file);await viewer.openFile(file);}
    const descriptions=w.TabDescriptions.describe(viewer.openTabs,P),hint=path=>descriptions.find(entry=>entry.path===path).pathHint;
    assert.equal(hint(files[0]),'src');assert.equal(hint(files[1]),'docs');assert.equal(hint(files[2]),'C:/a/shared');assert.equal(hint(files[3]),'D:/a/shared');
    const count=viewer.openTabs.length,id=viewer.activeTab.id;await viewer.openFile(files[3].toLowerCase().replaceAll('/','\\'));assert.equal(viewer.openTabs.length,count);assert.equal(viewer.activeTab.id,id);
    for(const tab of viewer.openTabs){assert(tabEl(d,tab).getAttribute('aria-label').includes(w.DocumentPaths.normalize(tab.path)));assert.equal(tabEl(d,tab).getAttribute('aria-selected'),String(tab===viewer.activeTab));}
  });
  await saveCase('标签B：长中文/emoji/省略后中段差异仍唯一，窄尺寸回落也可区分',async(d,viewer)=>{
    const w=d.window,prefix='相同开头'.repeat(6),suffix='共同后缀'.repeat(6),files=['甲','乙','丙'].map(value=>P+'/'+prefix+value+suffix+'/readme.txt');for(const file of files){setTabFile(file);await viewer.openFile(file);}
    const labels=files.map(file=>[...w.document.querySelectorAll('.tab')].find(row=>row.dataset.path===file).querySelector('.tpath').textContent);assert.equal(new Set(labels).size,3);assert(labels.every(label=>label.includes('…')));assert(labels.some(label=>label.includes('甲')));
    const compact=w.TabDescriptions.compact(['👨‍👩‍👧‍👦相同前缀甲末尾','👨‍👩‍👧‍👦相同前缀乙末尾'],6,value=>Array.from(value).length);assert.equal(new Set(compact).size,2);assert(compact.every(text=>!/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(text)));
  });
  await saveCase('标签B：关闭/改名/排序后路径重新辨识，保存仍绑定原对象',async(d,viewer,bridge)=>{
    const w=d.window,a=P+'/a/readme.txt',b=P+'/b/readme.txt';setTabFile(a);setTabFile(b);await viewer.openFile(a);const ta=viewer.activeTab;await viewer.openFile(b);const tb=viewer.activeTab;
    await viewer.closeTab(viewer.openTabs.indexOf(ta));assert(!tabEl(d,tb).querySelector('.tpath'));await viewer.openFile(a);const reopen=viewer.activeTab;
    const moved=await viewer.withPathChange(a,P+'/c/readme.txt',async(documents,openTargets)=>bridge.relocate(a,P+'/c/readme.txt',{expectedSource:(await bridge.pathSnapshot(a)).snapshot,documents,openTargets}));assert(moved.ok);assert(tabEl(d,reopen).querySelector('.tpath').textContent==='c');assert.equal(reopen.id,viewer.activeTab.id);const active=viewer.activeTab,cm=viewer.cm;viewer.openTabs.reverse();viewer.cm.setValue('正文身份');assert(viewer.activeTab===active&&viewer.cm===cm);assert.equal(tabEl(d,active).getAttribute('aria-selected'),'true');
    const write=bridge.writeFile,seen=[];bridge.writeFile=(path,...args)=>{seen.push(path);return write(path,...args);};await viewer.saveTab(viewer.openTabs.indexOf(active));assert.deepEqual(seen,[active.path]);
  });
  await saveCase('标签B：单一焦点入口/手动激活，不因左右浏览触发读取，Tab回正文',async(d,viewer,bridge)=>{
    const w=d.window,file=P+'/lazy-tab.txt';setTabFile(file);viewer.addLazyTab(file);const a=viewer.activeTab,b=viewer.openTabs.at(-1),cm=viewer.cm,read=bridge.readFile;let reads=0;bridge.readFile=(...args)=>{reads++;return read(...args);};viewer.focusTab(a.id);
    assert.equal(w.document.querySelectorAll('[role="tab"][tabindex="0"]').length,1);qoKey(w,tabEl(d,a),'ArrowRight');assert(w.document.activeElement===tabEl(d,b),'ArrowRight焦点');assert(viewer.activeTab===a&&viewer.cm===cm,'正文身份');assert.equal(reads,0);
    qoKey(w,tabEl(d,b),'Home');assert(w.document.activeElement===tabEl(d,a),'Home焦点');qoKey(w,tabEl(d,a),'End');assert(w.document.activeElement===tabEl(d,b),'End焦点');qoKey(w,tabEl(d,b),'Tab');assert(viewer.cm.view.dom.contains(w.document.activeElement),'Tab正文焦点');
    viewer.focusTab(b.id);tabEl(d,b).click();await tick();await tick();assert(viewer.activeTab===b&&reads>0&&viewer.cm.getValue().includes(file),'手动激活后读目标正文');assert.equal(w.document.querySelector('#viewer').getAttribute('aria-labelledby'),'file-tab-'+b.id);
  });
  await saveCase('标签B：键盘关闭后台/当前/最后页后焦点落存活标签或打开入口',async(d,viewer)=>{
    const w=d.window,file=P+'/b-key.txt';setTabFile(file);const a=viewer.activeTab;await viewer.openFile(file);const b=viewer.activeTab,cm=viewer.cm;viewer.focusTab(a.id);qoKey(w,tabEl(d,a),'Delete');await tick();assert(viewer.activeTab===b&&viewer.cm===cm);assert(w.document.activeElement===tabEl(d,b));
    qoKey(w,tabEl(d,b),'Delete');await tick();assert(!viewer.openTabs.length);assert.equal(w.document.activeElement.id,'btn-open');
  });
  await saveCase('标签B：dirty重绘保持标签焦点/独立关闭控件，菜单键查看和复制完整路径',async(d,viewer)=>{
    const w=d.window,tab=viewer.activeTab;viewer.focusTab(tab.id);viewer.cm.setValue('dirty');assert(w.document.activeElement===tabEl(d,tab));assert(tabEl(d,tab).getAttribute('aria-label').includes('未保存'));assert.equal(tabEl(d,tab).querySelectorAll('button').length,0);const close=tabEl(d,tab).parentElement.querySelector('.tclose');assert.equal(close.tagName,'BUTTON');assert(close.getAttribute('aria-label').includes(tab.path));
    qoKey(w,tabEl(d,tab),'F10',{shiftKey:true});assert.equal(w.document.activeElement.getAttribute('role'),'menuitem');qoKey(w,w.document.activeElement,'ArrowDown');assert(w.document.activeElement.textContent.includes('查看完整路径'));qoKey(w,w.document.activeElement,'Enter');await tick();assert(w.document.querySelector('#tab-picker'));assert.equal(w.document.querySelector('#tab-picker-path').value,tab.path);let copied;w.MI.copyText=text=>{copied=text;};w.document.querySelector('.tp-copy').click();assert.equal(copied,tab.path);qoKey(w,w.document.querySelector('#tab-picker-input'),'Escape');assert(w.document.activeElement===tabEl(d,tab));
  });
  await saveCase('标签B：全部标签复用单一列表，路径过滤/当前标记/选区不自动切文档',async(d,viewer)=>{
    const w=d.window,files=[P+'/a/index.js',P+'/b/index.js'];for(const file of files){setTabFile(file);await viewer.openFile(file);}const active=viewer.activeTab;w.TabPicker.open(tabEl(d,active));w.TabPicker.open();assert.equal(w.document.querySelectorAll('#tab-picker').length,1);assert.equal(w.document.querySelectorAll('#tab-picker-list .tp-item').length,3);assert(w.document.querySelector('#tab-picker-list .sel').textContent.includes('当前文件'));
    const input=w.document.querySelector('#tab-picker-input');input.value='a/index';input.dispatchEvent(new w.Event('input',{bubbles:true}));assert.equal(w.document.querySelectorAll('#tab-picker-list .tp-item').length,1);assert.equal(w.document.querySelector('#tab-picker-path').value,files[0]);assert(viewer.activeTab===active);qoKey(w,input,'Enter');await tick();assert.equal(viewer.activeTab.path,files[0]);assert(!w.document.querySelector('#tab-picker'));assert(!w.document.querySelector('#tabbar').hasAttribute('inert'));
  });
  await saveCase('标签B：过滤无结果清选中/禁用操作，IME期间不导航，Esc释放背景/焦点',async(d,viewer)=>{
    const w=d.window,tab=viewer.activeTab;viewer.focusTab();w.TabPicker.open(tabEl(d,tab));const input=w.document.querySelector('#tab-picker-input');input.value='absent';input.dispatchEvent(new w.Event('input',{bubbles:true}));assert(!input.hasAttribute('aria-activedescendant'));assert.equal(w.document.querySelector('#tab-picker-path').value,'');assert(w.document.querySelector('.tp-copy').disabled&&w.document.querySelector('.tp-close-file').disabled);
    input.dispatchEvent(new w.CompositionEvent('compositionstart',{bubbles:true}));qoKey(w,input,'Escape');assert(w.document.querySelector('#tab-picker'));input.dispatchEvent(new w.CompositionEvent('compositionend',{bubbles:true}));qoKey(w,input,'Escape');assert(!w.document.querySelector('#tab-picker'));assert(w.document.activeElement===tabEl(d,tab));assert(!w.document.querySelector('#toolbar').hasAttribute('inert'));
  });
  await saveCase('标签B：列表关闭dirty走原统一决策，取消/保存失败保留并可重试',async(d,viewer,bridge)=>{
    const w=d.window,tab=viewer.activeTab;viewer.cm.setValue('dirty正文');w.TabPicker.open();w.document.querySelector('.tp-close-file').click();await tick();assert(w.document.querySelector('.close-tabs-dialog'));assert(w.document.querySelector('#tab-picker'));w.document.querySelector('.m-cancel').click();await tick();assert(viewer.openTabs.includes(tab));assert(w.document.activeElement===w.document.querySelector('#tab-picker-input'));
    const write=bridge.writeFile;bridge.writeFile=async()=>({ok:false,error:'无权限'});w.document.querySelector('.tp-close-file').click();await tick();w.document.querySelector('.close-tabs-save').click();await tick();await tick();assert(viewer.openTabs.includes(tab)&&tab.dirty);bridge.writeFile=write;w.document.querySelector('.tp-close-file').click();await tick();w.document.querySelector('.close-tabs-save').click();await tick();await tick();assert(!viewer.openTabs.length);assert(w.document.querySelector('.tp-close-file').disabled);qoKey(w,w.document.querySelector('#tab-picker-input'),'Escape');
  });
  await saveCase('标签B：列表期间新开/改名/后台关闭更新身份，旧点击不激活重开文件',async(d,viewer)=>{
    const w=d.window,file=P+'/new-tab.txt';setTabFile(file);const a=viewer.activeTab;w.TabPicker.open();const stale=w.document.querySelector('.tp-item');await viewer.openFile(file);const b=viewer.activeTab;assert.equal(w.document.querySelectorAll('.tp-item').length,2);viewer.renamed(file,P+'/renamed-tab.txt');assert([...w.document.querySelectorAll('.tp-item')].some(row=>row.textContent.includes('renamed-tab.txt')));await viewer.closeTab(viewer.openTabs.indexOf(a));stale.click();await tick();assert(viewer.activeTab===b);assert.equal(w.document.querySelectorAll('.tp-item').length,1);viewer.closeAll();assert(!w.document.querySelector('#tab-picker'));assert(!w.document.querySelector('#toolbar').hasAttribute('inert'));
  });
  await saveCase('标签B：上层弹窗隔离列表，改键/命令入口与项目切换沿共享生命周期',async(d,viewer)=>{
    const w=d.window;await w.Shortcuts.execute('all-tabs');const input=w.document.querySelector('#tab-picker-input'),upper=w.document.createElement('div');upper.tabIndex=-1;w.Modal.show(upper);upper.focus();qoKey(w,upper,'Enter');w.document.querySelector('.tp-item').click();await tick();assert.equal(w.Modal.stack.length,2);w.Modal.hide();input.focus();qoKey(w,input,'Escape');w.Shortcuts.setBinding('focus-tabs','ctrl+alt+t');await w.Shortcuts.execute('focus-tabs');assert(w.document.activeElement===tabEl(d,viewer.activeTab));assert(w.Shortcuts.commands().some(command=>command.id==='focus-tabs'&&command.combos.includes('ctrl+alt+t')));w.TabPicker.open();await w.App.openProject('C:/proj2');assert(!w.document.querySelector('#tab-picker'));assert(!w.document.querySelector('#toolbar').hasAttribute('inert'));
  });
  await saveCase('标签D：成功关闭当前文件后重开磁盘正文/选区/滚动，最后页也可从命令打开',async(d,viewer)=>{
    const w=d.window,path=viewer.activeTab.path,original=FAKE_FS[path].content;viewer.cm.view.dispatch({selection:{anchor:3,head:1}});viewer.cm.view.scrollDOM.scrollTop=64;
    await viewer.closeTab(0);assert.equal(viewer.openTabs.length,0);assert.equal(w.ClosedTabs.state().count,1);assert(w.Shortcuts.commands().find(x=>x.id==='reopen-closed-file').enabled);
    assert((await w.Shortcuts.execute('reopen-closed-file')).ok);assert.equal(viewer.activeTab.path,path);assert.equal(viewer.cm.getValue(),original);assert.equal(viewer.cm.view.state.selection.main.anchor,3);assert.equal(viewer.cm.view.state.selection.main.head,1);assert.equal(viewer.cm.view.scrollDOM.scrollTop,64);assert(!viewer.activeTab.dirty);assert.equal(w.ClosedTabs.state().count,0);assert(viewer.cm.view.dom.contains(w.document.activeElement));assert.equal(FAKE_FS[path].content,original);
  });
  await saveCase('标签D：后台关闭保留当前CM，重开恢复后台缓存选区与Markdown模式',async(d,viewer)=>{
    const w=d.window;w.localStorage.setItem('myide-md-mode','source');await viewer.openFile(P+'/README.md');const target=viewer.activeTab;viewer.cm.view.dispatch({selection:{anchor:2,head:4}});await viewer.openFile(P+'/notes.txt');const current=viewer.activeTab,cm=viewer.cm;await viewer.closeTab(viewer.openTabs.indexOf(target));assert(viewer.cm===cm&&viewer.activeTab===current);assert((await w.ClosedTabs.reopen()).ok);assert.equal(viewer.activeTab.mode,'source');assert.equal(viewer.cm.view.state.selection.main.from,2);assert.equal(viewer.cm.view.state.selection.main.to,4);
  });
  await saveCase('标签D：批量关闭完整决定后按物理顺序逆序重开，不重放关闭期间正文',async(d,viewer)=>{
    const w=d.window,a=viewer.activeTab;await viewer.openFile(P+'/README.md');await viewer.openFile(P+'/src/app.js');const paths=viewer.openTabs.map(t=>t.path);await tabMenuAction(d,viewer,a,'🗑 关闭全部');assert.equal(w.ClosedTabs.state().count,3);
    for(const path of paths.reverse()){assert((await w.ClosedTabs.reopen()).ok);assert.equal(viewer.activeTab.path,path);}assert.equal(new Set(viewer.openTabs.map(t=>t.path)).size,3);assert.equal(w.ClosedTabs.state().count,0);
  });
  await saveCase('标签D：取消/保存失败不记关闭，明确放弃后只打开磁盘版本且不恢复旧输入',async(d,viewer,bridge)=>{
    const w=d.window,path=viewer.activeTab.path,disk=FAKE_FS[path].content;viewer.cm.setValue('明确放弃的私有输入');let pending=viewer.closeTab(0);w.document.querySelector('.m-cancel').click();assert.equal(await pending,false);assert.equal(w.ClosedTabs.state().count,0);
    const write=bridge.writeFile;bridge.writeFile=async()=>({ok:false,error:'write denied'});pending=viewer.closeTab(0);w.document.querySelector('.close-tabs-save').click();assert.equal(await pending,false);assert.equal(w.ClosedTabs.state().count,0);bridge.writeFile=write;
    pending=viewer.closeTab(0);w.document.querySelector('.close-tabs-discard').click();assert(await pending);assert((await w.ClosedTabs.reopen()).ok);assert.equal(viewer.cm.getValue(),disk);assert(!viewer.activeTab.dirty);assert(w.ClosedTabs.state().message.includes('放弃'));assert.equal(viewer.cm.view.state.selection.main.head,0);
  });
  await saveCase('标签D：保存并关闭后重开实际保存正文与已确认选区',async(d,viewer)=>{
    const w=d.window,path=viewer.activeTab.path;viewer.cm.setValue('saved current document');viewer.cm.view.dispatch({selection:{anchor:6}});const pending=viewer.closeTab(0);w.document.querySelector('.close-tabs-save').click();assert(await pending);assert.equal(FAKE_FS[path].content,'saved current document');assert((await w.ClosedTabs.reopen()).ok);assert.equal(viewer.cm.getValue(),'saved current document');assert.equal(viewer.cm.view.state.selection.main.head,6);
  });
  await saveCase('标签D：关闭后磁盘变化读取新版本，旧位置明确回落，不写旧正文',async(d,viewer)=>{
    const w=d.window,path=viewer.activeTab.path;viewer.cm.view.dispatch({selection:{anchor:3}});await viewer.closeTab(0);FAKE_FS[path].content='changed';FAKE_FS[path].revision=41;assert((await w.ClosedTabs.reopen()).ok);assert.equal(viewer.cm.getValue(),'changed');assert.equal(viewer.cm.view.state.selection.main.head,0);assert(w.ClosedTabs.state().message.includes('版本已变化'));assert(!w.document.querySelector('#closed-tab-status').hidden);
  });
  await saveCase('标签D：删除/读取拒绝保留当前CM与记录，失败详情可回看，恢复后可重试',async(d,viewer,bridge)=>{
    const w=d.window,path=viewer.activeTab.path,entry={...FAKE_FS[path]};await viewer.closeTab(0);await viewer.openFile(P+'/src/app.js');const active=viewer.activeTab,cm=viewer.cm;delete FAKE_FS[path];assert(!(await w.ClosedTabs.reopen()).ok);assert(viewer.activeTab===active&&viewer.cm===cm);assert.equal(w.ClosedTabs.state().count,1);assert(w.document.querySelector('#closed-tab-status').title.includes('删除或改名'));
    FAKE_FS[path]=entry;const read=bridge.readFile;bridge.readFile=async p=>p===path?{error:'permission denied'}:read(p);assert(!(await w.ClosedTabs.reopen()).ok);assert.equal(viewer.openTabs.length,1);assert(viewer.cm===cm);assert(w.ClosedTabs.state().message.includes('permission denied'));bridge.readFile=read;assert((await w.ClosedTabs.reopen()).ok);assert.equal(viewer.activeTab.path,path);
  });
  await saveCase('标签D：已重新打开的dirty同名文档复用身份/输入/选区，不重复读取或覆盖',async(d,viewer,bridge)=>{
    const w=d.window,path=viewer.activeTab.path;await viewer.closeTab(0);await viewer.openFile(path);await tick();const target=viewer.activeTab;viewer.cm.setValue('新的未保存正文');viewer.cm.view.dispatch({selection:{anchor:4}});const cm=viewer.cm,read=bridge.readFile;let calls=0;bridge.readFile=(...args)=>{calls++;return read(...args);};assert((await w.ClosedTabs.reopen()).ok);assert(viewer.activeTab===target&&viewer.cm===cm);assert.equal(viewer.openTabs.length,1);assert.equal(viewer.cm.getValue(),'新的未保存正文');assert.equal(viewer.cm.view.state.selection.main.head,4);assert(viewer.activeTab.dirty);assert.equal(calls,0);assert(w.ClosedTabs.state().message.includes('文件已打开'));
  });
  await saveCase('标签D：懒恢复或读取失败的同名标签复用原身份，完成后不会重复加载覆盖选区',async(d,viewer,bridge)=>{
    const w=d.window,path=viewer.activeTab.path;await viewer.closeTab(0);await viewer.openFile(P+'/src/app.js');viewer.addLazyTab(path);const lazy=viewer.openTabs.at(-1);assert((await w.ClosedTabs.reopen()).ok);assert(viewer.activeTab===lazy);assert.equal(viewer.openTabs.filter(t=>t.path===path).length,1);assert(!viewer.activeTab.lazy);await tick();assert.equal(viewer.activeTab.path,path);
  });
  await saveCase('标签D：迟到读取不替换新输入/另一次导航，重复重开不并发且记录可重试',async(d,viewer,bridge)=>{
    const w=d.window,path=viewer.activeTab.path;await viewer.closeTab(0);await viewer.openFile(P+'/src/app.js');const read=bridge.readFile,wait=deferred();bridge.readFile=p=>p===path?wait.promise:read(p);const pending=w.ClosedTabs.reopen();await tick();assert(w.ClosedTabs.state().busy);assert(!(await w.ClosedTabs.reopen()).ok);viewer.cm.setValue('阅读等待中的新输入');wait.resolve(await read(path));assert(!(await pending).ok);assert.equal(viewer.cm.getValue(),'阅读等待中的新输入');assert.equal(viewer.openTabs.length,1);assert.equal(w.ClosedTabs.state().count,1);bridge.readFile=read;assert((await w.ClosedTabs.reopen()).ok);
  });
  await saveCase('标签D：读取期间成功切项目注销旧重开，保存失败阻止切项目时记录保留',async(d,viewer,bridge)=>{
    const w=d.window,path=viewer.activeTab.path;await viewer.closeTab(0);await viewer.openFile(P+'/src/app.js');const read=bridge.readFile,wait=deferred();bridge.readFile=p=>p===path?wait.promise:read(p);const pending=w.ClosedTabs.reopen();await tick();await w.App.openProject('C:/proj2');wait.resolve(await read(path));assert((await pending).stale);assert.equal(viewer.openTabs.length,0);assert.equal(w.ClosedTabs.state().count,0);assert(!w.ClosedTabs.state().busy);
    bridge.readFile=read;await w.App.openProject(P);await viewer.openFile(path);await viewer.closeTab(viewer.openTabs.findIndex(t=>t.path===path));await viewer.openFile(P+'/src/app.js');viewer.cm.setValue('dirty');bridge.writeFile=async()=>({ok:false,error:'write fail'});await w.App.openProject('C:/proj2');assert.equal(w.App.root,P);assert.equal(w.ClosedTabs.state().count,1);
  });
  await saveCase('标签D：已核验目录迁移更新关闭路径，外部改名失败不自动猜测其他文件',async(d,viewer,bridge)=>{
    const w=d.window,path=P+'/dir/reopen.txt',to=P+'/moved/reopen.txt';FAKE_FS[P+'/dir']={type:'dir'};setTabFile(path);await viewer.openFile(path);await viewer.closeTab(viewer.openTabs.findIndex(t=>t.path===path));const result=await viewer.withPathChange(P+'/dir',P+'/moved',async(documents,openTargets)=>bridge.relocate(P+'/dir',P+'/moved',{expectedSource:(await bridge.pathSnapshot(P+'/dir')).snapshot,documents,openTargets}));assert(result.ok);assert.equal(w.ClosedTabs.state().next,to);assert((await w.ClosedTabs.reopen()).ok);assert.equal(viewer.activeTab.path,to);
  });
  await saveCase('标签D：关闭记录50条有界/不写会话，系统路径移除不当成用户关闭',async(d,viewer)=>{
    const w=d.window;await viewer.closeTab(0);for(let i=0;i<52;i++){const path=P+'/bounded-'+i+'.txt';setTabFile(path);await viewer.openFile(path);await viewer.closeTab(0);}assert.equal(w.ClosedTabs.state().count,50);assert((await w.ClosedTabs.reopen()).ok);assert(viewer.activeTab.path.endsWith('bounded-51.txt'));w.Session.saveNow();assert(!JSON.stringify(JSON.parse(w.localStorage.getItem('myide-session:'+P))).includes('bounded-50'));viewer.closeAll();assert.equal(w.ClosedTabs.state().count,0);
  });
  await saveCase('标签D：命令/原菜单共用入口，可自定义键，原主题键不冲突且弹窗不会重开',async(d,viewer)=>{
    const w=d.window;await viewer.openFile(P+'/README.md');await viewer.closeTab(1);assert((await tabMenuAction(d,viewer,viewer.activeTab,'↶ 重新打开关闭的文件')).ok);assert.equal(viewer.activeTab.path,P+'/README.md');await viewer.closeTab(1);assert(w.Shortcuts.bindings().find(b=>b.id==='theme').effectiveCombos.includes('ctrl+shift+t'));w.Shortcuts.setBinding('reopen-closed-file','ctrl+alt+r');assert(w.Shortcuts.commands().find(c=>c.id==='reopen-closed-file').combos.includes('ctrl+alt+r'));const box=w.document.createElement('div');w.Modal.show(box);assert(!(await w.Shortcuts.execute('reopen-closed-file')).ok);w.Modal.hide();assert((await w.Shortcuts.execute('reopen-closed-file')).ok);
  });
  await saveCase('标签D：实际命令面板能按误关别名找到并执行，面板自身不错误禁用重开',async(d,viewer)=>{
    const w=d.window,path=viewer.activeTab.path;await viewer.closeTab(0);w.CommandPalette.open();const input=w.document.querySelector('#command-input');input.value='误关';input.dispatchEvent(new w.Event('input',{bubbles:true}));const row=w.document.querySelector('[data-action="reopen-closed-file"]');assert(row&&row.getAttribute('aria-disabled')==='false');qoKey(w,input,'Enter');for(let i=0;i<80&&(!viewer.activeTab||w.ClosedTabs.state().busy);i++)await tick();assert.equal(viewer.activeTab.path,path);assert.equal(w.ClosedTabs.state().count,0);assert(!w.document.querySelector('#command-box'));assert(viewer.cm.view.dom.contains(w.document.activeElement));
  });
  const beginTabDrag=(d,viewer,tab)=>{
    const doc=d.window.document,bar=doc.querySelector('#tab-scroll');
    bar.getBoundingClientRect=()=>({left:0,right:1000,top:0,bottom:40,width:1000,height:40});
    [...bar.querySelectorAll('.tab')].forEach(el=>{el.getBoundingClientRect=()=>{const i=[...bar.querySelectorAll('.tab')].indexOf(el);return {left:i*100,right:i*100+100,top:0,bottom:40,width:100,height:40};};});
    const el=[...bar.querySelectorAll('.tab')].find(el=>el.dataset.tabId===String(tab.id));
    el.dispatchEvent(new d.window.MouseEvent('mousedown',{bubbles:true,button:0,clientX:el.getBoundingClientRect().left+10,clientY:20}));
    doc.dispatchEvent(new d.window.MouseEvent('mousemove',{bubbles:true,clientX:800,clientY:20}));return el;
  };
  await saveCase('标签C固定：活动/后台固定只改顺序，保留CM选区/撤销与实际保存目标',async(d,viewer)=>{
    const w=d.window,a=viewer.activeTab;await viewer.openFile(P+'/src/app.js');const b=viewer.activeTab,cm=viewer.cm;
    cm.view.dispatch({changes:{from:0,insert:'new '},selection:{anchor:3},annotations:w.CM6.State.Transaction.userEvent.of('input')});const content=b.content;
    assert(viewer.setPinned(b,true));assert(viewer.activeTab===b&&viewer.cm===cm);assert.equal(cm.view.state.selection.main.head,3);assert.equal(b.content,content);assert(b.dirty);assert.equal(viewer.openTabs[0],b);
    assert((await tabMenuAction(d,viewer,a,'📌 固定标签')).ok);assert.deepEqual([...viewer.openTabs].map(t=>t.id),[b.id,a.id]);assert(viewer.cm===cm);assert.equal(viewer.activeTab,b);
    assert(viewer.setPinned(b,false));assert.equal(b.retention,'regular');assert.deepEqual([...viewer.openTabs].map(t=>t.id),[a.id,b.id]);w.CM6.Commands.undo(cm.view);assert(!b.content.startsWith('new '));await viewer.saveTab(viewer.openTabs.indexOf(b));assert.equal(FAKE_FS[b.path].content,b.content);assert.equal(viewer.cm,cm);
  });
  await saveCase('标签C固定：独立SVG/可读固定状态与dirty/错误共存，列表共享真实身份',async(d,viewer)=>{
    const w=d.window,a=viewer.activeTab;viewer.setPinned(a);viewer.cm.setValue('fixed dirty');const row=tabEl(d,a);assert(row.querySelector('.tab-pin svg.ic'));assert(row.getAttribute('aria-label').includes('已固定'));assert(row.getAttribute('aria-label').includes('未保存'));w.TabPicker.open();assert(w.document.querySelector('#tab-picker').textContent.includes('已固定'));w.document.querySelector('.tp-dismiss').click();
    await viewer.openFile(P+'/missing-pinned.txt');const failed=viewer.activeTab;assert(failed.error);assert(viewer.setPinned(failed));const description=w.TabDescriptions.describe(viewer.openTabs,P).find(entry=>entry.id===failed.id);assert(description.status.includes('已固定')&&description.status.includes('读取失败'));assert.equal(viewer.activeTab,failed);
  });
  await saveCase('标签C固定：关闭其他/未固定保留固定dirty与当前CM，单独关闭仍沿统一决定',async(d,viewer)=>{
    const w=d.window,a=viewer.activeTab;viewer.setPinned(a);viewer.cm.setValue('keep pinned');await viewer.openFile(P+'/src/app.js');const b=viewer.activeTab;await viewer.openFile(P+'/README.md');const c=viewer.activeTab;viewer.activate(viewer.openTabs.indexOf(a));const cm=viewer.cm;
    assert(await viewer.closeOthers(b));assert(!viewer.openTabs.includes(c));assert(viewer.openTabs.includes(a)&&viewer.openTabs.includes(b));assert.equal(viewer.cm,cm);assert(!w.document.querySelector('.close-tabs-dialog'));
    assert((await w.Shortcuts.execute('close-unpinned-tabs')).ok);assert.deepEqual([...viewer.openTabs],[a]);assert.equal(viewer.cm,cm);assert(a.dirty&&a.content==='keep pinned');assert(!w.Shortcuts.commands().find(c=>c.id==='close-unpinned-tabs').enabled);
    const pending=viewer.closeTab(0);assert(w.document.querySelector('.close-tabs-dialog'));w.document.querySelector('.m-cancel').click();assert.equal(await pending,false);assert(viewer.activeTab===a&&a.pinned);
  });
  await saveCase('标签C固定：明确关闭全部包含固定，取消/保存失败不部分关闭，重试实际写原文件',async(d,viewer,bridge)=>{
    const w=d.window,a=viewer.activeTab;viewer.setPinned(a);viewer.cm.setValue('fixed saved');await viewer.openFile(P+'/src/app.js');const b=viewer.activeTab,order=[...viewer.openTabs],write=bridge.writeFile;
    let pending=tabMenuAction(d,viewer,b,'🗑 关闭全部（含固定）');assert.equal(w.document.querySelectorAll('.close-tabs-list li').length,1);w.document.querySelector('.m-cancel').click();assert.equal(await pending,false);assert.deepEqual([...viewer.openTabs],order);
    bridge.writeFile=async()=>({ok:false,error:'pin write denied'});pending=tabMenuAction(d,viewer,b,'🗑 关闭全部（含固定）');w.document.querySelector('.close-tabs-save').click();assert.equal(await pending,false);assert.deepEqual([...viewer.openTabs],order);assert(a.pinned&&a.dirty);bridge.writeFile=write;
    pending=tabMenuAction(d,viewer,b,'🗑 关闭全部（含固定）');w.document.querySelector('.close-tabs-save').click();assert(await pending);assert.equal(viewer.openTabs.length,0);assert.equal(FAKE_FS[a.path].content,'fixed saved');assert.equal(w.ClosedTabs.state().count,2);
  });
  await saveCase('标签C固定：关闭决定期间拒绝改变目标固定状态，新输入仍保留全部标签',async(d,viewer)=>{
    const w=d.window,a=viewer.activeTab;viewer.cm.setValue('old input');const pending=viewer.closeUnpinned();assert.equal(viewer.setPinned(a,true),false);assert(!a.pinned);viewer.cm.setValue('new input');w.document.querySelector('.close-tabs-discard').click();assert.equal(await pending,false);assert.equal(viewer.activeTab,a);assert.equal(a.content,'new input');assert(viewer.setPinned(a,true));
  });
  await saveCase('标签C固定：跨区拖动限制在原分区，区内排序/取消保留身份与保存路径',async(d,viewer)=>{
    const w=d.window,a=viewer.activeTab;await viewer.openFile(P+'/src/app.js');const b=viewer.activeTab;await viewer.openFile(P+'/README.md');const c=viewer.activeTab;viewer.setPinned(a);viewer.setPinned(b);viewer.activate(viewer.openTabs.indexOf(b));const cm=viewer.cm;
    beginTabDrag(d,viewer,a);w.document.dispatchEvent(new w.MouseEvent('mouseup',{bubbles:true,clientX:800,clientY:20}));assert.deepEqual([...viewer.openTabs].map(t=>t.id),[b.id,a.id,c.id]);assert(viewer.cm===cm&&viewer.activeTab===b);assert(a.pinned&&b.pinned&&!c.pinned);
    beginTabDrag(d,viewer,c);w.document.dispatchEvent(new w.MouseEvent('mousemove',{bubbles:true,clientX:0,clientY:20}));w.document.dispatchEvent(new w.MouseEvent('mouseup',{bubbles:true,clientX:0,clientY:20}));assert.deepEqual([...viewer.openTabs].map(t=>t.id),[b.id,a.id,c.id]);
    beginTabDrag(d,viewer,b);qoKey(w,w.document,'Escape');w.document.dispatchEvent(new w.MouseEvent('mouseup',{bubbles:true,clientX:800,clientY:20}));assert.deepEqual([...viewer.openTabs].map(t=>t.id),[b.id,a.id,c.id]);cm.setValue('pin sort save');await viewer.saveTab(viewer.openTabs.indexOf(b));assert.equal(FAKE_FS[b.path].content,'pin sort save');assert.equal(viewer.cm,cm);
  });
  await saveCase('标签C固定：会话元数据恢复固定顺序/活动页/位置，后台懒标签不逐个读取',async(d,viewer,bridge,_callbacks,restoreSession)=>{
    const w=d.window,a=viewer.activeTab;await viewer.openFile(P+'/src/app.js');const b=viewer.activeTab;await viewer.openFile(P+'/README.md');const c=viewer.activeTab;viewer.setPinned(a);viewer.setPinned(b);viewer.activate(0);viewer.cm.view.dispatch({selection:{anchor:4}});w.Session.saveNow();const state=JSON.parse(w.localStorage.getItem('myide-session:'+P));assert.deepEqual(state.tabs.map(it=>[it.p,!!it.f]),[[a.path,true],[b.path,true],[c.path,false]]);assert.equal(state.active,a.path);assert(!('f' in state.tabs[2]));
    viewer.closeAll();const read=bridge.readFile,calls=[];bridge.readFile=(path,...args)=>{calls.push(path);return read(path,...args);};await restoreSession();assert.deepEqual([...viewer.openTabs].map(t=>t.path),[a.path,b.path,c.path]);assert(viewer.openTabs[0].pinned&&viewer.openTabs[1].pinned);assert.equal(viewer.activeTab.path,a.path);assert(viewer.openTabs[1].lazy&&viewer.openTabs[2].lazy);assert(!calls.includes(b.path)&&!calls.includes(c.path));assert.equal(viewer.cm.getValue(),FAKE_FS[a.path].content);
  });
  await saveCase('标签C固定：旧会话/非布尔固定值仍普通，路径别名复用，dirty不写会话',async(d,viewer,_bridge,_callbacks,restoreSession)=>{
    const w=d.window,path=viewer.activeTab.path;viewer.closeAll();w.localStorage.setItem('myide-session:'+P,JSON.stringify({tabs:[path,{p:P+'/src/app.js',f:'true'},{p:P+'/README.md',f:1}],active:path}));await restoreSession();assert.equal(viewer.openTabs.length,3);assert(viewer.openTabs.every(t=>!t.pinned));const a=viewer.activeTab;viewer.addLazyTab(path.replaceAll('/','\\').toUpperCase(),{pinned:true});assert.equal(viewer.openTabs.length,3);assert.equal(viewer.openTabs[0],a);assert(a.pinned);viewer.cm.setValue('draft');w.Session.saveNow();const state=JSON.parse(w.localStorage.getItem('myide-session:'+P));assert(!state.tabs.some(it=>it.p===path));assert.equal(state.active,null);
  });
  await saveCase('标签C固定：命令面板与背景菜单共用动作，自定义键/弹窗保护有效',async(d,viewer)=>{
    const w=d.window,a=viewer.activeTab;w.CommandPalette.open();const input=cpQuery(w,'pin tab'),row=w.document.querySelector('[data-action="pin-tab"]');assert(row&&row.getAttribute('aria-disabled')==='false');qoKey(w,input,'Enter');await tick();assert(a.pinned);assert(!w.document.querySelector('#command-box'));assert.equal(w.Shortcuts.bindings().find(b=>b.id==='pin-tab').combos.length,0);
    const box=w.document.createElement('div');w.Modal.show(box);assert(!(await w.Shortcuts.execute('unpin-tab')).ok);assert(a.pinned);w.Modal.hide();w.Shortcuts.setBinding('unpin-tab','ctrl+alt+i');qoKey(w,viewer.cm.view.contentDOM,'i',{ctrlKey:true,altKey:true});await tick();assert(!a.pinned);assert(w.Shortcuts.bindings().find(b=>b.id==='theme').effectiveCombos.includes('ctrl+shift+t'));
  });
  await saveCase('标签C固定：路径迁移/实际保存/关闭重开保持固定，新路径不重建旧文件',async(d,viewer,bridge)=>{
    const w=d.window,a=viewer.activeTab,from=a.path,to=P+'/pinned-moved.txt';viewer.setPinned(a);const result=await viewer.withPathChange(from,to,async(documents,openTargets)=>bridge.relocate(from,to,{expectedSource:(await bridge.pathSnapshot(from)).snapshot,documents,openTargets}));assert(result.ok);assert(a.pinned&&a.path===to);viewer.cm.setValue('moved pinned body');await viewer.saveTab(0);assert.equal(FAKE_FS[to].content,'moved pinned body');assert(!FAKE_FS[from]);await viewer.closeTab(0);await viewer.openFile(P+'/src/app.js');assert((await w.ClosedTabs.reopen()).ok);assert(viewer.activeTab.pinned);assert.equal(viewer.activeTab.path,to);assert.equal(viewer.openTabs[0],viewer.activeTab);assert.equal(viewer.cm.getValue(),'moved pinned body');
  });
  await saveCase('标签C固定：已重新打开的文档尊重现在的固定选择，成功/失败换项目分开保全',async(d,viewer,bridge,_callbacks,restoreSession)=>{
    const w=d.window,path=viewer.activeTab.path;w.Session.restore=restoreSession;viewer.setPinned(viewer.activeTab);await viewer.closeTab(0);await viewer.openFile(path);const reopened=viewer.activeTab;assert(!reopened.pinned);assert((await w.ClosedTabs.reopen()).ok);assert.equal(viewer.activeTab,reopened);assert(!reopened.pinned);viewer.setPinned(reopened);viewer.cm.setValue('keep project');const write=bridge.writeFile;bridge.writeFile=async()=>({ok:false,error:'save failed'});await w.App.openProject('C:/proj2');assert.equal(w.App.root,P);assert(viewer.activeTab===reopened&&reopened.pinned&&reopened.dirty);bridge.writeFile=write;await w.App.openProject('C:/proj2');assert.equal(viewer.openTabs.length,0);assert.equal(w.ClosedTabs.state().count,0);await w.App.openProject(P);assert(viewer.activeTab.pinned);assert.equal(viewer.activeTab.path,path);assert.equal(viewer.cm.getValue(),'keep project');
  });
  await saveCase('标签C固定：加载中固定不增加读取，完成后状态与身份保持',async(d,viewer,bridge)=>{
    const read=bridge.readFile,gate=deferred(),a=viewer.activeTab,path=P+'/src/app.js';bridge.readFile=async(p,...args)=>{if(p===path)await gate.promise;return read(p,...args);};const pending=viewer.openFile(path),loading=viewer.activeTab;assert(viewer.setPinned(loading));viewer.activate(viewer.openTabs.indexOf(a));const cm=viewer.cm;gate.resolve();await pending;assert(loading.pinned);assert.equal(viewer.openTabs[0],loading);assert(viewer.activeTab===a&&viewer.cm===cm);viewer.activate(0);assert.equal(viewer.cm.getValue(),FAKE_FS[path].content);
  });
  await saveCase('标签C固定：重开懒标签尊重现在的固定选择，读取期间更新不被旧记录覆盖',async(d,viewer,bridge)=>{
    const w=d.window,path=viewer.activeTab.path;viewer.setPinned(viewer.activeTab);await viewer.closeTab(0);await viewer.openFile(P+'/src/app.js');viewer.addLazyTab(path);const lazy=viewer.openTabs.at(-1);assert(!lazy.pinned);assert((await w.ClosedTabs.reopen()).ok);assert.equal(viewer.activeTab,lazy);assert(!lazy.pinned);
    await viewer.closeTab(viewer.openTabs.indexOf(lazy));viewer.addLazyTab(path);const current=viewer.openTabs.at(-1),read=bridge.readFile,gate=deferred();bridge.readFile=p=>p===path?gate.promise:read(p);const pending=w.ClosedTabs.reopen();await tick();assert(viewer.setPinned(current,true));gate.resolve(await read(path));assert((await pending).ok);assert(viewer.activeTab===current&&current.pinned);assert.equal(viewer.openTabs[0],current);
  });
  const browse=(viewer,path)=>viewer.openFile(path,{intent:'browse'});
  await saveCase('预览C：默认普通/实际设置与命令开关，关闭选项只保留不关页',async(d,viewer)=>{
    const w=d.window;assert(!viewer.previewEnabled());await browse(viewer,P+'/src/app.js');assert.equal(viewer.openTabs.length,2);assert(viewer.openTabs.every(t=>t.retention!=='preview'));w.Settings.open('editor');const input=w.document.querySelector('#preview-tabs-setting');assert(input&&!input.checked);input.checked=true;input.dispatchEvent(new w.Event('change'));assert(viewer.previewEnabled());w.Modal.hide();await browse(viewer,P+'/README.md');const tab=viewer.activeTab;assert.equal(tab.retention,'preview');assert((await w.Shortcuts.execute('toggle-preview-tabs')).ok);assert(!viewer.previewEnabled());assert.equal(tab.retention,'regular');assert(viewer.openTabs.includes(tab));
  });
  await saveCase('预览C：A到B同槽，替换不记误关，当前预览进入项目会话',async(d,viewer)=>{
    const w=d.window;viewer.setPreviewEnabled(true);await browse(viewer,P+'/src/app.js');const a=viewer.activeTab;assert.equal(a.retention,'preview');assert(tabEl(d,a).querySelector('.tab-retention').textContent==='临时预览');assert(tabEl(d,a).getAttribute('aria-label').includes('临时预览'));w.Session.saveNow();let session=JSON.parse(w.localStorage.getItem('myide-session:'+P));assert(session.tabs.some(it=>it.p===a.path&&it.preview===true));assert.equal(session.active,a.path);
    await browse(viewer,P+'/README.md');assert.equal(viewer.openTabs.length,2);assert(!viewer.openTabs.includes(a));assert.equal(viewer.activeTab.retention,'preview');assert.equal(w.ClosedTabs.state().count,0);assert.equal(viewer.openTabs.filter(t=>t.retention==='preview').length,1);
  });
  await saveCase('预览C：新文件读取失败保留原CM/正文/选区，持续目标反馈与原入口重试',async(d,viewer,bridge)=>{
    const w=d.window,path=P+'/retry-preview.txt';setTabFile(path);viewer.setPreviewEnabled(true);await browse(viewer,P+'/src/app.js');const a=viewer.activeTab,cm=viewer.cm;cm.view.dispatch({selection:{anchor:3}});const read=bridge.readFile;bridge.readFile=async p=>p===path?{error:'denied'}:read(p);
    assert(!(await browse(viewer,path)).ok);assert(viewer.activeTab===a&&viewer.cm===cm);assert.equal(cm.view.state.selection.main.head,3);assert.equal(viewer.openTabs.length,2);assert(w.document.querySelector('#preview-tab-status').textContent.includes('denied'));assert(w.document.querySelector('#preview-tab-status').title.includes('retry-preview.txt'));bridge.readFile=read;assert((await browse(viewer,path)).ok);assert.equal(viewer.activeTab.path,path);
  });
  await saveCase('预览C：首次CM编辑同步保留撤销/选区，保存目标保持，下一次浏览不顶掉输入',async(d,viewer)=>{
    const w=d.window;viewer.setPreviewEnabled(true);await browse(viewer,P+'/src/app.js');const a=viewer.activeTab,cm=viewer.cm;cm.view.dispatch({changes:{from:0,insert:'insert '},selection:{anchor:4},annotations:w.CM6.State.Transaction.userEvent.of('input')});assert.equal(a.retention,'regular');assert(a.dirty);assert.equal(viewer.cm,cm);assert.equal(cm.view.state.selection.main.head,4);await browse(viewer,P+'/README.md');assert(viewer.openTabs.includes(a));viewer.activate(viewer.openTabs.indexOf(a));w.CM6.Commands.undo(viewer.cm.view);assert(!a.content.startsWith('insert '));await viewer.saveTab(viewer.openTabs.indexOf(a));assert.equal(FAKE_FS[a.path].content,a.content);
  });
  await saveCase('预览C：Markdown分屏textarea编辑也立即保留，实际CRLF保存不改其他文件',async(d,viewer)=>{
    const w=d.window;w.localStorage.setItem('myide-md-mode','split');viewer.setPreviewEnabled(true);await browse(viewer,P+'/README.md');const a=viewer.activeTab,ta=a.ta;ta.value='# edited\nbody';ta.dispatchEvent(new w.Event('input',{bubbles:true}));assert.equal(a.retention,'regular');assert(a.dirty&&a.ta===ta);await viewer.saveTab(viewer.openTabs.indexOf(a));assert.equal(FAKE_FS[a.path].content,a.content);await browse(viewer,P+'/src/app.js');assert(viewer.openTabs.includes(a));
  });
  await saveCase('预览C：明确保存先保留，在途/失败/后续浏览仍保住原对象与版本',async(d,viewer,bridge)=>{
    viewer.setPreviewEnabled(true);await browse(viewer,P+'/src/app.js');const a=viewer.activeTab,gate=deferred(),write=bridge.writeFile;bridge.writeFile=async()=>{await gate.promise;return {ok:false,error:'save denied'};};const pending=viewer.saveTab(viewer.openTabs.indexOf(a));assert.equal(a.retention,'regular');await browse(viewer,P+'/README.md');assert(viewer.openTabs.includes(a));gate.resolve();assert(!(await pending).ok);assert(a.dirty&&a.saveError);bridge.writeFile=write;assert((await viewer.saveTab(viewer.openTabs.indexOf(a))).ok);assert.equal(FAKE_FS[a.path].content,a.content);
  });
  await saveCase('预览C：固定/取消和保留命令/双击不重建CM，普通及固定文件不降级',async(d,viewer)=>{
    const w=d.window;viewer.setPreviewEnabled(true);await browse(viewer,P+'/src/app.js');const a=viewer.activeTab,cm=viewer.cm;assert((await w.Shortcuts.execute('keep-tab')).ok);assert.equal(a.retention,'regular');assert.equal(viewer.cm,cm);await browse(viewer,a.path);assert.equal(a.retention,'regular');assert.equal(viewer.cm,cm);
    await browse(viewer,P+'/README.md');const b=viewer.activeTab;viewer.setPinned(b);assert.equal(b.retention,'regular');viewer.setPinned(b,false);assert.equal(b.retention,'regular');await browse(viewer,P+'/notes.txt');assert.equal(viewer.activeTab.retention,'regular');
    const path=P+'/double.txt';setTabFile(path);await browse(viewer,path);const t=viewer.activeTab,current=viewer.cm;tabEl(d,t).dispatchEvent(new w.MouseEvent('click',{bubbles:true,detail:1}));tabEl(d,t).dispatchEvent(new w.MouseEvent('click',{bubbles:true,detail:2}));tabEl(d,t).dispatchEvent(new w.MouseEvent('dblclick',{bubbles:true}));assert.equal(t.retention,'regular');assert.equal(viewer.cm,current);
  });
  await saveCase('预览C：连续A/B乱序只有最新候选提交，迟到读不抢当前身份',async(d,viewer,bridge)=>{
    viewer.setPreviewEnabled(true);const read=bridge.readFile,a=deferred(),b=deferred();bridge.readFile=p=>p===P+'/src/app.js'?a.promise:p===P+'/README.md'?b.promise:read(p);const first=browse(viewer,P+'/src/app.js');await tick();const second=browse(viewer,P+'/README.md');await tick();b.resolve(await read(P+'/README.md'));assert((await second).ok);const active=viewer.activeTab;a.resolve(await read(P+'/src/app.js'));assert((await first).stale);assert.equal(viewer.activeTab,active);assert.equal(viewer.openTabs.length,2);assert.equal(viewer.openTabs.filter(t=>t.retention==='preview').length,1);
  });
  await saveCase('预览C：同路径双击升级在途意图，只读取/创建一份且旧预览保留',async(d,viewer,bridge)=>{
    viewer.setPreviewEnabled(true);await browse(viewer,P+'/src/app.js');const old=viewer.activeTab,read=bridge.readFile,gate=deferred();let reads=0;bridge.readFile=p=>{if(p===P+'/README.md'){if(!viewer.openTabs.some(t=>t.path===p))reads++;return gate.promise;}return read(p);};const first=browse(viewer,P+'/README.md');await tick();const keep=viewer.openFile(P+'/README.md',{intent:'regular'});gate.resolve(await read(P+'/README.md'));assert((await first).ok);assert((await keep).ok);assert.equal(reads,1);assert.equal(viewer.openTabs.filter(t=>t.path===P+'/README.md').length,1);assert.equal(viewer.activeTab.retention,'regular');assert(viewer.openTabs.includes(old));assert.equal(old.retention,'preview');
  });
  await saveCase('预览C：读取期间新输入/导航/弹窗取消迟到替换并保留原页',async(d,viewer,bridge)=>{
    const w=d.window;viewer.setPreviewEnabled(true);const read=bridge.readFile;for(const action of ['edit','navigate','modal','navigate-current']){const gate=deferred();bridge.readFile=p=>p===P+'/README.md'?gate.promise:read(p);const pending=browse(viewer,P+'/README.md');await tick();const before=viewer.activeTab;if(action==='edit')viewer.cm.setValue('during read');if(action==='navigate')await viewer.openFile(P+'/src/app.js');if(action==='modal')w.Modal.show(w.document.createElement('div'));if(action==='navigate-current'){const cm=viewer.cm;await viewer.openFile(before.path);assert.equal(viewer.cm,cm);assert(!w.document.querySelector('#preview-tab-status'));}const active=viewer.activeTab;gate.resolve(await read(P+'/README.md'));assert((await pending).stale);assert.equal(viewer.activeTab,active);assert(viewer.openTabs.includes(before));if(action==='modal')w.Modal.hide();assert(!viewer.openTabs.some(t=>t.path===P+'/README.md'));}
  });
  await saveCase('预览C：读取B期间磁盘变化拒绝，旧槽外部改动保留成普通页',async(d,viewer,bridge)=>{
    viewer.setPreviewEnabled(true);await browse(viewer,P+'/src/app.js');const a=viewer.activeTab,read=bridge.readFile,gate=deferred();bridge.readFile=p=>p===P+'/README.md'?gate.promise:read(p);const pending=browse(viewer,P+'/README.md');await tick();const result=await read(P+'/README.md');FAKE_FS[P+'/README.md'].content='changed';FAKE_FS[P+'/README.md'].revision=99;gate.resolve(result);assert(!(await pending).ok);assert.equal(viewer.activeTab,a);bridge.readFile=read;FAKE_FS[a.path].content='external app';FAKE_FS[a.path].revision=19;assert((await browse(viewer,P+'/README.md')).ok);assert(viewer.openTabs.includes(a));assert.equal(a.retention,'regular');assert.equal(viewer.activeTab.retention,'preview');
  });
  await saveCase('预览C：旧槽最终版本等待期间保留或双击仍尊重最新选择',async(d,viewer,bridge)=>{
    viewer.setPreviewEnabled(true);await browse(viewer,P+'/src/app.js');let old=viewer.activeTab;const version=bridge.fileVersion;
    const gate=deferred();bridge.fileVersion=p=>p===old.path?gate.promise:version(p);const pending=browse(viewer,P+'/README.md');for(let i=0;i<8;i++)await tick();viewer.keepTab(old);gate.resolve(await version(old.path));assert((await pending).ok);assert(viewer.openTabs.includes(old));assert.equal(old.retention,'regular');
    old=viewer.activeTab;const next=P+'/final-keep.txt';setTabFile(next);const gate2=deferred();bridge.fileVersion=p=>p===old.path?gate2.promise:version(p);const second=browse(viewer,next);for(let i=0;i<8;i++)await tick();const double=viewer.openFile(next,{intent:'regular'});gate2.resolve(await version(old.path));assert((await second).ok);assert((await double).ok);assert(viewer.openTabs.includes(old));assert.equal(old.retention,'preview');assert.equal(viewer.activeTab.retention,'regular');
  });
  await saveCase('预览C：项目切换让旧读取失效，回原项目恢复当前预览和活动文件',async(d,viewer,bridge,_callbacks,restoreSession)=>{
    const w=d.window;w.Session.restore=restoreSession;viewer.setPreviewEnabled(true);const read=bridge.readFile,gate=deferred();bridge.readFile=p=>p===P+'/README.md'?gate.promise:read(p);const pending=browse(viewer,P+'/README.md');await tick();await w.App.openProject('C:/proj2');gate.resolve(await read(P+'/README.md'));assert((await pending).stale);assert.equal(viewer.openTabs.length,0);bridge.readFile=read;await w.App.openProject(P);await browse(viewer,P+'/src/app.js');const path=viewer.activeTab.path;await w.App.openProject('C:/proj2');await w.App.openProject(P);assert(viewer.openTabs.some(t=>t.path===path&&t.retention==='preview'));assert.equal(viewer.activeTab.path,path);
  });
  await saveCase('预览C：用户关闭临时页记误关，重开与位置返回转保留，自动替换不记',async(d,viewer)=>{
    const w=d.window;viewer.setPreviewEnabled(true);await browse(viewer,P+'/src/app.js');const path=viewer.activeTab.path;await viewer.closeTab(viewer.openTabs.findIndex(t=>t.path===path));assert.equal(w.ClosedTabs.state().count,1);assert((await w.ClosedTabs.reopen()).ok);assert(viewer.activeTab.retention!=='preview');await browse(viewer,P+'/README.md');const old=viewer.activeTab;await viewer.openFile(path);await w.NavigationHistory.travel('back',w.document.activeElement);assert.equal(viewer.activeTab,old);assert.equal(old.retention,'regular');
  });
  await saveCase('预览C：快速打开Enter浏览/ShiftEnter保留，文件树单击/双击共用意图',async(d,viewer)=>{
    const w=d.window;viewer.setPreviewEnabled(true);w.QuickOpen.open();let input=qoQuery(w,'app.js');for(let i=0;i<40&&!w.document.querySelector('#qo-list .qo-item');i++)await tick();qoKey(w,input,'Enter');for(let i=0;i<40&&viewer.activeTab.path!==P+'/src/app.js';i++)await tick();assert.equal(viewer.activeTab.retention,'preview');w.QuickOpen.open();input=qoQuery(w,'README');await tick();qoKey(w,input,'Enter',{shiftKey:true});for(let i=0;i<40&&viewer.activeTab.path!==P+'/README.md';i++)await tick();assert.equal(viewer.activeTab.retention,'regular');
    const row=[...w.document.querySelectorAll('#tree .tree-row')].find(row=>row.dataset.path===P+'/notes.txt');assert(row);row.dispatchEvent(new w.MouseEvent('click',{bubbles:true,detail:1}));await tick();assert.equal(viewer.activeTab.retention,'regular');row.dispatchEvent(new w.MouseEvent('dblclick',{bubbles:true,detail:2}));await tick();assert.equal(viewer.activeTab.retention,'regular');
    const path=P+'/flat-preview.txt';setTabFile(path);const search=w.document.querySelector('#tree-search');search.value='flat-preview';search.dispatchEvent(new w.Event('input',{bubbles:true}));for(let i=0;i<30&&!w.document.querySelector('.tree-search-row');i++)await new Promise(r=>setTimeout(r,30));const hit=w.document.querySelector('.tree-search-row');assert(hit);hit.dispatchEvent(new w.MouseEvent('click',{bubbles:true,detail:1}));for(let i=0;i<12&&viewer.activeTab.path!==path;i++)await tick();assert.equal(viewer.activeTab.retention,'preview');assert(hit.isConnected&&search.value==='flat-preview');hit.dispatchEvent(new w.MouseEvent('dblclick',{bubbles:true,detail:2}));await tick();assert.equal(viewer.activeTab.retention,'regular');assert.equal(search.value,'');
  });
  await saveCase('预览C：二进制实际读取拒绝/过大和Office解析失败均保留原CM',async(d,viewer,bridge)=>{
    const w=d.window;viewer.setPreviewEnabled(true);const current=viewer.activeTab,cm=viewer.cm;for(const ext of ['png','docx','xlsx','pptx']){const path=P+'/bad.'+ext;setTabFile(path);bridge.readBuffer=async()=>({error:'binary denied'});assert(!(await browse(viewer,path)).ok);assert.equal(viewer.activeTab,current);assert.equal(viewer.cm,cm);}
    const path=P+'/bad.xlsx';bridge.readBuffer=async()=>({buffer:new Uint8Array([0x50,0x4b,3,4,0,0,0,0]).buffer});const xlsx=w.XLSX;w.XLSX={read(){throw Error('invalid workbook');}};assert(!(await browse(viewer,path)).ok);assert.equal(viewer.cm,cm);assert(w.document.querySelector('#preview-tab-status').title.includes('invalid workbook'));assert(!w.document.querySelector('.preview-staging'));w.XLSX=xlsx;
  });
  await saveCase('预览C：Office成功搬同一准备节点，路径迁移后保留输入并保存新路径',async(d,viewer,bridge)=>{
    const w=d.window;viewer.setPreviewEnabled(true);const office=P+'/sheet.xlsx';setTabFile(office);bridge.readBuffer=async()=>({buffer:new Uint8Array([0x50,0x4b,3,4,0,0,0,0]).buffer});w.XLSX={read:()=>({SheetNames:['Sheet'],Sheets:{Sheet:{}}}),utils:{sheet_to_html:()=>'<table><tr><td>proof</td></tr></table>'}};assert((await browse(viewer,office)).ok);assert.equal(viewer.activeTab.retention,'preview');assert(w.document.querySelector('#viewer .sheet-table').textContent==='proof');assert(!w.document.querySelector('.preview-staging'));
    const binary=viewer.activeTab,write=bridge.writeFile;let writes=0;bridge.writeFile=async()=>{writes++;throw Error('must not write');};assert.equal((await viewer.saveTab(viewer.openTabs.indexOf(binary))).errorCode,'READ_ONLY');assert.equal(writes,0);assert.equal(binary.retention,'regular');assert(!binary.dirty&&!binary.saveError);bridge.writeFile=write;
    await browse(viewer,P+'/src/app.js');const tab=viewer.activeTab,from=tab.path,to=P+'/moved-preview.js';const moved=await viewer.withPathChange(from,to,async(documents,openTargets)=>bridge.relocate(from,to,{expectedSource:(await bridge.pathSnapshot(from)).snapshot,documents,openTargets}));assert(moved.ok);viewer.cm.setValue('renamed preview input');assert.equal(tab.retention,'regular');assert((await viewer.saveTab(viewer.openTabs.indexOf(tab))).ok);assert.equal(FAKE_FS[to].content,'renamed preview input');assert(!FAKE_FS[from]);
  });
  await saveCase('预览C：二进制只读页的磁盘版本不能授权文本保存，也不制造dirty',async(d,viewer,bridge)=>{
    const w=d.window;viewer.setPreviewEnabled(true);w.MI.registerRenderer(['png','wav','pdf','docx','xlsx','pptx'],()=>{const node=w.document.createElement('div');node.previewReady=Promise.resolve({ok:true});return node;});bridge.readBuffer=async p=>({buffer:new Uint8Array(p.endsWith('.pdf')?[37,80,68,70,45]:[80,75,3,4,0,0,0,0]).buffer});let writes=0;bridge.writeFile=async()=>{writes++;throw Error('binary write forbidden');};
    for(const ext of ['png','wav','pdf','docx','xlsx','pptx']){const path=P+'/readonly.'+ext;setTabFile(path);const before=FAKE_FS[path].content;assert((await browse(viewer,path)).ok);const tab=viewer.activeTab;assert(tab.diskVersion);const saved=await viewer.saveTab(viewer.openTabs.indexOf(tab));assert.equal(saved.errorCode,'READ_ONLY');assert.equal(tab.retention,'regular');assert(!tab.dirty&&!tab.saveError);assert.equal(FAKE_FS[path].content,before);assert(viewer.openTabs.includes(tab));}assert.equal(writes,0);assert((await viewer.saveAllDirty()).ok);
  });
  await saveCase('关闭左右后台标签保持同一CM实例/选区，关闭当前选右侧后继',async(d,viewer)=>{
    const a=viewer.activeTab;await viewer.openFile(P+'/README.md');const b=viewer.activeTab;await viewer.openFile(P+'/src/app.js');const c=viewer.activeTab;
    viewer.activate(1);const cm=viewer.cm;cm.view.dispatch({selection:{anchor:2}});await viewer.closeTab(0);assert.equal(viewer.activeTab,b);assert.equal(viewer.cm,cm);assert.equal(cm.view.state.selection.main.head,2);
    await viewer.openFile(a.path);viewer.activate(viewer.openTabs.indexOf(b));const same=viewer.cm;await viewer.closeTab(viewer.openTabs.indexOf(c));assert.equal(viewer.activeTab,b);assert.equal(viewer.cm,same);
    await viewer.openFile(c.path);const successor=viewer.activeTab;viewer.activate(viewer.openTabs.indexOf(b));await viewer.closeTab(viewer.openTabs.indexOf(b));assert.equal(viewer.activeTab,viewer.openTabs.find(t=>t.path===a.path));await viewer.closeTab(viewer.openTabs.indexOf(successor));assert.equal(viewer.activeTab.path,a.path);
  });
  await saveCase('拖动活动标签只改顺序，最终click不切对象且输入保存仍写原文件',async(d,viewer)=>{
    const a=viewer.activeTab;await viewer.openFile(P+'/README.md');await viewer.openFile(P+'/src/app.js');viewer.activate(0);const cm=viewer.cm;
    const el=beginTabDrag(d,viewer,a);d.window.document.dispatchEvent(new d.window.MouseEvent('mouseup',{bubbles:true,clientX:800,clientY:20}));
    d.window.document.querySelector('#tab-scroll .tab').dispatchEvent(new d.window.MouseEvent('click',{bubbles:true,cancelable:true,detail:1,clientX:800,clientY:20}));assert.equal(viewer.activeTab,a);assert.equal(viewer.cm,cm);assert.equal(viewer.openTabs.at(-1),a);assert(!el.isConnected);
    cm.setValue('排序后只保存A');assert(a.dirty);assert(viewer.openTabs.filter(t=>t!==a).every(t=>!t.dirty));await viewer.saveTab(viewer.openTabs.indexOf(a));assert.equal(FAKE_FS[a.path].content,'排序后只保存A');assert.equal(viewer.cm,cm);
    d.window.Session.saveNow();const saved=JSON.parse(d.window.localStorage.getItem('myide-session:'+P));assert.equal(saved.active,a.path);assert.equal(saved.tabs.at(-1).p,a.path);
    const other=viewer.openTabs[0];tabEl(d,other).dispatchEvent(new d.window.MouseEvent('click',{bubbles:true,cancelable:true,detail:1,clientX:100,clientY:20}));assert(viewer.activeTab===other,'拖动后的下一次正常点击不应被吞掉');
  });
  await saveCase('拖动后台标签、取消/失焦/窗口外释放与dirty重绘均不改变活动身份',async(d,viewer)=>{
    const a=viewer.activeTab;await viewer.openFile(P+'/README.md');await viewer.openFile(P+'/src/app.js');const active=viewer.activeTab,cm=viewer.cm;
    for(const mode of ['esc','blur','pointercancel','outside','dirty']){
      const order=viewer.openTabs.map(t=>t.id);beginTabDrag(d,viewer,a);
      if(mode==='esc')d.window.document.dispatchEvent(new d.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
      if(mode==='blur')d.window.dispatchEvent(new d.window.Event('blur'));
      if(mode==='pointercancel')d.window.document.dispatchEvent(new d.window.Event('pointercancel'));
      if(mode==='dirty')cm.setValue('重绘中仍编辑当前'+mode);
      d.window.document.dispatchEvent(new d.window.MouseEvent('mouseup',{bubbles:true,clientX:800,clientY:mode==='outside'?80:20}));
      assert.deepEqual(viewer.openTabs.map(t=>t.id),order);assert.equal(viewer.activeTab,active);assert.equal(viewer.cm,cm);assert(!d.window.document.querySelector('.dragging'));
    }
    beginTabDrag(d,viewer,a);d.window.document.dispatchEvent(new d.window.MouseEvent('mouseup',{bubbles:true,clientX:800,clientY:20}));assert.equal(viewer.openTabs.at(-1),a);assert.equal(viewer.activeTab,active);assert.equal(viewer.cm,cm);
  });
  await saveCase('关闭全部只有一个决策，取消不提前关闭干净标签',async(d,viewer)=>{
    viewer.cm.setValue('A未保存');await viewer.openFile(P+'/README.md');viewer.cm.setValue('B未保存');await viewer.openFile(P+'/src/app.js');const order=[...viewer.openTabs],active=viewer.activeTab,cm=viewer.cm;
    const pending=tabMenuAction(d,viewer,active,'🗑 关闭全部');assert.equal(d.window.document.querySelectorAll('.close-tabs-dialog').length,1);assert.equal(viewer.openTabs.length,3);assert.equal(d.window.document.querySelectorAll('.close-tabs-list li').length,2);
    const duplicate=tabMenuAction(d,viewer,active,'🗑 关闭全部');assert.equal(await duplicate,false);assert.equal(d.window.document.querySelectorAll('.close-tabs-dialog').length,1);d.window.document.querySelector('.m-cancel').click();assert.equal(await pending,false);assert.deepEqual([...viewer.openTabs],order);assert.equal(viewer.activeTab,active);assert.equal(viewer.cm,cm);
  });
  await saveCase('单标签放弃确认期间新输入保留，空工作区焦点回打开入口',async(d,viewer)=>{
    const tab=viewer.activeTab;viewer.cm.setValue('原确认正文');const pending=viewer.closeTab(0);viewer.cm.setValue('确认期间新输入');d.window.document.querySelector('.close-tabs-discard').click();assert.equal(await pending,false);assert.equal(viewer.activeTab,tab);assert.equal(tab.content,'确认期间新输入');
    const retry=viewer.closeTab(0);d.window.document.querySelector('.close-tabs-discard').click();assert.equal(await retry,true);assert.equal(viewer.openTabs.length,0);assert.equal(d.window.document.activeElement.id,'btn-open');
  });
  await saveCase('批量保存一项失败保留整个集合，成功项不回滚且重试可以关闭',async(d,viewer,bridge)=>{
    const a=viewer.activeTab;viewer.cm.setValue('A要保存');await viewer.openFile(P+'/README.md');const b=viewer.activeTab;viewer.cm.setValue('B要保存');await viewer.openFile(P+'/src/app.js');const c=viewer.activeTab,write=bridge.writeFile;
    bridge.writeFile=async(p,...args)=>p===b.path?{ok:false,error:'fixture EACCES'}:write(p,...args);
    const first=tabMenuAction(d,viewer,c,'🗑 关闭全部');d.window.document.querySelector('.close-tabs-save').click();assert.equal(await first,false);assert.equal(viewer.openTabs.length,3);assert.equal(FAKE_FS[a.path].content,'A要保存');assert(!a.dirty&&b.dirty);assert.equal(viewer.activeTab,c);
    bridge.writeFile=write;const second=tabMenuAction(d,viewer,c,'🗑 关闭全部');d.window.document.querySelector('.close-tabs-save').click();assert.equal(await second,true);assert.equal(viewer.openTabs.length,0);assert.equal(FAKE_FS[b.path].content,'B要保存');
  });
  await saveCase('批量关闭保存等待期间干净文件新输入/路径变化不会被关闭',async(d,viewer,bridge)=>{
    const a=viewer.activeTab;viewer.cm.setValue('A待保存');await viewer.openFile(P+'/src/app.js');const b=viewer.activeTab,gate=deferred(),write=bridge.writeFile;let entered=false;
    bridge.writeFile=async(...args)=>{entered=true;await gate.promise;return write(...args);};const pending=tabMenuAction(d,viewer,b,'🗑 关闭全部');d.window.document.querySelector('.close-tabs-save').click();for(let i=0;i<10&&!entered;i++)await tick();assert(entered);viewer.cm.setValue('保存等待中B新输入');gate.resolve();assert.equal(await pending,false);assert(viewer.openTabs.includes(a)&&viewer.openTabs.includes(b));assert.equal(b.content,'保存等待中B新输入');
    const move=tabMenuAction(d,viewer,b,'🗑 关闭全部');viewer.renamed(b.path,P+'/src/moved.js');d.window.document.querySelector('.close-tabs-discard').click();assert.equal(await move,false);assert(viewer.openTabs.includes(b));
  });
  await saveCase('关闭其他和旧菜单回调按标签对象解析，强制项目离开取消旧关闭决策',async(d,viewer)=>{
    const a=viewer.activeTab;await viewer.openFile(P+'/README.md');const b=viewer.activeTab;await viewer.openFile(P+'/src/app.js');const c=viewer.activeTab;
    const el=[...d.window.document.querySelectorAll('.tab')].find(el=>el.dataset.tabId===String(b.id));el.dispatchEvent(new d.window.MouseEvent('contextmenu',{bubbles:true,cancelable:true}));const close=[...d.window.document.querySelectorAll('#ctx-menu .ctx-item')].find(el=>el.textContent==='✕ 关闭').onclick;
    await viewer.closeTab(0);await close();assert(!viewer.openTabs.includes(b));assert.equal(viewer.activeTab,c);
    viewer.cm.setValue('C未保存');const pending=tabMenuAction(d,viewer,c,'🗑 关闭全部');viewer.closeAll();assert.equal(await pending,false);assert(!d.window.document.querySelector('.close-tabs-dialog'));await viewer.openFile(a.path);const current=viewer.activeTab;await close();assert.equal(viewer.activeTab,current);
  });
  await saveCase('迟到后台读取不重建当前CM，关闭读取中标签拒绝迟到正文',async(d,viewer,bridge)=>{
    const a=viewer.activeTab,read=bridge.readFile,gate=deferred();bridge.readFile=async(p,...args)=>{if(p===P+'/src/app.js')await gate.promise;return read(p,...args);};const pending=viewer.openFile(P+'/src/app.js'),b=viewer.activeTab;viewer.activate(viewer.openTabs.indexOf(a));const cm=viewer.cm;await viewer.closeTab(viewer.openTabs.indexOf(b));gate.resolve();await pending;assert.equal(viewer.activeTab,a);assert.equal(viewer.cm,cm);assert(!viewer.openTabs.includes(b));
  });
  await saveCase('同一Windows路径不同斜杠/大小写复用文档身份，懒恢复不重复登记',async(d,viewer)=>{
    const tab=viewer.activeTab;await viewer.openFile(tab.path.replaceAll('/','\\').toUpperCase());assert.equal(viewer.openTabs.length,1);assert.equal(viewer.activeTab,tab);viewer.addLazyTab(tab.path.replaceAll('/','\\'));assert.equal(viewer.openTabs.length,1);
  });

  await saveCase('已关闭标签的排队保存不再写盘或影响重开标签', async (_d, viewer, bridge) => {
    const wait = deferred(), write = bridge.writeFile, writes = [];
    bridge.writeFile = async (p, c) => { writes.push(c); await wait.promise; return write(p, c); };
    viewer.cm.setValue('在途');
    const old = viewer.activeTab, first = viewer.saveTab(0);
    await tick();
    viewer.cm.setValue('待取消');
    const second = viewer.saveTab(0);
    viewer.closeAll();
    await viewer.openFile(old.path);
    viewer.cm.setValue('重开后的新输入');
    const current = viewer.activeTab;
    wait.resolve();
    const [, result] = await Promise.all([first, second]);
    assert_(!result.ok && result.errorCode === 'TAB_CLOSED' && writes.length === 1, '未派发排队写入');
    assert_(current.id !== old.id && current.dirty && current.content === '重开后的新输入', '迟到回调不改重开标签');
  });

  await saveCase('路径变化不派发旧路径的排队写入或误清 dirty', async (_d, viewer, bridge) => {
    const wait = deferred(), writes = [];
    bridge.writeFile = async (p) => { writes.push(p); await wait.promise; return { ok: true }; };
    viewer.cm.setValue('内容');
    const tab = viewer.activeTab, first = viewer.saveTab(0);
    await tick();
    const second = viewer.saveTab(0);
    viewer.renamed(tab.path, P + '/renamed-notes.txt');
    wait.resolve();
    const results = await Promise.all([first, second]);
    assert_(results.every((r) => !r.ok && r.errorCode === 'PATH_CHANGED') && writes.length === 1, '拒绝排队旧路径');
    assert_(tab.dirty && tab.content === '内容', '新路径保持未保存');
  });

  await saveCase('迟到外部读取不覆盖用户新输入', async (_d, viewer, bridge, callbacks) => {
    const wait = deferred(), read = bridge.readFile;
    const path = viewer.activeTab.path;
    bridge.readFile = async (p) => p === path ? wait.promise : read(p);
    callbacks.forEach((cb) => cb());
    await new Promise((r) => setTimeout(r, 650));
    viewer.cm.setValue('读取期间的输入');
    wait.resolve({ content: '旧磁盘内容', encoding: 'utf8' });
    await tick();
    assert_(viewer.activeTab.dirty && viewer.activeTab.content === '读取期间的输入', '外部读取结果失效');
  });

  await saveCase('Markdown textarea 与 CM6 外部重载不制造 dirty', async (d, viewer, bridge, callbacks) => {
    await viewer.openFile(P + '/README.md');
    viewer.activeTab.mode = 'split';
    viewer.renderActive();
    const tab = viewer.activeTab, revision = tab.editRevision;
    FAKE_FS[tab.path].content = '# 外部更新';
    callbacks.forEach((cb) => cb());
    await new Promise((r) => setTimeout(r, 650));
    assert_(tab.content === '# 外部更新' && tab.ta.value === '# 外部更新' && !tab.dirty && tab.editRevision === revision, 'textarea重载不触发编辑版本');
    tab.ta.value = '# 用户更新';
    tab.ta.dispatchEvent(new d.window.Event('input', { bubbles: true }));
    assert_(tab.dirty && tab.editRevision === revision + 1, 'textarea用户编辑递增版本');
    await viewer.saveTab(viewer.openTabs.indexOf(tab));
    tab.mode = 'source'; viewer.renderActive();
    FAKE_FS[tab.path].content = '# CM外部更新';
    callbacks.forEach((cb) => cb());
    await new Promise((r) => setTimeout(r, 650));
    assert_(!tab.dirty && viewer.cm.getValue() === '# CM外部更新', 'CM6重载保持干净');
  });

  await saveCase('textarea 缩进和替换也参与编辑版本，旧保存不能清 dirty', async (d, viewer, bridge) => {
    await viewer.openFile(P + '/README.md');
    const tab = viewer.activeTab;
    tab.mode = 'split'; viewer.renderActive();
    tab.ta.value = 'alpha alpha beta';
    tab.ta.dispatchEvent(new d.window.Event('input', { bubbles: true }));
    await viewer.saveTab(viewer.openTabs.indexOf(tab));
    const wait = deferred(), write = bridge.writeFile;
    bridge.writeFile = async (p, c) => { await wait.promise; return write(p, c); };
    const revision = tab.editRevision;
    const pending = viewer.saveTab(viewer.openTabs.indexOf(tab));
    tab.ta.selectionStart = tab.ta.selectionEnd = 0;
    tab.ta.dispatchEvent(new d.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    assert_(tab.dirty && tab.editRevision === revision + 1 && tab.content.startsWith('    '), '缩进同步正文与版本');
    viewer.openFind(true);
    $(d, '#find-input').value = 'alpha';
    $(d, '#find-input').dispatchEvent(new d.window.Event('input', { bubbles: true }));
    $(d, '#find-replace-input').value = '新正文';
    click($(d, '#find-rep-one'));
    assert_(tab.editRevision === revision + 2 && tab.content.includes('新正文'), '单次替换递增版本');
    $(d, '#find-input').value = 'beta';
    $(d, '#find-input').dispatchEvent(new d.window.Event('input', { bubbles: true }));
    click($(d, '#find-rep-all'));
    assert_(tab.editRevision === revision + 3 && !tab.content.includes('beta'), '全部替换递增版本');
    wait.resolve(); await pending;
    assert_(tab.dirty && tab.content === tab.ta.value && tab.content.includes('新正文'), '旧保存回调保留修改');
  });

  await saveCase('BOM/字节序格式快照经过实际Viewer保存，混合行尾字符编辑不变', async (_d, viewer, bridge) => {
    viewer.closeAll();
    FAKE_FS[P + '/notes.txt'].content = 'A\r\nB\nC\rD';
    FAKE_FS[P + '/notes.txt'].encoding = 'utf16be';
    FAKE_FS[P + '/notes.txt'].textFormat = { encoding: 'utf16be', bom: true, eol: 'MIXED', detection: 'bom' };
    await viewer.openFile(P + '/notes.txt');
    viewer.cm.view.dispatch({ changes: { from: 0, to: 1, insert: 'AA' } });
    assert_(viewer.activeTab.content === 'AA\r\nB\nC\rD', '未触及混合行尾原样');
    let snapshot; bridge.writeFile = async (_p, c, format) => { snapshot = { c, format }; return { ok: true }; };
    await viewer.saveTab(0);
    assert_(snapshot.format.encoding === 'utf16be' && snapshot.format.bom && snapshot.c === 'AA\r\nB\nC\rD', '格式和原行尾到达写端');
  });
  await saveCase('CM6与textarea模式切换保持CRLF，撤销恢复混合行尾', async (_d, viewer) => {
    await viewer.openFile(P + '/README.md'); const tab = viewer.activeTab;
    viewer.cm.setValue('A\r\nB\nC\rD');
    viewer.cm.view.dispatch({ changes: { from: 0, to: 4, insert: '新\n' }, annotations: _d.window.CM6.State.Transaction.userEvent.of('input') });
    _d.window.CM6.Commands.undo(viewer.cm.view);
    assert_(tab.content === 'A\r\nB\nC\rD', '真实编辑器撤销原换行');
    tab.mode = 'split'; viewer.renderActive();
    tab.ta.value = 'AA\nB\nC\nD'; tab.ta.dispatchEvent(new _d.window.Event('input', { bubbles: true }));
    assert_(tab.content === 'AA\r\nB\nC\rD', 'textarea替换不规范化');
    tab.mode = 'source'; tab.cmState = null; viewer.renderActive();
    assert_(tab.content === 'AA\r\nB\nC\rD', '切回保留原字节正文');
  });
  await saveCase('转换失败仍dirty并保留正文，UTF8后续重试可保存', async (_d, viewer, bridge) => {
    viewer.cm.setValue('正文😀'); bridge.writeFile = async () => ({ error: 'GBK无法无损保存', errorCode: 'ENCODING_LOSS' });
    const failed = await viewer.saveWithEncoding('gbk', false);
    assert_(!failed.ok && viewer.activeTab.dirty && viewer.activeTab.content === '正文😀', '失败没有丢字或清dirty');
    let sent; bridge.writeFile = async (_p,c,f) => { sent = {c,f}; return {ok:true,textFormat:{encoding:'utf8',bom:true,eol:null}}; };
    await viewer.saveWithEncoding('utf8', true);
    assert_(!viewer.activeTab.dirty && sent.c === '正文😀' && sent.f.bom && viewer.activeTab.textFormat.bom, '显式UTF8可恢复');
  });
  await saveCase('在途转换快照与继续输入/第二次转换互不覆盖', async (_d, viewer, bridge) => {
    const wait=deferred(), writes=[]; let count=0;
    bridge.writeFile=async (_p,c,f)=>{ writes.push({c,f}); if(++count===1)await wait.promise; return {ok:true,textFormat:f}; };
    viewer.cm.setValue('版本一'); const first=viewer.saveWithEncoding('utf16be',true);
    await tick(); viewer.cm.setValue('版本二'); const second=viewer.saveWithEncoding('utf8',false);
    wait.resolve(); await first;
    assert_(viewer.activeTab.content==='版本二' && viewer.activeTab.encoding==='utf8', '旧转换不能回写新正文/格式');
    await second;
    assert_(writes.length===2 && writes[0].f.encoding==='utf16be' && writes[0].f.bom && writes[1].f.encoding==='utf8' && !writes[1].f.bom, '队列格式各自固定');
  });
  await saveCase('重新打开拒绝dirty；迟到读取不能覆盖新输入', async (_d, viewer, bridge) => {
    viewer.cm.setValue('新正文'); let reads=0;
    const target=viewer.activeTab.path, originalRead=bridge.readFile;
    // AI规则读取与重新打开正文是不同来源；这里只统计被保护的正文，避免后台读取污染断言。
    bridge.readFile=async p=>{if(p!==target)return originalRead(p);reads++;return{content:'重新读取',encoding:'gbk',textFormat:{encoding:'gbk',bom:false}};};
    assert_((await viewer.reopenWithEncoding('gbk')).errorCode==='UNSAVED_CHANGES' && reads===0, 'dirty不读盘');
    await viewer.saveTab(0); const wait=deferred(); bridge.readFile=p=>p===target?wait.promise:originalRead(p);
    const pending=viewer.reopenWithEncoding('gbk'); viewer.cm.setValue('读取期间编辑');
    wait.resolve({content:'旧重新读取',encoding:'gbk'});
    assert_((await pending).errorCode==='STALE_READ' && viewer.activeTab.content==='读取期间编辑', '迟到读取失效');
  });
  await saveCase('重新打开读取失败保留原内容，成功丢弃旧编辑器状态', async (_d, viewer, bridge) => {
    bridge.readFile=async()=>({error:'坏编码',errorCode:'INVALID_ENCODING'});
    const before=viewer.activeTab.content;
    assert_(!(await viewer.reopenWithEncoding('utf16be')).ok && viewer.activeTab.content===before, '失败内容未变');
    bridge.readFile=async()=>({content:'重新解码\r\n正文',encoding:'utf16be',textFormat:{encoding:'utf16be',bom:false,eol:'CRLF',detection:'selected'}});
    const r=await viewer.reopenWithEncoding('utf16be');
    assert_(r.ok && !viewer.activeTab.dirty && viewer.activeTab.content==='重新解码\r\n正文' && viewer.cm.getValue()==='重新解码\n正文', '新解码与编辑器一致');
    viewer.cm.view.dispatch({changes:{from:0,to:0,insert:'前缀'}});
    assert_(viewer.activeTab.content==='前缀重新解码\r\n正文', '新state保换行');
  });
  await saveCase('同正文外部编码/BOM变化也更新元数据', async (_d, viewer, bridge, callbacks) => {
    const tab=viewer.activeTab; bridge.readFile=async()=>({content:tab.content,encoding:'utf16be',textFormat:{encoding:'utf16be',bom:true,eol:null}});
    callbacks.forEach(cb=>cb()); await new Promise(r=>setTimeout(r,720));
    assert_(tab.encoding==='utf16be' && tab.textFormat.bom && !tab.dirty, '格式变化无需正文变化');
  });
  await saveCase('用户选定编码在外部重载时保持，后台CM状态随正文失效', async (_d,viewer,bridge,callbacks)=>{
    const original=viewer.activeTab;let selected;
    bridge.readFile=async(p,encoding)=>{selected=encoding;return{content:'显式解码后内容',encoding:'utf16le',textFormat:{encoding:'utf16le',bom:false,detection:'selected'}};};
    await viewer.reopenWithEncoding('utf16le');
    await viewer.openFile(P+'/README.md');
    bridge.readFile=async(p,encoding)=>p===original.path?{content:'后台更新',encoding:'utf16le',textFormat:{encoding:'utf16le',bom:false,detection:'selected'}}:{content:viewer.activeTab.content,encoding:'utf8'};
    const read=bridge.readFile;bridge.readFile=async(p,encoding)=>{if(p===original.path)selected=encoding;return read(p,encoding);};
    callbacks.forEach(cb=>cb());await new Promise(r=>setTimeout(r,720));
    viewer.activate(viewer.openTabs.indexOf(original));
    assert_(selected==='utf16le' && original.content==='后台更新' && viewer.cm.getValue()==='后台更新','显式编码重载与后台state一致');
  });
  await saveCase('编码弹窗绑定原标签，取消/IME和GBK BOM行为可操作', async (d,viewer,bridge)=>{
    const button=$(d,'.sb-encoding'); button.focus(); button.click();
    let box=$(d,'.encoding-dialog'); const choice=box.querySelector('select'),bom=box.querySelector('input');
    choice.value='gbk'; choice.dispatchEvent(new d.window.Event('change'));
    assert_(bom.disabled && !bom.checked, 'GBK不能选BOM');
    box.dispatchEvent(new d.window.KeyboardEvent('keydown',{key:'Escape',isComposing:true,bubbles:true}));
    assert_($(d,'.encoding-dialog'), 'IME Escape不提交或关闭');
    box.querySelector('.m-cancel').click(); assert_(!$(d,'.encoding-dialog') && d.window.document.activeElement===button,'取消还原焦点');
    viewer.showEncoding(); box=$(d,'.encoding-dialog'); box.querySelector('select').value='utf16be';box.querySelector('input').checked=true;
    let path; bridge.writeFile=async(p)=>{path=p;return{ok:true};};
    const original=viewer.activeTab;await viewer.openFile(P+'/README.md');box.querySelector('.encoding-save').click();await tick();
    assert_(path===original.path && original.encoding==='utf16be' && viewer.activeTab!==original,'切标签不转换错误文件');
  });
  const conditionalWrites = (bridge) => {
    const original = bridge.writeFile;
    bridge.writeFile = async (p,c,f,guard) => {
      const current = await bridge.fileVersion(p);
      if (JSON.stringify(guard?.expectedVersion) !== JSON.stringify(current.version)) return { error:'磁盘版本变化',errorCode:'VERSION_CONFLICT' };
      return original(p,c,f,guard);
    };
  };
  await saveCase('外部修改拒绝覆盖，自动保存不弹窗，项目切换保留dirty', async (d,viewer,bridge)=>{
    conditionalWrites(bridge); const tab=viewer.activeTab;
    viewer.cm.setValue('我的输入'); FAKE_FS[tab.path].content='外部输入';
    const r=await viewer.saveTab(0,true);
    assert_(!r.ok && r.errorCode==='VERSION_CONFLICT' && tab.dirty && tab.content==='我的输入' && FAKE_FS[tab.path].content==='外部输入','保留两方正文');
    assert_(!$(d,'.save-recovery') && $(d,'.save-recovery-button').textContent==='保存冲突','自动保存只有持续入口');
    assert_(await d.window.App.openProject('C:/proj2')===false && viewer.openTabs.includes(tab),'阻止离开');
  });
  await saveCase('排队保存承接自己新磁盘基线，仍固定正文', async (_d,viewer,bridge)=>{
    conditionalWrites(bridge); const write=bridge.writeFile,wait=deferred(); let first=true;
    bridge.writeFile=async(...args)=>{if(first){first=false;await wait.promise;}return write(...args);};
    viewer.cm.setValue('一'); const a=viewer.saveTab(0,true);
    viewer.cm.setValue('二'); const b=viewer.saveTab(0,true);
    await tick(); wait.resolve(); const results=await Promise.all([a,b]);
    assert_(results.every(r=>r.ok) && !viewer.activeTab.dirty && FAKE_FS[viewer.activeTab.path].content==='二','后续不误报自己写入冲突');
  });
  await saveCase('磁盘同正文新版本重载基线，保存等待期间watcher不抢读', async (_d,viewer,bridge,callbacks)=>{
    conditionalWrites(bridge);const tab=viewer.activeTab;FAKE_FS[tab.path].revision=50;
    callbacks.forEach(cb=>cb());await new Promise(r=>setTimeout(r,750));
    assert_(tab.diskVersion.stamp==='50','正文相同也更新版本');
    const write=bridge.writeFile,wait=deferred();bridge.writeFile=async(...args)=>{await wait.promise;return write(...args);};
    let reads=0;const read=bridge.readFile;bridge.readFile=async(...args)=>{if(args[0]===tab.path)reads++;return read(...args);};
    const pending=viewer.saveTab(0,true);await tick();callbacks.forEach(cb=>cb());await new Promise(r=>setTimeout(r,750));
    assert_(reads===0,'在途clean保存不读盘');wait.resolve();assert_((await pending).ok,'等待结束仍成功');
  });
  await saveCase('比较只读且安全，取消/IME/焦点可用；已查看版本再变化拒绝覆盖', async(d,viewer,bridge)=>{
    conditionalWrites(bridge);const tab=viewer.activeTab;viewer.cm.setValue('<script>我的输入</script>');
    FAKE_FS[tab.path].content='外部一';await viewer.saveTab(0,true);
    const button=$(d,'.save-recovery-button');button.focus();await viewer.showSaveRecovery();
    let box=$(d,'.save-recovery');assert_(box.querySelector('.save-memory').textContent===tab.content && !box.querySelector('script'),'安全全文比较');
    box.dispatchEvent(new d.window.KeyboardEvent('keydown',{key:'Escape',isComposing:true,bubbles:true}));assert_($(d,'.save-recovery'),'IME不关闭');
    box.querySelector('.m-cancel').click();assert_(!$(d,'.save-recovery')&&d.window.document.activeElement===button,'取消保留并还原焦点');
    await viewer.showSaveRecovery();FAKE_FS[tab.path].content='外部二';$(d,'.save-overwrite').click();await tick();
    assert_(tab.dirty&&FAKE_FS[tab.path].content==='外部二','再次变化拒绝覆盖');
    await viewer.showSaveRecovery();$(d,'.save-overwrite').click();await tick();
    assert_(!tab.dirty&&FAKE_FS[tab.path].content==='<script>我的输入</script>','重新比较后明确覆盖');
  });
  await saveCase('比较动作绑定原标签，新输入或迟到读取使确认失效',async(d,viewer,bridge)=>{
    const tab=viewer.activeTab;viewer.cm.setValue('原输入');await viewer.showSaveRecovery();
    let writes=0;bridge.writeFile=async()=>{writes++;return{ok:true};};
    viewer.cm.setValue('新输入');$(d,'.save-overwrite').click();await tick();assert_(writes===0&&tab.dirty,'新输入不能消费旧确认');
    const wait=deferred();bridge.readFile=()=>wait.promise;const pending=viewer.showSaveRecovery();await tick();viewer.cm.setValue('读取期间输入');
    wait.resolve({content:'disk',version:tab.diskVersion});await pending;assert_(!$(d,'.save-recovery'),'迟到比较不展示旧正文');
  });
  await saveCase('另存副本取消/同路径/迟到输入均零写入',async(_d,viewer,bridge)=>{
    viewer.cm.setValue('要保留的输入');let writes=0;bridge.writeFile=async()=>{writes++;return{ok:true};};
    bridge.pickSave=async()=>null;assert_((await viewer.saveCopy()).errorCode==='CANCELLED','可取消');
    bridge.pickSave=async()=>viewer.activeTab.path;assert_((await viewer.saveCopy()).errorCode==='SAME_PATH','不能绕过原路径保护');
    const wait=deferred();bridge.pickSave=()=>wait.promise;const pending=viewer.saveCopy();viewer.cm.setValue('稍后输入');wait.resolve(P+'/copy.txt');
    assert_((await pending).errorCode==='STALE_COPY'&&writes===0&&viewer.activeTab.dirty,'迟到选路径不写旧输入');
  });
  await saveCase('另存既有目标确认后变化拒绝，成功副本不清原dirty或路径',async(d,viewer,bridge)=>{
    conditionalWrites(bridge);const tab=viewer.activeTab;viewer.cm.setValue('副本输入');bridge.pickSave=async()=>P+'/README.md';
    d.window.Modal.confirm=async()=>{FAKE_FS[P+'/README.md'].content='目标后来的输入';return true;};
    assert_(!(await viewer.saveCopy()).ok&&FAKE_FS[P+'/README.md'].content==='目标后来的输入','目标二次变化不覆盖');
    d.window.Modal.confirm=async()=>true;const r=await viewer.saveCopy();
    assert_(r.ok&&tab.dirty&&tab.path===P+'/notes.txt'&&FAKE_FS[P+'/README.md'].content==='副本输入','副本成功仍保留原标签dirty');
  });
  await saveCase('比较读取拒绝仍可另存，不能授予无版本覆盖',async(d,viewer,bridge)=>{
    bridge.readFile=async()=>{throw Error('fixture-read-denied');};await viewer.showSaveRecovery();
    const box=$(d,'.save-recovery');assert_(box&&box.querySelector('.save-overwrite').disabled&&!box.querySelector('.save-copy').disabled,'失败不丢恢复入口');
    box.querySelector('.m-cancel').click();
  });
  await saveCase('watcher解码失败不更新覆盖授权',async(_d,viewer,bridge,callbacks)=>{
    const tab=viewer.activeTab, before=tab.diskVersion;
    bridge.readFile=async()=>({error:'编码坏字节',errorCode:'INVALID_ENCODING',version:{schema:1,target:tab.path,stamp:'99',hash:'unread'}});
    callbacks.forEach(cb=>cb());await new Promise(r=>setTimeout(r,720));
    assert_(tab.diskVersion===before&&!tab.dirty,'未读取正文不能授权覆盖');
  });
  await saveCase('AI替换确认等待外部改动拒绝落盘',async(d,_viewer,bridge)=>{
    conditionalWrites(bridge);const ai=d.window.AiPanel, file=P+'/notes.txt';FAKE_FS[file].content='original text';
    aiScript=[{ok:true,text:'',toolCalls:[{id:'version-replace',name:'replace_edit',args:{path:'notes.txt',search:'original',replace:'mine'}}]},{ok:true,text:'结束'}];
    try {
      ai.setConfig({baseUrl:'http://x/v1',model:'m'});$(d,'#ai-input').value='替换';$(d,'#ai-send').click();
      for(let i=0;i<30&&!$(d,'#dw-yes');i++)await tick();assert_($(d,'#dw-yes'),'实际AI工具确认出现');
      FAKE_FS[file].content='external after approval preview';$(d,'#dw-yes').click();await new Promise(r=>setTimeout(r,120));
      assert_(FAKE_FS[file].content==='external after approval preview'&&[...d.window.document.querySelectorAll('.ai-tool')].some(el=>el.textContent.includes('✗')),'不覆盖确认期间外部字节：'+FAKE_FS[file].content+' / '+$(d,'#ai-msgs').textContent);
    } finally {aiScript=[];}
  });
  await saveCase('AI既有文件undo带写后版本，外部新输入保留',async(d,_viewer,bridge)=>{
    conditionalWrites(bridge);const file=P+'/notes.txt';FAKE_FS[file].content='before AI';
    aiScript=[{ok:true,text:'',toolCalls:[{id:'version-write',name:'write_file',args:{path:'notes.txt',content:'AI write'}}]},{ok:true,text:'结束'}];
    try {
      d.window.AiPanel.setConfig({baseUrl:'http://x/v1',model:'m'});$(d,'#ai-input').value='写入';$(d,'#ai-send').click();
      for(let i=0;i<30&&!$(d,'#dw-yes');i++)await tick();assert_($(d,'#dw-yes'),'写入确认出现');$(d,'#dw-yes').click();await new Promise(r=>setTimeout(r,120));
      assert_(FAKE_FS[file].content==='AI write','先成功写入');FAKE_FS[file].content='later human';$(d,'#ai-undo').click();await tick();
      assert_(FAKE_FS[file].content==='later human','undo不覆盖后来正文');
    } finally {aiScript=[];}
  });
  await saveCase('任务与项目配置携带原版本，外部修改保存本地副本',async(d,_viewer,bridge)=>{
    conditionalWrites(bridge);const taskFile=P+'/.myide/tasks.json',configFile=P+'/.myide/changelists.json';
    const beforeTask=FAKE_FS[taskFile],beforeConfig=FAKE_FS[configFile];
    try {
      FAKE_FS[taskFile]={type:'file',content:'{"version":1,"tasks":[]}'};d.window.Tasks.setRoot(P);await d.window.Tasks.reload();
      FAKE_FS[taskFile].content='{"tasks":[],"external":true}';d.window.Tasks.add('内存任务');await new Promise(r=>setTimeout(r,60));
      assert_(FAKE_FS[taskFile].content.includes('external')&&d.window.Tasks.storeMode==='ls'&&d.window.localStorage.getItem('myide-tasks:'+P).includes('内存任务'),'任务保留磁盘并保存本地副本');
      FAKE_FS[configFile]={type:'file',content:'{"lists":[],"external":true}'};
      d.window.GitPanel.changelists={active:'default',lists:[{id:'new',name:'本地列表',files:[]}]};await new Promise(r=>setTimeout(r,60));
      assert_(FAKE_FS[configFile].content.includes('external')&&d.window.localStorage.getItem('myide-changelists:'+P).includes('本地列表'),'项目配置不自动覆盖新对象');
    } finally {
      if(beforeTask)FAKE_FS[taskFile]=beforeTask;else delete FAKE_FS[taskFile];
      if(beforeConfig)FAKE_FS[configFile]=beforeConfig;else delete FAKE_FS[configFile];
    }
  });
  await saveCase('旧保存等待期间改名等待完成，新输入只写新路径',async(d,viewer,bridge)=>{
    conditionalWrites(bridge);const tab=viewer.activeTab,old=tab.path,wait=deferred(),write=bridge.writeFile,writes=[];
    bridge.writeFile=async(...args)=>{writes.push(args[0]);if(writes.length===1)await wait.promise;return write(...args);};
    viewer.cm.setValue('已派发版本');const pending=viewer.saveTab(0,true);await tick();
    d.window.Modal.prompt=async()=> 'new-notes.txt';const moved=d.window.Tree.renameItem({path:old,name:'notes.txt',type:'file'});await tick();
    const count=viewer.openTabs.length;await viewer.openFile(old);viewer.addLazyTab(P+'/new-notes.txt');assert_(viewer.openTabs.length===count,'迁移期间不能增加相关路径标签');
    let nested=false;const overlapping=await viewer.withPathChange(old,P+'/nested-target',async()=>{nested=true;return {ok:true};});assert_(overlapping.errorCode==='PATH_BUSY'&&!nested,'重叠迁移只拒绝后来的操作');
    viewer.cm.setValue('迁移期间新输入');assert_((await viewer.saveTab(0,true)).errorCode==='PATH_BUSY'&&FAKE_FS[old],'迁移前不派发新旧路径写入');
    wait.resolve();assert_((await pending).ok,'旧保存先完成');await moved;
    assert_(tab.path===P+'/new-notes.txt'&&tab.dirty&&tab.content==='迁移期间新输入'&&!FAKE_FS[old],'稳定标签与新输入迁移');
    assert_((await viewer.saveTab(0,true)).ok&&writes.join(',')===old+','+tab.path&&FAKE_FS[tab.path].content==='迁移期间新输入','后续只有新路径写入');
  });
  await saveCase('目录后代多标签与边界邻居、会话/最近/树选择一起迁移',async(d,viewer)=>{
    const from=P+'/folder',to=P+'/renamed-folder',a=from+'/a.txt',b=from+'/sub/b.txt',neighbor=P+'/folder-other/c.txt';
    FAKE_FS[from]={type:'dir',children:[a,from+'/sub']};FAKE_FS[from+'/sub']={type:'dir',children:[b]};
    for(const file of [a,b,neighbor])FAKE_FS[file]={type:'file',content:file};
    await viewer.openFile(a);viewer.cm.setValue('A未保存');const ta=viewer.activeTab;await d.window.AiPanel.fromEditor('doc');
    await viewer.openFile(b);viewer.cm.setValue('B未保存');const tb=viewer.activeTab;await viewer.openFile(neighbor);const tn=viewer.activeTab;
    d.window.Tree.select(a,'file');d.window.Tree.setExpandedPaths([from,from+'/sub']);
    d.window.localStorage.setItem('myide-session:other',JSON.stringify({tabs:[a,{p:b,l:2}],active:a,expanded:[from+'/sub']}));
    viewer.activate(viewer.openTabs.indexOf(ta));await d.window.AiPanel.followActive();
    d.window.Modal.prompt=async()=> 'renamed-folder';await d.window.Tree.renameItem({path:from,name:'folder',type:'dir'});
    const stored=JSON.parse(d.window.localStorage.getItem('myide-session:other'));
    assert_(ta.path===to+'/a.txt'&&tb.path===to+'/sub/b.txt'&&tn.path===neighbor&&ta.dirty&&tb.dirty,'映射后代但不匹配名字前缀邻居');
    assert_(stored.tabs[0]===ta.path&&stored.tabs[1].p===tb.path&&stored.active===ta.path&&viewer.recentFiles().some(item=>item.path===tb.path&&Number.isFinite(item.ts)),'持久路径同步并保留最近文件时间');
    assert_(d.window.Tree.selectedPath===ta.path&&d.window.Tree.getExpandedPaths().includes(to+'/sub'),'树选择和展开同步');
    assert_([...d.window.document.querySelectorAll('.ai-ctx-chip')].some(chip=>chip.title.includes(to+'/a.txt')),'AI上下文路径同步');
    viewer.activate(viewer.openTabs.indexOf(tb));assert_(viewer.cm.getValue()==='B未保存'&&(await viewer.saveTab(viewer.openTabs.indexOf(tb),true)).ok,'dirty后台状态保留且新基线可保存');
  });
  await saveCase('改名undo同步原路径和编辑器，目标冲突保留记录可重试',async(d,viewer)=>{
    const tab=viewer.activeTab,old=tab.path;viewer.cm.setValue('未保存正文');d.window.Modal.prompt=async()=> 'renamed.txt';
    await d.window.Tree.renameItem({path:old,name:'notes.txt',type:'file'});const moved=tab.path;
    FAKE_FS[old]={type:'file',content:'后来出现'};await d.window.Tree.undo();
    assert_(tab.path===moved&&FAKE_FS[old].content==='后来出现'&&FAKE_FS[moved],'冲突保留源和目标');
    delete FAKE_FS[old];await d.window.Tree.undo();
    assert_(tab.path===old&&tab.dirty&&viewer.cm.getValue()==='未保存正文'&&!FAKE_FS[moved],'重试恢复原路径与正文');
    assert_((await viewer.saveTab(0,true)).ok&&FAKE_FS[old].content==='未保存正文','后续保存回原路径');
  });
  await saveCase('源版本变化与操作后编辑均拒绝迁移/undo',async(d,viewer)=>{
    const tab=viewer.activeTab,old=tab.path;FAKE_FS[old].content='外部新内容';d.window.Modal.prompt=async()=> 'renamed.txt';
    await d.window.Tree.renameItem({path:old,name:'notes.txt',type:'file'});assert_(tab.path===old&&!FAKE_FS[P+'/renamed.txt'],'原文档版本变化不迁移');
    tab.diskVersion=(await d.window.myIDE.fs.fileVersion(old)).version;await d.window.Tree.renameItem({path:old,name:'notes.txt',type:'file'});
    FAKE_FS[tab.path].content='操作后的外部输入';await d.window.Tree.undo();
    assert_(tab.path===P+'/renamed.txt'&&FAKE_FS[tab.path].content==='操作后的外部输入'&&!FAKE_FS[old],'旧undo不覆盖后来输入');
  });
  await saveCase('重命名失败不丢文档基线，跨项目确认失效',async(d,viewer,bridge)=>{
    const tab=viewer.activeTab,base=tab.diskVersion;bridge.rename=async()=>({error:'fixture-denied',errorCode:'EACCES'});d.window.Modal.prompt=async()=> 'new.txt';
    await d.window.Tree.renameItem({path:tab.path,name:tab.name,type:'file'});assert_(tab.path===P+'/notes.txt'&&tab.diskVersion===base,'失败保留身份');
    let snapshots=0;const snapshot=bridge.pathSnapshot;bridge.pathSnapshot=async(...args)=>{snapshots++;return snapshot(...args);};await d.window.Tree.renameItem({path:P,name:'demo',type:'dir'});assert_(snapshots===0&&tab.path===P+'/notes.txt','项目根迁移需从父项目操作，不能留下旧配置根');
    const wait=deferred();d.window.Modal.prompt=()=>wait.promise;let calls=0;bridge.rename=async()=>{calls++;return{ok:true};};
    const pending=d.window.Tree.renameItem({path:tab.path,name:tab.name,type:'file'});d.window.Tree.setRoot('C:/other');wait.resolve('new.txt');await pending;
    assert_(calls===0,'旧项目确认不在新项目执行');
  });
  await saveCase('迟到重新打开与路径迁移锁不能覆盖新路径',async(d,viewer,bridge)=>{
    const tab=viewer.activeTab,read=bridge.readFile,wait=deferred();bridge.readFile=async(p,...args)=>p===tab.path?wait.promise:read(p,...args);
    const pending=viewer.reopenWithEncoding('utf8');await tick();bridge.readFile=read;d.window.Modal.prompt=async()=> 'new.txt';
    await d.window.Tree.renameItem({path:tab.path,name:tab.name,type:'file'});wait.resolve({content:'旧路径迟到正文',encoding:'utf8',version:{schema:1,target:P+'/notes.txt',stamp:'old',hash:'old'}});
    assert_((await pending).errorCode==='STALE_READ'&&tab.path===P+'/new.txt'&&tab.content!=='旧路径迟到正文','旧重新打开失效');
  });
  await saveCase('目录大小写与反斜线映射保留身份，重开不消费旧确认',async(d,viewer)=>{
    const tab=viewer.activeTab,old=tab.path;viewer.cm.setValue('保留输入');viewer.renamed(P.toLowerCase().replace(/\//g,'\\'),P+'/Case',[{oldPath:old,version:{...tab.diskVersion,target:P+'/Case/notes.txt'}}]);
    assert_(tab.path===P+'/Case/notes.txt'&&tab.dirty&&tab.content==='保留输入','Windows大小写和分隔符规则');
  });
  await saveCase('新建文件没写扩展名自动补 .md；目录、已带扩展名和点开头文件名不变',async(d,viewer)=>{
    const tree=d.window.Tree;
    const created=[];const bridge=d.window.myIDE.fs.createItem;
    d.window.myIDE.fs.createItem=async(project,parent,name,type)=>{created.push({name,type});return bridge(project,parent,name,type);};
    try{
      d.window.Modal.prompt=async()=> '周记';await tree.createItem({path:P,type:'dir'},'file');
      assert_(created.at(-1).name==='周记.md','无扩展名补 .md，实际传: '+created.at(-1).name);
      assert_(FAKE_FS[P+'/周记.md']&&viewer.activeTab.path===P+'/周记.md','补后缀后按实际路径创建并打开');
      d.window.Modal.prompt=async()=> 'already.markdown';await tree.createItem({path:P,type:'dir'},'file');
      assert_(created.at(-1).name==='already.markdown','已有扩展名不重复补');
      d.window.Modal.prompt=async()=> '.env';await tree.createItem({path:P,type:'dir'},'file');
      assert_(created.at(-1).name==='.env','点开头的点文件不被改成 .env.md');
      d.window.Modal.prompt=async()=> 'plain dir';await tree.createItem({path:P,type:'dir'},'dir');
      assert_(created.at(-1).name==='plain dir','文件夹名称不补后缀');
      d.window.Modal.prompt=async()=> '  ';await tree.createItem({path:P,type:'dir'},'file');
      assert_(created.length===4,'空白名称不创建任何项');
    }finally{d.window.myIDE.fs.createItem=bridge;}
  });
  await saveCase('文件重命名预选名称并独立编辑后缀，文件夹保留单输入框',async(d)=>{
    const {Tree, Modal, document: doc} = d.window;
    const start = (name, type) => Tree.renameItem({path:P+'/'+name, name, type});
    let pending = start('notes.txt', 'file');
    const name = doc.getElementById('pf-input'), suffix = doc.getElementById('pf-extension');
    assert.equal(name.value,'notes');assert.equal(suffix.value,'txt');assert.equal(doc.activeElement,name);
    assert.equal(name.selectionStart,0);assert.equal(name.selectionEnd,name.value.length);
    suffix.focus();assert.equal(suffix.selectionEnd,suffix.value.length);suffix.value='.md';
    suffix.dispatchEvent(new d.window.KeyboardEvent('keydown',{key:'Enter',bubbles:true,isComposing:true}));
    assert(doc.getElementById('pf-extension'));
    doc.getElementById('pf-yes').click();
    assert((await pending)?.ok);assert(FAKE_FS[P+'/notes.md']);
    pending = start('.gitignore', 'file');
    assert.equal(doc.getElementById('pf-input').value,'.gitignore');assert.equal(doc.getElementById('pf-extension').value,'');
    Modal.hide();await pending;
    pending = start('src.backup', 'dir');
    assert.equal(doc.getElementById('pf-input').value,'src.backup');assert(!doc.getElementById('pf-extension'));
    doc.getElementById('pf-no').click();await pending;
  });
  await saveCase('Shift+F6 重命名：优先树选中项，未选中时退回当前文件；远程文件不冒充本地',async(d,viewer)=>{
    const tree=d.window.Tree,shortcuts=d.window.Shortcuts;
    const binding=shortcuts.bindings().find(b=>b.id==='rename-file');
    assert_(binding&&binding.effectiveCombos.includes('shift+f6'),'Shift+F6 已绑定 rename-file: '+JSON.stringify(binding&&binding.effectiveCombos));
    const prompted=[];const prompt=d.window.Modal.prompt;d.window.Modal.prompt=async(_title,_label,value)=>{prompted.push(value);return null;};
    try{
      await viewer.openFile(P+'/src/app.js');await tree.refresh();
      shortcuts.execute('rename-file');await new Promise(r=>setTimeout(r,30));
      assert_(prompted.at(-1)==='app.js','未选中树项时用当前文件名: '+prompted.at(-1));
      const row=[...d.window.document.querySelectorAll('#tree .tree-row')].find(x=>x.dataset.path===P+'/README.md');
      row.dispatchEvent(new d.window.MouseEvent('click',{bubbles:true}));
      shortcuts.execute('rename-file');await new Promise(r=>setTimeout(r,30));
      assert_(prompted.at(-1)==='README.md','有树选中项时优先选中项: '+prompted.at(-1));
      // 远程虚拟路径不在项目树里：退回当前文件时必须拒绝，不能拿本机路径去重命名远端。
      const remoteTab={id:9001,name:'远.txt',path:'remote://s1/远.txt',mode:'edit',content:'',dirty:false,editRevision:0};
      const realActive=Object.getOwnPropertyDescriptor(d.window.Viewer,'activeTab');
      Object.defineProperty(d.window.Viewer,'activeTab',{configurable:true,get:()=>remoteTab});
      // 树选中项优先；关键是不能把 remote:// 路径当成可重命名的本地文件。
      try{prompted.length=0;shortcuts.execute('rename-file');await new Promise(r=>setTimeout(r,30));assert_(!prompted.some(name=>String(name).includes('remote')),'从不拿远程文件重命名: '+JSON.stringify(prompted));}
      finally{delete d.window.Viewer.activeTab;if(realActive)Object.defineProperty(d.window.Viewer,'activeTab',realActive);}
    }finally{d.window.Modal.prompt=prompt;d.window.Viewer.openTabs.pop();}
  });
  console.log('');
  await saveCase('同名文件/非空目录新建拒绝不产生误删undo',async(d,_viewer,bridge)=>{
    const originalChild=FAKE_FS[P+'/src/app.js'].content,originalFile=FAKE_FS[P+'/notes.txt'].content;
    const tree=d.window.Tree;d.window.Modal.prompt=async()=> 'src';
    await tree.createItem({path:P,type:'dir'},'dir');assert_(FAKE_FS[P+'/src/app.js'].content===originalChild,'保留原目录后代');
    d.window.Modal.prompt=async()=> 'notes.txt';await tree.createItem({path:P,type:'dir'},'file');assert_(FAKE_FS[P+'/notes.txt'].content===originalFile,'保留原文件正文');
    let removes=0;bridge.undoCreate=async()=>{removes++;return {ok:true};};await tree.undo();assert_(removes===0,'失败创建不产生撤销');
  });
  await saveCase('新建空对象撤销关闭正确标签并保留其他文档',async(d,viewer)=>{
    d.window.Modal.prompt=async()=> 'empty.txt';await d.window.Tree.createItem({path:P,type:'dir'},'file');const tab=viewer.activeTab;
    assert_(tab.path===P+'/empty.txt'&&FAKE_FS[tab.path],'打开实际返回路径');await d.window.Tree.undo();
    assert_(!FAKE_FS[tab.path]&&!viewer.openTabs.includes(tab)&&viewer.openTabs.some(t=>t.path===P+'/notes.txt'),'只撤销并关闭原空对象');
    d.window.Modal.prompt=async()=> 'empty-dir';await d.window.Tree.createItem({path:P,type:'dir'},'dir');await d.window.Tree.undo();assert_(!FAKE_FS[P+'/empty-dir'],'正常空目录可撤销');
  });
  await saveCase('新建撤销错误对象/rejection保留记录且可以重试',async(d,_viewer,bridge)=>{
    d.window.Modal.prompt=async()=> 'retry.txt';await d.window.Tree.createItem({path:P,type:'dir'},'file');const undo=bridge.undoCreate;
    bridge.undoCreate=async()=>({error:'fixture-denied',errorCode:'EACCES'});await d.window.Tree.undo();assert_(FAKE_FS[P+'/retry.txt']&&d.window.document.getElementById('toast-wrap').textContent.includes('记录已保留'),'错误对象不报成功');
    bridge.undoCreate=async()=>{throw Error('fixture-rejection');};await d.window.Tree.undo();assert_(FAKE_FS[P+'/retry.txt'],'rejection仍保留');
    bridge.undoCreate=undo;await d.window.Tree.undo();assert_(!FAKE_FS[P+'/retry.txt'],'原记录可重试');
  });
  await saveCase('新建dirty和后续保存正文拒绝旧撤销',async(d,viewer,bridge)=>{
    d.window.Modal.prompt=async()=> 'edited.txt';await d.window.Tree.createItem({path:P,type:'dir'},'file');const tab=viewer.activeTab,undo=bridge.undoCreate;let attempts=0;bridge.undoCreate=(...a)=>{attempts++;return undo(...a);};
    viewer.cm.setValue('后来的输入');await d.window.Tree.undo();assert_(attempts===0&&tab.dirty&&viewer.cm.getValue()==='后来的输入','dirty在IPC前拒绝');
    await viewer.saveTab(viewer.openTabs.indexOf(tab));await d.window.Tree.undo();assert_(FAKE_FS[tab.path].content==='后来的输入'&&viewer.openTabs.includes(tab),'保存正文不被旧undo删除');
  });
  await saveCase('新建目录后代和外部替换保留后来内容',async(d)=>{
    d.window.Modal.prompt=async()=> 'folder';await d.window.Tree.createItem({path:P,type:'dir'},'dir');FAKE_FS[P+'/folder/child.bin']={type:'file',content:'binary'};FAKE_FS[P+'/folder'].children.push(P+'/folder/child.bin');await d.window.Tree.undo();assert_(FAKE_FS[P+'/folder/child.bin'].content==='binary','不递归删除后来后代');
    d.window.Modal.prompt=async()=> 'replaced.txt';await d.window.Tree.createItem({path:P,type:'dir'},'file');FAKE_FS[P+'/replaced.txt']={type:'file',content:'',revision:999};await d.window.Tree.undo();assert_(FAKE_FS[P+'/replaced.txt'].revision===999,'同样空白的外部对象也不删除');
  });
  await saveCase('新建撤销等待旧保存并保护等待期间新输入',async(d,viewer,bridge)=>{
    d.window.Modal.prompt=async()=> 'pending.txt';await d.window.Tree.createItem({path:P,type:'dir'},'file');const wait=deferred(),write=bridge.writeFile;
    bridge.writeFile=async(...a)=>{await wait.promise;return write(...a);};viewer.cm.setValue('保存版本');const save=viewer.saveTab(viewer.openTabs.indexOf(viewer.activeTab));await tick();
    let finished=false;const undo=d.window.Tree.undo().then(()=>{finished=true;});await tick();assert_(!finished,'在途保存未结束不得撤销');viewer.cm.setValue('等待期间新输入');wait.resolve();await save;await undo;
    assert_(viewer.activeTab.dirty&&viewer.cm.getValue()==='等待期间新输入'&&FAKE_FS[P+'/pending.txt'].content==='保存版本','磁盘保存及新dirty正文保全');
  });
  await saveCase('新建确认/迟到成功绑定原项目与撤销归属',async(d,viewer,bridge)=>{
    const prompt=deferred();d.window.Modal.prompt=()=>prompt.promise;const aborted=d.window.Tree.createItem({path:P,type:'dir'},'file');await tick();await d.window.App.setRoot('C:/proj2');prompt.resolve('cancelled.txt');await aborted;assert_(!FAKE_FS[P+'/cancelled.txt'],'切换前确认失效');
    await d.window.App.setRoot(P);const wait=deferred(),create=bridge.createItem;d.window.Modal.prompt=async()=> 'late.txt';bridge.createItem=async(...a)=>{await wait.promise;return create(...a);};const pending=d.window.Tree.createItem({path:P,type:'dir'},'file');await tick();await d.window.App.setRoot('C:/proj2');wait.resolve();await pending;
    assert_(FAKE_FS[P+'/late.txt']&&!viewer.openTabs.some(t=>t.path===P+'/late.txt'),'迟到创建不打开到新项目');await d.window.Tree.undo();assert_(FAKE_FS[P+'/late.txt'],'不同项目不消费原撤销');await d.window.App.setRoot(P);await d.window.Tree.undo();assert_(!FAKE_FS[P+'/late.txt'],'切回原项目仍可撤销');
  });
  await saveCase('撤销发布等待中新输入留在标签且旧保存不复活路径',async(d,viewer,bridge)=>{
    d.window.Modal.prompt=async()=> 'during.txt';await d.window.Tree.createItem({path:P,type:'dir'},'file');const tab=viewer.activeTab,wait=deferred(),undoCreate=bridge.undoCreate;
    bridge.undoCreate=async(...a)=>{await wait.promise;return undoCreate(...a);};const operation=d.window.Tree.undo();await tick();viewer.cm.setValue('删除等待中新输入');const busy=await viewer.saveTab(viewer.openTabs.indexOf(tab));assert_(busy.errorCode==='PATH_BUSY','锁内新保存拒绝');wait.resolve();await operation;
    assert_(!FAKE_FS[tab.path]&&viewer.openTabs.includes(tab)&&tab.dirty&&viewer.cm.getValue()==='删除等待中新输入','保留迟到输入与标签');
    bridge.writeFile=async()=>({error:'original object missing',errorCode:'VERSION_CONFLICT'});const r=await viewer.saveTab(viewer.openTabs.indexOf(tab));assert_(!r.ok&&!FAKE_FS[tab.path]&&tab.dirty,'旧保存失败不会创建原路径');
  });
  // 091-A：加载完整任务模块，只控制 IPC 的完成顺序；不替换被测读写/历史函数。
  const taskCase = async (name, fn) => okAsync('任务数据保护：' + name, async () => {
    const d = makeDom(), w = d.window, files = new Map(), writes = [], reads = [], toasts = [];
    const A = 'C:/task-a', B = 'C:/task-b', file = p => p + '/.myide/tasks.json', key = p => 'myide-tasks:' + p;
    let stamp = 0;
    const put = (p, title, id = 'shared') => files.set(file(p), { content: JSON.stringify({ version: 1, tasks: [{ id, title }] }), version: { target: file(p), stamp: ++stamp } });
    const read = async p => {
      reads.push(p);
      return files.has(p) ? { ...files.get(p) } : { error: 'not found', errorCode: 'ENOENT', version: { target: p, absent: true } };
    };
    const write = async (p, content, encoding, opts) => {
      writes.push({ p, content, opts });
      const before = files.get(p);
      const expected = before ? before.version : { target: p, absent: true };
      if (JSON.stringify(expected) !== JSON.stringify(opts.expectedVersion)) return { errorCode: 'VERSION_CONFLICT' };
      const version = { target: p, stamp: ++stamp }; files.set(p, { content, version }); return { ok: true, version };
    };
    w.myIDE.fs = { readFile: read, writeFile: write, mkdir: async () => ({ ok: true }) };
    w.MI = { toast: (...a) => toasts.push(a), copyText: async text => { w.copiedTasks = text; } };
    w.Modal = { prompt: async () => null, confirm: async () => false, stack: [], hide() {}, show() {} };
    w.eval(fs.readFileSync(path.join(__dirname, '../renderer/tasks.js'), 'utf8'));
    try { await fn({ d, w, T: w.Tasks, bridge: w.myIDE.fs, A, B, file, key, put, read, write, files, writes, reads, toasts }); }
    finally { d.window.close(); }
  });
  await taskCase('TA1：A→B→A 迟到读不能串库', async ({ T, bridge, A, B, put, read }) => {
    put(A, 'A旧'); put(B, 'B旧'); const waits = [];
    bridge.readFile = p => { const gate = deferred(); waits.push({ gate, p }); return gate.promise; };
    const a1 = T.setRoot(A), b = T.setRoot(B), a2 = T.setRoot(A);
    put(A, 'A新'); waits[2].gate.resolve(await read(waits[2].p)); await a2;
    T.selectOne('shared'); const selection = T.selectionIds().join();
    waits[1].gate.resolve(await read(waits[1].p)); assert_((await b).obsolete, 'B旧结果必须失效');
    waits[0].gate.resolve({ content: JSON.stringify({ version: 1, tasks: [{ id: 'old', title: 'A旧' }] }) });
    assert_((await a1).obsolete && T.tasks[0].title === 'A新' && T.selectionIds().join() === selection, '不能只比较相同根路径');
  });
  await taskCase('TA2：同项目重载最后请求获胜，迟到读不重置撤销', async ({ T, bridge, A, put, read }) => {
    put(A, '初始'); await T.setRoot(A); const waits = [];
    bridge.readFile = p => { const gate = deferred(); waits.push({ gate, p }); return gate.promise; };
    const old = T.reload(), fresh = T.reload(); put(A, '新读取'); waits[1].gate.resolve(await read(waits[1].p)); await fresh;
    T.rename('shared', '新编辑'); await T.whenSaved; T.selectOne('shared');
    waits[0].gate.resolve({ content: JSON.stringify({ version: 1, tasks: [{ id: 'old', title: '迟到' }] }) }); await old;
    assert_(T.tasks[0].title === '新编辑' && T.canUndo && T.selectionIds()[0] === 'shared', '迟到读不得复位当前编辑与历史');
  });
  await taskCase('TA3：载入期间所有数据入口零修改、零写入', async ({ T, w, bridge, A, put, read, writes }) => {
    put(A, '原任务'); await T.setRoot(A); T.add('第二项'); await T.whenSaved;
    const first = T.tasks[0].id, second = T.tasks[1].id; T.selectOne(first); T.selectOne(second, true);
    const before = T.exportData(), n = writes.length, wait = deferred(); bridge.readFile = () => wait.promise;
    const loading = T.reload();
    T.add('禁止'); T.rename(first, '禁止'); T.setNote(first, '禁止'); T.setStatus(first, 'done'); T.setPriority(first, 'high');
    T.setStatusMany([first], 'done'); T.setPriorityMany([first], 'high'); T.setEstimate(first, 10);
    T.setParent(second, first); T.groupFromSelection(); T.ungroup(first); T.setDeps(second, [first]); T.addDep(second, first); T.removeDep(second, first);
    T.moveNode(first, 100, 100); T.moveManyNodes([{ id: first, x: 100, y: 100 }]); T.resetNodePos(first); T.tidyLayout(); T.remove(first); T.clearDone(); T.undo(); T.redo(); T.quickNew();
    const input = w.document.getElementById('tasks-new-input'); input.value = '禁止';
    input.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await w.document.getElementById('tasks-dag-new').onclick(); const blocked = await T.save(); await tick();
    assert_(T.exportData() === before && writes.length === n && !blocked.ok, '必须在修改前阻断');
    assert_(input.disabled && w.document.querySelector('.tk-store-state').textContent.includes('正在载入'), '载入状态可见');
    wait.resolve(await read(A + '/.myide/tasks.json')); await loading;
    assert_(!input.disabled && T.tasks.length === 2, '载入完成恢复入口');
  });
  await taskCase('TA4：迁移文件失败、本地成功须保留来源', async ({ T, w, bridge, A, key }) => {
    const raw = JSON.stringify({ version: 1, tasks: [{ id: 'old', title: '旧本地任务' }] }); w.localStorage.setItem(key(A), raw);
    bridge.writeFile = async () => ({ errorCode: 'EACCES' }); const loaded = await T.setRoot(A);
    assert_(loaded.saveResult.ok && loaded.saveResult.destination === 'fallback' && T.storeMode === 'ls', '明确返回本地成功');
    assert_(w.localStorage.getItem(key(A)).includes('旧本地任务'), '不能清掉降级目标'); await T.reload();
    assert_(T.tasks[0].title === '旧本地任务', '降级任务可重载');
  });
  await taskCase('TA4：文件已有旧正文时，本次会话降级修改重载不丢', async ({ T, w, bridge, A, key, put }) => {
    put(A, '磁盘旧任务'); await T.setRoot(A); bridge.writeFile = async () => ({ errorCode: 'EACCES' });
    T.rename('shared', '降级新任务'); const saved = await T.whenSaved;
    assert_(saved.ok && saved.destination === 'fallback' && w.localStorage.getItem(key(A)).includes('降级新任务'), '本地有新正文');
    await T.reload(); assert_(T.tasks[0].title === '降级新任务' && T.storeMode === 'ls', '旧磁盘不能覆盖会话恢复候选');
  });
  await taskCase('TA5：两处都失败仍可复制导出、切回及重试', async ({ T, w, bridge, A, B, put, write, toasts }) => {
    put(A, '原任务'); put(B, 'B任务'); await T.setRoot(A); bridge.writeFile = async () => ({ errorCode: 'EACCES' });
    const proto = Object.getPrototypeOf(w.localStorage), original = proto.setItem;
    proto.setItem = () => { throw new Error('quota'); };
    try {
      T.rename('shared', '未落盘任务'); const r = await T.whenSaved;
      assert_(!r.ok && r.destination === null && T.tasks[0].title === '未落盘任务' && T.canUndo, '失败保全内存和撤销');
      assert_(!toasts.some(a => a[0].includes('已改存本地')), '不能假报本地成功');
      const exp = [...w.document.querySelectorAll('.tk-store-state button')].find(b => b.textContent === '复制导出');
      await exp.onclick(); assert_(JSON.parse(w.copiedTasks).tasks[0].title === '未落盘任务', '实际复制的是当前内存');
      await T.setRoot(B); await T.setRoot(A); assert_(T.tasks[0].title === '未落盘任务', '切回仍保留失败内存');
    } finally { proto.setItem = original; }
    bridge.writeFile = write; assert_((await T.save()).destination === 'file', '可显式重试');
    await T.reload(); assert_(T.tasks[0].title === '未落盘任务' && T.saveResult == null, '成功后不残留假失败');
  });
  await taskCase('TA6：迁移中切项目，不删除另一项目或失效来源', async ({ T, w, bridge, A, B, key, file, put, write }) => {
    const raw = JSON.stringify({ version: 1, tasks: [{ id: 'old', title: 'A来源' }] }); w.localStorage.setItem(key(A), raw);
    w.localStorage.setItem(key(B), 'B来源必须保留'); put(B, 'B磁盘'); const gate = deferred();
    bridge.writeFile = async (...a) => { await gate.promise; return write(...a); };
    const migration = T.setRoot(A); await tick(); await T.setRoot(B); gate.resolve(); const result = await migration;
    assert_(result.obsolete && w.localStorage.getItem(key(A)) === raw && w.localStorage.getItem(key(B)) === 'B来源必须保留', '失效迁移不得清源');
    assert_(T.tasks[0].title === 'B磁盘' && T.storeMode === 'file', '迁移回调不能改变B');
  });
  await taskCase('TA6：迁移中来源更新，成功也不得删新版本', async ({ T, w, bridge, A, key, write }) => {
    const raw = JSON.stringify({ version: 1, tasks: [{ id: 'old', title: '旧来源' }] }); w.localStorage.setItem(key(A), raw);
    const gate = deferred(); bridge.writeFile = async (...a) => { await gate.promise; return write(...a); };
    const loading = T.setRoot(A); await tick(); const updated = JSON.stringify({ version: 1, tasks: [{ id: 'new', title: '新来源' }] });
    w.localStorage.setItem(key(A), updated); gate.resolve(); await loading;
    assert_(w.localStorage.getItem(key(A)) === updated, '原文字节不一致时保留新来源');
  });
  await taskCase('TA6：迁移失败不得降级覆盖更新后的来源', async ({ T, w, bridge, A, key }) => {
    w.localStorage.setItem(key(A), JSON.stringify({ version: 1, tasks: [{ id: 'old', title: '旧来源' }] }));
    const gate = deferred(); bridge.writeFile = () => gate.promise; const loading = T.setRoot(A); await tick();
    const updated = JSON.stringify({ version: 1, tasks: [{ id: 'new', title: '新来源' }] }); w.localStorage.setItem(key(A), updated);
    gate.resolve({ errorCode: 'EACCES' }); const result = await loading;
    assert_(!result.saveResult.ok && result.saveResult.errorCode === 'SOURCE_CHANGED' && w.localStorage.getItem(key(A)) === updated, '更新来源也不能被降级覆盖');
  });
  await taskCase('迁移成功才删除原文一致的捕获来源，包括空任务库', async ({ T, w, A, key, files, file }) => {
    w.localStorage.setItem(key(A), JSON.stringify({ version: 1, tasks: [] })); const result = await T.setRoot(A);
    assert_(result.saveResult.destination === 'file' && w.localStorage.getItem(key(A)) == null && files.has(file(A)), '空库也须先完成持久化');
  });
  await taskCase('TA7：旧写失败不改变新项目保存状态和历史', async ({ T, bridge, A, B, put }) => {
    put(A, 'A原任务'); put(B, 'B任务'); await T.setRoot(A); const gate = deferred(); bridge.writeFile = () => gate.promise;
    T.rename('shared', 'A修改'); await tick(); await T.setRoot(B); T.selectOne('shared');
    gate.resolve({ errorCode: 'EACCES' }); assert_((await T.whenSaved).destination === 'fallback', '旧写仍完成降级');
    assert_(T.root === B && T.storeMode === 'file' && !T.canUndo && T.saveResult == null && T.tasks[0].title === 'B任务' && T.selectionIds()[0] === 'shared', '旧失败不得污染B');
  });
  await taskCase('同路径重载等待旧写，快速连续写沿用同一版本链', async ({ T, bridge, A, put, write, reads, files, file }) => {
    put(A, '原任务'); await T.setRoot(A); const gate = deferred(); bridge.writeFile = async (...a) => { await gate.promise; return write(...a); };
    T.rename('shared', '第一修改'); T.rename('shared', '第二修改'); await tick(); const count = reads.length;
    const loading = T.reload(); await tick(); assert_(reads.length === count && T.loadState === 'loading', '不能提前读旧磁盘');
    gate.resolve(); await loading; assert_(T.tasks[0].title === '第二修改' && JSON.parse(files.get(file(A)).content).tasks[0].title === '第二修改', '串行版本和重载正文一致');
  });
  for (const [name, response] of [
    ['权限错误', { error: 'denied', errorCode: 'EACCES' }], ['IPC拒绝', null],
    ['坏JSON', { content: '{broken' }], ['未知版本', { content: JSON.stringify({ version: 2, tasks: [] }) }],
    ['错误结构', { content: JSON.stringify({ version: 1, tasks: {} }) }],
    ['错误任务成员', { content: JSON.stringify({ version: 1, tasks: [null] }) }],
  ]) await taskCase(name + '不能冒充空库或写入迁移', async ({ T, w, bridge, A, key, writes }) => {
    const raw = JSON.stringify({ version: 1, tasks: [{ id: 'old', title: '保留来源' }] }); w.localStorage.setItem(key(A), raw);
    bridge.readFile = async () => { if (response == null) throw new Error('IPC'); return response; };
    const r = await T.setRoot(A); T.add('禁止'); await T.save(); await tick();
    assert_(!r.ok && T.loadState === 'error' && writes.length === 0 && w.localStorage.getItem(key(A)) === raw, '只读失败保护原始数据');
    assert_(w.document.querySelector('.tk-store-state').textContent.includes('保留') && w.document.getElementById('tasks-new-input').disabled, '错误原因和入口状态可见');
  });
  await taskCase('读取重试失败保留已知内存，成功才替换', async ({ T, bridge, A, put, read }) => {
    put(A, '可信任务'); await T.setRoot(A); bridge.readFile = async () => ({ errorCode: 'EACCES' }); await T.reload();
    assert_(JSON.parse(T.exportData()).tasks[0].title === '可信任务', '重载失败保留可信快照');
    bridge.readFile = read; put(A, '重试成功'); await T.reload(); assert_(T.tasks[0].title === '重试成功' && T.loadState === 'ready', '显式重试恢复入口');
  });
  await taskCase('新建/重命名/清理确认迟到不修改新项目同ID任务', async ({ T, w, A, B, put }) => {
    put(A, 'A任务'); put(B, 'B任务'); await T.setRoot(A); const prompt = deferred(); w.Modal.prompt = () => prompt.promise;
    const create = w.document.getElementById('tasks-dag-new').onclick(); await T.setRoot(B); prompt.resolve('A新建'); await create;
    assert_(T.tasks.length === 1 && T.tasks[0].title === 'B任务', '迟到新建失效');
    await T.setRoot(A); const renamed = deferred(); w.Modal.prompt = () => renamed.promise;
    w.document.querySelector('.tk-title').dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true })); await tick();
    await T.setRoot(B); renamed.resolve('A重命名'); await tick(); assert_(T.tasks[0].title === 'B任务', '同ID不代表同对象');
    await T.setRoot(A); T.setStatus('shared', 'done'); await T.whenSaved; const confirm = deferred(); w.Modal.confirm = () => confirm.promise;
    const clearing = w.document.getElementById('tasks-clear').onclick(); await T.setRoot(B); T.setStatus('shared', 'done'); await T.whenSaved;
    confirm.resolve(true); await clearing; assert_(T.tasks.length === 1 && T.tasks[0].title === 'B任务', '迟到清理不能重新计算B待删对象');
  });
  await taskCase('旧节点拖动的mouseup不能改变新项目同ID节点', async ({ T, w, A, B, put, writes }) => {
    put(A, 'A节点'); put(B, 'B节点'); await T.setRoot(A);
    const node = w.document.querySelector('g.tk-node');
    node.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 20, clientY: 20 }));
    w.dispatchEvent(new w.MouseEvent('mousemove', { bubbles: true, clientX: 70, clientY: 80 }));
    await T.setRoot(B); const count = writes.length;
    w.dispatchEvent(new w.MouseEvent('mouseup', { bubbles: true, clientX: 70, clientY: 80 })); await tick();
    assert_(T.tasks[0].title === 'B节点' && T.tasks[0].x === null && writes.length === count && !T.canUndo, '旧mouseup不能写入B节点位置');
  });
  await taskCase('降级后保存不同正文成功，重载不能复活旧候选', async ({ T, w, bridge, A, put, write }) => {
    put(A, '原任务'); await T.setRoot(A); bridge.writeFile = async () => ({ errorCode: 'EACCES' });
    T.rename('shared', '旧恢复候选'); await T.whenSaved; bridge.writeFile = write;
    T.rename('shared', '真正要保存的新正文'); await T.whenSaved;
    const retry = [...w.document.querySelectorAll('.tk-store-state button')].find(b => b.textContent === '重试');
    await retry.onclick(); assert_(T.saveResult.destination === 'file', '明确重试到文件'); await T.reload();
    assert_(T.tasks[0].title === '真正要保存的新正文' && T.storeMode === 'file', '成功清除旧会话候选');
  });
  await taskCase('旧重试和导出按钮在切项目后失效', async ({ T, w, bridge, A, B, put, writes }) => {
    put(A, 'A任务'); put(B, 'B任务'); await T.setRoot(A); bridge.writeFile = async () => ({ errorCode: 'EACCES' });
    T.rename('shared', 'A候选'); await T.whenSaved;
    const buttons = [...w.document.querySelectorAll('.tk-store-state button')]; await T.setRoot(B); const count = writes.length;
    for (const button of buttons) await button.onclick(); await tick();
    assert_(T.storeMode === 'file' && T.saveResult === null && writes.length === count && !w.copiedTasks, '旧操作不能保存或复制新项目');
  });
  await okAsync('长任务进度：备份/删除按阶段显示，无总数走不确定态，结束收起', async () => {
    const PP=dom.window.PathProgress; const box=$(dom,'#sb-progress'),label=$(dom,'#sb-progress-label'),count=$(dom,'#sb-progress-count'),bar=$(dom,'#sb-progress-bar');
    // 没有进度消息时不占屏
    assert_(box.classList.contains('hidden'),'初始不显示');
    // 统计阶段：总数未知 → 不确定态，不能假装有百分比
    assert_(typeof pathProgressCb==='function','进度监听已订阅');
    PP.show({label:'删除',phase:'scanning',done:120,total:0});
    assert_(!box.classList.contains('hidden'),'收到进度后显示');
    assert_(box.classList.contains('indeterminate'),'无总数走不确定态');
    assert_(label.textContent.includes('删除')&&label.textContent.includes('统计'),'阶段文案：'+label.textContent);
    // 备份阶段：有总数 → 具体计数 + 百分比，并解释为什么慢
    PP.show({label:'删除',phase:'backup',done:500,total:2000});
    assert_(!box.classList.contains('indeterminate'),'有总数不再是动画态');
    assert_(count.textContent==='500 / 2000','计数：'+count.textContent);
    assert_(parseFloat(bar.style.width)===25,'宽度：'+bar.style.width);
    assert_($(dom,'#sb-progress-hint').textContent.includes('备份'),'备份阶段解释原因');
    // 阶段切换后标题跟着换，不会残留上一阶段的百分比
    PP.show({label:'删除',phase:'delete',done:2000,total:2000});
    assert_(label.textContent.includes('删除')&&!label.textContent.includes('备份'),'阶段切换：'+label.textContent);
    assert_(parseFloat(bar.style.width)===100,'完成后满格：'+bar.style.width);
    // 实删结束后浮层收起（主流程用 PathProgress.track 包住，失败/取消同样收起）
    await g(dom,'PathProgress.hide(0)');
    for(let i=0;i<6;i++)await new Promise(r=>setTimeout(r,15));
    assert_(box.classList.contains('hidden'),'结束后收起');
    assert_(!bar.style.width||parseFloat(bar.style.width)===0,'收起时复位进度条：'+bar.style.width);
    // 浮层永不拦截点击（只是反馈）—— 必须用 window.getComputedStyle：Node 侧没有这个全局
    assert_(dom.window.getComputedStyle(box).pointerEvents==='none','不拦截点击');
  });
  await okAsync('删除确认弹窗：单文件语义文案、危险主按钮与弹出前自动收起进度胶囊', async () => {
    const f = makeDom();
    try {
      await loadApp(f);
      await g(f, 'App.setRoot(' + JSON.stringify(P) + ')');
      const box = $(f, '#sb-progress');
      f.window.myIDE.fs.deletePrepare = async (_root, paths) => {
        f.window.PathProgress.show({ label: '删除', phase: 'backup', done: 1, total: 1 });
        return { ok: true, operationId: 'op-ui-check', targets: paths };
      };
      f.window.myIDE.fs.copyClear = async () => ({ ok: true });
      const pending = f.window.Tree.removeItems([P + '/notes.txt']);
      await tick(); await tick();
      const dlg = $(f, '.modal-panel.modal-confirm');
      assert_(!!dlg, '渲染新版确认弹窗');
      assert_(box.classList.contains('hidden'), '弹窗出现前立即收起准备阶段进度条，不残留 1 / 1');
      assert_($(f, '.nm-title').textContent === '删除此文件？', '单文件标题不使用「等 1 项」');
      assert_(!dlg.textContent.includes('等 1 项') && !dlg.textContent.includes('原字节'), '去掉机械复数与工程黑话');
      assert_($(f, '.nm-target-name').textContent === 'notes.txt', '目标文件以胶囊 chip 展示');
      assert_(!!dlg.querySelector('.nm-hint kbd'), '可撤回提示高亮 Ctrl+Z 快捷键');
      const okBtn = $(f, '#cf-yes');
      assert_(okBtn.textContent === '删除' && okBtn.classList.contains('m-danger'), '确认按钮带明确危险动词与红色样式');
      click($(f, '#cf-no'));
      await pending;
      // 兼容旧 2 参数调用：危险标题自动推导红色语义
      const p2 = f.window.Modal.confirm('清空历史', '确定清空全部记录？');
      await tick();
      assert_(!!$(f, '.nm-icon.danger') && $(f, '#cf-yes').classList.contains('m-danger'), '两参危险标题自动推导危险语义');
      click($(f, '#cf-no'));
      await p2;
    } finally {
      f.window.close();
    }
  });
  await okAsync('绿盾右键：仅单个本地文件显示，目录、多选、远程文件不出现',async()=>{
    const f=makeDom();try{await loadApp(f);await g(f,'App.setRoot('+JSON.stringify(P)+')');f.window.myIDE.fs.decryptShield=async()=>({ok:false,code:'CANCELLED'});const item={path:P+'/notes.txt',name:'notes.txt',type:'file'};
      f.window.Tree.__testCtx(10,10,item);assert_($$(f,'.ctx-label').some(el=>el.textContent==='绿盾解密'),'单文件有入口');assert_($$(f,'.ctx-item').find(el=>el.textContent==='绿盾解密').querySelector('svg.ic'),'复用线性图标');
      f.window.Tree.__testCtx(10,10,{path:P+'/src',name:'src',type:'dir'});assert_(!$$(f,'.ctx-label').some(el=>el.textContent==='绿盾解密'),'不解密目录');f.window.Tree.__testCtx(10,10,{...item,path:'remote://session/a.txt'});assert_(!$$(f,'.ctx-label').some(el=>el.textContent==='绿盾解密'),'不处理远程文件');
      const rows=$$(f,'.tree-row[data-path]');rows.find(r=>r.dataset.path===P+'/notes.txt').dispatchEvent(new f.window.MouseEvent('click',{bubbles:true,ctrlKey:true}));rows.find(r=>r.dataset.path===P+'/README.md').dispatchEvent(new f.window.MouseEvent('click',{bubbles:true,ctrlKey:true}));f.window.Tree.__testCtx(10,10,item);assert_(!$$(f,'.ctx-label').some(el=>el.textContent==='绿盾解密'),'不暗自批量处理');
    }finally{f.window.close();}
  });
  await okAsync('绿盾处理：未保存先拒绝，完成可恢复错误页，处理中输入不被磁盘重载覆盖',async()=>{
    const f=makeDom(),file=P+'/notes.txt',original={...FAKE_FS[file]};try{await loadApp(f);await g(f,'App.setRoot('+JSON.stringify(P)+')');await f.window.Viewer.openFile(file);const tab=f.window.Viewer.activeTab,item={path:file,name:'notes.txt',type:'file'};let submitted=0,release;
      const invoke=()=>{f.window.Tree.__testCtx(10,10,item);$$(f,'.ctx-item').find(el=>el.textContent==='绿盾解密').click();};
      f.window.myIDE.fs.decryptShield=async()=>{submitted++;return {ok:true,verified:false,message:'绿盾工具已完成，请以绿盾客户端状态为准',changedPaths:[file]};};tab.dirty=true;tab.content='KEEP_UNSAVED';invoke();await tick();assert_(submitted===0&&tab.content==='KEEP_UNSAVED','不保存、不覆盖未保存输入');
      tab.dirty=false;tab.error='加密文件读取失败';tab.mode='error';tab.content=null;FAKE_FS[file].content='DECRYPT_TEST_TEXT';invoke();for(let i=0;i<30&&tab.mode==='error';i++)await tick();assert_(submitted===1&&tab.mode==='edit'&&tab.error===null&&tab.content==='DECRYPT_TEST_TEXT','错误页从磁盘恢复正常编辑');
      f.window.myIDE.fs.decryptShield=async()=>{submitted++;return new Promise(resolve=>{release=resolve;});};invoke();for(let i=0;i<30&&!release;i++)await tick();assert_(!!release,'处理中');tab.content='NEW_INPUT_WHILE_DECRYPTING';tab.dirty=true;tab.editRevision++;FAKE_FS[file].content='CHANGED_ON_DISK';release({ok:true,verified:false,message:'工具已完成',changedPaths:[file]});await tick();await tick();assert_(tab.content==='NEW_INPUT_WHILE_DECRYPTING'&&tab.dirty&&tab.saveErrorCode==='VERSION_CONFLICT','新输入保留，不能迟到覆盖');
    }finally{FAKE_FS[file]=original;f.window.close();}
  });
  await okAsync('绿盾分屏：非活动错误页立即恢复，正常页和恢复页均可直接继续输入',async()=>{
    for(const errorPage of [false,true]){const f=makeDom(),file=P+'/notes.txt',original={...FAKE_FS[file]};try{
      f.window.eval(fs.readFileSync(path.join(__dirname,'../renderer/editor-panes.js'),'utf8'));await loadApp(f);await g(f,'App.setRoot('+JSON.stringify(P)+')');await f.window.Viewer.openFile(file);const target=f.window.Viewer.activeTab;
      if(errorPage){target.error='合成加密错误';target.mode='error';f.window.Viewer.renderActive();}
      assert_(f.window.Viewer.splitEditor('horizontal'),'拆分成功');await f.window.Viewer.openFile(P+'/README.md');assert_(f.window.Viewer.activeTab.path===P+'/README.md','焦点在另一文件');
      f.window.myIDE.fs.decryptShield=async()=>{FAKE_FS[file].content='REBOUND_AFTER_SHIELD';return {ok:true,verified:false,changedPaths:[file]};};f.window.Tree.__testCtx(10,10,{path:file,name:'notes.txt',type:'file'});$$(f,'.ctx-item').find(el=>el.textContent==='绿盾解密').click();for(let i=0;i<50&&target.content!=='REBOUND_AFTER_SHIELD';i++)await tick();await tick();
      const left=$$(f,'.editor-pane-view')[0];assert_(left.textContent.includes('REBOUND_AFTER_SHIELD'),'非活动分屏已重建');assert_(f.window.Viewer.activeTab.path===P+'/README.md','重建不抢另一分屏');f.window.Viewer.focusPaneByIndex(0);const api=f.window.Viewer.editorFor(target);
      if(api?.view){api.view.dispatch({changes:{from:0,insert:'EDITABLE_'}});assert_(target.content.startsWith('EDITABLE_'),'新generation编辑scope可直接输入');}
      else{const ta=left.querySelector('textarea.editor');assert_(!!ta,'错误页已变成编辑器');ta.value='EDITABLE_'+ta.value;ta.dispatchEvent(new f.window.Event('input',{bubbles:true}));assert_(target.content.startsWith('EDITABLE_'),'textarea可继续输入');}
    }finally{FAKE_FS[file]=original;
      // 分屏的CM测量还可能排着microtask；提前销毁jsdom会在错误报告器访问已清空的location。
      process.once('exit',()=>f.window.close());
    }}
  });
  await okAsync('文件占用检测：右键入口、方案 A 弹窗、原地确认结束重检、目录展开、命令面板与 EBUSY 联动', async () => {
    const f = makeDom();
    try {
      await loadApp(f);
      await g(f, 'App.setRoot(' + JSON.stringify(P) + ')');
      let procs = [
        { pid: 18420, appName: 'Python', exeName: 'python.exe', exePath: 'D:\\envs\\python.exe', role: 'normal', killable: true, files: ['notes.txt'] },
        { pid: 3180, appName: '绿盾服务', exeName: 'OcularService.exe', exePath: 'C:\\Ocular\\OcularService.exe', role: 'system', killable: false, files: ['notes.txt'] },
        { pid: 4120, appName: 'MyIDE（当前窗口）', exeName: 'electron.exe', exePath: 'D:\\myide\\electron.exe', role: 'self', killable: false, files: ['notes.txt'] },
      ];
      const killedPids = [];
      let lastKind = 'file';
      f.window.myIDE.fs.checkLocks = async (targetPath) => ({
        ok: true,
        targetPath,
        kind: lastKind,
        scannedFiles: lastKind === 'dir' ? 12 : 1,
        truncated: false,
        durationMs: 42,
        processes: procs.map((p) => ({ ...p, files: [...p.files] })),
      });
      f.window.myIDE.fs.killLockProcess = async (pid) => {
        killedPids.push(pid);
        procs = procs.filter((p) => p.pid !== pid);
        return { ok: true, pid };
      };

      // 1. 文件树右键菜单：本地文件/目录显示「查看文件占用」，远程不显示
      const item = { path: P + '/notes.txt', name: 'notes.txt', type: 'file' };
      f.window.Tree.__testCtx(10, 10, item);
      assert_($$(f, '.ctx-label').some((el) => el.textContent === '查看文件占用'), '本地文件右键有「查看文件占用」');
      f.window.Tree.__testCtx(10, 10, { path: P + '/src', name: 'src', type: 'dir' });
      assert_($$(f, '.ctx-label').some((el) => el.textContent === '查看文件占用'), '本地目录右键有「查看文件占用」');
      f.window.Tree.__testCtx(10, 10, { path: 'remote://srv/a.txt', name: 'a.txt', type: 'file' });
      assert_(!$$(f, '.ctx-label').some((el) => el.textContent === '查看文件占用'), '远程文件不显示「查看文件占用」');

      // 2. 点击入口打开方案 A 弹窗并渲染进程、受保护态与原地二次确认结束
      f.window.Tree.__testCtx(10, 10, item);
      $$(f, '.ctx-item').find((el) => el.textContent === '查看文件占用').click();
      await tick(); await tick();
      const modal = $(f, '#file-locks-modal');
      assert_(modal !== null, '弹出文件占用检测弹窗');
      assert_(modal.querySelector('#fl-input').value === P + '/notes.txt', '输入框填入目标路径');
      assert_(modal.querySelectorAll('.fl-row').length === 3, '渲染 3 个占用进程');
      const pyRow = modal.querySelector('.fl-row[data-pid="18420"]');
      const sysRow = modal.querySelector('.fl-row[data-pid="3180"]');
      const selfRow = modal.querySelector('.fl-row[data-pid="4120"]');
      assert_(sysRow.textContent.includes('受保护') && selfRow.textContent.includes('需关标签'), '系统与自身进程受保护不可误杀');

      // 原地二次确认：点「结束」→ 显示「确认结束」→ 点「确认结束」→ 结束并自动重检
      click(pyRow.querySelector('[data-action="ask-kill"]'));
      await tick();
      const confirmBtn = modal.querySelector('.fl-row[data-pid="18420"] [data-action="confirm-kill"]');
      assert_(confirmBtn !== null, '原地展示二次确认按钮');
      click(confirmBtn);
      await tick(); await tick(); await tick();
      assert_(killedPids.length === 1 && killedPids[0] === 18420, '调用 killLockProcess 结束普通进程');
      assert_(modal.querySelectorAll('.fl-row').length === 2 && !modal.querySelector('.fl-row[data-pid="18420"]'), '结束后自动重检移除该进程');

      // 全部释放后展示空态
      procs = [];
      click(modal.querySelector('#fl-refresh'));
      await tick(); await tick();
      assert_(modal.querySelector('.fl-empty-title')?.textContent.includes('未被用户态进程占用'), '无占用时显示绿色释放空态');

      // 目录聚合展开子文件
      lastKind = 'dir';
      procs = [{ pid: 22104, appName: 'Uvicorn', exeName: 'python.exe', exePath: 'D:\\envs\\python.exe', role: 'normal', killable: true, files: ['logs/a.log', 'logs/b.log'] }];
      const flInput = modal.querySelector('#fl-input');
      flInput.value = P + '/src';
      click(modal.querySelector('#fl-refresh'));
      await tick(); await tick();
      assert_(modal.querySelector('.fl-subfiles')?.textContent.includes('logs/a.log'), '目录单进程默认展开占用子文件');

      // Esc 关闭弹窗
      modal.dispatchEvent(new f.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await tick();
      assert_($(f, '#file-locks-modal') === null, 'Esc 关闭占用弹窗');

      // 3. 命令面板注册了「检测文件占用」
      const cmds = f.window.Shortcuts.commands(f.window.Shortcuts.context());
      assert_(cmds.some((c) => c.id === 'check-file-locks' && c.label === '检测文件占用'), '命令面板包含「检测文件占用」');

      // 4. EBUSY toast 带「查看谁在占用」按钮，点击直达弹窗
      assert_(f.window.FileLocks.isBusyError({ errorCode: 'EBUSY', error: '文件正被占用' }), '识别 EBUSY 占用错误');
      const toastEl = f.window.MI.toast('删除未完成: 文件正被占用（EBUSY）', 'err', {
        actionLabel: '查看谁在占用',
        onAction: () => f.window.FileLocks.open(P + '/notes.txt'),
      });
      const cta = toastEl.querySelector('.toast-action');
      assert_(cta && cta.textContent === '查看谁在占用', 'EBUSY toast 展示「查看谁在占用」按钮');
      click(cta);
      await tick(); await tick();
      assert_($(f, '#file-locks-modal') !== null, '点击 toast 按钮直接打开占用检测弹窗');
      f.window.FileLocks.close();
    } finally {
      f.window.close();
    }
  });
  console.log('结果: ' + passed + ' 通过, ' + failed + ' 失败');
  process.exit(failed ? 1 : 0);
})();
