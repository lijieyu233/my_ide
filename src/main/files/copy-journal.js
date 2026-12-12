const fs=require('fs'),path=require('path'),{randomUUID,createHash}=require('crypto');
const Native=require('./file-copy-win');
const {validateName}=require('./path-create');
const fail=(code,message)=>Object.assign(Error(message),{code});
const key=p=>process.platform==='win32'?path.resolve(p).toLowerCase():path.resolve(p);
const inside=(a,b)=>key(a)===key(b)||key(b).startsWith(key(a)+path.sep);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SETTLED_PHASES=new Set(['complete','undone','prepare-failed']);
const TRANSITIONAL_STATES=new Set(['publishing','undoing','deleting','restoring']);
// 按恢复目录隔离的已校验摘要缓存（常驻 worker 进程内共享）。
// 每次命中前都核对 manifest.json 与 events.jsonl 的 bigint stat（dev/ino/size/mtimeNs/ctimeNs，NTFS 100ns 精度），
// 任何落盘篡改、截断或替换都会立即失效并重跑完整 SHA-256 校验；commit/undo/clear 仍始终执行非缓存全量 load()。
const verifiedCache=new Map();
function cacheFor(rootPath){
  const k=key(rootPath);
  let map=verifiedCache.get(k);
  if(!map){map=new Map();verifiedCache.set(k,map);}
  return map;
}
function fileStatSig(p,optional=false){
  try{
    const s=fs.statSync(p,{bigint:true});
    return `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;
  }catch(e){
    if(optional&&e.code==='ENOENT')return 'ENOENT';
    throw e;
  }
}
function isSettledWithoutTemp(m){
  return !m.truncated&&SETTLED_PHASES.has(m.phase)&&!m.items.some(r=>TRANSITIONAL_STATES.has(r.state));
}
const NEEDS_BUDGET_PHASES=new Set(['preparing','prepared','copying','deleting','undoing','restoring','partial','undo-partial','uncertain']);
function tempCandidatesOf(m){
  if(isSettledWithoutTemp(m))return [];
  if(!m.truncated){
    if(m.kind==='delete'){
      // -restore.tmp 仅在 undoDelete 阶段创建；准备/删除中断（preparing/prepared/deleting/partial）从未生成过 -restore.tmp
      const mayHaveRestoreTmp=m.phase==='undo-partial'||m.phase==='restoring'||m.items.some(r=>r.state==='restoring');
      if(!mayHaveRestoreTmp)return [];
      return m.items.filter(r=>r.state==='restoring'||m.phase==='undo-partial').map(r=>path.join(path.dirname(r.target),'.myide-copy-'+m.id+'-'+r.index+'-restore.tmp'));
    }
    if(m.phase==='preparing'||m.phase==='prepared')return [];
  }
  const suffixes=m.kind==='delete'?['-restore.tmp']:['.tmp','-undo.tmp'];
  return m.items.flatMap(r=>suffixes.map(suffix=>path.join(path.dirname(r.target),'.myide-copy-'+m.id+'-'+r.index+suffix)));
}
function buildMeta(m){
  const pendingStates=m.kind==='delete'?['deleting','deleted','restoring']:['published','undoing','publishing'];
  const published=m.items.filter(r=>pendingStates.includes(r.state)).length;
  const remaining=m.items.filter(r=>!['undone','merge','restored'].includes(r.state)).length;
  return {
    id:m.id,kind:m.kind,project:m.project,destDir:m.destDir,targets:m.targets,sources:m.sources,
    createdAt:m.createdAt,reservedBytes:m.reservedBytes,phase:m.phase,truncated:!!m.truncated,
    published,remaining,tempCandidates:tempCandidatesOf(m),
    label:(m.kind==='delete'?'删除 ':'')+m.targets.map(p=>path.basename(p)).slice(0,3).join('、'),
  };
}
function createService(root,native=Native,options={}){
  // 预算上限放宽到 1GiB（原 256MiB 遇大素材/跨项目残留极易误拦，见 2026-12-03 实测）
  root=path.resolve(root);const maxBytes=1024*1024*1024,maxCount=50;
  const cache=cacheFor(root);
  const invalidateMeta=id=>{cache.delete(id);};
  const fmtMiB=n=>n>=1024*1024?(n/(1024*1024)).toFixed(1)+'MiB':Math.max(1,Math.round(n/1024))+'KiB';
  // 进度上报：只在「每完成一项」和「阶段切换」时调，节流放在这里而不是调用方，
  // 避免 4078 项 × 两轮 = 8000+ 次 IPC。见开发文档-243。
  const report=typeof options.report==='function'?options.report:()=>{};
  let lastReportAt=0,lastPhase='';
  const progress=(phase,done,total,force)=>{
    const now=Date.now();
    // 阶段切换、「首项」和「最后一项」必发，其余按 200ms 合并。
    // 最后一项必须发（done===total）：否则小规模操作整批都落在同一个 200ms 窗口里被合并成一条，
    // 进度条永远停在第一项的 0%——实测就是这样（开发文档-243）。
    const milestone=force||!done||(Number.isFinite(total)&&total>0&&done===total);
    if(!milestone&&phase===lastPhase&&now-lastReportAt<200)return;
    lastReportAt=now;lastPhase=phase;report(phase,done,total);
  };
  const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
  function real(p, dir) {
    const absolute = path.resolve(p);
    if (fs.lstatSync(absolute).isSymbolicLink()) throw fail('LINK_PATH', '链接或目录别名暂不能安全复制/恢复');
    const resolved = fs.realpathSync(absolute);
    if (key(resolved) !== key(absolute)) {
      let cur = absolute;
      while (cur && key(cur) !== key(path.dirname(cur))) {
        if (fs.lstatSync(cur).isSymbolicLink()) throw fail('LINK_PATH', '链接或目录别名暂不能安全复制/恢复');
        cur = path.dirname(cur);
      }
    }
    if (dir && !fs.statSync(resolved).isDirectory()) throw fail('NOT_DIRECTORY', '目标必须是已有目录');
    return resolved;
  }
  function observed(p){try{return native.snapshot(real(p));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
  // 删除专用：目标已经不存在不算失败。
  // 2026-11-05 实测：对一条已经删掉的路径再点一次删除，prepareDelete 的 real() 直接抛
  // 「ENOENT: no such file or directory, lstat ...」，界面上却显示成「删除未完成」，
  // 还附带「恢复记录已保留」这句与事实不符的通用文案 —— 用户以为删除失败，其实早就删掉了。
  // 删除是幂等操作：目标不在就等于已完成，应当刷新树让它消失，而不是报错。
  // 只放宽 ENOENT；链接、权限、占用等仍然照常失败，不能借这个口子吞掉真问题。
  function exists(p){try{fs.lstatSync(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
  function check(p,expected,dir=false){const now=observed(p);if(expected?!native.same(expected,now,dir):!!now)throw fail('STALE_OPERATION','复制/恢复对象已经变化：'+path.basename(p));return now;}
  function home(id){if(!uuid.test(String(id)))throw fail('INVALID_OPERATION','无效恢复记录');const folder=path.join(root,id);real(folder,true);return folder;}
  function append(id,event){invalidateMeta(id);const fd=fs.openSync(path.join(home(id),'events.jsonl'),'a');try{const b=Buffer.from(JSON.stringify({event,checksum:digest(event)})+'\n');for(let off=0;off<b.length;){const n=fs.writeSync(fd,b,off,b.length-off,null);if(!n)throw fail('EIO','恢复日志写入未推进');off+=n;}fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
  function load(id){const folder=home(id),file=path.join(folder,'manifest.json');if(fs.statSync(file).size>32*1024*1024)throw fail('RECOVERY_CORRUPT','恢复记录超限');const m=JSON.parse(fs.readFileSync(file,'utf8'));
    const {checksum,...body}=m;if(digest(body)!==checksum)throw fail('RECOVERY_CORRUPT','恢复清单校验不一致');
    if(m.schema!==1||m.id!==id||!['copy','delete'].includes(m.kind)||!Array.isArray(m.items)||m.items.length>10000||!Number.isFinite(m.reservedBytes)||m.reservedBytes<0||m.reservedBytes>maxBytes||!path.isAbsolute(m.project)||!inside(m.project,m.destDir))throw fail('RECOVERY_CORRUPT','恢复记录不可用');
    m.items.forEach((r,i)=>{if(r.index!==i||!inside(m.destDir,r.target)||key(m.destDir)===key(r.target)||!path.isAbsolute(r.source)||!['file','dir'].includes(r.sourceVersion?.kind)||!['ready','merge'].includes(r.state))throw fail('RECOVERY_CORRUPT','恢复项归属无效');});
    const eventsFile=path.join(folder,'events.jsonl');let text='';try{if(fs.statSync(eventsFile).size>64*1024*1024)throw fail('RECOVERY_CORRUPT','阶段日志超限');text=fs.readFileSync(eventsFile,'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}
    const lines=text.split('\n');if(lines.at(-1)!==''){m.truncated=true;lines.pop();}else lines.pop();
    for(const line of lines){const record=JSON.parse(line),e=record.event;if(!e||record.checksum!==digest(e))throw fail('RECOVERY_CORRUPT','阶段日志校验不一致');if(e.row!==undefined){const r=m.items[e.row];if(!r||!['ready','publishing','published','undoing','undone','merge','deleting','deleted','restoring','restored'].includes(e.state))throw fail('RECOVERY_CORRUPT','阶段项无效');for(const field of ['state','after','pending','undoPending','storedBefore','storedPayload'])if(Object.hasOwn(e,field))r[field]=e[field];}
      else if(e.phase)m.phase=e.phase;
    }return m;
  }
  function loadMeta(id){
    if(!uuid.test(String(id)))throw fail('INVALID_OPERATION','无效恢复记录');
    const folder=path.join(root,id);
    const dirStat=fs.lstatSync(folder);
    if(dirStat.isSymbolicLink()||!dirStat.isDirectory())throw fail('LINK_PATH','链接或目录别名暂不能安全复制/恢复');
    const mSig=fileStatSig(path.join(folder,'manifest.json'),false);
    const eSig=fileStatSig(path.join(folder,'events.jsonl'),true);
    const hit=cache.get(id);
    if(hit&&hit.mSig===mSig&&hit.eSig===eSig)return hit.meta;
    const m=load(id);
    const meta=buildMeta(m);
    cache.set(id,{mSig,eSig,meta});
    return meta;
  }
  function summaryFromMeta(meta){
    const temporaryPaths=meta.tempCandidates.length?meta.tempCandidates.filter(p=>fs.existsSync(p)):[];
    return {operationId:meta.id,kind:meta.kind,projectRoot:meta.project,targets:meta.targets,createdAt:meta.createdAt,phase:meta.truncated?'uncertain':meta.phase,bytes:meta.reservedBytes,published:meta.published,remaining:meta.remaining,temporaryPaths,label:meta.label,hasChanges:meta.published>0||temporaryPaths.length>0||['copying','deleting','partial','undo-partial'].includes(meta.phase)};
  }
  function stillNeedsBudgetSummary(phase,s){
    if(s.temporaryPaths.length)return true;
    if(phase==='undo-partial'||phase==='partial'||phase==='uncertain'||s.phase==='uncertain')return true;
    if(['preparing','prepared','copying','deleting','undoing','restoring'].includes(phase))return true;
    return false;
  }
  const ref=(id,i,kind)=>path.join(home(id),i+'.'+kind);
  function stored(id,r,kind){const file=ref(id,r.index,kind),expected=kind==='before'?r.storedBefore:r.storedPayload;const now=native.snapshot(real(file));if(!native.same(expected,now))throw fail('RECOVERY_CORRUPT','恢复副本已改变，未写入目标');return {file,version:now};}
  function event(m,r,data){append(m.id,{row:r.index,state:r.state,...data});Object.assign(r,data);}
  function validateProject(m,project){if(key(project)!==key(m.project))throw fail('PROJECT_CHANGED','恢复记录属于另一项目');real(project,true);real(m.destDir,true);}
  function summary(m,opts){const pendingStates=m.kind==='delete'?['deleting','deleted','restoring']:['published','undoing','publishing'];const published=m.items.filter(r=>pendingStates.includes(r.state)).length,remaining=m.items.filter(r=>!['undone','merge','restored'].includes(r.state)).length;
    const checkTemp=opts?.checkTemp||!isSettledWithoutTemp(m);
    const temporaryPaths=checkTemp?m.items.flatMap(r=>(m.kind==='delete'?['-restore.tmp']:['.tmp','-undo.tmp']).map(suffix=>path.join(path.dirname(r.target),'.myide-copy-'+m.id+'-'+r.index+suffix))).filter(p=>fs.existsSync(p)):[];
    return {operationId:m.id,kind:m.kind,projectRoot:m.project,targets:m.targets,createdAt:m.createdAt,phase:m.truncated?'uncertain':m.phase,bytes:m.reservedBytes,published,remaining,temporaryPaths,label:(m.kind==='delete'?'删除 ':'')+m.targets.map(p=>path.basename(p)).slice(0,3).join('、'),hasChanges:published>0||temporaryPaths.length>0||['copying','deleting','partial','undo-partial'].includes(m.phase)};}
  function list(project){if(!fs.existsSync(root))return [];real(root,true);const ids=fs.readdirSync(root).filter(n=>uuid.test(n));const present=new Set(ids);for(const k of cache.keys())if(!present.has(k))cache.delete(k);const entries=[];for(const id of ids){try{const meta=loadMeta(id);if(key(meta.project)===key(project))entries.push(summaryFromMeta(meta));}catch(e){entries.push({operationId:id,phase:'corrupt',label:'不可读取的恢复记录',error:String(e.message||e),projectRoot:project,remaining:1});}}return entries.sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));}
  /**
   * 供「恢复文件操作」弹窗使用：返回当前项目记录 + 其它项目仍占用全局预算的未完成记录 + 实时预算占用。
   * 2026-12-03 实测：begin() 跨项目汇总未完成预算，而 list(project) 只看当前项目，
   * 导致其它项目的一条 partial 记录（24.9MiB）在界面上完全不可见却能挡住新粘贴。
   */
  function listOverview(project){
    if(!fs.existsSync(root))return {records:[],otherUnfinished:[],budget:{count:0,maxCount,bytes:0,maxBytes,finishedCount:0,finishedBytes:0}};
    real(root,true);
    const ids=fs.readdirSync(root).filter(n=>uuid.test(n));
    const present=new Set(ids);for(const k of cache.keys())if(!present.has(k))cache.delete(k);
    const records=[],otherUnfinished=[];
    let count=0,bytes=0,finishedCount=0,finishedBytes=0;
    const want=project?key(project):null;
    for(const id of ids){
      try{
        const meta=loadMeta(id),s=summaryFromMeta(meta),needs=stillNeedsBudgetSummary(meta.phase,s),sameProject=want&&key(meta.project)===want;
        if(needs){count++;bytes+=meta.reservedBytes||0;}
        else{finishedCount++;finishedBytes+=meta.reservedBytes||0;}
        if(sameProject)records.push(s);
        else if(needs)otherUnfinished.push({...s,otherProject:true});
      }catch(e){
        count++;
        records.push({operationId:id,phase:'corrupt',label:'不可读取的恢复记录',error:String(e.message||e),projectRoot:project,remaining:1});
      }
    }
    const byTime=(a,b)=>(b.createdAt||0)-(a.createdAt||0);
    return {records:records.sort(byTime),otherUnfinished:otherUnfinished.sort(byTime),budget:{count,maxCount,bytes,maxBytes,finishedCount,finishedBytes}};
  }
  /**
   * 这条记录还需要占用预算吗？
   *
   * 为什么加这个（2026-11-03 用户报「多选删除删不掉」）：
   * 原来 begin() 把所有历史记录的 reservedBytes 全加进去算预算，可**已完成的记录
   * 根本不需要保留原字节备份** —— 那份备份只服务于「撤销」。实测用户机器上
   * 35 条记录全部是 complete 状态，却占满了 256MiB，导致之后每次删除/粘贴都报
   * RECOVERY_LIMIT，而 UI 上没有任何批量清理入口，用户完全没法自救。
   *
   * 判定用「还需要保留」而不是「是否完成」：撤销过的（undone）、纯 merge（没有
   * 新写入）都不需要，剩下的按 phase 判。
   */
  function stillNeedsBudget(m){
    const s=summary(m);
    return stillNeedsBudgetSummary(m.phase,s);
  }
  function begin(m){
    fs.mkdirSync(root,{recursive:true});real(root,true);
    const old=fs.readdirSync(root).filter(n=>uuid.test(n));
    const present=new Set(old);for(const k of cache.keys())if(!present.has(k))cache.delete(k);
    let used=0,count=0,otherCount=0,otherBytes=0;
    for(const id of old){
      let meta;
      try{meta=loadMeta(id);}catch{throw fail('RECOVERY_CORRUPT','已有恢复记录不可读取，请先导出或处理');}
      // 已完成的记录不计入预算，也不计入条数上限 —— 它们只是「撤销历史」，
      // 和「还能不能开始新操作」无关。若阶段本身已明确属于未完成，直接计入，免去多余磁盘探测。
      const needs=meta.truncated||NEEDS_BUDGET_PHASES.has(meta.phase)||(meta.tempCandidates.length>0&&meta.tempCandidates.some(p=>fs.existsSync(p)));
      if(!needs)continue;
      used+=meta.reservedBytes;count++;
      if(key(meta.project)!==key(m.project)){otherCount++;otherBytes+=meta.reservedBytes;}
    }
    if(count>=maxCount||used+m.reservedBytes>maxBytes){
      const otherHint=otherCount?`（含其它项目 ${otherCount} 条 / ${fmtMiB(otherBytes)}）`:'';
      throw fail('RECOVERY_LIMIT',`未完成的恢复记录已占 ${count} 条 / ${fmtMiB(used)}${otherHint}，本次需 ${fmtMiB(m.reservedBytes)}，超出 ${maxCount} 条 / 1GiB 预算，请在「恢复文件操作」中导出或清理`);
    }
    const serialized=JSON.stringify({...m,checksum:digest(m)});if(Buffer.byteLength(serialized)>32*1024*1024)throw fail('COPY_LIMIT','操作清单超过32MiB预算');
    const folder=path.join(root,m.id);fs.mkdirSync(folder);const fd=fs.openSync(path.join(folder,'manifest.json'),'wx',0o600);try{fs.writeFileSync(fd,serialized);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    invalidateMeta(m.id);
  }
  function prepare(project,sources,destDir){
    project=real(project,true);destDir=real(destDir,true);if(!inside(project,destDir))throw fail('OUTSIDE_PROJECT','粘贴目标不属于该项目');
    if(!Array.isArray(sources)||!sources.length||sources.length>10000)throw fail('COPY_LIMIT','复制来源为空或超过10000项');
    const srcs=[...new Map(sources.map(p=>{const s=real(p);return [key(s),s];})).values()].filter((s,_i,a)=>!a.some(other=>other!==s&&inside(other,s)));
    const targets=srcs.map(s=>path.join(destDir,path.basename(s)));if(new Set(targets.map(key)).size!==targets.length)throw fail('DEST_CONFLICT','多个来源具有同一目标名称，请分开复制并逐次确认');
    // 三种情况混在一句话里，用户看不出自己错在哪（2026-11-03 用户截图里
    // 这条「目标不能位于源内，也不能复制恢复存储自身」就是他撞上的）。
    // 拆开说：粘贴到源所在目录 = 复制到原地，这是最常见也最容易自己改的一种。
    if(srcs.some(s=>key(path.dirname(s))===key(destDir)))throw fail('INVALID_TARGET','源文件已经在这个目录里，粘贴到原地不会有新文件；请选择别的目标目录');
    if(srcs.some(s=>inside(s,destDir)))throw fail('INVALID_TARGET','不能把文件夹粘贴到它自己或它的子目录里');
    if(srcs.some(s=>inside(s,root)||inside(root,s))||targets.some(t=>inside(root,t)||inside(t,root)))throw fail('INVALID_TARGET','恢复存储目录不能作为复制来源或目标');
    const items=[];let reservedBytes=0;
    function walk(source,target){if(items.length>=10000)throw fail('COPY_LIMIT','复制超过10000项');validateName(path.basename(source));const sourceVersion=native.snapshot(source),before=observed(target);
      if(before&&before.kind!==sourceVersion.kind)throw fail('DEST_CONFLICT','文件与文件夹类型冲突，未覆盖：'+path.basename(target));
      if(before?.kind==='file'&&fs.statSync(target).nlink>1)throw fail('MULTIPLE_LINKS','目标有多个硬链接，暂不能安全覆盖');
      if(before?.kind==='file'&&(before.attributes&1))throw fail('EACCES','目标为只读，未覆盖');
      if(before?.kind==='dir'&&sourceVersion.streams.length)throw fail('UNSUPPORTED_METADATA','含目录数据流的merge尚不能安全恢复，未复制');
      const children=sourceVersion.kind==='dir'?fs.readdirSync(source).sort():null;
      reservedBytes+=before?.kind==='file'?before.bytes:0;reservedBytes+=before?.kind==='dir'?0:sourceVersion.bytes;
      if(reservedBytes>maxBytes)throw fail('COPY_LIMIT','本次原字节恢复/复制负载超过1GiB预算');
      const row={index:items.length,source,target,sourceVersion,before,children,state:before?.kind==='dir'?'merge':'ready'};items.push(row);
      // 扫描本身在大目录上也要几秒，先让用户看到「正在统计」，否则确认框弹出前全是空白。
      progress('scanning',items.length,0);
      if(children)for(const name of children)walk(path.join(source,name),path.join(target,name));
    }
    for(let i=0;i<srcs.length;i++)walk(srcs[i],targets[i]);
    const id=randomUUID();
    const m={schema:1,kind:'copy',id,project,destDir,targets,sources:srcs,createdAt:Date.now(),reservedBytes,items,phase:'preparing'};
    begin(m);
    try{
      // 这一轮叫「备份」：删/覆盖之前把原字节整份复制进恢复目录，最耗时也最没存在感。
      const total=items.filter(r=>r.state!=='merge').length;
      let done=0;progress('backup',0,total,true);
      for(const r of items){
        if(r.state==='merge')continue;
        if(r.before){if(items.length>1)check(r.target,r.before);const storedBefore=native.clone(r.target,ref(id,r.index,'before'),r.before);check(r.target,r.before);event(m,r,{storedBefore});}
        if(items.length>1||r.before)check(r.source,r.sourceVersion,r.sourceVersion.kind==='dir');
        const storedPayload=native.clone(r.source,ref(id,r.index,'payload'),r.sourceVersion);check(r.source,r.sourceVersion,r.sourceVersion.kind==='dir');event(m,r,{storedPayload});
        progress('backup',++done,total);
      }
      append(id,{phase:'prepared'});m.phase='prepared';return {...summary(m),ok:true,conflicts:items.filter(r=>r.before?.kind==='file').map(r=>path.relative(destDir,r.target)),items:items.length};
    }catch(e){append(id,{phase:'prepare-failed'});return {...summary(m),error:String(e.message||e),errorCode:e.code||'COPY_FAILED',operationId:id};}
  }
  function recover(m){
    if(m.truncated)throw fail('RECOVERY_UNCERTAIN','阶段日志尾部未完整持久化，请先导出核对');
    m.uncertain=[];
    for(const r of m.items){
      if(r.state==='publishing'){
        const now=observed(r.target);
        const matchContent=native.contentCompatible?native.contentCompatible(r.pending,now):native.contentSame(now,r.pending);
        const matchAttrs=native.attrsCompatible?native.attrsCompatible(r.pending.attributes,now.attributes):now.attributes===r.pending.attributes;
        const matchSec=native.securityCompatible?native.securityCompatible(r.pending.security,now.security):now.security===r.pending.security;
        const matchTime=native.timeCompatible?native.timeCompatible(r.pending,now):(Math.abs(now.mtime-r.pending.mtime)<1&&Math.abs(now.birth-r.pending.birth)<1);
        if(now&&r.pending&&now.identity===r.pending.identity&&matchContent&&matchAttrs&&matchSec&&(now.kind==='dir'||matchTime))event(m,r,{state:'published',after:now});
        else{
          const temporary=path.join(path.dirname(r.target),'.myide-copy-'+m.id+'-'+r.index+'.tmp'),tmp=observed(temporary);
          if(tmp&&native.same(tmp,r.pending)&&(r.before?native.same(now,r.before,r.before.kind==='dir'):!now)){
            native.remove(temporary,attrs=>{const current=native.snapshot(temporary);if(!native.same(attrs==null?tmp:{...tmp,attributes:attrs},current,attrs!=null))throw fail('STALE_OPERATION','暂存项已变化');});event(m,r,{state:'ready'});
          }else m.uncertain.push(r.target);
        }
      }else if(r.state==='undoing'){
        const now=observed(r.target);
        const matchContent=r.before&&now&&(native.contentCompatible?native.contentCompatible(r.before,now):native.contentSame(now,r.before));
        const matchAttrs=r.before&&now&&(native.attrsCompatible?native.attrsCompatible(r.before.attributes,now.attributes):now.attributes===r.before.attributes);
        const matchSec=r.before&&now&&(native.securityCompatible?native.securityCompatible(r.before.security,now.security):now.security===r.before.security);
        if(r.before&&now&&r.undoPending&&now.identity===r.undoPending.identity&&matchContent&&matchAttrs&&matchSec)event(m,r,{state:'undone'});
        else if(!r.before&&!now)event(m,r,{state:'undone'});
        else if(now&&native.same(r.after,now,r.after.kind==='dir'))event(m,r,{state:'published'});
        else m.uncertain.push(r.target);
      }else if(r.state==='ready'&&['copying','partial','undo-partial'].includes(m.phase)){
        const now=observed(r.target);
        if(r.before?!native.same(now,r.before,r.before.kind==='dir'):!!now)m.uncertain.push(r.target);
      }
    }
  }
  function commit(project,id,overwrite){const m=load(id);if(m.kind!=='copy')throw fail('INVALID_OPERATION','此记录不是复制操作');validateProject(m,project);recover(m);
    if(m.uncertain.length)throw fail('RECOVERY_UNCERTAIN','发布结果无法核对，请撤销已完成部分或导出原副本');
    if(['complete','undone'].includes(m.phase))return {...summary(m),ok:m.phase==='complete',noop:true};
    if(m.phase!=='prepared')throw fail('INVALID_OPERATION','此记录不能继续复制，请撤销已完成部分或导出');
    if(!overwrite&&m.items.some(r=>r.before?.kind==='file'))return {...summary(m),conflict:true,error:'存在同名文件，尚未批准覆盖',errorCode:'DEST_CONFLICT'};
    // 全部预条件和备份先核对，确认等待中源/目标变化不会变成新的覆盖授权。
    let firstPayload=null;
    for(let i=0;i<m.items.length;i++){const r=m.items[i];check(r.source,r.sourceVersion,r.sourceVersion.kind==='dir');if(r.children&&JSON.stringify(fs.readdirSync(r.source).sort())!==JSON.stringify(r.children))throw fail('STALE_OPERATION','源目录后代已变化');check(r.target,r.before,r.before?.kind==='dir');if(r.state!=='merge'){const p=stored(id,r,'payload');if(i===0)firstPayload=p;if(r.before)stored(id,r,'before');}}
    append(id,{phase:'copying'});m.phase='copying';let failure;
    const publishTotal=m.items.filter(r=>r.state!=='merge').length;let publishDone=0;
    progress('copy',0,publishTotal,true);
    for(let i=0;i<m.items.length;i++){const r=m.items[i];if(r.state==='merge')continue;const temporary=path.join(path.dirname(r.target),'.myide-copy-'+id+'-'+r.index+'.tmp');
      try{
        real(path.dirname(r.target),true);if(i>0)check(r.target,r.before);const payload=(i===0&&firstPayload)?firstPayload:stored(id,r,'payload');
        const meta={...r.sourceVersion,security:r.before?.security||r.sourceVersion.security,birth:r.before?.birth||r.sourceVersion.birth};
        let pending;
        if(!r.before){
          pending=native.clone(payload.file,temporary,payload.version,meta,undefined);
        }else{
          native.clone(payload.file,temporary,payload.version,meta);
          native.setMetadata(temporary,meta);
          pending=native.snapshot(temporary);
        }
        check(r.target,r.before);event(m,r,{state:'publishing',pending});
        native.publish(temporary,r.target,!!r.before);event(m,r,{state:'published',after:native.snapshot(r.target)});
      }catch(e){failure=e;break;}
      progress('copy',++publishDone,publishTotal);
    }
    // 子文件发布会改变新目录时间；这里记录最终对象，undo目录只允许移除本次仍为空的身份。
    for(const r of m.items.filter(r=>r.state==='published'&&r.sourceVersion.kind==='dir'))try{event(m,r,{after:native.snapshot(r.target)});}catch(e){failure=failure||e;}
    append(id,{phase:failure?'partial':'complete'});m.phase=failure?'partial':'complete';
    return {...summary(m),ok:!failure,partial:!!failure,changedPaths:m.items.filter(r=>['published','publishing'].includes(r.state)).map(r=>r.target),error:failure&&String(failure.message||failure),errorCode:failure?.code,target:m.targets.length===1?m.targets[0]:undefined};
  }
  function undo(project,id){const m=load(id);if(m.kind!=='copy')throw fail('INVALID_OPERATION','此记录不是复制操作');validateProject(m,project);recover(m);const errors=m.uncertain.map(p=>'结果无法核对，已保留：'+p),changedPaths=[];
    for(const r of [...m.items].reverse()){if(r.state==='undone'||r.state==='merge'||r.state==='ready')continue;if(r.state!=='published'){errors.push(r.target);continue;}
      const temporary=path.join(path.dirname(r.target),'.myide-copy-'+id+'-'+r.index+'-undo.tmp');
      try{
        real(path.dirname(r.target),true);check(r.target,r.after,r.after.kind==='dir');
        if(r.before){const backup=stored(id,r,'before');native.clone(backup.file,temporary,backup.version,r.before);native.setMetadata(temporary,r.before);const undoPending=native.snapshot(temporary);check(r.target,r.after);event(m,r,{state:'undoing',undoPending});native.publish(temporary,r.target,true);
          const restored=native.snapshot(r.target);
          const matchContent=native.contentCompatible?native.contentCompatible(r.before,restored):native.contentSame(restored,r.before);
          const matchAttrs=native.attrsCompatible?native.attrsCompatible(r.before.attributes,restored.attributes):restored.attributes===r.before.attributes;
          const matchSec=native.securityCompatible?native.securityCompatible(r.before.security,restored.security):restored.security===r.before.security;
          if(!matchContent||!matchAttrs||!matchSec)throw fail('RECOVERY_UNCERTAIN','原内容已发布但元数据核对失败');
        }else{
          if(r.after.kind==='dir'&&fs.readdirSync(r.target).length)throw fail('STALE_OPERATION','新目录中有后来内容，未删除');
          event(m,r,{state:'undoing'});
          native.remove(r.target,attrs=>{const now=native.snapshot(r.target);const expected=attrs==null?r.after:{...r.after,attributes:attrs};if(!native.same(expected,now,r.after.kind==='dir'||attrs!=null))throw fail('STALE_OPERATION','副本已经变化，未删除');if(now.kind==='dir'&&fs.readdirSync(r.target).length)throw fail('STALE_OPERATION','目录中有后来内容');});
        }
        event(m,r,{state:'undone'});changedPaths.push(r.target);
      }catch(e){errors.push(path.basename(r.target)+'：'+String(e.message||e));}
    }
    const residual=summary(m,{checkTemp:true}).temporaryPaths;
    if(residual.length)errors.push('暂存项无法确认安全删除，已保留：'+residual.join('、'));
    const remaining=m.items.some(r=>['published','publishing','undoing'].includes(r.state))||residual.length>0||m.uncertain.length>0;append(id,{phase:remaining?'undo-partial':'undone'});m.phase=remaining?'undo-partial':'undone';
    return {...summary(m),ok:!remaining,partial:remaining,changedPaths,error:errors.join('；'),errorCode:remaining?'STALE_OPERATION':undefined};
  }
  function prepareDelete(project,sources){
    project=real(project,true);
    if(!Array.isArray(sources)||!sources.length||sources.length>10000)throw fail('COPY_LIMIT','删除选择为空或超过10000项');
    // 已经不在磁盘上的路径先摘掉：删除是幂等的，目标没了就是「已经删掉了」。
    // 剩下一个都没有时直接返回成功，让调用方刷新树把陈旧条目清掉
    // （见 exists() 上的实测说明）。全部消失 = 无需备份、无需恢复记录。
    const present=sources.filter(p=>exists(p)),gone=sources.length-present.length;
    if(!present.length)return {ok:true,items:0,targets:[],sources:[],changedPaths:sources.slice(),alreadyGone:gone};
    const selected=[...new Map(present.map(p=>{const s=real(p);return [key(s),s];})).values()].filter((s,_i,a)=>!a.some(other=>other!==s&&inside(other,s)));
    if(selected.some(p=>!inside(project,p)||key(project)===key(p)||inside(p,root)||inside(root,p)))throw fail('OUTSIDE_PROJECT','只能删除项目子项，不能删除项目根或恢复存储');
    const items=[],parents={},projectVersion=native.snapshot(project);let reservedBytes=0;
    for(const p of selected)for(let parent=path.dirname(p);key(parent)!==key(project);parent=path.dirname(parent))if(!parents[parent])parents[parent]=native.snapshot(real(parent,true));
    function walk(source){validateName(path.basename(source));if(items.length>=10000)throw fail('COPY_LIMIT','删除超过10000项，可选择系统回收站');
      const before=native.snapshot(source);if(before.kind==='file'&&fs.statSync(source).nlink>1)throw fail('MULTIPLE_LINKS','硬链接暂不能保全链接关系，可选择系统回收站');reservedBytes+=before.bytes;
      if(reservedBytes>maxBytes)throw fail('COPY_LIMIT','原字节恢复超过1GiB预算，尚未删除；可选择系统回收站');
      const children=before.kind==='dir'?fs.readdirSync(source).sort():null;
      items.push({index:items.length,source,target:source,sourceVersion:before,before,children,state:'ready'});
      progress('scanning',items.length,0);
      if(children)for(const child of children)walk(path.join(source,child));
    }
    progress('scanning',0,0,true);
    selected.forEach(walk);
    const m={schema:1,kind:'delete',id:randomUUID(),project,projectVersion,parents,destDir:project,targets:selected,sources:selected,createdAt:Date.now(),reservedBytes,items,phase:'preparing'};begin(m);
    try{
      // 删除前必须先整份备份原字节，4078 项实测这一步就占了大半时间（开发文档-243）。
      let done=0;progress('backup',0,items.length,true);
      for(const r of items){check(r.source,r.before,r.before.kind==='dir');const storedBefore=native.clone(r.source,ref(m.id,r.index,'before'),r.before);check(r.source,r.before,r.before.kind==='dir');event(m,r,{storedBefore});progress('backup',++done,items.length);}
      append(m.id,{phase:'prepared'});m.phase='prepared';
      // alreadyGone 只是如实回报「这些路径本来就不在了」，让调用方把它们一并当作已删除刷新掉；
      // 它不改变本次删除的成功语义。
      return {...summary(m),ok:true,items:items.length,alreadyGone:gone,changedPaths:selected};
    }catch(e){append(m.id,{phase:'prepare-failed'});m.phase='prepare-failed';return {...summary(m),error:String(e.message||e),errorCode:e.code||'DELETE_FAILED'};}
  }
  function deletion(project,id){const m=load(id);if(m.kind!=='delete')throw fail('INVALID_OPERATION','此记录不是删除操作');validateProject(m,project);
    if(!m.projectVersion||!m.parents||m.items.some(r=>key(r.source)!==key(r.target)||!r.before))throw fail('RECOVERY_CORRUPT','删除记录归属不完整');
    check(m.project,m.projectVersion,true);return m;
  }
  function trashPlan(project,sources){
    project=real(project,true);if(!Array.isArray(sources)||!sources.length||sources.length>10000)throw fail('COPY_LIMIT','回收站选择为空或超过10000项');
    // 同 prepareDelete：已经不在磁盘上的路径不算失败（删除/移走都是幂等操作）。
    const present=sources.filter(p=>exists(p)),gone=sources.length-present.length;
    if(!present.length)return {ok:true,projectRoot:project,targets:[],projectIdentity:null,versions:[],alreadyGone:gone,changedPaths:sources.slice()};
    const targets=[...new Map(present.map(p=>{const s=real(p);return [key(s),s];})).values()].filter((s,_i,a)=>!a.some(other=>other!==s&&inside(other,s)));
    if(targets.some(p=>!inside(project,p)||key(project)===key(p)||inside(p,root)||inside(root,p)))throw fail('OUTSIDE_PROJECT','只能移走项目子项，不能移走项目根或恢复存储');
    const identity=p=>{const st=fs.lstatSync(p,{bigint:true});return [st.dev.toString(),st.ino.toString()];};
    progress('scanning',0,0,true);
    const versions=targets.map(source=>{validateName(path.basename(source));const hash=createHash('sha256');let count=0;
      function walk(p,rel){if(++count>1000000)throw fail('COPY_LIMIT','系统回收站版本检查超过百万项，未执行');const s=fs.lstatSync(p,{bigint:true});if(s.isSymbolicLink()||!s.isFile()&&!s.isDirectory())throw fail('LINK_PATH','链接和特殊对象尚未验证回收站范围，未执行');
        hash.update(JSON.stringify([rel,s.dev.toString(),s.ino.toString(),s.mode.toString(),s.size.toString(),s.mtimeNs.toString(),s.ctimeNs.toString(),s.nlink.toString()]));progress('scanning',count,0);if(s.isDirectory())for(const name of fs.readdirSync(p).sort())walk(path.join(p,name),rel+'/'+name);
      }walk(source,'');return {path:source,hash:hash.digest('hex'),count};
    });
    return {ok:true,projectRoot:project,targets,projectIdentity:identity(project),versions};
  }
  function validateTrash(project,plan){if(!plan||key(project)!==key(plan.projectRoot)||!Array.isArray(plan.versions))throw fail('PROJECT_CHANGED','回收站操作归属无效');const now=trashPlan(project,plan.targets);
    if(JSON.stringify(now.projectIdentity)!==JSON.stringify(plan.projectIdentity)||JSON.stringify(now.versions)!==JSON.stringify(plan.versions))throw fail('STALE_OPERATION','确认等待中删除对象已变化，未移到回收站');return now;
  }
  function parentGuard(m,r,itemMap){
    for(let parent=path.dirname(r.target);key(parent)!==key(m.project);parent=path.dirname(parent)){
      real(parent,true);const pk=key(parent),item=itemMap?itemMap.get(pk):m.items.find(it=>key(it.target)===pk);
      if(item){if(!['ready','deleting','restored'].includes(item.state))throw fail('DEST_CONFLICT','原父目录尚未恢复，未写入同名新目录');check(parent,item.state==='restored'?item.after:item.before,true);}
      else{if(!m.parents[parent])throw fail('RECOVERY_CORRUPT','父目录归属缺失');check(parent,m.parents[parent],true);}
    }
  }
  function removeVerified(file,version){native.remove(file,attrs=>{const now=native.snapshot(file),expected=attrs==null?version:{...version,attributes:attrs};if(!native.same(expected,now,version.kind==='dir'||attrs!=null))throw fail('STALE_OPERATION','删除对象已变化，已保留');if(now.kind==='dir'&&fs.readdirSync(file).length)throw fail('STALE_OPERATION','目录有后来内容，已保留');});}
  function recoverDelete(m){
    if(m.truncated)throw fail('RECOVERY_UNCERTAIN','阶段日志尾部截断，请先导出核对');m.uncertain=[];
    for(const r of m.items)try{
      if(r.state==='deleting'){
        const now=observed(r.target);if(!now)event(m,r,{state:'deleted'});
        else if(native.same(now,r.before,r.before.kind==='dir'))event(m,r,{state:'ready'});
        else m.uncertain.push(r.target);
      }else if(r.state==='restoring'){
        const now=observed(r.target);
        const matchContent=now&&(native.contentCompatible?native.contentCompatible(r.before,now):native.contentSame(now,r.before));
        const matchAttrs=now&&(native.attrsCompatible?native.attrsCompatible(r.before.attributes,now.attributes):now.attributes===r.before.attributes);
        const matchSec=now&&(native.securityCompatible?native.securityCompatible(r.before.security,now.security):now.security===r.before.security);
        const matchTime=now&&(native.timeCompatible?native.timeCompatible(r.before,now):(Math.abs(now.birth-r.before.birth)<1&&Math.abs(now.mtime-r.before.mtime)<1));
        if(now&&r.pending&&now.identity===r.pending.identity&&matchContent&&matchSec&&matchAttrs&&(now.kind==='dir'||matchTime))event(m,r,{state:'restored',after:now});
        else{const tmp=path.join(path.dirname(r.target),'.myide-copy-'+m.id+'-'+r.index+'-restore.tmp'),version=observed(tmp);
          if(version&&native.same(version,r.pending)){removeVerified(tmp,version);event(m,r,{state:'deleted'});}else m.uncertain.push(r.target);
        }
      }
    }catch(e){m.uncertain.push(r.target+'：'+String(e.message||e));}
  }
  function commitDelete(project,id){const m=deletion(project,id);if(m.phase!=='prepared')throw fail('INVALID_OPERATION','此记录不能继续删除，请恢复已完成部分或导出');
    const itemMap=new Map(m.items.map(it=>[key(it.target),it]));
    let verifyDone=0;progress('verifying',0,m.items.length,true);
    for(const r of m.items){parentGuard(m,r,itemMap);check(r.target,r.before,r.before.kind==='dir');if(r.children&&JSON.stringify(fs.readdirSync(r.target).sort())!==JSON.stringify(r.children))throw fail('STALE_OPERATION','确认等待中目录后代已变化，未删除');stored(id,r,'before');progress('verifying',++verifyDone,m.items.length);}
    append(id,{phase:'deleting'});m.phase='deleting';let failure;
    const deleteTotal=m.items.filter(r=>['ready','deleting','deleted'].includes(r.state)).length;let deleteDone=0;
    progress('delete',0,deleteTotal,true);
    for(const r of [...m.items].reverse())try{parentGuard(m,r,itemMap);check(r.target,r.before,r.before.kind==='dir');if(r.before.kind==='dir'&&fs.readdirSync(r.target).length)throw fail('STALE_OPERATION','目录有后来内容，未删除');event(m,r,{state:'deleting'});removeVerified(r.target,r.before);event(m,r,{state:'deleted'});progress('delete',++deleteDone,deleteTotal);}catch(e){failure=e;
      // 回执失败不等于没有副作用；只有原对象仍为准备版本，才能把该项确认为未删除。
      if(r.state==='deleting')try{const now=observed(r.target);if(native.same(now,r.before,r.before.kind==='dir'))event(m,r,{state:'ready'});}catch{}
      break;
    }
    // 完成阶段刷盘失败也必须带回可能已删范围，让编辑器与持久恢复入口继续保住输入。
    try{append(id,{phase:failure?'partial':'complete'});}catch(e){failure=failure||e;}m.phase=failure?'partial':'complete';
    return {...summary(m),ok:!failure,partial:!!failure,changedPaths:m.items.filter(r=>['deleted','deleting'].includes(r.state)).map(r=>r.target),error:failure&&String(failure.message||failure),errorCode:failure?.code};
  }
  function undoDelete(project,id){const m=deletion(project,id);recoverDelete(m);const errors=m.uncertain.map(p=>'结果无法核对，已保留：'+p),changedPaths=[];
    const itemMap=new Map(m.items.map(it=>[key(it.target),it]));
    {const restoreTotal=m.items.filter(r=>!['ready','restored'].includes(r.state)).length;let restoreDone=0;progress('restore',0,restoreTotal,true);
    for(const r of m.items){if(['ready','restored'].includes(r.state))continue;if(r.state!=='deleted'){errors.push(r.target);continue;}
      const tmp=path.join(path.dirname(r.target),'.myide-copy-'+id+'-'+r.index+'-restore.tmp');
      try{parentGuard(m,r,itemMap);check(r.target,null);const backup=stored(id,r,'before');native.clone(backup.file,tmp,backup.version,r.before);native.setMetadata(tmp,r.before);const pending=native.snapshot(tmp);check(r.target,null);event(m,r,{state:'restoring',pending});native.publish(tmp,r.target,false);
        const after=native.snapshot(r.target);
        const matchContent=native.contentCompatible?native.contentCompatible(r.before,after):native.contentSame(after,r.before);
        const matchAttrs=native.attrsCompatible?native.attrsCompatible(r.before.attributes,after.attributes):after.attributes===r.before.attributes;
        const matchSec=native.securityCompatible?native.securityCompatible(r.before.security,after.security):after.security===r.before.security;
        if(!matchContent||!matchSec||!matchAttrs)throw fail('RECOVERY_UNCERTAIN','原内容已恢复但元数据无法核对');event(m,r,{state:'restored',after});changedPaths.push(r.target);
      }catch(e){if(r.state==='restoring')changedPaths.push(r.target);errors.push(path.basename(r.target)+'：'+String(e.message||e));}
      progress('restore',++restoreDone,restoreTotal);
    }
    const residual=summary(m,{checkTemp:true}).temporaryPaths;if(residual.length)errors.push('暂存项已保留：'+residual.join('、'));
    let remaining=m.items.some(r=>['deleted','deleting','restoring'].includes(r.state))||m.uncertain.length>0||residual.length>0;
    try{append(id,{phase:remaining?'undo-partial':'undone'});}catch(e){remaining=true;errors.push('恢复阶段日志未确认：'+String(e.message||e));}
    m.phase=remaining?'undo-partial':'undone';return {...summary(m),ok:!remaining,partial:remaining,changedPaths,error:errors.join('；'),errorCode:remaining?'STALE_OPERATION':undefined};}
  }
  function exportRecovery(project,id,destDir){const m=load(id);if(key(project)!==key(m.project))throw fail('PROJECT_CHANGED','导出归属不匹配');destDir=real(destDir,true);const folder=path.join(destDir,'MyIDE恢复-'+id.slice(0,8));fs.mkdirSync(folder);
    const outputs=[],dirs=[];try{for(const r of m.items){if(!r.storedBefore&&!r.storedPayload)continue;const kind=r.storedBefore?'before':'payload',source=stored(id,r,kind),target=path.join(folder,path.relative(m.destDir,r.target));fs.mkdirSync(path.dirname(target),{recursive:true});if(source.version.kind==='dir'){native.clone(source.file,target,source.version,r.sourceVersion);dirs.push({target,meta:r.sourceVersion});}else{native.clone(source.file,target,source.version,r.before||r.sourceVersion);outputs.push(target);}}
      for(const d of dirs.reverse())native.setMetadata(d.target,d.meta,true);
      return {ok:true,path:folder,files:outputs.length};
    }catch(e){return {error:'导出未完成，已生成部分保留在 '+folder+'：'+String(e.message||e),errorCode:e.code||'EXPORT_FAILED',partial:true,path:folder,files:outputs.length};}
  }
  function removeJournalFolder(folder){
    function validate(dir){real(dir,true);for(const name of fs.readdirSync(dir)){const p=path.join(dir,name),s=fs.lstatSync(p);if(s.isSymbolicLink()||s.isFile()&&s.nlink>1)throw fail('LINK_PATH','恢复目录含链接，未清理');if(s.isDirectory())validate(p);}}
    validate(folder);
    // 备份副本会原样保留源文件的只读属性（这是保真的必要行为），而 rmSync 删不掉只读文件：
    // 直接删会抛 EPERM「Permission denied」，用户点「清理记录」就失败。
    // 清理的对象是本应用自己写的恢复缓存，先摘掉只读位再删是安全的（2026-11-05 实测）。
    try{fs.rmSync(folder,{recursive:true,force:true,maxRetries:5,retryDelay:50});}
    catch(error){if(!['EPERM','EACCES','EBUSY'].includes(error.code))throw error;
      function unseal(dir){for(const name of fs.readdirSync(dir)){const p=path.join(dir,name);let s;try{s=fs.lstatSync(p);}catch{continue;}if(s.isDirectory())unseal(p);else if(s.isFile())try{fs.chmodSync(p,0o666);}catch{}}}
      unseal(folder);fs.rmSync(folder,{recursive:true,force:true,maxRetries:5,retryDelay:50});}
  }
  function clear(project,id){
    const folder=home(id);
    invalidateMeta(id);
    let m;
    try{m=load(id);}
    catch(e){
      if(e?.code==='RECOVERY_CORRUPT'||e instanceof SyntaxError){
        real(project,true);
        removeJournalFolder(folder);
        return {ok:true,clearedCorrupt:true};
      }
      throw e;
    }
    if(key(project)!==key(m.project))throw fail('PROJECT_CHANGED','清理归属不匹配');
    if(summary(m,{checkTemp:true}).temporaryPaths.length)throw fail('RECOVERY_UNCERTAIN','项目中仍有保留的暂存项，请先按记录中的完整路径核对处理；恢复来源未清理');
    removeJournalFolder(folder);
    return {ok:true};
  }
  /**
   * 批量清理「已完成、不再需要保留原字节」的记录。
   *
   * 为什么需要：RECOVERY_LIMIT 的提示让用户「清理旧记录」，但原来只能一条条点
   * 「清理记录」，35 条要点 35 次。用户实测就是卡在这里（2026-11-03）。
   *
   * 安全边界：只清 stillNeedsBudget() === false 的；有任何暂存项残留、
   * 未完成、部分完成的记录一律跳过并如实回报数量 —— 那些是用户可能需要
   * 核对的数据，不能替他决定删掉。
   */
  function clearFinished(project){
    if(!fs.existsSync(root))return {ok:true,cleared:0,kept:0};
    real(root,true);
    const want=project?key(project):null;
    let cleared=0,kept=0,freed=0;
    for(const id of fs.readdirSync(root).filter(n=>uuid.test(n))){
      let meta;try{meta=loadMeta(id);}catch{kept++;continue;}
      if(want&&key(meta.project)!==want){kept++;continue;}
      if(stillNeedsBudgetSummary(meta.phase,summaryFromMeta(meta))){kept++;continue;}
      try{const r=clear(meta.project,id);if(r?.ok){cleared++;freed+=meta.reservedBytes;}}catch{kept++;}
    }
    return {ok:true,cleared,kept,freedBytes:freed};
  }
  function ranges(project,id){const meta=loadMeta(id);validateProject(meta,project);return [meta.destDir,...meta.sources];}
  return {prepare,commit,undo,prepareDelete,commitDelete,undoDelete,trashPlan,validateTrash,list,listOverview,exportRecovery,clear,clearFinished,stillNeedsBudget,ranges,location:home};
}
function warmup(root){
  if(!root||!fs.existsSync(root))return;
  try{createService(root).listOverview(null);}catch{}
}
module.exports={createService,warmup};
