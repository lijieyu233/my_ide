// viewer.js —— 标签页 + 内容区：打开/编辑/保存/预览切换
const Viewer = (() => {
  const tabbar = document.getElementById('tabbar');
  const tabScroll = document.getElementById('tab-scroll');
  const mainTabActions = document.getElementById('tab-common-actions');
  const mainFileActions = document.getElementById('tab-actions');
  // 标签栏隐藏了原生滚动条（CSS），滚动交给滚轮：鼠标在标签上上下滚 = 左右滚。
  // IDE 惯例；一条灰滚动条比它下面的几个标签还抢眼（用户截图反馈）。
  if (tabScroll) {
    tabScroll.addEventListener('wheel', (e) => {
      if (tabScroll.scrollWidth <= tabScroll.clientWidth + 1) return;
      const d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (!d) return;
      e.preventDefault();
      tabScroll.scrollLeft += d;
    }, { passive: false });
  }
  let viewer = document.getElementById('viewer');
  const empty = document.getElementById('empty-state');
  const tabs = []; // {path, name, dirty, content, mode}
  let nextTabId = 0;
  const saveQueues = new Map();
  const navigationFocus = new Map();
  const pathChanges = new Set();
  const pathBusy = (p) => [...pathChanges].some(change => change.ranges.some(range => DocumentPaths.contains(range,p)));
  const sameFileVersion = (a, b) => !!a && !!b && a.schema === 1 && b.schema === 1 && !a.absent && !b.absent
    && ['target', 'stamp', 'hash'].every(key => typeof a[key] === 'string' && typeof b[key] === 'string')
    && DocumentPaths.key(a.target) === DocumentPaths.key(b.target) && a.stamp === b.stamp && a.hash === b.hash;
  let activeTabId = null;
  let focusedTabId=null;
  const currentTab = () => tabs.find(t => t.id === activeTabId) || null;
  let activePane={view:viewer,states:new Map(),modes:new Map(),tabId:null,cm:null,generation:0,blame:false},paneLayout=null;
  function rememberPaneEditor(group=activePane,api=cmApi){
    const tab=api?.__tab;if(!tab)return;
    const scroll=api.view.scrollDOM;group.states.set(tab.id,{state:api.getState(),top:scroll.scrollTop,left:scroll.scrollLeft});
    tab.cmState=api.getState();
  }
  function storePane(){Object.assign(activePane,{view:viewer,tabId:activeTabId,cm:cmApi,generation:viewGeneration,blame:blameOn});rememberPaneEditor();if(currentTab()?.mode!=null&&currentTab().mode!=='error')activePane.modes.set(activeTabId,currentTab().mode);}
  function usePane(group){
    if(group===activePane)return;
    storePane();viewer.removeAttribute('id');activePane=group;viewer=group.view;viewer.id='viewer';
    activeTabId=group.tabId;if(group.modes.has(activeTabId)&&currentTab()?.mode!=null&&currentTab().mode!=='error')currentTab().mode=group.modes.get(activeTabId);cmApi=group.cm;viewGeneration=group.generation;blameOn=group.blame;
    if(currentTab())currentTab().ta=viewer.querySelector('textarea.editor');
    const ctx=cmApi?.__mdContext;if(ctx)Object.assign(MdEditor,{__baseDir:ctx.baseDir,__openLink:ctx.openLink,__onPasteImage:ctx.onPasteImage});
  }
  function paneFor(tab){return paneLayout?.groups.find(group=>group===activePane&&group.tabIds.includes(tab?.id))||paneLayout?.groups.find(group=>group.tabIds.includes(tab?.id));}
  function assignPaneTabs(){
    if(!paneLayout?.visible)return;
    const assigned=new Set();
    for(const group of paneLayout.groups)group.tabIds=[...new Set(group.tabIds)].filter(id=>tabs.some(t=>t.id===id)&&assigned.add(id));
    for(const tab of tabs)if(!assigned.has(tab.id))activePane.tabIds.push(tab.id);
  }
  function refreshPanes(){paneLayout?.refresh(activePane);}
  function closePaneTab(group,tab){
    if(!paneLayout?.visible||!group)return requestClose([tab]);
    const other=paneLayout.groups.find(g=>g!==group&&g.tabIds.includes(tab.id));
    if(!other){focusPane(group);return requestClose([tab]);}
    const original=activePane;focusPane(group);group.tabIds=group.tabIds.filter(id=>id!==tab.id);
    if(currentTab()===tab){activeTabId=null;renderView();const next=tabs.find(t=>group.tabIds.includes(t.id));if(next)activate(tabs.indexOf(next));}
    if(!group.tabIds.length)collapsePanes(other);else{if(original!==group)focusPane(original);renderTabs();}
  }
  function focusPane(group){
    if(group===activePane)return;
    if(!paneLayout?.groups.includes(group)||Modal.stack.length)return;
    closeFind();usePane(group);previewSequence++;previewFeedback='';focusedTabId=activeTabId;
    refreshPanes();window.Session?.save();const tab=currentTab();refreshSelectionStatus();
    App.updateStatusbar({file:tab?.path||'',lines:tab?.content?.split('\n').length||0,encoding:tab?formatLabel(tab):'',encodingEnabled:!!tab&&canChooseEncoding(tab),eol:tab?.eol||null});
    App.refreshOutline(tab);try{window.AiPanel?.followActive();}catch{}
  }
  function focusPaneByIndex(index){const group=paneLayout?.groups[index];if(group){focusPane(group);focusEditor();return true;}return false;}
  function renderPane(group,tab){
    const original=activePane;usePane(group);activeTabId=tab?.id||null;if(tab&&tab.mode!=null&&tab.mode!=='error'&&group.modes.has(tab.id))tab.mode=group.modes.get(tab.id);
    renderView();
    if(tab&&cmApi?.__tab===tab){
      if(tab.restoreLine){cmApi.gotoLine?.(tab.restoreLine);delete tab.restoreLine;}
      if(tab.restoreScrollTop!=null){const top=tab.restoreScrollTop,api=cmApi;delete tab.restoreScrollTop;const apply=()=>{if(api.view.dom.isConnected&&api.__tab===tab){api.view.scrollDOM.scrollTop=top;tab.scrollTop=top;}};apply();requestAnimationFrame(apply);}
    }
    usePane(original);renderTabs();
  }
  function renderVisibleTab(tab){
    const group=paneLayout?.groups.find(g=>g!==activePane&&g.tabId===tab.id);if(!group)return;
    renderPane(group,tab);
  }
  function splitEditor(orientation='horizontal',move=false){
    if(!['horizontal','vertical'].includes(orientation)||Modal.stack.length)return false;
    const tab=currentTab();if(!tab||tab.reader){MI.toast('请先打开需要拆分的文档','err');return false;}
    App.backToEditor();keepTab(tab);
    if(!paneLayout?.visible){
      storePane();paneLayout=EditorPanes.create(viewer,{focus:focusPane,collapse:collapsePanes});
      const groups=paneLayout.ensure();Object.assign(groups[0],{tabIds:tabs.map(t=>t.id),tabId:activeTabId,cm:cmApi,generation:viewGeneration,blame:blameOn,states:activePane.states,modes:activePane.modes});activePane=groups[0];
      // 同一图表只有一个写入画布，避免两个跨域编辑器各自提交完整 XML。
      const secondTab = isDrawio(tab.name) ? null : tab;
      paneLayout.setOrientation(orientation);groups[1].tabIds=secondTab?[tab.id]:[];groups[1].modes.set(tab.id,tab.mode);
      const initial=groups[0].states.get(tab.id);if(initial)groups[1].states.set(tab.id,{...initial});
      if(move){groups[1].tabIds=[];renderPane(groups[1],null);moveTabToPane(tab,1,true);}
      else{renderPane(groups[1],secondTab);focusPane(groups[1]);focusEditor();}
    }else paneLayout.setOrientation(orientation);
    renderTabs();window.Session?.save();return true;
  }
  function moveTabToPane(tab,index,keepEmpty=false){
    if(typeof tab==='number')tab=tabs.find(t=>t.id===tab);
    const target=paneLayout?.groups[index];if(!target||!tabs.includes(tab)||tab.reader||Modal.stack.length)return false;
    assignPaneTabs();const source=paneFor(tab);if(source===target){focusPane(target);activate(tabs.indexOf(tab));return true;}
    keepTab(tab);
    // 先卸下旧视图再建新视图，复用同一份正文及CM状态，避免产生双份保存身份。
    if(source?.tabId===tab.id)renderPane(source,null);
    if(source)source.tabIds=source.tabIds.filter(id=>id!==tab.id);
    if(!target.tabIds.includes(tab.id))target.tabIds.push(tab.id);
    if(source&&!source.tabId&&source.tabIds.length){focusPane(source);activate(tabs.findIndex(t=>t.id===source.tabIds.at(-1)));}
    focusPane(target);activate(tabs.indexOf(tab));focusEditor();
    if(source&&!source.tabIds.length&&!keepEmpty)collapsePanes(target);
    else renderTabs();
    return true;
  }
  function collapsePanes(keep=activePane,quiet=false){
    if(!paneLayout?.visible)return false;
    if(!paneLayout.groups.includes(keep))keep=activePane;
    const dropping=paneLayout.groups.filter(g=>g!==keep);usePane(keep);closeFind();
    for(const group of dropping){
      const tab=tabs.find(t=>t.id===group.tabId);
      if(group.cm){rememberPaneEditor(group,group.cm);group.cm.destroy();group.cm=null;}
      for(const child of group.view.children)child.previewDispose?.();
      if(tab?.ta&&group.view.contains(tab.ta))tab.ta=null;
      group.generation++;
    }
    paneLayout.destroy(keep);paneLayout=null;tabbar.classList.remove('split-layout');storePane();
    if(!quiet){renderTabs();refreshSelectionStatus();App.refreshOutline(currentTab());focusEditor();}
    return true;
  }
  function paneState(){return {orientation:paneLayout?.visible?paneLayout.orientation:null,active:paneLayout?.groups.indexOf(activePane)||0,
    panes:(paneLayout?.visible?paneLayout.groups:[activePane]).map(group=>({path:tabs.find(t=>t.id===(group===activePane?activeTabId:group.tabId))?.path||null,...(paneLayout?.visible?{tabs:group.tabIds.map(id=>tabs.find(t=>t.id===id)?.path).filter(Boolean)}:{})}))};}
  async function restorePanes(state){
    if(!state||!['horizontal','vertical'].includes(state.orientation))return;
    if(!Array.isArray(state.panes)||state.panes.length!==2||![0,1].includes(state.active))throw Error('编辑分屏记录无效');
    const root=App.root,initial=currentTab(),revision=initial?.editRevision;
    const ids=state.panes.map(item=>item.path==null?null:tabs.find(tab=>DocumentPaths.key(tab.path)===DocumentPaths.key(item.path)));
    if(ids.some(tab=>tab===undefined))throw Error('分屏文件已关闭或记录重复');
    if(ids[0]&&ids[0]===ids[1]&&isDrawio(ids[0].name))ids[1-state.active]=null;
    for(const tab of ids.filter(Boolean)){
      if(tab.reader)return;
      if(tab.lazy){tab.lazy=false;tab.loadPromise=loadTab(tab,true);}
      if(tab.loadPromise)await tab.loadPromise;
      if(App.root!==root||currentTab()!==initial||initial?.editRevision!==revision||ids.some(t=>t&&!tabs.includes(t)))return;
    }
    const first=ids.find(Boolean);if(!first)return;
    activate(tabs.indexOf(first),{history:false});splitEditor(state.orientation);
    for(let i=0;i<2;i++){
      const paths=Array.isArray(state.panes[i].tabs)?state.panes[i].tabs:[state.panes[i].path].filter(Boolean);
      paneLayout.groups[i].tabIds=paths.map(path=>tabs.find(t=>DocumentPaths.key(t.path)===DocumentPaths.key(path))?.id).filter(Boolean);
      if(ids[1-i]&&isDrawio(ids[1-i].name))paneLayout.groups[i].tabIds=paneLayout.groups[i].tabIds.filter(id=>id!==ids[1-i].id);
      if(ids[i]&&!paneLayout.groups[i].tabIds.includes(ids[i].id))paneLayout.groups[i].tabIds.push(ids[i].id);
    }
    for(let i=0;i<2;i++)renderPane(paneLayout.groups[i],ids[i]||null);
    focusPane(paneLayout.groups[state.active]);renderTabs();
  }
  const FS_IC = {
    enter: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2H2v4m8-4h4v4M2 10v4h4m8-4v4h-4"/></svg>',
    exit: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6h4V2m8 4h-4V2M6 14v-4H2m8 4v-4h4"/></svg>',
  };
  function renderPaneActions(tabActions){
    const controls=document.createElement('div');controls.className='editor-pane-actions';
    if(window.EditorPanes){
      for(const [direction,title]of [['horizontal',paneLayout?.visible?'左右排列':'向右拆分'],['vertical',paneLayout?.visible?'上下排列':'向下拆分']]){
        const button=document.createElement('button');button.className='vt-btn';button.title=title;button.setAttribute('aria-label',title);button.setAttribute('aria-pressed',String(paneLayout?.visible&&paneLayout.orientation===direction));button.innerHTML=EditorPanes.icon(direction);
        button.dataset.shortcutAction='editor-split-'+direction;
        button.onclick=()=>Shortcuts.execute(button.dataset.shortcutAction);controls.append(button);
      }
      if(paneLayout?.visible){const button=document.createElement('button');button.className='vt-btn';button.title='合并编辑区';button.setAttribute('aria-label','合并编辑区');button.innerHTML=EditorPanes.icon('merge');button.dataset.shortcutAction='editor-unsplit';button.onclick=()=>Shortcuts.execute('editor-unsplit');controls.append(button);}
    }
    const fsActive=!!window.App?.isEditorFullscreen?.();
    const fsKeys=(window.Shortcuts?.effectiveKeys?.('editor-fullscreen')||['f11']).map(k=>k.split('+').map(p=>/^f\d+$/i.test(p)?p.toUpperCase():p[0].toUpperCase()+p.slice(1)).join('+')).join(' / ');
    const fsTitle=(fsActive?'退出编辑区全屏':'编辑区全屏')+(fsKeys?' ('+fsKeys+')':'');
    const fsBtn=document.createElement('button');fsBtn.type='button';fsBtn.className='vt-btn editor-fullscreen-btn'+(fsActive?' active':'');
    fsBtn.title=fsTitle;fsBtn.setAttribute('aria-label',fsActive?'退出编辑区全屏':'编辑区全屏');fsBtn.setAttribute('aria-pressed',String(fsActive));
    fsBtn.innerHTML=window.EditorPanes?EditorPanes.icon(fsActive?'fullscreenExit':'fullscreen'):(fsActive?FS_IC.exit:FS_IC.enter);
    fsBtn.dataset.shortcutAction='editor-fullscreen';
    fsBtn.onclick=()=>window.Shortcuts?Shortcuts.execute('editor-fullscreen'):window.App?.toggleEditorFullscreen?.();
    controls.append(fsBtn);
    tabActions.append(controls);
  }
  function characterCount(text) {
    // 不将 emoji 的 UTF-16 代理对算作两个字符，也不为大选区创建逐字符数组。
    let count=0;for(const character of text)count++;return count;
  }
  function refreshSelectionStatus(state) {
    if(!window.App)return;
    const tab=currentTab(),tool=App.getTool?.();
    if(!tab || !tab.mode || ['remote','launch','db','browser','quick-launch'].includes(tool)) {
      App.updateStatusbar({selectedChars:0});return;
    }
    if(cmApi?.__tab===tab && cmApi.view.dom.isConnected) {
      if(state && state!==cmApi.view.state)return;
      state=state || cmApi.view.state;
      let selectedChars=0;
      for(const range of state.selection.ranges)if(!range.empty)selectedChars+=characterCount(state.sliceDoc(range.from,range.to));
      const head=state.selection.main.head,line=state.doc.lineAt(head);
      App.updateStatusbar({pos:line.number+':'+(head-line.from+1),selectedChars});return;
    }
    if(tab.ta?.isConnected) {
      const ta=tab.ta,pos=ta.selectionDirection==='backward'?ta.selectionStart:ta.selectionEnd,before=ta.value.slice(0,pos);
      App.updateStatusbar({pos:before.split('\n').length+':'+(pos-before.lastIndexOf('\n')),
        selectedChars:characterCount(ta.value.slice(ta.selectionStart,ta.selectionEnd))});return;
    }
    const selection=window.getSelection();
    App.updateStatusbar({selectedChars:selection && viewer.contains(selection.anchorNode) && viewer.contains(selection.focusNode)
      ? characterCount(selection.toString()) : 0});
  }
  document.addEventListener('selectionchange',()=>{
    // CM 的选区以文档模型为准；原生 DOM 选择用于只读预览，textarea 自己监听 select。
    if(!cmApi && !currentTab()?.ta)refreshSelectionStatus();
  });
  let previewSequence=0,pendingPreview=null,previewFeedback='';
  const previewEnabled=()=>{try{return localStorage.getItem('myide-preview-tabs')==='true';}catch{return false;}};
  function keepTab(tab=currentTab()){
    if(!tab||!tabs.includes(tab))return false;
    if(tab.retention==='preview'){tab.retention='regular';renderTabs();}return true;
  }
  function setPreviewEnabled(enabled){
    try{localStorage.setItem('myide-preview-tabs',String(!!enabled));}catch(e){MI.toast('预览标签设置未保存：'+String(e.message||e),'err');return false;}
    previewSequence++;previewFeedback='';if(!enabled)for(const tab of tabs)tab.retention='regular';renderTabs();return true;
  }
  function orderPinned(){tabs.sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned));}
  function setPinned(tab=currentTab(),pinned=true){
    if(!tab||!tabs.includes(tab)||closePending.has(tab.id)||pathBusy(tab.path)){MI.toast('标签正在关闭或迁移，请完成后再固定', 'err');return false;}
    tab.pinned=!!pinned;if(pinned)tab.retention='regular';orderPinned();renderTabs();return true;
  }
  function closeUnpinned(){return requestClose(tabs.filter(tab=>!tab.pinned));}
  function closeOthers(tab=currentTab()){return requestClose(tabs.filter(other=>other!==tab&&!other.pinned));}
  let saveTimer = null;

  function extOf(name) { return (name.split('.').pop() || '').toLowerCase(); }
  function isDrawio(name) { return /\.drawio$/i.test(name); }
  function defaultTextMode(name) {
    if (isDrawio(name)) return 'drawio';
    const ext = extOf(name);
    if (MD_EXTS.has(ext)) {
      let pref = 'live';
      try { pref = localStorage.getItem('myide-md-mode') || 'live'; } catch {}
      return ['live', 'split', 'source', 'preview'].includes(pref) ? pref : 'live';
    }
    return ext !== 'json' && PREVIEW_EXTS.has(ext) ? 'preview' : 'edit';
  }
  function formatLabel(tab) {
    const format = tab.textFormat || { encoding: tab.encoding || 'utf8' };
    const names = { utf8: 'UTF-8', utf16le: 'UTF-16LE', utf16be: 'UTF-16BE', gbk: 'GBK' };
    return (names[format.encoding] || format.encoding) + (format.bom ? ' BOM' : '')
      + (format.detection === 'fallback' ? '（推测）' : format.detection === 'heuristic' ? '（启发式）' : '');
  }
  function canChooseEncoding(tab) {
    const ext = extOf(tab.name);
    return !tab.reader && !tab.dir && !tab.tooLarge && !tab.htmlDiskPreview && tab.mode != null && !IMG_EXTS.has(ext) && !MEDIA_EXTS.has(ext) && !OFFICE_EXTS.has(ext) && !OFFICE_OLD_EXTS.has(ext);
  }
  function updateFormatStatus(tab) {
    if (tab === currentTab() && window.App) App.updateStatusbar({
      encoding: formatLabel(tab), encodingEnabled: canChooseEncoding(tab),
      eol: tab.eol, lines: tab.content ? tab.content.split('\n').length : 0,
    });
  }

  /**
   * 状态栏文件大小（2026-10-28）。
   *
   * 为什么要单独查：打开文件时拿到的是内存里的 content，不代表磁盘大小
   * （编码、BOM、二进制预览都会让两者不一致）。这里只 stat 磁盘，不读内容。
   * 结果带 token 校验：快速连续切文件时，晚到的旧结果不能覆盖新文件的大小。
   */
  let sizeToken = 0;
  async function refreshFileSize(tab) {
    const token = ++sizeToken;
    const current = tab || currentTab();
    const path = current?.path || '';
    // 先立刻清掉上一个文件的大小，避免新文件短暂显示旧值
    App.updateStatusbar({ bytes: null });
    if (!path) return;
    let info = null;
    try { info = await window.myIDE?.fs?.fileSize?.(path); } catch { info = null; }
    // 期间又切了文件 / 同一文件被重新打开：这份结果作废
    if (token !== sizeToken || (tab || currentTab()) !== current) return;
    if (info?.ok) {
      // 有未保存修改时明确标注，避免用户拿脏缓冲的大小当真
      App.updateStatusbar({ bytes: info.size, sizeNote: current.dirty ? '磁盘上的值，未保存修改不含在内' : '' });
    }
    // stat 失败（新文件未落盘 / 远程路径）：保持「不显示」，不写 0 B 骗人
  }
  function validFormatTarget(tab, path, revision) {
    return tabs.includes(tab) && tab.path === path && tab.editRevision === revision && !pathBusy(path);
  }
  async function saveWithEncoding(encoding, bom, tab = currentTab()) {
    if (!tab || tab.content == null || tab.binary || tab.tooLarge) return { ok: false, errorCode: 'NO_CONTENT' };
    if (!['utf8', 'utf16le', 'utf16be', 'gbk'].includes(encoding) || encoding === 'gbk' && bom) return { ok: false, errorCode: 'INVALID_FORMAT' };
    tab.textFormat = { encoding, bom: !!bom, detection: 'selected', eol: tab.eol };
    tab.encoding = encoding;
    markEdited(tab);
    updateFormatStatus(tab);
    return saveSnapshot(tab, false);
  }
  async function reopenWithEncoding(encoding, tab = currentTab()) {
    if (!tab || tab.tooLarge || tab.mode == null) return { ok: false, errorCode: 'NO_CONTENT' };
    const path = tab.path, revision = tab.editRevision;
    if (tab.dirty || saveQueues.has(DocumentPaths.key(path))) {
      MI.toast('当前文件仍有未保存修改或保存正在进行，请先保存；重新打开未执行', 'err');
      return { ok: false, errorCode: 'UNSAVED_CHANGES' };
    }
    const sequence = tab.formatRead = (tab.formatRead || 0) + 1;
    tab.formatBusy = true;
    try {
      const r = await window.myIDE.fs.readFile(path, encoding);
      if (!validFormatTarget(tab, path, revision) || tab.dirty || sequence !== tab.formatRead) return { ok: false, errorCode: 'STALE_READ' };
      if (r.error || r.binary || r.content == null) {
        MI.toast('重新打开失败: ' + (r.error || '无法解码为文本') + '；当前内容已保留', 'err');
        return { ok: false, errorCode: r.errorCode || 'READ_FAILED' };
      }
      tab.content = r.content; tab.encoding = r.encoding || encoding; tab.diskVersion = r.version;
      // 记住「从磁盘读进来时本来就有内容」：保存前的空内容保护据此判断
      // 「是不是把有内容的文件清空了」（见 saveSnapshot 里的 EMPTY_GUARD）。
      tab.__hadContent = String(r.content || '').trim() !== ''; tab.__loadRevision = tab.editRevision;
      tab.textFormat = r.textFormat || { encoding: tab.encoding, bom: false };
      tab.eol = r.textFormat && r.textFormat.eol;
      tab.error = null; tab.binary = false; tab.saveError = null; tab.saveErrorCode = null;
      tab.editRevision++; tab.savedRevision = tab.editRevision;
      tab.cmState = null; tab.ta = null;
      if (tab.mode === 'error') tab.mode = isDrawio(tab.name) ? 'drawio' : MD_EXTS.has(extOf(tab.name)) ? 'source' : 'edit';
      if (tab === currentTab()) {
        // renderView会保存旧state；重新解码必须丢弃绑定旧正文的历史，再重建。
        if (cmApi && cmApi.__tab === tab) { cmApi.destroy(); cmApi = null; }
        renderView();
      }
      syncPaneDocument(tab);renderTabs(); updateFormatStatus(tab);
      return { ok: true };
    } catch (e) {
      MI.toast('重新打开失败: ' + String(e.message || e) + '；当前内容已保留', 'err');
      return { ok: false, errorCode: 'READ_FAILED' };
    } finally { if (sequence === tab.formatRead) tab.formatBusy = false; }
  }
  function showEncoding() {
    const tab = currentTab();
    if (!tab || tab.tooLarge || tab.mode == null || IMG_EXTS.has(extOf(tab.name)) || MEDIA_EXTS.has(extOf(tab.name)) || OFFICE_EXTS.has(extOf(tab.name))) return;
    const path = tab.path, revision = tab.editRevision, box = document.createElement('div');
    const fileName = tab.name || String(path || '').split(/[\\/]/).pop() || path;
    box.className = 'encoding-dialog'; box.dataset.selfEsc = '1';
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', '文件编码');
    box.innerHTML = '<div class="m-head"><span class="encoding-head-title"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2.5h6l3 3v8h-9z"/><path d="M9.5 2.5v3h3M5.8 9.2h4.4M5.8 11.4h2.8"/></svg>文件编码</span><button type="button" class="x encoding-close" aria-label="关闭"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>'
      + '<div class="m-body">'
      + '<div class="encoding-target"><div class="encoding-target-meta"><div class="encoding-filename"></div><div class="encoding-file"></div></div><span class="encoding-current"></span></div>'
      + '<div class="encoding-controls">'
      + '<label class="encoding-field"><span class="encoding-label">目标编码</span><select class="encoding-choice"><option value="utf8">UTF-8</option><option value="utf16le">UTF-16LE</option><option value="utf16be">UTF-16BE</option><option value="gbk">GBK</option></select></label>'
      + '<label class="encoding-bom"><input type="checkbox"><span>保留 BOM</span></label>'
      + '</div>'
      + '<p class="encoding-note"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.6"/><path d="M8 7.3v3.5"/><circle cx="8" cy="5.1" r=".6" fill="currentColor" stroke="none"/></svg><span>以指定编码保存会转换当前内存正文；重新打开仅读取磁盘（需先保存未保存修改）；GBK 无法表示的字符会拒绝写入。</span></p></div>'
      + '<div class="m-foot"><button class="tb-btn m-cancel">取消</button><button class="tb-btn encoding-reopen">按此编码重新打开</button><button class="tb-btn m-ok encoding-save">以此编码保存</button></div>';
    box.querySelector('.encoding-filename').textContent = fileName;
    const fileEl = box.querySelector('.encoding-file');
    fileEl.textContent = path;
    fileEl.title = path;
    box.querySelector('.encoding-current').textContent = '当前：' + formatLabel(tab);
    const choice = box.querySelector('select'), checkbox = box.querySelector('input');
    choice.value = tab.encoding || 'utf8'; checkbox.checked = !!tab.textFormat?.bom;
    const sync = () => { checkbox.disabled = choice.value === 'gbk'; if (checkbox.disabled) checkbox.checked = false; };
    choice.onchange = sync; sync();
    box.querySelector('.encoding-save').disabled = tab.content == null || tab.binary;
    const origin = document.activeElement;
    Modal.show(box);
    const finish = () => { if (Modal.stack[Modal.stack.length - 1] === box) Modal.hide(); if (origin && origin.isConnected) origin.focus(); };
    const action = (run) => {
      if (!validFormatTarget(tab, path, revision)) { finish(); MI.toast('文档已变化，请重新打开文件编码面板', 'err'); return; }
      const encoding = choice.value, bom = checkbox.checked;
      finish(); run(encoding, bom);
    };
    box.querySelector('.m-cancel').onclick = finish; box.querySelector('.encoding-close').onclick = finish;
    box.querySelector('.encoding-save').onclick = () => action((encoding, bom) => saveWithEncoding(encoding, bom, tab));
    box.querySelector('.encoding-reopen').onclick = () => action((encoding) => reopenWithEncoding(encoding, tab));
    box.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(); }
      if (e.key === 'Tab') {
        const controls = [...box.querySelectorAll('button,select,input')].filter((el) => !el.disabled);
        const index = controls.indexOf(document.activeElement);
        if (e.shiftKey && index <= 0 || !e.shiftKey && index === controls.length - 1) {
          e.preventDefault(); controls[e.shiftKey ? controls.length - 1 : 0].focus();
        }
      }
    });
    box.querySelector('.m-cancel').focus();
  }

  async function saveCopy(tab = currentTab()) {
    if (!tab || tab.content == null || tab.binary || tab.tooLarge) return { ok: false, errorCode: 'NO_CONTENT' };
    const path = tab.path, revision = tab.editRevision, content = tab.content, format = { ...tab.textFormat };
    try {
      const dest = await window.myIDE.fs.pickSave('另存副本', path);
      if (!dest) return { ok: false, errorCode: 'CANCELLED' };
      if (!validFormatTarget(tab, path, revision)) return { ok: false, errorCode: 'STALE_COPY' };
      if (dest.replace(/\\/g, '/').toLowerCase() === path.replace(/\\/g, '/').toLowerCase()) {
        MI.toast('请选择其他路径；原文件请通过比较后的覆盖操作保存', 'err');
        return { ok: false, errorCode: 'SAME_PATH' };
      }
      const observed = await window.myIDE.fs.fileVersion(dest);
      if (!observed || observed.error || !observed.version) throw Error(observed?.error || '不能读取目标版本');
      if (tab.diskVersion && observed.version.target.toLowerCase() === tab.diskVersion.target.toLowerCase()) {
        MI.toast('所选路径指向原文件，请选择其他路径', 'err');
        return { ok: false, errorCode: 'SAME_PATH' };
      }
      if (!observed.absent) {
        const yes = await Modal.confirm('覆盖副本目标', '所选文件已经存在。确定用本次正文替换此目标吗？');
        if (!yes) return { ok: false, errorCode: 'CANCELLED' };
      }
      if (!validFormatTarget(tab, path, revision)) return { ok: false, errorCode: 'STALE_COPY' };
      const r = await window.myIDE.fs.writeFile(dest, content, format, { expectedVersion: observed.version });
      if (!r || !r.ok) throw Error(r?.error || '副本未保存');
      MI.toast('副本已保存：' + dest + '；原文件的修改仍未保存', 'ok');
      return { ok: true, path: dest, savedRevision: revision };
    } catch (e) {
      MI.toast('另存副本失败：' + String(e.message || e) + '；当前输入已保留', 'err');
      return { ok: false, errorCode: 'COPY_FAILED' };
    }
  }
  async function showSaveRecovery(tab = currentTab()) {
    if (!tab || tab.content == null) return;
    const path = tab.path, revision = tab.editRevision, content = tab.content;
    const sequence = tab.recoveryRead = (tab.recoveryRead || 0) + 1;
    let disk;
    try { disk = await window.myIDE.fs.readFile(path, tab.textFormat?.detection === 'selected' ? tab.encoding : undefined); }
    catch (e) { disk = { error: String(e.message || e) }; }
    disk ||= { error: '读取磁盘未返回结果' };
    if (!validFormatTarget(tab, path, revision) || sequence !== tab.recoveryRead) { MI.toast('文档已变化，请重新比较', 'err'); return; }
    const box = document.createElement('div'); box.className = 'save-recovery'; box.dataset.selfEsc = '1';
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', '保存恢复');
    box.innerHTML = '<div class="m-head">保存恢复<button type="button" class="x" aria-label="关闭"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div><div class="m-body"><div class="save-recovery-path"></div><p class="save-recovery-note"></p>'
      + '<div class="save-compare"><section><h3>当前输入（未保存）</h3><pre class="save-memory"></pre></section><section><h3>磁盘版本（只读）</h3><pre class="save-disk"></pre></section></div></div>'
      + '<div class="m-foot"><button class="tb-btn m-cancel">保留并关闭</button><button class="tb-btn save-copy">另存副本…</button><button class="tb-btn save-overwrite">用当前输入覆盖此磁盘版本</button></div>';
    box.querySelector('.save-recovery-path').textContent = path;
    box.querySelector('.save-recovery-note').textContent = '比较不会修改文件。覆盖仅针对这里读取到的磁盘版本；磁盘再次变化会拒绝保存。';
    box.querySelector('.save-memory').textContent = content;
    box.querySelector('.save-disk').textContent = disk.content ?? (disk.version?.absent ? '文件已被移除' : disk.error || '磁盘不是可比较文本');
    box.querySelector('.save-overwrite').disabled = !disk.version || disk.binary || disk.tooLarge;
    const origin = document.activeElement;
    const finish = () => { if (Modal.stack.at(-1) === box) Modal.hide(); if (origin?.isConnected) origin.focus(); };
    Modal.show(box);
    box.querySelector('.x').onclick = finish;
    box.querySelector('.m-cancel').onclick = finish;
    box.querySelector('.save-copy').onclick = () => {
      if (!validFormatTarget(tab, path, revision)) { finish(); MI.toast('输入或路径已变化，请重新比较', 'err'); return; }
      finish(); saveCopy(tab);
    };
    box.querySelector('.save-overwrite').onclick = () => {
      if (!validFormatTarget(tab, path, revision)) { finish(); MI.toast('输入或路径已变化，请重新比较', 'err'); return; }
      finish(); saveSnapshot(tab, false, disk.version);
    };
    box.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229 || Modal.stack.at(-1) !== box) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(); }
      if (e.key === 'Tab') {
        const controls = [...box.querySelectorAll('button')].filter((el) => !el.disabled), index = controls.indexOf(document.activeElement);
        if (e.shiftKey && index <= 0 || !e.shiftKey && index === controls.length - 1) { e.preventDefault(); controls[e.shiftKey ? controls.length - 1 : 0].focus(); }
      }
    });
    box.querySelector('.m-cancel').focus();
  }

  const TEXT_EXTS = new Set(['txt', 'log', 'ini', 'cfg', 'conf', 'env', 'gitignore', 'yml', 'yaml', 'toml', 'xml', 'bat', 'cmd', 'sh', 'ps1', 'sql', 'csv', 'tsv', 'properties', 'lock']);
  const CODE_EXTS = new Set(['js', 'mjs', 'cjs', 'ts', 'jsx', 'tsx', 'json', 'css', 'scss', 'less', 'html', 'htm', 'py', 'java', 'c', 'h', 'cpp', 'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'swift', 'kt', 'scala', 'vue', 'svelte']);
  const PREVIEW_EXTS = new Set(['md', 'markdown', 'html', 'htm', 'csv', 'json']);
  const IMG_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'pdf']);
  const MEDIA_EXTS = new Set(['mp4', 'webm', 'ogv', 'm4v', 'mkv', 'mov', 'mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac']);
  const MD_EXTS = new Set(['md', 'markdown']);
  const OFFICE_EXTS = new Set(['docx', 'xlsx', 'pptx']); // Office 新格式：只读预览（二进制解析交给渲染器）
  const OFFICE_OLD_EXTS = new Set(['doc', 'xls', 'ppt']); // 老版二进制格式：前端无法解析

  // 最近打开记录（快速打开面板用）
  const RECENT_KEY = 'myide-recent';
  function recordRecent(path) {
    try {
      const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      const rest = list.filter((x) => x.path !== path);
      rest.unshift({ path, ts: Date.now() });
      localStorage.setItem(RECENT_KEY, JSON.stringify(rest.slice(0, 10)));
    } catch {}
  }
  function recentFiles() {
    try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; }
  }

  function openFile(path, options = {}) {return navigateTo({path},options);}
  async function navigateTo(location,options={}) {
    window.App?.setEditorCollapsed?.(false);
    if(location.hit)return navigateToHit(location.hit,options);
    if(location.saved)return restoreLocation(location.saved,options.isCurrent,options.origin,options.source);
    const path=location.path;
    if(options.history===false)return openFileRaw(path,options);
    const ticket=NavigationHistory.begin();
    if(location.line!=null&&(currentTab()?.id!==location.documentId||currentTab()?.editRevision!==location.revision))return {ok:false,error:'章节所属文档已变化，请重新打开大纲'};
    const opened=await openFileRaw(path,options);if(opened?.ok===false||opened?.stale)return opened;
    const tab=currentTab();if(tab&&tab.mode==null&&tab.loadPromise)await tab.loadPromise;
    if(DocumentPaths.key(tab?.path)!==DocumentPaths.key(path))return {ok:false,error:'目标文档已变化'};
    if(location.line!=null){
      const fail=error=>{NavigationHistory.failed(ticket,error);MI.toast(error,'err');return {ok:false,error};};
      if(tab.id!==location.documentId||tab.editRevision!==location.revision)return fail('章节所属文档已变化，请重新打开大纲');
      if(cmApi?.__tab===tab&&cmApi.view?.dom.isConnected){
        if(!Number.isSafeInteger(location.line)||location.line<1||location.line>cmApi.view.state.doc.lines)return fail('原章节位置已过期');
        const from=location.offset??cmApi.view.state.doc.line(location.line).from;
        if(!Number.isSafeInteger(from)||from<0||from>cmApi.view.state.doc.length)return fail('原结构位置已过期');
        const markdown=MD_EXTS.has(extOf(tab.name));
        cmApi.view.dispatch({
          selection:{anchor:from},
          effects:markdown ? CM6.View.EditorView.scrollIntoView(from,{y:'start',yMargin:12}) : [],
          scrollIntoView:!markdown,
        });
        cmApi.focus();
      }else{
        const split=tab.mode==='split'?viewer.querySelector('.md-split-preview'):null;
        const md=(split||viewer).querySelector('.md-view');
        const target=md?.querySelectorAll('h1,h2,h3,h4,h5,h6')[location.headingIndex];
        if(!target)return fail('当前视图无法定位原章节');
        const scroller=split||md;
        scroller.scrollTop+=target.getBoundingClientRect().top-scroller.getBoundingClientRect().top-12;
        target.style.outline='2px solid var(--accent)';
        setTimeout(()=>{target.style.outline='';},1500);
      }
    }
    NavigationHistory.finish(ticket,captureLocation());return tab?.error?{ok:false,error:tab.error}:{ok:true};
  }
  async function openFileRaw(path, options = {}) {
    if(paneLayout?.visible&&(options.reader||window.Reader?.archive(path)))collapsePanes(activePane,true);
    const existing=tabs.find(tab=>DocumentPaths.key(tab.path)===DocumentPaths.key(path));
    if(!existing&&pendingPreview?.isCurrent()&&!pendingPreview.settled&&DocumentPaths.key(pendingPreview.path)===DocumentPaths.key(path)){
      if(options.intent!=='browse')pendingPreview.keep=true;return pendingPreview.promise;
    }
    if(options.intent==='browse'&&previewEnabled()&&!existing&&!options.reader&&!isDrawio(path)&&!window.Reader?.archive(path))return openPreviewFile(path,options);
    previewSequence++;previewFeedback='';
    if(pathBusy(path)){MI.toast('路径迁移正在进行，请完成后再打开', 'err');return;}
    // 占据主区的工具窗口（浏览器 / 任务依赖图）会盖住编辑区：打开文件先让位（PyCharm 式）
    // 注意只限真正挡编辑区的工具：log 是底部停靠不挡，db 是既有行为不动。
    // remote 必须在这个名单里：它是 position:absolute; inset:0; z-index:40，
    // 不让位就会整块盖住编辑器 —— 用户点「编辑远程文件」后只看得到远程面板，
    // 以为编辑没打开（实测截图就是这个现象）。
    if (window.App) {
      const tool = App.getTool();
      if (tool === 'browser' || tool === 'clipboard' || tool === 'quick-launch' || tool === 'bookshelf' || tool === 'remote') App.backToEditor();
    }
    recordRecent(path);
    const name = path.split(/[\\/]/).pop();
    const i = tabs.findIndex((t) => DocumentPaths.key(t.path) === DocumentPaths.key(path));
    if (i >= 0) {
      const target=tabs[i],rootAtOpen=window.App?.root;
      if(options.reader&&!target.reader){
        if(target.dirty||target.formatBusy||saveQueues.has(DocumentPaths.key(target.path))){MI.toast('请先保存 TXT，再切换阅读模式','err');return;}
        target.reader=true;target.binary=true;target.mode=null;target.content=null;target.cmState=null;if(target===currentTab())renderView();
        target.loadPromise=loadTab(target);await target.loadPromise;
        if(!tabs.includes(target)||window.App?.root!==rootAtOpen)return;
      }
      if(options.intent!=='browse')keepTab(target);
      if(options.focusRequest)navigationFocus.set(target.id,options.focusRequest);
      if(target!==currentTab())activate(tabs.indexOf(target),{history:false});else renderTabActions();
      // 已打开的标签也要同步树高亮（否则高亮不切换）
      if (window.Tree&&options.reveal!==false) Tree.reveal(path);
      return;
    }
    const tab = { id: ++nextTabId, editRevision: 0, savedRevision: 0, path, name, retention:'regular', dirty: false, content: null, mode: null, error: null, tooLarge: false, binary: false, encoding: 'utf8' };
    tab.reader=options.reader===true||!!window.Reader?.archive(path);
    if(options.focusRequest)navigationFocus.set(tab.id,options.focusRequest);
    tabs.push(tab);
    renderTabs();
    activate(tabs.length - 1,{history:false});
    // 树定位（打开文件后展开目录链并高亮）
    if (window.Tree) Tree.reveal(path);
    tab.loadPromise = MI.perf('viewer.openFile ' + name, () => loadTab(tab), 500);
    await tab.loadPromise;
  }

  // 在中间主区以只读网格标签页打开文件夹（支持分屏、面包屑下钻、多标签共存与复用同步）
  async function openDir(dirPath, options = {}) {
    if (typeof dirPath !== 'string' || !dirPath.trim()) return null;
    if (window.App) {
      const tool = App.getTool();
      if (tool === 'browser' || tool === 'clipboard' || tool === 'quick-launch' || tool === 'bookshelf' || tool === 'remote') App.backToEditor();
    }
    const clean = dirPath.replace(/[\\/]+$/, '') || dirPath;
    const key = DocumentPaths.key(clean);
    const highlightPath = typeof options.highlightPath === 'string' ? options.highlightPath : '';
    if (!options.newTab) {
      const existing = tabs.find(t => t.dir && DocumentPaths.key(t.path) === key);
      if (existing) {
        if (highlightPath) existing.pendingHighlight = highlightPath;
        if (existing !== currentTab()) activate(tabs.indexOf(existing), { history: false });
        else { renderTabs(); window.DirGrid?.refreshVisible?.(); }
        if (highlightPath) window.DirGrid?.highlightPath?.(existing, highlightPath);
        return existing;
      }
      if (options.reuseDirTab) {
        const reusable = [...tabs].reverse().find(t => t.dir);
        if (reusable) {
          reusable.path = clean;
          reusable.name = clean.split(/[\\/]/).pop() || clean;
          if (reusable.dirState) {
            reusable.dirState.currentDir = clean;
            reusable.dirState.selected?.clear?.();
            reusable.dirState.lastKey = '';
          }
          if (highlightPath) reusable.pendingHighlight = highlightPath;
          if (reusable !== currentTab()) activate(tabs.indexOf(reusable), { history: false });
          else { renderTabs(); window.DirGrid?.navigateTo?.(reusable, clean, highlightPath); }
          return reusable;
        }
      }
    }
    const name = clean.split(/[\\/]/).pop() || clean;
    const tab = {
      id: ++nextTabId, editRevision: 0, savedRevision: 0,
      path: clean, name, dir: true, retention: 'regular',
      dirty: false, content: '', mode: 'dir', error: null,
      tooLarge: false, binary: true, encoding: 'utf8',
      pendingHighlight: highlightPath || '',
    };
    tabs.push(tab);
    renderTabs();
    activate(tabs.length - 1, { history: false });
    return tab;
  }
  function syncTabMeta(tab) {
    if (!tab || !tabs.includes(tab)) return;
    renderTabs();
    if (tab === currentTab()) {
      renderTabActions();
      if (window.App) App.updateStatusbar({ file: tab.path, selectedChars: 0, lines: 0, encoding: '网格', encodingEnabled: false, eol: '' });
    }
  }

  function openPreviewFile(path,options){
    const request={path,keep:false,sequence:++previewSequence},root=App.root,source=currentTab();
    const snapshot=source&&{id:source.id,path:source.path,generation:source.pathGeneration||0,revision:source.editRevision,content:source.content,mode:source.mode};
    const stable=()=>previewSequence===request.sequence&&DocumentPaths.key(App.root)===DocumentPaths.key(root)&&currentTab()===source&&!Modal.stack.length&&!pathBusy(path)
      &&(!source||source.id===snapshot.id&&source.path===snapshot.path&&(source.pathGeneration||0)===snapshot.generation&&source.editRevision===snapshot.revision&&source.content===snapshot.content&&source.mode===snapshot.mode);
    request.isCurrent=stable;
    const note=message=>{if(previewSequence===request.sequence&&DocumentPaths.key(App.root)===DocumentPaths.key(root)){previewFeedback=message;renderTabActions();}};
    const fail=error=>{note('预览未打开：'+path+'；'+error+'。原标签已保留，可重试');return {ok:false,error};};
    let stage=null,prepared=null;
    request.promise=(async()=>{
      try{
        note('正在读取预览：'+path+'；原标签保持可用');
        if(!stable())return {stale:true};
        const observed=await window.myIDE.fs.fileVersion(path);if(!stable())return {stale:true};
        if(observed.errorCode==='TOO_LARGE'&&/\.html?$/i.test(path)){
          // 超大HTML没有可编辑文本快照，不能借临时槽替换旧文档；保留为独立只读页面。
          request.settled=true;if(pendingPreview===request)pendingPreview=null;
          await openFileRaw(path,{...options,intent:'regular'});return {ok:true};
        }
        if(observed.error||!observed.version||observed.absent||observed.version.absent)return fail(observed.error||'文件不存在');
        const candidate={id:++nextTabId,editRevision:0,savedRevision:0,path,name:path.split(/[\\/]/).pop(),dirty:false,content:null,mode:null,error:null,tooLarge:false,binary:false,encoding:'utf8',retention:'preview'};
        await loadTab(candidate,true);if(!stable())return {stale:true};
        if(candidate.error||candidate.mode==='error'||candidate.mode==null)return fail(candidate.error||'文件格式或大小不支持预览');
        const binaryPreview=IMG_EXTS.has(extOf(candidate.name))||MEDIA_EXTS.has(extOf(candidate.name))||OFFICE_EXTS.has(extOf(candidate.name));
        if(binaryPreview){
          const read=await window.myIDE.fs.readBuffer(path);if(!stable())return {stale:true};
          if(read.error||read.tooLarge||!read.buffer)return fail(read.error||'二进制预览超过50MB或无法读取');
          // XLSX解析库会把任意字节当成CSV；扩展名为新Office格式时先要求真实ZIP容器。
          const bytes=new Uint8Array(read.buffer);
          if(OFFICE_EXTS.has(extOf(candidate.name))&&(bytes[0]!==0x50||bytes[1]!==0x4b||bytes[2]!==3||bytes[3]!==4))return fail('Office文件容器无效');
          const fn=MI.renderFor(candidate);if(!fn)return fail('没有可用的预览器');
          if(extOf(candidate.name)==='pdf'&&String.fromCharCode(...new Uint8Array(read.buffer).slice(0,5))!=='%PDF-')return fail('PDF文件头无效');
          prepared=fn({...candidate,buffer:read.buffer});if(!(prepared instanceof HTMLElement))return fail('预览器没有返回有效视图');
          // Office布局依赖真实宽度；候选放在不可交互的离屏容器，成功后搬同一个节点。
          stage=document.createElement('div');stage.className='preview-staging';stage.setAttribute('inert','');stage.setAttribute('aria-hidden','true');stage.style.width=Math.max(320,viewer.clientWidth)+'px';stage.appendChild(prepared);document.body.appendChild(stage);
          let ready=prepared.previewReady;
          const media=prepared.querySelector('video,audio'),img=prepared.querySelector('img');
          if(!ready&&(media||img))ready=new Promise(resolve=>{
            const target=media||img,done=()=>resolve({ok:true}),bad=()=>resolve({ok:false,error:'图片或媒体无法解码'});
            if(img?.complete&&img.naturalWidth>0||media?.readyState>=1)return done();
            target.addEventListener(media?'loadedmetadata':'load',done,{once:true});target.addEventListener('error',bad,{once:true});
            if(img?.complete&&img.naturalWidth===0)return bad();if(media){media.preload='metadata';media.load();}
          });
          if(ready){let timer;const result=await Promise.race([ready,new Promise(resolve=>{timer=setTimeout(()=>resolve({ok:false,error:'预览加载超时'}),30000);})]);clearTimeout(timer);if(!stable())return {stale:true};if(!result?.ok)return fail(result?.error||'预览解析失败');}
          candidate.diskVersion=observed.version;candidate.preparedPreview=prepared;
        }else if(!sameFileVersion(candidate.diskVersion,observed.version))return fail('读取期间文件已变化');
        const latest=await window.myIDE.fs.fileVersion(path);if(!stable())return {stale:true};
        if(latest.error||!sameFileVersion(observed.version,latest.version))return fail(latest.error||'预览加载期间文件已变化');
        if(tabs.some(tab=>DocumentPaths.key(tab.path)===DocumentPaths.key(path)))return {stale:true};
        const old=tabs.find(tab=>tab.retention==='preview');let replace=false;
        const replaceable=()=>old&&tabs.includes(old)&&old.retention==='preview'&&!request.keep&&!old.dirty&&!old.pinned&&!old.error&&old.mode!=null&&!old.formatBusy&&!old.saveError&&!closePending.has(old.id)&&!pathBusy(old.path)&&!saveQueues.has(DocumentPaths.key(old.path));
        if(old&&!request.keep){
          replace=replaceable();
          if(replace){const disk=await window.myIDE.fs.fileVersion(old.path);if(!stable())return {stale:true};replace=replaceable()&&!disk.error&&sameFileVersion(disk.version,old.diskVersion);}
        }
        if(!stable())return {stale:true};
        if(request.keep)candidate.retention='regular';
        else if(old&&!replace)old.retention='regular';
        if(replace)tabs.splice(tabs.indexOf(old),1,candidate);else tabs.push(candidate);
        if(options.focusRequest)navigationFocus.set(candidate.id,options.focusRequest);
        prepared=null;stage?.remove();stage=null;previewFeedback='';
        const tool=App.getTool();if(tool==='browser'||tool==='clipboard'||tool==='quick-launch'||tool==='bookshelf'||tool==='remote')App.backToEditor();
        activate(tabs.indexOf(candidate),{history:false});recordRecent(path);if(options.reveal!==false)window.Tree?.reveal(path);return {ok:true};
      }catch(e){return fail(String(e.message||e));}
      finally{request.settled=true;if(previewSequence===request.sequence&&!stable())note('预览已取消：'+path+'；当前文档或弹窗已变化，原标签已保留');if(prepared){for(const media of prepared.querySelectorAll('video,audio')){media.pause();media.removeAttribute('src');media.load();}prepared.previewDispose?.();}stage?.remove();if(pendingPreview===request)pendingPreview=null;}
    })();pendingPreview=request;return request.promise;
  }

  async function loadTab(tab, detached=false) {
    if(tab.dir){
      tab.binary=true;tab.content='';tab.mode='dir';tab.error=null;
      if(!detached)renderTabs();if(tab===currentTab())renderView();else renderVisibleTab(tab);return;
    }
    if(tab.reader||window.Reader?.archive(tab.path)){
      tab.reader=true;tab.binary=true;tab.content='';tab.mode='reader';
      try{await Reader.load(tab);}catch(e){tab.error=e.message;}
      if(!detached)renderTabs();if(tab===currentTab())renderView();else renderVisibleTab(tab);return;
    }
    // 图片 / 音视频 / Office 新格式：二进制无需读取文本，直接走预览渲染器
    if (IMG_EXTS.has(extOf(tab.name)) || MEDIA_EXTS.has(extOf(tab.name)) || OFFICE_EXTS.has(extOf(tab.name))) {
      tab.content = '';
      tab.mode = 'preview';
      if(!detached)renderTabs();
      if(tab===currentTab())renderView();else renderVisibleTab(tab);
      return;
    }
    // 老版 Office（.doc/.xls/.ppt）：前端无法解析 → 错误视图 + 系统默认程序打开
    if (OFFICE_OLD_EXTS.has(extOf(tab.name))) {
      tab.content = '';
      tab.binary = true;
      tab.officeOld = true;
      tab.mode = 'error';
      if(!detached)renderTabs();
      if(tab===currentTab())renderView();else renderVisibleTab(tab);
      return;
    }
    const readPath = tab.path, generation = tab.pathGeneration || 0;
    let r;
    try { r = await window.myIDE.fs.readFile(readPath); }
    catch(e) { r={error:String(e?.message||e||'读取文件失败')}; }
    if (!detached&&!tabs.includes(tab)) return;
    if (tab.path !== readPath || (tab.pathGeneration || 0) !== generation) return tab.mode == null ? loadTab(tab) : undefined;
    tab.size=r.size;tab.htmlDiskPreview=false;tab.tooLarge=false;tab.binary=false;
    if (r.error) { tab.error = r.error; tab.mode = 'error'; }
    else if (r.tooLarge && /\.html?$/i.test(tab.name)) { tab.htmlDiskPreview=true;tab.content=null;tab.mode='preview';tab.error=null;tab.diskVersion=null; }
    else if (r.tooLarge) { tab.tooLarge = true; tab.mode = 'error'; }
    else if (r.binary) { tab.binary = true; tab.mode = 'error'; }
    else {
      tab.content = r.content;
      // 同 loadTab：记录「读进来时是否有内容」，供保存前的空内容保护判断
      tab.__hadContent = String(r.content || '').trim() !== ''; tab.__loadRevision = tab.editRevision;
      tab.diskVersion = r.version;
      tab.encoding = r.encoding || 'utf8';
      tab.textFormat = r.textFormat || { encoding: tab.encoding, bom: tab.encoding.startsWith('utf16') };
      tab.eol = r.textFormat ? r.textFormat.eol : r.content && r.content.includes('\r\n') ? 'CRLF' : null;
      tab.mode = defaultTextMode(tab.name);
    }
    if(!detached)renderTabs();
    if(tab===currentTab())renderView();else renderVisibleTab(tab);
  }

  function activate(i,options={}) {
    if(options.history===false)return activateRaw(i);
    const ticket=NavigationHistory.begin(),target=tabs[i];activateRaw(i);
    if(target&&target.mode==null&&target.loadPromise)return target.loadPromise.then(()=>{if(currentTab()===target)NavigationHistory.finish(ticket,captureLocation());});
    NavigationHistory.finish(ticket,captureLocation());
  }
  function activateRaw(i) {
    const target = tabs[i];
    if (!target) return;
    if(target.reader&&paneLayout?.visible)collapsePanes(activePane,true);
    if (['browser','clipboard','quick-launch','bookshelf','remote'].includes(window.App?.getTool())) App.backToEditor();
    previewSequence++;previewFeedback='';
    const otherDrawioPane = isDrawio(target.name) && paneLayout?.groups.find(group => group !== activePane && group.tabId === target.id);
    if (otherDrawioPane) {
      focusPane(otherDrawioPane);
      revealTab(target.id);
      return;
    }
    storePane();
    const owner=paneFor(target);
    if(paneLayout?.visible&&!activePane.tabIds.includes(target.id))activePane.tabIds.push(target.id);
    if(activePane.modes.has(target.id)&&target.mode!=null&&target.mode!=='error')target.mode=activePane.modes.get(target.id);
    activeTabId = target.id;
    focusedTabId=target.id;
    renderTabs();
    renderView();
    revealTab(target.id);
    // 状态栏文件大小：切文件后重新 stat（异步，不阻塞切换）
    refreshFileSize(target);
    // 通知 AI 面板「当前在看哪个文件」：面板据此自动把这份文档带进上下文
    try { if (window.AiPanel && AiPanel.followActive) AiPanel.followActive(); } catch {}
    // 会话恢复的浏览位置：编辑器渲染完成后跳到上次光标行
    const t = target;
    if (t && t.lazy) {
      // 懒恢复标签首次切入才读盘（会话恢复只登记，切换项目不再逐个打开全部文件）
      t.lazy = false;
      t.loadPromise = loadTab(t).then(async () => {
        if (t === currentTab()) await restoreSessionPosition(t);
      });
      return; // 内容未载入（renderView 对 mode=null 直接返回）→ 常规跳行等加载完成
    }
    if (t)restoreSessionPosition(t);
  }
  async function restoreSessionPosition(tab) {
    if(!tab.restoreLine&&tab.restoreScrollTop==null)return;
    const top=tab.restoreScrollTop,root=window.App?.root,revision=tab.editRevision;
    if(tab.restoreLine)revealLine(tab.restoreLine);
    delete tab.restoreLine;delete tab.restoreScrollTop;
    if(top==null)return;
    const valid=()=>tab===currentTab()&&window.App?.root===root&&tab.editRevision===revision;
    const apply=()=>{if(!valid())return;const {primary}=locationScrollers(tab);if(primary){primary.scrollTop=top;tab.scrollTop=primary.scrollTop;}};
    apply();
    // 光标恢复和CM挂载测量都可能滚动视口；布局结算后还原用户离开时的位置。
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{apply();resolve();})));
  }

  // 会话懒恢复：只登记标签条（不读盘不建编辑器），激活时才真正加载。
  // 切换项目恢复会话用：旧实现逐个 openFile（读盘+建编辑器），标签多时切换卡数秒
  function addLazyTab(path, opts) {
    if(pathBusy(path))return;
    const existing=tabs.find(t=>DocumentPaths.key(t.path)===DocumentPaths.key(path));if(existing){if(opts?.pinned===true)setPinned(existing,true);return;}
    const name = path.split(/[\\/]/).pop();
    const tab = { id: ++nextTabId, editRevision: 0, savedRevision: 0, path, name, dirty: false, content: null, mode: null, error: null, tooLarge: false, binary: false, encoding: 'utf8', lazy: true };
    if (opts?.dir === true) { tab.dir = true; tab.binary = true; tab.content = ''; tab.mode = 'dir'; }
    tab.reader=opts?.reader===true||!!window.Reader?.archive(path);
    if (opts && opts.scrollTop) tab.scrollTop = opts.scrollTop;
    if(Number.isFinite(opts?.scrollTop)&&opts.scrollTop>=0)tab.restoreScrollTop=opts.scrollTop;
    if (opts && opts.line) tab.restoreLine = opts.line;
    tab.pinned=opts?.pinned===true;
    tab.retention=opts?.preview===true&&!tab.pinned?'preview':'regular';
    tabs.push(tab);
    orderPinned();
    renderTabs();
  }

  // 当前活动编辑器滚动到指定行（会话恢复用）
  function revealLine(n) {
    try {
      if (cmApi && cmApi.gotoLine) cmApi.gotoLine(n);
    } catch {}
  }

  // 搜索定位不猜预览DOM列，也不借旧CM操作新标签；调用方取消/换项目会使整个导航失效。
  async function navigateToHit(hit, options = {}) {
    const history=NavigationHistory.begin();
    const source=currentTab(),sourceRevision=source?.editRevision,sourceMode=source?.mode,sourcePath=source?.path,sourceGeneration=source?.pathGeneration||0;
    const root=window.App?.root,focusRequest={isCurrent:options.isCurrent||(()=>true),focusTarget:options.focusTarget};
    const valid=()=>focusRequest.isCurrent()&&DocumentPaths.key(root)===DocumentPaths.key(window.App?.root);
    const reject=(error,errorCode)=>({ok:false,error,errorCode});
    try {
      if(!valid())return {stale:true};
      if(!hit||!DocumentPaths.contains(root,hit.path)||!sameFileVersion(hit.version,hit.version))return reject('搜索位置不属于当前项目或没有有效版本','INVALID_LOCATION');
      if(pathBusy(hit.path))return reject('路径迁移正在进行，请完成后再定位','PATH_BUSY');
      const version=await window.myIDE.fs.fileVersion(hit.path);if(!valid())return {stale:true};
      if(version.error||!sameFileVersion(version.version,hit.version))return reject(version.error||'文件已改变，请重新搜索','VERSION_CONFLICT');
      const prior=tabs.find(tab=>DocumentPaths.key(tab.path)===DocumentPaths.key(hit.path));
      if(prior?.dirty)return reject('目标文件有未保存的输入，磁盘搜索位置已过期','DIRTY_DOCUMENT');
      // 先读取并验证候选，失败不先切走原页；已打开的标签仍按原身份复用。
      let candidate=prior;
      if(!candidate){candidate={id:++nextTabId,editRevision:0,savedRevision:0,path:hit.path,name:hit.path.split(/[\\/]/).pop(),retention:'regular',dirty:false,content:null,mode:null,error:null,encoding:'utf8'};await loadTab(candidate,true);}
      else if(candidate.mode==null){candidate.loadPromise ||= loadTab(candidate,true);await candidate.loadPromise;}
      if(!valid()||currentTab()!==source||source?.editRevision!==sourceRevision||source?.mode!==sourceMode||source?.path!==sourcePath||(source?.pathGeneration||0)!==sourceGeneration)return {stale:true};
      if(pathBusy(hit.path))return reject('路径迁移正在进行，请完成后再定位','PATH_BUSY');
      if(prior&&!tabs.includes(prior)||!prior&&tabs.some(tab=>DocumentPaths.key(tab.path)===DocumentPaths.key(hit.path)))return {stale:true};
      if(candidate.error||candidate.mode==null||candidate.content==null)return reject(candidate.error||'目标文件没有成功打开','READ_FAILED');
      if(candidate.dirty||!sameFileVersion(candidate.diskVersion,hit.version)||candidate.encoding!==hit.encoding||candidate.content.slice(hit.startOffset,hit.endOffset)!==hit.match)return reject('当前文档与搜索版本不一致，请重新搜索','VERSION_CONFLICT');
      if(candidate.mode==='preview'&&!options.allowSource){
        const markdown=MD_EXTS.has(extOf(candidate.name));
        const preview=markdown&&(candidate===source?viewer.querySelector('.md-view'):MI.renderFor(candidate)?.(candidate));
        if(!preview||!window.PreviewLocation?.locate(preview,hit.startOffset,hit.endOffset))return reject('命中位于不可见语法或不支持的预览中，可选择以源码定位','UNSUPPORTED_VIEW');
        if(candidate!==source)candidate.preparedPreview=preview;
      }
      if(!prior){tabs.push(candidate);renderTabs();}
      previewSequence++;previewFeedback='';
      // 搜索已完成这次懒读取，激活时再读会覆盖选区并抢走搜索焦点。
      candidate.lazy=false;delete candidate.restoreLine;
      if(window.App&&['browser','clipboard','quick-launch','bookshelf','remote'].includes(App.getTool()))App.backToEditor();
      recordRecent(candidate.path);navigationFocus.set(candidate.id,focusRequest);
      if(currentTab()!==candidate)activate(tabs.indexOf(candidate),{history:false});
      keepTab(candidate);if(window.Tree)Tree.reveal(candidate.path);
      if(!valid())return {stale:true};
      const tab=currentTab();if(DocumentPaths.key(tab?.path)!==DocumentPaths.key(hit.path))return reject('目标文件没有成功打开','NO_DOCUMENT');
      if(tab.loadPromise&&tab.mode==null)await tab.loadPromise;if(!valid()||currentTab()!==tab)return {stale:true};
      if(tab.error||tab.mode==null||tab.content==null)return reject(tab.error||'目标文件没有成功打开','READ_FAILED');
      if(tab.dirty||!sameFileVersion(tab.diskVersion,hit.version)||tab.encoding!==hit.encoding||tab.content.slice(hit.startOffset,hit.endOffset)!==hit.match)
        return reject('当前文档与搜索版本不一致，请重新搜索','VERSION_CONFLICT');
      if(options.allowSource&&tab.mode==='preview'&&!tab.binary&&!tab.tooLarge){
        tab.mode=MD_EXTS.has(extOf(tab.name))?'source':'edit';navigationFocus.set(tab.id,focusRequest);renderView();
      }
      if(tab.mode==='preview'&&MD_EXTS.has(extOf(tab.name))){
        const preview=viewer.querySelector('.md-view');
        if(preview&&window.PreviewLocation?.highlight(preview,hit.startOffset,hit.endOffset)){
          NavigationHistory.finish(history,captureLocation());return {ok:true,focus:()=>{if(currentTab()===tab&&preview.isConnected){preview.tabIndex=-1;preview.focus({preventScroll:true});}}};
        }
      }
      const cm=cmApi;
      if(cm?.__tab===tab&&cm.view?.dom.isConnected&&typeof cm.setCursor==='function'){
        if(hit.line>cm.view.state.doc.lines)return reject('文本位置已变化，请重新搜索','POSITION_CHANGED');
        const line=cm.view.state.doc.line(hit.line),from=line.from+hit.startColumn-1,to=line.from+hit.endColumn-1;
        if(to>line.to||cm.view.state.doc.sliceString(from,to)!==hit.match)return reject('文本位置已变化，请重新搜索','POSITION_CHANGED');
        cm.view.dispatch({selection:{anchor:from,head:to},scrollIntoView:true});
        NavigationHistory.finish(history,captureLocation());
        return {ok:true,focus:()=>{if(currentTab()===tab&&cmApi===cm&&cm.view.dom.isConnected)cm.focus();}};
      }
      const ta=tab.ta;
      if(ta?.isConnected&&viewer.contains(ta)){
        const lines=ta.value.split('\n'),line=lines[hit.line-1],from=lines.slice(0,hit.line-1).reduce((n,line)=>n+line.length+1,0)+hit.startColumn-1,to=from+hit.match.length;
        if(line==null||hit.endColumn-1>line.length||ta.value.slice(from,to)!==hit.match)return reject('文本位置已变化，请重新搜索','POSITION_CHANGED');
        ta.setSelectionRange(from,to);const height=parseFloat(getComputedStyle(ta).lineHeight)||parseFloat(getComputedStyle(ta).fontSize)*1.5;
        ta.scrollTop=Math.max(0,(hit.line-1)*height-ta.clientHeight/2);
        NavigationHistory.finish(history,captureLocation());
        return {ok:true,focus:()=>{if(currentTab()===tab&&tab.ta===ta&&ta.isConnected)ta.focus();}};
      }
      return reject('当前视图不支持精确文本定位，可选择以源码定位','UNSUPPORTED_VIEW');
    }catch(error){return valid()?reject(String(error?.message||error),'NAVIGATION_FAILED'):{stale:true};}
    finally{for(const [id,request] of navigationFocus)if(request===focusRequest)navigationFocus.delete(id);}
  }

  function locationScrollers(tab=currentTab()) {
    if(!tab||tab!==currentTab())return {};
    const primary=cmApi?.__tab===tab?cmApi.view.scrollDOM:tab.ta?.isConnected?tab.ta:viewer.querySelector('.md-view')||viewer.firstElementChild;
    const preview=tab.mode==='split'?viewer.querySelector('.md-split-preview'):null;
    return {primary,preview};
  }
  function captureLocation() {
    const tab=currentTab(),root=window.App?.root;
    if(!tab||!root||!DocumentPaths.contains(root,tab.path)||tab.mode==null||tab.mode==='error'||tab.error)return null;
    let selection=null;
    if(cmApi?.__tab===tab&&cmApi.view?.dom.isConnected){
      const current=cmApi.view.state.selection;if(current.ranges.length>64)return null;
      selection={ranges:current.ranges.map(range=>({anchor:range.anchor,head:range.head})),mainIndex:current.mainIndex};
    }else if(tab.ta?.isConnected)selection={ranges:[{anchor:tab.ta.selectionDirection==='backward'?tab.ta.selectionEnd:tab.ta.selectionStart,head:tab.ta.selectionDirection==='backward'?tab.ta.selectionStart:tab.ta.selectionEnd}],mainIndex:0};
    const {primary,preview}=locationScrollers(tab);let anchor=null;
    if(cmApi?.__tab===tab&&cmApi.view.dom.isConnected){try{const block=cmApi.view.lineBlockAtHeight(primary.scrollTop);anchor={offset:block.from,delta:primary.scrollTop-block.top};}catch{}}
    const previewAnchor=tab.mode==='preview'&&primary?.matches('.md-view')?window.PreviewLocation?.capture(primary):null;
    return {root,documentId:tab.id,path:tab.path,pathGeneration:tab.pathGeneration||0,revision:tab.editRevision,version:tab.diskVersion||null,dirty:tab.dirty,mode:tab.mode,selection,
      scroll:{top:primary?.scrollTop||0,left:primary?.scrollLeft||0,anchor,previewAnchor,previewTop:preview?.scrollTop||0,previewLeft:preview?.scrollLeft||0}};
  }
  async function restoreLocation(location,isCurrent,origin,source) {
    const fail=error=>({ok:false,error}),same=sameFileVersion;
    if(location.invalid)return fail(location.invalid);
    if(!DocumentPaths.contains(App.root,location.path)||DocumentPaths.key(App.root)!==DocumentPaths.key(location.root))return fail('原位置不属于当前项目');
    if(pathBusy(location.path))return fail('路径迁移正在进行，请完成后再返回或前进');
    const sourceValid=()=>{const current=captureLocation();return isCurrent()&&!!current&&!!source&&current.documentId===source.documentId&&current.revision===source.revision
      &&current.pathGeneration===source.pathGeneration&&current.mode===source.mode&&JSON.stringify(current.selection)===JSON.stringify(source.selection)
      &&(document.activeElement===origin||document.activeElement===document.body);};
    const version=await window.myIDE.fs.fileVersion(location.path);
    if(!sourceValid())return fail('当前位置已变化，导航未执行');
    if(version.error||version.absent||version.version?.absent)return fail(version.error||'原文件已删除，请重新选择文件');
    if(location.version&&!same(version.version,location.version))return fail('原文件已变化，位置已过期；请重新搜索或选择位置');
    let tab=tabs.find(tab=>tab.id===location.documentId);
    if(tab&&DocumentPaths.key(tab.path)!==DocumentPaths.key(location.path))return fail('原文档路径已变化，请重新选择位置');
    tab ||= tabs.find(tab=>DocumentPaths.key(tab.path)===DocumentPaths.key(location.path));
    if(location.dirty&&(!tab||tab.id!==location.documentId))return fail('原位置含未保存的输入，原标签已经关闭');
    if(tab&&tab.id===location.documentId&&tab.editRevision!==location.revision)return fail('原文档内容已变化，位置已过期');
    if(!tab){addLazyTab(location.path);tab=tabs.find(tab=>DocumentPaths.key(tab.path)===DocumentPaths.key(location.path));}
    if(!tab)return fail('原文件没有成功打开');
    if(tab.mode==='error'&&!tab.dirty&&!tab.binary&&!tab.tooLarge){tab.error=null;tab.mode=null;tab.loadPromise=null;}
    if(tab.mode==null){tab.lazy=false;tab.loadPromise ||= loadTab(tab);await tab.loadPromise;}
    if(!sourceValid())return fail('当前位置已变化，导航未执行');
    if(tab.error||tab.mode==null||tab.mode==='error')return fail(tab.error||'原文件没有成功打开');
    if(location.version&&!same(tab.diskVersion,location.version)||tab.id===location.documentId&&tab.editRevision!==location.revision)
      return fail('原文档与位置记录不一致，请重新选择位置');
    if(tab.dirty&&tab.id!==location.documentId)return fail('当前同名标签有未保存的输入，原位置已过期');
    const text=String(tab.content||'').replace(/\r\n?|\n/g,'\n'),ranges=location.selection?.ranges;
    if(ranges?.some(range=>!Number.isSafeInteger(range.anchor)||!Number.isSafeInteger(range.head)||range.anchor<0||range.head<0||range.anchor>text.length||range.head>text.length))return fail('原文本位置已过期');
    const markdown=/\.(md|markdown)$/i.test(tab.name),needsCm=['live','source'].includes(location.mode)||['edit','split'].includes(location.mode)&&!markdown;
    if(ranges&&(!['live','source','edit','split'].includes(location.mode)||needsCm&&(!window.CM6||!(markdown?window.MdEditor:window.CodeEditor))))return fail('当前视图无法恢复文本选区');
    const focusRequest={isCurrent,focusTarget:null};navigationFocus.set(tab.id,focusRequest);
    keepTab(tab);
    try{
      if(['live','source','split','edit','preview'].includes(location.mode))tab.mode=location.mode;
      activate(tabs.indexOf(tab),{history:false});
      const cm=cmApi?.__tab===tab?cmApi:null,ta=tab.ta;
      if(ranges){
        if(cm?.view?.dom.isConnected)cm.view.dispatch({selection:CM6.State.EditorSelection.create(ranges.map(range=>CM6.State.EditorSelection.range(range.anchor,range.head)),location.selection.mainIndex)});
        else if(ta?.isConnected){const range=ranges[0];ta.setSelectionRange(Math.min(range.anchor,range.head),Math.max(range.anchor,range.head),range.anchor>range.head?'backward':'forward');}
        else return fail('当前视图无法恢复文本选区');
      }
      const restoredRevision=tab.editRevision;
      const applyScroll=()=>{if(!isCurrent()||currentTab()!==tab||tab.editRevision!==restoredRevision)return;const {primary,preview}=locationScrollers(tab);
        let top=location.scroll.top;if(location.scroll.anchor&&cm?.view.dom.isConnected){try{top=cm.view.lineBlockAt(location.scroll.anchor.offset).top+location.scroll.anchor.delta;}catch{}}
        if(primary){primary.scrollTop=top;primary.scrollLeft=location.scroll.left;if(location.scroll.previewAnchor)window.PreviewLocation?.restore(primary,location.scroll.previewAnchor);}if(preview){preview.scrollTop=location.scroll.previewTop;preview.scrollLeft=location.scroll.previewLeft;}tab.scrollTop=primary?.scrollTop||top;};
      applyScroll();
      // CM挂载后的测量会重新约束滚动范围；等实际布局再恢复，而不是只写一个尚无高度的DOM。
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{applyScroll();resolve();})));
      if(!isCurrent()||currentTab()!==tab)return {stale:true};
      return {ok:true,focus:()=>{if(!isCurrent()||currentTab()!==tab||tab.editRevision!==restoredRevision||document.activeElement!==origin&&document.activeElement!==document.body)return;if(focusRequest.focusTarget?.isConnected)focusRequest.focusTarget.focus({preventScroll:true});else if(cm===cmApi&&cm?.view.dom.isConnected)cm.focus();else if(ta?.isConnected)ta.focus({preventScroll:true});else{viewer.tabIndex=-1;viewer.focus({preventScroll:true});}}};
    }finally{if(navigationFocus.get(tab.id)===focusRequest)navigationFocus.delete(tab.id);}
  }
  function mapTextChange(before,after) {
    before=String(before||'').replace(/\r\n?|\n/g,'\n');after=String(after||'').replace(/\r\n?|\n/g,'\n');
    let from=0,oldTo=before.length,newTo=after.length;while(from<oldTo&&from<newTo&&before[from]===after[from])from++;
    while(oldTo>from&&newTo>from&&before[oldTo-1]===after[newTo-1]){oldTo--;newTo--;}
    return (position,assoc)=>position<from?position:position>oldTo?position+newTo-oldTo:position===from&&assoc<0?from:newTo;
  }
  function scheduleEditorFocus(api,tab) {
    const request=navigationFocus.get(tab.id),origin=document.activeElement;
    setTimeout(()=>{
      if(cmApi!==api||currentTab()!==tab||!api.view?.dom.isConnected)return;
      if(request){if(request.isCurrent()&&request.focusTarget?.isConnected&&(document.activeElement===origin||document.activeElement===document.body))request.focusTarget.focus({preventScroll:true});return;}
      // 挂载后用户已经转到别处输入，迟到focus不得再抢回编辑器。
      if(document.activeElement===origin||document.activeElement===document.body)api.focus();
    },0);
  }

  const closePending = new Set();
  const closeDecisions = new Set();
  function closeTab(i) { const tab=tabs[i];return tab?closePaneTab(paneFor(tab),tab):requestClose([]); }
  async function requestClose(candidates) {
    const selected = [...new Set(candidates)].filter(t => tabs.includes(t));
    if (!selected.length || selected.some(t => closePending.has(t.id))) return false;
    const root = MI.activeRoot;
    const snapshots = selected.map(t => ({ t, path: t.path, generation: t.pathGeneration || 0, revision: t.editRevision, content: t.content, pinned:!!t.pinned }));
    const valid = () => MI.activeRoot === root && snapshots.every(s => tabs.includes(s.t) && s.t.path === s.path
      && (s.t.pathGeneration || 0) === s.generation && s.t.editRevision === s.revision && s.t.content === s.content && !!s.t.pinned===s.pinned);
    selected.forEach(t => closePending.add(t.id));
    try {
      const dirty = selected.filter(t => t.dirty);
      let choice = 'discard';
      if (dirty.length) {
        choice = await chooseClose(dirty);
      }
      if (choice === 'cancel') return false;
      if (!valid()) { MI.toast('文档或项目已变化，标签已保留，请重新关闭', 'err'); return false; }
      if (choice === 'save') {
        const results = await Promise.all(dirty.map(t => saveSnapshot(t, true)));
        // 空内容保护导致的失败要单独给出路（2026-10-29）：
        // 否则「保存」永远失败、dirty 永远为真，用户会卡在关不掉的状态里。
        // 处理方式：明确告知「内容为空没保存」，并退回「放弃修改」的语义继续关闭 ——
        // 磁盘上仍是原文件，损失最小。
        const guarded = dirty.filter((t, i) => results[i] && results[i].errorCode === 'EMPTY_GUARD');
        if (guarded.length && guarded.length === dirty.length && results.every(r => r.ok || r.errorCode === 'EMPTY_GUARD')) {
          MI.toast('内容为空，未覆盖磁盘文件；已按「放弃修改」关闭：' + guarded.map(t => t.name).join('、'), 'err');
          commitClose(selected, true);
          return true;
        }
        if (results.some(r => !r.ok) || dirty.some(t => t.dirty)) {
          MI.toast('部分文件未保存，所有标签已保留：' + dirty.filter((t,i) => !results[i].ok || t.dirty).map(t => t.name).join('、'), 'err');
          return false;
        }
      }
      // 已派发的保存不能随标签消失；等待结束后还要拒绝确认/保存期间新增的输入。
      const pending=selected.map(t => saveQueues.get(DocumentPaths.key(t.path))).filter(Boolean);
      if(pending.length)await Promise.all(pending);
      if (!valid()) { MI.toast('关闭等待期间文档已变化，所有标签已保留', 'err'); return false; }
      commitClose(selected,true);
      return true;
    } catch (e) {
      MI.toast('关闭未完成，标签已保留：' + String(e?.message || e), 'err'); return false;
    } finally { selected.forEach(t => closePending.delete(t.id)); }
  }
  function chooseClose(dirty) {
    return new Promise(resolve => {
      const box=document.createElement('div');box.dataset.selfEsc='1';box.className='close-tabs-dialog';
      box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-label','关闭标签');
      box.innerHTML='<div class="m-head">关闭标签<button type="button" class="x" aria-label="关闭"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div><div class="m-body"><p>以下文件有未保存的修改。取消会保留全部标签。</p><ul class="close-tabs-list"></ul></div>'
        +'<div class="m-foot"><button class="tb-btn m-cancel">取消</button><button class="tb-btn close-tabs-discard">放弃并关闭</button><button class="tb-btn m-ok close-tabs-save">保存并关闭</button></div>';
      for(const t of dirty){const li=document.createElement('li');li.textContent=t.path;box.querySelector('ul').appendChild(li);}
      const origin=document.activeElement;let settled=false;
      const cancel=()=>finish('cancel',true);
      const finish=(choice,force=false)=>{
        if(settled||!force&&Modal.stack.at(-1)!==box)return;
        settled=true;closeDecisions.delete(cancel);
        const i=Modal.stack.indexOf(box);if(i>=0)Modal.stack.splice(i,1);box.remove();
        if(!Modal.stack.length)document.getElementById('modal-mask').classList.add('hidden');
        if(!force&&origin?.isConnected)origin.focus();resolve(choice);
      };
      box.querySelector('.x').onclick=()=>finish('cancel');box.querySelector('.m-cancel').onclick=()=>finish('cancel');box.querySelector('.close-tabs-discard').onclick=()=>finish('discard');box.querySelector('.close-tabs-save').onclick=()=>finish('save');
      box.addEventListener('keydown',e=>{
        if(e.isComposing||e.keyCode===229||Modal.stack.at(-1)!==box)return;
        if(e.key==='Escape'){e.preventDefault();e.stopPropagation();finish('cancel');}
        if(e.key==='Tab'){const controls=[...box.querySelectorAll('button')],i=controls.indexOf(document.activeElement);if(e.shiftKey&&i<=0||!e.shiftKey&&i===controls.length-1){e.preventDefault();controls[e.shiftKey?controls.length-1:0].focus();}}
      });
      closeDecisions.add(cancel);Modal.show(box);box.querySelector('.m-cancel').focus();
    });
  }
  const tabWorkspaces = new Map();
  let currentWorkspaceKey = 'dev';
  // 空间隔离切换（dev <-> study）：无损暂存/恢复当前空间的标签、未保存正文、选区与滚动位置，绝不关闭或销毁另一空间的标签。
  function swapWorkspace(nextKey = 'dev') {
    const key = nextKey === 'study' ? 'study' : 'dev';
    if (key === currentWorkspaceKey) return false;
    closeFind();
    clearTimeout(autosaveTimer);
    storePane();
    collapsePanes(activePane, true);
    if (cmApi) {
      rememberPaneEditor(activePane, cmApi);
      cmApi.destroy();
      cmApi = null;
    }
    for (const tab of tabs) {
      if (tab.ta && viewer.contains(tab.ta)) {
        tab.scrollTop = tab.ta.scrollTop;
        tab.ta = null;
      }
    }
    for (const child of [...viewer.children]) child.previewDispose?.();
    viewer.replaceChildren();
    tabWorkspaces.set(currentWorkspaceKey, {
      tabs: tabs.slice(),
      activeTabId,
      focusedTabId,
      states: new Map(activePane.states),
      modes: new Map(activePane.modes),
    });

    currentWorkspaceKey = key;
    const saved = tabWorkspaces.get(key) || {
      tabs: [],
      activeTabId: null,
      focusedTabId: null,
      states: new Map(),
      modes: new Map(),
    };
    tabs.length = 0;
    tabs.push(...saved.tabs);
    activeTabId = saved.activeTabId;
    focusedTabId = saved.focusedTabId;
    activePane.states = new Map(saved.states);
    activePane.modes = new Map(saved.modes);
    activePane.tabId = activeTabId;
    activePane.cm = null;
    viewGeneration++;
    previewSequence++;
    previewFeedback = '';
    syncEmptyState();
    renderTabs();
    renderView();
    return true;
  }
  // 欢迎卡片属于未打开项目的工作台；项目内关完文件应留出空白编辑区。
  function syncEmptyState() {
    empty.classList.toggle('visible', tabs.length === 0 && !window.App?.root);
  }
  // 强制关闭全部标签（切换项目用，调用方负责 dirty 确认）
  function closeAll() {
    previewSequence++;previewFeedback='';
    window.ClosedTabs?.reset();
    window.TabPicker?.invalidate();
    clearTimeout(autosaveTimer);
    for(const cancel of [...closeDecisions])cancel();
    for(const tab of tabs){window.Reader?.release(tab);window.DirGrid?.release?.(tab);}
    collapsePanes(activePane,true);
    activePane.states.clear();activePane.modes.clear();
    tabs.length = 0;
    activeTabId = null;
    syncEmptyState();
    renderTabs();
    renderView();
  }
  function doClose(i) {
    if(tabs[i])commitClose([tabs[i]]);
  }
  function commitClose(selected,remember=false) {
    const before=[...tabs], current=currentTab(), at=before.indexOf(current), removed=new Set(selected);
    const origin=document.activeElement;
    const fromTabs=!!origin?.closest?.('#tab-scroll,.editor-pane-tabs');
    if(remember)ClosedTabs.remember(before.filter(tab=>removed.has(tab)).map(closedLocation));
    const sameGroup=paneLayout?.visible?before.filter(t=>activePane.tabIds.includes(t.id)):before;
    const groupAt=sameGroup.indexOf(current);
    const successor=removed.has(current) ? sameGroup.slice(groupAt+1).find(t=>!removed.has(t)) || sameGroup.slice(0,groupAt).reverse().find(t=>!removed.has(t)) : current;
    for(const tab of selected){window.Reader?.release(tab);window.DirGrid?.release?.(tab);}
    for(let i=tabs.length-1;i>=0;i--)if(removed.has(tabs[i]))tabs.splice(i,1);
    if(paneLayout?.visible&&removed.has(current)){activeTabId=null;renderView();}
    else activeTabId=successor?.id ?? null;
    renderTabs();
    if(current!==currentTab()){
      if(successor)activate(tabs.indexOf(successor),{history:false});else{renderView();document.getElementById('btn-open')?.focus();}
    }else if(origin&&!origin.isConnected&&!fromTabs){cmApi?.focus?.();currentTab()?.ta?.focus();}
    for(const group of paneLayout?.groups||[])if(group!==activePane&&!tabs.some(t=>t.id===group.tabId)){renderPane(group,null);const next=tabs.find(t=>group.tabIds.includes(t.id));if(next){const original=activePane;focusPane(group);activate(tabs.indexOf(next));focusPane(original);}}
    if(paneLayout?.visible){
      assignPaneTabs();const emptyGroup=paneLayout.groups.find(g=>!g.tabIds.length);
      if(emptyGroup)collapsePanes(paneLayout.groups.find(g=>g!==emptyGroup));
    }
    if(fromTabs&&tabs.length)focusTab(successor?.id);
  }

  function closedLocation(tab){
    const location=tab===currentTab()?captureLocation():null;
    const state=cmApi?.__tab===tab?cmApi.view.state:tab.cmState;
    const selection=state?.selection?.ranges.length<=64?{ranges:state.selection.ranges.map(range=>({anchor:range.anchor,head:range.head})),mainIndex:state.selection.mainIndex}:null;
    return {root:App.root,path:tab.path,mode:tab.mode,pinned:!!tab.pinned,discarded:!!tab.dirty,version:tab.diskVersion||null,
      selection:tab.dirty?null:location?.selection||selection,scroll:tab.dirty?{top:0,left:0}:location?.scroll||{top:tab.scrollTop||0,left:tab.scrollLeft||0}};
  }
  async function reopenClosed(record,isCurrent){
    const fail=error=>({ok:false,error});if(DocumentPaths.key(record.root)!==DocumentPaths.key(App.root))return fail('关闭记录不属于当前项目');
    if(pathBusy(record.path))return fail('路径迁移正在进行，请完成后重试');
    const source=currentTab(),revision=source?.editRevision,generation=source?.pathGeneration,mode=source?.mode,position=JSON.stringify(captureLocation()?.selection);
    const stable=()=>isCurrent()&&currentTab()===source&&source?.editRevision===revision&&source?.pathGeneration===generation&&source?.mode===mode&&JSON.stringify(captureLocation()?.selection)===position&&!Modal.stack.length;
    const history=NavigationHistory.begin();
    const existing=tabs.find(tab=>DocumentPaths.key(tab.path)===DocumentPaths.key(record.path));
    if(existing?.loadPromise){await existing.loadPromise;if(!stable())return fail('当前文档或项目已变化，重开未执行');}
    if(existing?.mode!=null&&!existing.error&&existing.mode!=='error'){
      keepTab(existing);
      if(existing!==currentTab())activate(tabs.indexOf(existing),{history:false});NavigationHistory.finish(history,captureLocation());
      return {ok:true,note:'文件已打开，已保留当前输入和位置',focus:()=>{if(isCurrent()&&currentTab()===existing&&!Modal.stack.length)focusEditor();}};
    }
    if(existing&&(existing.dirty||existing.formatBusy||saveQueues.has(DocumentPaths.key(existing.path))))return fail('已打开的同名文档仍有输入或操作，请先完成后重试');
    if(record.mode==='reader'||window.Reader?.archive(record.path)){
      const candidate={id:++nextTabId,path:record.path,name:record.path.split(/[\\/]/).pop(),reader:true,editRevision:0,savedRevision:0,dirty:false,binary:true,content:'',mode:'reader',pinned:!!record.pinned};
      await loadTab(candidate,true);
      if(!stable()||candidate.error){Reader.release(candidate);return fail(candidate.error||'当前文档或项目已变化，重开未执行');}
      if(existing){Reader.release(existing);Object.assign(existing,candidate,{id:existing.id});}else tabs.push(candidate);
      const target=existing||candidate;orderPinned();activate(tabs.indexOf(target),{history:false});NavigationHistory.finish(history,captureLocation());
      return {ok:true,focus:()=>document.querySelector('.reader-scroll')?.focus()};
    }
    const observed=await window.myIDE.fs.fileVersion(record.path);
    if(!stable())return fail('当前文档或项目已变化，重开未执行');
    if(observed?.error||observed?.absent||observed?.version?.absent||!observed?.version)return fail(observed?.error||'原文件已删除或改名，请恢复文件后重试');
    const candidate={id:++nextTabId,editRevision:0,savedRevision:0,path:record.path,name:record.path.split(/[\\/]/).pop(),dirty:false,content:null,mode:null,error:null,tooLarge:false,binary:false,encoding:'utf8',pinned:!!record.pinned};
    await loadTab(candidate,true);
    if(!stable()||pathBusy(record.path))return fail('当前文档或路径已变化，重开未执行');
    if(candidate.error||candidate.mode==='error'||candidate.mode==null)return fail(candidate.error||'当前文件格式无法打开');
    if(candidate.diskVersion&&!sameFileVersion(candidate.diskVersion,observed.version))return fail('读取期间文件已变化，请重试');
    const same=record.version&&sameFileVersion(record.version,candidate.diskVersion),markdown=MD_EXTS.has(extOf(candidate.name));
    if((markdown?['live','source','split','preview']:['edit','split','preview']).includes(record.mode)&&!IMG_EXTS.has(extOf(candidate.name))&&!MEDIA_EXTS.has(extOf(candidate.name))&&!OFFICE_EXTS.has(extOf(candidate.name)))candidate.mode=record.mode;
    const ranges=same&&!record.discarded?record.selection?.ranges:null,text=String(candidate.content||'').replace(/\r\n?|\n/g,'\n');
    const validRanges=ranges?.every(range=>Number.isSafeInteger(range.anchor)&&Number.isSafeInteger(range.head)&&range.anchor>=0&&range.head>=0&&range.anchor<=text.length&&range.head<=text.length);
    let target=candidate;
    if(existing){Object.assign(existing,candidate,{id:existing.id,pinned:!!existing.pinned,lazy:false,loadPromise:null,cmState:null,ta:null,restoreLine:null});target=existing;}else tabs.push(candidate);
    orderPinned();activate(tabs.indexOf(target),{history:false});recordRecent(target.path);window.Tree?.reveal(target.path);
    const targetRevision=target.editRevision,stillTarget=()=>isCurrent()&&currentTab()===target&&target.editRevision===targetRevision&&!Modal.stack.length;
    if(validRanges&&cmApi?.__tab===target&&cmApi.view?.dom.isConnected)cmApi.view.dispatch({selection:CM6.State.EditorSelection.create(ranges.map(range=>CM6.State.EditorSelection.range(range.anchor,range.head)),record.selection.mainIndex)});
    else if(validRanges&&target.ta?.isConnected){const range=ranges[0];target.ta.setSelectionRange(Math.min(range.anchor,range.head),Math.max(range.anchor,range.head),range.anchor>range.head?'backward':'forward');}
    const applyScroll=()=>{if(!stillTarget()||!same||record.discarded)return;const {primary,preview}=locationScrollers(target),scroll=record.scroll||{};
      let top=scroll.top||0;if(scroll.anchor&&cmApi?.__tab===target){try{top=cmApi.view.lineBlockAt(scroll.anchor.offset).top+scroll.anchor.delta;}catch{}}
      if(primary){primary.scrollTop=top;primary.scrollLeft=scroll.left||0;}if(preview){preview.scrollTop=scroll.previewTop||0;preview.scrollLeft=scroll.previewLeft||0;}target.scrollTop=top;};
    applyScroll();await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{applyScroll();resolve();})));
    NavigationHistory.finish(history,captureLocation());
    return {ok:true,note:record.discarded?'已打开磁盘当前内容；之前放弃的未保存输入不会恢复':!same?(record.version?'已打开磁盘当前内容；文件版本已变化，旧位置未恢复':'已打开磁盘当前内容；无法核验原位置，已回到开头'):'',focus:()=>{if(stillTarget())focusEditor();}};
  }

  // 标签页上的文件类型图标（小尺寸用线条 SVG，比 emoji 尺寸稳定）
  const FT_IC = {
    md: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="2.6" width="11.6" height="10.8" rx="1.6"/><path d="M4.8 10.4V6.2l1.8 2.2 1.8-2.2v4.2M10.6 6.2v4.2h1.4"/></svg>',
    code: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.6 4.6L2.4 8l3.2 3.4M10.4 4.6L13.6 8l-3.2 3.4"/></svg>',
    json: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6.2 2.6c-1.4 0-1.8.7-1.8 1.6v1.7c0 .9-.5 1.3-1.3 1.5.8.2 1.3.6 1.3 1.5v1.7c0 .9.4 1.6 1.8 1.6M9.8 2.6c1.4 0 1.8.7 1.8 1.6v1.7c0 .9.5 1.3 1.3 1.5-.8.2-1.3.6-1.3 1.5v1.7c0 .9-.4 1.6-1.8 1.6"/></svg>',
    img: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="3.2" width="11.6" height="9.6" rx="1.5"/><circle cx="5.8" cy="6.4" r="1.1"/><path d="M3 11.4l3.2-3 2.4 2.2 1.8-1.6 2.4 2.4"/></svg>',
    csv: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.4" y="3" width="11.2" height="10" rx="1.4"/><path d="M2.4 6.4h11.2M6.6 6.4V13"/></svg>',
    video: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="3.6" width="8.6" height="8.8" rx="1.4"/><path d="M10.8 7.1l3-1.7v5.2l-3-1.7"/></svg>',
    audio: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6.2 11.4V4.8l5.6-1.2v6.4"/><circle cx="4.6" cy="11.8" r="1.7"/><circle cx="10.2" cy="10.4" r="1.7"/></svg>',
    file: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.4 2.3h4.1l3 3v8.4H4.4z"/><path d="M8.5 2.3v3h3"/></svg>',
  };
  function ftIcon(name) {
    const ext = String(name || '').split('.').pop().toLowerCase();
    if (['md', 'markdown'].includes(ext)) return FT_IC.md;
    if (ext === 'json') return FT_IC.json;
    if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico'].includes(ext)) return FT_IC.img;
    if (['mp4', 'webm', 'ogv', 'm4v', 'mkv', 'mov', 'avi', 'wmv', 'flv'].includes(ext)) return FT_IC.video;
    if (['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus', 'wma'].includes(ext)) return FT_IC.audio;
    if (['csv', 'xlsx', 'xls'].includes(ext)) return FT_IC.csv;
    if (['js', 'mjs', 'cjs', 'ts', 'jsx', 'tsx', 'css', 'py', 'java', 'c', 'cpp', 'go', 'rs', 'sh'].includes(ext)) return FT_IC.code;
    return FT_IC.file;
  }

  // 编辑器工具条图标（内联 SVG）。
  // 原来用 '⧉' '◉' '⌖' 这类字符 —— Windows 默认字体没有这些字形，fallback 之后
  // 会变成完全不相干的符号（用户看到的「+ 定位」就是 '⌖' 掉字形后的样子）。
  const ACT_IC = {
    copy: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.6" y="5.6" width="8" height="8" rx="1.3"/><path d="M10.4 5.6V3.5a1.3 1.3 0 0 0-1.3-1.3H3.5A1.3 1.3 0 0 0 2.2 3.5v5.6a1.3 1.3 0 0 0 1.3 1.3h1.7"/></svg>',
    eye: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.7 8s2.4-4.2 6.3-4.2S14.3 8 14.3 8s-2.4 4.2-6.3 4.2S1.7 8 1.7 8z"/><circle cx="8" cy="8" r="1.9"/></svg>',
    code: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.6 4.4L2.2 8l3.4 3.6M10.4 4.4L13.8 8l-3.4 3.6"/></svg>',
    edit: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M11.2 2.6l2.2 2.2-7 7-2.6.4.4-2.6z"/><path d="M9.6 4.2l2.2 2.2"/></svg>',
    split: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="3.2" width="11.6" height="9.6" rx="1.2"/><path d="M8 3.2v9.6"/></svg>',
    globe: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.6"/><path d="M2.6 8h10.8"/><path d="M8 2.4c1.5 1.6 2.3 3.5 2.3 5.6S9.5 12 8 13.6C6.5 12 5.7 10.1 5.7 8s.8-4 2.3-5.6z"/></svg>',
    external: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.4 2.6h4v4"/><path d="M13.4 2.6L7.6 8.4"/><path d="M12.2 9.6v3.2a1 1 0 0 1-1 1H3.6a1 1 0 0 1-1-1V5.2a1 1 0 0 1 1-1h3.2"/></svg>',
    locate: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M7 4H6L4.5 2.5H2v11h12V9M8 8l5.5-5.5M9.5 2.5h4v4"/></svg>',
    upload: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 9.2V2M5.2 4.8L8 2l2.8 2.8"/><path d="M2.8 10.6v2.2a1 1 0 0 0 1 1h8.4a1 1 0 0 0 1-1v-2.2"/></svg>',
    // 导出：方框 + 向下的箭头（「落成一个文件」），与「外部打开」的斜向箭头区分开
    export: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v7.2M5.2 6.6L8 9.4l2.8-2.8"/><path d="M2.8 10.6v2.2a1 1 0 0 0 1 1h8.4a1 1 0 0 0 1-1v-2.2"/></svg>',
    chevR: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4.2L9.8 8 6 11.8"/></svg>',
    check: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.5l3.1 3.1 6.5-6.8"/></svg>',
    table: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.4"/><path d="M2 6.5h12M6.2 6.5V13M10.2 6.5V13"/></svg>',
  };
  window.addEventListener('myide-md-table-mode-change', () => {
    document.querySelectorAll('[data-md-table-menu]').forEach((b) => b._paintTableBtn?.());
  });

  const markdownImageUploads = new WeakSet();

  // 地址栏方案 1：项目内相对面包屑（项目内裁去工作区前缀，超深折叠中段；项目外保留末两级目录），同时保留每段完整目录路径供点击跳回网格视图。
  function buildFileBreadcrumb(fullPath, fallbackName) {
    const raw = String(fullPath || '');
    const norm = window.DocumentPaths ? DocumentPaths.normalize(raw) : raw.replace(/\\/g, '/').replace(/\/+$/, '');
    const isPosixAbs = norm.startsWith('/');
    const parts = norm.split('/').filter(Boolean);
    const fileName = parts.pop() || fallbackName || raw;
    const root = window.App?.root;
    let dirSegs = [];
    if (root && window.DocumentPaths?.contains(root, norm)) {
      const normRoot = DocumentPaths.normalize(root);
      const rootName = normRoot.split('/').filter(Boolean).pop() || normRoot;
      const rel = norm.slice(normRoot.length).replace(/^\/+/, '');
      const relParts = rel.split('/').filter(Boolean);
      relParts.pop();
      if (rootName) dirSegs.push({ label: rootName, path: normRoot });
      let acc = normRoot;
      for (const part of relParts) {
        acc = acc + '/' + part;
        dirSegs.push({ label: part, path: acc });
      }
    } else {
      const built = [];
      let acc = isPosixAbs ? '' : '';
      for (let i = 0; i < parts.length; i++) {
        acc = i === 0 ? (isPosixAbs ? '/' + parts[0] : parts[0]) : acc + '/' + parts[i];
        built.push({ label: parts[i], path: acc });
      }
      if (built.length <= 2) dirSegs = built;
      else dirSegs = [{ label: '…', path: '' }, ...built.slice(-2)];
    }
    if (dirSegs.length > 3) {
      dirSegs = [dirSegs[0], { label: '…', path: '' }, dirSegs[dirSegs.length - 2], dirSegs[dirSegs.length - 1]];
    }
    return { dirSegs, fileName };
  }

  // 标签刷新和视图切换都可能改变可用操作。
  function renderTabActions() {
    const tabActions = paneLayout?.visible ? activePane.actions : mainTabActions;
    const fileActions = paneLayout?.visible ? activePane.fileActions : mainFileActions;
    tabActions.replaceChildren();
    fileActions.replaceChildren();
    renderPaneActions(tabActions);
    if(previewFeedback){const status=document.createElement('span');status.id='preview-tab-status';status.setAttribute('role','status');status.textContent=previewFeedback;status.title=previewFeedback;fileActions.appendChild(status);}
    const tab = currentTab();
    if (!tab || tab.dir) return;
    const filePath = document.createElement('div');
    filePath.className = 'file-actions-path';
    filePath.title = tab.path;
    filePath.setAttribute('aria-label', tab.path + '，点击目录打开网格视图，点击文件名复制完整路径');
    const { dirSegs, fileName } = buildFileBreadcrumb(tab.path, tab.name);
    dirSegs.forEach((seg, idx) => {
      const s = document.createElement('span');
      const clickable = !!seg.path && seg.label !== '…';
      s.className = 'file-actions-seg' + (idx === 0 ? ' is-root' : '') + (seg.label === '…' ? ' is-ellipsis' : '') + (clickable ? ' is-dir' : '');
      s.textContent = seg.label;
      if (clickable) {
        s.dataset.dirPath = seg.path;
        s.setAttribute('role', 'button');
        s.tabIndex = 0;
        s.title = seg.path + '（点击在网格视图打开，Ctrl+点击新标签打开）';
        const jumpDir = (ev) => {
          ev.stopPropagation();
          void openDir(seg.path, {
            newTab: !!(ev.ctrlKey || ev.metaKey),
            reuseDirTab: !(ev.ctrlKey || ev.metaKey),
            highlightPath: tab.path,
          });
        };
        s.onclick = jumpDir;
        s.onkeydown = (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); jumpDir(ev); }
        };
      }
      filePath.append(s);
      const sep = document.createElement('span');
      sep.className = 'file-actions-sep';
      sep.setAttribute('aria-hidden', 'true');
      sep.innerHTML = ACT_IC.chevR;
      filePath.append(sep);
    });
    const nameBtn = document.createElement('span');
    nameBtn.className = 'file-actions-name-wrap';
    nameBtn.setAttribute('role', 'button');
    nameBtn.tabIndex = 0;
    nameBtn.title = tab.path + '（点击复制完整路径）';
    const name = document.createElement('span');
    name.className = 'file-actions-name';
    name.textContent = fileName;
    const copyIc = document.createElement('span');
    copyIc.className = 'file-actions-copy';
    copyIc.setAttribute('aria-hidden', 'true');
    copyIc.innerHTML = ACT_IC.copy;
    nameBtn.append(name, copyIc);
    filePath.append(nameBtn);
    let copiedTimer = 0;
    let copiedTag = null;
    const copyFullPath = async (e) => {
      e.stopPropagation();
      try {
        await window.MI?.copyText?.(tab.path);
      } catch {
        return;
      }
      if (!filePath.isConnected) return;
      clearTimeout(copiedTimer);
      filePath.classList.add('copied');
      copyIc.innerHTML = ACT_IC.check;
      if (!copiedTag) {
        copiedTag = document.createElement('span');
        copiedTag.className = 'file-actions-copied-tag';
        copiedTag.setAttribute('aria-hidden', 'true');
        copiedTag.textContent = '已复制';
        nameBtn.append(copiedTag);
      }
      copiedTimer = setTimeout(() => {
        if (!filePath.isConnected) return;
        filePath.classList.remove('copied');
        copyIc.innerHTML = ACT_IC.copy;
        copiedTag?.remove();
        copiedTag = null;
      }, 1300);
    };
    filePath.onclick = copyFullPath;
    nameBtn.onkeydown = (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); void copyFullPath(ev); }
    };
    fileActions.prepend(filePath);
    const acts = document.createElement('div');
    acts.className = 'ed-actions';
    if(tab.retention==='preview'){const keep=document.createElement('button');keep.className='tb-btn';keep.textContent='保留标签';keep.dataset.shortcutAction='keep-tab';keep.onclick=()=>Shortcuts.execute('keep-tab',Shortcuts.context(tab));tabActions.appendChild(keep);}
    if (tab.saveError) {
      const recover = document.createElement('button'); recover.className = 'tb-btn save-recovery-button';
      recover.textContent = tab.saveErrorCode === 'VERSION_CONFLICT' ? '保存冲突' : '保存失败';
      recover.title = '查看磁盘版本、另存副本或明确覆盖'; recover.onclick = () => showSaveRecovery(tab);
      tabActions.appendChild(recover);
    }

    if(tab.reader){
      const label=document.createElement('span');label.className='reader-tab-label';label.textContent='只读阅读';acts.append(label);
      fileActions.append(acts);return;
    }
    if(/\.txt$/i.test(tab.name)){const read=document.createElement('button');read.className='vt-btn';read.textContent='阅读';read.dataset.editorShortcut='read-text';read.onclick=()=>Reader.open(tab.path);acts.append(read);}
    const isMarkdown = /\.(md|markdown)$/i.test(tab.name);
    const ext = extOf(tab.name);

    // Markdown：模式切换（实时预览 / 分屏 / 源码 / 预览）
    if (isMarkdown && !tab.binary && !tab.tooLarge) {
      acts.classList.add('md-file-actions');
      const seg = document.createElement('div');
      seg.className = 'md-mode-seg';
      const MODES = [
        ['live', ACT_IC.edit, '实时预览', 'Obsidian 式：点击文字直接编辑，其余实时渲染'],
        ['split', ACT_IC.split, '源码对照', '左侧源码 + 右侧实时预览'],
        ['source', ACT_IC.code, '源码', '纯 Markdown 源码编辑'],
        ['preview', ACT_IC.eye, '预览', '只读渲染视图'],
      ];
      const cur = ['live', 'split', 'source', 'preview'].includes(tab.mode) ? tab.mode : 'live';
      for (const [m, ic, label, tip] of MODES) {
        const b = document.createElement('button');
        b.className = 'vt-btn' + (cur === m ? ' active' : '');
        b.innerHTML = ic + label;
        b.title = tip;
        b.dataset.editorShortcut = 'md-mode-' + m;
        b.onclick = (e) => {
          e.stopPropagation();
          if (tab.mode !== m) {
            tab.mode = m;
            // 模式全局统一：写入偏好，之后打开/切换其他 md 也保持该模式
            try { localStorage.setItem('myide-md-mode', m); } catch {}
            renderView();
          }
        };
        seg.appendChild(b);
      }
      if(paneLayout?.visible){
        const choice=document.createElement('button');choice.className='vt-btn active';choice.setAttribute('aria-label','Markdown显示模式');choice.dataset.editorShortcut='md-mode-menu';choice.setAttribute('aria-haspopup','menu');choice.textContent=MODES.find(item=>item[0]===cur)[2]+' ▾';
        choice.onclick=e=>{e.stopPropagation();const menu=document.getElementById('ctx-menu');menu.replaceChildren();for(const button of seg.children){const row=document.createElement('div');row.className='ctx-item';row.textContent=button.textContent;row.onclick=()=>{menu.classList.add('hidden');if(currentTab()===tab)button.click();};menu.append(row);}const r=choice.getBoundingClientRect();menu.style.left=Math.min(r.left,window.innerWidth-190)+'px';menu.style.top=r.bottom+'px';menu.classList.remove('hidden');};acts.append(choice);
      }else acts.appendChild(seg);
      // 一键调整文档内所有表格布局（智能默认 / 全部一屏自适应 / 全部全宽 / 贴合正文）+ 批量整理表格源码
      const tableBtn = document.createElement('button');
      tableBtn.type = 'button';
      tableBtn.dataset.mdTableMenu = '';
      tableBtn.dataset.editorShortcut = 'md-table-mode';
      tableBtn.setAttribute('aria-haspopup', 'menu');
      const paintTableBtn = () => {
        const curTMode = window.MI?.getTableMode ? MI.getTableMode() : 'auto';
        const meta = (window.MI?.MD_TABLE_MODES || []).find((m) => m.id === curTMode);
        tableBtn.className = 'vt-btn' + (curTMode !== 'auto' ? ' active' : '');
        tableBtn.innerHTML = ACT_IC.table + (meta ? meta.short : '表格') + ' ▾';
        tableBtn.title = '一键调整文档中所有表格的宽度与换行（当前：' + (meta ? meta.label : '智能默认') + '）';
      };
      paintTableBtn();
      tableBtn._paintTableBtn = paintTableBtn;
      tableBtn.onclick = (e) => {
        e.stopPropagation();
        const menu = document.getElementById('ctx-menu');
        if (!menu) return;
        menu.className = '';
        menu.replaceChildren();
        const curTMode = window.MI?.getTableMode ? MI.getTableMode() : 'auto';
        const modes = window.MI?.MD_TABLE_MODES || [
          { id: 'auto', label: '智能默认', desc: '宽表自动铺满编辑区，窄表贴合正文' },
          { id: 'fit', label: '全部一屏自适应', desc: '所有表格铺满且自动换行，一屏看完不横滚' },
          { id: 'wide', label: '全部全宽铺满', desc: '所有表格统一铺满编辑区，超宽列内部横滚' },
          { id: 'prose', label: '全部贴合正文', desc: '所有表格对齐正文阅读列宽居中' },
        ];
        const title = document.createElement('div');
        title.className = 'ctx-item disabled';
        title.style.cssText = 'font-size:11px;opacity:.7;pointer-events:none;padding-top:4px;padding-bottom:2px';
        title.textContent = '一键调整全部表格';
        menu.append(title);
        for (const m of modes) {
          const row = document.createElement('div');
          row.className = 'ctx-item' + (m.id === curTMode ? ' active' : '');
          row.title = m.desc;
          row.innerHTML = `<span style="display:inline-block;width:14px;color:var(--accent)">${m.id === curTMode ? '✓' : ''}</span><span>${m.label}</span>`;
          row.onclick = () => {
            menu.classList.add('hidden');
            window.MI?.setTableMode?.(m.id);
            paintTableBtn();
      tableBtn._paintTableBtn = paintTableBtn;
          };
          menu.append(row);
        }
        const activeCm = currentTab() === tab ? cmApi : null;
        if (activeCm && typeof activeCm.formatAllTables === 'function' && cur !== 'preview') {
          const sep = document.createElement('div');
          sep.className = 'ctx-sep';
          menu.append(sep);
          const fmt = document.createElement('div');
          fmt.className = 'ctx-item';
          fmt.title = '批量对齐所有 Markdown 表格列宽并自动修复反引号内未转义 | 错列（支持 Ctrl+Z 撤销）';
          fmt.innerHTML = '<span style="display:inline-block;width:14px"></span><span>整理全部表格源码（对齐 + 修复 | 错列）</span>';
          fmt.onclick = () => {
            menu.classList.add('hidden');
            const res = activeCm.formatAllTables();
            if (!res || res.readOnly) { MI.toast?.('当前文档为只读，无法修改表格源码', 'err'); return; }
            if (!res.total) { MI.toast?.('当前文档中未检测到 Markdown 表格'); return; }
            if (!res.changed) { MI.toast?.(`全部 ${res.total} 张表格已对齐，无需调整`, 'ok'); return; }
            const extra = res.fixedPipes ? `（同时修复 ${res.fixedPipes} 处 | 错列）` : '';
            MI.toast?.(`已一键整理 ${res.changed} / ${res.total} 张表格${extra}，按 Ctrl+Z 可撤销`, 'ok');
          };
          menu.append(fmt);
        }
        const r = tableBtn.getBoundingClientRect();
        menu.classList.remove('hidden');
        menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 260)) + 'px';
        menu.style.top = (r.bottom + 4) + 'px';
      };
      acts.appendChild(tableBtn);
      // 导出为 HTML：放在模式切换按钮右边（用户明确要求的位置）。
      // 默认导出到 md 文件所在目录、同名 .html —— 不再弹保存框。
      const ex = document.createElement('button');
      ex.className = 'vt-btn';
      ex.dataset.editorShortcut = 'md-export';
      ex.innerHTML = ACT_IC.export + '导出 HTML';
      ex.title = '导出为单文件 HTML，保存在当前 md 所在目录（同名 .html）';
      ex.onclick = (e) => { e.stopPropagation(); if (window.MdExport) void MdExport.exportTab(tab, { nextToSource: true }); };
      const upload = document.createElement('button');
      upload.type = 'button';
      upload.className = 'vt-btn';
      upload.dataset.mdUploadImages = '';
      const uploading = markdownImageUploads.has(tab);
      upload.disabled = uploading || tab.content == null || !!tab.error;
      upload.innerHTML = ACT_IC.upload + (uploading ? '上传中…' : '上传本地图片');
      upload.title = '上传当前 Markdown 的本地图片到 COS，并替换成图片链接';
      upload.onclick = () => { void uploadMarkdownImages(tab); };
      acts.append(upload, ex);
    } else if (isDrawio(tab.name) && ['drawio', 'edit'].includes(tab.mode)) {
      const source = tab.mode === 'drawio';
      const toggle = document.createElement('button');
      toggle.className = 'vt-btn drawio-mode-toggle';
      toggle.dataset.editorShortcut = 'drawio-mode';
      toggle.innerHTML = source ? ACT_IC.code + '查看源码' : ACT_IC.edit + 'draw.io 画布';
      toggle.onclick = () => {
        if (!source) {
          const other = paneLayout?.groups.find(group => group !== activePane && group.tabIds.includes(tab.id));
          if (other) {
            other.tabIds = other.tabIds.filter(id => id !== tab.id);
            if (other.tabId === tab.id) renderPane(other, null);
          }
        }
        tab.mode = source ? 'edit' : 'drawio';
        renderView();
      };
      acts.append(toggle);
    } else if (tab.htmlDiskPreview) {
      const label=document.createElement('span');label.className='vt-note';label.textContent='只读预览 · '+fmtSize(tab.size);acts.appendChild(label);
      const refresh=document.createElement('button');refresh.className='vt-btn';refresh.textContent='刷新预览';refresh.dataset.editorShortcut='refresh-preview';refresh.onclick=()=>{if(tab===currentTab())tab.loadPromise=loadTab(tab);};acts.appendChild(refresh);
    } else if (PREVIEW_EXTS.has(ext) && tab.mode === 'preview') {
      const btnToggle = document.createElement('button');
      btnToggle.className = 'vt-btn';
      btnToggle.innerHTML = ACT_IC.code + '查看源码';
      btnToggle.title = '以源码方式编辑';
      btnToggle.dataset.editorShortcut = 'preview-source';
      btnToggle.onclick = (e) => { e.stopPropagation(); tab.mode = 'edit'; renderView(); };
      acts.appendChild(btnToggle);
    } else if (PREVIEW_EXTS.has(ext) && tab.mode === 'edit' && !tab.binary && !tab.tooLarge) {
      // 查看源码后提供恢复入口：切回预览模式
      const btnBack = document.createElement('button');
      btnBack.className = 'vt-btn';
      btnBack.innerHTML = ACT_IC.eye + '预览';
      btnBack.title = '切回预览渲染';
      btnBack.dataset.editorShortcut = 'source-preview';
      btnBack.onclick = (e) => { e.stopPropagation(); tab.mode = 'preview'; renderView(); };
      acts.appendChild(btnBack);
    }

    // HTML：浏览器空间打开 / 独立小窗预览 / 系统默认浏览器打开
    if (/\.(html|htm)$/i.test(tab.name)) {
      const fileUrl = 'file:///' + tab.path.split('\\').join('/');
      const btnInner = document.createElement('button');
      btnInner.className = 'vt-btn';
      btnInner.innerHTML = ACT_IC.globe + '内置浏览器';
      btnInner.title = '在浏览器空间中打开该页面（可一键返回当前空间）';
      btnInner.dataset.editorShortcut = 'internal-browser';
      btnInner.onclick = (e) => {
        e.stopPropagation();
        if (window.App?.getSpaceMode?.() === 'dev' && window.BrowserPanel) {
          BrowserPanel.setTabScope?.('dev');
          BrowserPanel.open(fileUrl);
        } else if (window.BrowserService?.open) {
          void window.BrowserService.open(fileUrl, { newTab: true });
        } else if (window.BrowserPanel) {
          BrowserPanel.open(fileUrl);
        }
      };
      acts.appendChild(btnInner);

      const btnPop = document.createElement('button');
      btnPop.className = 'vt-btn';
      btnPop.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="3.2" width="11.6" height="9.6" rx="1.4"/><rect x="7.4" y="6.8" width="5" height="4.4" rx=".8"/></svg>小窗预览';
      btnPop.title = '在独立小窗中预览该页面（不离开当前空间）';
      btnPop.onclick = (e) => {
        e.stopPropagation();
        void window.BrowserService?.popout?.(fileUrl);
      };
      acts.appendChild(btnPop);

      const btnBrowser = document.createElement('button');
      btnBrowser.className = 'vt-btn';
      btnBrowser.innerHTML = ACT_IC.external + '系统打开';
      btnBrowser.title = '用系统默认浏览器打开该页面';
      btnBrowser.dataset.editorShortcut = 'external-browser';
      btnBrowser.onclick = (e) => { e.stopPropagation(); try { window.myIDE.shell.openExternal(fileUrl); } catch {} };
      acts.appendChild(btnBrowser);
    }

    // Office（新旧格式）：系统默认程序打开（预览保真度有限时的兜底出口）
    if (OFFICE_EXTS.has(ext) || OFFICE_OLD_EXTS.has(ext)) {
      const btnOffice = document.createElement('button');
      btnOffice.className = 'vt-btn';
      btnOffice.innerHTML = ACT_IC.external + '系统打开';
      btnOffice.title = '用系统默认程序打开该文件';
      btnOffice.onclick = (e) => { e.stopPropagation(); try { window.myIDE.shell.openExternal('file:///' + tab.path.split('\\').join('/')); } catch {} };
      acts.appendChild(btnOffice);
    }

    if (acts.children.length) fileActions.appendChild(acts);

    // 「定位」对任意文件类型都可用。
    const loc = document.createElement('button');
    loc.className = 'tab-locate';
    loc.innerHTML = ACT_IC.locate;
    loc.title = '在资源管理器中显示：' + tab.path;
    loc.setAttribute('aria-label', '在资源管理器中显示当前文件');
    loc.onclick = (e) => { e.stopPropagation(); window.myIDE.shell.showInFolder(tab.path); };
    tabActions.appendChild(loc);
  }

  function focusEditor(){
    window.App?.setEditorCollapsed?.(false);
    if(cmApi?.__tab===currentTab()&&cmApi.view?.dom.isConnected)cmApi.focus();
    else if(currentTab()?.ta?.isConnected)currentTab().ta.focus({preventScroll:true});
    else if(currentTab()?.diagramView?.focusEditor)currentTab().diagramView.focusEditor();
    else viewer.focus({preventScroll:true});
  }
  function tabButton(id){return (paneLayout?.visible?activePane.strip:tabScroll).querySelector('[role="tab"][data-tab-id="'+Number(id)+'"]')||document.querySelector('[role="tab"][data-tab-id="'+Number(id)+'"]');}
  function revealTab(id){
    const row=tabButton(id)?.closest('.tab');if(!row)return;
    const strip=row.parentElement,viewport=strip.getBoundingClientRect(),rect=row.getBoundingClientRect(),all=strip.querySelector('.tab-all')?.getBoundingClientRect();if(!viewport.width)return;
    // sticky“全部标签”会盖住滚动区右缘；DOM的nearest并不知道那一块不能展示名字。
    const right=viewport.right-(all?.width||0);
    if(rect.left<viewport.left)strip.scrollLeft+=rect.left-viewport.left;else if(rect.right>right)strip.scrollLeft+=rect.right-right;
  }
  function focusTab(id=activeTabId){
    const target=tabs.find(tab=>tab.id===Number(id))||currentTab()||tabs[0];if(!target)return document.getElementById('btn-open')?.focus();
    focusedTabId=target.id;for(const button of (paneFor(target)?.strip||tabScroll).querySelectorAll('[role="tab"]'))button.tabIndex=Number(button.dataset.tabId)===target.id?0:-1;
    const button=tabButton(target.id);button?.focus({preventScroll:true});revealTab(target.id);
  }
  function fitTabLabels(){
    if(!tabScroll.isConnected)return;
    const scope=paneLayout?.visible?document.getElementById('editor-panes'):tabScroll;
    const entries=TabDescriptions.describe(tabs,window.App?.root);
    // 方案 A：标签不挤压横向滚动，使用固定宽度预算避免“读自身已收缩宽度→再截短→更窄”的死亡循环。
    const nameWidth=paneLayout?.visible?132:168;
    const hintWidth=paneLayout?.visible?68:88;
    let context=null;if(!/jsdom/i.test(navigator.userAgent)){try{context=document.createElement('canvas').getContext('2d');}catch{}}
    const measure=(value,font)=>{if(context){context.font=font;return context.measureText(value).width;}return Array.from(value).reduce((sum,char)=>sum+(/[\u0000-\u00ff]/.test(char)?6:12),0);};
    const fontOf=(el,fallback)=>{const cs=getComputedStyle(el);return cs.font||(cs.fontSize?cs.fontSize+' '+(cs.fontFamily||'sans-serif'):fallback);};
    const nameFont=fontOf(scope.querySelector('.tname')||scope,'12px sans-serif'),pathFont=fontOf(scope.querySelector('.tpath')||scope,'10.5px sans-serif');
    const names=TabDescriptions.compact(entries.map(entry=>entry.name),nameWidth,value=>measure(value,nameFont));
    const hints=TabDescriptions.compact(entries.map(entry=>entry.pathHint),hintWidth,value=>measure(value,pathFont));
    entries.forEach((entry,i)=>{const row=scope.querySelector('.tab[data-tab-id="'+entry.id+'"]');if(!row)return;
      row.querySelector('.tname').textContent=names[i];const path=row.querySelector('.tpath');if(path)path.textContent=hints[i];});
  }
  if(window.ResizeObserver)new ResizeObserver(fitTabLabels).observe(tabScroll);
  window.addEventListener('resize',fitTabLabels);
  document.addEventListener('keydown',e=>{
    if(!e.target.closest?.('#tab-scroll,.editor-pane-tabs')||e.isComposing||e.keyCode===229||window.Modal?.stack.length||window.Shortcuts?.isCapturing())return;
    if(e.target.closest('.tclose')&&['Enter',' '].includes(e.key)){e.preventDefault();e.stopImmediatePropagation();e.target.closest('.tclose').click();return;}
    const button=e.target.closest('[role="tab"]');if(!button)return;const tab=tabs.find(tab=>tab.id===Number(button.dataset.tabId));if(!tab)return;
    if(e.shiftKey&&e.key==='F10'){e.preventDefault();e.stopImmediatePropagation();const rect=button.getBoundingClientRect();ctxTabMenu(rect.left,rect.bottom,tab,true);return;}
    if(e.ctrlKey||e.metaKey||e.altKey||e.shiftKey)return;
    if(['Enter',' '].includes(e.key)){e.preventDefault();e.stopImmediatePropagation();activate(tabs.indexOf(tab));}
    else if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();e.stopImmediatePropagation();const list=paneFor(tab)?.tabIds.map(id=>tabs.find(t=>t.id===id))||tabs,at=list.indexOf(tab);focusTab(e.key==='Home'?list[0].id:e.key==='End'?list.at(-1).id:list[(at+(e.key==='ArrowRight'?1:-1)+list.length)%list.length].id);}
    else if(e.key==='Tab'){if(!e.shiftKey){e.preventDefault();e.stopImmediatePropagation();const owner=paneFor(tab);if(owner)focusPane(owner);focusEditor();}}
    else if(e.key==='Delete'){e.preventDefault();e.stopImmediatePropagation();closePaneTab(paneFor(tab),tab);}
  },true);
  let tabBatchDepth = 0, tabRenderPending = false;
  // 只合并同步登记；不能把活动文件的异步读取也圈住，否则加载期间标签栏无法更新。
  function batchTabs(callback) {
    tabBatchDepth++;
    try { return callback(); }
    finally {
      tabBatchDepth--;
      if (!tabBatchDepth && tabRenderPending) {
        tabRenderPending = false;
        renderTabs();
      }
    }
  }
  function renderTabs() {
    if (tabBatchDepth) { tabRenderPending = true; return; }
    cancelDrag(false);
    const oldFocus=document.activeElement,oldTab=oldFocus?.closest?.('.tab'),focusId=Number(oldTab?.dataset.tabId),wasTabFocus=!!oldTab,wasAll=oldFocus?.classList.contains('tab-all');
    const descriptors=TabDescriptions.describe(tabs,window.App?.root);
    tabbar.classList.toggle('disambiguated',descriptors.some(entry=>entry.pathHint));
    if(!tabs.some(tab=>tab.id===focusedTabId))focusedTabId=activeTabId||tabs[0]?.id;
    assignPaneTabs();tabbar.classList.toggle('split-layout',!!paneLayout?.visible);
    for(const group of paneLayout?.groups||[])group.strip.replaceChildren();
    tabScroll.innerHTML = '';
    const renderTab=(t,i,owner)=>{
      const el = document.createElement('div');
      el.className = 'tab' + (t.id === (owner?owner.tabId:activeTabId) ? ' active' : '')+(t.pinned?' pinned':'')+(t.retention==='preview'?' preview-tab':'');
      const description=descriptors[i],select=document.createElement('button');select.type='button';select.className='tab-select';select.id='file-tab-'+t.id+(owner?'-'+owner.index:'');select.dataset.tabId=String(t.id);select.setAttribute('role','tab');select.setAttribute('aria-controls','viewer');select.setAttribute('aria-selected',String(t.id===(owner?owner.tabId:activeTabId)));select.setAttribute('aria-label',description.name+'，'+description.path+(description.status?'，'+description.status:''));select.tabIndex=t.id===(owner?(owner.tabIds.includes(focusedTabId)?focusedTabId:owner.tabId):focusedTabId)?0:-1;
      select.onfocus=()=>{focusedTabId=t.id;for(const button of (owner?.strip||tabScroll).querySelectorAll('[role="tab"]'))button.tabIndex=button===select?0:-1;};
      const ti = document.createElement('span');
      ti.className = 'tic';
      // 与侧栏树共用同一套类型图标（App.ftIcon），目录网格标签使用网格图标
      ti.innerHTML = t.dir
        ? '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="color:var(--accent)"><rect x="2.4" y="2.4" width="4.6" height="4.6" rx="1"/><rect x="9" y="2.4" width="4.6" height="4.6" rx="1"/><rect x="2.4" y="9" width="4.6" height="4.6" rx="1"/><rect x="9" y="9" width="4.6" height="4.6" rx="1"/></svg>'
        : ((window.App && App.ftIcon) ? App.ftIcon(t.name) : ftIcon(t.name));
      ti.setAttribute('aria-hidden','true');select.appendChild(ti);
      if(t.pinned){const pin=document.createElement('span');pin.className='tab-pin';pin.title='固定标签';pin.setAttribute('aria-hidden','true');pin.innerHTML='<svg class="ic" viewBox="0 0 16 16"><path d="M5 2.5h6M6 2.5v4L3.8 9h8.4L10 6.5v-4M8 9v4.5"/></svg>';select.appendChild(pin);}
      const state=document.createElement('span');state.className='tab-state';state.setAttribute('aria-hidden','true');state.textContent=t.mode==null?'…':t.error||t.mode==='error'?'!':t.dirty?'●':'';state.title=t.mode==null?'加载中':t.error||t.mode==='error'?'读取失败':t.dirty?'未保存':'';select.appendChild(state);
      if(t.retention==='preview'){const note=document.createElement('span');note.className='tab-retention';note.textContent='临时预览';note.setAttribute('aria-hidden','true');select.appendChild(note);}
      const label=document.createElement('span');label.className='tab-label';
      const nm = document.createElement('span');
      nm.className = 'tname';
      // 中段省略：保住编号前缀与扩展名（末尾省略会让一排 tab 全长得一样）
      nm.textContent = t.name;label.appendChild(nm);
      if(description.pathHint){const hint=document.createElement('span');hint.className='tpath';hint.textContent=description.pathHint;label.appendChild(hint);}select.appendChild(label);el.appendChild(select);
      const x = document.createElement('button');x.type='button';x.tabIndex=-1;x.setAttribute('aria-label','关闭 '+description.name+'，'+description.path);
      x.className = 'tclose';
      x.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:11px;height:11px"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>';
      x.onclick = (e) => { e.stopPropagation(); closePaneTab(owner,t); };
      el.appendChild(x);
      el.onclick = e => { if(!tabs.includes(t))return;if(e.detail>=2)keepTab(t);if(owner&&owner!==activePane)focusPane(owner);if(t!==currentTab())activate(tabs.indexOf(t)); };
      el.ondblclick=e=>{if(!e.target.closest('.tclose'))keepTab(t);};
      // 拖拽排序（手动实现：mousedown → mousemove → mouseup）
      el.dataset.path = t.path;
      el.dataset.tabId = String(t.id);
      el.onmousedown = (e) => startDrag(e, el, t);
      // 中键关闭（浏览器/PyCharm 习惯）
      el.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); closePaneTab(owner,t); } };
      el.oncontextmenu = (e) => { e.preventDefault(); if(owner)focusPane(owner);ctxTabMenu(e.clientX, e.clientY, t); };
      el.title = t.path;
      if(owner){const following=owner.tabIds.slice(owner.tabIds.indexOf(t.id)+1).map(id=>owner.strip.querySelector('.tab[data-tab-id="'+id+'"]')).find(Boolean);owner.strip.insertBefore(el,following||null);}else tabScroll.appendChild(el);
    };
    if(paneLayout?.visible){for(const group of paneLayout.groups)for(const id of group.tabIds){const tab=tabs.find(t=>t.id===id);if(tab)renderTab(tab,tabs.indexOf(tab),group);}}else tabs.forEach((tab,i)=>renderTab(tab,i,null));
    // 打开文件过多时合并：右侧「▾ 全部标签」下拉
    if (tabs.length > 1) {
      const all = document.createElement('button');all.type='button';all.setAttribute('aria-label','全部打开的标签，'+tabs.length+' 个');all.setAttribute('aria-haspopup','dialog');
      all.className = 'tab-all';
      all.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:11px;height:11px;margin-right:3px"><path d="M4.5 6.5L8 10l3.5-3.5"/></svg><span>' + tabs.length + '</span>';
      all.title = '全部打开的标签';
      all.onclick = (e) => {
        e.stopPropagation();
        window.TabPicker.open(all);
      };
      (paneLayout?.visible?activePane.strip:tabScroll).appendChild(all);
    }
    renderTabActions();
    storePane();refreshPanes();
    if(paneLayout?.visible){const original=activePane;for(const group of paneLayout.groups){usePane(group);renderTabActions();}usePane(original);}
    for(const group of paneLayout?.groups||[activePane]){if(group.tabId!=null)group.view.setAttribute('aria-labelledby','file-tab-'+group.tabId+(paneLayout?.visible?'-'+group.index:''));else group.view.removeAttribute('aria-labelledby');}
    fitTabLabels();for(const group of paneLayout?.groups||[])revealTab(group.tabId);window.TabPicker?.refresh();
    if(wasTabFocus)focusTab(tabs.some(tab=>tab.id===focusId)?focusId:activeTabId);
    else if(wasAll)document.querySelector('#tab-scroll .tab-all,.editor-pane-tabs .tab-all')?.focus({preventScroll:true});
    syncEmptyState();
    window.Tree?.syncOpenFiles?.();
    if (window.Session) Session.save();
  }

  // ---------- 标签拖拽排序 ----------
  let dragState = null;
  let clickRelease = null;
  function cancelDrag(restore=true) {
    if(!dragState)return;
    const state=dragState;dragState=null;state.cleanup();state.el.classList.remove('dragging');
    if(restore&&state.moved)renderTabs();
  }
  function suppressReleaseClick(release) {
    clickRelease?.();
    const onClick=e=>{if(e.detail===0)return;const same=release&&Math.abs(e.clientX-release.clientX)<4&&Math.abs(e.clientY-release.clientY)<4;clear();if(same){e.preventDefault();e.stopImmediatePropagation();}};
    const clear=()=>{clearTimeout(timer);document.removeEventListener('click',onClick,true);if(clickRelease===clear)clickRelease=null;};
    const timer=setTimeout(clear,400);clickRelease=clear;document.addEventListener('click',onClick,true);
  }
  function startDrag(e, el, tab) {
    clickRelease?.();cancelDrag();
    if(e.button!==0||e.target.closest('.tclose')||!tabs.includes(tab))return;
    const strip=el.parentElement,state={el,tab,strip,startX:e.clientX,startY:e.clientY,moved:false,root:MI.activeRoot,cleanup:null,target:null};dragState=state;
    const hint=document.createElement('div');hint.className='editor-tab-drop';hint.setAttribute('aria-hidden','true');
    const inside=(r,p)=>p.clientX>=r.left&&p.clientX<=r.right&&p.clientY>=r.top&&p.clientY<=r.bottom;
    const targetAt=p=>{
      if(tab.reader)return null;
      if(paneLayout?.visible){for(const group of paneLayout.groups)if(inside(group.section.getBoundingClientRect(),p)&&group!==paneFor(tab))return {group,rect:group.section.getBoundingClientRect()};}
      else{const r=viewer.getBoundingClientRect();if(inside(r,p)){
        if(p.clientX>r.left+r.width*.65)return {direction:'horizontal',rect:{left:r.left+r.width/2,top:r.top,width:r.width/2,height:r.height}};
        if(p.clientY>r.top+r.height*.65)return {direction:'vertical',rect:{left:r.left,top:r.top+r.height/2,width:r.width,height:r.height/2}};
      }}return null;
    };
    const onMove=ev=>{
      if(dragState!==state)return;
      if(!el.isConnected||!tabs.includes(tab)||MI.activeRoot!==state.root){cancelDrag();return;}
      if(!state.moved&&Math.hypot(ev.clientX-state.startX,ev.clientY-state.startY)>5){state.moved=true;el.classList.add('dragging');}
      if(!state.moved)return;
      state.last=ev;state.target=targetAt(ev);
      if(state.target){const r=state.target.rect;Object.assign(hint.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'});if(!hint.isConnected)document.body.append(hint);return;}
      hint.remove();if(!inside(strip.getBoundingClientRect(),ev))return;
      const rows=[...strip.querySelectorAll('.tab')].filter(row=>row!==el&&row.classList.contains('pinned')===!!tab.pinned);
      const ref=rows.find(row=>{const r=row.getBoundingClientRect();return ev.clientX<r.left+r.width/2;});
      strip.insertBefore(el,ref||(tab.pinned?strip.querySelector('.tab:not(.pinned)')||strip.querySelector('.tab-all'):strip.querySelector('.tab-all')));
    };
    const onUp=ev=>{
      if(dragState!==state)return;
      const target=targetAt(ev),moved=state.moved,reorder=inside(strip.getBoundingClientRect(),ev);cancelDrag(false);
      if(!moved)return;suppressReleaseClick(ev);
      if(!tabs.includes(tab)||MI.activeRoot!==state.root){renderTabs();return;}
      if(target?.direction){activate(tabs.indexOf(tab));splitEditor(target.direction,true);}
      else if(target?.group)moveTabToPane(tab,target.group.index);
      else if(reorder)finishDrag(strip);else renderTabs();
    };
    const onCancel=()=>cancelDrag();
    const onKey=ev=>{if(ev.key==='Escape'&&!ev.isComposing&&dragState===state){ev.preventDefault();ev.stopImmediatePropagation();cancelDrag();suppressReleaseClick(state.last||e);}};
    state.cleanup=()=>{hint.remove();document.removeEventListener('mousemove',onMove);document.removeEventListener('mouseup',onUp);document.removeEventListener('pointercancel',onCancel);document.removeEventListener('keydown',onKey,true);window.removeEventListener('blur',onCancel);};
    document.addEventListener('mousemove',onMove);document.addEventListener('mouseup',onUp);document.addEventListener('pointercancel',onCancel);document.addEventListener('keydown',onKey,true);window.addEventListener('blur',onCancel);
  }
  function finishDrag(strip=tabScroll) {
    const order=[...strip.querySelectorAll('.tab')].map(row=>Number(row.dataset.tabId));
    if(paneLayout?.visible){const group=paneLayout.groups.find(g=>g.strip===strip);if(!group||order.length!==group.tabIds.length)return renderTabs();group.tabIds=order;
      const all=paneLayout.groups.flatMap(g=>g.tabIds);tabs.sort((a,b)=>all.indexOf(a.id)-all.indexOf(b.id));
    }else{if(order.length!==tabs.length||new Set(order).size!==tabs.length||tabs.some(t=>!order.includes(t.id)))return renderTabs();tabs.sort((a,b)=>order.indexOf(a.id)-order.indexOf(b.id));}
    orderPinned();renderTabs();
  }

  let tabMenuCleanup=null;
  function ctxTabMenu(x, y, tab, keyboard=false) {
    tabMenuCleanup?.();
    if(!tabs.includes(tab))return;
    const menu = document.getElementById('ctx-menu');
    window.App?.resetCtxMenu?.();
    menu.innerHTML = '';
    const mk = (label, fn) => {
      const d = document.createElement('div');
      d.className = 'ctx-item';
      d.textContent = label;
      d.tabIndex=-1;d.setAttribute('role','menuitem');
      d.onclick = async() => { menu.classList.add('hidden');tabMenuCleanup?.(); if(tabs.includes(tab)){const result=await fn();if(keyboard&&!window.Modal?.stack.length&&(document.activeElement===document.body||menu.contains(document.activeElement)))focusTab(tab.id);return result;} };
      menu.appendChild(d);
    };
    mk('📋 复制完整路径', () => { MI.copyText(tab.path); });
    mk('📄 查看完整路径', () => window.TabPicker.open(tabButton(tab.id),tab.id));
    mk(tab.pinned?'📌 取消固定标签':'📌 固定标签',()=>Shortcuts.execute(tab.pinned?'unpin-tab':'pin-tab',Shortcuts.context(tab)));
    if(tab.retention==='preview')mk('📄 保留标签',()=>Shortcuts.execute('keep-tab',Shortcuts.context(tab)));
    if(!tab.reader){
      mk('◫ 向右拆分',()=>{activate(tabs.indexOf(tab));return splitEditor('horizontal');});
      mk('⬒ 向下拆分',()=>{activate(tabs.indexOf(tab));return splitEditor('vertical');});
      mk('◫ 向右拆分并移动',()=>{activate(tabs.indexOf(tab));return paneLayout?.visible?(paneLayout.setOrientation('horizontal'),moveTabToPane(tab,1)):splitEditor('horizontal',true);});
      mk('⬒ 向下拆分并移动',()=>{activate(tabs.indexOf(tab));return paneLayout?.visible?(paneLayout.setOrientation('vertical'),moveTabToPane(tab,1)):splitEditor('vertical',true);});
      if(paneLayout?.visible){mk('↔ 移动到另一编辑组',()=>moveTabToPane(tab,paneFor(tab)?.index===0?1:0));mk('◻ 合并编辑区',()=>collapsePanes());}
    }
    if (window.GitLog && GitLog.showFileHistory) mk('🕘 显示文件历史', () => Shortcuts.execute('file-history', Shortcuts.context(tab)));
    if (tab.mode === 'edit') mk('⑂ Blame 注解', () => { if (tab !== currentTab()) activate(tabs.indexOf(tab)); toggleBlame(); });
    // 以所在文件夹为项目根打开；文件就在当前项目根下时无意义，不显示
    const pdir = (tab.path || '').replace(/[\\/][^\\/]+$/, '');
    if (pdir && pdir !== MI.activeRoot) mk('🗃 作为项目打开（所在文件夹）', () => { if (window.App) App.openProject(tab.path.replace(/[\\/][^\\/]+$/, '')); });
    // 导出为 HTML：只在 Markdown 文件上出现（导出器复用预览的渲染管线，
    // 保证导出的就是所见的东西）。注意正则要 `\.` —— 写成 `.` 会匹配任意字符。
    if (/\.(md|markdown)$/i.test(tab.name) && window.MdExport) mk('⇩ 导出为 HTML', () => MdExport.exportTab(tab));
    mk('✕ 关闭', () => closePaneTab(paneFor(tab),tab));
    const hasPinned=tabs.some(t=>t.pinned);
    mk(hasPinned?'🗂 关闭其他（保留固定）':'🗂 关闭其他', () => closeOthers(tab));
    mk(hasPinned?'🗑 关闭未固定标签':'🗑 关闭全部', () => closeUnpinned());
    if(hasPinned)mk('🗑 关闭全部（含固定）', () => requestClose([...tabs]));
    if(ClosedTabs.state().count)mk('↶ 重新打开关闭的文件', () => Shortcuts.execute('reopen-closed-file'));
    menu.classList.remove('hidden');
    const mw = menu.offsetWidth || 180, mh = menu.offsetHeight || 220;
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - mw - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - mh - 8)) + 'px';
    if(keyboard){menu.setAttribute('role','menu');menu.setAttribute('aria-label','标签操作');const rows=[...menu.children];rows[0]?.focus();
      const onKey=e=>{if(menu.classList.contains('hidden')||!tabs.includes(tab)){tabMenuCleanup?.();return;}if(e.isComposing||e.keyCode===229||window.Modal?.stack.length)return;
        if(['ArrowDown','ArrowUp','Home','End','Enter',' ','Escape','Tab'].includes(e.key)){e.preventDefault();e.stopImmediatePropagation();const at=rows.indexOf(document.activeElement);
          if(e.key==='Escape'||e.key==='Tab'){menu.classList.add('hidden');tabMenuCleanup?.();if(e.key==='Tab')focusEditor();else focusTab(tab.id);}
          else if(e.key==='Enter'||e.key===' ')rows[Math.max(0,at)]?.click();
          else rows[e.key==='Home'?0:e.key==='End'?rows.length-1:(at+(e.key==='ArrowUp'?-1:1)+rows.length)%rows.length]?.focus();}
      };tabMenuCleanup=()=>{document.removeEventListener('keydown',onKey,true);menu.removeAttribute('role');menu.removeAttribute('aria-label');tabMenuCleanup=null;};document.addEventListener('keydown',onKey,true);
    }
  }

  // ---------- 视图渲染 ----------
  let viewGeneration = 0;
  function editorScope(tab, parent) {
    const group=activePane, epoch=viewGeneration, project=MI.activeRoot, path=tab.path, generation=tab.pathGeneration||0, mode=tab.mode;
    return () => {const owner=viewer.contains(parent)?activePane:paneLayout?.groups.find(g=>g.view.contains(parent))||group;return epoch===(owner===activePane?viewGeneration:owner.generation) && MI.activeRoot===project && currentTab()===tab && tabs.includes(tab) && owner===activePane
      && tab.path===path && (tab.pathGeneration||0)===generation && tab.mode===mode && parent.isConnected;};
  }
  function renderView() {
    try{return renderViewBody();}finally{storePane();refreshPanes();}
  }
  function renderViewBody() {
    viewGeneration++;
    closeFind();
    blameOn = false; // 切换标签/视图后 gutter 已重建，注解需重新开启
    // ⚠ 先判断「这一帧有没有内容可画」，再销毁旧编辑器 / 清空容器。
    //   新标签是「先 activate 再 loadTab」，而 loadTab 要 await 读盘 —— 旧写法上来就
    //   viewer.innerHTML = ''，于是"正在读盘"的那段时间编辑区是**空白的**：
    //   切成一个还没打开过的文件时看到的那一帧闪，就是它。
    //   现在内容没就绪就保留旧画面（编辑器也不销毁），loadTab 完成后会再调一次
    //   renderView 把新内容画上 —— 体验与 VS Code / Cursor 一致。
    if (currentTab() && currentTab().mode == null) {
      window.App?.updateStatusbar({selectedChars:0});
      cmApi?.setReadOnly?.(true);
      for (const ta of viewer.querySelectorAll('textarea.editor')) ta.readOnly=true;
      for(const child of viewer.children)child.inert=true;
      viewer.querySelector('.viewer-loading')?.remove();
      const loading=document.createElement('div');loading.className='viewer-loading';loading.setAttribute('role','status');
      loading.textContent='正在加载「'+currentTab().name+'」'+(cmApi?.__tab?'；「'+cmApi.__tab.name+'」画面只读':'；原画面只读');
      viewer.prepend(loading);return;
    }
    // 切换视图前保存 CM 编辑器状态（撤销历史/光标）
    if (cmApi) {
      rememberPaneEditor();
      cmApi.destroy();
      cmApi = null;
    }
    for (const tab of tabs) if(tab.ta&&viewer.contains(tab.ta))tab.ta=null;
    window.PreviewLocation?.clear();
    for(const child of viewer.children)child.previewDispose?.();
    viewer.innerHTML = '';
    syncEmptyState();
    if (!currentTab()) { if(paneLayout?.visible){const message=document.createElement('div');message.className='editor-pane-empty';message.textContent='将文件标签拖到这里，或打开文件';viewer.append(message);}window.App?.updateStatusbar({selectedChars:0}); return; }
    const tab = currentTab();
    const local=activePane.states.get(tab.id);
    if(local){if(TextLines.raw(local.state)===tab.content)tab.cmState=local.state;else tab.cmState=null;tab.scrollTop=local.top;tab.scrollLeft=local.left;}
    const isMarkdown = /\.(md|markdown)$/i.test(tab.name);
    // 模式切换会改变当前文件操作的选中态。
    renderTabActions();

    // 状态栏：文件 + 行数（公共区域，edit/preview/error 都更新）
    if (window.App) App.updateStatusbar({
      file: tab.path,
      selectedChars: 0,
      lines: tab.content ? tab.content.split('\n').length : 0,
      encoding: formatLabel(tab),
      encodingEnabled: canChooseEncoding(tab),
      eol: tab.eol,
    });
    // 刷新大纲（md 文件）
    if (window.App) App.refreshOutline(tab);

    if(tab.dir){window.DirGrid?.mount?.(tab,viewer);return;}
    if(tab.reader){Reader.mount(tab,viewer);return;}
    if (tab.mode === 'error') {
      const msg = document.createElement('div');
      msg.className = 'viewer-msg';
      if (tab.officeOld) {
        // 老版 Office 二进制格式：前端无法解析
        msg.innerHTML = `<div class="big-ic"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:32px;height:32px;opacity:.65"><path d="M4 2.5h5.5L13 6v7.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1z"/><path d="M9.5 2.5V6H13"/></svg></div>` +
          `老版 Office 格式（.${extOf(tab.name)}）暂不支持预览<br>` +
          `建议转换为 .${extOf(tab.name)}x 新格式后查看`;
        const btnOld = document.createElement('button');
        btnOld.className = 'vt-btn';
        btnOld.style.marginTop = '12px';
        btnOld.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 3.5h6v6M12.5 3.5L5 11"/><path d="M10.5 9.5v3h-7v-7h3"/></svg>用系统默认程序打开';
        btnOld.title = '调用系统关联程序打开该文件';
        btnOld.onclick = () => { try { window.myIDE.shell.openExternal('file:///' + tab.path.split('\\').join('/')); } catch {} };
        msg.appendChild(btnOld);
      } else {
        const bigSvg = tab.binary
          ? '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:32px;height:32px;opacity:.65"><rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><path d="M5.5 6h1.5v4H5.5zM9.5 6v4M9 6h1"/></svg>'
          : '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:32px;height:32px;opacity:.65"><path d="M8 2.2l5.2 2.8v6L8 13.8 2.8 11V5L8 2.2z"/><path d="M2.8 5L8 7.8 13.2 5M8 7.8v6"/></svg>';
        msg.innerHTML = `<div class="big-ic">${bigSvg}</div>` +
          (tab.binary ? `二进制文件（${fmtSize(tab.size)}），不支持预览` : tab.tooLarge ? `文件过大（${fmtSize(tab.size)}），超出 8MB 文本编辑限制` : '');
        if(!tab.binary&&!tab.tooLarge){
          msg.appendChild(document.createTextNode('读取失败: '+tab.error));
          const retry=document.createElement('button');retry.className='vt-btn';retry.textContent='重试读取';
          retry.onclick=()=>{if(currentTab()!==tab||!msg.isConnected)return;tab.error=null;tab.mode=null;renderTabs();renderView();tab.loadPromise=loadTab(tab);};
          msg.appendChild(retry);
        }
      }
      viewer.appendChild(msg);
      return;
    }

    if (tab.mode === 'drawio') {
      renderDrawio(tab);
      return;
    }

    if (tab.mode === 'live') {
      tab.ta = null;
      renderMarkdownCm(tab, true);
      return;
    }

    if (tab.mode === 'source') {
      tab.ta = null;
      renderMarkdownCm(tab, false);
      return;
    }

    if (tab.mode === 'edit' || tab.mode === 'split') {
      // 代码文件（非 Markdown）：CM6 语法高亮编辑器（替代 textarea）
      if (!isMarkdown) { renderCodeCm(tab); return; }
      const splitOn = tab.mode === 'split' || (tab.mode === 'edit' && isMarkdown && tab.splitPreview !== false);
      // 行号 gutter + textarea
      const wrap = document.createElement('div');
      wrap.className = 'editor-wrap';
      const gutter = document.createElement('div');
      gutter.className = 'editor-gutter';
      wrap.appendChild(gutter);
      const ta = document.createElement('textarea');
      const ownsEditor=editorScope(tab,wrap);
      ta.className = 'editor';
      ta.value = tab.content ?? '';
      ta.spellcheck = false;
      const reportPos = () => {
        if(ownsEditor() && tab.ta===ta)refreshSelectionStatus();
      };
      const lineCount = () => ta.value.split('\n').length;
      let lastLines = -1; // 强制首次渲染
      const renderGutter = () => {
        const n = lineCount();
        if (n === lastLines) return; // 行数未变不重建
        lastLines = n;
        gutter.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n');
      };
      renderGutter();
      // Markdown 分屏：右侧实时预览（预览下修改）
      let previewPane = null;
      let mdRefreshTimer = null;
      const refreshPreview = () => {
        if (!previewPane) return;
        const fn = MI.renderFor({ path: tab.path, name: tab.name, ext: extOf(tab.name) });
        previewPane.innerHTML = '';
        const node = fn ? fn({ path: tab.path, name: tab.name, ext: extOf(tab.name), content: ta.value }) : null;
        if (node instanceof HTMLElement) previewPane.appendChild(node);
        else previewPane.textContent = node == null ? '' : String(node);
      };
      // 滚动同步：行号跟随 + 预览按比例跟随（Obsidian 式分屏阅读体验）
      ta.addEventListener('scroll', () => {
        gutter.scrollTop = ta.scrollTop;
        tab.scrollTop = ta.scrollTop; // 切换文件后恢复上次位置
        if (previewPane && !previewScrolling) {
          const maxTa = ta.scrollHeight - ta.clientHeight;
          if (maxTa > 0) {
            const ratio = ta.scrollTop / maxTa;
            previewPane.scrollTop = ratio * (previewPane.scrollHeight - previewPane.clientHeight);
          }
        }
      });
      // 用户滚预览 → 暂停跟随 800ms（避免双向抖动）
      let previewScrolling = false;
      let previewScrollTimer = null;
      ta.addEventListener('input', (event) => {
        if (tab.__extLoading||tab.__syncing) return;
        if(!ownsEditor()||tab.ta!==ta){ta.value=tab.content||'';return;}
        const change=mapTextChange(tab.content,ta.value);
        const preserve = ta.__movingLines || ta.__movedLines && ['historyUndo','historyRedo'].includes(event.inputType);
        tab.content = (preserve ? TextLines.preserveEndings(tab.content || '', ta.value) : null) ?? TextLines.reconcile(tab.content || '', ta.value);
        markEdited(tab,change);syncPaneDocument(tab);
        scheduleAutosave(); // 自动保存：停止输入 3 秒后写盘
        reportPos();
        renderGutter();
        if (previewPane) {
          clearTimeout(mdRefreshTimer);
          mdRefreshTimer = setTimeout(refreshPreview, 200);
        }
      });
      ta.addEventListener('keyup', reportPos);
      ta.addEventListener('click', reportPos);
      ta.addEventListener('select', reportPos);
      ta.addEventListener('keydown', (e) => {
        handlePairing(e, ta);
        if (e.defaultPrevented) return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveSnapshot(tab, false); }
        if (e.key === 'Tab' && !e.shiftKey) {
          e.preventDefault();
          const s = ta.selectionStart, en = ta.selectionEnd;
          ta.setRangeText('    ', s, en, 'end');
          ta.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
      ta.__refreshDocument=()=>{renderGutter();refreshPreview();};
      wrap.appendChild(ta);
      // 恢复上次滚动位置（用户报告：每次点击文件都回到开头）
      if (tab.scrollTop) { try { ta.scrollTop = tab.scrollTop; } catch {} }
      if (splitOn) {
        const split = document.createElement('div');
        split.className = 'md-split';
        // 可拖动分割条（比例持久化）
        const divider = document.createElement('div');
        divider.className = 'md-split-divider';
        divider.title = '拖动调整分屏比例';
        try {
          const savedRatio = parseFloat(localStorage.getItem('myide-md-split'));
          if (savedRatio >= 0.2 && savedRatio <= 0.8) wrap.style.flex = '0 0 ' + (savedRatio * 100) + '%';
        } catch {}
        divider.addEventListener('mousedown', (e) => {
          e.preventDefault();
          divider.classList.add('dragging');
          const overlay = document.createElement('div');
          overlay.className = 'editor-pane-drag-overlay';
          overlay.style.cssText = 'position:fixed;inset:0;z-index:99999;cursor:col-resize;';
          document.body.appendChild(overlay);
          const rect = split.getBoundingClientRect();
          const apply = (x) => {
            const ratio = Math.min(0.8, Math.max(0.2, (x - rect.left) / rect.width));
            wrap.style.flex = '0 0 ' + (ratio * 100) + '%';
          };
          const onMove = (ev) => apply(ev.clientX);
          const onUp = () => {
            overlay.remove();
            divider.classList.remove('dragging');
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            const m = /^([\d.]+)%$/.exec(wrap.style.flexBasis || wrap.style.flex || '');
            if (m) { try { localStorage.setItem('myide-md-split', String(parseFloat(m[1]) / 100)); } catch {} }
          };
          document.addEventListener('mousemove', onMove);
          document.addEventListener('mouseup', onUp);
        });
        split.appendChild(wrap);
        split.appendChild(divider);
        const previewWrap = document.createElement('div');
        previewWrap.className = 'md-split-preview-wrap';
        previewPane = document.createElement('div');
        previewPane.className = 'md-split-preview';
        // 用户滚预览 → 暂停「编辑→预览」跟随，防抖恢复
        previewPane.addEventListener('scroll', () => {
          previewScrolling = true;
          clearTimeout(previewScrollTimer);
          previewScrollTimer = setTimeout(() => { previewScrolling = false; }, 800);
        });
        previewWrap.appendChild(previewPane);
        split.appendChild(previewWrap);
        viewer.appendChild(split);
        refreshPreview();
        const navCtrl = mountMdHeadingNav(previewWrap, tab, { scroller: previewPane, getContent: () => ta.value });
        if (navCtrl) {
          let splitNavTimer = null;
          ta.addEventListener('input', () => { clearTimeout(splitNavTimer); splitNavTimer = setTimeout(() => navCtrl.sync(), 220); });
          split.previewDispose = () => { clearTimeout(splitNavTimer); navCtrl.dispose(); };
        }
      } else {
        viewer.appendChild(wrap);
      }
      tab.ta = ta;
      refreshSelectionStatus();
      return;
    }

    // 预览模式：交给插件渲染
    const fn = MI.renderFor({ path: tab.path, name: tab.name, ext: extOf(tab.name) });
    const node = tab.preparedPreview || (fn ? fn({ path: tab.path, name: tab.name, ext: extOf(tab.name), content: tab.content,htmlDiskPreview:!!tab.htmlDiskPreview }) : null);
    tab.preparedPreview=null;
    if (node instanceof HTMLElement) {
      viewer.appendChild(node);
      // 滚动位置：恢复上次 + 实时记录（切回文件不回开头）
      const scroller = node.matches('.md-view') ? node : (node.querySelector('.md-view') || node);
      try {
        if (tab.scrollTop) scroller.scrollTop = tab.scrollTop;
        scroller.addEventListener('scroll', () => { tab.scrollTop = scroller.scrollTop; }, { passive: true });
      } catch {}
      if (isMarkdown) mountMdHeadingNav(viewer, tab, { scroller, getContent: () => tab.content || '' });
    }
    else {
      // 插件返回字符串（如美化 JSON）→ 源码编辑
      tab.content = node ?? tab.content;
      tab.mode = 'edit';
      renderView();
    }
  }

  function fmtSize(n) { return !Number.isFinite(n)||n<0?'大小未知':n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1024).toFixed(1) + ' KB'; }

  // ---------- Markdown 左侧悬浮标题跳转轨（与 AI 面板 #ai-message-nav 同源交互） ----------
  // 极简竖向刻度线浮在阅读区左侧留白内：悬停展开标题气泡、点击平滑跳转、滚动自动同步当前章节。
  function parseMdHeadings(content) {
    if (window.Outline?.parse) return Outline.parse(content);
    const out = [], lines = String(content || '').split('\n');
    let inFence = false;
    const re = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; continue; }
      if (inFence) continue;
      const m = re.exec(line);
      if (m) out.push({ level: m[1].length, text: m[2].trim(), line: i + 1 });
    }
    return out;
  }

  function mountMdHeadingNav(host, tab, { scroller, cm, getContent } = {}) {
    if (!host || !scroller) return null;
    const nav = document.createElement('nav');
    nav.className = 'md-heading-nav';
    nav.setAttribute('aria-label', '标题跳转');
    nav.hidden = true;
    const preview = document.createElement('div');
    preview.className = 'md-heading-preview';
    preview.setAttribute('aria-hidden', 'true');
    preview.hidden = true;
    const lvEl = document.createElement('span');
    lvEl.className = 'md-hp-lv';
    const txEl = document.createElement('span');
    txEl.className = 'md-hp-tx';
    preview.append(lvEl, txEl);

    const raf = window.requestAnimationFrame ? window.requestAnimationFrame.bind(window) : (fn => setTimeout(fn, 0));
    const caf = window.cancelAnimationFrame ? window.cancelAnimationFrame.bind(window) : clearTimeout;
    const motionAllowed = () => !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const atBottom = () => scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 8;

    let headings = [], buttons = [], activeIdx = -1, selectedIdx = -1, selectedTop = 0;
    let frame = null, scrollFrame = null, jumping = false, disposed = false;

    function cancelScroll() {
      if (scrollFrame == null) return;
      caf(scrollFrame);
      scrollFrame = null;
      selectedIdx = -1;
    }

    function showPreview(button) {
      const idx = Number(button.dataset.index);
      const h = headings[idx];
      if (!h) return;
      lvEl.textContent = 'H' + h.level;
      const raw = String(h.text || '').trim().replace(/\s+/g, ' ');
      const excerpt = Array.from(raw.slice(0, 200)).slice(0, 96).join('');
      txEl.textContent = excerpt + (excerpt.length < raw.length ? '…' : '');
      preview.hidden = false;
      const tick = button.getBoundingClientRect();
      const hostRect = host.getBoundingClientRect();
      const offset = tick.top + (tick.height - preview.offsetHeight) / 2 - hostRect.top;
      preview.style.top = Math.max(6, Math.min(offset, host.clientHeight - preview.offsetHeight - 6)) + 'px';
    }

    function setActive(idx) {
      if (idx === activeIdx) return;
      if (activeIdx >= 0 && buttons[activeIdx]) {
        buttons[activeIdx].removeAttribute('aria-current');
        buttons[activeIdx].tabIndex = -1;
      }
      activeIdx = idx;
      const btn = buttons[idx];
      if (!btn) return;
      btn.setAttribute('aria-current', 'true');
      btn.tabIndex = 0;
      if (btn.offsetTop < nav.scrollTop) nav.scrollTop = btn.offsetTop;
      else if (btn.offsetTop + btn.offsetHeight > nav.scrollTop + nav.clientHeight) {
        nav.scrollTop = btn.offsetTop + btn.offsetHeight - nav.clientHeight;
      }
    }

    function findActiveIndex() {
      if (!headings.length) return -1;
      if (selectedIdx >= 0 && selectedIdx < headings.length) return selectedIdx;
      if (atBottom() && scroller.scrollTop > 0) return headings.length - 1;
      if (cm?.view?.dom?.isConnected) {
        try {
          const block = cm.view.lineBlockAtHeight(scroller.scrollTop + 28);
          const topLine = cm.view.state.doc.lineAt(block.from).number;
          let lo = 0, hi = headings.length - 1;
          while (lo < hi) {
            const mid = Math.ceil((lo + hi) / 2);
            if (headings[mid].line <= topLine) lo = mid;
            else hi = mid - 1;
          }
          return lo;
        } catch {}
      }
      const md = scroller.matches('.md-view') ? scroller : scroller.querySelector('.md-view');
      const domHeadings = md ? [...md.querySelectorAll('h1,h2,h3,h4,h5,h6')] : [];
      if (domHeadings.length) {
        const sTop = scroller.getBoundingClientRect().top + 28;
        let lo = 0, hi = Math.min(headings.length, domHeadings.length) - 1;
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2);
          if (domHeadings[mid].getBoundingClientRect().top <= sTop) lo = mid;
          else hi = mid - 1;
        }
        return lo;
      }
      return 0;
    }

    function refreshActive() {
      frame = null;
      if (disposed || !headings.length) return;
      setActive(findActiveIndex());
    }

    function scheduleActive() {
      if (disposed || frame != null) return;
      frame = raf(refreshActive);
    }

    function pulseHeading(el) {
      if (!el) return;
      if (motionAllowed() && el.animate) {
        el.animate([
          { outline: '2px solid var(--accent)', outlineOffset: '3px' },
          { outline: '2px solid transparent', outlineOffset: '3px' },
        ], { duration: 550, easing: 'ease-out' });
      } else {
        el.style.outline = '2px solid var(--accent)';
        setTimeout(() => { el.style.outline = ''; }, 900);
      }
    }

    function smoothScrollTo(top, done) {
      const from = scroller.scrollTop;
      if (!motionAllowed() || Math.abs(from - top) <= 1) {
        scroller.scrollTop = top;
        done?.();
        scheduleActive();
        return;
      }
      const start = performance.now();
      const move = now => {
        if (disposed) { scrollFrame = null; return; }
        const progress = Math.min(1, (now - start) / 240);
        scroller.scrollTop = from + (top - from) * (1 - (1 - progress) ** 3);
        if (progress < 1) scrollFrame = raf(move);
        else {
          scrollFrame = null;
          done?.();
          scheduleActive();
        }
      };
      scrollFrame = raf(move);
    }

    async function jump(idx) {
      const h = headings[idx];
      if (!h) return;
      preview.hidden = true;
      cancelScroll();
      selectedIdx = idx;
      setActive(idx);
      if (cm?.view?.dom?.isConnected) {
        const doc = cm.view.state.doc;
        const lineNo = Math.max(1, Math.min(h.line, doc.lines));
        const from = doc.line(lineNo).from;
        jumping = true;
        try {
          if (tab === currentTab() && cmApi === cm) {
            await navigateTo({ documentId: tab.id, path: tab.path, revision: tab.editRevision, line: lineNo, headingIndex: idx });
          } else {
            cm.view.dispatch({
              selection: { anchor: from },
              effects: CM6.View.EditorView.scrollIntoView(from, { y: 'start', yMargin: 16 }),
            });
            cm.focus?.();
          }
        } finally {
          jumping = false;
        }
        if (disposed) return;
        selectedTop = scroller.scrollTop;
        setActive(idx);
        window.Outline?.followCursor?.(lineNo);
        return;
      }
      const md = scroller.matches('.md-view') ? scroller : scroller.querySelector('.md-view');
      const target = md?.querySelectorAll('h1,h2,h3,h4,h5,h6')[idx];
      if (!target) return;
      const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      selectedTop = Math.max(0, Math.min(scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16, maxTop));
      smoothScrollTo(selectedTop, () => pulseHeading(target));
    }

    function sync() {
      if (disposed) return;
      const next = parseMdHeadings(getContent ? getContent() : (tab.content || ''));
      const same = next.length === headings.length && next.every((h, i) => h.level === headings[i].level && h.text === headings[i].text && h.line === headings[i].line);
      if (same) { scheduleActive(); return; }
      headings = next;
      nav.replaceChildren();
      buttons = [];
      activeIdx = -1;
      selectedIdx = -1;
      preview.hidden = true;
      if (!headings.length) { nav.hidden = true; return; }
      const minLv = Math.min(...headings.map(h => h.level));
      const frag = document.createDocumentFragment();
      headings.forEach((h, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.index = String(idx);
        btn.dataset.level = String(h.level);
        btn.dataset.depth = String(Math.min(3, Math.max(0, h.level - minLv)));
        btn.setAttribute('aria-label', 'H' + h.level + ' ' + h.text);
        btn.tabIndex = idx === 0 ? 0 : -1;
        buttons.push(btn);
        frag.append(btn);
      });
      nav.append(frag);
      nav.hidden = false;
      scheduleActive();
    }

    nav.addEventListener('pointerover', event => {
      const btn = event.target.closest('button');
      if (btn) showPreview(btn);
    });
    nav.addEventListener('pointerleave', () => { preview.hidden = true; });
    nav.addEventListener('focusin', event => {
      if (event.target.matches('button')) showPreview(event.target);
    });
    nav.addEventListener('focusout', () => { preview.hidden = true; });
    nav.addEventListener('scroll', () => { preview.hidden = true; }, { passive: true });
    nav.addEventListener('click', event => {
      const btn = event.target.closest('button');
      if (btn) jump(Number(btn.dataset.index));
    });
    nav.addEventListener('keydown', event => {
      if (event.key === 'Escape') { preview.hidden = true; return; }
      const btn = event.target.closest('button');
      if (!btn) return;
      const idx = Number(btn.dataset.index);
      const target = { ArrowUp: idx - 1, ArrowDown: idx + 1, Home: 0, End: headings.length - 1 }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      const next = buttons[Math.max(0, Math.min(headings.length - 1, target))];
      if (!next) return;
      next.focus({ preventScroll: true });
      if (next.offsetTop < nav.scrollTop || next.offsetTop + next.offsetHeight > nav.scrollTop + nav.clientHeight) {
        nav.scrollTop = next.offsetTop - nav.clientHeight / 2;
        raf(() => { if (!disposed && document.activeElement === next) showPreview(next); });
      }
    });

    const onScroll = () => {
      if (!jumping && scrollFrame == null && selectedIdx >= 0 && Math.abs(selectedTop - scroller.scrollTop) > 4) {
        selectedIdx = -1;
      }
      scheduleActive();
    };
    const onCancel = () => { cancelScroll(); };
    const onKeyCancel = event => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) cancelScroll();
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    scroller.addEventListener('wheel', onCancel, { passive: true });
    scroller.addEventListener('pointerdown', onCancel);
    scroller.addEventListener('keydown', onKeyCancel);

    nav.previewDispose = () => {
      disposed = true;
      cancelScroll();
      if (frame != null) { caf(frame); frame = null; }
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('wheel', onCancel);
      scroller.removeEventListener('pointerdown', onCancel);
      scroller.removeEventListener('keydown', onKeyCancel);
    };
    host.append(nav, preview);
    sync();
    return { sync, dispose: nav.previewDispose };
  }

  // ---------- Markdown 编辑（CodeMirror 6） ----------
  // live：Obsidian 式 Live Preview（光标行源码 / 其余行渲染）
  // source：纯源码模式（同一编辑器，关闭装饰层）
  let cmApi = null;
  let cmOutlineTimer = null;
  let blameOn = false; // Git Blame 注解开关（仅代码编辑模式；编辑即失效）

  // ---------- Git Blame 注解（PyCharm Annotate 式，编辑器 gutter 显示每行作者/日期） ----------
  async function toggleBlame() {
    const tab = currentTab();
    if (!tab || !cmApi || !cmApi.setBlame) { MI.toast('Blame 注解仅支持代码编辑模式', 'err'); return; }
    if (blameOn) { blameOn = false; cmApi.setBlame(null); return; }
    const root = window.App && App.root;
    if (!root) { MI.toast('请先打开一个项目', 'err'); return; }
    const fp = String(tab.path).replace(/\\/g, '/');
    const rp = String(root).replace(/\\/g, '/');
    if (fp.toLowerCase().indexOf(rp.toLowerCase() + '/') !== 0) { MI.toast('文件不在当前项目内', 'err'); return; }
    const rel = fp.slice(rp.length + 1);
    const r = await window.myIDE.git.blame(root, rel);
    if (r.error) { MI.toast(r.error, 'err'); return; }
    blameOn = true;
    cmApi.setBlame(r.lines);
  }
  function closeBlame() { blameOn = false; if (cmApi && cmApi.setBlame) cmApi.setBlame(null); }

  // 编辑器右键菜单（代码编辑区）：Blame 注解 / 文件历史
  function showEditorMenu(x, y) {
    const menu = document.getElementById('ctx-menu');
    window.App?.resetCtxMenu?.();
    menu.innerHTML = '';
    const mk = (label, fn) => {
      const d = document.createElement('div');
      d.className = 'ctx-item';
      d.textContent = label;
      d.onclick = () => { menu.classList.add('hidden'); fn(); };
      menu.appendChild(d);
    };
    mk(blameOn ? '✕ 关闭 Blame 注解' : '⑂ Git Blame 注解', () => toggleBlame());
    mk('🕘 显示文件历史', () => { if (window.GitLog) return Shortcuts.execute('file-history'); });
    // 交给 AI：内容整理最顺手的入口 —— 选中一段右键就够，不用去面板里描述「哪一段」
    if (window.AiPanel && AiPanel.fromEditor) {
      mk('✨ 用 AI 解释选中内容', () => AiPanel.fromEditor('explain'));
      mk('✏️ 用 AI 修正选中内容', () => AiPanel.fromEditor('fix'));
      mk('🔧 用 AI 改进选中内容', () => AiPanel.fromEditor('improve'));
      mk('📄 用 AI 整理这个文件', () => AiPanel.fromEditor('doc'));
    }
    menu.classList.remove('hidden');
    const mw = menu.offsetWidth || 200, mh = menu.offsetHeight || 180;
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - mw - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - mh - 8)) + 'px';
  }

  function renderMarkdownCm(tab, live) {
    const wrap = document.createElement('div');
    wrap.className = 'editor-cm-wrap';
    viewer.appendChild(wrap);
    if (!window.MdEditor) {
      wrap.innerHTML = '<div class="viewer-msg">CM6 未加载（vendor/cm6-bundle.min.js 缺失）</div>';
      return;
    }
    MdEditor.__baseDir = tab.path ? tab.path.split(/[\\/]/).slice(0, -1).join('/') : '';
    MdEditor.__openLink = (href) => openMdLink(tab, href);
    // 粘贴图片：策略集中在 MdPasteImage 里（存储位置可配置、防撞名、大小上限）。
    // 旧实现是这里的一段内联代码，问题见 md-paste-image.js 顶部注释。
    MdEditor.__onPasteImage = async (file) => {
      const result = await window.MdPasteImage.save(file, tab.path);
      if (result.error) { MI.toast('图片保存失败：' + result.error, 'err'); return null; }
      return result.ref;
    };

    let mdHeadingNav = null;
    cmApi = MdEditor.create({
      parent: wrap,
      canEdit: editorScope(tab,wrap),
      doc: tab.content || '',
      state: tab.cmState || null,
      live,
      onChange: (val,changes) => {
        if (tab.__extLoading) return; // 外部重载写入：不标 dirty、不触发自动保存（防写回抖动）
        tab.content = val;
        markEdited(tab,changes?(position,assoc)=>changes.mapPos(position,assoc):null);syncPaneDocument(tab,changes);
        scheduleAutosave();
        clearTimeout(cmOutlineTimer);
        cmOutlineTimer = setTimeout(() => {
          if (currentTab()===tab&&window.App) App.refreshOutline(tab);
          mdHeadingNav?.sync();
        }, 300);
      },
      // 大纲跟随光标：编辑器滚到哪一节，大纲就把那一行点亮（Outline 内部做二分 + 快路径）
      onCursor: (_line, _col, _head, state) => { if(currentTab()===tab){refreshSelectionStatus(state);window.Outline?.followCursor?.(_line);} },
    });
    cmApi.__tab = tab;
    cmApi.__mdContext={baseDir:MdEditor.__baseDir,openLink:MdEditor.__openLink,onPasteImage:MdEditor.__onPasteImage};
    refreshSelectionStatus();
    tab.ta = null;
    // 滚动位置实时记录 + 切回恢复（用户报告：每次点击文件都回到开头）
    try {
      const sd = cmApi.view.scrollDOM;
      sd.addEventListener('scroll', () => { tab.scrollTop = sd.scrollTop; }, { passive: true });
      if (tab.scrollTop) sd.scrollTop = tab.scrollTop;
      mdHeadingNav = mountMdHeadingNav(viewer, tab, { scroller: sd, cm: cmApi, getContent: () => tab.content || '' });
    } catch {}
    scheduleEditorFocus(cmApi,tab);
  }

  function renderDrawio(tab) {
    const host = viewer, root = MI.activeRoot, path = tab.path;
    let panel;
    const ownsDiagram = () => MI.activeRoot === root && tabs.includes(tab) && tab.path === path &&
      host.contains(panel) && tab.diagramView === panel;
    let canvasXml = tab.content;
    const onDispose = state => {
      if (tab.diagramView !== panel) return;
      if (state && canvasXml === tab.content) tab.diagramCanvasView = { xml: canvasXml, ...state };
      else delete tab.diagramCanvasView;
      delete tab.diagramView;
    };
    const storeXml = xml => {
      if (xml === tab.content) return;
      tab.content = xml;
      markEdited(tab);
      scheduleAutosave();
    };
    const canvas = DrawioCanvas.read(tab.content);
    if (canvas) {
      if (!canvas.items) {
        const message = document.createElement('div');
        message.className = 'viewer-msg';
        message.textContent = '图文画布包含无法读取的内容。可通过「查看源码」检查原文件。';
        host.append(message);
        return;
      }
      panel = DrawioCanvas.mount(host, {
        canvas,
        viewState: tab.diagramCanvasView?.xml === tab.content ? tab.diagramCanvasView : null,
        isCurrent: ownsDiagram,
        onChange: (xml, limit) => {
          const bytes = tab.encoding.startsWith('utf16') ? xml.length * 2 + 2 : new Blob([xml]).size + 3;
          if (bytes > limit) return false;
          canvasXml = xml;
          storeXml(xml);
          return true;
        },
        onSave: () => { if (ownsDiagram()) void saveSnapshot(tab, false); },
        onDispose,
      });
      tab.diagramView = panel;
      const origin = document.activeElement;
      setTimeout(() => {
        if (ownsDiagram() && currentTab() === tab && !window.Modal?.stack?.length &&
          (document.activeElement === origin || document.activeElement === document.body)) panel.focusEditor();
      }, 0);
      return;
    }
    panel = DrawioEditor.mount(host, {
      getXml: () => tab.content,
      title: tab.name,
      onFocus: () => {
        const group = paneLayout?.groups.find(group => group.view === host);
        if (group && ownsDiagram()) focusPane(group);
      },
      onChange: (xml, save) => {
        if (!ownsDiagram()) return;
        storeXml(xml);
        if (save) void saveSnapshot(tab, false);
      },
      onDispose,
    });
    tab.diagramView = panel;
  }

  // ---------- 代码文件编辑（CodeMirror 6 + 语法高亮） ----------
  function renderCodeCm(tab) {
    const wrap = document.createElement('div');
    wrap.className = 'editor-code-wrap';
    viewer.appendChild(wrap);
    if (!window.CodeEditor) {
      wrap.innerHTML = '<div class="viewer-msg">CM6 未加载（vendor/cm6-bundle.min.js 缺失）</div>';
      return;
    }
    cmApi = CodeEditor.create({
      parent: wrap,
      canEdit: editorScope(tab,wrap),
      doc: tab.content || '',
      state: tab.cmState || null,
      ext: extOf(tab.name),
      onChange: (val,changes) => {
        if (tab.__extLoading) return;
        tab.content = val;
        markEdited(tab,changes?(position,assoc)=>changes.mapPos(position,assoc):null);syncPaneDocument(tab,changes);
        if (blameOn) closeBlame(); // 编辑后行号错位，自动关闭 Blame 注解
        scheduleAutosave(); // 自动保存：停止输入 3 秒后写盘
        clearTimeout(cmOutlineTimer);cmOutlineTimer=setTimeout(()=>{if(currentTab()===tab&&window.App)App.refreshOutline(tab);},300);
      },
      // 大纲跟随光标：编辑器滚到哪一节，大纲就把那一行点亮（Outline 内部做二分 + 快路径）
      onCursor: (_line, _col, _head, state) => { if(currentTab()===tab){refreshSelectionStatus(state);window.Outline?.followCursor?.(_line);} },
      saveKeysInShortcuts: true,
    });
    cmApi.__tab = tab;
    refreshSelectionStatus();
    tab.ta = null;
    // 编辑器右键菜单：Blame 注解 / 文件历史（PyCharm Annotate with Git Blame 入口）
    wrap.oncontextmenu = (e) => { e.preventDefault(); showEditorMenu(e.clientX, e.clientY); };
    const scroller=cmApi.view.scrollDOM;
    scroller.addEventListener('scroll',()=>{tab.scrollTop=scroller.scrollTop;tab.scrollLeft=scroller.scrollLeft;},{passive:true});
    if(tab.scrollTop)scroller.scrollTop=tab.scrollTop;if(tab.scrollLeft)scroller.scrollLeft=tab.scrollLeft;
    scheduleEditorFocus(cmApi,tab);
  }

  // 渲染态链接点击（Ctrl+点击）→ 外链浏览器 / 本地相对路径打开
  function openMdLink(tab, href) {
    const studyMatch = /^(?:#study-seek=|study:\/\/seek\/)([a-z0-9_-]+@)?(\d+(?:\.\d+)?)/i.exec(String(href || '').trim());
    if (studyMatch) {
      const ref = studyMatch[1] ? `${studyMatch[1].slice(0, -1)}@${studyMatch[2]}` : Number(studyMatch[2]);
      window.StudyPanel?.seekFromLink?.(ref);
      return;
    }
    if (/^(https?:|mailto:)/i.test(href)) {
      if (window.myIDE && window.myIDE.shell) window.myIDE.shell.openExternal(href);
      return;
    }
    const parts = String(tab.path || '').split(/[\\/]/);
    parts.pop();
    for (const seg of String(href || '').split(/[\\/]/)) {
      if (!seg || seg === '.') continue;
      if (seg === '..') parts.pop();
      else parts.push(seg);
    }
    let target = parts.join('\\');
    if (target && !/\.[A-Za-z0-9]{1,8}$/.test(target.split(/[\\/]/).pop() || '')) target += '.md';
    if (target) openFile(target);
  }

  // ---------- 字号缩放（只调文档编辑/阅读区，侧栏与界面字号不变）----------
  const FONT_KEY = 'myide-editor-font';
  function applyFontSize(size) {
    size = Math.min(20, Math.max(10, parseInt(size, 10) || 13));
    try { localStorage.setItem(FONT_KEY, String(size)); } catch {}
    document.documentElement.style.setProperty('--editor-font-size', size + 'px');
    const val = document.getElementById('sb-font-val');
    if (val) val.textContent = String(size);
    return size;
  }
  function zoomFont(delta) {
    let size = 13;
    try { size = parseInt(localStorage.getItem(FONT_KEY) || '13', 10); } catch {}
    applyFontSize(size + delta);
  }
  try {
    const saved = parseInt(localStorage.getItem(FONT_KEY) || '13', 10);
    if (saved && saved !== 13) applyFontSize(saved);
  } catch {}

  // 初始化/外部调用：同步状态栏字号显示
  function syncFontLabel() {
    let size = 13;
    try { size = parseInt(localStorage.getItem(FONT_KEY) || '13', 10) || 13; } catch {}
    const val = document.getElementById('sb-font-val');
    if (val) val.textContent = String(size);
  }

  // ---------- 括号/引号配对自动补全 ----------
  const PAIRS = { '(': ')', '[': ']', '{': '}', "'": "'", '"': '"' };
  function handlePairing(e, ta) {
    const key = e.key;
    // Backspace：删除配对（光标位于 close 前且前一个是 open）——不要求单字符
    if (key === 'Backspace' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const bs = ta.selectionStart, ben = ta.selectionEnd;
      const bval = ta.value;
      if (bs === ben && bs > 0) {
        const prev = bval[bs - 1];
        if (PAIRS[prev] && bval[bs] === PAIRS[prev]) {
          e.preventDefault();
          ta.setRangeText('', bs - 1, bs + 1, 'end');
          ta.selectionStart = bs - 1;
          ta.selectionEnd = bs - 1;
          ta.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey || key.length !== 1) return; // 组合键/功能键/IME 不处理
    const s = ta.selectionStart, en = ta.selectionEnd;
    const val = ta.value;
    // 1) 输入开符号
    if (PAIRS[key]) {
      e.preventDefault();
      const close = PAIRS[key];
      if (s !== en) {
        // 包裹选中文本
        const selected = val.slice(s, en);
        ta.setRangeText(key + selected + close, s, en, 'select');
        ta.selectionStart = s + 1;
        ta.selectionEnd = en + 1;
      } else {
        ta.setRangeText(key + close, s, en, 'end');
        ta.selectionStart = s + 1;
        ta.selectionEnd = s + 1;
      }
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    // 2) 输入闭符号且下一个字符相同 → 跳过
    if (Object.values(PAIRS).includes(key) && val[s] === key) {
      e.preventDefault();
      ta.selectionStart = s + 1;
      ta.selectionEnd = s + 1;
      return;
    }
  }

  // ---------- 查找 / 替换（Ctrl+F / Ctrl+H）----------
  let findState = null;
  function collectMatches(ta, q) {
    const matches=[];if(!q)return matches;
    for(let from=0;;){const at=ta.value.indexOf(q,from);if(at<0)break;matches.push([at,at+q.length]);from=at+q.length;}
    return matches;
  }
  function closeFind() {
    const state=findState;findState=null;
    if(state){state.tab.findQuery={query:state.input.value,replacement:state.replacement.value};state.dispose();state.bar.remove();}
  }
  function openFind(showReplace) {
    const tab=currentTab();
    if(!tab){MI.toast('没有打开的文件','err');return;}
    if(tab.mode==null){MI.toast('文档正在加载，请稍后查找','err');return;}
    if(cmApi && cmApi.__tab===tab && cmApi.view.dom.isConnected && !tab.ta){cmApi.find();return;}
    const ta=tab.ta;
    if(!ta || !ta.isConnected || ta.readOnly || !['split','edit'].includes(tab.mode)){MI.toast('请在编辑视图中查找','err');return;}
    if(findState?.ta===ta && findState.bar.isConnected){findState.bar.querySelector('#find-replace-row').style.display=showReplace?'':'none';findState.input.focus();findState.input.select();return;}
    closeFind();
    const bar=document.createElement('div');bar.className='find-bar';
    bar.innerHTML='<input id="find-input" type="text" placeholder="查找…" spellcheck="false"><span class="find-count" id="find-count">0/0</span>'
      +'<button type="button" class="vt-btn" id="find-prev" title="上一个 (Shift+Enter)" aria-label="上一个"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 10l4-4 4 4"/></svg></button><button type="button" class="vt-btn" id="find-next" title="下一个 (Enter)" aria-label="下一个"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg></button>'
      +'<span id="find-replace-row"><input id="find-replace-input" type="text" placeholder="替换为…" spellcheck="false"><button type="button" class="vt-btn" id="find-rep-one" title="替换当前">替换</button><button type="button" class="vt-btn" id="find-rep-all" title="全部替换">全部</button></span>'
      +'<button type="button" class="vt-btn" id="find-close" title="关闭 (Esc)" aria-label="关闭"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg></button>';
    viewer.insertBefore(bar,viewer.firstChild);
    bar.querySelector('#find-replace-row').style.display=showReplace?'':'none';
    const input=bar.querySelector('#find-input'),replacement=bar.querySelector('#find-replace-input'),count=bar.querySelector('#find-count');
    input.value=tab.findQuery?.query||'';replacement.value=tab.findQuery?.replacement||'';
    const owns=editorScope(tab,ta);
    const state={tab,ta,bar,input,replacement,matches:[],idx:-1,text:null,query:null,revision:-1,dispose:()=>ta.removeEventListener('input',changed)};
    findState=state;
    const valid=()=>findState===state && owns() && tab.ta===ta && bar.isConnected && !ta.readOnly;
    const updateCount=()=>{count.textContent=state.matches.length?(state.idx+1)+'/'+state.matches.length:'0/0';for(const id of ['find-prev','find-next','find-rep-one','find-rep-all'])bar.querySelector('#'+id).disabled=!state.matches.length;};
    const refresh=(position=ta.selectionStart,select=false)=>{
      if(!valid())return false;
      state.matches=collectMatches(ta,input.value);state.text=ta.value;state.query=input.value;state.revision=tab.editRevision;
      state.idx=state.matches.findIndex(([from])=>from>=position);if(state.idx<0)state.idx=state.matches.length-1;
      if(select && state.idx>=0){const [from,to]=state.matches[state.idx];ta.setSelectionRange(from,to);}
      updateCount();return true;
    };
    const fresh=()=>valid() && ((state.text===ta.value && state.query===input.value && state.revision===tab.editRevision)||refresh());
    state.refresh=refresh;
    const go=dir=>{if(!fresh()||!state.matches.length)return;state.idx=(state.idx+dir+state.matches.length)%state.matches.length;ta.setSelectionRange(...state.matches[state.idx]);updateCount();};
    const replaceOne=()=>{
      if(!fresh()||state.idx<0||!input.value)return;
      const [from,to]=state.matches[state.idx];
      if(ta.value.slice(from,to)!==input.value){refresh();return;}
      if(replacement.value===input.value)return;
      ta.setRangeText(replacement.value,from,to,'select');ta.dispatchEvent(new Event('input',{bubbles:true}));refresh(from,true);
    };
    const replaceAll=()=>{
      if(!fresh()||!state.matches.length)return;
      // 同一完整集合构造一次变更；替换文本含查询词时也不会重新匹配自己插入的内容。
      const original=ta.value,replace=replacement.value,matches=state.matches;let next='',end=0;
      for(const [from,to] of matches){next+=original.slice(end,from)+replace;end=to;}next+=original.slice(end);
      if(next===original)return;
      ta.value=next;ta.dispatchEvent(new Event('input',{bubbles:true}));refresh(0,false);
    };
    function changed(){refresh(ta.selectionStart,false);}
    ta.addEventListener('input',changed);
    input.addEventListener('input',()=>refresh(0,true));
    const close=()=>{if(!valid())return;closeFind();ta.focus();};
    input.addEventListener('keydown',e=>{if(e.isComposing)return;if(e.key==='Enter'){e.preventDefault();go(e.shiftKey?-1:1);}else if(e.key==='Escape'){e.preventDefault();close();}});
    replacement.addEventListener('keydown',e=>{if(e.isComposing)return;if(e.key==='Enter'){e.preventDefault();replaceOne();}else if(e.key==='Escape'){e.preventDefault();close();}});
    bar.querySelector('#find-next').onclick=()=>go(1);bar.querySelector('#find-prev').onclick=()=>go(-1);
    bar.querySelector('#find-rep-one').onclick=replaceOne;bar.querySelector('#find-rep-all').onclick=replaceAll;bar.querySelector('#find-close').onclick=close;
    input.focus();refresh(0,true);
  }

  // ---------- 自动保存（停止输入 3 秒后写盘）----------
  let autosaveTimer = null;
  function scheduleAutosave() {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      for (let i = 0; i < tabs.length; i++) {
        if (tabs[i].dirty) saveTab(i, true);
      }
    }, 3000);
  }

// 后台同步不是第二次输入：保留变化映射以维护选区/撤销，直接更新视图绕过焦点保护，并抑制重复dirty与保存。
  function syncPaneDocument(tab,changes){
    if(!paneLayout?.visible||tab.__syncing)return;
    tab.__syncing=true;
    try{for(const group of paneLayout.groups){
      const source=group===activePane?(cmApi?.__tab===tab?cmApi.getValue():group.view.querySelector('textarea.editor')?.value):null;
      if(source!=null&&source.replace(/\r\n|\r/g,'\n')===tab.content.replace(/\r\n|\r/g,'\n'))continue;
      const api=group.cm?.__tab===tab?group.cm:null,stored=group.states.get(tab.id);
      if(api){
        const state=api.view.state,spec={changes:changes&&changes.length===state.doc.length?changes:{from:0,to:state.doc.length,insert:tab.content},effects:TextLines.reset(tab.content)};
        api.view.update([state.update(spec)]);rememberPaneEditor(group,api);
      }else if(stored){const state=stored.state;stored.state=state.update({changes:changes&&changes.length===state.doc.length?changes:{from:0,to:state.doc.length,insert:tab.content},effects:TextLines.reset(tab.content)}).state;}
      if(group.tabId===tab.id&&!api){const ta=group.view.querySelector('textarea.editor');if(ta){const start=ta.selectionStart,end=ta.selectionEnd;ta.value=tab.content;ta.setSelectionRange(Math.min(start,ta.value.length),Math.min(end,ta.value.length));ta.__refreshDocument?.();}else if(group.modes.get(tab.id)==='preview'||group!==activePane&&group.modes.get(tab.id)==='drawio')renderPane(group,tab);}
    }}finally{tab.__syncing=false;}
  }
  function markEdited(tab,map) {
    keepTab(tab);
    NavigationHistory.edited(tab,map);
    tab.editRevision++;
    if(cmApi?.__tab===tab)tab.cmState=cmApi.getState();
    const endings = TextLines.endings(tab.content || '').map((run) => run[0]);
    tab.eol = endings.length > 1 ? 'MIXED' : endings[0] === '\r\n' ? 'CRLF' : endings[0] === '\r' ? 'CR' : endings.length ? 'LF' : null;
    if (tab.textFormat) tab.textFormat.eol = tab.eol;
    updateFormatStatus(tab);
    if (!tab.dirty) { tab.dirty = true; renderTabs(); }
  }

  function saveTab(i, quiet) {
    return saveSnapshot(tabs[i], quiet);
  }

  function saveSnapshot(tab, quiet, overwriteVersion) {
    if(!quiet&&tab)keepTab(tab);
    if(tab&&(tab.binary||IMG_EXTS.has(extOf(tab.name))||MEDIA_EXTS.has(extOf(tab.name))||OFFICE_EXTS.has(extOf(tab.name))||OFFICE_OLD_EXTS.has(extOf(tab.name)))){
      // 预览正文是占位空串；读取版本只用于核验身份，不能授权把二进制文件写成文本。
      const error='这是只读预览，文件已保留，保存不会修改原文件';if(!quiet)MI.toast(error,'err');
      return Promise.resolve({ok:false,errorCode:'READ_ONLY',error,path:tab.path,tabId:tab.id});
    }
    if (!tab || tab.content == null) return Promise.resolve({ ok: false, errorCode: 'NO_CONTENT', error: '标签内容未就绪' });
    // 空内容保护（2026-10-29 事故）：文档被「整个清空」时不允许静默写盘。
    // 真实事故：用户的 md（标题 + 3 张图）变成了 6 个换行 —— 编辑器某次 state
    // 变空后，3 秒自动保存把它写回了磁盘，原内容彻底丢失。
    //
    // 但「用户真的把全文删掉、想存成空文件」是合法操作，不能一律拦。
    // 区分办法：看有没有真实的用户编辑痕迹 editRevision。
    //   · 事故路径：state 异常变空，content 被赋值但没经过编辑事务 → revision 没动；
    //   · 合法路径：用户选中全文 Delete / Ctrl+A 删除 → 走了 onChange → revision 前进。
    // 所以只在「原本有内容 + 现在空白 + revision 相比载入时没有前进」时拦。
    const revisionAdvanced = tab.editRevision !== tab.__loadRevision;
    if (tab.__hadContent && String(tab.content).trim() === ''
      && !revisionAdvanced && !tab.__allowEmptySave) {
      const error = '文档内容为空且没有任何编辑操作，已阻止写盘以保护原文件（若确实要清空，请全选删除后再保存）';
      if (!quiet) MI.toast(error, 'err');
      return Promise.resolve({ ok: false, errorCode: 'EMPTY_GUARD', error, path: tab.path, tabId: tab.id });
    }
    if (pathBusy(tab.path)) {
      if (!quiet) MI.toast('路径迁移正在进行，输入已保留；完成后请保存', 'err');
      return Promise.resolve({ok:false,errorCode:'PATH_BUSY',error:'路径迁移正在进行',path:tab.path,tabId:tab.id});
    }
    const snapshot = { tabId: tab.id, path: tab.path, content: tab.content,
      encoding: { ...(tab.textFormat || { encoding: tab.encoding, bom: tab.encoding.startsWith('utf16') }) }, revision: tab.editRevision };
    const key = DocumentPaths.key(snapshot.path);
    const previous = saveQueues.get(key) || Promise.resolve();
    // 在调用时固定正文，不能等前一次写完再读取新正文，否则 Ctrl+S 等待的版本会漂移。
    const pending = previous.then(async () => {
      let r;
      try {
        if (!tabs.includes(tab)) r = { errorCode: 'TAB_CLOSED', error: '标签已关闭' };
        else if (tab.path !== snapshot.path) r = { errorCode: 'PATH_CHANGED', error: '文件路径已变化，请重新保存' };
        else if (!overwriteVersion && !tab.diskVersion) r = { errorCode: 'VERSION_REQUIRED', error: '缺少读取时的磁盘版本，请通过保存恢复查看磁盘' };
        else r = await window.myIDE.fs.writeFile(snapshot.path, snapshot.content, snapshot.encoding, { expectedVersion: overwriteVersion || tab.diskVersion });
      } catch (e) {
        r = { errorCode: (e && e.code) || 'WRITE_FAILED', error: String((e && e.message) || e) };
      }
      if (r && r.ok && tab.path !== snapshot.path) r = { errorCode: 'PATH_CHANGED', error: '保存期间文件路径已变化，请重新保存' };
      const result = { ok: !!(r && r.ok), tabId: snapshot.tabId, path: snapshot.path,
        savedRevision: r && r.ok ? snapshot.revision : tab.savedRevision,
        errorCode: r && r.ok ? null : (r && r.errorCode) || 'WRITE_FAILED',
        error: r && r.ok ? null : (r && r.error) || '写入未返回成功结果' };
      if (tabs.includes(tab)) {
        if (result.ok) {
          tab.savedRevision = snapshot.revision;
          tab.dirty = tab.editRevision !== snapshot.revision;
          tab.saveError = null;
          tab.saveErrorCode = null;
          tab.diskVersion = r.version || tab.diskVersion;
          NavigationHistory.saved(tab);
          if (tab.editRevision === snapshot.revision && r.textFormat) {
            tab.textFormat = r.textFormat; tab.encoding = r.textFormat.encoding; tab.eol = r.textFormat.eol;
          }
          updateFormatStatus(tab);
          tab.diagramView?.setSaveStatus?.(tab.dirty ? '还有未保存的修改' : '已保存到项目文件', tab.dirty);
          // 保存后磁盘大小会变（尤其压缩/编码转换），重新 stat 一次
          if (tab === currentTab()) refreshFileSize(tab);
          renderTabs();
          if (!quiet && tab.dirty) MI.toast('已保存先前版本，仍有未保存的修改', 'ok');
          if (window.App) App.refreshGit();
        } else {
          // 自动保存失败也必须可见；同一错误不每三秒重复提示，正文始终留在内存中。
          if (!quiet || tab.saveError !== result.error) {
            const busyOpts = !/^remote:\/\//i.test(snapshot.path) && window.FileLocks?.isBusyError?.({ errorCode: result.errorCode, error: result.error })
              ? { actionLabel: '查看谁在占用', onAction: () => FileLocks.open(snapshot.path) }
              : undefined;
            MI.toast('保存失败: ' + result.error + '；修改仍未保存，可按 Ctrl+S 重试', 'err', busyOpts);
          }
          tab.saveError = result.error;
          tab.saveErrorCode = result.errorCode;
          tab.dirty = true;
          tab.diagramView?.setSaveStatus?.('保存失败，请在 KiraKira 中检查文件状态', true);
          renderTabs();
          MI.log('ERROR', 'viewer.save', '写入失败 ' + snapshot.path + ' → ' + result.error);
        }
      }
      return result;
    });
    // UI 刷新异常也不能毒化队列，后一次显式重试仍可派发。
    const tail = pending.catch(() => {});
    saveQueues.set(key, tail);
    tail.then(() => { if (saveQueues.get(key) === tail) saveQueues.delete(key); });
    return pending;
  }

  // 只保存本次快照；等待中出现新输入时保留当前项目，让下一次 Ctrl+S 明确保存新版本。
  async function saveAllDirty() {
    const selected = tabs.filter((t) => t.dirty);
    const results = await Promise.all(selected.map((t) => saveSnapshot(t, true)));
    const saved = results.filter((r) => r.ok);
    const failed = results.filter((r) => !r.ok);
    const stillDirty = tabs.filter((t) => t.dirty).map((t) => ({ tabId: t.id, path: t.path }));
    return { ok: failed.length === 0 && stillDirty.length === 0, saved, failed, stillDirty };
  }

  // ---------- 重命名/移动同步：树里改名后标签路径跟着变 ----------
  // 不同步的后果：① 标签仍指向旧路径，自动保存把旧文件"复活"（改名后原文件还在的根因）
  //             ② 标签标题与磁盘文件脱节
  function renamed(oldPath, newPath, documents = []) {
    if (!oldPath || !newPath || oldPath === newPath) return;
    let touched = false;
    for (const t of tabs) {
      if (DocumentPaths.contains(oldPath,t.path)) {
        const before=t.path, known=documents.find(doc=>DocumentPaths.key(doc.oldPath)===DocumentPaths.key(before));
        const wasDrawio = isDrawio(t.name);
        t.path = DocumentPaths.map(before,oldPath,newPath);
        t.name = t.path.split(/[\\/]/).pop();
        if (wasDrawio && !isDrawio(t.name) && t.mode === 'drawio') {
          t.mode = 'edit';
          for (const group of paneLayout?.groups || [activePane]) group.modes.set(t.id, t.mode);
        }
        t.pathGeneration = (t.pathGeneration || 0) + 1;
        t.editRevision++; t.savedRevision++;
        t.diskVersion = known?.version || null;
        touched = true;
      }
    }
    try { localStorage.setItem(RECENT_KEY,JSON.stringify(recentFiles().map(item=>({...item,path:DocumentPaths.map(item.path,oldPath,newPath)})))); } catch {}
    if(window.Session?.pathsMoved)Session.pathsMoved(oldPath,newPath);
    NavigationHistory.pathsMoved(oldPath,newPath,documents);
    ClosedTabs.pathsMoved(oldPath,newPath);
    if(window.AiPanel?.pathsMoved)AiPanel.pathsMoved(oldPath,newPath);
    if (!touched) return;
    renderTabs();
    const at = currentTab();
    if (at && DocumentPaths.contains(newPath,at.path)) renderView();
    for(const group of paneLayout?.groups||[]){const tab=tabs.find(t=>t.id===group.tabId);if(group!==activePane&&tab&&DocumentPaths.contains(newPath,tab.path))renderVisibleTab(tab);}
  }
  async function withPathChange(oldPath, targetRange, perform) {
    const ranges=[oldPath,targetRange].filter(Boolean);
    if([...pathChanges].some(change=>change.ranges.some(a=>ranges.some(b=>DocumentPaths.contains(a,b)||DocumentPaths.contains(b,a)))))
      return {error:'相关路径已有迁移操作，请等待完成',errorCode:'PATH_BUSY'};
    const change={ranges};pathChanges.add(change);
    try {
      const affected=tabs.filter(t=>DocumentPaths.contains(oldPath,t.path));
      const pending=[...saveQueues].filter(([p])=>DocumentPaths.contains(oldPath,p)).map(([,tail])=>tail);
      await Promise.all([...pending,...affected.map(t=>t.loadPromise).filter(Boolean)]);
      const documents=affected.filter(t=>tabs.includes(t)&&t.content!=null&&canChooseEncoding(t)&&!t.binary).map(t=>({path:t.path,version:t.diskVersion}));
      if(documents.some(doc=>!doc.version))return {error:'打开文档缺少可靠磁盘基线，请先处理保存恢复',errorCode:'VERSION_REQUIRED'};
      const result=await perform(documents,tabs.filter(t=>!DocumentPaths.contains(oldPath,t.path)).map(t=>t.path));
      if(result?.ok&&!result.noop)renamed(oldPath,result.newPath||result.path||result.target,result.documents||[]);
      return result;
    } catch(e) {return {error:String(e.message||e),errorCode:e.code||'MOVE_FAILED'};}
    finally {pathChanges.delete(change);}
  }
  async function withCreatedPathRemoval(path, perform) {
    if ([...pathChanges].some(change=>change.ranges.some(range=>DocumentPaths.contains(range,path)||DocumentPaths.contains(path,range))))
      return {error:'相关路径已有操作，请等待完成',errorCode:'PATH_BUSY'};
    const change={ranges:[path]};pathChanges.add(change);
    try {
      const affected=tabs.filter(t=>DocumentPaths.contains(path,t.path));
      const pending=[...saveQueues].filter(([p])=>DocumentPaths.contains(path,p)).map(([,tail])=>tail);
      await Promise.all([...pending,...affected.map(t=>t.loadPromise).filter(Boolean)]);
      if(affected.some(t=>tabs.includes(t)&&(t.dirty||t.formatBusy)))return {error:'新建项有未保存的输入，请先保存或另存；未撤销',errorCode:'DIRTY_DOCUMENT'};
      const revisions=new Map(affected.map(t=>[t,t.editRevision]));
      const result=await perform();
      if(result?.ok) {
        for(const t of affected) {
          if(!tabs.includes(t))continue;
          t.pathGeneration=(t.pathGeneration||0)+1;
          if(!t.dirty && t.editRevision===revisions.get(t))doClose(tabs.indexOf(t));
          else {
            // 删除等待中仍允许输入；保留正文和旧磁盘版本，旧保存不能据此创建原路径。
            t.saveError='磁盘上的新建项已撤销，输入仍保留，请另存副本';t.saveErrorCode='VERSION_CONFLICT';
            if(t===currentTab())renderView();
            MI.toast(t.saveError,'err');
          }
        }
        renderTabs();
      }
      return result;
    } catch(e) {return {error:String(e.message||e),errorCode:e.code||'REMOVE_FAILED'};}
    finally {pathChanges.delete(change);}
  }

  async function withCopyChange(readRanges, writeRanges, perform, action='复制或恢复') {
    const ranges=[...readRanges,...writeRanges];
    const contains=(p,list=ranges)=>list.some(range=>DocumentPaths.contains(range,p));
    if([...pathChanges].some(change=>change.ranges.some(a=>ranges.some(b=>DocumentPaths.contains(a,b)||DocumentPaths.contains(b,a)))))
      return {error:'相关路径已有操作，请等待完成',errorCode:'PATH_BUSY'};
    const change={ranges};pathChanges.add(change);
    try {
      const affected=tabs.filter(t=>contains(t.path));
      await Promise.all([...saveQueues].filter(([p])=>contains(p)).map(([,tail])=>tail).concat(affected.map(t=>t.loadPromise).filter(Boolean)));
      if(affected.some(t=>tabs.includes(t)&&t.formatBusy))return {error:'相关文档正在切换编码，请完成后重试',errorCode:'PATH_BUSY'};
      const revisions=new Map(affected.map(t=>[t,t.editRevision]));
      const result=await perform(affected.filter(t=>tabs.includes(t)&&t.dirty).map(t=>({path:t.path,target:contains(t.path,writeRanges)})));
      const changed=result?.changedPaths||[];
      const rebindShieldPanes=(tab,recovered=false)=>{
        if(action!=='绿盾解密'||!paneLayout?.visible)return;
        if(recovered)for(const group of paneLayout.groups)if(group.modes.get(tab.id)==='error')group.modes.set(tab.id,tab.mode);
        // generation已变化，只同步文字会留下拒绝后续输入的旧scope；错误页也没有可同步的编辑器。
        for(const group of paneLayout.groups)if(group!==activePane&&group.tabId===tab.id)renderPane(group,tab);
      };
      for(const t of affected.filter(t=>tabs.includes(t)&&contains(t.path,changed))) {
        t.pathGeneration=(t.pathGeneration||0)+1;
        // 磁盘发布改变了版本身份；重新绑定当前编辑器，保留dirty输入仍能继续编辑。
        if(t===currentTab())renderView();
        rebindShieldPanes(t);
        const keepInput=()=>{t.saveError=(result.ok?'磁盘文件已'+action:'磁盘操作未完成')+'，输入仍保留，请比较磁盘或另存副本';t.saveErrorCode='VERSION_CONFLICT';};
        if(t.dirty||t.editRevision!==revisions.get(t)){keepInput();continue;}
        const originalPath=t.path,generation=t.pathGeneration;
        const r=await window.myIDE.fs.readFile(originalPath,t.textFormat?.detection==='selected'?t.encoding:undefined);
        if(!tabs.includes(t)||t.path!==originalPath||t.pathGeneration!==generation)continue;
        // 等待复制/重载仍允许输入；迟到的磁盘正文不能覆盖这个窗口内的新输入。
        if(t.dirty||t.editRevision!==revisions.get(t)){keepInput();continue;}
        if(r.errorCode==='ENOENT'){doClose(tabs.indexOf(t));continue;}
        if(r.error||r.binary||r.tooLarge||r.content==null){t.saveError=r.error||action+'后暂不能重载，请重新打开';t.saveErrorCode='VERSION_CONFLICT';continue;}
        // 解密前的错误页也必须能恢复；仍沿用上面的revision核验，不能覆盖等待中的新输入。
        const recoveredShieldError=action==='绿盾解密'&&(t.error||t.mode==='error');
        if(recoveredShieldError){
          t.error=null;t.binary=false;t.tooLarge=false;
          t.mode=defaultTextMode(t.name);
        }
        t.content=r.content;t.diskVersion=r.version;t.textFormat=r.textFormat;t.encoding=r.encoding||t.encoding;t.eol=r.textFormat?.eol;
        t.saveError=null;t.saveErrorCode=null;t.cmState=null;
        if(t===currentTab()) {
          if(cmApi?.__tab===t){t.__extLoading=true;try{cmApi.setValue(r.content);}finally{t.__extLoading=false;}}
          else if(t.ta){t.ta.value=r.content;if(findState?.tab===t)findState.refresh();}else renderView();
          updateFormatStatus(t);window.App?.refreshOutline(t);
        }
        syncPaneDocument(t);
        rebindShieldPanes(t,recoveredShieldError);
      }
      renderTabs();return result;
    }catch(e){return {error:String(e.message||e),errorCode:e.code||'COPY_FAILED'};}
    finally{pathChanges.delete(change);}
  }

  // ---------- 外部修改同步：文件在磁盘上被外部程序改动 → 未保存的标签自动重载 ----------
  // dirty（有未保存修改）的标签不动，防丢用户输入。CM 模式就地 setValue（保留撤销历史与光标），
  // __extLoading 抑制 onChange 把重载误判为用户编辑（防 dirty 闪烁与自动保存写回抖动）。
  let extReloadTimer = null;
  if (window.myIDE && window.myIDE.fs && window.myIDE.fs.onChanged) {
    window.myIDE.fs.onChanged(() => {
      clearTimeout(extReloadTimer);
      extReloadTimer = setTimeout(reloadExternal, 600); // 防抖：编辑器连续保存自身不触发（watcher 已过滤断言）
    });
  }
  async function reloadExternal() {
    window.DirGrid?.refreshVisible?.();
    for (const t of tabs) {
      if (t.dirty || t.error || t.binary || t.tooLarge || t.formatBusy || pathBusy(t.path) || saveQueues.has(DocumentPaths.key(t.path))) continue;
      if (t.content == null) continue;
      if(t.reader || t.dir)continue;
      if (IMG_EXTS.has(extOf(t.name)) || MEDIA_EXTS.has(extOf(t.name)) || OFFICE_EXTS.has(extOf(t.name)) || OFFICE_OLD_EXTS.has(extOf(t.name))) continue;
      try {
        const path = t.path, revision = t.editRevision, generation = t.pathGeneration || 0;
        // 用户明确选过编码后，watcher不能再用启发式把无BOM纯中文UTF-16误读为GBK。
        const r = await window.myIDE.fs.readFile(path, t.textFormat?.detection === 'selected' ? t.encoding : undefined);
        if (!tabs.includes(t) || t.path !== path || t.dirty || t.editRevision !== revision || t.formatBusy || pathBusy(path) || (t.pathGeneration || 0)!==generation || saveQueues.has(DocumentPaths.key(path))) continue;
        if (r.error || r.tooLarge || r.binary || r.content == null) continue;
        if (r.version) t.diskVersion = r.version;
        const sameContent = r.content === t.content;
        const sameFormat = JSON.stringify(t.textFormat) === JSON.stringify(r.textFormat);
        if (sameContent && sameFormat) continue;
        t.content = r.content;
        if (t !== currentTab()) t.cmState = null;
        t.encoding = r.encoding || t.encoding;
        t.textFormat = r.textFormat || { encoding: t.encoding, bom: t.encoding.startsWith('utf16') };
        t.eol = r.textFormat && r.textFormat.eol;
        if (t === currentTab()) {
          if (cmApi && cmApi.__tab === t) {
            t.__extLoading = true;
            try { cmApi.setValue(r.content); } finally { t.__extLoading = false; }
          } else if (t.ta) {
            t.__extLoading = true;
            try {
              const start=t.ta.selectionStart,end=t.ta.selectionEnd;
              t.ta.value = r.content;
              // 赋值会把 textarea 光标移到末尾，先保留原位置再选附近匹配，避免重载后跳到最后一项。
              t.ta.setSelectionRange(start,end);
              if(findState?.tab===t)findState.refresh();
              t.ta.dispatchEvent(new Event('input', { bubbles: true }));
            } finally { t.__extLoading = false; }
          } else {
            renderView();
          }
          updateFormatStatus(t);
          if (window.App) App.refreshOutline(t);
        }
        syncPaneDocument(t);
      } catch {}
    }
  }

  async function uploadMarkdownImages(tab) {
    if (markdownImageUploads.has(tab) || tab !== currentTab() || tab.content == null) return;
    const { content, editRevision, path, pathGeneration } = tab;
    const available = () => tabs.includes(tab) && tab === currentTab() && tab.path === path &&
      tab.pathGeneration === pathGeneration && tab.editRevision === editRevision && tab.content === content &&
      !tab.error && !tab.formatBusy && !pathBusy(path);
    if (!available()) return;
    markdownImageUploads.add(tab);
    renderTabActions();
    try {
      const source = TextLines.normalized(content);
      const references = MarkdownImages.localReferences(source, path);
      if (!references.length) { MI.toast('当前文档没有本地图片'); return; }
      const config = MdPasteImage.cosConfig();
      const uploaded = new Map();
      let failed = 0, firstError = '';
      for (const { path: image } of references) {
        const key = DocumentPaths.key(image);
        if (uploaded.has(key)) continue;
        if (!available()) throw Error('当前文档已变化，图片链接未替换');
        let result;
        try { result = await MdPasteImage.uploadLocal(image, path, config); }
        catch (error) { result = { error: error.message }; }
        uploaded.set(key, result.url || null);
        if (!result.url) {
          failed++;
          if (!firstError) firstError = image.split(/[\\/]/).pop() + ' · ' + result.error;
        }
      }
      if (!available()) throw Error('当前文档已变化，图片链接未替换');
      const edits = [];
      for (const { path: image, from, to, replacement } of references) {
        const url = uploaded.get(DocumentPaths.key(image));
        if (url) edits.push({ from, to, insert: replacement(url) });
      }
      if (edits.length) {
        const changes = CM6.State.ChangeSet.of(edits, source.length);
        if (cmApi?.__tab === tab && cmApi.view.dom.isConnected && cmApi.view.state.doc.toString() === source) {
          cmApi.view.dispatch({ changes, annotations: CM6.Commands.isolateHistory.of('full') });
        } else if (tab.ta?.isConnected && tab.ta.value === source) {
          const ta = tab.ta;
          const start = changes.mapPos(ta.selectionStart), end = changes.mapPos(ta.selectionEnd);
          const direction = ta.selectionDirection, scroll = ta.scrollTop;
          const from = edits[0].from, to = edits.at(-1).to;
          const next = changes.apply(CM6.State.Text.of(source.split('\n')));
          const insert = next.sliceString(from, changes.mapPos(to, 1));
          ta.focus({ preventScroll: true });
          ta.setSelectionRange(from, to);
          if (!document.execCommand?.('insertText', false, insert)) {
            ta.setRangeText(insert, from, to);
            ta.dispatchEvent(new Event('input', { bubbles: true }));
          }
          ta.setSelectionRange(start, end, direction);
          ta.scrollTop = scroll;
        } else if (tab.mode === 'preview') {
          if (tab.cmState?.doc.toString() === source) {
            tab.cmState = tab.cmState.update({ changes, annotations: CM6.Commands.isolateHistory.of('full') }).state;
          } else tab.cmState = null;
          tab.content = TextLines.apply(content, changes);
          markEdited(tab, (pos, assoc) => changes.mapPos(pos, assoc));
          syncPaneDocument(tab, changes);
          scheduleAutosave();
          renderView();
        } else throw Error('编辑视图已变化，图片链接未替换');
      }
      if (failed) {
        MI.toast((edits.length ? '已替换 ' + edits.length + ' 处。' : '') + failed + ' 张图片上传失败。' + firstError.slice(0, 150), 'err');
      }
    } catch (error) {
      MI.toast(error.message || '上传本地图片失败', 'err');
    } finally {
      markdownImageUploads.delete(tab);
      if (tab === currentTab()) renderTabActions();
    }
  }

  function markdownInsertState(ctx) {
    const tab = currentTab();
    if (window.Modal?.stack.length || ctx?.modalDepth) return '请先关闭弹窗';
    if (!tab || !/\.(md|markdown)$/i.test(tab.name)) return '请先打开Markdown文件';
    if (ctx && (ctx.documentId !== tab.id || ctx.revision !== tab.editRevision)) return '文档已改变，请重新选择命令';
    if (tab.content == null || tab.error || tab.binary || tab.tooLarge || tab.formatBusy || pathBusy(tab.path)) return '文档暂不可编辑';
    if (['browser-panel','db-panel','remote-panel','quick-launch-main','bookshelf-panel'].some(id=>{const element=document.getElementById(id);return element&&!element.classList.contains('hidden');})) return '请先回到编辑区';
    if (['live', 'source'].includes(tab.mode) && cmApi?.__tab === tab && cmApi.view.dom.isConnected && !cmApi.view.state.readOnly && cmApi.view.state.facet(CM6.View.EditorView.editable)) return true;
    if (['split', 'edit'].includes(tab.mode) && tab.ta?.isConnected && !tab.ta.readOnly) return true;
    return '请切换到Markdown编辑视图';
  }
  function insertMarkdown(kind, ctx) {
    const allowed = markdownInsertState(ctx);
    if (allowed !== true) throw Error(allowed);
    const tab = currentTab();
    if (cmApi?.__tab === tab && ['live', 'source'].includes(tab.mode)) return cmApi.insertMarkdown(kind);
    const ta = tab.ta, plan = MdEditor.insertion(ta.value, ta.selectionStart, ta.selectionEnd, kind);
    ta.focus(); ta.setSelectionRange(plan.from, plan.to);
    // 浏览器编辑命令保留分屏的原生撤销；无此API的环境沿用textarea输入通知。
    if (!document.execCommand?.('insertText', false, plan.insert)) {
      ta.setRangeText(plan.insert, plan.from, plan.to, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    ta.setSelectionRange(plan.anchor, plan.head); return true;
  }

  function moveMarkdownLines(direction, ctx) {
    const allowed = markdownInsertState(ctx); if (allowed !== true) throw Error(allowed);
    const tab = currentTab();
    if (cmApi?.__tab === tab && ['live','source'].includes(tab.mode)) return cmApi.moveLines(direction);
    const ta = tab.ta, backwards = ta.selectionDirection === 'backward';
    const plan = MdEditor.lineMovePlan(ta.value, backwards ? ta.selectionEnd : ta.selectionStart, backwards ? ta.selectionStart : ta.selectionEnd, direction);
    if (!plan) return false;
    const before = ta.value, original = {from: ta.selectionStart, to: ta.selectionEnd, direction: ta.selectionDirection};
    ta.focus();ta.setSelectionRange(plan.from, plan.to);ta.__movingLines = true;
    try {
      // Chromium的单次编辑命令保留原生撤销栈；不整份赋value，也不以不支持撤销的fallback冒充完成。
      if (!document.execCommand?.('insertText', false, plan.insert)) { ta.setSelectionRange(original.from, original.to, original.direction);return false; }
      if (ta.value !== before) ta.__movedLines = true;
    } finally { ta.__movingLines = false; }
    ta.setSelectionRange(Math.min(plan.anchor, plan.head), Math.max(plan.anchor, plan.head), plan.anchor > plan.head ? 'backward' : 'forward');
    return true;
  }

  async function leaveReader(tab=currentTab()){
    if(!tab?.reader||!/\.txt$/i.test(tab.name))return;
    Reader.release(tab);tab.reader=false;tab.binary=false;tab.error=null;tab.mode=null;tab.content=null;tab.cmState=null;
    renderView();tab.loadPromise=loadTab(tab);await tab.loadPromise;window.AiPanel?.followActive?.();
  }
  // Ctrl+E：Markdown live ↔ source 模式切换（对齐 Obsidian）
  function toggleMdMode() {
    const tab = currentTab();
    if (!tab || !/\.(md|markdown)$/i.test(tab.name)) { MI.toast('仅 Markdown 文件支持模式切换', 'err'); return; }
    tab.mode = tab.mode === 'live' ? 'source' : 'live';
    try { localStorage.setItem('myide-md-mode', tab.mode); } catch {} // 模式全局统一
    renderView();
  }

  // 外部工具（如学习工作台 Frontmatter / 笔记速记）在内存视图中无损更新正文，避免写盘冲突
  function replaceTabContent(filePath, nextContent, { changes = null } = {}) {
    const key = DocumentPaths.key(filePath);
    const tab = tabs.find((t) => DocumentPaths.key(t.path) === key);
    if (!tab || tab.content == null || tab.error || tab.binary || tab.tooLarge || tab.reader || tab.dir || pathBusy(tab.path)) return false;
    const text = String(nextContent == null ? '' : nextContent);
    const api = cmApi?.__tab === tab ? cmApi : paneLayout?.groups.find((g) => g.cm?.__tab === tab)?.cm;
    if (api?.view) {
      const docLen = api.view.state.doc.length;
      const specChanges = changes || { from: 0, to: docLen, insert: text };
      api.view.dispatch({ changes: specChanges });
      return true;
    }
    if (tab.ta?.isConnected) {
      const start = tab.ta.selectionStart;
      const end = tab.ta.selectionEnd;
      tab.ta.value = text;
      tab.content = text;
      tab.ta.setSelectionRange(Math.min(start, text.length), Math.min(end, text.length));
      markEdited(tab);
      syncPaneDocument(tab);
      scheduleAutosave();
      return true;
    }
    if (tab.cmState) {
      const docLen = tab.cmState.doc.length;
      tab.cmState = tab.cmState.update({
        changes: changes || { from: 0, to: docLen, insert: text },
        effects: TextLines.reset(text),
      }).state;
    }
    tab.content = text;
    markEdited(tab);
    syncPaneDocument(tab);
    scheduleAutosave();
    if (tab === currentTab() && tab.mode === 'preview') renderView();
    return true;
  }

  return {
    editorFor:tab=>cmApi?.__tab===tab?cmApi:paneLayout?.groups.find(group=>group.cm?.__tab===tab)?.cm,
    replaceTabContent,
    splitEditor, moveTabToPane, collapsePanes, paneState, restorePanes, focusPaneByIndex, leaveReader, openFile, openDir, syncTabMeta, navigateTo, closeTab, closeAll, activate, addLazyTab, batchTabs, saveTab, saveAllDirty, openFind, recentFiles, revealLine, navigateToHit, captureLocation, restoreLocation, focusTab, focusEditor, reopenClosed, setPinned, closeUnpinned, closeOthers, keepTab, previewEnabled, setPreviewEnabled,
    zoomFont, applyFontSize, syncFontLabel, toggleMdMode, markdownInsertState, insertMarkdown, moveMarkdownLines, refreshSelectionStatus, renamed, withPathChange, withCreatedPathRemoval, withCopyChange, toggleBlame, showEncoding, saveWithEncoding, reopenWithEncoding, showSaveRecovery, saveCopy,
    get cm() { return cmApi; },
    renderActive: () => renderView(),
    syncEmptyState,
    swapWorkspace,
    getWorkspaceKey: () => currentWorkspaceKey,
    get activeTab() { return currentTab() || null; },
    get openTabs() { return tabs; },
  };
})();
window.Viewer = Viewer;
