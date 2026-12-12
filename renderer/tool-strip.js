// 只移动现有按钮节点，保留面板事件与焦点；排序与项目内容无关，按本机偏好保存。
window.ToolStrip = (() => {
  const key='myide-tool-strip-order', bottomKey='myide-tool-strip-bottom-order', gapId='@gap';
  // 隐藏是「本机偏好」而非项目属性：同一台机器上换了项目，习惯的工具集不该变。
  const hiddenKey='myide-tool-strip-hidden';
  // 右侧工具条的按钮表：name → 动作 id（与左侧 actions 同构，只是集合小）。
  // ⚠ 这几个声明必须在 init() 之前：init 内部会调用 applyRightHidden / rightMenu，
  //   而 const/let 存在暂时性死区，写在文件末尾会直接抛 ReferenceError。
  const rightActions={ai:'tool-ai'};
  const panelActions = {
    'tool-sidebar': 'toggle-sidebar',
    'btn-editor-collapse': 'button:btn-editor-collapse',
    'tool-sidebar-r': 'toggle-sidebar-right',
  };
  const rightLabels={ai:'AI 助手'};
  const rightHiddenKey='myide-tool-strip-right-hidden';
  let rightHidden=new Set();
  try{const saved=JSON.parse(localStorage.getItem(rightHiddenKey)||'[]');rightHidden=new Set(Array.isArray(saved)?saved.filter(n=>n in rightActions):[]);}catch{}
  function applyRightHidden(){
    const rightStrip=document.getElementById('tool-strip-right');
    for(const name of Object.keys(rightActions)){
      const button=document.getElementById('tool-'+name);
      if(button)button.classList.toggle('tool-hidden',rightHidden.has(name));
    }
    if(rightStrip){
      rightStrip.classList.toggle('has-hidden',rightHidden.size>0);
      rightStrip.title=rightHidden.size?'右键恢复隐藏的按钮':'右侧工具窗口';
    }
  }
  // actions / labels 必须包含工具条上的每一个带 id 的按钮：
  // 这个循环是「绑定点击 → Shortcuts.execute」的唯一入口，漏一个就意味着
  // 那个按钮点了完全没反应（剪贴板历史就是这样漏掉的 —— 我加按钮时只改了
  // index.html 和 app.js 的 ALL_TOOLS，忘了这里，真实点击走不通）。
  const actions={sessions:'tool-sessions',project:'tool-project',outline:'tool-outline',git:'commit-tool-window',browser:'tool-browser',study:'tool-study',bookshelf:'tool-bookshelf',remote:'tool-remote',clipboard:'tool-clipboard',db:'tool-db',launch:'tool-launch','quick-launch':'tool-quick-launch',log:'git-log'};
  const browserActions = [...Object.values(actions), ...Object.values(panelActions), ...Object.values(rightActions), 'ai-toggle'];
  // 右侧工具条（AI 助手等右侧停靠工具）的按钮与动作。左右两条是同一套交互：
  // 右键设快捷键、拖拽排序、隐藏。之前只给左侧做了这些，右侧只有两个裸按钮，
  // 右键毫无反应 —— 用户截图里问的就是这个。
  const labels={sessions:'会话',project:'项目',outline:'大纲',git:'提交',browser:'内置浏览器',study:'学习工作台',bookshelf:'书架',remote:'远程服务器',clipboard:'剪贴板历史',db:'数据库',launch:'服务进程','quick-launch':'快速启动',log:'Git 日志'};
  let strip, bottomStrip, defaults, nodes, dragging=null, suppressed=0, closeMenu=()=>{};
  const isDockableId=id=>nodes.has(id)&&id!==gapId&&id!=='tool-sidebar'&&id!=='btn-strip-autohide';
  const order=()=>[...strip.children].map(node=>node===nodes.get(gapId)?gapId:node.id).filter(id=>nodes.has(id));
  const bottomOrder=()=>bottomStrip?[...bottomStrip.children].map(node=>node.id).filter(isDockableId):[];
  function normalize(savedLeft, savedBottom) {
    const bottomIds=bottomStrip&&Array.isArray(savedBottom)
      ? savedBottom.filter((id,i)=>isDockableId(id)&&savedBottom.indexOf(id)===i)
      : [];
    const bottomSet=new Set(bottomIds);
    const leftIds=Array.isArray(savedLeft)
      ? savedLeft.filter((id,i)=>nodes.has(id)&&!bottomSet.has(id)&&savedLeft.indexOf(id)===i)
      : [];
    for (let i=0;i<defaults.length;i++) if(!leftIds.includes(defaults[i])&&!bottomSet.has(defaults[i])) {
      const next=defaults.slice(i+1).find(id=>leftIds.includes(id));
      leftIds.splice(next?leftIds.indexOf(next):leftIds.length,0,defaults[i]);
    }
    return {leftIds, bottomIds};
  }
  function apply(leftIds, bottomIds=[]) {
    const focused=document.activeElement;
    const pin=document.getElementById('btn-strip-autohide');
    for(const id of leftIds)strip.append(nodes.get(id));
    if(pin&&pin.parentElement===strip)strip.append(pin);
    if(bottomStrip){
      for(const id of bottomIds)bottomStrip.append(nodes.get(id));
      bottomStrip.classList.toggle('has-items',bottomIds.length>0);
    }
    if(focused&&(strip.contains(focused)||bottomStrip?.contains(focused)))focused.focus({preventScroll:true});
  }
  function saveLayout(leftIds, bottomIds) {
    const prevLeft=localStorage.getItem(key);
    const prevBottom=localStorage.getItem(bottomKey);
    const leftBytes=JSON.stringify(leftIds);
    const bottomBytes=JSON.stringify(bottomIds);
    try {
      localStorage.setItem(key,leftBytes);
      if(localStorage.getItem(key)!==leftBytes)throw Error('未确认读回');
      localStorage.setItem(bottomKey,bottomBytes);
      if(localStorage.getItem(bottomKey)!==bottomBytes)throw Error('未确认读回');
      apply(leftIds,bottomIds);
      return true;
    } catch(error) {
      try {
        if(prevLeft===null)localStorage.removeItem(key);else localStorage.setItem(key,prevLeft);
        if(prevBottom===null)localStorage.removeItem(bottomKey);else localStorage.setItem(bottomKey,prevBottom);
      } catch {}
      MI.toast('功能栏排序未保存，原顺序保留：'+error.message,'err');
      return false;
    }
  }
  function clearDropIndicators() {
    strip?.querySelectorAll('.tool-drop-before,.tool-drop-after').forEach(node=>node.classList.remove('tool-drop-before','tool-drop-after'));
    bottomStrip?.classList.remove('is-drag-over');
    bottomStrip?.querySelectorAll('.tool-drop-before,.tool-drop-after').forEach(node=>node.classList.remove('tool-drop-before','tool-drop-after'));
  }
  function clearDrag() {
    if(dragging)suppressed=Date.now()+250;
    dragging=null;
    document.body.classList.remove('tool-dock-dragging');
    strip?.classList.remove('is-dragging');
    bottomStrip?.classList.remove('is-dragging');
    clearDropIndicators();
    strip?.querySelectorAll('.tool-dragging').forEach(node=>node.classList.remove('tool-dragging'));
    bottomStrip?.querySelectorAll('.tool-dragging').forEach(node=>node.classList.remove('tool-dragging'));
  }
  function move(target,after) {
    const targetId=typeof target==='string'?target:target?.id;
    if(!dragging||!isDockableId(dragging)||!targetId||dragging===targetId)return;
    const leftIds=order().filter(id=>id!==dragging);
    const bottomIds=bottomOrder().filter(id=>id!==dragging);
    const at=leftIds.indexOf(targetId);if(at<0)return;
    leftIds.splice(at+(after?1:0),0,dragging);
    saveLayout(leftIds,bottomIds);
  }
  function moveToBottom(target,after) {
    if(!bottomStrip)return;
    const targetId=typeof target==='string'?target:target?.id;
    if(!dragging||!isDockableId(dragging)||(targetId&&dragging===targetId))return;
    const leftIds=order().filter(id=>id!==dragging);
    const bottomIds=bottomOrder().filter(id=>id!==dragging);
    if(targetId){
      const at=bottomIds.indexOf(targetId);
      if(at>=0)bottomIds.splice(at+(after?1:0),0,dragging);
      else bottomIds.push(dragging);
    }else{
      bottomIds.push(dragging);
    }
    saveLayout(leftIds,bottomIds);
  }
  function dockTool(buttonId,toBottom) {
    if(!isDockableId(buttonId))return;
    if(toBottom){
      if(!bottomStrip)return;
      const leftIds=order().filter(id=>id!==buttonId);
      const bottomIds=[...bottomOrder().filter(id=>id!==buttonId),buttonId];
      saveLayout(leftIds,bottomIds);
      return;
    }
    const bottomIds=bottomOrder().filter(id=>id!==buttonId);
    const leftIds=order().filter(id=>id!==buttonId);
    const defIdx=defaults.indexOf(buttonId);
    const anchor=defIdx>=0?defaults.slice(defIdx+1).find(id=>leftIds.includes(id)):null;
    const at=anchor?leftIds.indexOf(anchor):leftIds.length;
    leftIds.splice(at>=0?at:leftIds.length,0,buttonId);
    saveLayout(leftIds,bottomIds);
  }
  // 解析底部状态栏横向落点：命中按钮左/右半侧插前/后；落空白处靠左插最前、靠右插最后、空栏直接追加
  function resolveBottomDrop(clientX) {
    if(!bottomStrip)return null;
    const visibleBtns=bottomOrder().map(id=>nodes.get(id)).filter(el=>el&&!el.classList.contains('tool-hidden'));
    if(!visibleBtns.length)return {targetId:null,after:false,indicatorEl:null,indicatorClass:null};
    for(const el of visibleBtns){
      const r=el.getBoundingClientRect(),w=r.width||el.offsetWidth;
      if(w>0&&clientX>=r.left&&clientX<=r.right){
        const after=clientX>=r.left+w/2;
        return {targetId:el.id,after,indicatorEl:el,indicatorClass:after?'tool-drop-after':'tool-drop-before'};
      }
    }
    const first=visibleBtns[0],last=visibleBtns[visibleBtns.length-1];
    const firstRect=first.getBoundingClientRect(),lastRect=last.getBoundingClientRect();
    const firstW=firstRect.width||first.offsetWidth,lastW=lastRect.width||last.offsetWidth;
    if(firstW>0&&clientX<firstRect.left){
      return {targetId:first.id,after:false,indicatorEl:first,indicatorClass:'tool-drop-before'};
    }
    if(lastW>0&&clientX>lastRect.right){
      return {targetId:last.id,after:true,indicatorEl:last,indicatorClass:'tool-drop-after'};
    }
    if(firstW>0||lastW>0){
      let best=null;
      for(const el of visibleBtns){
        const r=el.getBoundingClientRect(),w=r.width||el.offsetWidth,mid=r.left+w/2;
        const dist=Math.abs(clientX-mid);
        if(!best||dist<best.dist)best={dist,targetId:el.id,after:clientX>=mid,indicatorEl:el};
      }
      if(best)return {targetId:best.targetId,after:best.after,indicatorEl:best.indicatorEl,indicatorClass:best.after?'tool-drop-after':'tool-drop-before'};
    }
    const stripRect=bottomStrip.getBoundingClientRect(),stripW=stripRect.width||bottomStrip.offsetWidth;
    const isLeftHalf=stripW>0?clientX<stripRect.left+stripW/2:(typeof clientX==='number'&&clientX<0);
    return isLeftHalf
      ?{targetId:first.id,after:false,indicatorEl:first,indicatorClass:'tool-drop-before'}
      :{targetId:last.id,after:true,indicatorEl:last,indicatorClass:'tool-drop-after'};
  }
  // 统一解析工具条空白间隔区、顶部折叠按钮与底部图钉区域的落点，支持把任意图标直接拖到底部或拖回顶部
  function resolveStripDrop(clientY) {
    const ordered=order();
    const gapIdx=ordered.indexOf(gapId);
    const isVisibleBtn=id=>{
      if(id===gapId)return false;
      const el=nodes.get(id);
      return !!el&&!el.classList.contains('tool-hidden');
    };
    const topIds=(gapIdx>=0?ordered.slice(0,gapIdx):ordered).filter(isVisibleBtn);
    const bottomIds=(gapIdx>=0?ordered.slice(gapIdx+1):[]).filter(isVisibleBtn);
    const hitBtn=list=>{
      for(const id of list){
        const el=nodes.get(id),r=el.getBoundingClientRect();
        if(r.height>0&&clientY>=r.top&&clientY<=r.bottom){
          const after=clientY>=r.top+r.height/2;
          return {targetId:id,after,indicatorEl:el,indicatorClass:after?'tool-drop-after':'tool-drop-before'};
        }
      }
      return null;
    };
    const direct=hitBtn(topIds)||hitBtn(bottomIds);
    if(direct)return direct;

    const topFirst=topIds.length?nodes.get(topIds[0]):null;
    const topLast=topIds.length?nodes.get(topIds[topIds.length-1]):null;
    const bottomFirst=bottomIds.length?nodes.get(bottomIds[0]):null;
    const bottomLast=bottomIds.length?nodes.get(bottomIds[bottomIds.length-1]):null;
    const sidebarBtn=document.getElementById('tool-sidebar');
    const pinBtn=document.getElementById('btn-strip-autohide');
    const stripRect=strip.getBoundingClientRect();

    const topStartY=topFirst?topFirst.getBoundingClientRect().top:(sidebarBtn?sidebarBtn.getBoundingClientRect().bottom:stripRect.top);
    const topEndY=topLast?topLast.getBoundingClientRect().bottom:topStartY;
    const bottomStartY=bottomFirst?bottomFirst.getBoundingClientRect().top:(pinBtn?pinBtn.getBoundingClientRect().top:stripRect.bottom);
    const bottomEndY=bottomLast?bottomLast.getBoundingClientRect().bottom:bottomStartY;

    if(clientY<topStartY){
      if(topFirst)return {targetId:topFirst.id,after:false,indicatorEl:topFirst,indicatorClass:'tool-drop-before'};
      return {targetId:gapId,after:false,indicatorEl:sidebarBtn,indicatorClass:'tool-drop-after'};
    }
    if(clientY>=bottomEndY){
      if(bottomLast)return {targetId:bottomLast.id,after:true,indicatorEl:bottomLast,indicatorClass:'tool-drop-after'};
      return {targetId:gapId,after:true,indicatorEl:pinBtn||nodes.get(gapId),indicatorClass:'tool-drop-before'};
    }
    if(clientY>topEndY&&clientY<bottomStartY){
      const gapSpan=bottomStartY-topEndY;
      const splitY=topEndY+Math.min(24,gapSpan*0.35);
      if(clientY<splitY){
        if(topLast)return {targetId:topLast.id,after:true,indicatorEl:topLast,indicatorClass:'tool-drop-after'};
        return {targetId:gapId,after:false,indicatorEl:sidebarBtn,indicatorClass:'tool-drop-after'};
      }
      if(bottomFirst)return {targetId:bottomFirst.id,after:false,indicatorEl:bottomFirst,indicatorClass:'tool-drop-before'};
      return {targetId:gapId,after:true,indicatorEl:pinBtn||nodes.get(gapId),indicatorClass:'tool-drop-before'};
    }
    const allVisible=[...topIds,...bottomIds];
    let best=null;
    for(const id of allVisible){
      const el=nodes.get(id),r=el.getBoundingClientRect(),mid=r.top+r.height/2;
      const dist=Math.abs(clientY-mid);
      if(!best||dist<best.dist)best={dist,targetId:id,after:clientY>=mid,indicatorEl:el};
    }
    if(best)return {targetId:best.targetId,after:best.after,indicatorEl:best.indicatorEl,indicatorClass:best.after?'tool-drop-after':'tool-drop-before'};
    return {targetId:gapId,after:true,indicatorEl:pinBtn||nodes.get(gapId),indicatorClass:'tool-drop-before'};
  }
  function menu(button,name,x,y,fixedAction) {
    closeMenu();const menu=document.getElementById('ctx-menu');
    const actionId=fixedAction || (name==='sidebar'?'toggle-sidebar':actions[name]);
    const binding=Shortcuts.bindings().find(item=>item.id===actionId);if(!binding)return;
    const events=new AbortController();let observer;
    const owner = button.id || actionId;
    closeMenu=(focus=false)=>{events.abort();observer?.disconnect();if(menu.dataset.toolOwner===owner){menu.classList.add('hidden');menu.classList.remove('tool-strip-menu');delete menu.dataset.toolOwner;}if(focus&&button.isConnected)button.focus({preventScroll:true});};
    const label = fixedAction ? binding.desc : (labels[name] || '收起 / 展开侧栏');
    menu.className='tool-strip-menu';menu.replaceChildren();menu.dataset.toolOwner=owner;menu.setAttribute('role','menu');menu.setAttribute('aria-label',fixedAction ? label : (labels[name] || '侧栏') + '设置');
    const heading=document.createElement('div');heading.className='tool-menu-heading';heading.textContent=label;
    const item=document.createElement('button');item.className='ctx-item';item.type='button';item.setAttribute('role','menuitem');item.dataset.toolShortcut=actionId;
    const title=document.createElement('span');title.textContent=(fixedAction || name==='sidebar')?'设置快捷键…':'⌨ 设置跳转快捷键…';
    const keys=document.createElement('kbd');keys.textContent=binding.effectiveCombos.join(' / ')||'未设置';item.append(title,keys);menu.append(heading,item);
    item.onclick=event=>{event.stopPropagation();if(!item.isConnected||!menu.contains(item)||menu.dataset.toolOwner!==owner||menu.classList.contains('hidden'))return;closeMenu();Settings.editShortcut(actionId,button);};
    // 「隐藏这个工具」：侧栏开关（tool-sidebar）不提供 —— 它是收起侧栏的唯一入口，
    // 藏了就没有替代路径了。其余工具都可隐藏，且隐藏后快捷键仍然有效。
    if(!fixedAction && name!=='sidebar' && isDockableId(button.id)){
      const inBottom=!!(bottomStrip&&bottomStrip.contains(button));
      const dockBtn=document.createElement('button');dockBtn.className='ctx-item';dockBtn.type='button';dockBtn.setAttribute('role','menuitem');
      dockBtn.textContent=inBottom?'⬅ 移回左侧工具条':'⬇ 移至底部状态栏';
      dockBtn.onclick=event=>{event.stopPropagation();closeMenu();dockTool(button.id,!inBottom);};
      menu.append(dockBtn);
    }
    if(!fixedAction && name!=='sidebar'){
      const hide=document.createElement('button');hide.className='ctx-item';hide.type='button';hide.setAttribute('role','menuitem');
      hide.textContent='👁 隐藏「'+(labels[name]||name)+'」';
      hide.onclick=event=>{event.stopPropagation();closeMenu();hideTool(name);};
      menu.append(hide);
    }
    const mw=menu.offsetWidth,mh=menu.offsetHeight;
    menu.style.left=Math.max(8,Math.min(x,innerWidth-mw-8))+'px';
    menu.style.top=(y+mh+8>innerHeight?Math.max(8,y-mh):Math.max(8,Math.min(y,innerHeight-mh-8)))+'px';
    item.focus({preventScroll:true});
    document.addEventListener('pointerdown',event=>{if(!menu.contains(event.target))closeMenu();},{capture:true,signal:events.signal});
    document.addEventListener('keydown',event=>{if(['Escape','Tab'].includes(event.key)){event.preventDefault();event.stopImmediatePropagation();closeMenu(true);}else if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();event.stopImmediatePropagation();const items=[...menu.querySelectorAll('[role="menuitem"]')];if(!items.length)return;const idx=items.indexOf(document.activeElement);if(event.key==='Home')items[0].focus();else if(event.key==='End')items[items.length-1].focus();else if(event.key==='ArrowDown')items[(idx+1)%items.length].focus();else items[(idx<=0?items.length:idx)-1].focus();}},{capture:true,signal:events.signal});
    window.addEventListener('blur',()=>closeMenu(),{signal:events.signal});window.addEventListener('resize',()=>closeMenu(),{signal:events.signal});
    observer=new MutationObserver(()=>{if(menu.classList.contains('hidden')||menu.dataset.toolOwner!==owner||!menu.contains(item)){events.abort();observer.disconnect();}});observer.observe(menu,{attributes:true,childList:true});
  }
  // ---------- 隐藏不用的工具按钮 ----------
  // 隐藏只影响「图标是否画出来」，不改 App.ALL_TOOLS —— 快捷键、命令面板、
  // 侧栏面板的显隐都还认这个工具，所以藏起来的工具依然能用热键唤出来。
  // 这是刻意的：隐藏是「眼不见心不烦」，不是「禁用功能」。
  let hidden=new Set();
  function readHidden() {
    try {
      const saved=JSON.parse(localStorage.getItem(hiddenKey)||'[]');
      // 侧栏开关（tool-sidebar）不允许隐藏：它是唯一能把侧栏收起来的入口。
      hidden=new Set(Array.isArray(saved)?saved.filter(name=>name!=='sidebar'&&name in actions):[]);
    } catch { hidden=new Set(); }
  }
  function writeHidden() {
    const bytes=JSON.stringify([...hidden]);
    try { localStorage.setItem(hiddenKey,bytes); if(localStorage.getItem(hiddenKey)!==bytes)throw Error('未确认读回'); }
    catch(error){ MI.toast('工具条隐藏项未保存：'+error.message,'err'); }
  }
  const hasVisibleToolBtn = () =>
    [...strip.children, ...(bottomStrip ? bottomStrip.children : [])]
      .some(node => node.id !== 'tool-sidebar' && node.id !== 'tool-strip-restore' && node.classList.contains('tool-btn') && !node.classList.contains('tool-hidden'));
  function applyHidden() {
    for (const name of Object.keys(actions)) {
      const button=document.getElementById('tool-'+name);
      if (button) button.classList.toggle('tool-hidden',hidden.has(name));
    }
    // 全藏光时给个能救回来的入口：否则用户把图标全隐了就没法撤回。
    const anyVisible=hasVisibleToolBtn();
    strip.classList.toggle('all-hidden',!anyVisible);
    syncRestoreButton();
  }
  // 兜底按钮：平时不占位，全部隐藏后才出现在工具条顶端。
  function syncRestoreButton() {
    let button=document.getElementById('tool-strip-restore');
    const anyVisible=hasVisibleToolBtn();
    if (!anyVisible) {
      if (!button) {
        button=document.createElement('button');
        button.id='tool-strip-restore'; button.className='tool-btn';
        button.title='显示全部工具'; button.setAttribute('aria-label','显示全部工具');
        button.innerHTML='<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 8s2.2-3.6 5.5-3.6S13.5 8 13.5 8s-2.2 3.6-5.5 3.6S2.5 8 2.5 8z"/><circle cx="8" cy="8" r="1.4"/></svg>';
        button.onclick=event=>{event.stopPropagation();showAll();};
        strip.prepend(button);
      }
    } else button?.remove();
  }
  function hideTool(name) {
    if (name==='sidebar'||!(name in actions))return;
    // 不能把最后一个可见工具也藏掉 —— 留着它是为了让用户随时能找回其余图标。
    const visible=Object.keys(actions).filter(key=>!hidden.has(key));
    if (visible.length<=1){MI.toast('至少保留一个工具图标；全部隐藏可用工具条顶端的眼睛按钮恢复','err');return;}
    hidden.add(name); writeHidden(); applyHidden();
  }
  function showTool_(name) {
    if (!hidden.delete(name))return false;
    writeHidden(); applyHidden(); return true;
  }
  function showAll() {
    if (!hidden.size)return;
    hidden.clear(); writeHidden(); applyHidden();
  }
  // 工具条空白处 / 隐藏列表的右键菜单：恢复入口。
  function emptyMenu(x,y) {
    closeMenu();
    const menu=document.getElementById('ctx-menu');
    const events=new AbortController();let items=[];
    const close=()=>{events.abort();menu.classList.add('hidden');menu.classList.remove('tool-strip-menu');delete menu.dataset.toolOwner;};
    closeMenu=close;
    menu.className='tool-strip-menu';menu.replaceChildren();menu.dataset.toolOwner='tool-strip';menu.setAttribute('role','menu');
    const heading=document.createElement('div');heading.className='tool-menu-heading';
    heading.textContent=hidden.size?'隐藏的工具（'+hidden.size+'）':'工具条';
    menu.append(heading);
    for (const name of Object.keys(actions)) {
      if (!hidden.has(name))continue;
      const item=document.createElement('button');item.className='ctx-item';item.type='button';item.setAttribute('role','menuitem');
      item.textContent='👁 显示「'+(labels[name]||name)+'」';
      item.onclick=event=>{event.stopPropagation();showTool_(name);close();};
      menu.append(item);items.push(item);
    }
    for (const name of rightHidden) {
      const item=document.createElement('button');item.className='ctx-item';item.type='button';item.setAttribute('role','menuitem');
      item.textContent='👁 显示「'+(rightLabels[name]||name)+'」';
      item.onclick=event=>{event.stopPropagation();rightHidden.delete(name);try{localStorage.setItem(rightHiddenKey,JSON.stringify([...rightHidden]));}catch{}applyRightHidden();close();};
      menu.append(item);items.push(item);
    }
    if (hidden.size) {
      const all=document.createElement('button');all.className='ctx-item';all.type='button';all.setAttribute('role','menuitem');
      all.textContent='👁 显示全部工具';
      all.onclick=event=>{event.stopPropagation();showAll();close();};
      menu.append(all);items.push(all);
    } else if (!rightHidden.size) {
      const hint=document.createElement('div');hint.className='tool-menu-heading';hint.textContent='右键任意工具图标可隐藏它';
      menu.append(hint);
    }
    const sep=document.createElement('div');sep.className='ctx-sep';menu.append(sep);
    const leftToggle=document.createElement('button');leftToggle.className='ctx-item';leftToggle.type='button';leftToggle.setAttribute('role','menuitem');
    leftToggle.textContent=autoHide.get().left?'📌 固定左侧工具条':'↔ 自动收起左侧工具条';
    leftToggle.onclick=event=>{event.stopPropagation();close();autoHide.toggleLeft();};
    const topToggle=document.createElement('button');topToggle.className='ctx-item';topToggle.type='button';topToggle.setAttribute('role','menuitem');
    topToggle.textContent=autoHide.get().top?'📌 固定顶部栏':'↕ 自动收起顶部栏';
    topToggle.onclick=event=>{event.stopPropagation();close();autoHide.toggleTop();};
    menu.append(leftToggle,topToggle);items.push(leftToggle,topToggle);
    const mw=menu.offsetWidth,mh=menu.offsetHeight;
    menu.style.left=Math.max(8,Math.min(x,innerWidth-mw-8))+'px';
    menu.style.top=(y+mh+8>innerHeight?Math.max(8,y-mh):Math.max(8,Math.min(y,innerHeight-mh-8)))+'px';
    items[0]?.focus({preventScroll:true});
    document.addEventListener('pointerdown',event=>{if(!menu.contains(event.target))close();},{capture:true,signal:events.signal});
    document.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();close();}},{capture:true,signal:events.signal});
    window.addEventListener('blur',()=>close(),{signal:events.signal});
  }
  let browserKeySync = null;
  async function syncBrowserToolKeys(entries) {
    const browser = window.myIDE?.browser;
    if (!browser?.setToolKeys) return;
    const key = JSON.stringify(entries);
    if (browserKeySync?.key === key) return;
    const request = { key };
    browserKeySync = request;
    try {
      const result = await browser.setToolKeys(entries);
      if (!result?.ok) {
        // 兼容未重启主进程的旧白名单：剔除新增动作再同步一次，避免连带丢掉全部浏览器快捷键
        const fallback = entries.filter(item => item.id !== 'tool-ai' && item.id !== 'ai-toggle');
        const retry = fallback.length !== entries.length ? await browser.setToolKeys(fallback) : null;
        if (!retry?.ok) throw Error('原生进程未接受快捷键');
      }
    } catch (error) {
      if (browserKeySync !== request) return;
      browserKeySync = null;
      console.warn('[tool-strip] 浏览器内的工具和面板快捷键同步失败', error);
    }
  }

  function syncPanelTitles() {
    for (const [buttonId, id] of Object.entries(panelActions)) {
      const button = document.getElementById(buttonId);
      if (!button) continue;
      const shortcuts = Shortcuts.effectiveKeys(id).join(' / ');
      const label = button.getAttribute('aria-label') || button.textContent.trim();
      button.title = shortcuts ? label + '（' + shortcuts + '）' : label;
    }
  }

  function syncKeys() {
    const bindings=new Map(Shortcuts.bindings().map(binding=>[binding.id,binding]));
    const syncButtons = (map, labelMap, prefix) => {
      for (const [name, id] of Object.entries(map)) {
        const button = document.getElementById(prefix + name), binding = bindings.get(id);
        if (!button || !binding) continue;
        button.title = labelMap[name] + '（' + (binding.effectiveCombos.join(' / ') || '未设置快捷键') + '）';
        button.setAttribute('aria-label', labelMap[name]);
        button.setAttribute('aria-keyshortcuts', binding.effectiveCombos.map(combo => combo.split('+').map(key => ({ ctrl: 'Control', alt: 'Alt', shift: 'Shift' })[key] || key).join('+')).join(' '));
      }
    };
    syncButtons(actions, labels, 'tool-');
    syncButtons(rightActions, rightLabels, 'tool-');
    syncPanelTitles();
    void syncBrowserToolKeys(browserActions.map(id => ({
      id, combos: Shortcuts.effectiveKeys(id).filter(combo => /^(?:ctrl\+|alt\+)|^f(?:[1-9]|1[0-2])$/.test(combo)),
    })));
  }
  const fixedAliases = {
    'btn-open': 'open-folder', 'btn-open2': 'open-folder',
    'btn-settings': 'settings',
    'navigation-back': 'navigation-back', 'navigation-forward': 'navigation-forward',
    'ai-close': 'ai-toggle', 'gl-close': 'hide-log',
  };
  const fixedLabels = { 'btn-editor-collapse': '收起 / 展开编辑区' };
  const editorButtons = {
    'md-mode-live': 'Markdown 实时预览', 'md-mode-split': 'Markdown 源码对照',
    'md-mode-source': 'Markdown 源码', 'md-mode-preview': 'Markdown 只读预览',
    'md-mode-menu': 'Markdown 显示模式', 'md-export': '导出 HTML 到文件所在目录',
    'drawio-mode': '切换 draw.io 画布 / 源码', 'read-text': '阅读文本',
    'preview-source': '查看源码', 'source-preview': '切回预览', 'refresh-preview': '刷新文件预览',
    'internal-browser': '在内置浏览器中打开文件', 'external-browser': '在默认浏览器中打开文件',
  };
  const generatedPanelButtons = [
    ['session-project', '切换项目', '#panel-sessions button[data-project-picker]'],
    ['session-options', '会话列表选项', '#panel-sessions button[data-hist-options]'],
    ['session-refresh', '刷新会话目录', '#panel-sessions button[data-hist-refresh]'],
    ['session-close', '收起会话', '#panel-sessions button[data-hist-close]'],
    ['outline-sync', '大纲同步折叠', '#outline-sync'],
  ];
  function buttonUsable(button) {
    if (!button || button.matches(':disabled,[aria-disabled=true]') || button.closest('[hidden],.hidden,[inert]')) return false;
    if (button.checkVisibility && !button.checkVisibility({ visibilityProperty: true })) return false;
    const modal = window.Modal?.stack.at(-1) || document.querySelector('dialog[open]');
    return !modal || modal.contains(button);
  }

  function initFixedShortcuts() {
    const known = new Set(Shortcuts.bindings().map(binding => binding.id));
    const commands = [];
    const add = (key, desc, locate, palette = false) => {
      const id = 'button:' + key;
      const panelToggle = id === panelActions['btn-editor-collapse'];
      commands.push({ id, desc, keys: panelToggle ? ['ctrl+alt+`'] : [], palette, panelToggle, category: '固定按钮',
        bindingGuard: combo => /^(?:ctrl\+|alt\+|f(?:[1-9]|1[0-2])$)/.test(combo),
        isEnabled: () => buttonUsable(locate()) || '按钮当前不可用',
        run: () => { const button = locate(); if (buttonUsable(button)) button.click(); },
      });
    };
    const fixed = document.querySelectorAll('#toolbar button, #main button, #statusbar button');
    const keys = ['treeView', 'hideMode', 'clipFilter', 'goalAction'];
    for (const button of fixed) {
      if (button.closest('#tool-strip,#tool-strip-bottom,#tool-strip-right,dialog')) continue;
      let key = button.id;
      let locate = () => document.getElementById(key);
      if (!key) {
        const dataKey = keys.find(name => button.dataset[name]);
        if (!dataKey) continue;
        key = dataKey + '-' + button.dataset[dataKey];
        locate = () => document.querySelector('button[data-fixed-shortcut="' + key + '"]');
      }
      const title = (fixedLabels[key] || button.getAttribute('aria-label') || button.title || button.textContent).trim();
      if (!title) continue;
      button.dataset.fixedShortcut = key;
      const alias = fixedAliases[key];
      if (!known.has(alias)) add(key, title, locate, key === 'btn-editor-collapse');
    }
    for (const [key, label] of Object.entries(editorButtons)) {
      add(key, label, () => [...document.querySelectorAll('button[data-editor-shortcut="' + key + '"]')].find(buttonUsable));
    }
    for (const [key, label, selector] of generatedPanelButtons) add(key, label, () => document.querySelector(selector));
    Shortcuts.syncActions('button:', commands);
    const bindingFor = button => {
      if (button.closest('#tool-strip,#tool-strip-bottom,#tool-strip-right')) return null;
      const key = button.dataset.fixedShortcut || button.dataset.editorShortcut ||
        generatedPanelButtons.find(([, , selector]) => button.matches(selector))?.[0];
      const alias = button.dataset.shortcutAction || fixedAliases[key];
      return known.has(alias) ? alias : key ? 'button:' + key : null;
    };
    const handle = (event, keyboard = false) => {
      const button = event.target.closest?.('button');
      if (!button || event.defaultPrevented) return;
      const binding = bindingFor(button);
      if (!binding) return;
      event.preventDefault();
      event.stopPropagation();
      const bounds = button.getBoundingClientRect();
      menu(button, null, keyboard ? bounds.left : event.clientX, keyboard ? bounds.bottom : event.clientY, binding);
    };
    document.addEventListener('contextmenu', handle);
    document.addEventListener('keydown', event => {
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) handle(event, true);
    });
  }

  // ---------- 顶部栏（#toolbar）+ 左侧工具条（#tool-strip）边缘悬停自动收起 ----------
  const AUTO_TOP_KEY = 'myide-chrome-autohide-top';
  const AUTO_LEFT_KEY = 'myide-chrome-autohide-left';
  const HIDE_DELAY = 180;
  let autoTop = false, autoLeft = false;
  let topTimer = null, leftTimer = null, autoHideBound = false, lastInputWasKey = false, topPointerDown = false;
  const lastPtr = { x: -1, y: -1, inside: false };

  function readAutoHide() {
    try { autoTop = localStorage.getItem(AUTO_TOP_KEY) === '1'; } catch { autoTop = false; }
    try { autoLeft = localStorage.getItem(AUTO_LEFT_KEY) === '1'; } catch { autoLeft = false; }
  }
  function syncAutoHideUI() {
    document.body.classList.toggle('chrome-autohide-top', autoTop);
    document.body.classList.toggle('chrome-autohide-left', autoLeft);
    if (!autoTop) document.body.classList.remove('chrome-peek-top');
    if (!autoLeft) document.body.classList.remove('chrome-peek-left');
    const topBtn = document.getElementById('btn-toolbar-autohide');
    if (topBtn) {
      topBtn.classList.toggle('active', autoTop);
      topBtn.setAttribute('aria-pressed', String(autoTop));
      topBtn.title = autoTop ? '已开启自动收起顶部栏（点击固定）' : '自动收起顶部栏（悬停顶缘呼出）';
      topBtn.setAttribute('aria-label', autoTop ? '固定顶部栏' : '自动收起顶部栏');
    }
    const leftBtn = document.getElementById('btn-strip-autohide');
    if (leftBtn) {
      leftBtn.classList.toggle('active', autoLeft);
      leftBtn.setAttribute('aria-pressed', String(autoLeft));
      leftBtn.title = autoLeft ? '已开启自动收起左侧工具条（点击固定）' : '自动收起左侧工具条（悬停左缘呼出）';
      leftBtn.setAttribute('aria-label', autoLeft ? '固定左侧工具条' : '自动收起左侧工具条');
    }
    window.BrowserPanel?.syncOverlay?.();
  }
  function hasKeyboardFocus(container) {
    const ae = document.activeElement;
    if (!container || !ae || ae === document.body || !container.contains(ae)) return false;
    if (ae.matches && ae.matches('input, textarea, select, [contenteditable]')) return true;
    return lastInputWasKey;
  }
  function topKeepY() {
    const tb = document.getElementById('toolbar');
    const b = (tb && tb.getBoundingClientRect().bottom) || 36;
    return Math.max(36, b) + 10;
  }
  function leftKeepX() {
    const r = (strip && strip.getBoundingClientRect().right) || 38;
    return Math.max(38, r) + 12;
  }
  function isPtrInTop() {
    return lastPtr.inside && lastPtr.y >= 0 && lastPtr.y <= topKeepY();
  }
  function isPtrInLeft() {
    return lastPtr.inside && lastPtr.x >= 0 && lastPtr.x <= leftKeepX();
  }
  function isTopLocked() {
    if (topPointerDown) return true;
    const tb = document.getElementById('toolbar');
    if (hasKeyboardFocus(tb)) return true;
    if (tb?.querySelector?.('.win-btns:hover, .tb-btn:hover')) return true;
    const spaceMenu = document.getElementById('space-switcher-menu');
    if (spaceMenu && !spaceMenu.hidden && !spaceMenu.classList.contains('hidden')) return true;
    const themeMenu = document.getElementById('theme-menu');
    if (themeMenu && !themeMenu.hidden && !themeMenu.classList.contains('hidden')) return true;
    const ctx = document.getElementById('ctx-menu');
    if (ctx && !ctx.classList.contains('hidden')) return true;
    if (document.querySelector('.proj-all-menu:not(.hidden):not([hidden]), .proj-menu:not(.hidden):not([hidden])')) return true;
    return false;
  }
  function isLeftLocked() {
    if (dragging) return true;
    if (hasKeyboardFocus(strip)) return true;
    const ctx = document.getElementById('ctx-menu');
    if (ctx && !ctx.classList.contains('hidden') && ctx.dataset.toolOwner) return true;
    return false;
  }
  function showPeekTop() {
    if (topTimer) { clearTimeout(topTimer); topTimer = null; }
    if (!autoTop) { document.body.classList.remove('chrome-peek-top'); return; }
    if (!document.body.classList.contains('chrome-peek-top')) {
      document.body.classList.add('chrome-peek-top');
      window.BrowserPanel?.syncOverlay?.();
    }
  }
  // 不重复重置已在倒计时的隐藏定时器，保证移出后严格在 HIDE_DELAY(180ms) 内稳定收起
  function scheduleHideTop() {
    if (!autoTop || !document.body.classList.contains('chrome-peek-top')) return;
    if (topTimer) return;
    topTimer = setTimeout(() => {
      topTimer = null;
      if (isTopLocked() || isPtrInTop()) return;
      document.body.classList.remove('chrome-peek-top');
      window.BrowserPanel?.syncOverlay?.();
    }, HIDE_DELAY);
  }
  function showPeekLeft() {
    if (leftTimer) { clearTimeout(leftTimer); leftTimer = null; }
    if (!autoLeft) { document.body.classList.remove('chrome-peek-left'); return; }
    if (!document.body.classList.contains('chrome-peek-left')) {
      document.body.classList.add('chrome-peek-left');
      window.BrowserPanel?.syncOverlay?.();
    }
  }
  function scheduleHideLeft() {
    if (!autoLeft || !document.body.classList.contains('chrome-peek-left')) return;
    if (leftTimer) return;
    leftTimer = setTimeout(() => {
      leftTimer = null;
      if (isLeftLocked() || isPtrInLeft()) return;
      document.body.classList.remove('chrome-peek-left');
      window.BrowserPanel?.syncOverlay?.();
    }, HIDE_DELAY);
  }
  function setTopAutoHide(next) {
    autoTop = !!next;
    try { localStorage.setItem(AUTO_TOP_KEY, autoTop ? '1' : '0'); } catch {}
    if (topTimer) { clearTimeout(topTimer); topTimer = null; }
    document.body.classList.remove('chrome-peek-top');
    const topBtn = document.getElementById('btn-toolbar-autohide');
    if (autoTop && topBtn && document.activeElement === topBtn) topBtn.blur();
    syncAutoHideUI();
  }
  function setLeftAutoHide(next) {
    autoLeft = !!next;
    try { localStorage.setItem(AUTO_LEFT_KEY, autoLeft ? '1' : '0'); } catch {}
    if (leftTimer) { clearTimeout(leftTimer); leftTimer = null; }
    document.body.classList.remove('chrome-peek-left');
    const leftBtn = document.getElementById('btn-strip-autohide');
    if (autoLeft && leftBtn && document.activeElement === leftBtn) leftBtn.blur();
    syncAutoHideUI();
  }
  function toolbarContextMenu(x, y) {
    closeMenu();
    const menu = document.getElementById('ctx-menu');
    if (!menu) return;
    const events = new AbortController();
    const close = () => { events.abort(); menu.classList.add('hidden'); menu.classList.remove('tool-strip-menu'); delete menu.dataset.toolOwner; };
    closeMenu = close;
    menu.className = 'tool-strip-menu';
    menu.replaceChildren();
    menu.dataset.toolOwner = 'toolbar';
    menu.setAttribute('role', 'menu');
    const heading = document.createElement('div');
    heading.className = 'tool-menu-heading';
    heading.textContent = '边框自动收起';
    menu.append(heading);
    const addItem = (text, fn) => {
      const b = document.createElement('button');
      b.className = 'ctx-item'; b.type = 'button'; b.setAttribute('role', 'menuitem');
      b.textContent = text;
      b.onclick = (ev) => { ev.stopPropagation(); close(); fn(); };
      menu.append(b);
      return b;
    };
    const first = addItem(autoTop ? '📌 固定顶部栏' : '↕ 自动收起顶部栏', () => setTopAutoHide(!autoTop));
    addItem(autoLeft ? '📌 固定左侧工具条' : '↔ 自动收起左侧工具条', () => setLeftAutoHide(!autoLeft));
    const bothOn = autoTop && autoLeft;
    addItem(bothOn ? '📌 固定顶部与左侧' : '✨ 同时自动收起顶部与左侧', () => {
      const target = !bothOn;
      setTopAutoHide(target);
      setLeftAutoHide(target);
    });
    menu.style.left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8)) + 'px';
    first.focus({ preventScroll: true });
    document.addEventListener('pointerdown', (ev) => { if (!menu.contains(ev.target)) close(); }, { capture: true, signal: events.signal });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); close(); } }, { capture: true, signal: events.signal });
    window.addEventListener('blur', () => close(), { signal: events.signal });
  }
  function initAutoHide() {
    readAutoHide();
    syncAutoHideUI();
    if (autoHideBound) return;
    autoHideBound = true;
    const tb = document.getElementById('toolbar');
    const hotTop = document.getElementById('chrome-hot-top');
    const hotLeft = document.getElementById('chrome-hot-left');
    const topBtn = document.getElementById('btn-toolbar-autohide');
    const leftBtn = document.getElementById('btn-strip-autohide');
    if (topBtn) topBtn.addEventListener('click', (ev) => { ev.stopPropagation(); setTopAutoHide(!autoTop); });
    if (leftBtn) leftBtn.addEventListener('click', (ev) => { ev.stopPropagation(); setLeftAutoHide(!autoLeft); });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Tab' || ev.key === 'F6' || ev.key.startsWith('Arrow')) lastInputWasKey = true;
    }, { capture: true, passive: true });
    document.addEventListener('mousedown', () => { lastInputWasKey = false; }, { capture: true, passive: true });
    document.addEventListener('pointerdown', () => { lastInputWasKey = false; }, { capture: true, passive: true });
    // 用统一鼠标坐标状态机替代 hotspot.mouseleave：
    // 1) 工具条滑出盖住热区时不会误触发热区 mouseleave 导致“鼠标还在上面就收起”；
    // 2) 移出工具条后只启动一次 180ms 倒计时，持续移动鼠标不再反复续命，收起时长恒定；
    // 3) 过滤 Electron drag 区域引发的假 mouseleave（坐标仍在顶栏内部时不收）。
    document.addEventListener('mousemove', (ev) => {
      const x = ev.clientX, y = ev.clientY;
      lastPtr.x = x; lastPtr.y = y; lastPtr.inside = true;
      if (!autoTop && !autoLeft) return;
      if (autoTop && !document.body.classList.contains('browser-fullscreen') && !document.body.classList.contains('editor-fullscreen')) {
        if (y <= 8) showPeekTop();
        else if (document.body.classList.contains('chrome-peek-top')) {
          if (y <= topKeepY()) showPeekTop();
          else scheduleHideTop();
        }
      }
      if (autoLeft && !document.body.classList.contains('browser-fullscreen') && !document.body.classList.contains('editor-fullscreen')) {
        const mainEl = document.getElementById('main');
        const mainTop = mainEl ? mainEl.getBoundingClientRect().top : 0;
        if (x <= 8 && y >= mainTop - 2) showPeekLeft();
        else if (document.body.classList.contains('chrome-peek-left')) {
          if (x <= leftKeepX()) showPeekLeft();
          else scheduleHideLeft();
        }
      }
    }, { passive: true });
    document.documentElement.addEventListener('mouseleave', () => {
      lastPtr.inside = false;
      if (autoTop) scheduleHideTop();
      if (autoLeft) scheduleHideLeft();
    });
    const syncTopPtr = (ev, fallbackY = 0) => {
      const x = Number.isFinite(ev?.clientX) ? ev.clientX : (lastPtr.x >= 0 ? lastPtr.x : 0);
      const y = Number.isFinite(ev?.clientY) ? ev.clientY : fallbackY;
      lastPtr.x = x; lastPtr.y = y; lastPtr.inside = true;
    };
    const clearTopPtrDown = () => { topPointerDown = false; };
    window.addEventListener('pointerup', clearTopPtrDown, { capture: true, passive: true });
    window.addEventListener('pointercancel', clearTopPtrDown, { capture: true, passive: true });
    window.addEventListener('mouseup', clearTopPtrDown, { capture: true, passive: true });
    window.addEventListener('blur', clearTopPtrDown, { passive: true });
    if (hotTop) {
      hotTop.addEventListener('mouseenter', (ev) => { syncTopPtr(ev, 0); showPeekTop(); });
    }
    if (tb) {
      tb.addEventListener('mouseenter', (ev) => { if (autoTop) { syncTopPtr(ev, 0); showPeekTop(); } });
      tb.addEventListener('pointerdown', (ev) => {
        topPointerDown = true;
        syncTopPtr(ev, 0);
        if (autoTop && document.body.classList.contains('chrome-peek-top')) showPeekTop();
      }, { capture: true });
      tb.addEventListener('mousedown', (ev) => {
        topPointerDown = true;
        syncTopPtr(ev, 0);
        if (autoTop && document.body.classList.contains('chrome-peek-top')) showPeekTop();
      }, { capture: true });
      tb.addEventListener('mouseleave', (ev) => {
        if (!autoTop) return;
        if (ev.relatedTarget && tb.contains(ev.relatedTarget)) return;
        const rect = tb.getBoundingClientRect();
        // 含右上角窗口按钮贴边区域（x <= innerWidth, y >= 0），避免拖区或边缘触发假 mouseleave 抢占点击
        const insideDragZone = rect.height > 0 && ev.clientY >= 0 && ev.clientY < rect.bottom - 2 && ev.clientX >= 0 && ev.clientX <= window.innerWidth && (!ev.relatedTarget || tb.contains(ev.relatedTarget));
        if (insideDragZone) return;
        scheduleHideTop();
      });
      tb.addEventListener('focusin', () => { if (autoTop && hasKeyboardFocus(tb)) showPeekTop(); });
      tb.addEventListener('focusout', (ev) => {
        if (!autoTop || (ev.relatedTarget && tb.contains(ev.relatedTarget)) || isPtrInTop()) return;
        scheduleHideTop();
      });
      tb.addEventListener('transitionend', (ev) => {
        if (autoTop && ev.target === tb && ev.propertyName === 'transform') {
          window.BrowserPanel?.syncOverlay?.();
          window.StudyPanel?.syncDockBounds?.();
        }
      });
      tb.addEventListener('contextmenu', (ev) => {
        if (ev.target.closest('button, input, a, #tool-strip-right, #project-bar')) return;
        ev.preventDefault(); ev.stopPropagation();
        toolbarContextMenu(ev.clientX, ev.clientY);
      });
    }
    if (hotLeft) {
      hotLeft.addEventListener('mouseenter', () => showPeekLeft());
      const peekOnDrag = ev => {
        if (!dragging || !autoLeft) return;
        ev.preventDefault();
        showPeekLeft();
      };
      hotLeft.addEventListener('dragenter', peekOnDrag);
      hotLeft.addEventListener('dragover', peekOnDrag);
    }
    if (strip) {
      strip.addEventListener('mouseenter', () => { if (autoLeft) showPeekLeft(); });
      strip.addEventListener('mouseleave', () => { if (autoLeft) scheduleHideLeft(); });
      strip.addEventListener('focusin', () => { if (autoLeft && hasKeyboardFocus(strip)) showPeekLeft(); });
      strip.addEventListener('focusout', () => { if (autoLeft) scheduleHideLeft(); });
      strip.addEventListener('transitionend', (ev) => {
        if (autoLeft && ev.target === strip && ev.propertyName === 'transform') {
          window.BrowserPanel?.syncOverlay?.();
          window.StudyPanel?.syncDockBounds?.();
        }
      });
    }
  }
  const autoHide = {
    get: () => ({ top: autoTop, left: autoLeft }),
    setTop: setTopAutoHide,
    setLeft: setLeftAutoHide,
    toggleTop: () => setTopAutoHide(!autoTop),
    toggleLeft: () => setLeftAutoHide(!autoLeft),
    toggleBoth: () => { const target = !(autoTop && autoLeft); setTopAutoHide(target); setLeftAutoHide(target); },
    checkTop: () => { if (autoTop && !isTopLocked() && !isPtrInTop()) scheduleHideTop(); },
  };

  function init() {
    if(strip)return;strip=document.getElementById('tool-strip');if(!strip)return;
    bottomStrip=document.getElementById('tool-strip-bottom');
    nodes=new Map([...strip.children].filter(node=>node.id!=='tool-sidebar'&&node.id!=='btn-strip-autohide').map(node=>[node.classList.contains('tool-strip-gap')?gapId:node.id,node]));defaults=[...nodes.keys()];
    let savedLeft,savedBottom;
    try{savedLeft=JSON.parse(localStorage.getItem(key)||'null');}catch{}
    try{savedBottom=JSON.parse(localStorage.getItem(bottomKey)||'null');}catch{}
    const normalized=normalize(savedLeft,savedBottom);
    apply(normalized.leftIds,normalized.bottomIds);
    initAutoHide();
    // 隐藏项必须在拖拽/右键绑定之前应用：后面 syncRestoreButton 会往 strip 里
    // prepend 兜底按钮，而 nodes 只收 strip 的原始子节点，顺序不能错。
    readHidden();applyHidden();
    initFixedShortcuts();
    Shortcuts.markToolJumps(browserActions);Shortcuts.onChanged(syncKeys);syncKeys();
    window.myIDE?.browser?.onToolShortcut?.(id=>{if(browserActions.includes(id)&&!Modal.stack.length&&!Shortcuts.isCapturing()&&!document.querySelector('dialog[open]'))Shortcuts.execute(id);});
    for(const [name,id] of Object.entries(actions)) {
      const button=document.getElementById('tool-'+name);if(!button)continue;button.draggable=true;
      button.addEventListener('dragstart',event=>{closeMenu();dragging=button.id;document.body.classList.add('tool-dock-dragging');strip.classList.add('is-dragging');bottomStrip?.classList.add('is-dragging');button.classList.add('tool-dragging');if(autoLeft&&strip.contains(button))showPeekLeft();event.dataTransfer?.setData('application/x-myide-tool',button.id);if(event.dataTransfer)event.dataTransfer.effectAllowed='move';});
      button.addEventListener('dragover',event=>{
        if(!dragging)return;
        event.preventDefault();
        if(event.dataTransfer)event.dataTransfer.dropEffect='move';
        clearDropIndicators();
        if(bottomStrip?.contains(button)){
          bottomStrip.classList.add('is-drag-over');
          if(button.id!==dragging){
            const r=button.getBoundingClientRect(),mid=r.left+(r.width||button.offsetWidth)/2;
            button.classList.add(event.clientX<mid?'tool-drop-before':'tool-drop-after');
          }
          return;
        }
        if(autoLeft)showPeekLeft();
        if(button.id!==dragging){
          const r=button.getBoundingClientRect(),mid=r.top+(r.height||button.offsetHeight)/2;
          button.classList.add(event.clientY<mid?'tool-drop-before':'tool-drop-after');
        }
      });
      button.addEventListener('dragleave',()=>button.classList.remove('tool-drop-before','tool-drop-after'));
      button.addEventListener('drop',event=>{
        if(!dragging)return;
        event.preventDefault();event.stopPropagation();
        if(bottomStrip?.contains(button)){
          const r=button.getBoundingClientRect(),mid=r.left+(r.width||button.offsetWidth)/2;
          moveToBottom(button,event.clientX>=mid);
        }else{
          const r=button.getBoundingClientRect(),mid=r.top+(r.height||button.offsetHeight)/2;
          move(button,event.clientY>=mid);
        }
        clearDrag();
      });
      button.addEventListener('dragend',clearDrag);
      button.addEventListener('contextmenu',event=>{event.preventDefault();event.stopPropagation();clearDrag();menu(button,name,event.clientX,event.clientY);});
      button.addEventListener('keydown',event=>{if(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10'){event.preventDefault();event.stopPropagation();const r=button.getBoundingClientRect();if(bottomStrip?.contains(button))menu(button,name,r.left,r.top-4);else menu(button,name,r.right+4,r.top);}});
    }
    strip.addEventListener('dragover',event=>{
      if(!dragging)return;
      event.preventDefault();
      if(event.dataTransfer)event.dataTransfer.dropEffect='move';
      if(autoLeft)showPeekLeft();
      if(event.target.closest?.('.tool-btn[draggable="true"]'))return;
      clearDropIndicators();
      const plan=resolveStripDrop(event.clientY);
      if(plan?.indicatorEl&&plan.targetId!==dragging)plan.indicatorEl.classList.add(plan.indicatorClass);
    });
    strip.addEventListener('dragleave',event=>{
      if(!dragging)return;
      if(!event.relatedTarget||!strip.contains(event.relatedTarget)){
        strip.querySelectorAll('.tool-drop-before,.tool-drop-after').forEach(node=>node.classList.remove('tool-drop-before','tool-drop-after'));
      }
    });
    strip.addEventListener('drop',event=>{
      if(!dragging)return;
      event.preventDefault();event.stopPropagation();
      if(!event.target.closest?.('.tool-btn[draggable="true"]')){
        const plan=resolveStripDrop(event.clientY);
        if(plan)move(plan.targetId,plan.after);
      }
      clearDrag();
    });
    const statusBar=document.getElementById('statusbar');
    if(statusBar&&bottomStrip){
      statusBar.addEventListener('dragover',event=>{
        if(!dragging)return;
        event.preventDefault();
        if(event.dataTransfer)event.dataTransfer.dropEffect='move';
        if(event.target.closest?.('#tool-strip-bottom .tool-btn[draggable="true"]'))return;
        clearDropIndicators();
        bottomStrip.classList.add('is-drag-over');
        const plan=resolveBottomDrop(event.clientX);
        if(plan?.indicatorEl&&plan.targetId!==dragging)plan.indicatorEl.classList.add(plan.indicatorClass);
      });
      statusBar.addEventListener('dragleave',event=>{
        if(!dragging)return;
        if(!event.relatedTarget||!statusBar.contains(event.relatedTarget)){
          bottomStrip.classList.remove('is-drag-over');
          bottomStrip.querySelectorAll('.tool-drop-before,.tool-drop-after').forEach(node=>node.classList.remove('tool-drop-before','tool-drop-after'));
        }
      });
      statusBar.addEventListener('drop',event=>{
        if(!dragging)return;
        event.preventDefault();event.stopPropagation();
        const btn=event.target.closest?.('#tool-strip-bottom .tool-btn[draggable="true"]');
        if(btn){
          const r=btn.getBoundingClientRect(),mid=r.left+(r.width||btn.offsetWidth)/2;
          moveToBottom(btn,event.clientX>=mid);
        }else{
          const plan=resolveBottomDrop(event.clientX);
          moveToBottom(plan?.targetId??null,!!plan?.after);
        }
        clearDrag();
      });
      bottomStrip.addEventListener('contextmenu',event=>{
        if(event.target.closest('.tool-btn'))return;
        event.preventDefault();event.stopPropagation();emptyMenu(event.clientX,event.clientY);
      });
    }
    const collapse=document.getElementById('tool-sidebar');collapse.addEventListener('contextmenu',event=>{event.preventDefault();event.stopPropagation();menu(collapse,'sidebar',event.clientX,event.clientY);});
    // 空白处（工具条本体、间隔条）右键：恢复被隐藏的图标。
    strip.addEventListener('contextmenu',event=>{
      if(event.target.closest('.tool-btn, .tool-pin-btn'))return; // 图标自己有菜单或独立按钮，别抢
      event.preventDefault();event.stopPropagation();emptyMenu(event.clientX,event.clientY);
    });
    const suppressClick=event=>{if(Date.now()<suppressed){event.preventDefault();event.stopImmediatePropagation();}};
    strip.addEventListener('click',suppressClick,{capture:true});
    bottomStrip?.addEventListener('click',suppressClick,{capture:true});
    // ── 右侧工具条（AI 助手）────────────────────────────────────────────────
    // 与左侧同一套交互：右键设快捷键 / 拖拽排序 / 隐藏。
    // 右侧目前只有一个可配置按钮（tool-ai），所以没有「全隐藏兜底」按钮那种问题，
    // 但右键菜单必须给 —— 否则用户会以为这条是死的（截图里的问题）。
    const rightStrip=document.getElementById('tool-strip-right');
    if(rightStrip){
      // 先把上次保存的隐藏状态应用一次，再绑交互 —— 否则重开 app 时
      // 被隐藏的按钮会闪一下才消失（或干脆一直显示）。
      applyRightHidden();
      const rightCollapse=document.getElementById('tool-sidebar-r');
      if(rightCollapse)rightCollapse.addEventListener('contextmenu',event=>{event.preventDefault();event.stopPropagation();rightMenu(rightCollapse);});
      for(const [name,id] of Object.entries(rightActions)){
        const button=document.getElementById('tool-'+name);if(!button)continue;
        button.setAttribute('data-strip','right');
        button.addEventListener('contextmenu',event=>{event.preventDefault();event.stopPropagation();rightMenu(button);});
        button.addEventListener('keydown',event=>{if(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10'){event.preventDefault();event.stopPropagation();rightMenu(button,true);}});
      }
      rightStrip.addEventListener('contextmenu',event=>{
        if(event.target.closest('.tool-btn'))return;
        event.preventDefault();event.stopPropagation();rightStripMenu(event.clientX,event.clientY);
      });
    }
    window.addEventListener('blur',clearDrag);document.addEventListener('keydown',event=>{if(event.key==='Escape'&&dragging)clearDrag();});
  }
  // 右侧按钮的右键菜单：只给「设置快捷键」与「隐藏/显示」。
  // 不做拖拽排序 —— 那里只有一个按钮，排序没有意义，加了反而是噪音。
  function rightMenu(button,focusMenu=false){
    if(!button)return;
    const isCollapse=button.id==='tool-sidebar-r';
    const actionId=isCollapse?'toggle-sidebar-right':rightActions[button.id.replace(/^tool-/,'')];
    const name=button.id.replace(/^tool-/,'');
    const menu=document.getElementById('ctx-menu');
    menu.className='tool-strip-menu';menu.replaceChildren();delete menu.dataset.toolOwner;
    const heading=document.createElement('div');heading.className='tool-menu-heading';
    heading.textContent=isCollapse?'收起 / 展开右侧栏':(rightLabels[name]||name);
    menu.append(heading);
    if(actionId){
      const binding=Shortcuts.bindings().find(item=>item.id===actionId);
      const item=document.createElement('button');item.className='ctx-item';item.type='button';
      const title=document.createElement('span');title.textContent='⌨ 设置快捷键…';
      const keys=document.createElement('kbd');keys.textContent=binding?binding.effectiveCombos.join(' / ')||'未设置':'未设置';
      item.append(title,keys);
      item.onclick=event=>{event.stopPropagation();menu.classList.add('hidden');Settings.editShortcut(actionId,button);};
      menu.append(item);
    }
    if(!isCollapse){
      const hide=document.createElement('button');hide.className='ctx-item';hide.type='button';
      const hiddenNow=rightHidden.has(name);
      hide.textContent=(hiddenNow?'👁 显示「':'👁 隐藏「')+(rightLabels[name]||name)+'」';
      hide.onclick=event=>{
        event.stopPropagation();menu.classList.add('hidden');
        if(hiddenNow)rightHidden.delete(name);else rightHidden.add(name);
        try{localStorage.setItem(rightHiddenKey,JSON.stringify([...rightHidden]));}catch{}
        applyRightHidden();
      };
      menu.append(hide);
    }
    const r=button.getBoundingClientRect();
    menu.classList.remove('hidden');
    // 先读一次 offsetWidth 触发重排，否则刚 remove('hidden') 时量到的还是 0
    // （菜单会被顶到贴着屏幕左边，用户看到的是「菜单跑到别处去了」）。
    const mw=menu.offsetWidth||180, mh=menu.offsetHeight||120;
    menu.style.left=Math.max(8,Math.min(r.left-mw-6,innerWidth-mw-8))+'px';
    menu.style.top=Math.max(8,Math.min(r.top,innerHeight-mh-8))+'px';
    const close=()=>{menu.classList.add('hidden');document.removeEventListener('pointerdown',onDown,true);document.removeEventListener('keydown',onKey,true);};
    const onDown=event=>{if(!menu.contains(event.target))close();};
    const onKey=event=>{if(event.key==='Escape'||event.key==='Tab'){event.preventDefault();event.stopImmediatePropagation();close();if(button.isConnected&&!button.classList.contains('tool-hidden'))button.focus({preventScroll:true});}};
    document.addEventListener('pointerdown',onDown,true);
    document.addEventListener('keydown',onKey,true);
    if(focusMenu)menu.querySelector('.ctx-item')?.focus({preventScroll:true});
  }
  // 右侧空白处：列出被隐藏的按钮，可逐个恢复。
  function rightStripMenu(x,y){
    const menu=document.getElementById('ctx-menu');
    menu.className='tool-strip-menu';menu.replaceChildren();delete menu.dataset.toolOwner;
    const heading=document.createElement('div');heading.className='tool-menu-heading';
    heading.textContent=rightHidden.size?'隐藏的按钮（'+rightHidden.size+'）':'右侧工具条';
    menu.append(heading);
    for(const name of rightHidden){
      const item=document.createElement('button');item.className='ctx-item';item.type='button';
      item.textContent='👁 显示「'+(rightLabels[name]||name)+'」';
      item.onclick=event=>{event.stopPropagation();rightHidden.delete(name);try{localStorage.setItem(rightHiddenKey,JSON.stringify([...rightHidden]));}catch{}applyRightHidden();menu.classList.add('hidden');};
      menu.append(item);
    }
    if(!rightHidden.size){
      const hint=document.createElement('div');hint.className='tool-menu-heading';
      hint.textContent='右键任意按钮可设置快捷键或隐藏';
      menu.append(hint);
    }
    menu.classList.remove('hidden');
    const mw=menu.offsetWidth,mh=menu.offsetHeight;
    menu.style.left=Math.max(8,Math.min(x,innerWidth-mw-8))+'px';
    menu.style.top=(y+mh+8>innerHeight?Math.max(8,y-mh):Math.max(8,Math.min(y,innerHeight-mh-8)))+'px';
    const close=()=>{menu.classList.add('hidden');document.removeEventListener('pointerdown',onDown,true);document.removeEventListener('keydown',onKey,true);};
    const onDown=event=>{if(!menu.contains(event.target))close();};
    const onKey=event=>{if(event.key==='Escape'||event.key==='Tab'){event.preventDefault();event.stopImmediatePropagation();close();}};
    document.addEventListener('pointerdown',onDown,true);
    document.addEventListener('keydown',onKey,true);
  }
  return {init,showAll,hide:hideTool,show:showTool_,hiddenTools:()=>[...hidden],syncPanelTitles,autoHide};
})();
