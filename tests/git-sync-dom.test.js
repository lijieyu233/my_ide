const fs=require('fs'),path=require('path'),assert=require('assert/strict'),{JSDOM}=require('jsdom');
let passed=0;const tick=()=>new Promise(r=>setTimeout(r,0));
function fixture(){
 const html=fs.readFileSync(path.join(__dirname,'../renderer/index.html'),'utf8'),dom=new JSDOM(html,{url:'https://git.test',runScripts:'outside-only'}),w=dom.window,calls=[];
 w.MI={toast(){},copyText(){}};w.App={updateStatusbar(){},showTool(){},getTool:()=> 'git'};
 w.Viewer={openTabs:[]};w.Tree={setGitStatus(){}};w.Modal={show(){},hide(){},confirm:async()=>false};
 w.myIDE={readFile:async()=>({error:'missing'}),writeFile:async()=>({ok:true}),git:new Proxy({status:async()=>({isRepo:true,branch:'dev',root:'C:/repo',changed:[],completeness:'complete'}),pull:async(p,o)=>{calls.push({p,o});return {ok:true,upToDate:true,target:'origin/dev'};},aheadBehind:async()=>({branch:'dev',ahead:0,behind:0,remote:'origin'}),opState:async()=>({state:'NORMAL'}),conflicts:async()=>({files:[]})},{get:(t,k)=>t[k]||(async()=>({ok:true}))})};
 w.eval(fs.readFileSync(path.join(__dirname,'../renderer/git-panel.js'),'utf8'));w.GitPanel.rootDir='C:/repo';
 return {w,dom,calls,close:()=>w.close()};
}
async function test(name,fn){const f=fixture();try{await f.w.GitPanel.refresh();await fn(f);passed++;console.log('ok '+name);}finally{f.close();}}
(async()=>{
 await test('一键拉取默认安全策略，结果和目标持续可见',async({w,calls})=>{w.document.getElementById('cd-pull').click();await tick();await tick();assert.equal(calls.length,1);assert.equal(calls[0].o.strategy,'ff');const box=w.document.getElementById('cd-sync-status');assert.equal(box.parentElement?.id,'message-overlay');assert(box.textContent.includes('已经是最新代码'));assert(box.textContent.includes('origin/dev'));box.querySelector('.git-sync-close')?.click();assert(box.hidden);});
 await test('九个工具保留名称，高频五项直出且低频操作与忽略设置进入菜单',async({w})=>{const buttons=[...w.document.querySelectorAll('.git-cp-bar > .vt-btn')];assert.equal(buttons.length,9);assert(buttons.every(b=>b.querySelector('svg')&&b.textContent.trim()));assert.equal(w.document.getElementById('cd-remote').textContent,'远程设置');assert.equal(buttons.filter(b=>!b.hidden).length,5);w.document.getElementById('cd-tools-more').click();const items=[...w.document.querySelectorAll('#git-float-menu .ctx-item')];assert.equal(items.length,5);assert(items.some(i=>i.textContent.includes('忽略设置')));});
 await test('拒绝Promise后恢复按钮，保留可复制错误并可重试',async({w,calls})=>{w.myIDE.git.pull=async()=>{throw Error('TLS https://user:secret@host/repo');};await w.GitPanel.doPull();const box=w.document.getElementById('cd-sync-status');assert.equal(box.dataset.kind,'error');assert(!box.textContent.includes('secret'));assert(box.querySelector('details'));assert(!w.document.getElementById('cd-pull').disabled);w.myIDE.git.pull=async()=>{calls.push('retry');return{ok:true};};[...box.querySelectorAll('button')].find(b=>b.textContent==='重试拉取').click();await tick();await tick();assert(calls.includes('retry'));});
 await test('双击在途只发一次；切项目丢弃旧结果',async({w,calls})=>{let finish;w.myIDE.git.pull=()=>{calls.push('pending');return new Promise(r=>finish=r);};const p=w.GitPanel.doPull();await w.GitPanel.doPull();assert.equal(calls.length,1);assert(w.document.getElementById('cd-pull').disabled);w.GitPanel.rootDir='C:/other';finish({ok:false,error:'旧项目错误'});await p;assert(w.document.getElementById('cd-sync-status').hidden);assert(!w.document.getElementById('cd-pull').disabled);});
 await test('未保存编辑不会触发磁盘拉取',async({w,calls})=>{w.Viewer.openTabs=[{dirty:true}];await w.GitPanel.doPull();assert.equal(calls.length,0);assert(w.document.getElementById('cd-sync-status').textContent.includes('尚未保存'));});
 await test('高级策略仍可访问且默认按钮不要求选择术语',async({w})=>{w.document.getElementById('cd-pull-options').click();assert.equal(w.document.querySelectorAll('#git-float-menu .ctx-item').length,4);});
 await test('推送异常也恢复按钮且保留失败原因',async({w})=>{w.myIDE.git.push=async()=>{throw Error('拒绝连接');};assert.equal(await w.GitPanel.doPush(true),false);assert(!w.document.getElementById('cd-push').disabled);assert(w.document.getElementById('cd-sync-status').textContent.includes('拒绝连接'));await w.GitPanel.doPull();assert(w.document.getElementById('cd-sync-status').textContent.includes('已经是最新代码'));});
 await test('旧项目推送预览不能向后来项目发出推送',async({w})=>{let box,pushed=0;w.Modal.show=b=>{box=b;w.document.body.append(b);};w.myIDE.git.listPushCommits=async()=>({ok:true,count:1,branch:'dev',remote:'origin',commits:[]});w.myIDE.git.push=async()=>{pushed++;return{ok:true};};await w.GitPanel.doPush();assert(box.querySelector('#pp-ok'));w.GitPanel.rootDir='C:/other';await box.querySelector('#pp-ok').onclick();assert.equal(pushed,0);});
 await test('点击「提交并推送」提交成功后立刻推送，不被慢速 refresh 阻塞且按钮有阶段反馈',async({w})=>{
  const seq=[];let resolveCommit,resolvePush,statusCalls=0;
  w.myIDE.git.status=async()=>{statusCalls++;if(statusCalls===1)return{isRepo:true,branch:'dev',root:'C:/repo',changed:[{file:'a.md',status:'modified'}],completeness:'complete'};return new Promise(()=>{});};
  w.myIDE.git.commit=async(dir,opts)=>{seq.push(['commit',dir,opts.message]);return new Promise(r=>{resolveCommit=r;});};
  w.myIDE.git.push=async(dir)=>{seq.push(['push',dir]);return new Promise(r=>{resolvePush=r;});};
  await w.GitPanel.refresh({force:true});
  w.document.getElementById('commit-msg').value='feat: 提交并推送';
  const btnPush=w.document.getElementById('cm-ok-push');
  btnPush.click();await tick();
  assert.equal(seq.length,1);assert.equal(seq[0][0],'commit');assert.equal(btnPush.textContent,'提交中…');assert(btnPush.disabled);
  resolveCommit({ok:true,oid:'abc1234'});await tick();await tick();
  assert.equal(seq.length,2,'提交后不等阻塞的 refresh，立即发起推送');assert.equal(seq[1][0],'push');assert.equal(btnPush.textContent,'推送中…');
  assert(w.document.getElementById('cd-sync-status').textContent.includes('已提交，正在推送'));
  resolvePush({ok:true,remote:'origin',branch:'dev'});await tick();await tick();
  assert.equal(btnPush.textContent,'提交并推送');assert(w.document.getElementById('cd-sync-status').textContent.includes('已提交并推送'));
 });
 await test('「提交并推送」推送失败时明确提示已提交但推送失败，并在同步冲突时给提示不静默',async({w})=>{
  const toasts=[];w.MI.toast=(m,t)=>toasts.push([m,t]);
  w.myIDE.git.status=async()=>({isRepo:true,branch:'dev',root:'C:/repo',changed:[{file:'b.md',status:'modified'}],completeness:'complete'});
  w.myIDE.git.commit=async()=>({ok:true,oid:'def5678'});
  w.myIDE.git.push=async()=>({ok:false,code:'PUSH_BEHIND',error:'远程有新提交，请先拉取再推送。',remote:'origin',branch:'dev'});
  await w.GitPanel.refresh({force:true});
  w.document.getElementById('commit-msg').value='fix: 推送失败提示';
  await w.GitPanel.doCommit(true);
  const box=w.document.getElementById('cd-sync-status');
  assert.equal(box.dataset.kind,'push-error');assert(box.textContent.includes('已提交，但推送失败'));assert(box.textContent.includes('远程有新提交'));
  // 正在拉取时点击提交并推送：提交完成后不得静默丢弃，必须给出提示
  let finishPull;w.myIDE.git.pull=()=>new Promise(r=>{finishPull=r;});
  const pulling=w.GitPanel.doPull('ff');
  w.myIDE.git.status=async()=>({isRepo:true,branch:'dev',root:'C:/repo',changed:[{file:'c.md',status:'modified'}],completeness:'complete'});
  await w.GitPanel.refresh({force:true});
  w.document.getElementById('commit-msg').value='fix: 并发同步提示';
  await w.GitPanel.doCommit(true);
  assert(toasts.some(([m])=>m.includes('已有同步任务在进行中')),'同步冲突时明确告知用户: '+JSON.stringify(toasts));
  finishPull({ok:true,upToDate:true});await pulling;
 });
 await test('Git 失败引导卡按故障类型给精准修复动作，并支持复制脱敏诊断',async({w})=>{
  const copied=[];w.MI.copyText=t=>copied.push(t);
  let lastPullOpts=null;
  w.myIDE.git.pull=async(_d,o)=>{lastPullOpts=o;if(o.strategy==='ff')return{ok:false,code:'DIVERGED',error:'本地与远程提交已分叉',target:'origin/dev',detail:'fatal: Not possible to fast-forward'};return{ok:true,target:'origin/dev'};};
  await w.GitPanel.doPull('ff');
  const box=w.document.getElementById('cd-sync-status');
  assert(box.textContent.includes('DIVERGED')&&box.textContent.includes('建议：'),'展示错误码与白话建议');
  const mergeBtn=[...box.querySelectorAll('button')].find(b=>b.textContent==='拉取并合并');
  assert(mergeBtn,'分叉失败直接给「拉取并合并」主按钮');
  assert([...box.querySelectorAll('button')].some(b=>b.textContent==='拉取并变基'),'分叉失败直接给「拉取并变基」按钮');
  box.querySelector('.git-sync-copy').click();
  assert(copied.length===1&&copied[0].includes('DIVERGED')&&copied[0].includes('origin/dev'),'一键复制结构化诊断信息');
  mergeBtn.click();await tick();await tick();
  assert.equal(lastPullOpts.strategy,'merge','点击「拉取并合并」直接以 merge 策略重拉');
  // 锁文件阻塞 → 一键清理
  let cleared=0;
  w.myIDE.git.clearIndexLock=async()=>{cleared++;return{ok:true,removed:true};};
  w.myIDE.git.pull=async()=>({ok:false,code:'INDEX_LOCK',error:'存在残留锁文件',target:'origin/dev'});
  await w.GitPanel.doPull('ff');
  const lockBtn=[...box.querySelectorAll('button')].find(b=>b.textContent==='一键清理锁文件');
  assert(lockBtn,'锁文件错误直接给「一键清理锁文件」');
  await lockBtn.onclick();
  assert.equal(cleared,1,'点击调用 clearIndexLock');
  // 网络代理超时 → 显示生效代理与一键连接体检
  w.myIDE.git.pull=async()=>({ok:false,code:'NETWORK',error:'无法连接远程仓库',target:'origin/dev',proxy:'http://127.0.0.1:7890'});
  await w.GitPanel.doPull('ff');
  assert(box.textContent.includes('生效代理：http://127.0.0.1:7890'),'显示当前生效代理');
  assert([...box.querySelectorAll('button')].some(b=>b.textContent==='一键连接体检'),'网络失败直接给「一键连接体检」');
 });
 console.log('Git同步界面 '+passed+' 通过 / 0 失败');
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
