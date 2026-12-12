const assert=require('assert/strict'),fs=require('fs'),path=require('path'),{JSDOM}=require('jsdom');
const read=file=>fs.readFileSync(path.join(__dirname,'../renderer',file),'utf8'),tick=()=>new Promise(r=>setTimeout(r,0));
let passed=0;
function fixture(saved){
 const dom=new JSDOM(read('index.html'),{url:'https://tools.test',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window,d=w.document,calls=[],notices=[];
 if(saved)for(const [key,value]of Object.entries(saved))w.localStorage.setItem(key,value);
 w.DocumentPaths={key:value=>value||null};w.Viewer={openTabs:[],activeTab:null};w.App={root:'D:/project',tool:'project',showTool(name){this.tool=name;calls.push(name);},getTool(){return this.tool;}};w.MI={toast:(...args)=>notices.push(args)};
 w.Modal={stack:[],answer:true,show(box){d.getElementById('modal-mask').classList.remove('hidden');d.getElementById('modal-mask').append(box);this.stack.push(box);},hide(){const box=this.stack.pop();box?.remove();box?.onModalHide?.();if(!this.stack.length)d.getElementById('modal-mask').classList.add('hidden');},confirm:async()=>w.Modal.answer};
 const nativeService=require('../src/main/browser/tool-shortcuts').createService();
 w.myIDE={browser:{setToolKeys:async entries=>{
   w.native=entries;
   w.nativeSyncs=(w.nativeSyncs||0)+1;
   return nativeService.set(entries);
 },onToolShortcut:cb=>w.nativeAction=cb}};
 w.matchBrowserKey=input=>nativeService.match(input);
 for(const file of ['shortcuts.js','settings.js'])w.eval(read(file));
 w.Shortcuts.register('tool-quick-launch',{desc:'打开快速启动',keys:[],run:()=>w.App.showTool('quick-launch')});
 for(const name of ['project','outline','browser','bookshelf','remote','db','launch','quick-launch','log','git'])d.getElementById('tool-'+name).onclick=()=>{w.App.tool=name;calls.push('click:'+name);};
 w.eval(read('tool-strip.js'));w.ToolStrip.init();
 const q=s=>d.querySelector(s),order=()=>[...q('#tool-strip').children].map(e=>e.id||'@gap'),bottomOrder=()=>[...(q('#tool-strip-bottom')?.children||[])].map(e=>e.id);
 const fire=(selector,type,extra={})=>{const e=new w.Event(type,{bubbles:true,cancelable:true});Object.assign(e,extra);q(selector).dispatchEvent(e);return e;};
 const drag=(source,target,after=false)=>{const transfer={setData(){}};fire('#tool-'+source,'dragstart',{dataTransfer:transfer});fire('#tool-'+target,'dragover',{clientY:after?1:-1,dataTransfer:transfer});fire('#tool-'+target,'drop',{clientY:after?1:-1,dataTransfer:transfer});};
 const menu=async name=>{fire('#tool-'+name,'contextmenu',{clientX:40,clientY:100});await tick();};
 const key=(key,mods={},target=d.body)=>{const e=new w.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...mods});target.dispatchEvent(e);return e;};
 return {w,d,q,calls,notices,order,bottomOrder,fire,drag,menu,key,close:()=>w.close()};
}
async function test(name,fn){const f=fixture();try{await fn(f);passed++;console.log('PASS '+name);}finally{f.close();}}
(async()=>{
 await test('固定按钮右键绑定、重启读回，且不可用按钮不能执行',async f=>{
  const {w,q,fire,key}=f, id='button:btn-editor-collapse', button=q('#btn-editor-collapse');
  let presses=0;button.onclick=()=>presses++;
  assert.equal(fire('#btn-editor-collapse','contextmenu',{clientX:35,clientY:25}).defaultPrevented,true);
  assert.equal(q('[data-tool-shortcut]').dataset.toolShortcut,id);
  q('[data-tool-shortcut]').click();
  assert(w.Shortcuts.isCapturing());
  key('j',{ctrlKey:true,altKey:true});await tick();w.Modal.hide();
  key('j',{ctrlKey:true,altKey:true});await tick();assert.equal(presses,1);
  button.disabled=true;key('j',{ctrlKey:true,altKey:true});await tick();assert.equal(presses,1);
  const restored=fixture({'myide-keys':w.localStorage.getItem('myide-keys')});
  try{assert.deepEqual([...restored.w.Shortcuts.bindings().find(b=>b.id===id).combos],['ctrl+alt+j']);}finally{restored.close();}
  fire('#btn-settings','contextmenu');assert.equal(q('[data-tool-shortcut]').dataset.toolShortcut,'settings');
  fire('#tool-sidebar-r','contextmenu');assert(q('#ctx-menu button').textContent.includes('设置快捷键'));
  q('#ctx-menu button').click();assert(q('[data-key-action=toggle-sidebar-right] .listening'));w.Modal.hide();
  const generated=w.document.createElement('button');generated.dataset.editorShortcut='md-export';generated.id='fixture-export';
  q('#tab-actions').append(generated);fire('#fixture-export','contextmenu');assert.equal(q('[data-tool-shortcut]').dataset.toolShortcut,'button:md-export');
 });
 await test('三个面板可在输入焦点和原生网页中切换，长按与输入法不会重复切换',async f=>{
   const {w,d,q,key}=f, pressed=[];
   w.App.toggleSidebar=()=>pressed.push('left');
   w.App.toggleRightSidebar=()=>pressed.push('right');
   q('#btn-editor-collapse').onclick=()=>pressed.push('editor');
   const input=d.createElement('textarea');
   d.body.append(input);input.focus();
   input.addEventListener('keydown',event=>event.stopPropagation());
   const backquote={code:'Backquote',ctrlKey:true};
   input.dispatchEvent(new w.CompositionEvent('compositionstart',{bubbles:true}));
   key('Dead',backquote,input);assert.deepEqual(pressed,[]);
   input.blur();input.focus();
   assert(key('Dead',backquote,input).defaultPrevented);
   assert(key('Dead',{...backquote,repeat:true},input).defaultPrevented);
   assert(key('Dead',{...backquote,altKey:true},input).defaultPrevented);
   assert(key('Dead',{code:'Backquote',altKey:true},input).defaultPrevented);
   assert.deepEqual(pressed,['left','editor','right']);
   const modal=d.createElement('dialog');modal.open=true;d.body.append(modal);
   key('Dead',backquote,input);assert.equal(pressed.length,3);modal.remove();
   const editorId='button:btn-editor-collapse';
   w.Shortcuts.setBinding(editorId,'ctrl+alt+j');
   const inputForBrowser={type:'keyDown',control:true,alt:true,key:'j'};
   assert.equal(w.matchBrowserKey(inputForBrowser),editorId);
   assert.equal(w.matchBrowserKey({...inputForBrowser,key:'Dead',code:'Backquote'}),null);
   assert.equal(w.matchBrowserKey({type:'keyDown',alt:true,key:'Dead',code:'Backquote'}),'toggle-sidebar-right');
   w.nativeAction(editorId);
   assert.deepEqual(pressed,['left','editor','right','editor']);
   assert(q('#btn-editor-collapse').title.includes('ctrl+alt+j'));
  });
  await test('拖动跨上下分组保存顺序，移动现有节点、不切换功能，重载恢复',async f=>{
  const {q,drag,order,calls,w}=f,button=q('#tool-remote');drag('remote','project');assert.equal(order()[0],'tool-sidebar');assert.equal(order()[1],'tool-remote');assert.equal(q('#tool-remote'),button);assert.equal(calls.length,0);
  drag('project','log',true);assert(order().indexOf('tool-project')>order().indexOf('@gap'));button.click();assert.equal(calls.length,0);await new Promise(r=>setTimeout(r,270));button.click();assert.equal(calls.at(-1),'click:remote');
  const restored=fixture({'myide-tool-strip-order':w.localStorage.getItem('myide-tool-strip-order')});try{assert.deepEqual(restored.order(),order());}finally{restored.close();}
 });
 await test('取消与失败排序保留原顺序，外部拖入无效，旧顺序缺项补齐',async f=>{
  const {w,q,order,fire}=f,before=order();fire('#tool-project','dragstart',{dataTransfer:{setData(){}}});f.key('Escape');fire('#tool-remote','drop',{clientY:1});assert.deepEqual(order(),before);fire('#tool-remote','drop',{clientY:1});assert.deepEqual(order(),before);
  w.Storage.prototype.setItem=()=>{throw Error('quota');};f.drag('remote','project');assert.deepEqual(order(),before);assert.match(f.notices.at(-1)[0],/原顺序保留/);
  const restored=fixture({'myide-tool-strip-order':'["tool-remote","tool-remote","unknown","@gap","tool-project"]'});try{assert.equal(new Set(restored.order()).size,restored.order().length);assert.equal(restored.order().length,before.length);assert(restored.order().includes('tool-bookshelf'));}finally{restored.close();}assert(!q('.tool-dragging'));
 });
 await test('右键设置直达对应捕获，Esc/取消/关闭都不修改键位和切换面板',async f=>{
  f.key('F10',{shiftKey:true},f.q('#tool-remote'));assert.equal(f.q('#ctx-menu').getAttribute('role'),'menu');f.key('Escape');await f.menu('remote');assert.equal(f.q('[data-tool-shortcut]').dataset.toolShortcut,'tool-remote');f.q('[data-tool-shortcut]').click();assert(f.w.Shortcuts.isCapturing());assert(f.q('[data-key-action=tool-remote] .listening'));f.key('Escape');await tick();assert(!f.w.Shortcuts.isCapturing());assert.equal(f.w.Shortcuts.bindings().find(b=>b.id==='tool-remote').combos.length,0);assert.equal(f.calls.length,0);f.w.Modal.hide();assert.equal(f.d.activeElement,f.q('#tool-remote'));
  await f.menu('bookshelf');f.q('[data-tool-shortcut]').click();f.w.Modal.hide();assert(!f.w.Shortcuts.isCapturing());f.key('j',{ctrlKey:true,altKey:true});assert.equal(f.w.Shortcuts.bindings().find(b=>b.id==='tool-bookshelf').combos.length,0);
 });
 await test('冲突取消保留双方、确认只转移冲突键，提示和原生网页键位同步',async f=>{
  const {w}=f;w.Shortcuts.setBindings('tool-project',['ctrl+alt+j','ctrl+1']);w.Modal.answer=false;await f.menu('remote');f.q('[data-tool-shortcut]').click();f.key('j',{ctrlKey:true,altKey:true});await tick();assert.equal(w.Shortcuts.bindings().find(b=>b.id==='tool-remote').combos.length,0);assert(w.Shortcuts.bindings().find(b=>b.id==='tool-project').combos.includes('ctrl+alt+j'));
  w.Modal.answer=true;f.q('[data-key-action=tool-remote] .set-combo').click();f.key('j',{ctrlKey:true,altKey:true});await tick();assert.deepEqual([...w.Shortcuts.bindings().find(b=>b.id==='tool-project').combos],['ctrl+1']);assert(f.q('#tool-remote').title.includes('ctrl+alt+j'));assert(w.native.find(b=>b.id==='tool-remote').combos.includes('ctrl+alt+j'));w.Modal.hide();w.nativeAction('tool-remote');await tick();assert.equal(w.App.tool,'remote');
 });
 await test('完整工具条快捷键可在网页内使用，同步无变化或失败时不弹提示',async f=>{
  const {w}=f;
  const before=w.nativeSyncs;
  w.Shortcuts.register('fixture-only',{desc:'其他动作',keys:[],run:()=>{}});
  assert.equal(w.nativeSyncs,before);
  w.Shortcuts.setBinding('tool-sessions','ctrl+alt+j');
  w.Shortcuts.setBinding('tool-clipboard','ctrl+alt+k');
  assert.equal(w.matchBrowserKey({type:'keyDown',key:'j',control:true,alt:true}),'tool-sessions');
  assert.equal(w.matchBrowserKey({type:'keyDown',key:'k',control:true,alt:true}),'tool-clipboard');
  const warnings=[];
  w.console.warn=(...args)=>warnings.push(args);
  const nativeSync=w.myIDE.browser.setToolKeys;
  w.myIDE.browser.setToolKeys=async()=>({ok:false});
  w.Shortcuts.setBinding('tool-clipboard','ctrl+alt+l');
  await tick();
  w.myIDE.browser.setToolKeys=async()=>{throw Error('模拟 IPC 断开');};
  w.Shortcuts.setBinding('tool-clipboard','ctrl+alt+m');
  await tick();
  assert.equal(warnings.length,2);
  assert.equal(f.notices.length,0);
  w.myIDE.browser.setToolKeys=nativeSync;
  w.Shortcuts.register('fixture-retry',{desc:'其他动作',keys:[],run:()=>{}});
  await tick();
  assert.equal(w.matchBrowserKey({type:'keyDown',key:'m',control:true,alt:true}),'tool-clipboard');
 });
 await test('编辑器和终端输入焦点均可跳转，重复按下不收起，弹窗和输入法不误触',async f=>{
  const {w,d,key}=f;w.Shortcuts.setBinding('tool-remote','ctrl+alt+j');const terminal=d.createElement('div');terminal.id='remote-terminal-panes';terminal.innerHTML='<textarea></textarea>';d.body.append(terminal);const input=terminal.firstChild;input.addEventListener('keydown',e=>e.stopPropagation());input.focus();assert(key('j',{ctrlKey:true,altKey:true},input).defaultPrevented);assert.equal(w.App.tool,'remote');key('j',{ctrlKey:true,altKey:true},input);assert.equal(w.App.tool,'remote');assert.equal(input.value,'');
  w.App.tool='project';key('j',{ctrlKey:true,altKey:true,isComposing:true},input);assert.equal(w.App.tool,'project');const box=d.createElement('div');w.Modal.show(box);key('j',{ctrlKey:true,altKey:true},input);assert.equal(w.App.tool,'project');key('j',{ctrlKey:true,altKey:true},d.body);assert.equal(w.App.tool,'project');assert(!(await w.Shortcuts.execute('tool-remote')).ok);w.Modal.hide();assert.throws(()=>w.Shortcuts.setBinding('tool-remote','j'),/有效组合键/);
 });
 await test('菜单外点与Esc关闭，过期菜单回调失效，原生按键更新原子拒绝非法配置',async f=>{
  await f.menu('remote');const stale=f.q('[data-tool-shortcut]');f.fire('body','pointerdown');stale.click();assert(!f.q('#set-box'));await f.menu('remote');const replaced=f.q('[data-tool-shortcut]');f.q('#ctx-menu').replaceChildren(f.d.createElement('button'));replaced.click();assert(!f.q('#set-box'));await f.menu('remote');f.key('Escape');assert(f.q('#ctx-menu').classList.contains('hidden'));assert.equal(f.d.activeElement,f.q('#tool-remote'));
  const service=require('../src/main/browser/tool-shortcuts').createService();assert(service.set([{id:'tool-remote',combos:['ctrl+alt+j']}]).ok);assert.equal(service.match({type:'keyDown',key:'J',control:true,alt:true}),'tool-remote');assert.equal(service.match({type:'keyUp',key:'j',control:true,alt:true}),null);assert(!service.set([{id:'unknown',combos:['ctrl+j']}]).ok);assert(!service.set([{id:'tool-remote',combos:['j']}]).ok);assert.equal(service.match({type:'keyDown',key:'j',control:true,alt:true}),'tool-remote');assert(service.set([]).ok);assert.equal(service.match({type:'keyDown',key:'j',control:true,alt:true}),null);
 });
 await test('隐藏不用的工具图标：右键隐藏、空白处恢复、持久化且不改快捷键',async f=>{
  const {w,q}=f;
  await f.menu('db');
  const hideItem=[...q('#ctx-menu').querySelectorAll('.ctx-item')].find(b=>b.textContent.includes('隐藏'));
  assert(hideItem,'右键菜单应提供隐藏项: '+[...q('#ctx-menu').querySelectorAll('.ctx-item')].map(b=>b.textContent).join('|'));
  hideItem.click();
  assert(q('#tool-db').classList.contains('tool-hidden'),'图标被标记隐藏');
  assert.equal(w.ToolStrip.hiddenTools().join(','),'db');
  // 隐藏必须 display:none —— 留空位等于没隐藏。
  // 左右两条工具条都要覆盖：只写 #tool-strip 时右侧 AI 按钮隐藏后仍 display:flex。
  const css=read('styles.css');
  assert(/#tool-strip \.tool-btn\.tool-hidden[\s\S]{0,80}?display: none/.test(css),'左侧隐藏态必须 display:none');
  assert(/#tool-strip-right \.tool-btn\.tool-hidden/.test(css),'右侧工具条的隐藏态也必须 display:none（否则点了没反应）');
  const saved=w.localStorage.getItem('myide-tool-strip-hidden');
  assert.equal(saved,'["db"]');
  const again=fixture({'myide-tool-strip-hidden':saved});
  try{assert(again.q('#tool-db').classList.contains('tool-hidden'),'重载后仍然隐藏');}finally{again.close();}
  // 隐藏不改 ALL_TOOLS：快捷键 / 命令仍然能切到该工具
  w.nativeAction('tool-db');await tick();
  assert.equal(w.App.tool,'db','隐藏后快捷键仍然切得过去');
  // 空白处右键 → 恢复列表
  f.fire('#tool-strip','contextmenu',{clientX:10,clientY:400});
  await tick();
  const menu=q('#ctx-menu');
  const show=[...menu.querySelectorAll('.ctx-item')].find(b=>b.textContent.includes('显示「数据库」'));
  assert(show,'空白处菜单应列出被隐藏的工具: '+[...menu.querySelectorAll('.ctx-item')].map(b=>b.textContent).join('|'));
  show.click();
  assert(!q('#tool-db').classList.contains('tool-hidden'),'恢复后图标回来');
  assert.equal(w.ToolStrip.hiddenTools().join(','),'');
 });
 await test('不能把图标全部藏光，侧栏开关不提供隐藏项',async f=>{
  const {w,q}=f;
  // 名单从 DOM 动态取，不写死。
  // 原来写死了 11 个名字（把 'db' 留作最后一个可见），新增「剪贴板」按钮后
  // 这 11 个之外还多一个可见项，于是「藏 db 应被拒绝」不再成立 ——
  // 断言实际在考「名单有没有跟上新增工具」，不是考功能（实测踩过）。
  const ids=[...q('#tool-strip').querySelectorAll('.tool-btn')]
    .map(b=>b.id.replace(/^tool-/,'')).filter(n=>n&&n!=='sidebar');
  assert(ids.length>=2,'工具条上至少有两个可隐藏的工具, got '+JSON.stringify(ids));
  let refused=null;
  for(const name of ids){
    const before=w.ToolStrip.hiddenTools().length;
    w.ToolStrip.hide(name);
    if(w.ToolStrip.hiddenTools().length===before&&!refused)refused=name;
  }
  assert.equal(w.ToolStrip.hiddenTools().length,ids.length-1,'藏到只剩一个, got '+w.ToolStrip.hiddenTools().join(','));
  assert(refused,'最后一个可见项必须拒绝隐藏, got '+refused);
  assert(f.notices.some(n=>/至少保留一个/.test(n[0])),'给出可理解的提示');
  f.fire('#tool-sidebar','contextmenu',{clientX:10,clientY:20});
  await tick();
  assert(![...q('#ctx-menu').querySelectorAll('.ctx-item')].some(b=>b.textContent.includes('隐藏')),'侧栏开关不提供隐藏');
  w.ToolStrip.showAll();
  assert.equal(w.ToolStrip.hiddenTools().length,0);
 });
 await test('右侧工具条（AI）也有右键菜单与隐藏，与左侧同一套交互',async f=>{
  const {w,q}=f;
  const ai=q('#tool-ai');
  assert(ai,'右侧 AI 按钮存在');
  ai.dispatchEvent(new w.MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:300,clientY:200}));
  const menu=q('#ctx-menu');
  assert(!menu.classList.contains('hidden'),'右侧按钮右键应弹出菜单（之前完全没反应）');
  const items=[...menu.querySelectorAll('.ctx-item')].map(b=>b.textContent);
  assert(items.some(t=>t.includes('设置快捷键')),'菜单有「设置快捷键」: '+items.join('|'));
  assert(items.some(t=>t.includes('隐藏')),'菜单有「隐藏」: '+items.join('|'));
  [...menu.querySelectorAll('.ctx-item')].find(b=>b.textContent.includes('隐藏')).click();
  assert(ai.classList.contains('tool-hidden'),'隐藏后按钮带 tool-hidden');
  const strip=q('#tool-strip-right');
  strip.dispatchEvent(new w.MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:10,clientY:10}));
  const menu2=q('#ctx-menu');
  assert(!menu2.classList.contains('hidden'),'右侧空白处右键也弹菜单');
  const show=[...menu2.querySelectorAll('.ctx-item')].find(b=>b.textContent.includes('显示「AI 助手」'));
  assert(show,'空白菜单应列出被隐藏的 AI 助手: '+[...menu2.querySelectorAll('.ctx-item')].map(b=>b.textContent).join('|'));
  show.click();
  assert(!ai.classList.contains('tool-hidden'),'恢复后按钮回来');
  q('#tool-sidebar-r').dispatchEvent(new w.MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:10,clientY:10}));
  assert(!q('#ctx-menu').classList.contains('hidden'),'右侧栏开关右键可选');
  assert(ai.getAttribute('aria-label')==='AI 助手'&&ai.title.includes('alt+1')&&ai.getAttribute('aria-keyshortcuts').includes('Alt+1'),'右侧 AI 按钮同步快捷键与可读属性');
 });
 await test('styles.css：#tool-sidebar-r .sr-only 不覆盖 #tool-ai，且各视觉风格均含 #btn-editor-collapse 高亮',async ()=>{
  const css=read('styles.css');
  assert(css.includes('#tool-strip-right .tool-btn.sr-only'),'包含右侧隐藏按钮降维规则');
  for(const family of ['theme-antigravity','style-jelly','style-construct','style-pixel','style-pop','style-atom','style-cyber']){
   const m=css.match(new RegExp(`body\\.${family}[^\\n]*#btn-editor-collapse`));
   assert(m,`${family} 应同步包含 #btn-editor-collapse 激活高亮`);
  }
 });
 await test('玩宠不能让开右侧工具条的点击区（否则右键落到宠物菜单）',async ()=>{
  // 这是纯样式约束：玩宠是 fixed 定位的浮层，右侧工具条是 38px 宽的竖条贴在窗口最右。
  // 原来 #pet 写 right:18px，52px 宽的猫正好压住工具条纵向最下面约 30px，
  // 右键点在那里 elementFromPoint 返回 #pet，弹出来的是「橘猫/柴犬/退出玩偶」。
  const css=read('styles.css');
  const petRule=(css.match(/#pet\s*\{[^}]*\}/)||[''])[0];
  assert(petRule,'#pet 规则存在');
  const right=(petRule.match(/right:\s*(\d+)px/)||['',0])[1];
  assert(Number(right)>=50,'玩宠 right 必须让开右侧工具条（38px 宽 + 4px seam + 间隙），实测需 ≥50px，当前 '+right+'px');
  // 右侧工具条本身不该靠 padding 把按钮顶上去掩盖问题
  const stripRule=(css.match(/#tool-strip-right\s*\{[^}]*\}/)||[''])[0];
  const padB=(stripRule.match(/padding-bottom:\s*(\d+)px/)||['',0])[1];
  assert(Number(padB)<=16,'右侧工具条不该用大 padding-bottom 掩盖遮挡（玩宠已让开），当前 '+padB+'px');
 });
 await test('顶部栏与左侧工具条支持边缘悬停自动收起、弹窗保活与持久化',async f=>{
  const {w,d,q}=f;
  const topBtn=q('#btn-toolbar-autohide'), leftBtn=q('#btn-strip-autohide');
  assert(topBtn&&leftBtn,'顶部与左侧图钉开关存在');
  assert(!d.body.classList.contains('chrome-autohide-top')&&!d.body.classList.contains('chrome-autohide-left'),'默认不开启自动收起');

  // 点击顶部与左侧图钉 → 开启自动收起并持久化
  topBtn.click();
  leftBtn.click();
  assert(d.body.classList.contains('chrome-autohide-top')&&topBtn.getAttribute('aria-pressed')==='true','开启顶部栏自动收起');
  assert(d.body.classList.contains('chrome-autohide-left')&&leftBtn.getAttribute('aria-pressed')==='true','开启左侧工具条自动收起');
  assert.equal(w.localStorage.getItem('myide-chrome-autohide-top'),'1');
  assert.equal(w.localStorage.getItem('myide-chrome-autohide-left'),'1');

  // 重载恢复自动收起状态
  const again=fixture({'myide-chrome-autohide-top':'1','myide-chrome-autohide-left':'1'});
  try{
    assert(again.d.body.classList.contains('chrome-autohide-top')&&again.d.body.classList.contains('chrome-autohide-left'),'重载后保留双边自动收起状态');
  }finally{again.close();}

  // 悬停顶缘热区 → 滑出顶部栏；鼠标停在上面不误收，弹层打开时移出保活
  q('#chrome-hot-top').dispatchEvent(new w.MouseEvent('mouseenter',{bubbles:false}));
  assert(d.body.classList.contains('chrome-peek-top'),'悬停顶缘呼出顶部栏');
  await new Promise(r=>setTimeout(r,240));
  assert(d.body.classList.contains('chrome-peek-top'),'鼠标悬停在顶缘呼出后不提前收起');
  let themeMenu=q('#theme-menu');
  if(!themeMenu){themeMenu=d.createElement('div');themeMenu.id='theme-menu';themeMenu.hidden=true;d.body.append(themeMenu);}
  themeMenu.hidden=false;
  d.dispatchEvent(new w.MouseEvent('mousemove',{bubbles:true,clientX:200,clientY:120}));
  await new Promise(r=>setTimeout(r,240));
  assert(d.body.classList.contains('chrome-peek-top'),'顶部菜单打开时保活不误收');
  themeMenu.hidden=true;
  // 连续在外部移动鼠标不续命，180ms 稳定收起
  d.dispatchEvent(new w.MouseEvent('mousemove',{bubbles:true,clientX:200,clientY:120}));
  await new Promise(r=>setTimeout(r,90));
  d.dispatchEvent(new w.MouseEvent('mousemove',{bubbles:true,clientX:220,clientY:140}));
  await new Promise(r=>setTimeout(r,140));
  assert(!d.body.classList.contains('chrome-peek-top'),'离开顶部栏后恒定 180ms 收起，不被持续移动续命');

  // 悬停左缘热区 → 滑出左侧工具条，点击按钮后移开不被按钮焦点卡死
  q('#chrome-hot-left').dispatchEvent(new w.MouseEvent('mouseenter',{bubbles:false}));
  assert(d.body.classList.contains('chrome-peek-left'),'悬停左缘呼出左侧工具条');
  q('#tool-project').focus();
  d.dispatchEvent(new w.MouseEvent('mousemove',{bubbles:true,clientX:160,clientY:120}));
  await new Promise(r=>setTimeout(r,230));
  assert(!d.body.classList.contains('chrome-peek-left'),'普通点击聚焦按钮不卡死左侧工具条，移出后按时收起');

  // 顶栏空白处右键菜单可一键全部固定
  q('#toolbar').dispatchEvent(new w.MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:200,clientY:16}));
  const fixAll=[...q('#ctx-menu').querySelectorAll('.ctx-item')].find(b=>b.textContent.includes('固定顶部与左侧'));
  assert(fixAll,'顶栏右键菜单提供一键固定顶部与左侧');
  fixAll.click();
  assert(!d.body.classList.contains('chrome-autohide-top')&&!d.body.classList.contains('chrome-autohide-left'),'一键恢复固定状态');
 });
 await test('#tool-ai 快捷键支持展开与收起，输入焦点与原生网页均生效且长按不抖动',async f=>{
  const {w,d,key}=f;
  let aiOpen=false;
  w.App.toggleAi=()=>{aiOpen=!aiOpen;};
  const input=d.createElement('textarea');
  d.body.append(input);input.focus();
  input.addEventListener('keydown',event=>event.stopPropagation());
  assert(key('1',{altKey:true},input).defaultPrevented);
  assert.equal(aiOpen,true,'Alt+1 在输入焦点内可展开 AI 面板');
  assert(key('1',{altKey:true,repeat:true},input).defaultPrevented);
  assert.equal(aiOpen,true,'长按 Alt+1 不重复抖动');
  assert(key('1',{altKey:true},input).defaultPrevented);
  assert.equal(aiOpen,false,'再次按 Alt+1 可收起 AI 面板');
  assert(key('8',{ctrlKey:true},input).defaultPrevented);
  assert.equal(aiOpen,true,'Ctrl+8 可展开 AI 面板');
  assert(key('8',{ctrlKey:true},input).defaultPrevented);
  assert.equal(aiOpen,false,'再次按 Ctrl+8 可收起 AI 面板');
  assert.equal(w.matchBrowserKey({type:'keyDown',key:'1',alt:true}),'tool-ai');
  assert.equal(w.matchBrowserKey({type:'keyDown',key:'Process',code:'Digit1',alt:true}),'tool-ai','浏览器内中文输入法上报 Process 时按物理键位仍命中 tool-ai');
  w.nativeAction('tool-ai');await tick();
  assert.equal(aiOpen,true,'原生浏览器转发 tool-ai 可展开');
  w.nativeAction('tool-ai');await tick();
  assert.equal(aiOpen,false,'原生浏览器再次转发 tool-ai 可收起');
  // Windows 中文输入法非组合态下回报 key='Process' + keyCode=229 时，Alt+1 / Ctrl+8 仍应按物理键位生效
  assert(key('Process',{altKey:true,code:'Digit1',keyCode:229},input).defaultPrevented);
  assert.equal(aiOpen,true,'中文输入法非组合态 Alt+1 (Process/229) 可展开 AI 面板');
  assert(key('Process',{ctrlKey:true,code:'Digit8',keyCode:229},input).defaultPrevented);
  assert.equal(aiOpen,false,'中文输入法非组合态 Ctrl+8 (Process/229) 可收起 AI 面板');
  // 真实组合输入期间仍保护，compositioncancel 后立即恢复快捷键
  input.dispatchEvent(new w.CompositionEvent('compositionstart',{bubbles:true}));
  assert(!key('1',{altKey:true,code:'Digit1'},input).defaultPrevented,'真实组合输入期间不抢键');
  assert.equal(aiOpen,false);
  input.dispatchEvent(new w.CompositionEvent('compositioncancel',{bubbles:true}));
  assert(key('1',{altKey:true,code:'Digit1'},input).defaultPrevented,'compositioncancel 后立即恢复 AI 快捷键');
  assert.equal(aiOpen,true);
 });
 await test('构成/印象等风格主题下顶栏与左侧工具条自动隐藏保持脱离文档流',async f=>{
  const {w,d,q}=f;
  const css=read('styles.css');
  const st=d.createElement('style');
  st.textContent=css;
  d.head.append(st);
  const toolbar=q('#toolbar'), strip=q('#tool-strip');
  const styles=['style-jelly','style-construct','style-impress','style-pixel','style-pop','style-atom','style-cyber'];
  for(const cls of styles){
    d.body.classList.remove(...styles,'chrome-autohide-top','chrome-peek-top','chrome-autohide-left','chrome-peek-left');
    d.body.classList.add(cls);
    if(cls==='style-construct'||cls==='style-impress'){
      assert.equal(w.getComputedStyle(toolbar).position,'relative',`${cls} 非自动隐藏态保持 position: relative`);
    }
    d.body.classList.add('chrome-autohide-top','chrome-autohide-left');
    assert.equal(w.getComputedStyle(toolbar).position,'fixed',`${cls} + chrome-autohide-top 顶栏必须保持 position: fixed`);
    assert.equal(w.getComputedStyle(strip).position,'absolute',`${cls} + chrome-autohide-left 左侧工具条必须保持 position: absolute`);
    d.body.classList.add('chrome-peek-top','chrome-peek-left');
    assert.equal(w.getComputedStyle(toolbar).position,'fixed',`${cls} + chrome-peek-top 滑出态保持 position: fixed`);
    assert.equal(w.getComputedStyle(strip).position,'absolute',`${cls} + chrome-peek-left 滑出态保持 position: absolute`);
  }
  assert(!/body\.style-(?:construct|impress)\s+#toolbar\s*\{[^}]*position\s*:/m.test(css),'style-construct / style-impress 不得无条件覆盖 #toolbar 的 position');
  assert(/body\.style-construct:not\(\.chrome-autohide-top\)\s+#toolbar\s*\{[^}]*position\s*:\s*relative/.test(css),'style-construct 仅在非自动隐藏态设 position: relative');
  assert(/body\.style-impress:not\(\.chrome-autohide-top\)\s+#toolbar\s*\{[^}]*position\s*:\s*relative/.test(css),'style-impress 仅在非自动隐藏态设 position: relative');
  assert(/body\.style-construct\s+#toolbar\s*\{[^}]*background:\s*var\(--construct-rail-bg\)[^}]*\}/.test(css),'style-construct 顶栏滑出态保留构成主义轨道底色与边线');
  assert(!/body\.style-[a-z-]+\s+#tool-strip\s*\{[^}]*position\s*:/m.test(css),'所有风格主题不得覆盖 #tool-strip 的 position');
 });
 await test('支持把图标直接往下拖入空白区或底部图钉区域停靠到底部，底部为空时同样生效',async f=>{
  const {w,q,order,fire}=f;
  const setRect=(el,top,height)=>{el.getBoundingClientRect=()=>({top,bottom:top+height,left:0,right:36,width:36,height});};
  const stripEl=q('#tool-strip');
  setRect(stripEl,0,820);
  setRect(q('#tool-sidebar'),4,34);
  const topOrder=order().filter(id=>id!=='tool-sidebar'&&id!=='@gap'&&id!=='tool-log');
  topOrder.forEach((id,i)=>setRect(q('#'+id),40+i*36,34));
  const topBottom=40+topOrder.length*36;
  setRect(q('#tool-log'),topBottom+120,34);
  setRect(q('#btn-strip-autohide'),topBottom+160,30);

  // 1) 从上半区拖到中间空白区偏下位置 → 停靠到底部组顶部（@gap 之后、tool-log 之前）
  const transfer={setData(){}};
  const gapLowerY=topBottom+90;
  fire('#tool-db','dragstart',{dataTransfer:transfer});
  const evGap=fire('#tool-strip','dragover',{clientY:gapLowerY,dataTransfer:transfer});
  assert(evGap.defaultPrevented,'空白区接受 dragover');
  assert(q('#tool-log').classList.contains('tool-drop-before'),'拖到空白区偏下时提示落到底部组顶部');
  fire('#tool-strip','drop',{clientY:gapLowerY,dataTransfer:transfer});
  const ord1=order();
  assert(ord1.indexOf('tool-db')>ord1.indexOf('@gap')&&ord1.indexOf('tool-db')<ord1.indexOf('tool-log'),'tool-db 已拖入底部组并排在 tool-log 之前');

  // 2) 拖到底部图钉按钮处 → 放到最底部（tool-log 之后、图钉之前）
  const pinY=topBottom+175;
  fire('#tool-remote','dragstart',{dataTransfer:transfer});
  fire('#btn-strip-autohide','dragover',{clientY:pinY,dataTransfer:transfer});
  assert(q('#tool-log').classList.contains('tool-drop-after'),'拖到图钉区域提示落到底部末尾');
  fire('#btn-strip-autohide','drop',{clientY:pinY,dataTransfer:transfer});
  const ord2=order();
  assert(ord2.indexOf('tool-remote')>ord2.indexOf('tool-log'),'tool-remote 已放到最底部');

  // 3) 底部组全部移回或隐藏后（底部为空），仍可直接往下拖入底部区
  w.ToolStrip.hide('log');
  w.ToolStrip.hide('db');
  w.ToolStrip.hide('remote');
  fire('#tool-launch','dragstart',{dataTransfer:transfer});
  fire('#tool-strip','dragover',{clientY:gapLowerY,dataTransfer:transfer});
  assert(q('#btn-strip-autohide').classList.contains('tool-drop-before'),'底部为空时在图钉上方显示落点提示');
  fire('#tool-strip','drop',{clientY:gapLowerY,dataTransfer:transfer});
  assert(order().indexOf('tool-launch')>order().indexOf('@gap'),'底部为空时仍可把图标拖到底部');

  // 4) 外部拖入空白区不会改变顺序
  const snap=order();
  const ext=fire('#tool-strip','dragover',{clientY:gapLowerY,dataTransfer:transfer});
  assert(!ext.defaultPrevented,'外部拖入空白区不拦截');
  fire('#tool-strip','drop',{clientY:gapLowerY,dataTransfer:transfer});
  assert.deepEqual(order(),snap);
 });
 await test('固定图钉按钮显眼样式与主编辑区/侧栏双激活指示条样式生效',async ()=>{
  const css=read('styles.css');
  assert(/\.tool-pin-btn\s*\{[^}]*border:\s*1px solid[^}]*background:\s*color-mix/.test(css),'固定按钮常态具备清晰描边与底色');
  assert(/\.chrome-pin-btn\.active\s*\{[^}]*background:\s*var\(--accent\)/.test(css),'自动收起激活态为高对比度实心强调色');
  assert(/#tool-strip\s+\.tool-btn\.active\.tool-main-active::before\s*\{[^}]*right:\s*-2px/.test(css),'主编辑区工具激活指示条靠右以与侧栏工具区分');
 });
 await test('chrome-autohide-top 滑出顶栏后点击右上角窗口按钮不被边缘 mouseleave/自动隐藏抢占',async f=>{
  const {w,d,q}=f;
  const tb=q('#toolbar');
  const winMax=q('#win-max'), winClose=q('#win-close');
  assert(tb&&winMax&&winClose,'顶栏与窗口按钮存在');
  tb.getBoundingClientRect=()=>({top:0,bottom:36,left:0,right:w.innerWidth,width:w.innerWidth,height:36});
  q('#btn-toolbar-autohide').click();
  assert(d.body.classList.contains('chrome-autohide-top'));

  // 悬停顶缘呼出顶栏后，指针移到右上角边缘（y=0, x=innerWidth-1）触发拖区/边缘假 mouseleave，顶栏不得自动收起
  q('#chrome-hot-top').dispatchEvent(new w.MouseEvent('mouseenter',{bubbles:false,clientX:w.innerWidth-12,clientY:0}));
  assert(d.body.classList.contains('chrome-peek-top'),'悬停顶缘呼出顶栏');
  tb.dispatchEvent(new w.MouseEvent('mouseleave',{bubbles:false,clientX:w.innerWidth-1,clientY:0,relatedTarget:null}));
  await new Promise(r=>setTimeout(r,230));
  assert(d.body.classList.contains('chrome-peek-top'),'贴边假 mouseleave 不提前收起顶栏');

  // 按下窗口按钮期间保活，确保 click 不被自动隐藏抢占
  let maxClicks=0;
  winMax.onclick=()=>maxClicks++;
  winMax.dispatchEvent(new w.MouseEvent('mousedown',{bubbles:true,clientX:w.innerWidth-50,clientY:10}));
  tb.dispatchEvent(new w.FocusEvent('focusout',{bubbles:true,relatedTarget:d.body}));
  await new Promise(r=>setTimeout(r,220));
  assert(d.body.classList.contains('chrome-peek-top'),'按下窗口按钮期间保活不收起');
  winMax.click();
  w.dispatchEvent(new w.MouseEvent('mouseup',{bubbles:true}));
  assert.equal(maxClicks,1,'#win-max 点击顺利触发');
 });
 await test('左侧拖拽停靠到底部状态栏并持久化，重载后恢复且不误触发点击',async f=>{
  const {w,d,q,order,bottomOrder,fire,calls}=f;
  const transfer={setData(){}};
  const dbBtn=q('#tool-db');
  const bottomStrip=q('#tool-strip-bottom');
  assert(bottomStrip,'#tool-strip-bottom 容器存在');
  assert(!bottomStrip.classList.contains('has-items'),'初始无底部停靠图标时不带 has-items');

  fire('#tool-db','dragstart',{dataTransfer:transfer});
  assert(d.body.classList.contains('tool-dock-dragging'),'拖拽态为 body 添加 tool-dock-dragging');
  const overEv=fire('#statusbar','dragover',{clientX:320,dataTransfer:transfer});
  assert(overEv.defaultPrevented,'#statusbar 接受 dragover');
  assert(bottomStrip.classList.contains('is-drag-over'),'悬停 #statusbar 时高亮底部落点容器');
  fire('#statusbar','drop',{clientX:320,dataTransfer:transfer});

  assert(!d.body.classList.contains('tool-dock-dragging'),'drop 后清理 tool-dock-dragging');
  assert(!bottomStrip.classList.contains('is-drag-over'),'drop 后清理 is-drag-over');
  assert(!q('.tool-dragging,.tool-drop-before,.tool-drop-after'),'drop 后清理全部拖拽指示类');
  assert.deepEqual(bottomOrder(),['tool-db'],'#tool-db 已落入 #tool-strip-bottom');
  assert(!order().includes('tool-db'),'#tool-db 已从 #tool-strip 移出');
  assert(bottomStrip.classList.contains('has-items'),'停靠后标记 has-items');
  assert.equal(q('#tool-db'),dbBtn,'移动原按钮节点而非重建');

  // 刚结束拖拽 250ms 内不误触发点击；过后恢复正常点击
  dbBtn.click();
  assert.equal(calls.length,0,'拖拽落地瞬间拦截误点击');
  await new Promise(r=>setTimeout(r,270));
  dbBtn.click();
  assert.equal(calls.at(-1),'click:db','冷却后底部按钮正常响应点击');

  const savedBottom=w.localStorage.getItem('myide-tool-strip-bottom-order');
  assert.equal(savedBottom,'["tool-db"]');
  const restored=fixture({
    'myide-tool-strip-order':w.localStorage.getItem('myide-tool-strip-order'),
    'myide-tool-strip-bottom-order':savedBottom,
  });
  try{
    assert.deepEqual(restored.bottomOrder(),['tool-db'],'重载后恢复到底部');
    assert(!restored.order().includes('tool-db'),'重载后左侧不再重复出现');
  }finally{restored.close();}

  // 非法/重复底部配置自动过滤，缺失项补回左侧
  const sanitized=fixture({
    'myide-tool-strip-order':'["tool-project","@gap"]',
    'myide-tool-strip-bottom-order':'["tool-db","tool-db","@gap","tool-sidebar","btn-strip-autohide","unknown"]',
  });
  try{
    assert.deepEqual(sanitized.bottomOrder(),['tool-db']);
    assert(sanitized.order().includes('@gap')&&sanitized.order().includes('tool-bookshelf'));
    assert(!sanitized.order().includes('tool-db'));
  }finally{sanitized.close();}
 });
 await test('底部多图标横向重排：按钮左右半区与空白处 drop 均精准落位',async f=>{
  const {q,bottomOrder,fire}=f;
  const transfer={setData(){}};
  for(const name of ['db','remote','log']){
    fire('#tool-'+name,'dragstart',{dataTransfer:transfer});
    fire('#tool-strip-bottom','drop',{clientX:500,dataTransfer:transfer});
  }
  assert.deepEqual(bottomOrder(),['tool-db','tool-remote','tool-log']);

  const setRectX=(el,left,width)=>{el.getBoundingClientRect=()=>({left,right:left+width,top:700,bottom:719,width,height:19});};
  const syncRects=()=>{
    setRectX(q('#tool-strip-bottom'),100,400);
    bottomOrder().forEach((id,i)=>setRectX(q('#'+id),220+i*27,24));
  };
  syncRects();

  // 1) 拖 tool-log 到第 1 个按钮左半侧 → 插到最前
  fire('#tool-log','dragstart',{dataTransfer:transfer});
  fire('#tool-db','dragover',{clientX:225,dataTransfer:transfer});
  assert(q('#tool-db').classList.contains('tool-drop-before'),'命中左半侧显示左侧插入线');
  fire('#tool-db','drop',{clientX:225,dataTransfer:transfer});
  assert.deepEqual(bottomOrder(),['tool-log','tool-db','tool-remote']);
  syncRects();

  // 2) 拖 tool-log 到末尾按钮右半侧 → 插到最后
  fire('#tool-log','dragstart',{dataTransfer:transfer});
  fire('#tool-remote','dragover',{clientX:292,dataTransfer:transfer});
  assert(q('#tool-remote').classList.contains('tool-drop-after'),'命中右半侧显示右侧插入线');
  fire('#tool-remote','drop',{clientX:292,dataTransfer:transfer});
  assert.deepEqual(bottomOrder(),['tool-db','tool-remote','tool-log']);
  syncRects();

  // 3) 落到左侧空白区（clientX < 首按钮 left）→ 插到最前
  fire('#tool-remote','dragstart',{dataTransfer:transfer});
  fire('#tool-strip-bottom','dragover',{clientX:130,dataTransfer:transfer});
  assert(q('#tool-db').classList.contains('tool-drop-before'),'左侧空白区提示插到最前');
  fire('#tool-strip-bottom','drop',{clientX:130,dataTransfer:transfer});
  assert.deepEqual(bottomOrder(),['tool-remote','tool-db','tool-log']);
  syncRects();

  // 4) 落到右侧空白区（clientX > 末按钮 right）→ 插到最后
  fire('#tool-remote','dragstart',{dataTransfer:transfer});
  fire('#tool-strip-bottom','dragover',{clientX:460,dataTransfer:transfer});
  assert(q('#tool-log').classList.contains('tool-drop-after'),'右侧空白区提示插到最后');
  fire('#tool-strip-bottom','drop',{clientX:460,dataTransfer:transfer});
  assert.deepEqual(bottomOrder(),['tool-db','tool-log','tool-remote']);
 });
 await test('底部图标拖回左侧顶部/底部组、自动隐藏热区呼出及右键菜单互移',async f=>{
  const {w,d,q,order,bottomOrder,fire,menu}=f;
  const transfer={setData(){}};
  for(const name of ['db','remote']){
    fire('#tool-'+name,'dragstart',{dataTransfer:transfer});
    fire('#statusbar','drop',{clientX:300,dataTransfer:transfer});
  }
  assert.deepEqual(bottomOrder(),['tool-db','tool-remote']);

  // 1) 从底部拖回左侧顶部组（#tool-project 之前）
  fire('#tool-db','dragstart',{dataTransfer:transfer});
  fire('#tool-project','dragover',{clientY:-1,dataTransfer:transfer});
  fire('#tool-project','drop',{clientY:-1,dataTransfer:transfer});
  assert.equal(order()[1],'tool-db','拖回顶部组首项位置');
  assert.deepEqual(bottomOrder(),['tool-remote']);

  // 2) 开启左侧自动隐藏后，拖动底部图标经过 #chrome-hot-left 主动呼出左侧工具条并拖回底部组
  await new Promise(r=>setTimeout(r,270));
  q('#btn-strip-autohide').click();
  assert(d.body.classList.contains('chrome-autohide-left'));
  assert(!d.body.classList.contains('chrome-peek-left'));
  fire('#tool-remote','dragstart',{dataTransfer:transfer});
  fire('#chrome-hot-left','dragover',{clientX:2,clientY:200,dataTransfer:transfer});
  assert(d.body.classList.contains('chrome-peek-left'),'拖拽底部图标靠近左缘热区时主动呼出左侧工具条');
  const setRect=(el,top,height)=>{el.getBoundingClientRect=()=>({top,bottom:top+height,left:0,right:36,width:36,height});};
  setRect(q('#tool-strip'),0,820);
  setRect(q('#tool-sidebar'),4,34);
  const topIds=order().filter(id=>id!=='tool-sidebar'&&id!=='@gap'&&id!=='tool-log');
  topIds.forEach((id,i)=>setRect(q('#'+id),40+i*36,34));
  const pinTop=40+topIds.length*36+160;
  setRect(q('#tool-log'),40+topIds.length*36+120,34);
  setRect(q('#btn-strip-autohide'),pinTop,30);
  fire('#btn-strip-autohide','dragover',{clientY:pinTop+15,dataTransfer:transfer});
  fire('#btn-strip-autohide','drop',{clientY:pinTop+15,dataTransfer:transfer});
  assert(order().indexOf('tool-remote')>order().indexOf('@gap'),'通过自动隐藏热区呼出并拖回左侧底部组');
  assert.deepEqual(bottomOrder(),[]);

  // 3) 右键菜单互移：「移至底部状态栏」与「移回左侧工具条」
  await menu('db');
  const toBottom=[...q('#ctx-menu').querySelectorAll('.ctx-item')].find(b=>b.textContent.includes('移至底部状态栏'));
  assert(toBottom,'左侧工具右键菜单包含「移至底部状态栏」');
  toBottom.click();
  assert.deepEqual(bottomOrder(),['tool-db']);
  assert.equal(w.localStorage.getItem('myide-tool-strip-bottom-order'),'["tool-db"]');

  fire('#tool-db','contextmenu',{clientX:320,clientY:w.innerHeight-8});
  await tick();
  const toLeft=[...q('#ctx-menu').querySelectorAll('.ctx-item')].find(b=>b.textContent.includes('移回左侧工具条'));
  assert(toLeft,'底部工具右键菜单包含「移回左侧工具条」');
  toLeft.click();
  assert.deepEqual(bottomOrder(),[]);
  assert(order().includes('tool-db'));
  assert.equal(w.localStorage.getItem('myide-tool-strip-bottom-order'),'[]');
 });
 await test('左侧可拖拽图标全移到底部时不误显示兜底眼睛按钮，底部右键可恢复隐藏',async f=>{
  const {w,d,q,order,bottomOrder,fire,menu}=f;
  const transfer={setData(){}};
  const movable=order().filter(id=>id!=='tool-sidebar'&&id!=='btn-strip-autohide'&&id!=='@gap');
  for(const id of movable){
    fire('#'+id,'dragstart',{dataTransfer:transfer});
    fire('#tool-strip-bottom','drop',{clientX:400,dataTransfer:transfer});
  }
  assert.deepEqual(order(),['tool-sidebar','@gap','btn-strip-autohide'],'左侧仅剩骨架节点');
  assert.equal(bottomOrder().length,movable.length,'全部可拖拽图标已停靠到底部');
  assert(!q('#tool-strip-restore'),'左侧全移到底部时不误显示兜底恢复按钮');
  assert(!q('#tool-strip').classList.contains('all-hidden'),'左侧不误标记 all-hidden');

  // 在底部隐藏图标并通过 #tool-strip-bottom 空白处右键菜单恢复
  await menu('db');
  const hideBtn=[...q('#ctx-menu').querySelectorAll('.ctx-item')].find(b=>b.textContent.includes('隐藏'));
  hideBtn.click();
  assert(q('#tool-db').classList.contains('tool-hidden'),'底部图标隐藏后标记 tool-hidden');
  fire('#tool-strip-bottom','contextmenu',{clientX:240,clientY:w.innerHeight-10});
  await tick();
  const showBtn=[...q('#ctx-menu').querySelectorAll('.ctx-item')].find(b=>b.textContent.includes('显示「数据库」'));
  assert(showBtn,'#tool-strip-bottom 空白处右键菜单列出被隐藏工具');
  showBtn.click();
  assert(!q('#tool-db').classList.contains('tool-hidden'),'从底部空白处菜单成功恢复');

  // 验证多主题 CSS 规则覆盖 #tool-strip-bottom
  const css=read('styles.css');
  assert(/#tool-strip-bottom\s*\{[^}]*position:\s*absolute[^}]*left:\s*50%[^}]*translateX\(-50%\)/.test(css),'#tool-strip-bottom 在状态栏中严格水平居中');
  assert(/body\.tool-dock-dragging\s+#tool-strip-bottom/.test(css),'拖拽态提示规则存在');
  assert(/#tool-strip-bottom\s+\.tool-btn\.active::before/.test(css),'底部停靠图标使用水平底部激活指示条');
  for(const family of ['theme-antigravity','style-jelly','style-construct','style-pixel','style-pop','style-atom','style-cyber']){
   assert(css.includes(`#tool-strip-bottom .tool-btn.active`)&&new RegExp(`body\\.${family}[^\\n]*#tool-strip-bottom`).test(css),`${family} 兼容 #tool-strip-bottom`);
  }
  // 空间切换菜单展开时，即使鼠标往下移入菜单（离开顶栏 y 区域），顶部自动收起也必须锁定不收缩
  const swMenu=q('#space-switcher-menu')||(()=>{const m=d.createElement('div');m.id='space-switcher-menu';q('#toolbar').appendChild(m);return m;})();
  swMenu.hidden=true;
  w.ToolStrip.autoHide.setTop(true);
  fire('#chrome-hot-top','mouseenter',{clientX:40,clientY:2});
  assert(d.body.classList.contains('chrome-peek-top'),'呼出顶栏');
  swMenu.hidden=false;
  d.dispatchEvent(new w.MouseEvent('mousemove',{bubbles:true,clientX:80,clientY:150}));
  await new Promise(r=>setTimeout(r,260));
  assert(d.body.classList.contains('chrome-peek-top'),'空间切换下拉菜单打开时鼠标下移不自动收起顶栏');
  swMenu.hidden=true;
  w.ToolStrip.autoHide.checkTop();
  await new Promise(r=>setTimeout(r,260));
  assert(!d.body.classList.contains('chrome-peek-top'),'菜单关闭后顶栏正常自动收起');
  w.ToolStrip.autoHide.setTop(false);
 });
 console.log('功能栏排序与快捷键 '+passed+' 通过 / 0 失败');
})().catch(error=>{console.error(error);process.exitCode=1;});
