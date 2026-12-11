// 全部标签沿同一文档集合过滤；关闭与保存仍交给Viewer，列表不维护第二套文件身份。
const TabPicker=(()=>{
  let panel=null;
  const ICO_SEARCH='<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="6.8" cy="6.8" r="4.2"/><path d="m10 10 3.6 3.6"/></svg>';
  const ICO_CLOSE='<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
  const ICO_COPY='<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.2" y="5.2" width="7.6" height="7.6" rx="1.4"/><path d="M10.5 5.2V3.6A1.4 1.4 0 0 0 9.1 2.2H3.6A1.4 1.4 0 0 0 2.2 3.6v5.5a1.4 1.4 0 0 0 1.4 1.4h1.6"/></svg>';
  const ICO_GRID='<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="2.2" width="4.8" height="4.8" rx="1"/><rect x="9" y="2.2" width="4.8" height="4.8" rx="1"/><rect x="2.2" y="9" width="4.8" height="4.8" rx="1"/><rect x="9" y="9" width="4.8" height="4.8" rx="1"/></svg>';
  const ICO_FILE='<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2.2h6.2L12.8 5.3v8.5H3.5z"/><path d="M9.6 2.2v3.2h3.2"/></svg>';
  const current=state=>panel===state&&state.box.isConnected&&DocumentPaths.key(state.root)===DocumentPaths.key(App.root),top=state=>Modal.stack.at(-1)===state.box;

  function badgeClass(label){
    if(label==='当前文件')return 'tp-badge is-cur';
    if(label==='未保存')return 'tp-badge is-dirty';
    if(label==='读取失败'||label==='保存失败')return 'tp-badge is-err';
    return 'tp-badge';
  }
  function iconMarkup(entry){
    if(entry.tab?.dir)return ICO_GRID;
    if(typeof window.App?.ftIcon==='function')return window.App.ftIcon(entry.name);
    return ICO_FILE;
  }

  function selection(state,index){
    state.selected=state.results.length?Math.max(0,Math.min(index,state.results.length-1)):-1;
    const rows=[...state.list.querySelectorAll('.tp-item')];
    rows.forEach((row,i)=>{row.classList.toggle('sel',i===state.selected);row.setAttribute('aria-selected',String(i===state.selected));});
    const entry=state.results[state.selected],row=rows[state.selected];
    if(row){state.input.setAttribute('aria-activedescendant',row.id);row.scrollIntoView?.({block:'nearest'});}else state.input.removeAttribute('aria-activedescendant');
    state.path.value=entry?.path||'';state.copy.disabled=state.closeFile.disabled=!entry;
    state.status.textContent=entry?(entry.status?entry.status+' · ':'')+'显示 '+state.results.length+' / '+Viewer.openTabs.length+' 个标签':'没有匹配的标签';
  }

  function refresh(reset=false){
    const state=panel;if(!state||!current(state))return;
    const selected=state.results[state.selected]?.id,query=state.input.value.trim().toLowerCase();
    state.count.textContent=String(Viewer.openTabs.length);
    state.results=TabDescriptions.describe(Viewer.openTabs,App.root).filter(entry=>query.split(/\s+/).every(token=>(entry.name+' '+entry.relative+' '+entry.path).toLowerCase().includes(token)));
    state.list.replaceChildren();
    if(!state.results.length){
      const empty=document.createElement('div');empty.className='tp-empty';empty.textContent='没有匹配的打开标签';
      state.list.appendChild(empty);
    }else{
      state.results.forEach(entry=>{
        const row=document.createElement('div');row.className='tp-item'+(entry.tab?.dir?' is-dir':'');row.id='tab-option-'+entry.id;row.dataset.tabId=String(entry.id);row.setAttribute('role','option');
        const ic=document.createElement('span');ic.className='tp-ic';ic.innerHTML=iconMarkup(entry);
        const main=document.createElement('div');main.className='tp-main';
        const nameRow=document.createElement('div');nameRow.className='tp-name-row';
        const name=document.createElement('span');name.className='tp-name';name.textContent=entry.name;
        nameRow.appendChild(name);
        if(entry.status){
          const badges=document.createElement('span');badges.className='tp-badges';
          entry.status.split('，').filter(Boolean).forEach(st=>{
            const b=document.createElement('span');b.className=badgeClass(st);b.textContent=st;badges.appendChild(b);
          });
          nameRow.appendChild(badges);
        }
        main.appendChild(nameRow);
        const subText=entry.relative&&entry.relative!==entry.name?entry.relative:(entry.tab?.dir?'文件夹网格':'');
        if(subText){
          const path=document.createElement('div');path.className='tp-path';path.textContent=subText;
          main.appendChild(path);
        }
        const closeBtn=document.createElement('button');closeBtn.type='button';closeBtn.className='tp-row-close';closeBtn.tabIndex=-1;
        closeBtn.title='关闭此标签';closeBtn.setAttribute('aria-label','关闭 '+entry.name);closeBtn.innerHTML=ICO_CLOSE;
        closeBtn.onclick=e=>{e.stopPropagation();closeEntry(state,entry);};
        row.append(ic,main,closeBtn);
        row.title=entry.path;row.setAttribute('aria-label',entry.name+'，'+entry.path+(entry.status?'，'+entry.status:''));
        row.onclick=()=>{if(current(state)&&top(state)&&state.results.includes(entry)&&Viewer.openTabs.includes(entry.tab)){selection(state,state.results.indexOf(entry));accept(state);}};
        state.list.appendChild(row);
      });
    }
    selection(state,reset?0:Math.max(0,state.results.findIndex(entry=>entry.id===selected)));
  }

  function restoreFocus(state){
    if(DocumentPaths.key(state.root)!==DocumentPaths.key(App.root))return;
    const other=Modal.stack.at(-1);if(other){other.querySelector('input,button,[tabindex="0"]')?.focus();return;}
    if(state.origin?.isConnected&&state.origin!==document.body)state.origin.focus({preventScroll:true});
    else if(state.origin?.closest?.('#tab-scroll,.editor-pane-tabs'))Viewer.focusTab(state.origin.dataset.tabId);
    else Viewer.focusEditor();
  }
  function cleanup(state){
    if(state.closed)return;state.closed=true;document.removeEventListener('keydown',state.onKey,true);document.removeEventListener('focusin',state.onFocus,true);state.mask.removeEventListener('click',state.onMask);
    state.inert.forEach(([el,was])=>was?el.setAttribute('inert',''):el.removeAttribute('inert'));if(panel===state)panel=null;if(state.restore)restoreFocus(state);
  }
  function close(state,restore=true){if(current(state)&&top(state)){state.restore=restore;Modal.hide();}}
  async function accept(state){
    const entry=state.results[state.selected];if(!entry||!current(state)||!top(state)||!Viewer.openTabs.includes(entry.tab))return;
    close(state,false);
    if(entry.tab.dir&&typeof Viewer.openDir==='function')await Viewer.openDir(entry.tab.path);
    else await Viewer.openFile(entry.tab.path);
  }
  async function closeEntry(state,entry){
    if(!entry||!current(state)||!top(state)||state.closing)return;
    const idx=Viewer.openTabs.indexOf(entry.tab);if(idx<0)return;
    state.closing=true;try{await Viewer.closeTab(idx);}finally{state.closing=false;if(current(state)&&top(state)){refresh();state.input.focus();}}
  }
  async function closeSelected(state){await closeEntry(state,state.results[state.selected]);}

  function open(origin=document.activeElement,selectedId=Viewer.activeTab?.id){
    if(panel){if(current(panel)&&top(panel))panel.input.focus();return;}
    const box=document.createElement('div');box.id='tab-picker';box.dataset.selfEsc='1';box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-label','全部打开的标签');
    box.innerHTML=
      '<div class="m-head"><div class="tp-title-wrap"><span>全部打开的标签</span><span class="tp-count">0</span></div><button type="button" class="x tp-dismiss" aria-label="关闭全部标签列表">'+ICO_CLOSE+'</button></div>'
      +'<div class="tp-search-wrap">'+ICO_SEARCH+'<input id="tab-picker-input" placeholder="按文件名或路径过滤…" aria-label="过滤打开的标签" role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls="tab-picker-list" autocomplete="off" spellcheck="false"></div>'
      +'<div id="tab-picker-list" role="listbox" aria-label="打开的标签"></div>'
      +'<div class="tp-details"><label class="sr-only" for="tab-picker-path">完整路径</label><input id="tab-picker-path" readonly aria-label="完整路径" placeholder="未选择标签"><div class="tp-detail-acts"><button type="button" class="tp-act tp-copy">'+ICO_COPY+'<span>复制路径</span></button><button type="button" class="tp-act tp-close-file danger">关闭标签</button></div></div>'
      +'<div class="tp-bar-foot"><div id="tab-picker-status" role="status"></div><div class="tp-foot"><kbd>↑↓</kbd> 选择 <span class="tp-dot">·</span> <kbd>Enter</kbd> 打开 <span class="tp-dot">·</span> <kbd>Esc</kbd> 关闭</div></div>';
    const state={box,origin,root:App.root,mask:document.getElementById('modal-mask'),count:box.querySelector('.tp-count'),input:box.querySelector('#tab-picker-input'),list:box.querySelector('#tab-picker-list'),path:box.querySelector('#tab-picker-path'),copy:box.querySelector('.tp-copy'),closeFile:box.querySelector('.tp-close-file'),status:box.querySelector('#tab-picker-status'),results:[],selected:-1,restore:true,composing:false};panel=state;
    state.inert=[...document.body.children,...Modal.stack].filter(el=>!['modal-mask','message-overlay'].includes(el.id)).map(el=>[el,el.hasAttribute('inert')]);state.inert.forEach(([el])=>el.setAttribute('inert',''));
    box.onModalHide=()=>cleanup(state);Modal.show(box);
    state.onKey=e=>{if(!current(state)||!top(state))return;
      if(state.composing||e.isComposing||e.keyCode===229){e.stopImmediatePropagation();return;}
      if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();close(state);}
      else if(e.key==='Tab'){e.preventDefault();e.stopImmediatePropagation();const controls=[box.querySelector('.tp-dismiss'),state.input,state.path,...[state.copy,state.closeFile].filter(el=>!el.disabled)];controls[(controls.indexOf(document.activeElement)+(e.shiftKey?-1:1)+controls.length)%controls.length].focus();}
      else if(e.target===state.input&&['ArrowDown','ArrowUp','Enter'].includes(e.key)){e.preventDefault();e.stopImmediatePropagation();if(e.key==='Enter')accept(state);else selection(state,state.selected+(e.key==='ArrowDown'?1:-1));}
      else if(e.ctrlKey||e.metaKey||e.altKey){if(!['a','c','v','x'].includes(e.key.toLowerCase())||e.target!==state.input&&e.target!==state.path)e.stopImmediatePropagation();}
    };
    state.onFocus=e=>{if(current(state)&&top(state)&&!box.contains(e.target))state.input.focus();};state.onMask=e=>{if(e.target===state.mask)close(state);};
    document.addEventListener('keydown',state.onKey,true);document.addEventListener('focusin',state.onFocus,true);state.mask.addEventListener('click',state.onMask);
    state.input.oninput=()=>{if(!state.composing)refresh(true);};state.input.addEventListener('compositionstart',()=>{state.composing=true;});state.input.addEventListener('compositionend',()=>{state.composing=false;refresh(true);});
    box.querySelector('.tp-dismiss').onclick=()=>close(state);state.copy.onclick=()=>{if(!current(state)||!top(state)||!state.path.value)return;MI.copyText(state.path.value);};state.closeFile.onclick=()=>closeSelected(state);
    refresh();const active=state.results.findIndex(entry=>entry.id===selectedId);selection(state,Math.max(0,active));state.input.focus();
  }
  function invalidate(){const state=panel;if(!state)return;state.restore=false;const index=Modal.stack.indexOf(state.box);if(index>=0)Modal.stack.splice(index,1);state.box.remove();if(!Modal.stack.length)state.mask.classList.add('hidden');cleanup(state);}
  return {open,refresh,invalidate};
})();
window.TabPicker=TabPicker;
