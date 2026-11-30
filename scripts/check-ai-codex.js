// Hidden production UI+IPC+Codex service/RPC. Only the app-server child is synthetic.
const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert/strict');
const {app,BrowserWindow,session,ipcMain,clipboard,nativeImage,shell}=require('electron');
const desktopLinks=[], clipboardWrites=[], richClipboardWrites=[], openExternal=shell.openExternal.bind(shell);
const openedDirectories=[];
shell.openPath=async target=>{openedDirectories.push(target);return '';};
clipboard.writeText=value=>clipboardWrites.push(value);
clipboard.write=value=>richClipboardWrites.push(value);
let accountPageOpened=false;
shell.openExternal=(url,...args)=>{
 if(process.argv.includes('--codex-accounts-only')){
   assert.equal(new URL(url).origin,'https://auth.openai.com');
   accountPageOpened=true;
   return Promise.resolve();
 }
 return url.startsWith('codex:')?(desktopLinks.push(url),Promise.resolve()):openExternal(url,...args);
};
const repo=path.resolve(__dirname,'..'),temp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'myide-codex-ui-'))),roots=['A','B'].map(n=>path.join(temp,n)),out=path.join(repo,'.ui-check-trash','codex-ui-'+process.pid);
fs.mkdirSync(out,{recursive:true});for(const root of roots){fs.mkdirSync(root);fs.writeFileSync(path.join(root,'fixture.txt'),'MYIDE_DYNAMIC_READ_SENTINEL\n');}
os.homedir=()=>temp;process.env.HOME=process.env.USERPROFILE=temp;process.env.CODEX_HOME=path.join(temp,'codex-home');app.setPath('userData',path.join(temp,'profile'));process.argv.push('--headless');
for(const flag of ['disable-background-timer-throttling','disable-renderer-backgrounding','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
for(const name of ['readText','readHTML','readRTF','readFindText'])clipboard[name]=()=>'';clipboard.readImage=()=>nativeImage.createEmpty();clipboard.availableFormats=()=>[];clipboard.readBuffer=()=>Buffer.alloc(0);
const fixture=require('./codex-test-server').createServer(),codex=require('../src/main/codex/ai-codex'),create=codex.createService;let service, desktopOwnsProjectThreads=false;
codex.createService=options=>(service=create({...options,desktopOwnsProjectThreads:()=>desktopOwnsProjectThreads,resolveRuntime:async()=>({executable:process.execPath,args:[],launcher:'offline-fixture'}),spawn:fixture.spawn}));
const lifecycle={backendRunning:false,desktopRunning:false}, lifecycleCalls=[];
let statusReads = 0, statusGate, actionGate;
async function fixtureLifecycle(action){
 if (action === 'status') {
   statusReads++;
   if (statusGate) return statusGate;
 }
 if(action!=='status')lifecycleCalls.push(action);
 if (actionGate?.action === action) await actionGate.wait;
 if(action==='start-backend')lifecycle.backendRunning=true;
 if(action==='stop-backend')lifecycle.backendRunning=false;
 if(action==='start-desktop')lifecycle.desktopRunning=true;
 if(action==='stop-desktop')lifecycle.desktopRunning=false;
 return {ok:true,supported:true,desktopAvailable:true,...lifecycle};
}
const network=[],checks=[],handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,fn)=>handle(channel,(event,...args)=>{if(channel==='browser:tool-keys')return {ok:true};if(channel==='ai:codex-lifecycle')return fixtureLifecycle(args[0]);return fn(event,...args);});
let win,done=false;app.on('browser-window-created',(_e,w)=>{w.setSkipTaskbar(true);w.on('show',()=>{throw Error('Test window became visible');});});app.on('web-contents-created',(_e,wc)=>wc.setBackgroundThrottling(false));app.on('ready',()=>session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(data,reply)=>{network.push(data.url);reply({cancel:true});}));require('../main');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),js=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')('+args.map(a=>JSON.stringify(a)).join(',')+')');
const until=async(fn,name)=>{const deadline=Date.now()+20000;while(Date.now()<deadline){if(await fn())return;await sleep(20);}throw Error('Timeout: '+name);};
const check=(name,ok,data)=>{checks.push({name,ok,data});console.log((ok?'PASS ':'FAIL ')+name+(data?' '+JSON.stringify(data):''));assert(ok,name);};
async function capture(name){await js(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))));let timer;const image=await Promise.race([win.capturePage(undefined,{stayHidden:true,stayAwake:true}),new Promise(resolve=>timer=setTimeout(()=>resolve(null),2500))]);clearTimeout(timer);if(image&&!image.isEmpty())fs.writeFileSync(path.join(out,name+'.png'),image.toPNG());}
async function finish(code,error){if(done)return;done=true;clearTimeout(watchdog);await service?.dispose();fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({code,error,checks,network,requests:fixture.requests.map(r=>({method:r.method,...r.method==='turn/start'?{threadId:r.params.threadId}:r.method==='thread/start'?{cwd:r.params.cwd,sandbox:r.params.sandbox}:{} })),receipts:fixture.receipts,temp},null,2));console.log('CODEX_UI_REPORT '+path.join(out,'report.json'));app.exit(code);}
function createVisualizationMarker(visualizationDir=path.join(process.env.CODEX_HOME,'visualizations','fixture')) {
 fs.mkdirSync(visualizationDir,{recursive:true});
 const visualizationFile=path.join(visualizationDir,'interactive demo.html');
 fs.writeFileSync(visualizationFile,'<style>body{color:#e5edf6;background:#121923;font:22px system-ui;padding:32px}</style><h2>互动预览</h2><button id="increment">计数 0</button><script>const button=document.querySelector("button");button.onclick=()=>{window.openai.setWidgetState(1);button.textContent="计数 "+window.openai.widgetState;};</script>');
 return '\uE200visualize\uE202'+JSON.stringify({path:visualizationFile,mode:'wide'})+'\uE201';
}
async function verifyVisualization() {
 await until(()=>js(()=>!!document.querySelector('.ai-visualization iframe[src^="myide-preview:"]')),'visualization preview lease');
 await js(()=>document.querySelector('.ai-visualization iframe').scrollIntoView());
 let widgetFrame;
 await until(async()=>{
   widgetFrame=win.webContents.mainFrame.frames.find(frame=>frame.url.startsWith('myide-preview:'));
   return widgetFrame&&await widgetFrame.executeJavaScript('!!document.querySelector("#increment")').catch(()=>false);
 },'visualization frame rendered');
 check('Codex visualization marker renders inline and the sandboxed demo is interactive',
   await widgetFrame.executeJavaScript('document.querySelector("#increment").click(); document.querySelector("#increment").textContent==="计数 1"')&&
   await js(()=>!document.getElementById('ai-msgs').textContent.includes('\uE200visualize')&&
     document.querySelector('.ai-visualization iframe').getAttribute('sandbox')==='allow-scripts allow-forms'));
 const savedWidth=await js(()=>{
   const panel=document.getElementById('ai-panel'),old=panel.style.width;
   panel.style.width='1050px';
   document.querySelector('.ai-visualization').scrollIntoView({block:'center'});
   return old;
 });
 const fitsInline=()=>{
   const preview=document.querySelector('.ai-visualization'), prose=preview.previousElementSibling, transcript=document.getElementById('ai-msgs');
   const a=preview.getBoundingClientRect(),b=prose.getBoundingClientRect(),c=transcript.getBoundingClientRect();
   const frame=preview.querySelector('iframe').getBoundingClientRect();
   return Math.abs(a.left-b.left)<2&&a.right<=b.right+1&&a.left>=c.left&&a.right<=c.right&&
     frame.height<=Math.min(240,innerHeight*.30)+1&&transcript.scrollWidth===transcript.clientWidth&&
     preview.querySelector('button').getBoundingClientRect().bottom<frame.top;
 };
 check('A wide marker stays within the prose and uses a compact preview in the wide chat panel',await js(fitsInline));
 await capture('codex-inline-visualization');
 await js(()=>document.querySelector('.ai-visualization button').click());
 await until(()=>js(()=>!!document.querySelector('.ai-visualization-surface:popover-open')),'preview expanded');
 check('Expanded preview fills the window with a visible return button and keeps the same running demo',
   await js(()=>{
     const surface=document.querySelector('.ai-visualization-surface:popover-open'), back=surface.querySelector('button');
     return surface.clientWidth>innerWidth-40&&surface.clientHeight>innerHeight-40&&
       back.textContent==='返回对话'&&back.getAttribute('aria-expanded')==='true';
   })&&await widgetFrame.executeJavaScript('document.querySelector("#increment").textContent==="计数 1"'));
 await capture('codex-expanded-visualization');
 await js(()=>document.querySelector('.ai-visualization button').click());
 check('Returning restores inline placement and focus without restarting the demo',await js(()=>{
   const button=document.querySelector('.ai-visualization button');
   return !document.querySelector('.ai-visualization-surface:popover-open')&&button===document.activeElement&&button.textContent==='放大查看';
 })&&await widgetFrame.executeJavaScript('document.querySelector("#increment").textContent==="计数 1"'));
  const togglePreview=()=>js(()=>document.querySelector('.ai-visualization button').click());
  const previewOpen=()=>js(()=>!!document.querySelector('.ai-visualization-surface:popover-open'));
  const pressEscape=()=>{
    for(const type of ['keyDown','keyUp']) win.webContents.sendInputEvent({type,keyCode:'Escape'});
  };
  await togglePreview();
  pressEscape();
  await until(async()=>!await previewOpen(),'Escape from preview toolbar returns to chat');
  await togglePreview();
  await widgetFrame.executeJavaScript('document.querySelector("#increment").focus()');
  check('The sandboxed visualization has keyboard focus',await js(()=>
    document.activeElement===document.querySelector('.ai-visualization iframe')));
  await js(()=>new Promise(resolve=>{
    window.postMessage('myide:visualization-escape','*');
    window.addEventListener('message',()=>resolve(true),{once:true});
  }));
  check('Only the expanded visualization frame can request to return',await previewOpen());
  // Hidden Electron windows deliver sendInputEvent to the host, so dispatch
  // inside the actual sandboxed document to cover the iframe-to-host bridge.
  const pressEscapeInFrame='document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))';
  await widgetFrame.executeJavaScript(pressEscapeInFrame);
  await until(async()=>!await previewOpen(),'Escape inside the visualization returns to chat');
  check('Escape returns focus to the preview button without resetting the iframe',
    await js(()=>document.activeElement===document.querySelector('.ai-visualization button'))&&
    await widgetFrame.executeJavaScript('document.querySelector("#increment").textContent==="计数 1"'));
 await js(()=>{document.getElementById('ai-panel').style.width='370px';});
 check('A narrow chat panel keeps the compact preview inside the prose without horizontal overflow',await js(fitsInline));
 await js(width=>{document.getElementById('ai-panel').style.width=width;},savedWidth);
  await togglePreview();
  await widgetFrame.executeJavaScript(`(() => {
   const dialog = document.createElement('dialog');
   dialog.innerHTML = '<form method="dialog"><button>Close</button></form>';
   document.body.append(dialog);
   dialog.showModal();
  })()`);
  await widgetFrame.executeJavaScript(pressEscapeInFrame);
  await sleep(80);
  check('Escape inside a visualization dialog leaves the expanded preview open',await previewOpen());
  const formResult = await widgetFrame.executeJavaScript(`(() => {
    const dialog = document.querySelector('dialog');
   dialog.querySelector('button').click();
   return !dialog.open;
 })()`);
 check('Visualization dialogs can close through a local form', formResult);
  await togglePreview();
 await widgetFrame.executeJavaScript(`(() => {
   const form = document.createElement('form');
   form.action = 'https://visualization.invalid/form';
   document.body.append(form);
   form.requestSubmit();
 })()`);
 await sleep(80);
 check('A visualization form cannot navigate or send data', widgetFrame.url.startsWith('myide-preview:') && !network.length);
 await widgetFrame.executeJavaScript('location.href="https://visualization.invalid/"');
 await sleep(80);
 check('a visualization cannot navigate outside its sandboxed preview',
   widgetFrame.url.startsWith('myide-preview:')&&!network.includes('https://visualization.invalid/'));
}
const watchdog=setTimeout(()=>finish(2,'watchdog'),150000);
(async()=>{await app.whenReady();await until(()=>{win=BrowserWindow.getAllWindows().find(w=>!w.webContents.isLoading()&&w.webContents.getURL().includes('renderer/index.html'));return win;},'window');await until(()=>js(()=>!!window.App&&!!window.AiPanel&&!!document.getElementById('btn-open').onclick),'app init');win.setContentSize(1440,900);
 const lifecycleOnly = process.argv.includes('--codex-lifecycle-only');
 let releaseStatus;
 if (lifecycleOnly) statusGate = new Promise(resolve => { releaseStatus = resolve; });
 await js(async root=>{Object.defineProperty(document,'hidden',{value:false,configurable:true});await App.setRoot(root);App.showAi();await AiPanel.setConfig({engine:'codex',autoIdeContext:false,injectMyideRules:false});return true;},roots[0]);await until(()=>js(()=>AiPanel.aiState().dshState==='ready'),'Codex options');check('Codex connects in existing mode selector and shows native model',await js(()=>document.getElementById('ai-engine').value==='codex'&&document.getElementById('ai-model').textContent.includes('Codex offline fixture')));check('inspect never creates a thread or starts a turn',!fixture.requests.some(r=>['thread/start','turn/start'].includes(r.method)));
 if (process.argv.includes('--codex-accounts-only')) {
   const selector='#ai-codex-account';
   const original=await js(()=>{
     document.querySelector('#ai-input').value='未发送的草稿';
     return { root:App.root,current:AiPanel.aiState().current };
   });
   await capture('codex-account-switch');
   const {dialog,safeStorage}=require('electron');
   const exported=path.join(temp,'exported-accounts.json');
   let saveRequests=0, cancelExport=true;
   dialog.showSaveDialog=async (_win,options)=>{
     assert.equal(options.defaultPath,'codex-accounts.json'); saveRequests++;
     return cancelExport ? {canceled:true} : {canceled:false,filePath:exported};
   };
   const openMenu=async()=>{
     await js(s=>document.querySelector(s).click(),selector);
     await until(()=>js(()=>!!document.querySelector('[data-act="account-login"]')),'account menu');
   };
   await openMenu();
   check('Opening the account list skips the browser',!accountPageOpened);
   check('Empty list disables export',await js(()=>document.querySelector('[data-act="account-export"]').disabled));
   const email='imported@example.test';
   const token='fixture.'+Buffer.from(JSON.stringify({email})).toString('base64url')+'.fixture';
   const record={email,account_id:email,id_token:token,access_token:token,refresh_token:'fixture-refresh',
     last_refresh:'2026-11-01T07:00:00Z',type:'codex',expired:'2026-12-01T07:00:00Z',account_structure:'personal',group:'test'};
   clipboard.readText=()=>JSON.stringify([record,record]);
   await js(()=>document.querySelector('[data-act="account-paste"]').click());
   await until(()=>js(()=>document.querySelectorAll('#ctx-menu [role="menuitemradio"]').length===1),'deduplicated imported account');
   await js(()=>document.querySelector('#ctx-menu [role="menuitemradio"]').click());
   await until(()=>fixture.requests.some(r=>r.params?.chatgptAccountId===email),'use imported account');
   await until(()=>js(s=>document.querySelector(s).textContent==='切换账号',selector),'switch finished');
   await openMenu();
   await js(()=>document.querySelector('[data-act="account-login"]').click());
   await until(()=>accountPageOpened,'browser sign-in');
   fixture.control.completeLogin('work@example.test');
   await until(()=>js(s=>document.querySelector(s).textContent==='切换账号',selector),'sign-in finished');
   await openMenu();
   check('Signed-in and imported accounts share one list',await js(()=>
     document.querySelectorAll('#ctx-menu [role="menuitemradio"]').length===2 &&
     document.querySelector('#ctx-menu [aria-checked="true"]').textContent.includes('imported@example.test')));
   accountPageOpened=false;
   await js(()=>document.querySelector('#ctx-menu [aria-checked="false"]').click());
   await until(()=>fixture.requests.some(r=>r.params?.chatgptAccountId==='work@example.test'),'select saved login');
   await until(()=>js(s=>document.querySelector(s).textContent==='切换账号',selector),'selection complete');
   await openMenu();
   await js(()=>document.querySelector('#ctx-menu [aria-checked="false"]').click());
   await until(()=>fixture.requests.filter(r=>r.params?.chatgptAccountId===email).length===2,'switch back');
   check('Selecting a saved account skips the browser',!accountPageOpened);
   check('Shared login A to B and back keeps project, conversation and draft',await js(before=>
     App.root===before.root && AiPanel.aiState().current===before.current &&
     document.querySelector('#ai-input').value==='未发送的草稿',original));
   await until(()=>js(s=>document.querySelector(s).textContent==='切换账号',selector),'switch complete before export');
   await openMenu();
   await js(()=>document.querySelector('[data-act="account-export"]').click());
   await until(()=>saveRequests===1,'native save dialog');
   check('Cancelling export does not create a file',!fs.existsSync(exported));
   cancelExport=false;
   await openMenu();
   await js(()=>document.querySelector('[data-act="account-export"]').click());
   await until(()=>fs.existsSync(exported),'native account export');
   const entries=JSON.parse(fs.readFileSync(exported,'utf8'));
   check('Export includes the signed-in and imported accounts',entries.length===2 && entries.some(r=>r.email==='work@example.test'));
   assert.deepEqual(entries.find(r=>r.email===email),record);
   const roundtrip=require('../src/main/codex/codex-accounts').createVault(()=>path.join(temp,'reimport.bin'),safeStorage);
   assert.equal(await roundtrip.importJson(JSON.stringify(entries)),2);
   check('Export can be imported into an empty account list', (await roundtrip.rows()).length===2);
   fs.unlinkSync(exported);
   check('No logout or new thread on account switch',!fixture.requests.some(r=>
     ['account/logout','thread/start','turn/start'].includes(r.method)));
   await until(()=>js(s=>document.querySelector(s).textContent==='切换账号',selector),'switch settled');
   await js(async()=>{await AiPanel.setConfig({engine:'codex-cli'});});
   await until(()=>js(()=>AiPanel.getConfig().engine==='codex-cli' &&
     !document.querySelector('#ai-codex-account').classList.contains('hidden')),'CLI account controls');
   await openMenu();
   check('CLI shares the saved account list',await js(()=>document.querySelectorAll('#ctx-menu [role="menuitemradio"]').length===2));
   const beforeSync=fixture.requests.filter(r=>r.params?.chatgptAccountId==='work@example.test').length;
   await js(()=>document.querySelector('#ctx-menu [aria-checked="false"]').click());
   await until(()=>fixture.requests.filter(r=>r.params?.chatgptAccountId==='work@example.test').length===beforeSync+2,'both running backends acknowledged');
   await until(()=>js(s=>document.querySelector(s).textContent==='切换账号',selector),'CLI switch settled');
   check('CLI switches both active backends without a browser',!accountPageOpened);
   await openMenu();
   await js(()=>document.querySelector('[data-act="account-export"]').click());
   await until(()=>fs.existsSync(exported),'CLI account export');
   check('CLI exports the same account records',JSON.parse(fs.readFileSync(exported,'utf8')).every(row=>
     entries.some(before=>before.email===row.email && before.access_token===row.access_token)) &&
     JSON.parse(fs.readFileSync(exported,'utf8')).length===entries.length);
   await finish(0);return;
 }
 if (process.argv.includes('--codex-background-only')) {
   const longRoot = path.join(temp, '这是一个适合验证提醒省略的超长项目目录名称'.repeat(3));
   fs.mkdirSync(longRoot);
   await js(async root=>{await App.setRoot(root);document.getElementById('ai-new').click();},longRoot);
   const notices = () => js(()=>document.querySelectorAll('#ai-background-status button').length);
   const sessions = [];
   for (let i=0; i<5; i++) {
     await until(()=>js(()=>AiPanel.aiState().dshSession?.canSend),'new session can send');
     assert(await js(i=>AiPanel.ask('HOLD_CODEX handoff fixture '+(i+1)),i));
     await until(()=>fixture.requests.filter(r=>r.method==='turn/start').length===i+1 &&
       js(()=>AiPanel.aiState().tasks[0]?.status==='active'),'start background fixture turn');
     await until(()=>typeof fixture.control.finishHandoff==='function','fixture can complete');
     sessions.push({id:await js(()=>AiPanel.aiState().current),finish:fixture.control.finishHandoff});
     fixture.control.finishHandoff = null;
     await js(()=>document.getElementById('ai-new').click());
   }
   check('Running background turns do not appear in the completion strip',await notices()===0 &&
     await js(()=>AiPanel.__testParked().backgroundRuns===5 && document.querySelector('#ai-background-status').classList.contains('hidden')));
   for (const entry of sessions.slice(0,4)) entry.finish();
   await until(async()=>await notices()===4,'four unread completed turns');
   for (const width of [380,1100]) {
     await js(width=>{ document.getElementById('ai-panel').style.width=width+'px'; },width);
     const fits = await js(()=>{
       const strip = document.getElementById('ai-background-status'), composer = document.querySelector('.ai-input-box');
       const rect = strip.getBoundingClientRect(), input = composer.getBoundingClientRect();
       const buttons = [...strip.querySelectorAll('button')];
       const label = buttons[0].querySelector('span');
       return Math.abs(input.left-rect.left)<1 && Math.abs(input.right-rect.right)<1 &&
         buttons.every(button=>button.offsetTop===buttons[0].offsetTop && button.offsetWidth<=strip.clientWidth) &&
         label.scrollWidth>label.clientWidth && getComputedStyle(label).textOverflow==='ellipsis' &&
         getComputedStyle(strip).overflowX==='auto';
     });
     check('Completed notices stay in one row within the composer width at '+width,fits);
     await capture('codex-background-completed-'+width);
   }
   await js(()=>{
     const strip=document.getElementById('ai-background-status');
     strip.scrollLeft=strip.scrollWidth;
   });
   check('Overflowed notices remain reachable by scrolling',await js(()=>document.getElementById('ai-background-status').scrollLeft>0));
   for (let i=0; i<4; i++) {
     await js(()=>document.querySelector('#ai-background-status button').click());
     await until(async()=>await notices()===3-i &&
       await js(id=>AiPanel.aiState().current===id && document.getElementById('ai-msgs').textContent.includes('交接前本轮已结束'),sessions[i].id),'open matching completed reply');
   }
   check('Viewing a completed reply removes only that notice and hides the empty strip',await js(()=>
     AiPanel.__testParked().backgroundRuns===1 && document.querySelector('#ai-background-status').classList.contains('hidden')));
   await finish(0);
   return;
 }

 if (process.argv.includes('--codex-skills-only')) {
   const input = value => js(value => {
     const field = document.getElementById('ai-input');
     field.value = value;
     field.setSelectionRange(value.length, value.length);
     field.dispatchEvent(new Event('input', { bubbles: true }));
   }, value);
   const key = (key,ctrlKey=false) => js((key,ctrlKey) => document.getElementById('ai-input').dispatchEvent(
     new KeyboardEvent('keydown', {key,ctrlKey,bubbles:true,cancelable:true})),key,ctrlKey);
   const options = () => js(() => [...document.querySelectorAll('.ai-skill-pop [role=option]')].map(option => option.textContent));
   await input('$ui');
   await until(async()=> (await options()).length===2,'skill choices');
   check('Skill picker scopes discovery to the active workspace and hides disabled skills',
     fixture.requests.some(request=>request.method==='skills/list'&&request.params.cwds[0]===roots[0]) &&
     (await options()).some(option=>option.includes('UI 设计师')&&option.includes('本地文件')) &&
     (await options()).some(option=>option.includes('来自 design-fixture')));
   await input('$missing');
   check('Unmatched text displays an empty skill list',await js(()=>document.querySelector('.ai-skill-pop').textContent.includes('没有匹配的技能')));
   await key('Escape');
   check('Escape leaves the draft intact',await js(()=>!document.querySelector('.ai-skill-pop')&&document.getElementById('ai-input').value==='$missing'));
   await input('$ui');
   await until(async()=> (await options()).length===2,'reopened skill choices');
   await capture('codex-skill-picker');
   await key('ArrowDown');
   await key('Tab');
   check('Keyboard selection inserts a token and does not send',await js(()=>document.getElementById('ai-input').value==='$ui-design-expert '&&!document.querySelector('.ai-skill-pop')) &&
     !fixture.requests.some(request=>request.method==='turn/start'));
   await input('$ui-design-expert HOLD_CODEX');
   await key('Enter');
   await until(()=>fixture.requests.some(request=>request.method==='turn/start'),'turn with skill');
   const sent = fixture.requests.find(request=>request.method==='turn/start').params.input;
   check('Turn start sends the exact selected source for duplicate names',
     sent[0].text==='$ui-design-expert HOLD_CODEX' &&
     sent.some(item=>item.type==='skill'&&item.name==='ui-design-expert'&&item.path===path.join(roots[0],'plugin','SKILL.md')));
   await input('$设计师');
   await until(async()=> (await options()).length===1,'steer skill choices by display name');
   await js(()=>document.querySelector('.ai-skill-pop [role=option]').click());
   await input('$ui-design-expert 补充当前轮');
   await until(()=>js(()=>!document.getElementById('ai-steer-submit').disabled),'turn can receive input');
   await key('Enter',true);
   await until(()=>fixture.requests.some(request=>request.method==='turn/steer'),'steer with skill');
   check('Insertion uses the selected skill without starting a new turn',
     fixture.requests.filter(request=>request.method==='turn/start').length===1 &&
     fixture.requests.find(request=>request.method==='turn/steer').params.input.some(item=>item.type==='skill'&&item.path===path.join(roots[0],'personal','SKILL.md')));
   await until(()=>js(()=>!document.getElementById('ai-input').value),'insertion accepted');
   await input('$layout-audit 下一轮检查布局');
   await key('Enter');
   await until(()=>fixture.requests.some(request=>request.method==='thread/queue/add'),'queue with skill');
   check('Manually typed unique skills are included in queued messages',
     fixture.requests.find(request=>request.method==='thread/queue/add').params.input.some(item=>item.type==='skill'&&item.name==='layout-audit'));
   await finish(0);
   return;
 }
 if (process.argv.includes('--codex-project-archive-only')) {
   const project='archive-project', empty='empty-archive-project';
   const active='019caa00-0000-7000-8000-000000000074', archived='019caa00-0000-7000-8000-000000000075';
   fixture.projects.push({id:project,name:'Project with chats',roots:[{path:roots[0]}]},
     {id:empty,name:'Empty project',roots:[{path:roots[1]}]});
   for (const [id, isArchived] of [[active,false],[archived,true]]) {
     fixture.threads.set(id,{id,projectId:project,cwd:roots[0],model:'offline-codex',historyMode:'paginated',
       name:isArchived?'Archived chat':'Active chat',updatedAt:1710000000,running:false,archived:isArchived,
       items:[{type:'agentMessage',text:'Original transcript'}]});
   }
   const hasGroup=id=>js(id=>!!document.querySelector('[data-codex-project="'+id+'"]'),id);
   const menuAction=(label, projectId)=>js((label,id)=>{
     if (id) {
       const target=document.querySelector('[data-codex-project="'+id+'"] [data-hist-toggle]');
       const bounds=target.getBoundingClientRect();
       target.dispatchEvent(new MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true,
         clientX:bounds.left+16,clientY:bounds.top+6}));
     } else document.querySelector('[data-hist-options]').click();
     [...document.querySelectorAll('#ctx-menu button')].find(button=>button.textContent===label).click();
   },label,projectId);
   await js(()=>App.showTool('sessions'));
   await until(()=>hasGroup(empty),'project catalog');
   await js((project,id)=>{
     const toggle=document.querySelector('[data-codex-project="'+project+'"] [data-hist-toggle]');
     if(toggle.getAttribute('aria-expanded')==='false')toggle.click();
     document.querySelector('[data-id="codex:'+id+'"] .ai-hist-open').click();
   },project,active);
   await until(()=>js(id=>AiPanel.aiState().current==='codex:'+id&&AiPanel.aiState().dshState==='ready',active),'existing conversation ready');
   await menuAction('归档',project);
   await menuAction('归档',empty);
   check('Archiving populated and empty projects hides them without switching or moving the open chat',
     await js((ids,session,root)=>ids.every(id=>!document.querySelector('[data-codex-project="'+id+'"]'))&&
       !document.querySelector('[data-id="codex:'+session+'"]')&&AiPanel.aiState().current==='codex:'+session&&App.root===root,
       [project,empty],active,roots[0]));
   await menuAction('查看已归档');
   check('Archived projects keep their original grouping, including an empty project',
     await js((project,empty,ids)=>!!document.querySelector('[data-codex-project="'+empty+'"]')&&
       ids.every(id=>document.querySelector('[data-id="codex:'+id+'"]').closest('[data-codex-project]').dataset.codexProject===project),
       project,empty,[active,archived]));
   await capture('codex-project-archive');
   await win.webContents.reload();
   await until(()=>js(()=>typeof App?.showTool==='function'&&!!document.getElementById('btn-open').onclick).catch(()=>false),'renderer reloaded');
   await js(()=>App.showTool('sessions'));
   await until(()=>js(()=>!document.querySelector('[data-hist-refresh]').disabled),'archive catalog refreshed');
   await menuAction('查看已归档');
   await until(()=>hasGroup(empty),'archived empty project survived reload');
   await menuAction('取消归档',empty);
   await menuAction('取消归档',project);
   await menuAction('返回会话列表');
   check('Restoring projects restores active chats and keeps individual archived chats archived',
     await hasGroup(empty)&&await js((project,live,archived)=>!!document.querySelector('[data-codex-project="'+project+'"] [data-id="codex:'+live+'"]')&&
       !document.querySelector('[data-id="codex:'+archived+'"]'),project,active,archived)&&
     !fixture.requests.some(request=>['thread/archive','thread/unarchive','project/update','project/delete'].includes(request.method)));
   await finish(0);
   return;
 }
 if (process.argv.includes('--codex-visualization-only')) {
   const id = '019caa00-0000-7000-8000-000000000003';
   fixture.projects.push({id:'viz-project',name:'演示项目',roots:[{path:roots[1]}]});
   fixture.threads.set(id,{id,projectId:'viz-project',cwd:roots[1],model:'offline-codex',historyMode:'paginated',
     name:'可视化会话',updatedAt:1710000000,running:false,items:[
       {type:'userMessage',content:[{type:'text',text:'演示预览'}]},
       {type:'agentMessage',text:'资源库演示\n\n'+createVisualizationMarker(path.join(temp,'standalone demos','custom folder'))+'\n\n可在演示中点击操作。'},
     ]});
   await js(()=>App.showTool('sessions'));
   await until(()=>js(id=>{
     const row=document.querySelector('[data-id="codex:'+id+'"]');
     if(!row)return false;
     const toggle=row.closest('.ai-hist-group').querySelector('[data-hist-toggle]');
     if(toggle.getAttribute('aria-expanded')==='false')toggle.click();
     row.querySelector('.ai-hist-open').click();
     return true;
   },id),'open Codex visualization history');
   await verifyVisualization();
   check('A preview outside both projects opens without changing the conversation or editor workspace',
     await js((editor,chat)=>App.root===editor&&AiPanel.dshView().rootId===chat,roots[0],roots[1]));
   await finish(0);
   return;
 }
 if (process.argv.includes('--codex-questions-only')) {
  for (const skip of [false, true]) {
   await js(()=>AiPanel.ask('ASK_USER_CODEX'));
   await until(()=>js(()=>!!document.querySelector('.ai-codex-question input')),'question appears in chat');
   if (!skip) {
    check('Question shows the options and disables answer until input exists', await js(()=>{
     const form=document.querySelector('.ai-codex-question');
     return form.textContent.includes('保留已有内容') && form.querySelector('textarea') &&
      form.querySelector('button[type="submit"]').disabled;
    }));
    await capture('codex-question');
   }
   await js(skip=>{
    const form=document.querySelector('.ai-codex-question');
    if(skip){form.querySelector('button[type="button"]').click();return;}
    form.querySelector('input').click();
    const custom=form.querySelector('textarea');
    custom.value='先保留正文';
    custom.dispatchEvent(new Event('input',{bubbles:true}));
    form.requestSubmit();
   },skip);
   await until(()=>js(()=>!document.querySelector('.ai-codex-question')&&
    !AiPanel.aiState().tasks.some(task=>task.status==='active')),'question closed and original turn continued');
  }
  const received=fixture.receipts.filter(receipt=>receipt.kind==='question');
  check('Answer and skip each finish their original turn once',
   received.length===2 && fixture.requests.filter(r=>r.method==='turn/start').length===2 &&
   JSON.stringify(received.map(entry=>entry.result))===JSON.stringify([
    {answers:{path:{answers:['继续当前方案','user_note: 先保留正文']}}}, {answers:{}},
   ]) && network.length===0);
  await js(()=>AiPanel.ask('ASK_ASYNC_CODEX'));
  await until(()=>js(()=>document.querySelectorAll('.ai-codex-question input').length===2),'async question card');
  check('Async question has options and a waiting state without a duplicate list',await js(()=>{
   const form=document.querySelector('.ai-codex-question');
   return form.textContent.includes('调整方向') && !!form.querySelector('textarea') &&
    form.querySelector('button').disabled && !form.querySelector('button[type="button"]') &&
    document.getElementById('ai-runstate').textContent.includes('等待回答') &&
    !document.getElementById('ai-msgs').textContent.includes('- 调整方向');
  }));
  await capture('codex-async-question');
  await js(()=>{
   const form=document.querySelector('.ai-codex-question');
   form.querySelectorAll('input')[1].click();
   form.requestSubmit();
  });
  await until(()=>js(()=>!document.querySelector('.ai-codex-question')&&
   document.getElementById('ai-msgs').textContent.includes('原轮次收到异步回答')),'async answer consumed');
  const starts=fixture.requests.filter(r=>r.method==='turn/start');
  const asyncReply=fixture.receipts.filter(receipt=>receipt.kind==='async-question');
  check('Async answer is inserted into the original thread and turn once',
   starts.length===3 && asyncReply.length===1 && asyncReply[0].threadId===starts[2].params.threadId &&
    asyncReply[0].turnId===fixture.requests.find(r=>r.method==='turn/steer').params.expectedTurnId &&
    JSON.parse(asyncReply[0].text.split('\n')[1])[0].answer==='调整方向' && network.length===0);
  await finish(0);
  return;
 }
 const pressLifecycle = async action => {
   const id = 'ai-codex-' + action.split('-').at(-1);
   await until(()=>js(({id,action})=>{
     const button = document.getElementById(id);
     if (button?.dataset.action !== action || !button.checkVisibility() || button.disabled) return false;
     button.click();
     return true;
   },{id,action}), action + ' toolbar button');
   await until(()=>lifecycleCalls.at(-1) === action, action + ' IPC');
 };
 const idleLifecycle = id => js(id => !document.getElementById('ai-codex-'+id).disabled, id);
 if (lifecycleOnly) {
   await until(()=>statusReads>0,'process status prefetched without clicking');
   check('Both lifecycle controls are visible and actionable while status is delayed', await js(()=>{
     const group = document.querySelector('.ai-codex-lifecycle');
     const buttons = [...group.querySelectorAll('button')];
     return group.checkVisibility() && buttons.map(button=>button.textContent).join(',')==='启动后台,打开桌面端' &&
       buttons.every(button=>!button.disabled) && !document.getElementById('ai-codex-manage');
   }));
   await capture('codex-lifecycle-buttons');
   let releaseAction;
   actionGate = { action: 'start-backend', wait: new Promise(resolve => { releaseAction = resolve; }) };
   await pressLifecycle('start-backend');
   check('Starting just the backend shows activity on that button and leaves Desktop actionable', await js(()=>{
     const backend = document.getElementById('ai-codex-backend');
     const desktop = document.getElementById('ai-codex-desktop');
     return backend.disabled && backend.getAttribute('aria-busy')==='true' &&
       !desktop.disabled && desktop.getAttribute('aria-busy')==='false' &&
       document.getElementById('ctx-menu').classList.contains('hidden');
   }));
   releaseAction();
   actionGate = null;
   await until(()=>js(()=>document.getElementById('ai-codex-backend').dataset.action==='stop-backend'),'backend started');
   check('Starting the backend does not start Desktop', lifecycle.backendRunning && !lifecycle.desktopRunning &&
     lifecycleCalls.join(',')==='start-backend');
   releaseStatus({ ok: true, supported: true, desktopAvailable: true, backendRunning: false, desktopRunning: false });
   statusGate = null;
   await js(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   check('A late status response cannot undo the completed operation', await js(()=>
     document.getElementById('ai-codex-backend').textContent==='停止后台'));
   await pressLifecycle('start-desktop');
   await until(()=>idleLifecycle('desktop'),'desktop ready');
   actionGate = { action: 'stop-desktop', wait: new Promise(resolve => { releaseAction = resolve; }) };
   await pressLifecycle('stop-desktop');
   await js(()=>document.getElementById('ai-codex-backend').click());
   check('The other control accepts its click while Desktop is still exiting',
     !lifecycleCalls.includes('stop-backend') && await js(()=>document.getElementById('ai-codex-backend').getAttribute('aria-busy')==='true'));
   releaseAction();
   actionGate = null;
   await until(()=>lifecycleCalls.at(-1)==='stop-backend' && idleLifecycle('backend'),'queued backend stop complete');
   check('The four toolbar actions affect their own process in click order', !lifecycle.backendRunning && !lifecycle.desktopRunning &&
     lifecycleCalls.join(',')==='start-backend,start-desktop,stop-desktop,stop-backend');
   await finish(0);
   return;
 }

 if (process.argv.includes('--codex-goal-only')) {
   const view = '#ai-codex-goal';
   const shown = () => js(selector => document.querySelector(selector)?.checkVisibility(), view);
   check('empty chat has no persistent placeholder for a goal', !await shown());
   await js(() => {
     const input = document.getElementById('ai-input');
     input.value = '/';
     input.setSelectionRange(1, 1);
     input.dispatchEvent(new Event('input', { bubbles: true }));
     [...document.querySelectorAll('.ai-at-name')].find(item => item.textContent === '/目标').parentElement.click();
   });
   await until(() => js(()=>document.querySelector('#ai-codex-goal form').checkVisibility()), 'inline goal editor');
   await js(()=>{
     const form = document.querySelector('#ai-codex-goal form');
     form.elements.objective.value = '完成目标验证，直到断言通过';
     form.requestSubmit();
   });
   const nativeGoal = () => [...fixture.threads.values()].find(thread=>thread.goal);
   const status = expected => js(expected => document.querySelector('.ai-goal-status').textContent === expected, expected);
   await until(()=>nativeGoal()?.goal.status === 'active' && status('进行中'), 'native goal and editor status');
   const thread = nativeGoal();
   check('goal opens a native thread with its current permission settings and preserves original objective',
     thread.goal.objective === '完成目标验证，直到断言通过' && !!thread.threadSettings.approvalPolicy &&
     fixture.requests.some(r=>r.method === 'thread/goal/set' && r.params.origin === 'user') &&
     !fixture.requests.some(r=>r.method === 'turn/start'));
   await capture('codex-goal-active');
   await js(()=>document.querySelector('[data-goal-action="pause"]').click());
   await until(()=>thread.goal.status === 'paused' && status('已暂停'), 'native pause');
   const reloaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
   win.webContents.reload();
   await reloaded;
   await until(()=>js(()=>!!window.App && !!window.AiPanel && !!document.getElementById('btn-open').onclick), 'reloaded app init');
   await js(async root=>{
     Object.defineProperty(document,'hidden',{value:false,configurable:true});
     await App.setRoot(root); App.showAi();
   },roots[0]);
   await until(()=>status('已暂停'), 'same native goal appears after reloading');
   check('native goal is restored with its original session after reload', await js(()=>document.querySelector('.ai-goal-objective').textContent==='完成目标验证，直到断言通过'));
   await js(()=>document.querySelector('[data-goal-action="resume"]').click());
   await until(()=>thread.goal.status === 'active' && status('进行中'), 'native resume');
   await js(()=>{
     const input = document.getElementById('ai-input');
     input.value = '/goal 完成更新后的验收';
     input.setSelectionRange(input.value.length, input.value.length);
     input.dispatchEvent(new Event('input',{bubbles:true}));
     input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
   });
   await until(()=>thread.goal.objective === '完成更新后的验收' && js(()=>!document.getElementById('ai-input').value), 'slash goal updates original native goal');
   check('pause and resume stay on the same thread and commands in the composer are consumed',
     fixture.requests.filter(r=>r.method==='thread/start').length === 1 &&
     await js(()=>!document.getElementById('ai-input').value));
   await js(()=>document.querySelector('[data-goal-action="clear"]').click());
   await until(async()=>!thread.goal && !await shown(), 'native clear');
   check('clearing the goal keeps the original conversation', fixture.threads.has(thread.id));
   await finish(0);
   return;
 }
 check('empty chat hides the jump controls',await js(()=>['ai-message-nav','ai-message-latest'].every(id=>getComputedStyle(document.getElementById(id)).display==='none')));
 await js(()=>{window.__codexGaps=[];let then=performance.now();setInterval(()=>{const now=performance.now();window.__codexGaps.push(now-then);then=now;},16);return AiPanel.ask('RETRY_CODEX 请读取合成文件');});await until(()=>js(()=>AiPanel.aiState().tasks[0]?.native?.phase==='retrying'),'native stream retry');check('four native stream disconnects are visible without claiming a generated reply',await js(()=>AiPanel.aiState().tasks[0].native.errorCode==='responseStreamDisconnected'&&AiPanel.aiState().tasks[0].native.assistantCharacters===0&&document.getElementById('ai-runstate').textContent.includes('重试')&&!document.getElementById('ai-msgs').textContent.includes('SENSITIVE_ERROR_MUST_NOT_APPEAR')));check('retry never resubmits the user turn',fixture.requests.filter(r=>r.method==='turn/start').length===1);await capture('codex-native-retrying');fixture.control.resumeRetry();await until(()=>js(()=>!!document.querySelector('.ai-dsh-permission button')),'native approval');check('native confirmation is visible and not auto-approved',!fixture.receipts.some(r=>r.kind==='approval')&&await js(()=>document.querySelector('.ai-dsh-permission').textContent.includes('Codex 原生')));await capture('codex-native-approval');await js(()=>{document.querySelector('.ai-dsh-permission button').click();return true;});await until(()=>js(()=>document.getElementById('ai-msgs').textContent.includes('CODEX_FINAL_SENTINEL')&&AiPanel.__testParked().currentRun==='completed'),'Codex completion');check('MyIDE dynamic tool traverses real IPC and permission authority',fixture.receipts.some(r=>r.kind==='dynamic'&&r.result.success&&JSON.stringify(r.result).includes('MYIDE_DYNAMIC_READ_SENTINEL')));check('one prompt and no synthetic native command was executed twice',fixture.requests.filter(r=>r.method==='turn/start').length===1&&fixture.requests.filter(r=>r.method==='thread/start').length===1);await capture('codex-connected-completed');
 const firstThread=fixture.requests.find(r=>r.method==='turn/start').params.threadId;await js(()=>AiPanel.ask('继续原来的会话'));await until(()=>js(()=>!!document.querySelector('.ai-dsh-permission button')),'second turn approval');await js(()=>{document.querySelector('.ai-dsh-permission button').click();return true;});await until(()=>fixture.receipts.filter(r=>r.kind==='dynamic').length===2&&js(()=>AiPanel.__testParked().currentRun==='completed'),'second done');check('continuation reuses the exact native thread without replaying user history',fixture.requests.filter(r=>r.method==='thread/start').length===1&&fixture.requests.filter(r=>r.method==='turn/start').every(r=>r.params.threadId===firstThread&&r.params.input.filter(i=>i.type==='text').length===1));
 const navigationResult=await js(async()=>{
   const settle=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   const box=document.getElementById('ai-msgs'), rail=document.getElementById('ai-message-nav');
   const preview=document.getElementById('ai-message-preview'), latest=document.getElementById('ai-message-latest');
   const panel=document.getElementById('ai-panel'), transcript=box.parentElement;
   const originalWidth=panel.style.width;
   panel.style.width='1000px';
   await settle();
   const wide=Number.parseFloat(getComputedStyle(box).paddingLeft);
   panel.style.width='320px';
   await settle();
   const padding=getComputedStyle(box), narrow=Number.parseFloat(padding.paddingLeft);
   if (!(wide>narrow&&narrow>=22&&padding.paddingLeft===padding.paddingRight)) return {wide,narrow,right:padding.paddingRight};
   const rows=[...box.querySelectorAll(':scope > .ai-user')], ticks=[...rail.children];
   if (!(rows.length===2&&ticks.length===rows.length&&!rail.hidden&&box.querySelector('.ai-assistant'))) return {sent:rows.length,ticks:ticks.length,railHidden:rail.hidden};
   const bounds=rail.getBoundingClientRect();
   const ticksCenter=(ticks[0].getBoundingClientRect().top+ticks.at(-1).getBoundingClientRect().bottom)/2;
   if (Math.abs(ticksCenter-(bounds.top+bounds.height/2))>1) return {ticksCenter,railCenter:bounds.top+bounds.height/2};
   const waitForScroll=top=>new Promise(resolve=>{
     const start=performance.now();
     function checkPosition(){
       if(Math.abs(box.scrollTop-top)<=1) resolve(true);
       else if(performance.now()-start>1000) resolve(false);
       else requestAnimationFrame(checkPosition);
     }
     requestAnimationFrame(checkPosition);
   });
   transcript.style.maxHeight='100px';
   box.scrollTop=box.scrollHeight;
   await settle();
   const bottom=box.scrollTop;
   ticks[0].dispatchEvent(new PointerEvent('pointerover',{bubbles:true}));
   if (preview.hidden||!preview.textContent.includes('RETRY_CODEX')||!preview.getAnimations().length) return {preview:preview.textContent,previewHidden:preview.hidden,animations:preview.getAnimations().length};
   const previewMotion=getComputedStyle(ticks[0],'::before').transitionDuration;
   if (previewMotion.split(', ').every(duration=>Number.parseFloat(duration)===0)) return {tickTransition:previewMotion};
   ticks[0].click();
   const startPosition=box.scrollTop, firstTarget=Math.max(0,rows[0].offsetTop-12);
   if (startPosition!==bottom || !await waitForScroll(firstTarget)) return {bottom,startPosition,firstTarget,actual:box.scrollTop};
   await settle();
   if (!(bottom>0&&box.scrollTop<bottom&&ticks[0].getAttribute('aria-current')==='true'&&getComputedStyle(latest).display!=='none'&&preview.hidden)) return {bottom,actual:box.scrollTop,active:ticks[0].getAttribute('aria-current'),latestDisplay:getComputedStyle(latest).display,previewHidden:preview.hidden};
   ticks[0].focus({preventScroll:true});
   ticks[0].dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
   if (document.activeElement!==ticks[1]) return {focus:document.activeElement?.outerHTML.slice(0,150)};
   latest.click();
   const expectedBottom=box.scrollHeight-box.clientHeight;
   const reachedBottom=await waitForScroll(expectedBottom);
   await settle();
   const latestDisplay=getComputedStyle(latest).display;
   const finalPosition=box.scrollTop;
   panel.style.width=originalWidth;
   transcript.style.maxHeight='';
   return reachedBottom&&latestDisplay==='none' || {bottom,expectedBottom,finalPosition,latestDisplay};
 });
 check('chat centers animated jump ticks for sent messages only',navigationResult===true,navigationResult===true?undefined:navigationResult);
 await js(()=>document.querySelector('#ai-message-nav > button').dispatchEvent(new PointerEvent('pointerover',{bubbles:true})));
 await capture('codex-message-navigation');
 await js(()=>document.getElementById('ai-message-nav').dispatchEvent(new PointerEvent('pointerleave')));
 await js(()=>AiPanel.ask('HOLD_CODEX 后台隔离'));
 await until(()=>fixture.requests.filter(r=>r.method==='turn/start').length===3,'held turn');
 await js(()=>{
   App.showTool('sessions');
   const input=document.getElementById('ai-input');input.value='保留草稿';input.dispatchEvent(new Event('input',{bubbles:true}));
   window.__heldSession={id:AiPanel.dshView().sessionId,row:document.querySelector('#ai-msgs .ai-user'),sidebar:document.querySelector('.ai-hist-dock')};
 });
 await js(async root=>{await App.setRoot(root);return true;},roots[1]);
 check('Switching editor projects keeps the Codex turn, transcript, sidebar and draft active',
   !fixture.requests.some(r=>r.method==='turn/interrupt')&&await js((original,editor)=>{
     const view=AiPanel.dshView(),held=window.__heldSession;
     return App.root===editor&&view.rootId===original&&view.sessionId===held.id&&!view.page.projectContext&&
       AiPanel.__testParked().currentRun==='active'&&AiPanel.__testParked().backgroundRuns===0&&
       held.row===document.querySelector('#ai-msgs .ai-user')&&held.sidebar===document.querySelector('.ai-hist-dock')&&
       !document.querySelector('#panel-sessions').classList.contains('hidden')&&document.getElementById('ai-input').value==='保留草稿';
   },roots[0],roots[1]));
 await js(()=>{const input=document.getElementById('ai-input');input.value='补充当前轮';input.dispatchEvent(new Event('input',{bubbles:true}));});
 await until(()=>js(()=>!document.getElementById('ai-steer-submit').disabled),'native steer available');
 await js(()=>document.getElementById('ai-input').dispatchEvent(
   new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true})));
 await until(()=>js(()=>document.getElementById('ai-msgs').textContent.includes('补充当前轮')&&!document.getElementById('ai-input').value),'steer consumption');
 check('MyIDE inserts into the exact active Codex turn without starting another turn',
   fixture.requests.filter(r=>r.method==='turn/steer').length===1&&fixture.requests.filter(r=>r.method==='turn/start').length===3);
 await js(async root=>{await App.setRoot(root);return true;},roots[0]);
 await js(()=>{
   const input = document.getElementById('ai-input');
   input.value = '从待发队列插入当前轮';
   input.dispatchEvent(new Event('input', { bubbles: true }));
   document.getElementById('ai-input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
 });
 const held = fixture.threads.get(firstThread);
 await until(()=>held.inputQueue?.length === 1 && js(()=>{
   const insert = document.querySelector('[data-queue-action="steerQueued"]');
   return !document.getElementById('ai-input').value && insert?.checkVisibility() && !insert.disabled;
 }), 'queued message has its own insert button with an empty composer');
 const queued = held.inputQueue[0];
 await capture('codex-queued-insert');
 await js(()=>{
   const input = document.getElementById('ai-input');
   input.value = '保留我的新草稿';
   input.dispatchEvent(new Event('input', { bubbles: true }));
   document.querySelector('[data-queue-action="steerQueued"]').click();
 });
 await until(()=>!held.inputQueue.length && js(()=>
   document.getElementById('ai-msgs').textContent.includes('从待发队列插入当前轮') &&
   document.getElementById('ai-input-queue').classList.contains('hidden')), 'queued input consumed in the current turn');
 const relocation = fixture.requests.find(r=>r.method === 'turn/steer' && r.params.clientUserMessageId === queued.clientUserMessageId);
 const removal = fixture.requests.find(r=>r.method === 'thread/queue/delete' && r.params.queuedSubmissionId === queued.id);
 check('Queued Codex input moves into the same turn once and leaves the composer draft intact',
   relocation?.params.expectedTurnId === held.turn.id && relocation.params.input[0].text === queued.input[0].text &&
   fixture.requests.indexOf(removal) > fixture.requests.indexOf(relocation) &&
   fixture.requests.filter(r=>r.method === 'turn/start').length === 3 &&
   await js(()=>document.getElementById('ai-input').value === '保留我的新草稿' &&
     [...document.querySelectorAll('#ai-msgs .ai-user')].filter(row=>row.textContent.includes('从待发队列插入当前轮')).length === 1));
 await js(()=>{const input=document.getElementById('ai-input');input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));});
 await js(()=>{document.getElementById('ai-send').click();return true;});await until(()=>fixture.requests.some(r=>r.method==='turn/interrupt')&&js(()=>AiPanel.__testParked().currentRun!=='active'),'interrupt');check('stop targets only the owned thread and no DSH queue is advertised',fixture.requests.find(r=>r.method==='turn/interrupt').params.threadId===firstThread&&await js(()=>document.getElementById('ai-input-queue').classList.contains('hidden')&&document.getElementById('ai-running-input-actions').classList.contains('hidden')));
 const externalId='019caa00-0000-7000-8000-000000000003';
 const recentId='019caa00-0000-7000-8000-000000000005';
 const implicitId='019caa00-0000-7000-8000-00000000000f';
 const primaryRoot=roots[0]+'-worktree', emptyRoot=path.join(temp,'empty-desktop-project');
 fs.mkdirSync(process.env.CODEX_HOME,{recursive:true});
 fs.writeFileSync(path.join(process.env.CODEX_HOME,'.codex-global-state.json'),JSON.stringify({
   'local-projects':{'desktop-legacy-b':{id:'desktop-legacy-b'}},
   'app-server-project-id-by-legacy-project-id-by-host':{['local:'+process.env.CODEX_HOME]:{'desktop-legacy-b':'desktop-b'}},
   'sidebar-project-expanded-v1-codex:desktop-legacy-b':true,
   'projectless-thread-ids':[recentId],
   'thread-project-assignments':{[externalId]:{projectKind:'local',projectId:'desktop-legacy-b'}},
   'thread-project-membership-host-ids':{[externalId]:'local'},
 }));
 fs.mkdirSync(emptyRoot);
 fs.mkdirSync(primaryRoot);
 fixture.projects.push({id:'desktop-empty',name:'桌面空项目',roots:[{path:emptyRoot},{path:roots[1]}]},
   {id:'desktop-b',name:'桌面工程 B',roots:[{path:primaryRoot},{path:roots[1]}]});
 fixture.threads.set(recentId,{id:recentId,projectId:'desktop-b',cwd:primaryRoot,model:'offline-codex',historyMode:'paginated',name:'主动移出项目的会话',updatedAt:1710000001,running:false,items:[]});
 fixture.threads.set(implicitId,{id:implicitId,projectId:null,cwd:primaryRoot,model:'offline-codex',historyMode:'paginated',name:'项目主目录里的旧会话',updatedAt:1709999999,running:false,items:[]});
 const picture=path.join(roots[1],'native-preview.png');
  const pixels=Buffer.alloc(240*320*4);
 for(let i=0;i<pixels.length;i+=4){pixels[i]=80;pixels[i+1]=160;pixels[i+2]=55;pixels[i+3]=255;}
 fs.writeFileSync(picture,nativeImage.createFromBitmap(pixels,{width:240,height:320}).toPNG());
 const secondPicture=path.join(roots[1],'native-preview-second.png');
 fs.writeFileSync(secondPicture,nativeImage.createFromPath(picture).resize({width:120}).toPNG());
 const widePicture=path.join(roots[1],'wide-preview.png');
 fs.writeFileSync(widePicture,nativeImage.createFromBitmap(Buffer.alloc(1280*720*4,255),{width:1280,height:720}).toPNG());
 const markdownPicture='![Wide preview]('+widePicture.replace(/\\/g,'/')+')';
 const buildDirectory=path.join(emptyRoot,'nested','历史 输出');
 fs.mkdirSync(buildDirectory,{recursive:true});
 fs.writeFileSync(path.join(buildDirectory,'report.txt'),'directory child');
 const directoryLink='[历史输出目录]('+encodeURI(buildDirectory.replace(/\\/g,'/'))+')';
 const mixedMessage='带图片的历史消息\n保留 <标签> 和 & 符号';
 const visualizationMarker=createVisualizationMarker();
 fixture.threads.set(externalId,{id:externalId,projectId:'desktop-empty',cwd:roots[1],model:'offline-codex',historyMode:'paginated',name:'桌面 Codex 外部会话',updatedAt:1710000000,running:false,queueListUnavailable:true,
  items:[{type:'userMessage',content:[{type:'text',text:'CODEX_PREVIOUS_QUESTION'}]},
   {type:'imageGeneration',id:'generated-cover',status:'completed',savedPath:picture},
   {type:'agentMessage',text:'CODEX_PREVIOUS_ANSWER\n\n'+directoryLink+'\n\n'+markdownPicture+'\n\n'+visualizationMarker},
   {type:'userMessage',content:[{type:'text',text:mixedMessage},{type:'localImage',path:picture},{type:'localImage',path:secondPicture}]}]});
 const earlierTurns=fixture.requests.filter(r=>r.method==='turn/start').length;
 await js(()=>App.showTool('sessions'));
 await until(()=>js(()=>[...document.querySelectorAll('.ai-hist-nm')].some(node=>node.textContent==='桌面 Codex 外部会话')),'external catalog');
 const firstProject=fixture.projects.find(project=>project.roots.some(root=>root.path===roots[0]));
 check('First send registers an unlisted project and gives the native thread its project ID',
   firstProject?.name===path.basename(roots[0])&&fixture.requests.find(r=>r.method==='thread/start').params.projectId===firstProject.id);
 await until(()=>js(id=>{
   const toggle=[...document.querySelectorAll('[data-codex-project]')].find(group=>group.dataset.codexProject===id)?.querySelector('[data-hist-toggle]');
   return toggle?.getAttribute('aria-current')==='location'&&toggle.getAttribute('aria-expanded')==='true';
 },firstProject.id),'bound Codex project expanded');
 check('the selected MyIDE workspace expands its bound Codex project',true);
 check('a project expanded in Codex Desktop starts collapsed in MyIDE',await js(()=>
   document.querySelector('[data-codex-project="desktop-b"] [data-hist-toggle]')?.getAttribute('aria-expanded')==='false'));
 await capture('codex-project-binding');
 check('Codex sidebar follows Desktop moves, primary roots, and explicit removal from a project',await js(firstProjectName=>{
   const groups=[...document.querySelectorAll('.ai-hist-rows > .ai-hist-group')];
   const project=document.querySelector('[data-codex-project="desktop-b"]'), recent=document.querySelector('[data-codex-recent]');
   return JSON.stringify(groups.map(group=>group.querySelector('.ai-hist-workspace-name').textContent))===JSON.stringify([firstProjectName,'桌面空项目','桌面工程 B','最近'])&&
     [...project.querySelectorAll('.ai-hist-nm')].map(row=>row.textContent).join('|')==='桌面 Codex 外部会话|项目主目录里的旧会话'&&
     !document.querySelector('[data-codex-project="desktop-empty"] .ai-hist-nm')&&
     [...recent.querySelectorAll('.ai-hist-nm')].some(node=>node.textContent==='主动移出项目的会话')&&
     !recent.querySelector('[data-hist-jump]');
 },firstProject.name));

 if (process.argv.includes('--codex-activity-only')) {
    const showView = view => js(view => document.querySelector('[data-hist-view="' + view + '"]').click(),view);
    const rowHas = (id, marker) => js((id,marker)=>
      !!document.querySelector('[data-id="codex:' + id + '"] ' + marker),id,marker);
    const presentIds = () => js(()=>
      [...document.querySelectorAll('#panel-sessions .ai-hist-row')].map(row=>row.dataset.id).sort());
    const expected = [externalId,implicitId].map(id=>'codex:'+id).sort();
    const external = fixture.threads.get(externalId);
    const implicit = fixture.threads.get(implicitId);
    const recent = fixture.threads.get(recentId);
    check('Both session views are directly visible in the sidebar header',await js(()=>{
      const all = document.querySelector('[data-hist-view="all"]');
      const activity = document.querySelector('[data-hist-view="activity"]');
      const a = all.getBoundingClientRect(), b = activity.getBoundingClientRect();
      return all.checkVisibility() && activity.checkVisibility() && a.top === b.top && a.right <= b.left &&
        all.getAttribute('aria-pressed') === 'true' && activity.getAttribute('aria-pressed') === 'false';
    }));
    external.desktopRunning = implicit.desktopRunning = true;
    await until(async()=>await rowHas(externalId,'.ai-hist-run') && await rowHas(implicitId,'.ai-hist-run'),'two background turns detected');
    external.turn = {id:'activity-filter-completed',status:'completed'};
    external.desktopRunning = false;
    await until(()=>rowHas(externalId,'.ai-hist-unread'),'background completion detected');

    await js(()=>{Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>true});});
    await showView('activity');
    const snapshot = await presentIds();
    check('Activity lists only running and completed unread sessions and opens their project',
      JSON.stringify(snapshot) === JSON.stringify(expected) &&
      await js(()=>document.querySelector('[data-hist-view="activity"]').getAttribute('aria-pressed') === 'true' &&
        document.querySelector('[data-codex-project="desktop-b"] [data-hist-toggle]').getAttribute('aria-expanded') === 'true' &&
        !document.querySelector('[data-codex-project="desktop-empty"]')), {snapshot,expected});
    await capture('codex-activity-filter');

    await js(id=>{
      document.querySelector('[data-id="codex:' + id + '"] .ai-hist-open').click();
    },externalId);
    await until(async()=>await rowHas(externalId,'.ai-hist-open') && !(await rowHas(externalId,'.ai-hist-unread')) &&
      await js(()=>document.getElementById('ai-msgs').textContent.includes('CODEX_PREVIOUS_ANSWER')),'viewing clears the unread badge and retains the filtered row');

    recent.desktopRunning = true;
    implicit.turn = {id:'activity-filter-stopped',status:'interrupted'};
    implicit.desktopRunning = false;
    await until(async()=>!(await rowHas(implicitId,'.ai-hist-run')),'catalog refreshed after activity changed');
    check('Viewing, stopping, and starting turns do not alter the snapshot',
      JSON.stringify(await presentIds()) === JSON.stringify(expected));
    await showView('activity');
    check('Clicking the activity control again replaces the snapshot',
      JSON.stringify(await presentIds()) === JSON.stringify(['codex:'+recentId]));
    await showView('all');
    check('All restores the regular tree immediately with its previous collapsed state',await js(()=>
      document.querySelector('[data-hist-view="all"]').getAttribute('aria-pressed') === 'true' &&
      !!document.querySelector('[data-codex-project="desktop-empty"]') &&
      document.querySelector('[data-codex-project="desktop-b"] [data-hist-toggle]').getAttribute('aria-expanded') === 'false'));
    await finish(0);
    return;
 }

 if (process.argv.includes('--codex-sync-only')) {
   await js(()=>{
     const project=document.querySelector('[data-codex-project="desktop-b"]');
     const toggle=project.querySelector('[data-hist-toggle]');
     if (toggle.getAttribute('aria-expanded')==='false') toggle.click();
     [...project.querySelectorAll('.ai-hist-open')].find(row=>row.textContent.includes('桌面 Codex 外部会话')).click();
   });
   const transcript=sample=>js(sample=>document.getElementById('ai-msgs').textContent.includes(sample),sample);
   await until(()=>transcript('CODEX_PREVIOUS_ANSWER'),'original Desktop transcript');
   await js(()=>{
     const input=document.getElementById('ai-input');
     input.value='保留草稿';
     input.dispatchEvent(new Event('input',{bubbles:true}));
   });
   const thread=fixture.threads.get(externalId);
   thread.recencyAt=thread.updatedAt;
   await sleep(6200);
   thread.updatedAt++;
   thread.items.push({type:'userMessage',id:'quick-user',content:[{type:'text',text:'DESKTOP_QUICK_INPUT'}]},
     {type:'agentMessage',id:'quick-reply',text:'DESKTOP_QUICK_COMPLETED'});
   await until(()=>transcript('DESKTOP_QUICK_COMPLETED'),'completed turn discovered by normal catalog poll');
   check('a Desktop turn completed between polls updates the idle conversation and keeps the draft',
     await transcript('DESKTOP_QUICK_INPUT') && await js(()=>document.getElementById('ai-input').value==='保留草稿'));
   thread.items.push({type:'agentMessage',id:'same-time',text:'DESKTOP_SAME_TIMESTAMP'});
   await js(()=>window.dispatchEvent(new Event('focus')));
   await until(()=>transcript('DESKTOP_SAME_TIMESTAMP'),'focus refresh even when the catalog revision is unchanged');
   check('returning to MyIDE refreshes the open thread even with unchanged catalog metadata',true);
   await finish(0);
   return;
 }

 if (process.argv.includes('--codex-mode-switch-only')) {
   const openExternal = () => js(()=>{
     const group = document.querySelector('[data-codex-project="desktop-b"]');
     const toggle = group.querySelector('[data-hist-toggle]');
     if (toggle.getAttribute('aria-expanded') === 'false') toggle.click();
     [...group.querySelectorAll('.ai-hist-open')].find(row=>row.textContent.includes('Codex')).click();
   });
   const selected = () => js(()=>({
     engine: document.getElementById('ai-engine').value,
     root: AiPanel.dshView().rootId,
     id: AiPanel.dshView().sessionId,
     hostId: AiPanel.dshView().foreignHostId,
   }));
   const switchMode = mode => js(async mode=>{
     const engine = document.getElementById('ai-engine');
     engine.value = mode;
     await engine.onchange();
   },mode);
   await openExternal();
   await until(()=>js(()=>document.getElementById('ai-msgs').textContent.includes('CODEX_PREVIOUS_ANSWER')),'foreign conversation shown');
   const expected = await selected();
   assert.equal(expected.hostId,externalId);
   await js(()=>{
     const input=document.getElementById('ai-input');
     input.value='保留另一个工程的草稿';
     input.dispatchEvent(new Event('input',{bubbles:true}));
   });
   const starts = fixture.requests.filter(request=>request.method==='turn/start').length;
   await switchMode('standard');
   assert.equal((await selected()).engine,'standard');
   await switchMode('codex');
   await until(()=>js(()=>AiPanel.aiState().dshState==='ready' &&
     document.getElementById('ai-msgs').textContent.includes('CODEX_PREVIOUS_ANSWER')),'return to the original foreign conversation');
   check('Switching modes restores the same foreign Codex thread and draft without sending',
     JSON.stringify(await selected()) === JSON.stringify(expected) &&
     fixture.requests.filter(request=>request.method==='turn/start').length===starts &&
     await js(()=>document.getElementById('ai-input').value==='保留另一个工程的草稿'));

   await switchMode('standard');
   const external = fixture.threads.get(externalId);
   fixture.threads.delete(externalId);
   await switchMode('codex');
   await until(()=>js(()=>AiPanel.dshView().access==='blocked'),'original thread temporarily unavailable');
   check('An unavailable original thread cannot send a message to a fallback session',
     JSON.stringify(await selected())===JSON.stringify(expected) &&
     await js(()=>document.getElementById('ai-send').disabled));
   fixture.threads.set(externalId,external);
   await js(()=>document.getElementById('ai-dsh-reconnect').click());
   await until(()=>js(()=>AiPanel.dshView().access==='ready' && AiPanel.aiState().dshState==='ready'),'retry original thread');

   await js(()=>AiPanel.ask('HOLD_CODEX 右栏恢复'));
   await until(()=>fixture.requests.some(request=>request.method==='turn/start' && request.params.threadId===externalId),'foreign turn started');
   await until(()=>js(()=>AiPanel.__testParked().currentRun==='active' &&
     document.getElementById('ai-msgs').textContent.includes('离线 Codex 已开始。')),'foreign stream attached');
   await js(()=>{App.setAiOpen(false);});
   assert(await js(()=>AiPanel.__testParked().backgroundRuns>0));
   await js(()=>{App.showAi();});
   check('Reopening the right panel restores the running foreign Codex thread',
     JSON.stringify(await selected())===JSON.stringify(expected) &&
     await js(()=>AiPanel.__testParked().currentRun==='active' &&
       document.getElementById('ai-msgs').textContent.includes('离线 Codex 已开始。')));
   await finish(0);
   return;
 }

 if (process.argv.includes('--codex-order-only')) {
   const project = id => '[data-codex-project="' + id + '"]';
   const group = (id = '') => '#panel-sessions ' + project(id);
   const row = (id, threadId) => group(id) + ' .ai-hist-row[data-codex-order-id="' + threadId + '"]';
   const head = id => group(id) + ' .ai-hist-group-head';
   const order = async () => js(() => {
     const rows = document.querySelector('#panel-sessions .ai-hist-rows');
     return {
       projects: [...rows.querySelectorAll(':scope > [data-codex-project]')].map(node => node.dataset.codexProject),
       sessions: [...rows.querySelectorAll('[data-codex-project="desktop-b"] .ai-hist-row')].map(node => node.dataset.codexOrderId),
       recentLast: rows.lastElementChild.hasAttribute('data-codex-recent'),
       root: App.root,
       active: rows.querySelector('.ai-hist-row.cur')?.dataset.id || '',
     };
   });
   const fireDrag = (from, to, action, after = false) => js((from, to, action, after) => {
     const source = document.querySelector(from), target = document.querySelector(to);
     if (!source?.draggable || !target?.draggable) throw Error('Missing draggable history row');
     if (!window.__codexHistoryTransfer) window.__codexHistoryTransfer = new DataTransfer();
     const dataTransfer = window.__codexHistoryTransfer;
     const fire = (node, type) => {
       const bounds = node.getBoundingClientRect();
       return node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer,
         clientY: bounds.top + bounds.height * (after ? .75 : .25) }));
     };
     if (action === 'hover' || action === 'move') fire(source, 'dragstart');
     const targetAccepted = !fire(target, 'dragover');
     if (action === 'move' || action === 'drop') fire(target, 'drop');
     if (action !== 'hover') {
       fire(source, 'dragend');
       window.__codexHistoryTransfer = null;
     }
     return targetAccepted;
   }, from, to, action, after);
   await js(() => {
     const title = document.querySelector('[data-codex-project="desktop-b"] [data-hist-toggle]');
     if (title.getAttribute('aria-expanded') === 'false') title.click();
   });
   const initial = await order();
   const nativeWrites = () => fixture.requests.filter(request => /^(turn\/start|project\/|thread\/(?:start|settings\/update))/.test(request.method) &&
     !request.method.endsWith('/list')).length;
   const before = nativeWrites();
   const sidebarFile=path.join(process.env.CODEX_HOME,'.codex-global-state.json');
   const desktopState=JSON.parse(fs.readFileSync(sidebarFile,'utf8'));
   const changeDesktopOrder = nativeOrder => fs.writeFileSync(sidebarFile,JSON.stringify({...desktopState,
     'unified-sidebar-project-order-v1':['codex:project:desktop-empty','codex:project:desktop-b'],
     'flat-project-sidebar-preferences-v1':{projectSortMode:'manual'},
     'sidebar-project-thread-orders':{'desktop-legacy-b':{threadIds:nativeOrder}}
   }));
   const refresh = async () => {
     await js(() => document.querySelector('#panel-sessions [data-hist-refresh]').click());
     await until(() => js(() => !document.querySelector('#panel-sessions [data-hist-refresh]').disabled), 'refresh finishes');
   };
   changeDesktopOrder([implicitId,externalId]);
   await refresh();
   check('Desktop order changes leave the initial MyIDE order intact before the first drag',
     JSON.stringify(await order()) === JSON.stringify(initial));
   await fireDrag(head('desktop-b'), head('desktop-empty'), 'hover');
   check('drag preview marks the exact insertion side', await js(selector =>
     document.querySelector(selector).dataset.codexDrop === 'before', head('desktop-empty')));
   await capture('codex-project-reorder');
   await fireDrag(head('desktop-b'), head('desktop-empty'), 'drop');
   await fireDrag(row('desktop-b', externalId), row('desktop-b', implicitId), 'move', true);
   const sorted = await order();
   check('projects and sessions reorder independently', JSON.stringify(sorted.projects) === JSON.stringify([firstProject.id, 'desktop-b', 'desktop-empty']) &&
     JSON.stringify(sorted.sessions) === JSON.stringify([implicitId, externalId]) && sorted.recentLast);
   const firstSession = await js(id => '#panel-sessions [data-codex-project="' + id +
     '"] [data-codex-order-id="' + document.querySelector('[data-codex-project="' + id + '"] .ai-hist-row').dataset.codexOrderId + '"]', firstProject.id);
   const invalid = await fireDrag(row('desktop-b', externalId), firstSession, 'move');
   await fireDrag(head('desktop-b'), head('desktop-empty'), 'hover', true);
   await fireDrag(head('desktop-b'), head('desktop-empty'), 'cancel', true);
   check('cancelled and cross-project drags keep the order and selected workspace', !invalid &&
     JSON.stringify(await order()) === JSON.stringify(sorted) && sorted.root === initial.root && sorted.active === initial.active &&
     await js(() => !document.querySelector('[data-codex-drop], .ai-hist-dragging')) && nativeWrites() === before);
   changeDesktopOrder([externalId,implicitId]);
   await refresh();
   check('directory refresh retains custom order', JSON.stringify(await order()) === JSON.stringify(sorted));
   await js(id=>document.querySelector('[data-codex-project="'+id+'"] [data-hist-toggle][aria-expanded="true"]').click(),firstProject.id);
   const desktopBeforeReload=JSON.parse(fs.readFileSync(sidebarFile,'utf8'));
   desktopBeforeReload['sidebar-project-expanded-v1-codex:desktop-legacy-b']=false;
   desktopBeforeReload['sidebar-project-expanded-v1-codex:'+firstProject.id]=true;
   fs.writeFileSync(sidebarFile,JSON.stringify(desktopBeforeReload));
   await js(() => localStorage.setItem('myide-codex-sidebar-sort','desktop'));

   const reloaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
   win.webContents.reload();
   await reloaded;
   await until(() => js(() => !!window.App && !!window.AiPanel && !!document.getElementById('btn-open').onclick), 'reloaded app init');
   await js(async root => {
     Object.defineProperty(document,'hidden',{value:false,configurable:true});
     await App.setRoot(root);
     App.showAi();
     await AiPanel.setConfig({ engine:'codex', autoIdeContext:false, injectMyideRules:false });
     App.showTool('sessions');
   }, roots[0]);
   await until(() => js(() => !!document.querySelector('#panel-sessions [data-codex-project="desktop-b"] .ai-hist-row')), 'reloaded catalog');
   const restored = await order();
   check('explicit MyIDE expand and collapse choices survive reload, including a collapsed current project',
     await js(id=>{
       const toggle=project=>document.querySelector('[data-codex-project="'+project+'"] [data-hist-toggle]');
       return toggle(id)?.getAttribute('aria-current')==='location'&&toggle(id)?.getAttribute('aria-expanded')==='false'&&
         toggle('desktop-b')?.getAttribute('aria-expanded')==='true';
     },firstProject.id));
   await capture('codex-project-expansion-restored');
   check('custom order survives reloading the renderer with the legacy follow preference', JSON.stringify(restored.projects) === JSON.stringify(sorted.projects) &&
     JSON.stringify(restored.sessions) === JSON.stringify(sorted.sessions) && restored.recentLast);
   const newest='019caa00-0000-7000-8000-000000000110';
   fixture.threads.set(newest,{ ...fixture.threads.get(implicitId),id:newest,name:'会话排序目标',updatedAt:Date.now()/1000 });
   await js(()=>document.querySelector('#panel-sessions [data-hist-refresh]').click());
   await until(()=>js(selector=>!!document.querySelector(selector),row('desktop-b',newest)),'batch drag target available');
   check('new conversations prepend before the stored order',
     JSON.stringify((await order()).sessions) === JSON.stringify([newest,...sorted.sessions]));
   await js(({first,second})=>{
     const toggle=document.querySelector('[data-codex-project="desktop-b"] [data-hist-toggle]');
     if(toggle.getAttribute('aria-expanded')==='false')toggle.click();
     for(const selector of [first,second])document.querySelector(selector+' .ai-hist-open')
       .dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey:true}));
   },{first:row('desktop-b',implicitId),second:row('desktop-b',externalId)});
   await fireDrag(row('desktop-b',implicitId),row('desktop-b',newest),'move',true);
   const movedTogether=(await order()).sessions;
   const selectedInProject=await js(()=>document.querySelectorAll('[data-codex-project="desktop-b"] .ai-hist-row[data-batch-selected]').length);
   check('dragging selected sessions moves them together and preserves their relative order',
     JSON.stringify(movedTogether)===JSON.stringify([newest,implicitId,externalId]) && selectedInProject===2,
     {movedTogether,selectedInProject});
   changeDesktopOrder([externalId,newest,implicitId]);
   await refresh();
   const unchanged = await order();
   check('MyIDE keeps its project and session order without writing to Codex',
     JSON.stringify(unchanged.projects) === JSON.stringify(sorted.projects) &&
     JSON.stringify(unchanged.sessions) === JSON.stringify(movedTogether) && nativeWrites() === before);
   await capture('codex-local-order');
   await js(selector => {
     const project = document.querySelector(selector);
     project.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }));
     [...document.querySelectorAll('#ctx-menu button')].find(button => button.textContent === '新建会话').click();
   }, head('desktop-b'));
   await until(() => js(() => AiPanel.aiState().dshState === 'ready'), 'project draft is ready');
   const draftId = await js(() => AiPanel.aiState().current);
   await until(() => js(selector => !!document.querySelector(selector), row('desktop-b', draftId)), 'draft row');
   await fireDrag(row('desktop-b', draftId), row('desktop-b', movedTogether[0]), 'move');
   check('pending draft can be reordered', JSON.stringify((await order()).sessions) === JSON.stringify([draftId, ...movedTogether]));
   const prompt = 'HOLD_CODEX sidebar order fixture';
   await js(text => AiPanel.ask(text), prompt);
   const sent = () => fixture.requests.find(request => request.method === 'turn/start' && request.params.input[0]?.text === prompt);
   await until(sent, 'first message sent from the reordered draft');
   const threadId = sent().params.threadId;
   await refresh();
   await until(() => js(selector => !!document.querySelector(selector), row('desktop-b', threadId)), 'native session replaces draft');
   check('native session takes the place of the pending draft',
     JSON.stringify((await order()).sessions) === JSON.stringify([threadId, ...movedTogether]),
     { expected: [threadId, ...movedTogether], observed: (await order()).sessions });
   const storedOrder = await js(() => JSON.parse(localStorage.getItem('myide-codex-sidebar-order'))['codex-project:desktop-b']);
   check('stored order replaces the draft ID in place', storedOrder[0] === threadId && !storedOrder.includes(draftId));
   fixture.threads.get(externalId).updatedAt = Date.now() / 1000 + 90;
   await refresh();
   check('updated activity does not move existing projects or sessions',
     JSON.stringify((await order()).projects) === JSON.stringify(sorted.projects) &&
     JSON.stringify((await order()).sessions) === JSON.stringify([threadId, ...movedTogether]));
   await finish(0);
   return;
 }
 const stateFile=path.join(process.env.CODEX_HOME,'.codex-global-state.json');
 const desktopState=JSON.parse(fs.readFileSync(stateFile,'utf8'));
 fs.writeFileSync(stateFile,JSON.stringify({...desktopState,'app-server-pending-project-deletions-by-host':{
   ['local:'+process.env.CODEX_HOME]:{'desktop-empty':{projectId:'desktop-empty',deleteAfterMs:Date.now()+60000}}
 }}));
 await js(()=>window.dispatchEvent(new Event('focus')));
 await until(()=>js(()=>!document.querySelector('[data-codex-project="desktop-empty"]')),'removed Codex project disappears');
 assert(fixture.projects.some(project=>project.id==='desktop-empty'));
 fs.writeFileSync(stateFile,JSON.stringify(desktopState));
 await js(()=>window.dispatchEvent(new Event('focus')));
 await until(()=>js(()=>!!document.querySelector('[data-codex-project="desktop-empty"]')),'undo restores Codex project');
 check('Codex project disappears during the desktop undo window and Undo restores it',true);
 await js(()=>{
   const head=document.querySelector('[data-codex-project="desktop-empty"] .ai-hist-group-head');
   head.dispatchEvent(new MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true}));
   [...document.querySelectorAll('#ctx-menu button')].find(button=>button.textContent==='重命名').click();
 });
 await until(()=>js(()=>document.querySelector('.ai-hist-name-form input')?.value==='桌面空项目'),'project rename input');
 const draftRename=async (selector,title,updateCatalog)=>{
   await js((selector,title)=>{
     window.__renameAnchor=document.querySelector(selector);
     const input=document.querySelector('.ai-hist-name-form input');
     input.value=title;
     input.setSelectionRange(1,3);
   },selector,title);
   updateCatalog();
   await js(()=>window.dispatchEvent(new Event('focus')));
   await until(()=>js(()=>!window.__renameAnchor.isConnected),'catalog replaced rename target row');
   return js(title=>{
     window.dispatchEvent(new Event('blur'));
     const input=document.querySelector('#ctx-menu:not(.hidden) .ai-hist-name-form input');
     return input?.value===title&&input===document.activeElement&&input.selectionStart===1&&input.selectionEnd===3;
   },title);
 };
 check('Project rename survives catalog refresh and window blur',
   await draftRename('[data-codex-project="desktop-empty"] .ai-hist-group-head','桌面项目新名称',()=>{
     fixture.projects.find(project=>project.id==='desktop-empty').name='桌面空项目（后台更新）';
   }));
 await js(()=>document.querySelector('.ai-hist-name-form').requestSubmit());
 await until(()=>js(()=>document.querySelector('[data-codex-project="desktop-empty"] .ai-hist-workspace-name')?.textContent==='桌面项目新名称'),'renamed project row');
 const renamedProject=fixture.projects.find(project=>project.id==='desktop-empty');
 check('Renaming a Codex project updates the original project and preserves its roots',renamedProject.name==='桌面项目新名称'&&renamedProject.roots[0].path===emptyRoot);
 await capture('codex-project-rename');
 await capture('codex-project-removal');
 await js(()=>{
   const head=document.querySelector('[data-codex-project="desktop-empty"] .ai-hist-group-head');
   head.dispatchEvent(new MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true}));
   [...document.querySelectorAll('#ctx-menu button')].find(button=>button.textContent==='在 Codex 中打开').click();
 });
 await until(()=>desktopLinks.length===1,'open chosen project in Codex Desktop');
 const desktopLink=new URL(desktopLinks[0]);
 check('Opening a Codex project sends only its verified folder to the Desktop app',
   desktopLink.protocol==='codex:'&&desktopLink.host==='new'&&desktopLink.searchParams.get('path')===emptyRoot&&
   desktopLink.searchParams.size===1&&await js(root=>App.root===root,roots[0]));
 await js(()=>{document.querySelector('[data-codex-project="desktop-empty"] [data-hist-jump]').click();return true;});
 await until(()=>js(root=>App.root===root,emptyRoot),'open an empty native project');
 check('an empty Codex project can be opened even with no sessions',await js(root=>App.root===root,emptyRoot));
 const editorFile=path.join(emptyRoot,'open-in-editor.txt');
 fs.writeFileSync(editorFile,'Editor stays in the current project');
 await js(file=>Viewer.openFile(file.replace(/\\/g,'/')),editorFile);
 await js(()=>{const row=[...document.querySelectorAll('.ai-hist-nm')].find(node=>node.textContent==='桌面 Codex 外部会话');
  const section=row.closest('.ai-hist-group'),toggle=section.querySelector('[data-hist-toggle]');
  if(toggle.getAttribute('aria-expanded')==='false')toggle.click();
  row.closest('button').click();
 });
 await until(()=>js(root=>AiPanel.dshView().rootId===root&&AiPanel.aiState().dshState==='ready'&&document.getElementById('ai-msgs').textContent.includes('CODEX_PREVIOUS_ANSWER'),roots[1]),'external history');
 check('Codex session click preserves the active IDE project, editor tab and native thread',
   await js((root,id)=>App.root===root&&document.querySelector('#project-bar .proj-btn.active')?.dataset.path===root&&
     Viewer.activeTab?.path.split(/[\\/]/).at(-1)==='open-in-editor.txt'&&!!document.querySelector('[data-id="codex:'+id+'"][aria-current="true"]'),emptyRoot,externalId)&&
   fixture.requests.filter(r=>r.method==='turn/start').length===earlierTurns&&!fixture.requests.some(r=>r.method==='thread/resume'&&r.params.threadId===externalId));
 check('opening another project’s session keeps the Codex session catalog available',await js(()=>!document.querySelector('[data-hist-refresh]').disabled&&!!document.querySelector('[data-codex-project="desktop-b"]')));
 await js(()=>[...document.querySelectorAll('#ai-msgs .ai-md a')].find(a=>a.textContent==='历史输出目录').click());
 await until(()=>js(dir=>[...document.querySelectorAll('#tree .tree-row.selected')].some(row=>DocumentPaths.key(row.dataset.path)===DocumentPaths.key(dir)),buildDirectory),'reply directory selected in project tree');
 check('A reply directory link expands and selects its folder in the IDE without opening the system file manager',
   openedDirectories.length===0&&await js(root=>App.root===root&&App.getTool()==='project'&&Viewer.activeTab?.path.endsWith('open-in-editor.txt')&&
     [...document.querySelectorAll('#tree .tree-row .nm')].some(node=>node.textContent==='report.txt'),emptyRoot));
 await js(()=>{App.showTool('sessions');return true;});
 await until(()=>js(()=>document.querySelector('#ai-msgs > .ai-generated-image img')?.naturalWidth>0),'generated cover loaded');
 check('Codex generated images are visible inline in the original history without opening a tool group',
   await js(()=>{
     const image=document.querySelector('#ai-msgs > .ai-generated-image img');
     return image.alt==='生成的图片'&&image.checkVisibility()&&!image.closest('details');
   }));
 await js(()=>document.querySelector('#ai-msgs > .ai-generated-image .ai-image-preview').scrollIntoView({block:'center'}));
 await capture('codex-generated-cover');
 const thumbnail = '#ai-msgs .ai-markdown-image';
 await until(()=>js(selector=>document.querySelector(selector+' img')?.naturalWidth===1280,thumbnail),'wide Markdown image loaded');
 check('A wide Markdown image fits the transcript as a proportional thumbnail',
   await js(selector=>{
     const preview=document.querySelector(selector);
     const img=preview.querySelector('img');
     const bounds=img.getBoundingClientRect();
     const paragraph=preview.parentElement.getBoundingClientRect();
     return bounds.width===256&&bounds.height===144&&bounds.left>=paragraph.left&&bounds.right<=paragraph.right;
   },thumbnail));
 await js(selector=>{ const preview=document.querySelector(selector); preview.scrollIntoView({block:'center'}); preview.focus(); preview.click(); },thumbnail);
 await until(()=>js(()=>document.querySelector('.img-lightbox[open] img')?.getBoundingClientRect().width>256),'wide Markdown image expanded');
 check('Opening the Markdown thumbnail preserves the original image and returns focus on Escape',await js(selector=>{
   const preview=document.querySelector(selector);
   const lightbox=document.querySelector('.img-lightbox[open]');
   const sameSource=lightbox.querySelector('img').currentSrc===preview.querySelector('img').currentSrc;
   lightbox.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
   return sameSource&&!document.querySelector('.img-lightbox')&&document.activeElement===preview;
 },thumbnail));
 await capture('codex-markdown-thumbnail');
 await verifyVisualization();
 await capture('codex-history-sidebar');
 const renamedThreadTitle='桌面 Codex 新名称';
 await js(id=>{
   const row=document.querySelector('[data-id="codex:'+id+'"]');
   row.querySelector('.ai-hist-open').dispatchEvent(new MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true}));
   window.__renameMenuRow=row;
   window.__renameMenuButton=[...document.querySelectorAll('#ctx-menu button')].find(button=>button.textContent==='重命名');
   window.__renameMenuButton.focus();
 },externalId);
 fixture.threads.get(implicitId).name='项目主目录里的旧会话（右键菜单更新）';
 await js(()=>window.dispatchEvent(new Event('focus')));
 await until(()=>js(()=>!window.__renameMenuRow.isConnected),'catalog replaced the row under the context menu');
 check('The session context menu stays open and focused when its row is replaced',
   await js(()=>{
     window.dispatchEvent(new Event('blur'));
     return document.querySelector('#ctx-menu:not(.hidden)')?.contains(window.__renameMenuButton)&&
       document.activeElement===window.__renameMenuButton;
   }));
 await js(()=>window.__renameMenuButton.click());
 await until(()=>js(()=>document.querySelector('.ai-hist-name-form input')?.value==='桌面 Codex 外部会话'),'native rename opens beside the row');
 check('Session rename keeps the draft and selection when its sidebar row is replaced',
   await draftRename('[data-id="codex:'+externalId+'"]',renamedThreadTitle,()=>{
     fixture.threads.get(implicitId).name='项目主目录里的旧会话（后台更新）';
   }));
 await capture('codex-rename-form');
 await js(()=>document.querySelector('.ai-hist-name-form').requestSubmit());
 const renamed=()=>js((id,name)=>{
   const row=document.querySelector('[data-id="codex:'+id+'"] .ai-hist-nm');
   return row?.textContent===name&&document.getElementById('ai-current-session').textContent===name;
 },externalId,renamedThreadTitle);
 await until(renamed,'renamed sidebar row and current title');
 await js(()=>document.querySelector('[data-hist-refresh]').click());
 await until(renamed,'renamed title after catalog refresh');
 await js(id=>document.querySelector('[data-id="codex:'+id+'"] .ai-hist-open').click(),externalId);
 await until(renamed,'renamed title after reopening');
 check('Codex right-click rename persists on the original thread without spawning or resuming a turn',
   fixture.threads.get(externalId).name===renamedThreadTitle&&fixture.requests.filter(r=>r.method==='thread/name/set'&&r.params.threadId===externalId).length===1&&
   fixture.requests.filter(r=>r.method==='turn/start').length===earlierTurns&&!fixture.requests.some(r=>r.method==='thread/resume'&&r.params.threadId===externalId));
 const headerName='从标题栏重命名';
 const renameFromHeader=(name,key,composing=false)=>js(({name,key,composing})=>{
   const title=document.getElementById('ai-current-session');
   title.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
   const input=document.getElementById('ai-session-name-input');
   if(document.activeElement!==input||input.value!==title.textContent)throw Error('Missing focused title input');
   input.value=name;
   if(composing){
     input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,isComposing:true}));
     if(document.activeElement!==input)throw Error('IME confirmation closed the title editor');
   }
   input.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));
 },{name,key,composing});
 await renameFromHeader('应取消','Escape',true);
 check('Escape and an IME confirmation leave the native title unchanged',
   fixture.threads.get(externalId).name===renamedThreadTitle&&
   await js(()=>!document.getElementById('ai-session-name-input')));
 await renameFromHeader(headerName,'Enter');
 await until(()=>js((id,name)=>document.getElementById('ai-current-session').textContent===name&&
   document.querySelector('[data-id="codex:'+id+'"] .ai-hist-nm')?.textContent===name,externalId,headerName),'header and sidebar title updated');
 check('Double-clicking the header renames the existing native thread once without restarting it',
   fixture.threads.get(externalId).name===headerName&&
   fixture.requests.filter(r=>r.method==='thread/name/set'&&r.params.threadId===externalId).length===2&&
   fixture.requests.filter(r=>r.method==='turn/start').length===earlierTurns);
 if (process.argv.includes('--codex-title-only')) { await finish(0); return; }
 const original=fixture.threads.get(externalId);
 const historyImageSelector='#ai-msgs .ai-user .ai-image-preview';
 const draftImageSelector='#ai-images .ai-image-preview';
 await until(()=>js(selector=>document.querySelector(selector+' img')?.naturalWidth===240,historyImageSelector),'loaded image from Codex history');
 await js(selector=>document.querySelector(selector).closest('.ai-msg').querySelector('.ai-copy').click(),historyImageSelector);
 await until(()=>richClipboardWrites.length===1,'message copy writes rich and plain clipboard formats');
 const copiedMessage=richClipboardWrites[0];
 check('Copying a chat message puts the original text and both images on the clipboard',
   copiedMessage.text===mixedMessage&&copiedMessage.html.includes('&lt;标签&gt; 和 &amp; 符号')&&
   await js((html,selector)=>{
     const fragment=document.createElement('template');
     fragment.innerHTML=html;
     const sources=images=>Array.from(images,img=>img.getAttribute('src'));
     const pasted=sources(fragment.content.querySelectorAll('img'));
     return pasted.length===2&&JSON.stringify(pasted)===JSON.stringify(sources(document.querySelectorAll(selector+' img')));
   },copiedMessage.html,historyImageSelector));
 const pasteMixedMessage=payload=>js(({text,html})=>{
   const input=document.getElementById('ai-input');
   while (document.querySelector('#ai-images .ai-img-x')) document.querySelector('#ai-images .ai-img-x').click();
   input.value='before replace after';
   input.setSelectionRange(7,14);
   const data=new DataTransfer();
   if (text !== undefined) data.setData('text/plain',text);
   data.setData('text/html',html);
   input.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
 },payload);
 await pasteMixedMessage(copiedMessage);
 await until(()=>js(()=>[...document.querySelectorAll('#ai-images img')].map(img=>img.naturalWidth).join(',')==='240,120'),
   'both copied attachments are pasted in order');
 check('Pasting the copied message restores the original text and both attachments',
   await js(text=>document.getElementById('ai-input').value==='before '+text+' after',mixedMessage));
 await pasteMixedMessage({html:copiedMessage.html.replace('data-myide-chat-message="1"','data-myide-chat-message=1')});
 check('Pasting a chat message from its HTML format alone preserves both text and attachments',
   await js(text=>document.getElementById('ai-input').value==='before '+text+' after'&&
     document.querySelectorAll('#ai-images img').length===2,mixedMessage));
 await js(()=>{
   const input=document.getElementById('ai-input');
   input.value='';
   input.dispatchEvent(new Event('input',{bubbles:true}));
   while (document.querySelector('#ai-images .ai-img-x')) document.querySelector('#ai-images .ai-img-x').click();
   [...document.querySelectorAll('#ai-msgs .ai-user')].find(row=>row.textContent.includes('CODEX_PREVIOUS_QUESTION')).querySelector('.ai-copy').click();
 });
 await until(()=>clipboardWrites.includes('CODEX_PREVIOUS_QUESTION'),'text-only copy keeps the plain clipboard format');
 check('Plain messages keep their text-only copy behavior',richClipboardWrites.length===1);
 const pasteComposerImage=()=>js(base64=>{
   const bytes=Uint8Array.from(atob(base64),char=>char.charCodeAt(0));
   const data=new DataTransfer();
   data.items.add(new File([bytes],'draft.png',{type:'image/png'}));
   document.getElementById('ai-input').dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
 },fs.readFileSync(picture).toString('base64'));
 await pasteComposerImage();
 await until(()=>js(selector=>document.querySelector(selector+' img')?.naturalWidth===240,draftImageSelector),'loaded image pasted into Codex composer');
 const copyPoints=[], originalCopy=win.webContents.copyImageAt;
 // Keep the real clipboard untouched while verifying the exact Chromium copy target.
 win.webContents.copyImageAt=(x,y)=>copyPoints.push([x,y]);
 try {
   for(const [label,selector] of [['sent message',historyImageSelector],['draft attachment',draftImageSelector]]) {
     const thumbHeight=await js(selector=>{
       const button=document.querySelector(selector), image=button.querySelector('img');
       button.scrollIntoView({block:'nearest'});
       button.focus();
       button.click();
       return image.getBoundingClientRect().height;
     },selector);
     await until(()=>js(height=>document.querySelector('.img-lightbox[open] img')?.getBoundingClientRect().height>height,thumbHeight),label+' opens an enlarged preview');
     await capture(label==='sent message'?'codex-message-image-preview':'codex-draft-image-preview');
     const expectedPoint=await js(selector=>{
       document.querySelector('.img-lightbox').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
       const image=document.querySelector(selector+' img'), rect=image.getBoundingClientRect();
       const point=[Math.floor(rect.x+rect.width/2),Math.floor(rect.y+rect.height/2)];
       if(document.elementFromPoint(...point)!==image)throw Error('Thumbnail is obscured');
       image.dispatchEvent(new MouseEvent('contextmenu',{clientX:point[0],clientY:point[1],button:2,bubbles:true,cancelable:true}));
       [...document.querySelectorAll('#ctx-menu:not(.hidden) button')].find(item=>item.textContent==='复制图片').click();
       return point;
     },selector);
     await until(()=>copyPoints.length>0,label+' reaches clipboard IPC');
     check(label+' sends the original image to Chromium copy',JSON.stringify(copyPoints.shift())===JSON.stringify(expectedPoint));
   }
 } finally { win.webContents.copyImageAt=originalCopy; }
 check('Removing a draft attachment does not open the image preview',await js(()=>{
   document.querySelector('#ai-images .ai-img-x').click();
   return document.getElementById('ai-images').classList.contains('hidden')&&!document.querySelector('.img-lightbox');
 }));
 await js(()=>{window.__codexHistoryRow=document.querySelector('#ai-msgs .ai-msg');});
 original.desktopRunning=true;
 const late={...original,id:'019caa00-0000-7000-8000-000000000007',projectId:'desktop-b',name:'桌面刚建的会话',desktopRunning:false};
 fixture.threads.set(late.id,late);
 await until(()=>js(()=>document.getElementById('ai-send').disabled&&document.querySelector('.ai-hist-row.cur.running')&&
   [...document.querySelectorAll('[data-codex-project="desktop-b"] .ai-hist-nm')].some(node=>node.textContent==='桌面刚建的会话')),'automatic desktop refresh');
 check('Codex keeps the normal send arrow on an external turn while authorizing the original thread',await js(()=>document.getElementById('ai-send').getAttribute('aria-label')==='发送消息'&&
   document.getElementById('ai-send').title.includes('沿用原会话权限')&&document.querySelector('#ai-send svg')&&
   document.getElementById('ai-stop').classList.contains('hidden')&&
   document.getElementById('ai-codex-activity')?.textContent==='Codex 正在运行'&&
   !document.querySelector('[data-hist-refresh]').disabled));
 await js(()=>document.querySelector('[data-codex-project="desktop-b"] [data-hist-toggle][aria-expanded="true"]').click());
 check('A collapsed project shows the running marker only for its own active sessions',await js(()=>{
   const active=document.querySelector('[data-codex-project="desktop-b"] [data-hist-toggle]');
   return active.getAttribute('aria-expanded')==='false'&&active.getAttribute('aria-label')==='桌面工程 B，有会话正在运行'&&
     active.parentElement.querySelector('.ai-hist-run')?.checkVisibility()&&!document.querySelector('[data-codex-project="desktop-empty"] .ai-hist-group-head .ai-hist-run');
 }));
 await capture('codex-running-project-collapsed');
 await js(()=>document.querySelector('[data-codex-project="desktop-b"] [data-hist-toggle][aria-expanded="false"]').click());
 check('An expanded project shows the running marker on the active session only',await js(()=>{
   const group=document.querySelector('[data-codex-project="desktop-b"]');
   const projectIcon=group.querySelector('.ai-hist-group-head .ai-hist-run');
   const active=group.querySelector('.ai-hist-row.cur.running');
   const chatIcon=active?.querySelector('.ai-hist-indicator .ai-hist-run');
   return projectIcon&&!projectIcon.checkVisibility()&&chatIcon?.checkVisibility()&&
     !active.textContent.includes('运行中')&&getComputedStyle(chatIcon).animationName==='ai-hist-spin'&&
     !group.querySelector('.ai-hist-unread');
 }));
 await capture('codex-sidebar-spinners');
 const beforeDesktopTurn=fixture.requests.filter(r=>r.method==='turn/start').length;
 await js(()=>{
   const input=document.getElementById('ai-input');
   input.value='等待桌面完成的草稿';
   input.dispatchEvent(new Event('input',{bubbles:true}));
   return true;
 });
 check('The external Codex turn shows a distinct insertion action beside the draft',await js(()=>{
   const button=document.getElementById('ai-steer-submit');
   return button.checkVisibility()&&!button.disabled&&button.textContent==='在 Codex 中插入';
 }));
 const steerCalls=fixture.requests.filter(r=>r.method==='turn/steer').length;
 const desktopOpens=desktopLinks.length;
 await js(()=>document.getElementById('ai-input').dispatchEvent(
   new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true})));
 await until(()=>desktopLinks.length>desktopOpens&&clipboardWrites.includes('等待桌面完成的草稿'),
   'desktop insertion opens the original chat and prepares its draft');
 check('Desktop insertion handoff keeps the draft and starts no turn or queue entry',
   desktopLinks.at(-1)==='codex://threads/'+externalId&&fixture.requests.filter(r=>r.method==='turn/start').length===beforeDesktopTurn&&
   fixture.requests.filter(r=>r.method==='turn/steer').length===steerCalls&&!original.inputQueue?.length&&
   await js(()=>document.getElementById('ai-input').value==='等待桌面完成的草稿'));
 original.items.push({id:'desktop-progress',type:'agentMessage',text:'CODEX_DESKTOP_PROGRESS'});
 const command={id:'desktop-command',type:'commandExecution',command:'codex queue --help token=PRIVATE_TOKEN_FIXTURE access_token=PRIVATE_QUEUE_FIXTURE',status:'inProgress'};
 original.items.push(command, {id:'desktop-picture',type:'imageView',path:picture},
   {id:'desktop-reasoning',type:'reasoning',summary:['**早先的摘要标题**','**正在整理图片预览**\n\n补充摘要'],content:['不得显示这段原始内容']});
 await until(()=>js(()=>document.getElementById('ai-msgs').textContent.includes('CODEX_DESKTOP_PROGRESS')),'external commentary appears');
 check('Codex desktop commentary appends in place while the composer waits',await js(()=>
   document.querySelector('#ai-msgs .ai-msg')===window.__codexHistoryRow &&
   !document.getElementById('ai-send').disabled &&
   document.getElementById('ai-input').value==='等待桌面完成的草稿'));
 check('The pet leaves the composer button accessible to the pointer',await js(()=>{
   const send=document.getElementById('ai-send'),box=send.getBoundingClientRect();
   return !!document.getElementById('pet')&&send.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
 }));
 await js(()=>{
   const send=document.getElementById('ai-send'),box=send.getBoundingClientRect();
   document.elementFromPoint(box.x+box.width/2,box.y+box.height/2).closest('button').click();
   send.click();
 });
 await until(()=>original.inputQueue?.length===1&&js(()=>!document.getElementById('ai-input').value&&
   document.querySelector('#ai-input-queue .ai-queue-text')?.textContent==='等待桌面完成的草稿'), 'confirmed submission appears despite unavailable queue list');
 check('The primary send button submits once and shows the confirmed pending message before polling works',
   fixture.requests.filter(r=>r.method==='thread/queue/add'&&r.params.threadId===externalId).length===1&&
   await js(()=>document.getElementById('ai-running-input-actions').classList.contains('hidden')));
 original.queueListUnavailable=false;
 await until(()=>js(()=>document.getElementById('ai-input-queue').textContent.includes('等待桌面完成的草稿')&&!document.getElementById('ai-input').value),'native queue receipt');
 check('MyIDE queues on the same Codex desktop chat and leaves the running turn alone',
   original.inputQueue?.length===1&&fixture.requests.filter(r=>r.method==='turn/start').length===beforeDesktopTurn&&
   await js(()=>document.getElementById('ai-running-input-actions').classList.contains('hidden')));
 await js(()=>{document.querySelector('#ai-input-queue [data-queue-action="remove"]').click();
   const input=document.getElementById('ai-input');input.value='等待桌面完成的草稿';input.dispatchEvent(new Event('input',{bubbles:true}));});
 await until(()=>js(()=>document.getElementById('ai-input-queue').classList.contains('hidden')),'native queue withdrawal');
 check('Codex removes the selected queued message without losing the new draft',original.inputQueue.length===0&&
   await js(()=>document.getElementById('ai-input').value==='等待桌面完成的草稿'));
 await until(()=>js(()=>document.querySelector('[data-tool-call-id="desktop-command"]')?.dataset.state==='running'),'desktop command appears');
 check('Codex shows native command activity without exposing credentials or executing it locally',await js(()=>{
   const row=document.querySelector('[data-tool-call-id="desktop-command"]');
   const summary=row.closest('.ai-tool-group').querySelector('.ai-tool-group-label').textContent;
   return summary==='正在整理图片预览'&&row.textContent.includes('codex queue --help')&&
      !row.textContent.includes('PRIVATE_QUEUE_FIXTURE')&&!row.textContent.includes('PRIVATE_TOKEN_FIXTURE');
 }));
 await until(()=>js(()=>document.querySelector('[data-codex-activity-id="desktop-reasoning"][data-phase="running"] .ai-tool-group-label')?.textContent==='正在整理图片预览'&&
    document.getElementById('ai-codex-activity').classList.contains('hidden')&&
   document.querySelector('#ai-msgs .ai-tool[data-tool-name="codexMedia"]')),'desktop activity title and image tool row');
 const imageRow=await js(()=>{
   const image=document.querySelector('.ai-tool[data-tool-name="codexMedia"]');
   const command=document.querySelector('[data-tool-call-id="desktop-command"]');
   const group=command.closest('.ai-tool-group');
   if(!group.open)group.querySelector(':scope > .ai-tool-group-summary').click();
   return {sameGroup:image.closest('.ai-tool-group')===group, open:image.open,
     visible:image.querySelector('.ai-tool-body img').checkVisibility(),
     sameFont:getComputedStyle(image.querySelector('.ai-tool-summary')).fontSize===getComputedStyle(command.querySelector('.ai-tool-summary')).fontSize};
 });
 check('Codex image viewing uses the command activity group and starts collapsed',imageRow.sameGroup&&!imageRow.open&&!imageRow.visible&&imageRow.sameFont,imageRow);
 await js(()=>document.querySelector('.ai-tool[data-tool-name="codexMedia"] > .ai-tool-summary').click());
 await until(()=>js(()=>{
   const image=document.querySelector('.ai-tool[data-tool-name="codexMedia"] .ai-tool-body img');
   return image?.naturalWidth>0 && image.checkVisibility();
 }),'image preview after expanding the tool row');
 const thumbHeight=await js(()=>{
   const preview=document.querySelector('.ai-tool-images .ai-image-preview');
   const image=preview.querySelector('img');
   const height=image.getBoundingClientRect().height;
   const bodyStyle=getComputedStyle(preview.closest('.ai-tool-images'));
   const imageStyle=getComputedStyle(image);
   if(bodyStyle.borderTopWidth!=='0px'||bodyStyle.backgroundColor!=='rgba(0, 0, 0, 0)'||imageStyle.borderTopWidth!=='0px')throw Error('Image preview has a visible frame');
   preview.focus();
   preview.click();
   return height;
 });
 await until(()=>js(height=>document.querySelector('.img-lightbox[open] img')?.getBoundingClientRect().height>height,thumbHeight),'enlarged image in the shared preview');
 check('The frameless Codex thumbnail opens the shared preview and Escape restores focus',await js(()=>{
   document.querySelector('.img-lightbox').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
   return !document.querySelector('.img-lightbox')&&document.activeElement.matches('.ai-image-preview');
 }));
 check('Closing the image tool row hides its preview',await js(()=>{
   const row=document.querySelector('.ai-tool[data-tool-name="codexMedia"]');
   row.querySelector('.ai-tool-summary').click();
   const collapsed=!row.open && !row.querySelector('img').checkVisibility();
   row.querySelector('.ai-tool-summary').click();
   return collapsed;
 }));
 const debuggerSession=win.webContents.debugger;
 debuggerSession.attach('1.3');
 try {
   const setMotion=value=>debuggerSession.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value}]});
   await setMotion('no-preference');
   check('Active Codex title shimmers while the send control remains still',await js(()=>
     getComputedStyle(document.querySelector('[data-codex-activity-id="desktop-reasoning"] .ai-tool-group-label')).animationName==='ai-text-shimmer'&&
     getComputedStyle(document.getElementById('ai-send')).animationName==='none'&&
     !document.getElementById('ai-msgs').textContent.includes('不得显示这段原始内容')));
   await capture('codex-desktop-running');
   await setMotion('reduce');
   check('Codex activity respects reduced motion',await js(()=>
     getComputedStyle(document.querySelector('[data-codex-activity-id="desktop-reasoning"] .ai-tool-group-label')).animationName==='none'));
 } finally {
   await debuggerSession.sendCommand('Emulation.setEmulatedMedia',{features:[]});
   debuggerSession.detach();
 }
 await js(()=>{
   const group=document.querySelector('[data-codex-activity-id="desktop-reasoning"]');
   group.open=true;
   window.__codexProgressGroup=group;
 });
 original.items.push({id:'desktop-next-stage',type:'reasoning',summary:['准备核对','核对裁剪位置']});
 await until(()=>js(()=>document.querySelector('[data-codex-activity-id="desktop-next-stage"][data-phase="running"] .ai-tool-group-label')?.textContent==='核对裁剪位置'),'desktop stage updates within the tool group');
 check('A newer Codex title updates its tool group in place and keeps it open',await js(()=>{
   const group=document.querySelector('[data-codex-activity-id="desktop-next-stage"]');
   return group===window.__codexProgressGroup&&group.open&&
     !!group.querySelector('[data-tool-call-id="desktop-command"]')&&
     document.getElementById('ai-codex-activity').classList.contains('hidden');
 }));
 command.status='completed';
 await js(()=>{Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>false});});
 original.turn={id:'offline-desktop-unread-completion',status:'completed'};
 original.items.push({id:'desktop-final',type:'agentMessage',text:'CODEX_DESKTOP_FINAL'});
 original.desktopRunning=false;
 await until(()=>js(()=>!document.getElementById('ai-send').disabled&&!document.querySelector('.ai-hist-row.cur.running')&&
   document.getElementById('ai-msgs').textContent.includes('CODEX_DESKTOP_FINAL')),'desktop turn finished');
 await until(()=>js(()=>{
   const group=document.querySelector('[data-codex-project="desktop-b"]');
   return group.querySelector('.ai-hist-group-head .ai-hist-unread')&&group.querySelector('.ai-hist-row.cur .ai-hist-unread')&&!group.querySelector('.ai-hist-run');
 }),'completed in background gets unread dots');
 check('Only the completed unread turn displays a dot in its project and conversation',true);
 await capture('codex-sidebar-unread');
 await js(()=>{
   Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>true});
   window.dispatchEvent(new Event('focus'));
 });
 await until(()=>js(()=>!document.querySelector('[data-codex-project="desktop-b"] .ai-hist-unread')),'read completion clears both dots');
 check('Viewing the completed conversation clears both dots',true);
 check('Codex desktop completion syncs exactly once without another turn',
   fixture.requests.filter(r=>r.method==='turn/start').length===beforeDesktopTurn && await js(()=>
     [...document.querySelectorAll('#ai-msgs .ai-msg')].filter(node=>node.textContent.includes('CODEX_DESKTOP_FINAL')).length===1));
 check('Codex desktop completion keeps the draft and the stage title with its tools',await js(()=>
    document.getElementById('ai-input').value==='等待桌面完成的草稿'&&
    document.getElementById('ai-codex-activity').classList.contains('hidden')&&
    document.querySelector('[data-codex-activity-id="desktop-next-stage"][data-phase="closed"] .ai-tool-group-label')?.textContent==='核对裁剪位置'));
 check('Codex keeps the image preview expanded through a desktop history refresh',await js(()=>{
   const image=document.querySelector('.ai-tool[data-tool-name="codexMedia"]');
   return image?.open&&image.querySelector('img').checkVisibility();
 }));
 check('Codex marks the mirrored command complete without a duplicate row',await js(()=>{
   const rows=document.querySelectorAll('[data-tool-call-id="desktop-command"]');
   return rows.length===1&&rows[0].dataset.state==='completed';
 }));
 await js(()=>{const input=document.getElementById('ai-input');input.value='准备续聊';input.dispatchEvent(new Event('input',{bubbles:true}));});
 check('An idle imported Codex thread keeps the normal send action',
   await js(()=>document.getElementById('ai-running-input-actions').classList.contains('hidden')&&
     document.getElementById('ai-send').title==='发送（Enter）'));
 original.writerLocked=true;
 const beforeRestrictedQueue=fixture.requests.filter(r=>r.method==='thread/queue/add').length;
 await js(()=>AiPanel.ask('HOLD_CODEX 续接桌面会话'));
 await until(()=>js(()=>AiPanel.__testParked().currentRun==='occupied'&&document.getElementById('ai-runstate').textContent.includes('正在 Codex 中打开')),'writer conflict stays in the composer');
 await until(()=>js(()=>!document.getElementById('ai-send').disabled&&document.getElementById('ai-send').title.includes('沿用原会话权限')&&
   document.getElementById('ai-send').getAttribute('aria-label')==='发送消息'&&document.querySelector('#ai-send svg')),'same send arrow after native writer conflict');
 check('A protected send restores the draft without a red history entry or automatic delegation',
   await js(()=>document.getElementById('ai-input').value==='HOLD_CODEX 续接桌面会话'&&!document.querySelector('.ai-codex-rejected')&&
     [...document.querySelectorAll('#ai-msgs .ai-user')].every(row=>!row.textContent.includes('HOLD_CODEX')))&&
   fixture.requests.filter(r=>r.method==='thread/queue/add').length===beforeRestrictedQueue&&
   !fixture.requests.some(r=>r.method==='thread/fork'||r.method==='turn/start'&&r.params.threadId===externalId));
 await capture('codex-occupied-draft');
 const enter=()=>js(()=>document.getElementById('ai-input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})));
 await enter();
 await until(()=>js(()=>document.querySelector('#ai-input-queue .ai-queue-text')?.textContent.includes('HOLD_CODEX 续接桌面会话')),'explicit Enter queues on the idle original writer');
 check('Enter authorizes one native pending input on the same idle writer',
   fixture.requests.filter(r=>r.method==='thread/queue/add').length===beforeRestrictedQueue+1&&
   original.inputQueue.length===1);
 const claimedSubmission=original.inputQueue.shift();
 await until(()=>js(()=>document.querySelector('#ai-input-queue .ai-queue-mode')?.textContent==='确认中'),
   'a removed queue item waits for the exact native message');
 original.items.push({id:'fast-queued-user',type:'userMessage',clientId:claimedSubmission.clientUserMessageId,
   content:claimedSubmission.input},{id:'fast-queued-reply',type:'agentMessage',text:'CODEX_FAST_QUEUED_REPLY'});
 await until(()=>js(()=>document.getElementById('ai-msgs').textContent.includes('CODEX_FAST_QUEUED_REPLY')&&
   document.getElementById('ai-input-queue').classList.contains('hidden')),'exact echo and fast queued reply appear');
 check('An occupied chat syncs exactly one queued message and its reply after the queue disappears',
   fixture.requests.filter(r=>r.method==='turn/start').length===beforeDesktopTurn&&
   await js(()=>!document.querySelector('.ai-hist-row.cur.running')&&
     [...document.querySelectorAll('#ai-msgs .ai-user')].filter(row=>row.textContent.includes('HOLD_CODEX 续接桌面会话')).length===1));
 original.writerLocked=false;
 original.desktopRunning=true;
 await until(()=>js(()=>!!document.querySelector('.ai-hist-row.cur.running')),'catalog observes the desktop running state');
 // The owner finishes before MyIDE sees the next catalog update.
 original.desktopRunning=false;
 const queuedBeforeIdle=fixture.requests.filter(r=>r.method==='thread/queue/add').length;
 await js(()=>{
   const input=document.getElementById('ai-input');input.value='HOLD_CODEX 续接桌面会话';input.dispatchEvent(new Event('input',{bubbles:true}));
   document.getElementById('ai-send').click();return true;
 });
 await until(()=>fixture.requests.some(r=>r.method==='turn/start'&&r.params.threadId===externalId),'external continuation');
 check('Codex sends into the exact idle thread even if the sidebar still shows running',
   fixture.requests.filter(r=>r.method==='thread/queue/add').length===queuedBeforeIdle&&fixture.requests.some(r=>r.method==='thread/resume'&&r.params.threadId===externalId)&&fixture.requests.filter(r=>r.method==='thread/start').length===1&&fixture.requests.find(r=>r.method==='turn/start'&&r.params.threadId===externalId).params.input[0].text==='HOLD_CODEX 续接桌面会话'&&
   await js((ideRoot,sessionRoot)=>App.root===ideRoot&&AiPanel.dshView().rootId===sessionRoot,emptyRoot,roots[1]));
 const interruptsBeforeViewChange=fixture.requests.filter(r=>r.method==='turn/interrupt').length;
 await js(id=>document.querySelector('[data-id="codex:'+id+'"] .ai-hist-open').click(),late.id);
 await until(()=>js(id=>AiPanel.aiState().current==='codex:'+id&&AiPanel.aiState().dshState==='ready',late.id),'leave an active cross-project turn');
 check('An active background turn leaves no completion notice above the composer',await js(()=>
   !document.querySelector('#ai-background-status button')));
 await js(id=>document.querySelector('[data-id="codex:'+id+'"] .ai-hist-open').click(),externalId);
 await until(()=>js(id=>AiPanel.aiState().current==='codex:'+id&&AiPanel.aiState().tasks[0]?.status==='active',externalId),'reattach active cross-project turn');
 check('Returning to a background Codex turn does not switch projects or restart the turn',
   fixture.requests.filter(r=>r.method==='turn/interrupt').length===interruptsBeforeViewChange&&
   fixture.requests.filter(r=>r.method==='turn/start'&&r.params.threadId===externalId).length===1&&
   await js(root=>App.root===root&&Viewer.activeTab?.path.split(/[\\/]/).at(-1)==='open-in-editor.txt',emptyRoot));
 await js(()=>{document.getElementById('ai-send').click();return true;});
 await until(()=>fixture.requests.some(r=>r.method==='turn/interrupt'&&r.params.threadId===externalId),'external interrupt');
 await until(()=>fixture.requests.some(r=>r.method==='thread/unsubscribe'&&r.params.threadId===externalId)&&
   js(()=>AiPanel.__testParked().currentRun==='cancelled'&&AiPanel.aiState().dshSession.canSend),
   'original stopped, released and refreshed after retry');
 original.writerLocked=true;
 await js(()=>AiPanel.ask('HOLD_CODEX 接着讨论'));
 await until(()=>js(()=>AiPanel.__testParked().currentRun==='occupied'&&document.getElementById('ai-input').value==='HOLD_CODEX 接着讨论'),'original writer locked again');
 const beforeFork=fixture.requests.filter(r=>r.method==='turn/start').length;
 await js(id=>{
   const row=document.querySelector('[data-id="codex:'+id+'"] .ai-hist-open');
   row.dispatchEvent(new MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true}));
   [...document.querySelectorAll('#ctx-menu button')].find(el=>el.textContent==='分叉').click();
 },externalId);
 const forkId='019caa00-0000-7000-8000-000000000004';
 await until(()=>js(id=>AiPanel.aiState().current==='codex:'+id&&AiPanel.aiState().dshState==='ready',forkId),'native fork opened');
 check('manual fork opens copied history as a separate session, preserving the draft',
   fixture.requests.filter(r=>r.method==='thread/fork'&&r.params.threadId===externalId).length===1&&
   fixture.requests.some(r=>r.method==='thread/unsubscribe'&&r.params.threadId===forkId)&&
   fixture.requests.filter(r=>r.method==='turn/start').length===beforeFork&&
   await js(()=>document.getElementById('ai-input').value==='HOLD_CODEX 接着讨论'&&document.getElementById('ai-msgs').textContent.includes('CODEX_PREVIOUS_ANSWER')&&document.getElementById('ai-current-session').textContent.endsWith('（分叉）')));
 await capture('codex-writer-fork');
 const forkReleases=fixture.requests.filter(r=>r.method==='thread/unsubscribe'&&r.params.threadId===forkId).length;
 await js(()=>{document.getElementById('ai-send').click();return true;});
 await until(()=>fixture.requests.some(r=>r.method==='turn/start'&&r.params.threadId===forkId),'continue fork');
 check('the stored draft goes to the fork only on explicit send',fixture.requests.find(r=>r.method==='turn/start'&&r.params.threadId===forkId).params.input[0].text==='HOLD_CODEX 接着讨论');
 await js(()=>{document.getElementById('ai-send').click();return true;});
 await until(()=>fixture.requests.filter(r=>r.method==='thread/unsubscribe'&&r.params.threadId===forkId).length>forkReleases,'release fork subscription after interrupt');
 const chooseHistoryAction=(label,id=null)=>js(({label,id})=>{
   if(id){
     const row=document.querySelector('[data-id="codex:'+id+'"]');
     const section=row.closest('.ai-hist-group'),toggle=section.querySelector('[data-hist-toggle]');
     if(toggle.getAttribute('aria-expanded')==='false')toggle.click();
     row.querySelector('button').dispatchEvent(new MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true}));
   }else document.querySelector('[data-hist-options]').click();
   [...document.querySelectorAll('#ctx-menu button')].find(item=>item.textContent===label).click();
 },{label,id});
 original.writerLocked=false;
 await chooseHistoryAction('归档',externalId);
 await until(()=>js(id=>!document.querySelector('[data-id="codex:'+id+'"]'),externalId),'archive removes the active row');
 check('Codex archive uses its native thread and removes it from active history',original.archived&&fixture.requests.filter(r=>r.method==='thread/archive'&&r.params.threadId===externalId).length===1);
 await chooseHistoryAction('查看已归档');
 await until(()=>js(id=>document.querySelector('[data-hist-title]').textContent==='已归档'&&!!document.querySelector('[data-id="codex:'+id+'"]'),externalId),'view archived Codex history');
 await chooseHistoryAction('打开会话',externalId);
 await until(()=>js(id=>AiPanel.aiState().current==='codex:'+id&&document.getElementById('ai-send').disabled,externalId),'archived history opens without enabling send');
 check('Archived Codex threads remain readable',await js(()=>document.getElementById('ai-msgs').textContent.includes('CODEX_PREVIOUS_ANSWER')));
 await capture('codex-archived-history');
 await chooseHistoryAction('取消归档',externalId);
 await until(()=>js(id=>!document.querySelector('[data-id="codex:'+id+'"]'),externalId),'restored session leaves archived view');
 await chooseHistoryAction('返回会话列表');
 await until(()=>js(id=>!!document.querySelector('[data-id="codex:'+id+'"]')&&!document.getElementById('ai-send').disabled,externalId),'restored session returns to active list');
 check('Native unarchive restores the original session',!original.archived&&fixture.requests.filter(r=>r.method==='thread/unarchive'&&r.params.threadId===externalId).length===1);
 const choosePermission = mode => js(mode => {
   const shield = document.getElementById('ai-perm');
   if (shield.getAttribute('aria-expanded') !== 'true') shield.click();
   document.querySelector('.ai-perm-pop [data-set="codexPermission:'+mode+'"]').click();
 }, mode);
 const permissionApproval = () => win.contentView.children.find(view => view.webContents?.getURL().endsWith('/renderer/ai-approval.html'))?.webContents;
 const decidePermission = async id => {
   await until(async () => {
     const wc = permissionApproval();
     return wc && await wc.executeJavaScript("document.getElementById('preview').textContent.includes('Codex 权限')");
   }, 'Codex permission confirmation view');
   await permissionApproval().executeJavaScript('document.getElementById('+JSON.stringify(id)+').click()');
 };
 await choosePermission('danger-full-access');
 await decidePermission('reject');
 await until(()=>js(async root=>(await window.myIDE.ai.permissions(root)).config.codexPermission==='read-only',roots[1]),'cancel mode');
 await choosePermission('danger-full-access');
 await decidePermission('accept');
 await until(()=>js(()=>document.querySelector('.ai-perm-pop [data-set="codexPermission:danger-full-access"][aria-pressed="true"]')&&document.querySelector('#ai-perm .ai-perm-text').textContent==='完全权限'),'full permission selected');
 await capture('codex-permission-full');
 const directCount=fixture.requests.filter(r=>r.method==='turn/start').length;
 original.writerLocked=true;
 await pasteComposerImage();
 await until(()=>js(selector=>document.querySelector(selector+' img')?.naturalWidth===240,draftImageSelector),'attachment is ready before sending to the idle writer');
 await js(()=>{document.getElementById('ai-perm').click();return AiPanel.ask('空闲但仍占用');});
 await until(()=>js(()=>AiPanel.__testParked().currentRun==='queued'&&document.getElementById('ai-input-queue').textContent.includes('空闲但仍占用')),'idle writer accepted the full-access pending message');
 const idleQueue=fixture.requests.filter(r=>r.method==='thread/queue/add'&&r.params.input[0].text==='空闲但仍占用');
 check('Full access queues the text and image once on the idle original writer',
   idleQueue.length===1&&idleQueue[0].params.threadId===externalId&&idleQueue[0].params.input[1]?.type==='image'&&
   await js(selector=>!document.getElementById('ai-input').value&&!document.querySelector(selector),draftImageSelector));
 check('An idle Desktop wake targets only the original accepted submission',desktopLinks.includes('codex://threads/wake/'+externalId));
 await js(()=>[...document.querySelectorAll('#ai-input-queue button')].find(b=>b.textContent==='在 Codex 中打开').click());
 await until(()=>desktopLinks.includes('codex://threads/'+externalId),'pending action opens the exact native conversation');
 await capture('codex-idle-writer-queue');
 await js(()=>document.querySelector('#ai-input-queue [data-queue-action="remove"]').click());
 await until(()=>!original.inputQueue.length,'idle writer submission can be withdrawn');
 original.running=true;
 await js(()=>AiPanel.ask('自动排队到原会话'));
 await until(()=>js(()=>AiPanel.__testParked().currentRun==='queued'&&document.getElementById('ai-input-queue').textContent.includes('自动排队到原会话')),'confirmed running turn queues under full access');
 original.running=false;
 const autoQueue=fixture.requests.filter(r=>r.method==='thread/queue/add'&&r.params.input[0].text==='自动排队到原会话');
 check('A full-access send queues exactly once when the original thread is confirmed running',
   autoQueue.length===1&&autoQueue[0].params.threadId===externalId&&fixture.requests.filter(r=>r.method==='turn/start').length===directCount&&
   await js(()=>!document.getElementById('ai-input').value&&!document.querySelector('.ai-codex-rejected')&&
     ![...document.querySelectorAll('#ai-msgs .ai-user')].some(row=>row.textContent.includes('自动排队到原会话'))));
 await js(()=>document.querySelector('#ai-input-queue [data-queue-action="remove"]').click());
 await until(()=>!original.inputQueue.length,'automatic queue can be withdrawn');
 original.writerLocked=false;
 await js(()=>AiPanel.ask('HOLD_CODEX full policy fixture'));
 const fullTurn = () => fixture.requests.find(r=>r.method==='turn/start'&&r.params.input[0].text.includes('full policy fixture'));
 await until(fullTurn,'native full permission turn');
 check('Approved Codex mode applies to the same native thread',fullTurn().params.threadId===externalId&&fullTurn().params.sandboxPolicy.type==='dangerFullAccess'&&fullTurn().params.approvalPolicy==='never');
 await until(()=>js(()=>!document.getElementById('ai-send').disabled),'stop full turn enabled');
 await js(()=>document.getElementById('ai-send').click());
 await until(()=>js(()=>AiPanel.__testParked().currentRun!=='active'),'full turn stopped');
 await choosePermission('workspace-write');
 await until(()=>js(()=>document.querySelector('.ai-perm-pop [data-set="codexPermission:workspace-write"][aria-pressed="true"]')),'workspace permission selected');
 await js(()=>{document.getElementById('ai-perm').click();return AiPanel.ask('HOLD_CODEX workspace policy fixture');});
 const workspaceTurn = () => fixture.requests.find(r=>r.method==='turn/start'&&r.params.input[0].text.includes('workspace policy fixture'));
 await until(workspaceTurn,'native workspace mode turn');
 check('Workspace mode applies the allowed native profile to the same thread',workspaceTurn().params.threadId===externalId&&workspaceTurn().params.permissions===':workspace'&&workspaceTurn().params.approvalPolicy==='on-request');
 await js(()=>document.getElementById('ai-send').click());
 await until(()=>js(()=>AiPanel.__testParked().currentRun!=='active'),'workspace turn stopped');
 await choosePermission('read-only');
 await until(()=>js(()=>document.querySelector('.ai-perm-pop [data-set="codexPermission:read-only"][aria-pressed="true"]')),'read-only permission restored');
 await js(()=>{document.getElementById('ai-perm').click();return AiPanel.ask('HOLD_CODEX restored policy fixture');});
 const restrictedTurn = () => fixture.requests.find(r=>r.method==='turn/start'&&r.params.input[0].text.includes('restored policy fixture'));
 await until(restrictedTurn,'native restored mode turn');
 check('Lowering Codex permissions applies to the next turn of the same thread',restrictedTurn().params.threadId===externalId&&restrictedTurn().params.sandboxPolicy.type==='readOnly'&&restrictedTurn().params.approvalPolicy==='on-request');
 await until(()=>js(()=>!document.getElementById('ai-dsh-reasoning').disabled),'running Codex effort control enabled');
 const effortTurns=fixture.requests.filter(r=>r.method==='turn/start').length;
 await js(()=>{const select=document.getElementById('ai-dsh-reasoning');select.value='high';select.dispatchEvent(new Event('change'));});
 await until(()=>original.turn?.effort==='high'&&js(()=>!document.getElementById('ai-dsh-reasoning').disabled),'Codex applies effort while running');
 check('Changing effort applies to the exact active turn without restarting it',
   fixture.requests.filter(r=>r.method==='turn/start').length===effortTurns&&
   fixture.requests.some(r=>r.method==='turn/settings/update'&&r.params.threadId===externalId&&r.params.turnId===original.turn.id&&r.params.effort==='high'));
 await until(()=>js(()=>!document.getElementById('ai-send').disabled),'stop restored turn enabled');
 await js(()=>document.getElementById('ai-send').click());
 await until(()=>js(()=>AiPanel.__testParked().currentRun!=='active'),'restored turn stopped');
 await until(()=>js(()=>document.getElementById('ai-send').getAttribute('aria-label')==='继续'),'continue state after the native interrupt');
 check('A draft restores the normal send button while an interrupted turn can be continued',await js(()=>{
   const input=document.getElementById('ai-input'), send=document.getElementById('ai-send');
   input.value='另一条消息';input.dispatchEvent(new Event('input'));
   const composing=send.getAttribute('aria-label')==='发送消息';
   input.value='';input.dispatchEvent(new Event('input'));
   return composing&&send.getAttribute('aria-label')==='继续';
 }));
 await capture('codex-continue');
 await js(()=>document.getElementById('ai-send').click());
 await until(()=>fixture.requests.filter(r=>r.method==='turn/start').length>effortTurns,'send continuation to the original Codex thread');
 const continued=fixture.requests.filter(r=>r.method==='turn/start').at(-1);
 check('Continue sends one new continuation on the same thread with the selected effort',
   continued.params.threadId===externalId&&continued.params.input[0].text==='继续'&&continued.params.effort==='high'&&
   fixture.requests.filter(r=>r.method==='turn/start').length===effortTurns+1);
 await until(()=>js(()=>document.getElementById('ai-msgs').textContent.includes('已继续原任务')&&AiPanel.__testParked().currentRun==='completed'),'finish continuation on the original Codex thread');
 const linksBeforeHandoff=desktopLinks.length;
 const requestsBeforeHandoff=fixture.requests.length;
 await js(()=>AiPanel.ask('HOLD_CODEX handoff fixture'));
 await until(()=>fixture.control.finishHandoff&&js(()=>AiPanel.__testParked().currentRun==='active'),'handoff while MyIDE owns the turn');
 original.delayUnload=true;
 const requestsBeforeOpen=fixture.requests.length;
 await chooseHistoryAction('本轮结束后在 Codex 中打开',externalId);
 await until(()=>fixture.requests.slice(requestsBeforeOpen).some(r=>r.method==='thread/list'&&r.params.includedThreadIds?.includes(externalId)),'handoff verifies the original thread');
 check('Opening in Codex waits without interrupting or navigating during the MyIDE turn',
   desktopLinks.length===linksBeforeHandoff&&original.running&&
   !fixture.requests.slice(requestsBeforeHandoff).some(r=>r.method==='turn/interrupt'||r.method==='thread/unsubscribe'));
 await capture('codex-handoff-waiting');
 fixture.control.finishHandoff();
 await until(()=>desktopLinks.length>linksBeforeHandoff,'opens the original thread after unload');
 const handoffRequests=fixture.requests.slice(requestsBeforeHandoff);
 check('Desktop receives the exact thread after native unsubscribe and delayed writer unload',
   desktopLinks.at(-1)==='codex://threads/'+externalId&&
   handoffRequests.filter(r=>r.method==='thread/unsubscribe'&&r.params.threadId===externalId).length===1&&
   handoffRequests.filter(r=>r.method==='thread/loaded/list').length>=3&&
   handoffRequests.filter(r=>r.method==='turn/start').length===1);
 original.delayUnload=false;
 original.turn={id:'offline-interrupted-by-desktop',status:'interrupted'};
 original.writerLocked=true;
 const beforeContinuedQueue=fixture.requests.filter(r=>r.method==='turn/start').length;
 const continuedQueues=()=>fixture.requests.filter(r=>r.method==='thread/queue/add'&&r.params.input[0].text==='继续');
 await until(()=>js(()=>document.getElementById('ai-send').getAttribute('aria-label')==='继续'),'continue appears for an interrupted desktop-owned thread');
 await js(()=>document.getElementById('ai-send').click());
 await until(()=>js(()=>document.getElementById('ai-runstate').textContent.includes('再点「继续」')&&
   document.getElementById('ai-send').getAttribute('aria-label')==='继续'),'protected continuation offers an explicit queue retry');
 assert.equal(continuedQueues().length,0);
 await js(()=>document.getElementById('ai-send').click());
 await until(()=>js(()=>document.querySelector('#ai-input-queue .ai-queue-text')?.textContent==='继续'),'continue is visible in the native pending list');
 check('Continue on an idle desktop writer confirms one submission to its original queue',
   continuedQueues().length===1&&continuedQueues()[0].params.threadId===externalId&&
   fixture.requests.filter(r=>r.method==='turn/start').length===beforeContinuedQueue&&
   await js(()=>document.getElementById('ai-send').getAttribute('aria-label')!=='继续'&&
     [...document.querySelectorAll('#ai-input-queue button')].some(button=>button.textContent==='在 Codex 中打开')));
 await capture('codex-continue-pending');
 await js(()=>document.querySelector('#ai-input-queue [data-queue-action="remove"]').click());
 await until(()=>!original.inputQueue.length,'withdraw the continuation fixture');
 original.writerLocked=false;
 desktopOwnsProjectThreads=true;
 original.turn={id:'desktop-last-completed',status:'completed'};
 await js(()=>document.querySelector('[data-hist-refresh]').click());
 await until(()=>js(()=>document.getElementById('ai-model').disabled&&
   document.querySelector('#ai-perm .ai-perm-text').textContent==='Codex 权限'),'composer exposes the actual owner of execution settings');
 const startDesktopRoute=fixture.requests.length;
 const wakesBefore=desktopLinks.filter(link=>link==='codex://threads/wake/'+externalId).length;
 await pasteComposerImage();
 await until(()=>js(selector=>document.querySelector(selector+' img')?.naturalWidth===240,draftImageSelector),'desktop-owned attachment loaded');
 await js(()=>AiPanel.ask('桌面端接收 MyIDE 消息'));
 await until(()=>original.inputQueue?.length===1&&desktopLinks.filter(link=>link==='codex://threads/wake/'+externalId).length===wakesBefore+1,
   'idle Desktop received message and background wake');
 check('A send to an idle Desktop session uses its queue without acquiring a writer',
   original.inputQueue[0].input[0].text==='桌面端接收 MyIDE 消息'&&original.inputQueue[0].input[1]?.type==='image'&&
   !fixture.requests.slice(startDesktopRoute).some(r=>['thread/start','thread/resume','turn/start'].includes(r.method)));
 await js(()=>document.querySelector('#ai-input-queue [data-queue-action="remove"]').click());
 await until(()=>!original.inputQueue.length,'desktop-only example withdrawn');
 original.turn={id:'desktop-stopped-session',status:'interrupted'};
 await until(()=>js(()=>document.getElementById('ai-send').getAttribute('aria-label')==='继续'),'Desktop-owned interrupted turn can continue');
 await js(()=>document.getElementById('ai-send').click());
 await until(()=>original.inputQueue?.length===1&&desktopLinks.filter(link=>link==='codex://threads/wake/'+externalId).length===wakesBefore+2,
   'one Continue wakes the original Desktop session');
 check('Continue routes to the exact Desktop thread on the first click without restarting or forking',
   original.inputQueue[0].input[0].text==='继续'&&
   !fixture.requests.slice(startDesktopRoute).some(r=>['thread/start','thread/resume','turn/start','thread/fork','turn/interrupt'].includes(r.method)));
 await capture('codex-desktop-owned');
 check('Opening MyIDE and selecting Codex did not start either process',lifecycleCalls.length===0);
 await pressLifecycle('start-backend');
 await until(()=>idleLifecycle('backend'),'backend command complete');
 assert(lifecycle.backendRunning&&!lifecycle.desktopRunning);
 await pressLifecycle('start-desktop');
 assert(lifecycle.backendRunning&&lifecycle.desktopRunning);
 await pressLifecycle('stop-desktop');
 assert(lifecycle.backendRunning&&!lifecycle.desktopRunning);
 await pressLifecycle('stop-backend');
 check('Codex toolbar dispatches all four operations independently',
   !lifecycle.backendRunning&&!lifecycle.desktopRunning&&
   lifecycleCalls.join(',')==='start-backend,start-desktop,stop-desktop,stop-backend');
 const batchIds=['101','102','103'].map(suffix=>'019caa00-0000-7000-8000-000000000'+suffix);
 for(const [index,id] of batchIds.entries())fixture.threads.set(id,{
   id,projectId:'desktop-b',cwd:primaryRoot,model:'offline-codex',historyMode:'paginated',
   name:'多选测试 '+(index+1),updatedAt:Date.now()/1000-index,running:false,items:[],
 });
 await js(()=>{App.showTool('sessions');document.querySelector('[data-hist-refresh]').click();});
 await until(()=>js(id=>!!document.querySelector('[data-id="codex:'+id+'"]'),batchIds[0]),'batch rows');
 const expandBatchProject=()=>js(()=>{
   const toggle=document.querySelector('[data-codex-project="desktop-b"] [data-hist-toggle]');
   if(toggle.getAttribute('aria-expanded')==='false')toggle.click();
 });
 const batchClick=(id,options)=>js(({id,options})=>document.querySelector('[data-id="codex:'+id+'"] .ai-hist-open')
   .dispatchEvent(new MouseEvent('click',{...options,bubbles:true})),{id,options});
 const pickedBatch=()=>js(ids=>[...document.querySelectorAll('.ai-hist-row[data-batch-selected]')]
   .map(row=>row.dataset.id.slice(6)).filter(id=>ids.includes(id)),batchIds);
 await expandBatchProject();
 const beforeSelection=await js(()=>AiPanel.aiState().current);
 await batchClick(batchIds[0],{ctrlKey:true});
 await batchClick(batchIds[2],{shiftKey:true});
 check('Control and Shift select sessions without replacing the open chat',
   JSON.stringify(await pickedBatch())===JSON.stringify(batchIds)&&await js(()=>AiPanel.aiState().current)===beforeSelection);
 await chooseHistoryAction('复制会话 ID',batchIds[0]);
 await until(()=>clipboardWrites.includes(batchIds.join('\n')),'copied selected thread IDs in sidebar order');
 await capture('codex-history-multiselect');
 await chooseHistoryAction('归档',batchIds[0]);
 await until(()=>batchIds.every(id=>fixture.threads.get(id).archived),'archive all selected threads');
 await until(()=>js(id=>!document.querySelector('[data-id="codex:'+id+'"]'),batchIds[0]),'batch archive refresh');
 await chooseHistoryAction('查看已归档');
 await until(()=>js(id=>!!document.querySelector('[data-id="codex:'+id+'"]'),batchIds[0]),'batch archive history');
 await expandBatchProject();
 await js(id=>document.querySelector('[data-id="codex:'+id+'"] .ai-hist-open')
   .dispatchEvent(new KeyboardEvent('keydown',{key:'a',ctrlKey:true,bubbles:true})),batchIds[0]);
 check('Control+A selects the visible archived sessions',JSON.stringify(await pickedBatch())===JSON.stringify(batchIds));
 await chooseHistoryAction('取消归档',batchIds[0]);
 await until(()=>batchIds.every(id=>!fixture.threads.get(id).archived),'restore all selected threads');
 check('batch archive and restore write exactly once to each original Codex thread',
   batchIds.every(id=>['thread/archive','thread/unarchive'].every(method=>
     fixture.requests.filter(request=>request.method===method&&request.params.threadId===id).length===1)));
 await chooseHistoryAction('返回会话列表');
 const selectedProject = 'desktop-shared-root';
 fixture.projects.push({ id: selectedProject, name: '共享目录项目', roots: [{ path: primaryRoot }] });
 await js(() => window.dispatchEvent(new Event('focus')));
 await until(() => js(id => !!document.querySelector('[data-codex-project="' + id + '"]'), selectedProject), 'new project group');
 const editorBeforeNewChat = await js(() => ({ root: App.root, tab: Viewer.activeTab?.path, chat: AiPanel.aiState().current }));
 const requestsBeforeNewChat = fixture.requests.length;
 await js(id => {
   const head = document.querySelector('[data-codex-project="' + id + '"] .ai-hist-group-head');
   const rect = head.getBoundingClientRect();
   head.dispatchEvent(new MouseEvent('contextmenu', {
     button: 2, bubbles: true, cancelable: true, clientX: rect.left + 24, clientY: rect.top + 8,
   }));
 }, selectedProject);
 await capture('codex-project-new-chat-menu');
 await js(() => [...document.querySelectorAll('#ctx-menu button')].find(button => button.textContent === '新建会话').click());
 await until(() => js(() => AiPanel.aiState().dshState === 'ready'), 'project draft is ready');
 check('Project menu opens a fresh draft under the chosen project and preserves the editor', await js((id, root, before) =>
   App.root === before.root && Viewer.activeTab?.path === before.tab && AiPanel.aiState().current !== before.chat &&
   AiPanel.dshView().rootId === root && document.querySelector('[data-codex-project="' + id + '"] .ai-hist-row.cur')?.checkVisibility() &&
   document.activeElement?.id === 'ai-input', selectedProject, primaryRoot, editorBeforeNewChat) &&
   !fixture.requests.slice(requestsBeforeNewChat).some(request => request.method === 'thread/start'));
 const prompt = 'HOLD_CODEX project menu fixture';
 await js(text => AiPanel.ask(text), prompt);
 const started = () => fixture.requests.slice(requestsBeforeNewChat).find(request =>
   request.method === 'turn/start' && request.params.input[0].text === prompt);
 await until(started, 'first message sent from the project menu draft');
 const newThread = fixture.threads.get(started().params.threadId);
 check('First send creates the native thread in the exact project even when its folder is shared',
   newThread.projectId === selectedProject && newThread.cwd === primaryRoot &&
   fixture.requests.slice(requestsBeforeNewChat).filter(request => request.method === 'thread/start').length === 1 &&
   !fixture.requests.slice(requestsBeforeNewChat).some(request => request.method === 'project/create'));
 await js(() => document.querySelector('[data-hist-refresh]').click());
 await until(() => js(id => document.querySelector('[data-codex-project="' + id + '"] .ai-hist-row.cur.running'), selectedProject),
   'sent chat is listed under its native project');
 await js(() => document.getElementById('ai-send').click());
 await until(() => !newThread.running, 'project menu fixture turn stopped');
 const gap=await js(()=>Math.max(...window.__codexGaps));check('renderer stays responsive in native tool flow',gap<250,{maxHeartbeatMs:gap});check('isolated fixture remained hidden and offline',!network.length&&BrowserWindow.getAllWindows().every(w=>!w.isVisible()));await finish(0);
})().catch(async error=>{console.error(error.stack);if(win&&!win.isDestroyed())try{console.error('CODEX_UI_STATE '+JSON.stringify(await js(()=>({state:AiPanel.aiState(),info:document.getElementById('ai-dsh-info')?.title,fixtureText:document.getElementById('ai-msgs')?.textContent.slice(-700)}))));}catch{}await finish(1,error.message);});
