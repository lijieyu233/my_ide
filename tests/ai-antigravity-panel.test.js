const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {JSDOM}=require('jsdom');
const source=fs.readFileSync(path.join(__dirname,'../renderer/ai-panel.js'),'utf8'),html=fs.readFileSync(path.join(__dirname,'../renderer/index.html'),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function until(fn){for(let i=0;i<100;i++){if(fn())return;await new Promise(resolve=>setTimeout(resolve,5));}throw Error('condition timeout');}
function fixture(opts={}){
  const dom=new JSDOM(html,{runScripts:'outside-only',pretendToBeVisual:true,url:'http://fixture.test'}),w=dom.window;
  if(opts.storage)for(const [k,v] of Object.entries(opts.storage))w.localStorage.setItem(k,v);
  const f={w,calls:[],aborts:[],inputs:[],reviews:[],answers:[],options:[],history:[],items:[],queue:[],notices:[],openAppCalls:0,settingsOpens:[],capabilities:{send:true,config:true,queue:true,image:false,steer:false},executionAllowed:true};
  let model='gemini-test',reasoning='high';
  const configOptions=()=>[{id:'model-selector',category:'model',currentValue:model,options:[{value:'gemini-test',name:'Gemini 测试'},{value:'gemini-next',name:'Gemini 另一个'}]},{id:'thinking-level',category:'thought_level',currentValue:reasoning,options:[{value:'high',name:'高'},{value:'low',name:'低'}]}];
  w.App={root:Object.hasOwn(opts,'root')?opts.root:'C:/fixture/A',getPageContext:()=>({id:'project',name:'项目',projectContext:true}),showAi:()=>w.document.getElementById('ai-panel').classList.remove('hidden'),getProjects:()=>[],knownProjects:()=>[],showTool(){},refreshAll(){}};
  w.Viewer={activeTab:null};w.MI={toast:(text,type)=>f.notices.push({text,type}),log(){}};w.Settings={open:tab=>f.settingsOpens.push(tab)};w.Modal={show(){},hide(){},confirm:async()=>true};
  const config=()=>({ok:true,executionAllowed:f.executionAllowed,capabilities:f.capabilities,permission:{mode:f.antigravityPermission||'ask',label:'逐次确认'},sandbox:{state:'unavailable',label:'沙箱不可用',reason:'windows_build_unsupported'},configOptions:configOptions(),unknown:!!f.unknown});
  f.cliRunning = false; f.cliStopped = false; f.cliActions = [];
  f.antigravityPermission = 'ask';
  f.cliSettings = { ok: true, exists: true, path: 'C:/fixture/.gemini/antigravity-cli/settings.json', toolPermission: '', agentMode: '', allowNonWorkspaceAccess: false, permissions: { allow: ['command(git)'], ask: ['command(*)'], deny: [] } };
  f.cliSaved = []; f.policyUpdates = []; f.connectCalls = 0;
  w.myIDE={fs:{readFile:async()=>({error:'missing'}),readDir:async()=>[]},ai:{
    permissions:async root=>({ok:true,root,config:{permWrite:'confirm',permRun:'confirm',codexPermission:'read-only',antigravityPermission:f.antigravityPermission,allowPaths:[],denyCmds:[]},revision:0}),
    updatePermissions:async(root,cfg)=>{f.policyUpdates.push(cfg);if(cfg.antigravityPermission)f.antigravityPermission=cfg.antigravityPermission;return {ok:true,root,config:{permWrite:'confirm',permRun:'confirm',codexPermission:'read-only',antigravityPermission:f.antigravityPermission,allowPaths:[],denyCmds:[]},revision:f.policyUpdates.length};},
    onPermissionsChanged(){},onStopped(){},
    onChunk:fn=>f.chunk=fn,onDone:fn=>f.done=fn,onAntigravityEvent:fn=>f.event=fn,
    antigravityConnect:async(_cfg,target)=>{if(target?.reconnect)f.connectCalls++;return config();},
    antigravityCliPermissionsGet:async()=>JSON.parse(JSON.stringify(f.cliSettings)),
    antigravityCliPermissionsSave:async payload=>{f.cliSaved.push(payload);f.cliSettings={...f.cliSettings,permissions:payload.permissions};return JSON.parse(JSON.stringify(f.cliSettings));},
    antigravityAccount:async(_cfg,_view,action)=>{
      f.accountAction=action;
      if(action.kind==='status')return {ok:true,methods:['oauth-personal','oauth-business'],canLogout:true};
      return {ok:true,signedOut:action.kind==='logout'};
    },
    antigravityLifecycle:async(action,cfg,target)=>{
      if(action!=='status')f.cliActions.push({action,cfg,target});
      if(action==='start-cli'){f.cliRunning=true;f.cliStopped=false;}
      if(action==='stop-cli'){f.cliRunning=false;f.cliStopped=true;}
      return {ok:true,supported:true,cliRunning:f.cliRunning,stopped:f.cliStopped};
    },
    antigravityOpenApp:async()=>{f.openAppCalls++;return {ok:true,launchRequested:true};},
    antigravityOptions:async(cfg,id,apply)=>{f.options.push({cfg,id,apply});f.cliRunning=true;if(f.optionGate)return f.optionGate(cfg,id,apply);if(apply?.configId==='model-selector')model=apply.value;if(apply?.configId==='thinking-level')reasoning=apply.value;return config();},
    antigravitySessions:async()=>({ok:true,items:f.items,projects:[{id:'project-A',title:'A',roots:['C:/fixture/A']}]}),
    antigravityHistory:async(cfg,target)=>{f.history.push({cfg,target});return f.onHistory ? f.onHistory(cfg,target) : (f.historyResult || {ok:true,rootDir:target.rootId,nativeSessionId:target.nativeSessionId,readOnly:false,messages:[{role:'user',content:'原会话问题'},{role:'assistant',content:'原会话正文'}]});},
    antigravityQueue:async()=>({ok:true,queue:{available:true,paused:!!f.paused,items:f.queue.slice()}}),
    antigravityInput:async(cfg,target,action)=>{f.inputs.push({cfg,target,action});if(f.inputGate)return f.inputGate(cfg,target,action);if(action.kind==='enqueue')f.queue.push({id:'q-'+f.inputs.length,state:'queued',text:action.message._text,message:action.message});if(action.kind==='remove')f.queue=f.queue.filter(item=>item.id!==action.itemId);if(action.kind==='pause')f.paused=true;if(action.kind==='resume')f.paused=false;if(action.kind==='prioritize'){const idx=f.queue.findIndex(item=>item.id===action.itemId&&item.state==='queued');if(idx>=0){const [it]=f.queue.splice(idx,1);const first=f.queue.findIndex(item=>item.state==='queued');if(first<0)f.queue.push(it);else f.queue.splice(first,0,it);}f.paused=false;}if(action.kind==='reconcile'){f.unknown=false;f.paused=true;}return {ok:true,accepted:true,queue:{available:true,paused:!!f.paused,items:f.queue.slice()}};},
    antigravityReview:async(context,id)=>{f.reviews.push({context,id});return {ok:true};},
    antigravityQuestionResult:async(context,id,answers)=>{f.answers.push({context,id,answers});return {ok:true};},
    chat:(cfg,messages,tools,context)=>new Promise(resolve=>{const call={cfg,messages,tools,context,resolve};f.calls.push(call);if(context.antigravityQueueItemId){const item=f.queue.find(item=>item.id===context.antigravityQueueItemId);if(item)item.state='submitting';}}),
    abort:async context=>{f.aborts.push(context);return {ok:true};},finish:async()=>({ok:true}),clearSession:async()=>({ok:true}),
  }};
  w.eval(source);w.AiPanel.init();w.App.showAi();
  f.enable=async()=>{const engine=w.document.getElementById('ai-engine');engine.value='antigravity';await engine.onchange();await until(()=>w.AiPanel.aiState().dshState==='ready');};
  f.type=text=>{const input=w.document.getElementById('ai-input');input.value=text;input.dispatchEvent(new w.Event('input',{bubbles:true}));};
  f.enter=(extras={})=>w.document.getElementById('ai-input').dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,...extras}));
  f.finish=(i,result={})=>{const call=f.calls[i];call.resolve({ok:true,status:'completed',complete:true,finishReason:'stop',text:'回复 '+i,...result,context:call.context});};
  f.root=async root=>{w.App.root=root;w.AiPanel.onProjectChange();await until(()=>w.AiPanel.aiState().dshState==='ready');};
  f.spawn=nextOpts=>{const sub=fixture(nextOpts);fixtures.push(sub);return sub;};
  f.close=async()=>{if(f.closed)return;f.closed=true;f.calls.forEach(call=>call.resolve({ok:true,status:'completed',complete:true,finishReason:'stop',text:'',context:call.context}));await tick();dom.window.close();};
  return f;
}
const fixtures=[];let passed=0;
async function test(name,fn){const f=fixture();fixtures.push(f);await fn(f);passed++;console.log('  ok '+name);await f.close();}
(async()=>{
 await test('Antigravity 默认关闭，独立配置来自实际回执且不会派发 DSH/Codex',async f=>{
  const choice=f.w.document.querySelector('#ai-engine [value="antigravity"]');
  assert.equal(choice.hidden,false);assert.equal(choice.disabled,false);assert.equal(choice.textContent,'Antigravity（CLI）');
  assert.notEqual(f.w.AiPanel.getConfig().engine,'antigravity');assert.equal(f.options.length,0);
  await f.enable();assert.equal(f.w.AiPanel.getConfig().engine,'antigravity');
  assert.equal(f.w.AiPanel.aiState().model,'gemini-test');assert.match(f.w.document.getElementById('ai-dsh-info').textContent,/无沙箱/);assert.match(f.w.document.getElementById('ai-dsh-info').title,/沙箱不可用/);
  const select=f.w.document.getElementById('ai-model');select.value='gemini-next';select.dispatchEvent(new f.w.Event('change'));await until(()=>f.w.AiPanel.aiState().model==='gemini-next');
  assert(f.options.some(item=>item.apply?.configId==='model-selector'&&item.apply.value==='gemini-next'));
  f.type('只发送原话');f.enter();await until(()=>f.calls.length===1);assert.equal(f.calls[0].cfg.engine,'antigravity');assert.equal(f.calls[0].messages.length,1);assert.equal(f.calls[0].tools.length,0);
  assert.equal(f.calls[0].context.engine,'antigravity');f.finish(0);await tick();
 });
 await test('模型切换被拒绝后保留会话和实际模型，可以重新选择',async f=>{
  await f.enable();
  const panel=f.w.AiPanel, select=f.w.document.getElementById('ai-model');
  f.optionGate=(_cfg,_id,apply)=>{
   assert.equal(apply?.value,'gemini-next');f.optionGate=null;
   return {ok:false,errorCode:'AGY_CONFIG',error:'该模型当前不可用'};
  };
  select.value='gemini-next';await select.onchange();
  assert.equal(f.notices.at(-1)?.text,'该模型当前不可用');
  assert.equal(panel.aiState().dshState,'ready');
  assert.match(f.w.document.getElementById('ai-dsh-info').textContent,/已连接/);
  assert.equal(select.value,'gemini-test');assert.equal(select.disabled,false);
  assert.equal(f.options.filter(call=>call.apply?.value==='gemini-next').length,1);
  select.value='gemini-next';await select.onchange();
  assert.equal(panel.aiState().model,'gemini-next');
 });
 await test('CLI 开关随进程状态变化，关闭后保留草稿，切项目不会自动启动',async f=>{
  const doc=f.w.document, button=doc.getElementById('ai-antigravity-cli');
  assert(button.closest('.ai-codex-lifecycle').classList.contains('hidden'));
  await f.enable();
  await until(()=>button.textContent==='关闭 CLI'&&!button.disabled);
  f.type('继续编辑这条草稿');
  button.click();
  await until(()=>button.textContent==='启动 CLI'&&!button.disabled);
  assert.equal(doc.getElementById('ai-dsh-info').textContent,'CLI 已关闭');
  assert.equal(doc.getElementById('ai-send').disabled,true);
  const optionsCount=f.options.length;
  f.w.App.root='C:/fixture/B';f.w.AiPanel.onProjectChange();await tick();
  f.w.App.root='C:/fixture/A';f.w.AiPanel.onProjectChange();await tick();
  assert.equal(f.options.length,optionsCount);
  assert.equal(doc.getElementById('ai-input').value,'继续编辑这条草稿');
  button.click();
  await until(()=>button.textContent==='关闭 CLI'&&f.w.AiPanel.aiState().dshState==='ready');
  assert.deepEqual(f.cliActions.map(item=>item.action),['stop-cli','start-cli']);
  assert.equal(f.cliActions[1].target.rootId,'C:/fixture/A');
  assert.equal(doc.getElementById('ai-input').value,'继续编辑这条草稿');
  assert.equal(f.calls.length,0);
 });
 await test('通过账号菜单退出再登录时保留草稿和会话',async f=>{
  const doc=f.w.document, account=doc.getElementById('ai-antigravity-account');
  const menuItem=label=>[...doc.querySelectorAll('[role="menuitem"]')].find(item=>item.textContent.trim()===label);
  await f.enable();
  const session=f.w.AiPanel.aiState().current;
  f.type('账号操作后保留草稿');
  await account.onclick();
  assert(menuItem('企业账号登录'));
  menuItem('退出登录').click();
  await until(()=>doc.getElementById('ai-dsh-info').textContent==='未登录');
  assert.equal(doc.getElementById('ai-send').disabled,true);
  await account.onclick();
  menuItem('Google 登录').click();
  await until(()=>f.w.AiPanel.aiState().dshState==='ready');
  assert.equal(f.accountAction.methodId,'oauth-personal');
  assert.equal(f.w.AiPanel.aiState().current,session);
  assert.equal(doc.getElementById('ai-input').value,'账号操作后保留草稿');
  assert.equal(f.calls.length,0);
 });
 await test('阅读页只读，关闭图片和插入能力时保留输入',async f=>{
  const projectPage=f.w.App.getPageContext;
  f.w.App.getPageContext=()=>({id:'reader',projectContext:false});
  f.executionAllowed=false;await f.enable();f.type('业务目录');f.enter();await tick();assert.equal(f.calls.length,0);assert.equal(f.w.document.getElementById('ai-input').value,'业务目录');
  assert.equal(f.w.document.getElementById('ai-dsh-info').textContent,'已连接 · 只读');
  assert.match(f.w.document.getElementById('ai-dsh-info').title,/当前页面只读/);
  f.w.App.getPageContext=projectPage;
  f.executionAllowed=true;await f.w.AiPanel.setConfig({antigravityPath:'C:/official/agy.exe'});await f.root('C:/fixture/B');f.type('第一轮');f.enter();await until(()=>f.calls.length===1);
  // 正常具备排队能力时，Alt+Enter / Ctrl+Enter /「插队发送」按钮可直接入队并中断当前轮立即插队发送
  const cutBtn=f.w.document.getElementById('ai-steer-submit');
  assert(cutBtn&&!cutBtn.classList.contains('hidden')&&cutBtn.textContent==='插队发送','运行中显示插队发送按钮');
  f.type('插队补充要求');f.enter({altKey:true});await until(()=>f.aborts.length===1);
  assert.equal(f.w.document.getElementById('ai-input').value,'','插队发送受理后清空草稿');
  f.finish(0,{ok:false,aborted:true,complete:false,finishReason:'cancelled',status:'cancelled'});
  await until(()=>f.calls.length===2);
  assert.equal(f.calls[1].context.antigravityQueueItemId,'q-1','中断当前轮后自动派发插队消息');
  f.finish(1);await until(()=>!f.w.AiPanel.aiState().busy);
 });
 await test('权限只呼出可信单次审批，普通问题回答与停止绑定原轮次',async f=>{
  await f.enable();f.type('开始');f.enter();await until(()=>f.calls.length===1);const context=f.calls[0].context;
  await f.event({type:'permission',id:'permission-1',context,toolCall:{title:'写入试用文件'}});const button=f.w.document.querySelector('.ai-dsh-permission button');assert.equal(button.textContent,'查看并确认');button.click();await until(()=>f.reviews.length===1);assert.equal(f.reviews[0].context.requestId,context.requestId);
  await f.event({type:'question',id:'question-1',context,schema:{type:'object',required:['approved','count','name'],properties:{approved:{type:'boolean',title:'确认'},count:{type:'integer',minimum:1,maximum:4},name:{type:'string',enum:['甲','乙']}}}});const box=f.w.document.querySelector('.ai-codex-question');assert.equal(box.getAttribute('aria-label'),'Antigravity 提问');box.querySelector('select[aria-label="确认"]').value='1';box.querySelector('input').value='2';box.querySelector('select[aria-label="name"]').value='0';box.dispatchEvent(new f.w.Event('input',{bubbles:true}));box.dispatchEvent(new f.w.Event('submit',{cancelable:true}));await until(()=>f.answers.length===1);assert.equal(f.answers[0].answers.action,'accept');assert.deepEqual(JSON.parse(JSON.stringify(f.answers[0].answers.content)),{approved:false,count:2,name:'甲'});assert.equal(f.calls.length,1);
  f.w.document.getElementById('ai-send').click();await until(()=>f.aborts.length===1);assert.match(f.w.document.getElementById('ai-runstate').textContent,/等待原生回执/);assert.equal(f.w.AiPanel.__testRun().status,'active');
  await f.event({type:'permission',id:'late',context,toolCall:{title:'迟到'}});assert(!f.w.document.querySelector('.ai-dsh-permission'));f.finish(0,{aborted:true,status:'cancelled',complete:false,finishReason:'cancelled'});await until(()=>f.w.AiPanel.__testRun().status==='cancelled');assert.equal(f.w.document.getElementById('ai-input').value,'');
  await until(()=>f.w.AiPanel.aiState().dshState==='ready');f.type('新一轮继续');f.enter();await until(()=>f.calls.length===2);assert.equal(f.calls[1].context.sessionId,context.sessionId);
 });
 await test('排队接受后才清草稿，派发使用队列 ID 和新 run，不重发正文',async f=>{
  await f.enable();f.type('首轮');f.enter();await until(()=>f.calls.length===1);f.type('下一轮');f.enter();await until(()=>f.inputs.length===1);await until(()=>f.w.document.getElementById('ai-input').value==='');assert.equal(f.inputs[0].action.kind,'enqueue');
  const state=f.w.AiPanel.aiState();assert.equal(JSON.parse(f.w.localStorage.getItem('myide-antigravity-composer:'+JSON.stringify([state.scope,state.current]))).text,'');
  f.finish(0);await until(()=>f.calls.length===2);assert.equal(f.calls[1].context.antigravityQueueItemId,'q-1');assert.equal(f.calls[1].messages.length,0);assert.notEqual(f.calls[0].context.requestId,f.calls[1].context.requestId);
  await f.event({type:'queueReady',target:{sessionId:f.calls[0].context.sessionId,rootId:f.calls[0].context.rootId}});await tick();assert.equal(f.calls.length,2);
 });
 await test('编辑器切工程时标明 Antigravity 会话仍绑定原工程',async f=>{
  await f.enable();f.type('A 草稿');
  f.w.AiPanel.beforeProjectChange('C:/fixture/B');
  f.w.App.root='C:/fixture/B';f.w.AiPanel.onEditorProjectChange();
  const origin=f.w.document.getElementById('ai-session-origin');
  assert.equal(origin.textContent,'会话工程 · A');
  assert.equal(f.w.AiPanel.dshView().rootId,'C:/fixture/A');
  assert.equal(f.w.document.getElementById('ai-input').value,'A 草稿');
 });
 await test('切项目和模式保留后台原身份、未回答问题和独立草稿',async f=>{
  await f.enable();f.type('A 任务');f.enter();await until(()=>f.calls.length===1);const a=f.calls[0].context;await f.event({type:'question',id:'unanswered',context:a,questions:[{id:'q',question:'等待回答',allowCustom:true}]});f.type('A 草稿');
  await f.root('C:/fixture/B');assert.equal(f.aborts.length,0);f.type('B 草稿');await f.w.AiPanel.setConfig({engine:'standard'});await f.w.AiPanel.setConfig({engine:'antigravity'});await until(()=>f.w.AiPanel.aiState().dshState==='ready');assert.equal(f.w.document.getElementById('ai-input').value,'B 草稿');
  await f.root('C:/fixture/A');assert.equal(f.w.AiPanel.__testRun().identity.requestId,a.requestId);assert(f.w.document.querySelector('.ai-codex-question'));assert.equal(f.w.document.getElementById('ai-input').value,'A 草稿');
 });
 await test('后台队列继续属于原项目，前台草稿和页面不被派发改写',async f=>{
  await f.enable();f.type('A 首轮');f.enter();await until(()=>f.calls.length===1);f.type('A 待发');f.enter();await until(()=>f.inputs.length===1);await until(()=>f.w.document.getElementById('ai-input').value==='');const original=f.calls[0].context;
  await f.root('C:/fixture/B');f.type('B 当前草稿');f.finish(0);await until(()=>f.calls.length===2);assert.equal(f.calls[1].context.rootId,original.rootId);assert.equal(f.calls[1].context.sessionId,original.sessionId);assert.equal(f.calls[1].context.antigravityQueueItemId,'q-1');assert.equal(f.w.document.getElementById('ai-input').value,'B 当前草稿');assert.equal(f.w.AiPanel.aiState().root,'C:/fixture/B');
 });
 await test('未知提交先加载原历史再确认放弃，保留缓存且不自动重发',async f=>{
  f.unknown=true;f.items=[{localSessionId:'local-history',nativeSessionId:'native-opaque/中文',rootDir:'C:/fixture/A',title:'原任务',readOnly:false}];f.historyResult={ok:true,rootDir:'C:/fixture/A',nativeSessionId:'native-opaque/中文',unknown:true,readOnly:false,messages:[{role:'assistant',content:'已保留的原生正文'}]};
  await f.enable();f.w.AiPanel.syncSessionSidebar(true);await until(()=>[...f.w.document.querySelectorAll('.ai-hist-open')].some(button=>button.textContent.includes('原任务')));[...f.w.document.querySelectorAll('.ai-hist-open')].find(button=>button.textContent.includes('原任务')).click();await until(()=>f.history.length===1&&f.w.document.querySelector('[data-queue-action="reconcile"]'));
  assert.equal(f.history[0].target.nativeSessionId,'native-opaque/中文');assert.match(f.w.document.getElementById('ai-msgs').textContent,/已保留的原生正文/);assert.equal(f.w.document.getElementById('ai-send').disabled,true);
  f.w.document.querySelector('[data-queue-action="reconcile"]').click();await until(()=>f.inputs.length===1);assert.equal(f.inputs[0].action.kind,'reconcile');assert.equal(f.inputs[0].action.confirm,true);assert.equal(f.inputs[0].action.resolution,'abandon');await until(()=>!f.w.document.querySelector('[data-queue-action="reconcile"]'));assert.equal(f.calls.length,0);assert(f.paused);
 });
 await test('慢模型回执不改写新项目选择或暗中新建',async f=>{
  await f.enable();let resolveOld;f.optionGate=()=>new Promise(resolve=>resolveOld=resolve);f.w.document.getElementById('ai-dsh-reconnect').click();await until(()=>!!resolveOld);f.optionGate=null;await f.root('C:/fixture/B');const current=f.w.AiPanel.aiState().current;resolveOld({ok:true,executionAllowed:true,capabilities:f.capabilities,configOptions:[{id:'model',currentValue:'stale-model',options:[{value:'stale-model',name:'错误旧模型'}]}]});await tick();assert.equal(f.w.AiPanel.aiState().current,current);assert.equal(f.w.AiPanel.aiState().model,'gemini-test');assert.equal(f.calls.length,0);
 });
 await test('跨项目的迟到入队回执只消费原草稿，原生队列不会在重启草稿中重复',async f=>{
  await f.enable();f.type('A 执行');f.enter();await until(()=>f.calls.length===1);let accept;f.inputGate=()=>new Promise(resolve=>accept=resolve);f.type('A 入队');f.enter();await until(()=>!!accept);await f.root('C:/fixture/B');f.type('B 新草稿');accept({ok:true,accepted:true});await tick();assert.equal(f.w.document.getElementById('ai-input').value,'B 新草稿');await f.root('C:/fixture/A');assert.equal(f.w.document.getElementById('ai-input').value,'');assert.equal(f.calls.length,1);
 });
 await test('权限弹层精简为纯权限控件，保留沙箱提示与 CLI 设置入口',async f=>{
  await f.enable();
  assert.match(f.w.document.getElementById('ai-dsh-info').title,/24H2/);
  f.w.document.getElementById('ai-perm').click();
  const pop=f.w.document.querySelector('.ai-perm-pop');assert(pop);
  assert.match(pop.textContent,/24H2/);assert.match(pop.textContent,/\/permissions/);
  for(const removed of ['open-app','switch-desktop','remote-control','reconnect']){
    assert.equal(pop.querySelector('[data-antigravity-perm-action="'+removed+'"]'),null,'不再在权限弹层中混入 '+removed);
  }
  pop.querySelector('[data-antigravity-perm-action="settings"]').click();
  assert.deepEqual(f.settingsOpens,['ai']);
 });
 await test('权限弹层支持切换 Antigravity 3 档权限及增删 CLI 原生规则',async f=>{
  await f.enable();
  const doc=f.w.document;
  doc.getElementById('ai-perm').click();
  await until(()=>doc.querySelector('[data-agy-rule-input]'));
  assert.match(doc.querySelector('.ai-agy-cli-rules').textContent,/command\(git\)/);
  doc.querySelector('[data-set="antigravityPermission:workspace-auto"]').click();
  await until(()=>f.antigravityPermission==='workspace-auto'&&doc.getElementById('ai-perm').querySelector('.ai-perm-text').textContent==='工作区自动');
  assert.equal(f.connectCalls,0);
  doc.querySelector('[data-set="antigravityPermission:full-access"]').click();
  await until(()=>f.antigravityPermission==='full-access'&&f.connectCalls===1&&doc.getElementById('ai-perm').querySelector('.ai-perm-text').textContent==='完全权限');
  await until(()=>doc.querySelector('[data-agy-rule-input]'));
  doc.querySelector('[data-agy-rule-input]').value='command(npm test)';
  doc.querySelector('[data-agy-rule-add]').click();
  await until(()=>f.cliSaved.length===1);
  assert.deepEqual(JSON.parse(JSON.stringify(f.cliSaved[0].permissions.allow)),['command(git)','command(npm test)']);
  await until(()=>doc.querySelector('[data-agy-rule-remove="allow:command(npm test)"]'));
  doc.querySelector('[data-agy-rule-remove="allow:command(npm test)"]').click();
  await until(()=>f.cliSaved.length===2);
  assert.deepEqual(JSON.parse(JSON.stringify(f.cliSaved[1].permissions.allow)),['command(git)']);
 });
 await test('Antigravity 会话栏按真实时间戳降序稳定排列，点击切换不乱跳位置',async f=>{
  f.items=[
   {sessionId:'s-old',cwd:'C:/fixture/A',title:'更早会话',updatedAt:'2026-11-28T10:00:00Z',readOnly:false},
   {sessionId:'s-new',cwd:'C:/fixture/A',title:'最新会话',updatedAt:'2026-12-01T10:00:00Z',readOnly:false},
   {sessionId:'s-mid',cwd:'C:/fixture/A',title:'较近会话',updatedAt:'2026-11-30T10:00:00Z',readOnly:false},
  ];
  f.historyResult={ok:true,rootDir:'C:/fixture/A',readOnly:false,messages:[{role:'user',content:'hi'},{role:'assistant',content:'hello'}]};
  await f.enable();
  f.w.AiPanel.syncSessionSidebar(true);
  await until(()=>[...f.w.document.querySelectorAll('.ai-hist-row .ai-hist-nm')].some(el=>el.textContent==='最新会话'));
  const catalogTitles=()=>[...f.w.document.querySelectorAll('.ai-hist-row .ai-hist-nm')].map(el=>el.textContent).filter(t=>t!=='新会话');
  assert.deepEqual(catalogTitles(),['最新会话','较近会话','更早会话'],'ISO 字符串时间戳正确按降序排列');
  const buttonFor=t=>[...f.w.document.querySelectorAll('.ai-hist-row')].find(r=>r.querySelector('.ai-hist-nm')?.textContent===t)?.querySelector('.ai-hist-open');
  buttonFor('更早会话').click();
  await until(()=>f.history.length===1);
  assert.deepEqual(catalogTitles(),['最新会话','较近会话','更早会话'],'点击更早会话后行顺序保持不变');
  buttonFor('较近会话').click();
  await until(()=>f.history.length===2);
  assert.deepEqual(catalogTitles(),['最新会话','较近会话','更早会话'],'再次点击较近会话仍不乱跳');
 });
 await test('Antigravity 会话栏显示多工程真实 CLI 会话、清理过期幽灵缓存并支持跨工程打开',async f=>{
  f.w.localStorage.setItem('myide-ai-sessions:C:/fixture/A:antigravity',JSON.stringify([
   {id:'antigravity:stale-ghost',nativeSessionId:'stale-ghost',title:'List Local And Global Memories',external:true,readOnly:true,ts:9999999999999,msgs:[]},
  ]));
  f.items=[
   {sessionId:'s-a',cwd:'C:/fixture/A',rootDir:'C:/fixture/A',title:'项目A会话',updatedAt:1796100000000,readOnly:false},
   {sessionId:'s-b',cwd:'C:/fixture/B',rootDir:'C:/fixture/B',title:'项目B会话',updatedAt:1796150000000,readOnly:false},
  ];
  f.historyResult={ok:true,rootDir:'C:/fixture/B',readOnly:false,messages:[{role:'user',content:'b q'},{role:'assistant',content:'b a'}]};
  await f.enable();
  f.w.AiPanel.syncSessionSidebar(true);
  await until(()=>f.w.document.querySelector('[data-id="antigravity:s-b"]'));
  assert.equal(f.w.document.querySelector('[data-id="antigravity:stale-ghost"]'),null,'过期只读幽灵缓存被实时目录过滤清理');
  const groups=[...f.w.document.querySelectorAll('.ai-hist-group')];
  assert(groups.some(g=>g.textContent.includes('A')&&g.querySelector('[data-id="antigravity:s-a"]')),'A 组显示 s-a');
  assert(groups.some(g=>g.textContent.includes('B')&&g.querySelector('[data-id="antigravity:s-b"]')),'B 组展开并显示 s-b');
  const before=f.history.length;
  f.w.document.querySelector('[data-id="antigravity:s-b"] .ai-hist-open').click();
  await until(()=>f.history.length>before);
  assert.equal(f.history.at(-1).target.rootId,'C:/fixture/B','跨工程点击自动切到对应项目加载历史');
  assert.equal(f.w.AiPanel.dshView().rootId,'C:/fixture/B','当前会话归属切换到项目 B');
  await until(()=>f.w.document.getElementById('ai-msgs').textContent.includes('b a'));
 });
 await test('连接状态与重连合并为单按钮并同步状态色与悬浮详情卡',async f=>{
  const doc=f.w.document;
  const info=doc.getElementById('ai-dsh-info');
  const anchor=doc.getElementById('ai-dsh-anchor');
  const reconnect=doc.getElementById('ai-dsh-reconnect');
  const popTitle=doc.getElementById('ai-dsh-pop-title');
  const popDetail=doc.getElementById('ai-dsh-pop-detail');
  const popHint=doc.getElementById('ai-dsh-pop-hint');
  assert(info.classList.contains('sr-only'),'状态文字保留供读屏与测试但视觉隐藏');
  await f.enable();
  assert.equal(anchor.dataset.tone,'warn');
  assert.equal(popTitle.textContent,'已连接 · 无沙箱');
  assert.match(popDetail.textContent,/24H2/);
  assert.equal(popDetail.hidden,false);
  assert.equal(popHint.textContent,'点击重连');
  assert.equal(reconnect.hasAttribute('title'),false,'不保留原生 title 以免与悬浮卡重叠');
  assert.equal(reconnect.getAttribute('aria-label'),'重新连接 Antigravity');
  assert.equal(reconnect.getAttribute('aria-describedby'),'ai-dsh-popover');

  f.optionGate=()=>{
   f.optionGate=null;
   return {ok:true,executionAllowed:true,capabilities:f.capabilities,permission:{mode:'ask',label:'逐次确认'},sandbox:{state:'available',available:true,label:'沙箱可用'},configOptions:[{id:'model-selector',category:'model',currentValue:'gemini-test',options:[{value:'gemini-test',name:'Gemini 测试'}]}]};
  };
  reconnect.click();
  assert(reconnect.classList.contains('is-spinning'));
  await until(()=>anchor.dataset.tone==='ok');
  assert.equal(popTitle.textContent,'已连接 · 沙箱可用');

  const cliBtn=doc.getElementById('ai-antigravity-cli');
  await until(()=>cliBtn.textContent==='关闭 CLI'&&!cliBtn.disabled);
  cliBtn.click();
  await until(()=>anchor.dataset.tone==='idle'&&popTitle.textContent==='CLI 已关闭');
  assert.match(popHint.textContent,/启动 CLI/);

  cliBtn.click();
  await until(()=>cliBtn.textContent==='关闭 CLI'&&f.w.AiPanel.aiState().dshState==='ready');
  const account=doc.getElementById('ai-antigravity-account');
  await account.onclick();
  const logout=[...doc.querySelectorAll('[role="menuitem"]')].find(item=>item.textContent.trim()==='退出登录');
  logout.click();
  await until(()=>anchor.dataset.tone==='idle'&&popTitle.textContent==='未登录');
  assert.match(popHint.textContent,/账号/);
 });
 await test('Antigravity 后台任务唤醒实时显示进度、追加回复并自动去重且不阻塞发送',async f=>{
  const doc=f.w.document;
  await f.enable();
  f.type('触发后台任务');f.enter();await until(()=>f.calls.length===1);
  const ctx=f.calls[0].context;
  await f.event({type:'status',phase:'running',text:'Antigravity 正在处理',nativeSessionId:'native-bg-1',context:ctx});
  f.finish(0,{text:'正在后台跑测试，完成后回报。'});
  await until(()=>f.w.AiPanel.__testRun().status==='completed');

  const runState=doc.getElementById('ai-runstate');
  const sendBtn=doc.getElementById('ai-send');
  await f.event({type:'backgroundUpdate',nativeSessionId:'native-bg-1',update:{sessionUpdate:'background_waiting',text:'Antigravity 后台任务运行中，完成后将自动续跑…'}});
  assert(!runState.classList.contains('hidden'),'显示后台等待进度条');
  assert.match(runState.textContent,/后台任务运行中/);
  assert.equal(sendBtn.getAttribute('aria-label'),'发送消息','不劫持发送按钮为停止按钮');

  await f.event({type:'backgroundUpdate',nativeSessionId:'native-bg-1',update:{sessionUpdate:'tool_call',title:'run_command'}});
  assert.match(runState.textContent,/run_command/);

  const finalText='后台任务已完成并推送 commit 1234567。';
  await f.event({type:'backgroundReply',nativeSessionId:'native-bg-1',stepIndex:184,text:finalText,hasPendingTask:false});
  const countMatches=()=>[...doc.querySelectorAll('#ai-msgs .ai-assistant')].filter(n=>n.textContent.includes(finalText)).length;
  assert.equal(countMatches(),1,'后台唤醒回复直接渲染到聊天区');
  assert(runState.classList.contains('hidden'),'完成后自动收起后台进度条');

  // 重复事件（相同 stepIndex 或相同文本）不得重复追加
  await f.event({type:'backgroundReply',nativeSessionId:'native-bg-1',stepIndex:184,text:finalText,hasPendingTask:false});
  await f.event({type:'backgroundReply',nativeSessionId:'native-bg-1',text:finalText,hasPendingTask:false});
  assert.equal(countMatches(),1,'重复回调不重复追加回复');
 });
 await test('Antigravity 脱离后台完成后不被迟到 inspect 或乱序 detachedUpdate 复活为运行中，且已结束停止可自愈',async f=>{
  const doc=f.w.document;
  f.items=[
   {localSessionId:'local-d1',sessionId:'native-detach-1',nativeSessionId:'native-detach-1',rootDir:'C:/fixture/A',cwd:'C:/fixture/A',title:'后台任务1',updatedAt:1796100002000,readOnly:false},
   {localSessionId:'local-d2',sessionId:'native-detach-2',nativeSessionId:'native-detach-2',rootDir:'C:/fixture/A',cwd:'C:/fixture/A',title:'后台任务2',updatedAt:1796100001000,readOnly:false},
  ];
  await f.enable();
  f.w.AiPanel.syncSessionSidebar(true);
  await until(()=>[...doc.querySelectorAll('.ai-hist-open')].some(b=>b.textContent.includes('后台任务1')));

  let resolveStaleOpt;
  f.optionGate=()=>new Promise(resolve=>{resolveStaleOpt=resolve;});
  f.historyResult={
   ok:true,rootDir:'C:/fixture/A',nativeSessionId:'native-detach-1',readOnly:false,
   backgroundRunning:true,backgroundUpdates:[{sessionUpdate:'agent_message_chunk'}],
   messages:[{role:'user',content:'开始后台任务'}],
  };
  [...doc.querySelectorAll('.ai-hist-row')].find(r=>r.querySelector('.ai-hist-nm')?.textContent==='后台任务1').querySelector('.ai-hist-open').click();

  const runState=doc.getElementById('ai-runstate');
  const sendBtn=doc.getElementById('ai-send');
  await until(()=>!!resolveStaleOpt&&sendBtn.getAttribute('aria-label')==='停止生成');
  assert(!runState.classList.contains('hidden'));
  assert.match(runState.textContent,/Antigravity 后台输出中/);

  f.optionGate=null;
  f.historyResult={
   ok:true,rootDir:'C:/fixture/A',nativeSessionId:'native-detach-1',readOnly:false,
   backgroundRunning:false,
   messages:[{role:'user',content:'开始后台任务'},{role:'assistant',content:'最终回复'}],
  };
  await f.event({type:'detachedCompleted',nativeSessionId:'native-detach-1',result:{stopReason:'end_turn'}});
  assert(runState.classList.contains('hidden'),'收到 detachedCompleted 立即隐藏运行条');
  assert.equal(sendBtn.getAttribute('aria-label'),'发送消息','收到 detachedCompleted 立即恢复发送按钮');
  await until(()=>f.history.length===2);

  // 迟到的旧 antigravityOptions（带过时 backgroundRunning:true）和乱序 detachedUpdate 均不能复活运行态
  resolveStaleOpt({ok:true,executionAllowed:true,capabilities:f.capabilities,nativeSessionId:'native-detach-1',backgroundRunning:true,backgroundUpdates:[{sessionUpdate:'agent_message_chunk'}],configOptions:[]});
  await tick();
  await f.event({type:'detachedUpdate',nativeSessionId:'native-detach-1',update:{sessionUpdate:'agent_message_chunk'}});
  assert(runState.classList.contains('hidden'),'迟到响应不复活后台运行条');
  assert.equal(sendBtn.getAttribute('aria-label'),'发送消息','迟到响应不恢复停止按钮');

  // 对已经自然结束但界面残留运行态的会话点击停止，cancel-detached 返回 alreadyFinished 时应立即自愈
  f.optionGate=()=>({ok:true,executionAllowed:true,capabilities:f.capabilities,nativeSessionId:'native-detach-2',backgroundRunning:true,backgroundUpdates:[{sessionUpdate:'agent_message_chunk'}],configOptions:[]});
  f.historyResult={
   ok:true,rootDir:'C:/fixture/A',nativeSessionId:'native-detach-2',readOnly:false,
   backgroundRunning:true,backgroundUpdates:[{sessionUpdate:'agent_message_chunk'}],
   messages:[{role:'user',content:'另一个任务'}],
  };
  [...doc.querySelectorAll('.ai-hist-row')].find(r=>r.querySelector('.ai-hist-nm')?.textContent==='后台任务2').querySelector('.ai-hist-open').click();
  await until(()=>sendBtn.getAttribute('aria-label')==='停止生成');
  f.optionGate=null;
  f.inputGate=(_cfg,_target,action)=>{
   assert.equal(action.kind,'cancel-detached');
   return {ok:true,sent:false,alreadyFinished:true};
  };
  f.historyResult={ok:true,rootDir:'C:/fixture/A',nativeSessionId:'native-detach-2',readOnly:false,backgroundRunning:false,messages:[{role:'user',content:'另一个任务'},{role:'assistant',content:'已结束'}]};
  sendBtn.click();
  await until(()=>sendBtn.getAttribute('aria-label')==='发送消息'&&runState.classList.contains('hidden'));
 });
 await test('Antigravity 脱离后台重进首轮会话时渲染用户消息、思考与工具进度并清理重复草稿',async f=>{
  const doc=f.w.document;
  const draftText='1 md表格ui样式优化';
  f.items=[
   {localSessionId:'local-t1',sessionId:'native-t1',nativeSessionId:'native-t1',rootDir:'C:/fixture/A',cwd:'C:/fixture/A',title:'Md表格UI样式优化',updatedAt:1796100005000,readOnly:false},
  ];
  await f.enable();
  f.w.AiPanel.syncSessionSidebar(true);
  await until(()=>[...doc.querySelectorAll('.ai-hist-open')].some(b=>b.textContent.includes('Md表格UI样式优化')));

  // 预设同内容的残留输入框草稿（模拟首轮刚发出尚未完成时刷新/重进）
  const composerKey=JSON.stringify(['myide-ai-sessions:C:/fixture/A:antigravity','local-t1']);
  f.w.localStorage.setItem(composerKey,JSON.stringify({text:draftText,images:[],files:[]}));

  f.optionGate=()=>({ok:true,executionAllowed:true,capabilities:f.capabilities,nativeSessionId:'native-t1',backgroundRunning:true,backgroundUpdates:[{sessionUpdate:'agent_message_chunk'}],configOptions:[]});
  f.historyResult={
   ok:true,rootDir:'C:/fixture/A',nativeSessionId:'native-t1',readOnly:false,
   backgroundRunning:true,
   messages:[{role:'user',content:draftText}],
   backgroundUpdates:[
    {sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'正在检索样式'}},
    {sessionUpdate:'tool_call',toolCallId:'det-1',title:'Get-ChildItem',status:'in_progress'},
    {sessionUpdate:'tool_call_update',toolCallId:'det-1',status:'completed'},
    {sessionUpdate:'usage_update',used:32000,size:100000},
   ],
  };
  [...doc.querySelectorAll('.ai-hist-row')].find(r=>r.querySelector('.ai-hist-nm')?.textContent==='Md表格UI样式优化').querySelector('.ai-hist-open').click();

  const msgsEl=doc.getElementById('ai-msgs');
  const inputEl=doc.getElementById('ai-input');
  await until(()=>msgsEl.textContent.includes(draftText)&&msgsEl.textContent.includes('Get-ChildItem'));
  assert.equal(msgsEl.querySelector('.ai-welcome'),null,'不应停留在欢迎页');
  assert(msgsEl.textContent.includes('正在检索样式'),'应渲染已有思考内容');
  assert.equal(inputEl.value,'','应清理与进行中用户消息重复的草稿');
  assert.match(doc.querySelector('.ai-ctx-ring-pct')?.textContent || '',/32%/,'应同步 detached usage_update 用量');

  // 触发一次 refreshAntigravityOptions 返回后，已有 toolCallId 不能重复渲染第二行
  f.w.AiPanel.syncSessionSidebar(true);
  await until(()=>[...doc.querySelectorAll('.ai-hist-row')].some(r=>r.querySelector('.ai-hist-nm')?.textContent==='Md表格UI样式优化'&&r.classList.contains('running')));
  await f.event({type:'detachedUpdate',nativeSessionId:'native-t1',update:{sessionUpdate:'tool_call_update',toolCallId:'det-1',title:'Get-ChildItem',status:'completed'}});
  assert.equal(msgsEl.querySelectorAll('[data-tool-call-id="det-1"]').length,1,'refreshOptions 不得清空 live 状态导致工具行重复');

  await f.event({type:'detachedUpdate',nativeSessionId:'native-t1',update:{sessionUpdate:'tool_call',toolCallId:'det-2',title:'git grep',status:'in_progress'}});
  await f.event({type:'detachedUpdate',nativeSessionId:'native-t1',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'正在输出修改方案'}}});
  assert(msgsEl.textContent.includes('git grep'),'实时追加 detached tool_call 到聊天过程区');
  assert(msgsEl.textContent.includes('正在输出修改方案'),'实时流式渲染 detached 正文回复');

  // 新建/切换会话后重置用量，不残留上一会话的 32%
  doc.getElementById('ai-new').click();
  await until(()=>!(doc.querySelector('.ai-ctx-ring-pct')?.textContent || '').includes('32%'));
 });
 await test('Antigravity detach() 返回 unknown 时不把已发送草稿写回输入框或本地缓存',async f=>{
  await f.enable();
  f.type('正在执行的任务不要回填');
  f.enter();
  await until(()=>f.calls.length===1);
  f.finish(0,{ok:false,status:'unknown',complete:false,submissionUnknown:true,detached:true,writeState:'written',text:'',error:'Antigravity 提交或停止状态待核对，未自动重发'});
  await tick();
  assert.equal(f.w.document.getElementById('ai-input').value,'','detach 收尾不回填已发送正文');
 });
 await test('重启或重载后恢复上次打开的跨工程 Antigravity 会话，不回跳编辑器工程旧会话',async f=>{
  f.w.localStorage.setItem('myide-ai-sessions:C:/fixture/A:antigravity',JSON.stringify([
   {id:'antigravity:native-A',nativeSessionId:'native-A',title:'Math Problem Solution',ts:1000,msgs:[{role:'user',content:'旧A问题'},{role:'assistant',content:'Math Problem Solution'}]},
  ]));
  f.w.localStorage.setItem('myide-ai-sessions:C:/fixture/A:antigravity:active','antigravity:native-A');
  f.items=[
   {sessionId:'native-A',cwd:'C:/fixture/A',rootDir:'C:/fixture/A',title:'Math Problem Solution',updatedAt:1795700000000,readOnly:false},
   {sessionId:'native-B',cwd:'C:/fixture/B',rootDir:'C:/fixture/B',title:'跨工程活跃会话',updatedAt:1796200000000,readOnly:false},
  ];
  f.onHistory=(_cfg,target)=>target.nativeSessionId==='native-B'
   ? {ok:true,rootDir:'C:/fixture/B',nativeSessionId:'native-B',readOnly:false,messages:[{role:'user',content:'B 工程问题'},{role:'assistant',content:'B 工程正文'}]}
   : {ok:true,rootDir:'C:/fixture/A',nativeSessionId:'native-A',readOnly:false,messages:[{role:'user',content:'旧A问题'},{role:'assistant',content:'Math Problem Solution'}]};
  await f.enable();
  f.w.AiPanel.syncSessionSidebar(true);
  await until(()=>f.w.document.querySelector('[data-id="antigravity:native-B"]'));
  f.w.document.querySelector('[data-id="antigravity:native-B"] .ai-hist-open').click();
  await until(()=>f.w.document.getElementById('ai-msgs').textContent.includes('B 工程正文'));
  assert.equal(f.w.AiPanel.dshView().rootId,'C:/fixture/B');

  const snapshot={};
  for(let i=0;i<f.w.localStorage.length;i++){
   const k=f.w.localStorage.key(i);
   snapshot[k]=f.w.localStorage.getItem(k);
  }
  await f.close();

  const f2=f.spawn({storage:snapshot,root:''});
  f2.onHistory=(_cfg,target)=>target.nativeSessionId==='native-B'
   ? {ok:true,rootDir:'C:/fixture/B',nativeSessionId:'native-B',readOnly:false,messages:[{role:'user',content:'B 工程问题'},{role:'assistant',content:'B 工程正文'}]}
   : {ok:true,rootDir:'C:/fixture/A',nativeSessionId:'native-A',readOnly:false,messages:[{role:'user',content:'旧A问题'},{role:'assistant',content:'Math Problem Solution'}]};
  f2.w.App.root='C:/fixture/A';
  f2.w.AiPanel.onEditorProjectChange();
  await until(()=>f2.history.length>=1&&f2.w.document.getElementById('ai-msgs').textContent.includes('B 工程正文'));
  assert.equal(f2.w.AiPanel.dshView().rootId,'C:/fixture/B','重启后仍定位到跨工程 B');
  assert.equal(f2.history.at(-1).target.nativeSessionId,'native-B','重启后拉取的是 B 工程上次会话');
  assert.equal(f2.history.at(-1).target.rootId,'C:/fixture/B');
  assert.equal(f2.w.document.getElementById('ai-session-origin').textContent,'会话工程 · B');
  assert(!f2.w.document.getElementById('ai-msgs').textContent.includes('Math Problem Solution'),'不得回跳到编辑器工程 A 的旧会话');
 });
 await test('本地缓存缺失时冷启动不将 active 的 antigravity 会话回退到旧缓存首条',async f=>{
  const f2=f.spawn({
   root:'',
   storage:{
    'myide-ai-cfg':JSON.stringify({engine:'antigravity'}),
    'myide-ai-sessions:C:/fixture/A:antigravity':JSON.stringify([
     {id:'local-old',title:'Math Problem Solution',ts:1000,msgs:[{role:'user',content:'old'},{role:'assistant',content:'Math Problem Solution'}]},
    ]),
    'myide-ai-sessions:C:/fixture/A:antigravity:active':'antigravity:uncached-a2',
   },
  });
  f2.onHistory=(_cfg,target)=>({ok:true,rootDir:target.rootId,nativeSessionId:target.nativeSessionId,readOnly:false,messages:[{role:'user',content:'未缓存问题'},{role:'assistant',content:'未缓存目标正文'}]});
  f2.w.App.root='C:/fixture/A';
  f2.w.AiPanel.onEditorProjectChange();
  await until(()=>f2.history.length===1&&f2.w.document.getElementById('ai-msgs').textContent.includes('未缓存目标正文'));
  assert.equal(f2.w.AiPanel.aiState().current,'antigravity:uncached-a2');
  assert.equal(f2.history[0].target.nativeSessionId,'uncached-a2');
 });
 await test('Antigravity 后台会话完成后未查看显示绿色未读状态提示，点击查看后清除',async f=>{
  f.items=[
   {sessionId:'native-bg-1',cwd:'C:/fixture/A',rootDir:'C:/fixture/A',title:'Md表格UI样式优化与图表交互',updatedAt:1796281000000,running:true,readOnly:false},
   {sessionId:'native-bg-2',cwd:'C:/fixture/A',rootDir:'C:/fixture/A',title:'Markdown UI分割线优化方案',updatedAt:1796281500000,running:true,readOnly:false},
   {sessionId:'native-cur',cwd:'C:/fixture/A',rootDir:'C:/fixture/A',title:'my_ide',updatedAt:1796281800000,running:false,readOnly:false},
  ];
  f.onHistory=(_cfg,target)=>({ok:true,rootDir:'C:/fixture/A',nativeSessionId:target.nativeSessionId,readOnly:false,messages:[{role:'user',content:'问题'},{role:'assistant',content:'已完成回复：'+target.nativeSessionId}]});
  await f.enable();
  f.w.document.hasFocus=()=>true;
  f.w.AiPanel.syncSessionSidebar(true);
  await until(()=>f.w.document.querySelector('[data-id="antigravity:native-cur"]'));
  // 先停留在 my_ide 会话
  f.w.document.querySelector('[data-id="antigravity:native-cur"] .ai-hist-open').click();
  await until(()=>f.w.document.getElementById('ai-msgs').textContent.includes('已完成回复：native-cur'));
  // 场景1：native-bg-1 在目录轮询中从 running 变为已完成 → 立即显示未读绿点
  f.items[0]={...f.items[0],running:false,updatedAt:1796281900000};
  f.w.document.querySelector('[data-hist-refresh]').click();
  await until(()=>f.w.document.querySelector('[data-id="antigravity:native-bg-1"] .ai-hist-unread'));
  const row1=f.w.document.querySelector('[data-id="antigravity:native-bg-1"]');
  assert(row1.classList.contains('unread'),'目录轮询完成态标为 unread');
  assert(row1.querySelector('.ai-hist-unread'),'完成未查看会话应有未读状态点');
  // 场景2：native-bg-2 通过 detachedCompleted 后台事件完成 → 立即显示未读绿点
  f.items[1]={...f.items[1],running:false,updatedAt:1796281950000};
  await f.event({type:'detachedCompleted',nativeSessionId:'native-bg-2',result:{stopReason:'end_turn'}});
  await until(()=>f.w.document.querySelector('[data-id="antigravity:native-bg-2"] .ai-hist-unread'));
  assert(f.w.document.querySelector('[data-id="antigravity:native-bg-2"]').classList.contains('unread'),'detachedCompleted 应标为 unread');
  // 点击查看 native-bg-1 → 未读状态点清除，native-bg-2 仍保留未读状态点
  f.w.document.querySelector('[data-id="antigravity:native-bg-1"] .ai-hist-open').click();
  await until(()=>f.w.document.getElementById('ai-msgs').textContent.includes('已完成回复：native-bg-1'));
  await until(()=>!f.w.document.querySelector('[data-id="antigravity:native-bg-1"] .ai-hist-unread'));
  assert(!f.w.document.querySelector('[data-id="antigravity:native-bg-1"]').classList.contains('unread'),'查看后清除 unread 类');
  assert(f.w.document.querySelector('[data-id="antigravity:native-bg-2"] .ai-hist-unread'),'未查看的另一会话仍保留未读状态点');
 });
 await test('Antigravity 已完成待发不滞留，孤立待核对可移除，后台任务完成后自动派发下一条待发',async f=>{
  f.items=[{sessionId:'native-q-1',cwd:'C:/fixture/A',rootDir:'C:/fixture/A',title:'待发回归',updatedAt:1796282000000,running:false,readOnly:false}];
  f.onHistory=()=>({ok:true,rootDir:'C:/fixture/A',nativeSessionId:'native-q-1',readOnly:false,unknown:false,messages:[{role:'user',content:'第一轮'},{role:'assistant',content:'第一轮回复'}]});
  f.queue=[
   {id:'q-done',state:'completed',text:'已完成旧项',message:{role:'user',content:'已完成旧项',_text:'已完成旧项'}},
   {id:'q-orphan',state:'unknown',text:'孤立待核对项',message:{role:'user',content:'孤立待核对项',_text:'孤立待核对项'}},
  ];
  f.paused=true;
  await f.enable();
  f.w.AiPanel.syncSessionSidebar(true);
  await until(()=>f.w.document.querySelector('[data-id="antigravity:native-q-1"]'));
  f.w.document.querySelector('[data-id="antigravity:native-q-1"] .ai-hist-open').click();
  await until(()=>f.w.document.getElementById('ai-msgs').textContent.includes('第一轮回复'));
  await until(()=>f.w.document.querySelectorAll('#ai-input-queue .ai-queue-item').length===1);
  // 已完成项不应渲染在待发栏，仅剩孤立待核对项且提供「移除」出口
  const orphanRow=f.w.document.querySelector('#ai-input-queue .ai-queue-item[data-queue-id="q-orphan"]');
  assert(orphanRow,'孤立待核对项可见');
  assert(!f.w.document.querySelector('#ai-input-queue .ai-queue-item[data-queue-id="q-done"]'),'已完成项不再滞留待发栏');
  const removeBtn=orphanRow.querySelector('[data-queue-action="remove"]');
  assert(removeBtn,'会话已正常时允许移除孤立待核对项');
  removeBtn.click();
  await until(()=>f.queue.every(i=>i.id!=='q-orphan'));
  // 后台任务完成后，未暂停的待发项应自动派发
  f.paused=false;
  f.queue.push({id:'q-bg-next',state:'queued',text:'后台完成后自动发送',message:{role:'user',content:'后台完成后自动发送',_text:'后台完成后自动发送'}});
  await f.event({type:'backgroundReply',nativeSessionId:'native-q-1',text:'后台任务最终结果',hasPendingTask:false,stepIndex:99});
  await until(()=>f.calls.length===1);
  assert.equal(f.calls[0].context.antigravityQueueItemId,'q-bg-next');
  assert.equal(f.calls[0].messages.length,0);
 });
 await test('Antigravity 待发项「立即发送」：运行中自动停止当前轮并派发，空闲/暂停态置顶并直接发送',async f=>{
  await f.enable();
  // 1) 运行中点「立即发送」：请求停止当前轮，待停止回执后自动发送该待发项
  f.type('首轮任务');f.enter();await until(()=>f.calls.length===1);
  f.type('插队马上发');f.enter();await until(()=>f.inputs.length===1&&f.w.document.querySelector('[data-queue-action="sendNow"]'));
  const sendNowBtn=f.w.document.querySelector('#ai-input-queue [data-queue-id="q-1"] [data-queue-action="sendNow"]');
  assert(sendNowBtn&&sendNowBtn.textContent==='立即发送','待发项显示立即发送按钮');
  sendNowBtn.click();
  await until(()=>f.aborts.length===1);
  // 当前轮返回 cancelled（真实主进程会顺带暂停队列）后仍自动恢复并派发 q-1，且派发中的 q-1 立即从待发栏消失
  f.paused=true;
  f.finish(0,{ok:false,aborted:true,complete:false,finishReason:'cancelled',status:'cancelled',error:'Antigravity 已停止'});
  await until(()=>f.calls.length===2);
  assert.equal(f.calls[1].context.antigravityQueueItemId,'q-1','停止当前轮后即使队列被暂停仍立刻派发目标待发项');
  assert(!f.w.document.querySelector('#ai-input-queue [data-queue-id="q-1"]'),'正在派发执行中的待发项不再滞留显示在待发栏');
  f.finish(1);
  await until(()=>!f.w.AiPanel.aiState().busy);
  f.queue.forEach(i=>{if(i.id==='q-1')i.state='completed';});

  // 2) 空闲且队列暂停时，点第 2 条的「立即发送」→ 触发 prioritize 置顶并解除暂停、立即派发第 2 条
  f.paused=true;
  f.queue.push(
   {id:'q-a',state:'queued',text:'排队第一条',message:{role:'user',content:'排队第一条',_text:'排队第一条'}},
   {id:'q-b',state:'queued',text:'排队第二条',message:{role:'user',content:'排队第二条',_text:'排队第二条'}},
  );
  f.w.document.querySelector('.ai-queue-head .ai-queue-action:last-child')?.click();
  await until(()=>f.w.document.querySelector('#ai-input-queue [data-queue-id="q-b"] [data-queue-action="sendNow"]'));
  f.w.document.querySelector('#ai-input-queue [data-queue-id="q-b"] [data-queue-action="sendNow"]').click();
  await until(()=>f.calls.length===3);
  assert(f.inputs.some(e=>e.action.kind==='prioritize'&&e.action.itemId==='q-b'),'空闲暂停态点第 2 条先 prioritize 置顶并恢复队列');
  assert.equal(f.calls[2].context.antigravityQueueItemId,'q-b','立刻派发被选中的第 2 条待发消息');
 });
 await test('无工程态切到 Antigravity 不触发报错与桌宠错误气泡，打开本地项目后自动跟随新工程并恢复连接',async f=>{
  const f2=f.spawn({root:''});
  const doc=f2.w.document;
  f2.w.App.getPageContext=()=>f2.w.App.root?{id:'project',name:'项目',projectContext:true}:{id:'welcome',name:'欢迎页',projectContext:false};
  f2.w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});
  const origToast=f2.w.MI.toast;
  f2.w.MI.toast=(text,type)=>{origToast(text,type);return {text,type};};
  f2.w.eval(fs.readFileSync(path.join(__dirname,'../renderer/pet.js'),'utf8'));
  f2.w.Pet.hook();
  f2.w.Pet.setPetOn(true);
  f2.w.Pet.setMood('idle');
  f2.w.Pet.hideBubble();

  const rejectEmptyRoot=async(cfg)=>{
   if(!cfg?.rootId)return {ok:false,errorCode:'INVALID_ANTIGRAVITY_WORKSPACE',error:'请选择本地项目目录'};
  };
  const origOpt=f2.w.myIDE.ai.antigravityOptions;
  f2.w.myIDE.ai.antigravityOptions=async(cfg,id,apply)=>{
   const bad=await rejectEmptyRoot(cfg);if(bad){f2.options.push({cfg,id,apply});return bad;}
   return origOpt(cfg,id,apply);
  };
  const origConn=f2.w.myIDE.ai.antigravityConnect;
  f2.w.myIDE.ai.antigravityConnect=async(cfg,target)=>{
   const bad=await rejectEmptyRoot(cfg);if(bad)return bad;
   return origConn(cfg,target);
  };
  const origHist=f2.w.myIDE.ai.antigravityHistory;
  f2.w.myIDE.ai.antigravityHistory=async(cfg,target)=>{
   const bad=await rejectEmptyRoot(cfg);if(bad){f2.history.push({cfg,target});return bad;}
   return origHist(cfg,target);
  };

  // 1) 无工程态切到 Antigravity，再调整权限切到 full-access，不应产生任何 err toast 或桌宠 error 气泡
  const engine=doc.getElementById('ai-engine');
  engine.value='antigravity';
  await engine.onchange();
  await tick();
  assert.equal(f2.options.length,0,'无工程态不向主进程发 antigravityOptions');
  assert.equal(f2.notices.filter(n=>n.type==='err').length,0,'无工程切入不弹错误 toast');
  assert.notEqual(f2.w.Pet.getState().mood,'error','无工程切入不触发桌宠 error 状态');
  assert.equal(doc.getElementById('pet-bubble')?.classList.contains('show')||false,false,'无工程切入不触发桌宠报错气泡');
  assert.equal(doc.getElementById('ai-dsh-info').textContent,'未打开工程');
  assert.equal(doc.getElementById('ai-dsh-anchor').dataset.tone,'idle');
  assert.equal(doc.getElementById('ai-session-origin').textContent,'欢迎页');

  doc.getElementById('ai-perm').click();
  await until(()=>doc.querySelector('[data-set="antigravityPermission:full-access"]'));
  doc.querySelector('[data-set="antigravityPermission:full-access"]').click();
  await until(()=>f2.antigravityPermission==='full-access');
  await tick();
  assert.equal(f2.notices.filter(n=>n.type==='err').length,0,'无工程调权限不触发重连错误 toast');
  assert.notEqual(f2.w.Pet.getState().mood,'error','无工程调权限不触发桌宠 error 气泡');

  // 2) 无工程下即便输入框留有草稿，打开左侧项目后仍必须跟随新工程并刷新连接状态
  f2.type('还没打开工程时打的草稿');
  f2.w.AiPanel.beforeProjectChange('C:/fixture/A');
  f2.w.App.root='C:/fixture/A';
  f2.w.AiPanel.onPageChange();
  f2.w.AiPanel.onEditorProjectChange();
  await until(()=>f2.w.AiPanel.aiState().dshState==='ready');
  assert.equal(f2.w.AiPanel.dshView().rootId,'C:/fixture/A','打开本地项目后不再被空字符串遮蔽');
  assert.equal(doc.getElementById('ai-session-origin').textContent,'A','不再残留「会话工程 · 未打开工程」');
  assert.match(doc.getElementById('ai-dsh-info').textContent,/已连接/);
  assert.equal(f2.notices.filter(n=>n.type==='err').length,0,'整个过程无误报 err toast');
  assert.notEqual(f2.w.Pet.getState().mood,'error','整个过程无桌宠报错气泡');
 });
 await test('空会话恢复、后台完成记录恢复与跨项目切换均不锁死空工程路径且保持既有会话',async f=>{
  // 1) 冷启动时 active 指向空工程旧会话，打开项目 A 后不锁死且不误报历史恢复错
  const f2=f.spawn({
   root:'',
   storage:{
    'myide-ai-cfg':JSON.stringify({engine:'antigravity'}),
    'myide-ai-sessions::antigravity:active':'antigravity:stale-empty',
   },
  });
  f2.w.App.getPageContext=()=>f2.w.App.root?{id:'project',name:'项目',projectContext:true}:{id:'welcome',name:'欢迎页',projectContext:false};
  f2.w.AiPanel.syncVisible(true);
  await tick();
  assert.equal(f2.history.length,0,'无工程态不请求 antigravityHistory');
  assert.equal(f2.notices.filter(n=>n.type==='err').length,0,'无工程冷启动不触发 err toast');
  f2.w.AiPanel.beforeProjectChange('C:/fixture/A');
  f2.w.App.root='C:/fixture/A';
  f2.w.AiPanel.onEditorProjectChange();
  await until(()=>f2.w.AiPanel.aiState().dshState==='ready');
  assert.equal(f2.w.AiPanel.dshView().rootId,'C:/fixture/A');
  assert.equal(f2.w.document.getElementById('ai-session-origin').textContent,'A');

  // 2) restoreBackgroundRun 遇到空 rootId 后台记录时，不能将 '' 锁进 conversationRoot 遮蔽后续切入的 Antigravity
  const f3=f.spawn({root:''});
  f3.w.App.getPageContext=()=>f3.w.App.root?{id:'project',name:'项目',projectContext:true}:{id:'welcome',name:'欢迎页',projectContext:false};
  f3.w.myIDE.ai.dshOptions=async()=>({ok:true,configOptions:[]});
  f3.w.myIDE.ai.dshSessions=async()=>({ok:true,items:[],workspaces:[]});
  f3.w.myIDE.ai.dshHistory=async()=>({ok:true,turns:[]});
  f3.w.myIDE.ai.dshBind=async()=>({ok:true,canContinue:true});
  await f3.w.AiPanel.setConfig({engine:'dsh'});
  await until(()=>f3.w.AiPanel.aiState().dshState==='ready');
  f3.type('欢迎页 DSH 后台任务');
  f3.enter();
  await until(()=>f3.calls.length===1);
  f3.w.AiPanel.beforeProjectChange('C:/fixture/A');
  f3.w.App.root='C:/fixture/A';
  f3.w.AiPanel.onEditorProjectChange();
  await until(()=>f3.w.AiPanel.dshView().rootId==='C:/fixture/A');
  f3.finish(0,{text:'空工程后台完成'});
  await until(()=>!f3.w.document.getElementById('ai-background-status')?.classList.contains('hidden'));
  f3.w.document.querySelector('#ai-background-status button').click();
  await tick();
  await f3.w.AiPanel.setConfig({engine:'antigravity'});
  await until(()=>f3.w.AiPanel.aiState().dshState==='ready');
  assert.equal(f3.w.AiPanel.dshView().rootId,'C:/fixture/A','restoreBackgroundRun 不得把空 rootId 锁死遮蔽已打开工程');
  assert.equal(f3.w.document.getElementById('ai-session-origin').textContent,'A');

  // 3) 跨项目切工程不中断既有会话，切回原工程后解除会话工程前缀
  f3.type('工程 A 草稿');
  f3.w.AiPanel.beforeProjectChange('C:/fixture/B');
  f3.w.App.root='C:/fixture/B';
  f3.w.AiPanel.onEditorProjectChange();
  assert.equal(f3.w.document.getElementById('ai-session-origin').textContent,'会话工程 · A');
  assert.equal(f3.w.AiPanel.dshView().rootId,'C:/fixture/A');
  assert.equal(f3.w.document.getElementById('ai-input').value,'工程 A 草稿');

  f3.w.AiPanel.beforeProjectChange('C:/fixture/A');
  f3.w.App.root='C:/fixture/A';
  f3.w.AiPanel.onEditorProjectChange();
  assert.equal(f3.w.document.getElementById('ai-session-origin').textContent,'A','切回原工程后解除会话工程前缀');
  assert.equal(f3.w.AiPanel.dshView().rootId,'C:/fixture/A');
  assert.equal(f3.w.document.getElementById('ai-input').value,'工程 A 草稿');

  // 4) 工作区菜单新建会话遇到仅含 rootDir（无 roots/path）的 project 时也能正确解析并跟随工程
  f3.items=[{sessionId:'s-a1',cwd:'C:/fixture/A',rootDir:'C:/fixture/A',title:'A组会话',updatedAt:1796200000000,readOnly:false}];
  f3.w.myIDE.ai.antigravitySessions=async()=>({ok:true,items:f3.items,projects:[{id:'p-rootdir',title:'只有rootDir',rootDir:'C:/fixture/A'}]});
  f3.w.document.getElementById('panel-sessions').classList.remove('hidden');
  f3.w.AiPanel.syncSessionSidebar(true);
  await until(()=>f3.w.document.querySelector('[data-id="antigravity:s-a1"]'));
  const groupHead=f3.w.document.querySelector('.ai-hist-group[data-root="C:/fixture/A"] .ai-hist-group-head');
  groupHead.dispatchEvent(new f3.w.MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}));
  const newItem=[...f3.w.document.querySelectorAll('#ctx-menu [role="menuitem"]')].find(el=>el.textContent.trim()==='新建会话');
  assert(newItem,'工作区右键菜单包含新建会话');
  newItem.click();
  await until(()=>f3.w.AiPanel.aiState().dshState==='ready');
  assert.equal(f3.w.AiPanel.dshView().rootId,'C:/fixture/A');
  assert.equal(f3.w.document.getElementById('ai-session-origin').textContent,'A');
 });
 await test('Antigravity 头部布局重构（去停止/撤销按钮、会话名与工程徽标同行、按钮防换行）+ 失败队列回填与清空',async f=>{
  const css=fs.readFileSync(path.join(__dirname,'../renderer/styles.css'),'utf8');
  assert(/#ai-stop,\s*#ai-undo\s*\{\s*display:\s*none\s*!important;?\s*\}/.test(css),'头部移除停止与撤销两个按钮');
  assert(/\.ai-dsh-status\s*>\s*\.vt-btn:not\(#ai-dsh-reconnect\)[\s\S]*?white-space:\s*nowrap/.test(css),'账号等头部状态按钮禁止换行');
  assert(/\.ai-dsh-status\s*\{[^}]*flex:\s*none/.test(css),'右侧状态栏按钮组不因窄宽度被挤扁');
  assert(/\.ai-head-identity\s*\{[^}]*flex:\s*1\s+1\s+0/.test(css),'首行会话名与工程名容器优先省略截断');
  const headEl=f.w.document.querySelector('.ai-panel-header .ai-head');
  assert(headEl.contains(f.w.document.getElementById('ai-current-session'))&&headEl.contains(f.w.document.getElementById('ai-session-origin')),'会话名与工程名同排展示在首行');

  f.items=[{sessionId:'native-fail-ui',cwd:'C:/fixture/A',rootDir:'C:/fixture/A',title:'失败队列UI',updatedAt:1796283000000,running:false,readOnly:false}];
  f.onHistory=()=>({ok:true,rootDir:'C:/fixture/A',nativeSessionId:'native-fail-ui',readOnly:false,unknown:false,messages:[{role:'user',content:'hi'},{role:'assistant',content:'ok'}]});
  f.queue=[
   {id:'qf-1',state:'failed',text:'失败消息一',error:'上游超时',message:{role:'user',content:'失败消息一',_text:'失败消息一'}},
   {id:'qf-2',state:'failed',text:'失败消息二',error:'连接中断',message:{role:'user',content:'失败消息二',_text:'失败消息二'}},
  ];
  f.paused=true;
  await f.enable();
  f.w.AiPanel.syncSessionSidebar(true);
  await until(()=>f.w.document.querySelector('[data-id="antigravity:native-fail-ui"]'));
  f.w.document.querySelector('[data-id="antigravity:native-fail-ui"] .ai-hist-open').click();
  await until(()=>f.w.document.querySelectorAll('#ai-input-queue .ai-queue-item.ai-queue-failed').length===2);

  const doc=f.w.document;
  assert.equal(doc.querySelector('.ai-queue-head > span').textContent,'发送失败 2 条','仅剩失败项时标题明确提示失败条数');
  assert(doc.querySelector('.ai-queue-head > span').classList.contains('is-failed'));
  assert.equal(doc.querySelector('.ai-queue-head .ai-queue-action:last-child').textContent,'刷新','刷新按钮保持在头部末尾');
  const firstRow=doc.querySelector('#ai-input-queue [data-queue-id="qf-1"]');
  assert(firstRow.querySelector('.ai-queue-mode.is-failed')?.textContent==='发送失败');
  assert(firstRow.querySelector('.ai-queue-text').title.includes('上游超时'),'失败行悬停展示失败原因');

  // 点「回填」：将文本回填到输入框并从失败队列移除
  firstRow.querySelector('[data-queue-action="restore"]').click();
  await until(()=>f.queue.every(i=>i.id!=='qf-1')&&!doc.querySelector('#ai-input-queue [data-queue-id="qf-1"]')&&!doc.querySelector('.ai-queue-head [data-queue-action="clearFailed"]')?.disabled);
  assert.equal(doc.getElementById('ai-input').value,'失败消息一');
  assert.equal(doc.querySelector('.ai-queue-head > span').textContent,'发送失败 1 条');

  // 点「清空失败」：移除剩余失败项并自动隐藏队列面板
  doc.querySelector('.ai-queue-head [data-queue-action="clearFailed"]').click();
  await until(()=>f.queue.length===0&&doc.getElementById('ai-input-queue').classList.contains('hidden'));
 });
 console.log('Antigravity renderer: '+passed+' passed');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fixtures.forEach(f=>f.close()));
